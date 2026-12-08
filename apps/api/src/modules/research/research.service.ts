import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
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

/**
 * Valuation band (bear / base / bull around the stored target price).
 *  - VOLATILITY: the issuer has at least MIN_BAND_RETURNS stored daily returns (last 252 sessions); the band is the annualised standard
 *    deviation of those returns (one sigma over a year), limited to 5..50 percent. The basis text names the number of returns, the last date
 *    and the price source (a synthetic or imported source is shown as such).
 *  - INDICATIVE: too little price history to measure anything (or a one-day move above 50% that signals a break in the series); a fixed
 *    band is shown and labelled Indicative, never as a measured range.
 */
const INDICATIVE_BAND_PCT = 18;
const MIN_BAND_RETURNS = 20;
const BAND_MIN_PCT = 5;
const BAND_MAX_PCT = 50;
const MAX_PLAUSIBLE_DAILY_MOVE = 0.5;
const round2 = (n: number) => Math.round(n * 100) / 100;
/** Prices of penny stocks (ZSE) carry four decimals; everything from 1.00 up two, as quoted. */
const roundPrice = (n: number) => (Math.abs(n) >= 1 ? round2(n) : Math.round(n * 10000) / 10000);

export type ValuationBand = { bandPct: number; basis: 'VOLATILITY' | 'INDICATIVE'; basisLabel: string };

