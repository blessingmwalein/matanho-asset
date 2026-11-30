import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ASSET_CLASS_LABELS, formatCompactMoney } from '@nexus/shared';
import { D, money, todayUtc, toISODate } from '../../common/decimal';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { PriceService } from '../market-data/price.service';
import { bookExposure } from '../insights/risk-calc';
import {
  DOCUMENT_OUTLINE,
  type AddNoteInput,
  type CoverageQuery,
  type CreateIcPackInput,
  type DecideIcPackInput,
  type IcPackListQuery,
  type ImportFilingInput,
  type SaveInvestmentCaseInput,
  type SaveValuationModelInput,
  type UpdateIcPackInput,
} from './research.dto';

/** Fixed, documented sensitivity band around the target price (matches the bear/base/bull tiles). Not a calibrated model. */
const VALUATION_BAND_PCT = 18;
const round2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class ResearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: ReferenceService,
    private readonly audit: AuditService,
    private readonly limitEngine: LimitEngine,
    private readonly prices: PriceService,
  ) {}

  /* ── coverage / summary ──────────────────────────────────────────────────── */

  async summary() {
    const [issuerCount, filingCount, models, pendingOrders, icQueue] = await Promise.all([
      this.prisma.security.count({ where: { isActive: true, assetClass: 'EQUITY' } }),
      this.prisma.researchFiling.count(),
      this.prisma.valuationModel.findMany({ select: { securityId: true, updatedAt: true } }),
      this.prisma.order.count({ where: { status: 'PENDING_APPROVAL' } }),
      this.prisma.investmentCommitteePack.count({ where: { status: { in: ['SUBMITTED'] } } }),
    ]);
    const staleBefore = new Date(todayUtc().getTime() - 90 * 86400000);
    const modelsRequiringReview = models.filter((m) => m.updatedAt < staleBefore).length;
    return {
      issuerWorkspaces: issuerCount,
      researchPacksLoaded: filingCount,
      modelsRequiringReview,
      icQueue: icQueue + pendingOrders,
    };
  }

  async coverage(query: CoverageQuery) {
    const where = {
      isActive: true,
      assetClass: 'EQUITY' as const,
      ...(query.exchange && query.exchange !== 'ALL' ? { exchange: query.exchange } : {}),
      ...(query.q
        ? { OR: [{ ticker: { contains: query.q, mode: 'insensitive' as const } }, { name: { contains: query.q, mode: 'insensitive' as const } }] }
        : {}),
    };
    const securities = await this.prisma.security.findMany({ where, orderBy: { ticker: 'asc' }, select: { id: true, ticker: true, name: true, sector: true, exchange: true, currency: true, lastPrice: true } });
    const ids = securities.map((s) => s.id);
    const [modelRows, dayChanges] = await Promise.all([
      this.prisma.valuationModel.findMany({ where: { securityId: { in: ids } }, select: { securityId: true, recommendation: true } }),
      this.prices.dayChangeMany(ids),
    ]);
    const recByIssuer = new Map(modelRows.map((m) => [m.securityId, m.recommendation]));
    return securities.map((s) => ({
      id: s.id,
      ticker: s.ticker,
      name: s.name,
      sector: s.sector,
      exchange: s.exchange,
      currency: s.currency,
      lastPrice: money(s.lastPrice).toFixed(2),
      dayChangePct: dayChanges.get(s.id)?.changePct ?? null,
      recommendation: recByIssuer.get(s.id) ?? null,
    }));
  }

  /* ── one issuer workspace ─────────────────────────────────────────────────── */

  private async getSecurityOrThrow(securityId: string) {
    const security = await this.prisma.security.findUnique({ where: { id: securityId } });
    if (!security) throw new NotFoundException('Security not found');
    return security;
  }

  /** Largest exposure of this issuer in any one portfolio, as a % of that portfolio's NAV, against the real house single-issuer limit. */
  private async issuerRiskUtilisation(securityId: string) {
    const holdings = await this.prisma.holding.findMany({
      where: { securityId, portfolio: { status: { not: 'CLOSED' } } },
      select: { portfolioId: true, marketValue: true },
    });
    if (!holdings.length) return { pct: 0, thresholdPct: null as number | null };
    const portfolioIds = [...new Set(holdings.map((h) => h.portfolioId))];
    const navRows = await this.prisma.holding.groupBy({ by: ['portfolioId'], where: { portfolioId: { in: portfolioIds } }, _sum: { marketValue: true } });
    const navByPortfolio = new Map(navRows.map((r) => [r.portfolioId, D(r._sum.marketValue ?? 0)]));
    let best = 0;
    for (const h of holdings) {
      const nav = navByPortfolio.get(h.portfolioId) ?? D(0);
      if (nav.isZero()) continue;
      const pct = D(h.marketValue).div(nav).mul(100).toNumber();
      if (pct > best) best = pct;
    }
    const activeLimits = await this.limitEngine.activeLimits();
    const houseLimit = activeLimits.find((l) => l.metric === 'SINGLE_ISSUER' && l.scope === 'HOUSE');
    return { pct: round2(best), thresholdPct: houseLimit ? houseLimit.threshold.toNumber() : null };
  }

  async issuerWorkspace(securityId: string) {
    const security = await this.getSecurityOrThrow(securityId);
    const [latest, dayChange, investmentCase, valuationModel, filings, notes, risk] = await Promise.all([
      this.prices.latest(securityId),
      this.prices.dayChange(securityId),
      this.prisma.investmentCase.findUnique({ where: { securityId } }),
      this.prisma.valuationModel.findUnique({ where: { securityId } }),
      this.prisma.researchFiling.findMany({ where: { securityId }, orderBy: { filedAt: 'desc' }, take: 20 }),
      this.prisma.researchNote.findMany({ where: { securityId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.issuerRiskUtilisation(securityId),
    ]);

    const price = latest ? latest.close : money(security.lastPrice).toNumber();
    const target = valuationModel ? money(valuationModel.targetPrice).toNumber() : null;
    const bear = target !== null ? round2(target * (1 - VALUATION_BAND_PCT / 100)) : null;
    const bull = target !== null ? round2(target * (1 + VALUATION_BAND_PCT / 100)) : null;
    const upsidePct = target !== null && price > 0 ? round2(((target - price) / price) * 100) : null;

    const latestAnnual = filings
      .filter((f) => /annual report/i.test(f.title))
      .sort((a, b) => (b.period ?? '').localeCompare(a.period ?? ''))[0];

    return {
      id: security.id,
      ticker: security.ticker,
      name: security.name,
      sector: security.sector,
      exchange: security.exchange,
      currency: security.currency,
      price: {
        last: round2(price),
        asOf: latest?.date ?? toISODate(security.priceDate),
        changePct: dayChange?.changePct ?? null,
        delayed: true as const,
      },
      recommendation: valuationModel?.recommendation ?? null,
      investmentCase: investmentCase
        ? {
            thesis: investmentCase.thesis,
            internalTarget: investmentCase.internalTarget ? money(investmentCase.internalTarget).toFixed(2) : null,
            upsidePct: investmentCase.upsidePct ? Number(investmentCase.upsidePct) : upsidePct,
            conviction: investmentCase.conviction,
            updatedAt: investmentCase.updatedAt.toISOString(),
          }
        : null,
      valuationModel: valuationModel
        ? {
            revenueGrowthPct: Number(valuationModel.revenueGrowthPct),
            ebitdaMarginPct: Number(valuationModel.ebitdaMarginPct),
            discountRatePct: Number(valuationModel.discountRatePct),
            targetPrice: money(valuationModel.targetPrice).toFixed(2),
            recommendation: valuationModel.recommendation,
            conviction: valuationModel.conviction,
            updatedAt: valuationModel.updatedAt.toISOString(),
            sensitivity: { bandPct: VALUATION_BAND_PCT, bear, base: target, bull },
          }
        : null,
      filings: filings.map((f) => ({
        id: f.id,
        title: f.title,
        source: f.source,
        period: f.period,
        filedAt: f.filedAt ? toISODate(f.filedAt) : null,
        facts: (f.facts as Record<string, string> | null) ?? {},
        importedAt: f.importedAt.toISOString(),
      })),
      latestAnnualReport: latestAnnual ? { period: latestAnnual.period, source: latestAnnual.source } : null,
      notes: notes.map((n) => ({ id: n.id, kind: n.kind, body: n.body, filingId: n.filingId, createdAt: n.createdAt.toISOString() })),
      issuerRisk: risk,
    };
  }

  async priceHistory(securityId: string, days: number) {
    await this.getSecurityOrThrow(securityId);
    const series = await this.prices.series(securityId, days);
    return { points: series.map((p) => ({ date: p.date, close: p.close })) };
  }

  async saveValuationModel(ctx: RequestContext, securityId: string, input: SaveValuationModelInput) {
    await this.getSecurityOrThrow(securityId);
    const before = await this.prisma.valuationModel.findUnique({ where: { securityId } });
    const row = await this.prisma.valuationModel.upsert({
      where: { securityId },
      create: { securityId, ...input, updatedById: ctx.userId },
      update: { ...input, updatedById: ctx.userId },
    });
    await this.audit.record({ ctx, entityType: 'ValuationModel', entityId: row.id, action: before ? 'RESEARCH_MODEL_UPDATED' : 'RESEARCH_MODEL_CREATED', before, after: row });
    return this.issuerWorkspace(securityId);
  }

  async saveInvestmentCase(ctx: RequestContext, securityId: string, input: SaveInvestmentCaseInput) {
    await this.getSecurityOrThrow(securityId);
    const before = await this.prisma.investmentCase.findUnique({ where: { securityId } });
    const row = await this.prisma.investmentCase.upsert({
      where: { securityId },
      create: { securityId, thesis: input.thesis, internalTarget: input.internalTarget, conviction: input.conviction, updatedById: ctx.userId },
      update: { thesis: input.thesis, internalTarget: input.internalTarget, conviction: input.conviction, updatedById: ctx.userId },
    });
    await this.audit.record({ ctx, entityType: 'InvestmentCase', entityId: row.id, action: before ? 'RESEARCH_CASE_UPDATED' : 'RESEARCH_CASE_CREATED', before, after: row });
    return this.issuerWorkspace(securityId);
  }

  async importFiling(ctx: RequestContext, securityId: string, input: ImportFilingInput) {
    await this.getSecurityOrThrow(securityId);
    const filing = await this.prisma.researchFiling.create({
      data: {
        securityId,
        title: input.title,
        source: input.source,
        period: input.period,
        filedAt: input.filedAt ? new Date(`${input.filedAt}T00:00:00.000Z`) : null,
        facts: input.facts ?? {},
        importedById: ctx.userId,
      },
    });
    if (input.readThrough?.length) {
      await this.prisma.researchNote.createMany({
        data: input.readThrough.map((body) => ({ securityId, filingId: filing.id, kind: 'READTHROUGH' as const, body, authorId: ctx.userId })),
      });
    }
    await this.audit.record({ ctx, entityType: 'ResearchFiling', entityId: filing.id, action: 'RESEARCH_FILING_IMPORTED', after: filing });
    return this.issuerWorkspace(securityId);
  }

  async addNote(ctx: RequestContext, securityId: string, input: AddNoteInput) {
    await this.getSecurityOrThrow(securityId);
    const note = await this.prisma.researchNote.create({ data: { securityId, kind: input.kind, body: input.body, filingId: input.filingId, authorId: ctx.userId } });
    await this.audit.record({ ctx, entityType: 'ResearchNote', entityId: note.id, action: 'RESEARCH_NOTE_ADDED', after: note });
    return this.issuerWorkspace(securityId);
  }

  /* ── IC packs ──────────────────────────────────────────────────────────────── */

  private async liveDataBindings() {
    const [holdings, commitments, limitEval] = await Promise.all([
      this.prisma.holding.findMany({ where: { portfolio: { status: { not: 'CLOSED' } } }, select: { portfolioId: true, marketValue: true, currency: true, security: { select: { assetClass: true, exchange: true } } } }),
      this.prisma.commitment.findMany({ select: { nav: true } }),
      this.limitEngine.evaluate(),
    ]);
    const commitmentNav = commitments.reduce((a, c) => a.add(D(c.nav)), D(0));
    const book = bookExposure(holdings, commitmentNav);
    const aum = book.total;
    const cash = book.bySleeve.get('cash') ?? D(0);

    const in30 = new Date(todayUtc().getTime() + 30 * 86400000);
    const valuations = await this.prisma.portfolioValuation.findMany({
      where: { portfolio: { status: { not: 'CLOSED' } }, asOf: { lte: in30 } },
      orderBy: { asOf: 'asc' },
      select: { portfolioId: true, asOf: true, nav: true, benchmarkIndex: true },
    });
    const byPortfolio = new Map<string, typeof valuations>();
    for (const v of valuations) byPortfolio.set(v.portfolioId, [...(byPortfolio.get(v.portfolioId) ?? []), v]);
    const yearStart = new Date(Date.UTC(todayUtc().getUTCFullYear(), 0, 1));
    let startNav = D(0);
    let latestNav = D(0);
    let startBench = D(0);
    let latestBench = D(0);
    let benchCounted = 0;
    for (const rows of byPortfolio.values()) {
      if (!rows.length) continue;
      const first = rows.find((r) => r.asOf >= yearStart) ?? rows[0]!;
      const last = rows[rows.length - 1]!;
      startNav = startNav.add(D(first.nav));
      latestNav = latestNav.add(D(last.nav));
      if (first.benchmarkIndex && last.benchmarkIndex) {
        startBench = startBench.add(D(first.benchmarkIndex));
        latestBench = latestBench.add(D(last.benchmarkIndex));
        benchCounted++;
      }
    }
    const ytdPct = startNav.gt(0) ? round2(latestNav.div(startNav).sub(1).mul(100).toNumber()) : null;
    const benchmarkPct = benchCounted > 0 && startBench.gt(0) ? round2(latestBench.div(startBench).sub(1).mul(100).toNumber()) : null;
    const activeBreaches = limitEval.byLimit.filter((r) => r.state === 'breach').length;

    return {
      aum: money(aum).toFixed(2),
      ytdReturnPct: ytdPct,
      benchmarkPct,
      cash: money(cash).toFixed(2),
      cashPct: aum.gt(0) ? round2(cash.div(aum).mul(100).toNumber()) : 0,
      activeBreaches,
    };
  }

  /** Decision agenda rows: real orders awaiting approval, with their estimated portfolio impact. */
  private async decisionAgenda() {
    const orders = await this.prisma.order.findMany({
      where: { status: 'PENDING_APPROVAL' },
      orderBy: { createdAt: 'asc' },
      take: 10,
      select: { ref: true, side: true, orderType: true, quantity: true, estPrice: true, estFee: true, portfolioId: true, security: { select: { ticker: true, assetClass: true } } },
    });
    if (!orders.length) return [];
    const portfolioIds = [...new Set(orders.map((o) => o.portfolioId))];
    const navRows = await this.prisma.holding.groupBy({ by: ['portfolioId'], where: { portfolioId: { in: portfolioIds } }, _sum: { marketValue: true } });
    const navByPortfolio = new Map(navRows.map((r) => [r.portfolioId, D(r._sum.marketValue ?? 0)]));
    return orders.map((o) => {
      const amount = D(o.quantity).mul(D(o.estPrice ?? 0));
      const nav = navByPortfolio.get(o.portfolioId) ?? D(0);
      const impactPct = nav.gt(0) ? round2(amount.div(nav).mul(100).toNumber()) : null;
      return {
        ref: o.ref,
        proposal: `${o.side === 'BUY' ? 'Buy' : 'Sell'} ${o.security.ticker}`,
        amount: formatCompactMoney(amount.toFixed(2)),
        portfolioImpact: impactPct === null ? '—' : `${(o.security.assetClass ? ASSET_CLASS_LABELS[o.security.assetClass] : 'Position')} ${impactPct >= 0 ? '+' : ''}${impactPct}%`,
        decision: 'Pending',
      };
    });
  }

  async listIcPacks(query: IcPackListQuery) {
    const where = query.status ? { status: query.status as never } : {};
    const [data, total] = await Promise.all([
      this.prisma.investmentCommitteePack.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.investmentCommitteePack.count({ where }),
    ]);
    return { data: data.map((p) => this.mapPack(p)), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  private mapPack(p: { id: string; ref: string; title: string; reportingPeriod: string; currency: string; classification: string; status: string; version: number; sections: unknown; agenda: unknown; createdById: string | null; submittedAt: Date | null; submittedById: string | null; decidedAt: Date | null; decidedById: string | null; decisionNote: string | null; createdAt: Date; updatedAt: Date }) {
    return {
      id: p.id,
      ref: p.ref,
      title: p.title,
      reportingPeriod: p.reportingPeriod,
      currency: p.currency,
      classification: p.classification,
      status: p.status,
      version: p.version,
      sections: (p.sections as Record<string, string>) ?? {},
      agenda: (p.agenda as unknown[]) ?? [],
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
      submittedAt: p.submittedAt?.toISOString() ?? null,
      decidedAt: p.decidedAt?.toISOString() ?? null,
      decisionNote: p.decisionNote,
    };
  }

  async getIcPack(id: string) {
    const pack = await this.prisma.investmentCommitteePack.findUnique({ where: { id } });
    if (!pack) throw new NotFoundException('IC pack not found');
    const [bindings] = await Promise.all([this.liveDataBindings()]);
    return { ...this.mapPack(pack), outline: DOCUMENT_OUTLINE, liveData: bindings };
  }

  async createIcPack(ctx: RequestContext, input: CreateIcPackInput) {
    const ref = await this.refs.generic('IC', 4);
    const agenda = await this.decisionAgenda();
    const pack = await this.prisma.investmentCommitteePack.create({
      data: {
        ref,
        reportingPeriod: input.reportingPeriod,
        currency: input.currency ?? 'USD',
        classification: input.classification ?? 'CLIENT_CONFIDENTIAL',
        sections: Object.fromEntries(DOCUMENT_OUTLINE.map((o) => [o.id, ''])),
        agenda,
        createdById: ctx.userId,
      },
    });
    await this.audit.record({ ctx, entityType: 'InvestmentCommitteePack', entityId: pack.id, action: 'IC_PACK_CREATED', after: pack });
    return this.getIcPack(pack.id);
  }

  private async getPackOrThrow(id: string) {
    const pack = await this.prisma.investmentCommitteePack.findUnique({ where: { id } });
    if (!pack) throw new NotFoundException('IC pack not found');
    return pack;
  }

  async updateIcPack(ctx: RequestContext, id: string, input: UpdateIcPackInput) {
    const pack = await this.getPackOrThrow(id);
    if (pack.status !== 'DRAFT') throw new ForbiddenException('Only a draft pack can be edited.');
    const updated = await this.prisma.investmentCommitteePack.update({
      where: { id },
      data: {
        title: input.title,
        reportingPeriod: input.reportingPeriod,
        currency: input.currency,
        classification: input.classification,
        sections: input.sections ? { ...(pack.sections as Record<string, string>), ...input.sections } : undefined,
      },
    });
    await this.audit.record({ ctx, entityType: 'InvestmentCommitteePack', entityId: id, action: 'IC_PACK_UPDATED', before: pack, after: updated });
    return this.getIcPack(id);
  }

  async submitIcPack(ctx: RequestContext, id: string) {
    const pack = await this.getPackOrThrow(id);
    if (pack.status !== 'DRAFT') throw new ForbiddenException('Only a draft pack can be submitted.');
    const updated = await this.prisma.investmentCommitteePack.update({ where: { id }, data: { status: 'SUBMITTED', submittedAt: new Date(), submittedById: ctx.userId } });
    await this.audit.record({ ctx, entityType: 'InvestmentCommitteePack', entityId: id, action: 'IC_PACK_SUBMITTED', before: pack, after: updated });
    return this.getIcPack(id);
  }

  async decideIcPack(ctx: RequestContext, id: string, approve: boolean, input: DecideIcPackInput) {
    const pack = await this.getPackOrThrow(id);
    if (pack.status !== 'SUBMITTED') throw new ForbiddenException('Only a submitted pack can be decided.');
    if (pack.submittedById === ctx.userId || pack.createdById === ctx.userId) {
      throw new ForbiddenException('Independent approval required: the approver must differ from the drafter and submitter.');
    }
    const updated = await this.prisma.investmentCommitteePack.update({
      where: { id },
      data: { status: approve ? 'APPROVED' : 'REJECTED', decidedAt: new Date(), decidedById: ctx.userId, decisionNote: input.note },
    });
    await this.audit.record({ ctx, entityType: 'InvestmentCommitteePack', entityId: id, action: approve ? 'IC_PACK_APPROVED' : 'IC_PACK_REJECTED', before: pack, after: updated });
    return this.getIcPack(id);
  }

  async publishIcPack(ctx: RequestContext, id: string) {
    const pack = await this.getPackOrThrow(id);
    if (pack.status !== 'APPROVED') throw new ForbiddenException('Only an approved pack can be published.');
    const updated = await this.prisma.investmentCommitteePack.update({ where: { id }, data: { status: 'PUBLISHED' } });
    await this.audit.record({ ctx, entityType: 'InvestmentCommitteePack', entityId: id, action: 'IC_PACK_PUBLISHED', before: pack, after: updated });
    return this.getIcPack(id);
  }
}