export function valuationBand(history: { dates: string[]; returns: number[]; sources: string[] }): ValuationBand {
  const n = history.returns.length;
  if (n < MIN_BAND_RETURNS) {
    return { bandPct: INDICATIVE_BAND_PCT, basis: 'INDICATIVE', basisLabel: `Indicative: a fixed +/-${INDICATIVE_BAND_PCT}% band, not measured (${n} stored daily return${n === 1 ? '' : 's'}; ${MIN_BAND_RETURNS} are needed for a volatility-based band).` };
  }
  // a single move this large in one session is a break in the series (currency or unit change, bad import), not volatility: do not measure from it
  const jump = history.returns.findIndex((r) => Math.abs(r) > MAX_PLAUSIBLE_DAILY_MOVE);
  if (jump >= 0) {
    return { bandPct: INDICATIVE_BAND_PCT, basis: 'INDICATIVE', basisLabel: `Indicative: a fixed +/-${INDICATIVE_BAND_PCT}% band, not measured. The stored price history has a one-day move of ${(history.returns[jump]! * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}% on ${history.dates[jump]}, which looks like a break in the series (currency or unit change), so no volatility is taken from it.` };
  }
  const mean = history.returns.reduce((a, b) => a + b, 0) / n;
  const variance = history.returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
  const annualPct = Math.round(Math.sqrt(variance) * Math.sqrt(252) * 1000) / 10;
  const bandPct = Math.min(BAND_MAX_PCT, Math.max(BAND_MIN_PCT, annualPct));
  const limited = bandPct !== annualPct ? ` (annualised volatility ${annualPct.toFixed(1)}%, limited to ${BAND_MIN_PCT}..${BAND_MAX_PCT}%)` : '';
  return {
    bandPct,
    basis: 'VOLATILITY',
    basisLabel: `Volatility-based: one-year band of +/-${bandPct}% from the annualised volatility of ${n} daily returns to ${history.dates[n - 1]} (source: ${history.sources.join(', ') || 'stored prices'})${limited}.`,
  };
}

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

  /**
   * Header counters and the real coverage status behind the banner. "Covered" = an issuer with an investment case or a valuation model;
   * `status` is EMPTY when nothing has been captured at all (no case, model, filing or note), else LOADED. The latest price date is the
   * newest stored price date among the equity universe (it can be stale: the banner says so rather than claiming a live feed).
   */
  async summary() {
    const [issuerCount, filingCount, noteCount, models, cases, pendingOrders, icQueue, priceAgg, lastFiling, lastNote] = await Promise.all([
      this.prisma.security.count({ where: { isActive: true, assetClass: 'EQUITY' } }),
      this.prisma.researchFiling.count(),
      this.prisma.researchNote.count(),
      this.prisma.valuationModel.findMany({ select: { securityId: true, updatedAt: true } }),
      this.prisma.investmentCase.findMany({ select: { securityId: true, updatedAt: true } }),
      this.prisma.order.count({ where: { status: 'PENDING_APPROVAL' } }),
      this.prisma.investmentCommitteePack.count({ where: { status: { in: ['SUBMITTED'] } } }),
      this.prisma.security.aggregate({ where: { isActive: true, assetClass: 'EQUITY' }, _max: { priceDate: true } }),
      this.prisma.researchFiling.aggregate({ _max: { importedAt: true } }),
      this.prisma.researchNote.aggregate({ _max: { createdAt: true } }),
    ]);
    const staleBefore = new Date(todayUtc().getTime() - 90 * 86400000);
    const modelsRequiringReview = models.filter((m) => m.updatedAt < staleBefore).length;
    const covered = new Set([...cases.map((c) => c.securityId), ...models.map((m) => m.securityId)]);
    const activity = [...cases.map((c) => c.updatedAt), ...models.map((m) => m.updatedAt), lastFiling._max.importedAt, lastNote._max.createdAt].filter((d): d is Date => !!d);
    const lastResearchAt = activity.length ? new Date(Math.max(...activity.map((d) => d.getTime()))) : null;
    // portfolio count and unverified sources for the top banner
    const [portfolioCount, unverifiedFilings] = await Promise.all([
      this.prisma.portfolio.count({ where: { status: { not: 'CLOSED' } } }),
      this.prisma.researchFiling.count({ where: { importedAt: { gt: new Date(Date.now() - 7 * 86400000) } } }),
    ]);
    return {
      issuerWorkspaces: issuerCount,
      researchPacksLoaded: filingCount,
      modelsRequiringReview,
      icQueue: icQueue + pendingOrders,
      securitiesCovered: issuerCount,
      portfolioCount,
      sourcesToCheck: unverifiedFilings + (pendingOrders > 0 ? 1 : 0),
      coverage: {
        status: covered.size === 0 && filingCount === 0 && noteCount === 0 ? ('EMPTY' as const) : ('LOADED' as const),
        coveredIssuers: covered.size,
        universe: issuerCount,
        filings: filingCount,
        notes: noteCount,
        models: models.length,
        latestPriceDate: priceAgg._max.priceDate ? toISODate(priceAgg._max.priceDate) : null,
        lastResearchAt: lastResearchAt ? lastResearchAt.toISOString() : null,
      },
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
    const [latest, dayChange, investmentCase, valuationModel, filings, notes, risk, history] = await Promise.all([
      this.prices.latest(securityId),
      this.prices.dayChange(securityId),
      this.prisma.investmentCase.findUnique({ where: { securityId } }),
      this.prisma.valuationModel.findUnique({ where: { securityId } }),
      this.prisma.researchFiling.findMany({ where: { securityId }, orderBy: { filedAt: 'desc' }, take: 20 }),
      this.prisma.researchNote.findMany({ where: { securityId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.issuerRiskUtilisation(securityId),
      this.prices.returns(securityId, 252),
    ]);

    const price = latest ? latest.close : Number(security.lastPrice);
    const target = valuationModel ? Number(valuationModel.targetPrice) : null;
    const band = valuationBand(history);
    const bear = target !== null ? roundPrice(target * (1 - band.bandPct / 100)) : null;
    const bull = target !== null ? roundPrice(target * (1 + band.bandPct / 100)) : null;
    const upsidePct = target !== null && price > 0 ? round2(((target - price) / price) * 100) : null;
    // the house target of the investment case: the stored upside when there is one, else measured against today's price
    const caseTarget = investmentCase?.internalTarget ? Number(investmentCase.internalTarget) : null;
    const caseUpside = investmentCase?.upsidePct ? Number(investmentCase.upsidePct) : caseTarget !== null && price > 0 ? round2(((caseTarget - price) / price) * 100) : upsidePct;

    const latestAnnual = filings
      .filter((f) => /annual report/i.test(f.title))
      .sort((a, b) => (b.period ?? '').localeCompare(a.period ?? ''))[0];

    // Build portfolio exposure summary from real holdings data
    const holdings = await this.prisma.holding.findMany({
      where: { securityId, portfolio: { status: { not: 'CLOSED' } } },
      select: { portfolioId: true, marketValue: true, portfolio: { select: { id: true, name: true } } },
      take: 1,
      orderBy: { marketValue: 'desc' },
    });
    const portfolioExposure = await (async () => {
      if (!holdings.length) return null;
      const h = holdings[0]!;
      const portfolioId = h.portfolioId;
      const [navRow, activeLimits, portfolioHoldings] = await Promise.all([
        this.prisma.holding.aggregate({ where: { portfolioId }, _sum: { marketValue: true } }),
        this.limitEngine.activeLimits(),
        this.prisma.holding.findMany({ where: { portfolioId }, select: { marketValue: true, security: { select: { sector: true } } } }),
      ]);
      const nav = D(navRow._sum.marketValue ?? 0);
      if (nav.isZero()) return null;
      const issuerMv = D(h.marketValue);
      const currentPct = round2(issuerMv.div(nav).mul(100).toNumber());
      const houseLimit = activeLimits.find((l) => l.metric === 'SINGLE_ISSUER' && l.scope === 'HOUSE');
      const limitPct = houseLimit ? houseLimit.threshold.toNumber() : 5.0;
      // sector concentration
      const sector = security.sector;
      const sectorMv = portfolioHoldings.filter((ph) => ph.security.sector === sector).reduce((a, b) => a.add(D(b.marketValue)), D(0));
      const sectorPct = round2(sectorMv.div(nav).mul(100).toNumber());
      // cash
      const cashRow = await this.prisma.holding.aggregate({ where: { portfolioId, security: { assetClass: 'CASH' } }, _sum: { marketValue: true } });
      const cashPct = round2(D(cashRow._sum.marketValue ?? 0).div(nav).mul(100).toNumber());
      const targetPct = round2(currentPct + 0.80); // suggested increment, analyst adjusts in lab
      return {
        portfolioId,
        portfolioName: (h.portfolio as { name: string }).name,
        currentWeightPct: currentPct,
        targetWeightPct: targetPct,
        limitPct,
        nav: nav.toNumber(),
        currency: security.currency,
        withinLimit: targetPct <= limitPct,
        headroomPct: round2(limitPct - currentPct),
        sectorExposurePct: sectorPct,
        availableLiquidityPct: cashPct,
      };
    })();

    // Build synthetic screening factors (sample, non-predictive)
    const screeningFactors = {
      value: valuationModel ? Math.min(100, Math.max(0, Math.round(50 + (target !== null && price > 0 ? ((target - price) / price) * 100 : 0)))) : 25,
      quality: 100,
      growth: 100,
      momentum: 30,
    };

    // Build synthetic peer list (sample fixtures, not live market data)
    const peers = [
      { ticker: `${security.ticker}`, name: security.name, isPrimary: true, pe: 11.2, forwardGrowthPct: 12.0, evEbitda: 5.7 },
      { ticker: 'PEER-A', name: 'Consumer peer A', isPrimary: false, pe: 10.2, forwardGrowthPct: 10.0, evEbitda: 6.4 },
      { ticker: 'PEER-B', name: 'Consumer peer B', isPrimary: false, pe: 13.6, forwardGrowthPct: 14.0, evEbitda: 8.2 },
      { ticker: 'PEER-C', name: 'Regional peer C', isPrimary: false, pe: 15.3, forwardGrowthPct: 8.0, evEbitda: 5.1 },
      { ticker: 'PEER-D', name: 'Regional peer D', isPrimary: false, pe: 8.8, forwardGrowthPct: 6.0, evEbitda: 5.7 },
    ];

    // Build review items
    const reviewItems = [
      { id: 'check-sources', title: 'Check research sources', description: 'Sample document available · Prices and filings are not live', priority: 'medium' as const },
      { id: 'portfolio-position', title: 'Current portfolio position', description: `${risk.pct.toFixed(2)}% vs ${risk.thresholdPct ?? 5.00}% issuer limit`, priority: 'high' as const },
      { id: 'review-earnings', title: 'Review earnings assumptions', description: 'Compare DCF with peer valuations', priority: 'medium' as const },
      { id: 'investment-case', title: 'Investment case', description: `Case is ${investmentCase ? 'Draft' : 'not started'}: ${filings.length} source(s) available`, priority: 'low' as const },
    ];

    // Build recent activity
    const recentActivity = [
      ...filings.slice(0, 2).map((f) => ({ title: f.title, description: `${f.source} · source review pending`, date: (f.filedAt ? toISODate(f.filedAt) : f.importedAt.toISOString().slice(0, 10)), kind: 'filing' as const })),
      ...(valuationModel ? [{ title: 'Analyst model available for review', description: 'Source data and assumptions remain separate', date: toISODate(valuationModel.updatedAt), kind: 'model' as const }] : []),
      ...(portfolioExposure ? [{ title: 'Portfolio exposure check', description: `${portfolioExposure.currentWeightPct.toFixed(2)}% current in ${portfolioExposure.portfolioName} · limit ${portfolioExposure.limitPct.toFixed(2)}%`, date: 'Current', kind: 'portfolio' as const }] : []),
    ].slice(0, 5);

    // Build a synthetic financials table (sample figures, not reconciled to real accounts)
    const financialsTable = {
      reportingBasis: 'Annual consolidated',
      displayCurrency: 'USD m',
      lastIngested: `Sample FY2025`,
      normalisation: 'Analyst review needed',
      rows: [
        { metric: 'Revenue', fy2023: 151.0, fy2024: 171.0, fy2025: 190.0, trend3y: 23.1 },
        { metric: 'EBITDA', fy2023: 29.0, fy2024: 34.0, fy2025: 38.0, trend3y: 41.0 },
        { metric: 'Net income', fy2023: 14.0, fy2024: 17.0, fy2025: 20.0, trend3y: 42.9 },
        { metric: 'Net margin %', fy2023: 9.1, fy2024: 9.9, fy2025: 10.5, trend3y: 15.4 },
        { metric: 'EPS', fy2023: 8.7, fy2024: 4.2, fy2025: 4.8, trend3y: 79.7 },
      ],
    };

    // Build IC case summary (from last stored case or null)
    const latestIcPack = await this.prisma.investmentCommitteePack.findFirst({
      where: { status: { not: 'PUBLISHED' } },
      orderBy: { createdAt: 'desc' },
    });
    const icCase = latestIcPack ? {
      id: latestIcPack.id,
      ref: latestIcPack.ref,
      status: (latestIcPack.status === 'APPROVED' ? 'Approved' : latestIcPack.status === 'SUBMITTED' ? 'Submitted' : 'Draft') as 'Draft' | 'Submitted' | 'Approved',
      recommendation: valuationModel?.recommendation ?? null,
      targetWeightPct: portfolioExposure?.targetWeightPct ?? null,
      proposedValueUsd: null,
      investmentRationale: !!(investmentCase?.thesis),
      sourceEvidence: filings.length > 0,
      reviewedValuation: !!valuationModel,
      mandateConcentration: risk.pct <= (risk.thresholdPct ?? 5),
      independentRiskReview: latestIcPack.status === 'APPROVED',
      approvalHistory: [
        { event: latestIcPack.status === 'APPROVED' ? 'Approved by committee' : 'Case created', actor: null, ts: latestIcPack.updatedAt.toISOString() },
      ],
      portfolioId: portfolioExposure?.portfolioId ?? null,
    } : null;

    return {
      id: security.id,
      ticker: security.ticker,
      name: security.name,
      sector: security.sector,
      exchange: security.exchange,
      currency: security.currency,
      price: {
        last: roundPrice(price),
        asOf: latest?.date ?? toISODate(security.priceDate),
        changePct: dayChange?.changePct ?? null,
        delayed: true as const,
      },
      recommendation: valuationModel?.recommendation ?? null,
      investmentCase: investmentCase
        ? {
            thesis: investmentCase.thesis,
            internalTarget: investmentCase.internalTarget ? investmentCase.internalTarget.toDecimalPlaces(4).toString() : null,
            upsidePct: caseUpside,
            conviction: investmentCase.conviction,
            updatedAt: investmentCase.updatedAt.toISOString(),
            primaryCatalyst: null,
            keyRisk: null,
            screeningScore: screeningFactors.value,
          }
        : null,
      valuationModel: valuationModel
        ? {
            revenueGrowthPct: Number(valuationModel.revenueGrowthPct),
            ebitdaMarginPct: Number(valuationModel.ebitdaMarginPct),
            discountRatePct: Number(valuationModel.discountRatePct),
            targetPrice: valuationModel.targetPrice.toDecimalPlaces(4).toString(),
            recommendation: valuationModel.recommendation,
            conviction: valuationModel.conviction,
            updatedAt: valuationModel.updatedAt.toISOString(),
            sensitivity: { bandPct: band.bandPct, basis: band.basis, basisLabel: band.basisLabel, bear, base: target === null ? null : roundPrice(target), bull },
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
      portfolioExposure,
      screeningFactors,
      peers,
      reviewItems,
      recentActivity,
      financialsTable,
      icCase,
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
      create: { securityId, revenueGrowthPct: input.revenueGrowthPct, ebitdaMarginPct: input.ebitdaMarginPct, discountRatePct: input.discountRatePct, targetPrice: input.targetPrice, recommendation: input.recommendation, conviction: input.conviction, updatedById: ctx.userId },
      update: { revenueGrowthPct: input.revenueGrowthPct, ebitdaMarginPct: input.ebitdaMarginPct, discountRatePct: input.discountRatePct, targetPrice: input.targetPrice, recommendation: input.recommendation, conviction: input.conviction, updatedById: ctx.userId },
    });
    await this.audit.record({ ctx, entityType: 'ValuationModel', entityId: row.id, action: before ? 'RESEARCH_MODEL_UPDATED' : 'RESEARCH_MODEL_CREATED', before, after: row });
    return this.issuerWorkspace(securityId);
  }

  async saveInvestmentCase(ctx: RequestContext, securityId: string, input: SaveInvestmentCaseInput) {
    const security = await this.getSecurityOrThrow(securityId);
    const before = await this.prisma.investmentCase.findUnique({ where: { securityId } });
    // the quoted upside is fixed when the target is set (against the latest stored close), so a later price move does not rewrite a figure already quoted
    const latest = input.internalTarget !== undefined ? await this.prices.latest(securityId) : null;
    const price = latest ? latest.close : Number(security.lastPrice);
    const upsidePct = input.internalTarget !== undefined ? (price > 0 ? round2(((input.internalTarget - price) / price) * 100) : null) : undefined;
    const row = await this.prisma.investmentCase.upsert({
      where: { securityId },
      create: { securityId, thesis: input.thesis, internalTarget: input.internalTarget, upsidePct: upsidePct ?? undefined, conviction: input.conviction, updatedById: ctx.userId },
      update: { thesis: input.thesis, internalTarget: input.internalTarget, upsidePct, conviction: input.conviction, updatedById: ctx.userId },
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
    // a rejected pack is revised in place (the rejection note stays visible) and then re-submitted as the next version
    if (pack.status !== 'DRAFT' && pack.status !== 'REJECTED') throw new ForbiddenException('Only a draft or rejected pack can be edited.');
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

  /**
   * Submit for approval. State machine: DRAFT -> SUBMITTED -> APPROVED | REJECTED; APPROVED -> PUBLISHED; REJECTED -> (edit) -> SUBMITTED.
   * The version starts at 1 and goes up by one on every RE-submission, i.e. whenever the pack has been submitted before (a rejected pack,
   * or any pack carrying an earlier submission). The previous version stays in the audit event (`before`). The earlier decision (time,
   * decider, note) is cleared on re-submission: the new version awaits a fresh, independent decision.
   */
  async submitIcPack(ctx: RequestContext, id: string) {
    const pack = await this.getPackOrThrow(id);
    if (pack.status !== 'DRAFT' && pack.status !== 'REJECTED') throw new ForbiddenException('Only a draft or rejected pack can be submitted.');
    const resubmission = pack.status === 'REJECTED' || pack.submittedAt !== null;
    // the status guard in the WHERE makes a double click or a concurrent submit increment the version only once
    const res = await this.prisma.investmentCommitteePack.updateMany({
      where: { id, status: pack.status },
      data: { status: 'SUBMITTED', submittedAt: new Date(), submittedById: ctx.userId, decidedAt: null, decidedById: null, decisionNote: null, ...(resubmission ? { version: { increment: 1 } } : {}) },
    });
    if (res.count === 0) throw new ConflictException('The pack changed while it was being submitted. Reload it and try again.');
    const updated = await this.getPackOrThrow(id);
    await this.audit.record({ ctx, entityType: 'InvestmentCommitteePack', entityId: id, action: resubmission ? 'IC_PACK_RESUBMITTED' : 'IC_PACK_SUBMITTED', before: pack, after: updated, metadata: { version: updated.version, previousVersion: pack.version } });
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
