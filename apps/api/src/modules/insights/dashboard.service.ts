import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatCompactMoney, formatDate, titleCase } from '@nexus/shared';
import { D, money, sum, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CaseGenerator, OPEN_CASE } from '../cases/case-generator.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { LiquidityService } from '../liquidity/liquidity.service';
import { TaskGenerator } from '../operations/task-generator.service';
import type { SeriesPoint } from '../portfolios/valuation';
import { compareLimits, issuerShortName, limitKey, limitLabel, liquidityFloor } from './limit-view';
import {
  GROUP_LABEL,
  GROUP_ORDER,
  SCOPE_LABEL,
  aggregate,
  exposure,
  inScope,
  parseScope,
  portfolioMetrics,
  ratioPct,
  seriesByPortfolio,
  ytdReturns,
  type Scope,
} from './portfolio-metrics';
import { RiskCalcService, type VarPosition } from './risk-calc';
import { indicative, seeded } from './sample-data';

const DAY = 86400000;
const daysBetween = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / DAY);

/** Indicative beta of each sleeve to the whole-book performance path (used only for the non-whole scope series). */
const SLEEVE_BETA: Record<Exclude<Scope, 'whole'>, number> = { listed: 1.35, fixed: 0.4, private: 0.65, liquidity: 0.06 };

type Severity = 'Critical' | 'High' | 'Medium' | 'Low';
const SEV_RANK: Record<Severity, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
interface Candidate {
  key: string;
  title: string;
  detail: string;
  metric: string;
  severity: Severity;
  href: string;
  amount: Prisma.Decimal;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class DashboardInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly limits: LimitEngine,
    private readonly riskCalc: RiskCalcService,
    private readonly liquidity: LiquidityService,
    private readonly caseGenerator: CaseGenerator,
    private readonly taskGenerator: TaskGenerator,
  ) {}

  async dashboard(scopeRaw: string | undefined) {
    // keep generated compliance cases and operations tasks fresh without making the dashboard wait (each generator runs at most once a minute)
    void this.caseGenerator.syncThrottled();
    void this.taskGenerator.syncThrottled();
    const scope = parseScope(scopeRaw);
    const today = todayUtc();
    const in14 = new Date(today.getTime() + 14 * DAY);
    const in30 = new Date(today.getTime() + 30 * DAY);
    const openPortfolio: Prisma.PortfolioWhereInput = { status: { not: 'CLOSED' } };
    const security = { select: { id: true, ticker: true, name: true, assetClass: true, exchange: true } } as const;

    const [portfolios, holdings, commitments, valuations, openEvents, appCounts, oldestApp, statementsDraft, statementsApproved, exceptions, kycAttention, kycReady, kycAttentionCount, limitEval, activeLimits, liqInputs, stlRisk, payableActions, attentionCases] = await Promise.all([
      this.prisma.portfolio.findMany({
        where: openPortfolio,
        select: { id: true, ref: true, name: true, type: true, baseCurrency: true, status: true, benchmark: true, manager: { select: { name: true } }, investor: { select: { id: true, legalName: true } } },
        orderBy: { ref: 'asc' },
      }),
      this.prisma.holding.findMany({ where: { portfolio: openPortfolio }, select: { portfolioId: true, marketValue: true, updatedAt: true, security } }),
      this.prisma.commitment.findMany({ select: { fundId: true, nav: true, updatedAt: true } }),
      this.prisma.portfolioValuation.findMany({ where: { portfolio: openPortfolio }, orderBy: { asOf: 'asc' }, select: { portfolioId: true, asOf: true, nav: true, benchmarkIndex: true, createdAt: true } }),
      this.prisma.capitalCall.findMany({
        where: { status: { in: ['ISSUED', 'OVERDUE'] } },
        orderBy: { dueDate: 'asc' },
        select: { id: true, ref: true, kind: true, amount: true, dueDate: true, status: true, commitment: { select: { investorId: true, investor: { select: { legalName: true } }, fund: { select: { name: true } } } } },
      }),
      this.prisma.investorApplication.groupBy({ by: ['status'], where: { status: { in: ['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUESTED'] } }, _count: { _all: true } }),
      this.prisma.investorApplication.findFirst({ where: { status: { in: ['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW'] } }, orderBy: { submittedAt: 'asc' }, select: { submittedAt: true } }),
      this.prisma.document.findMany({ where: { category: 'STATEMENT', status: 'DRAFT' }, select: { id: true, portfolioId: true } }),
      this.prisma.document.count({ where: { category: 'STATEMENT', status: 'APPROVED' } }),
      this.prisma.reconciliationException.findMany({
        where: { status: 'OPEN' },
        orderBy: { createdAt: 'asc' },
        take: 100,
        select: { id: true, type: true, description: true, item: { select: { tradeReference: true, ticker: true, quantity: true, price: true } } },
      }),
      this.prisma.investor.findMany({
        where: { status: 'ACTIVE', isHouse: false, OR: [{ kycStatus: { in: ['PENDING', 'IN_REVIEW', 'EXPIRED'] } }, { kycNextReviewAt: { lte: in30 } }] },
        orderBy: { kycNextReviewAt: 'asc' },
        take: 3,
        select: { id: true, legalName: true, kycStatus: true, kycNextReviewAt: true },
      }),
      this.prisma.investor.count({ where: { status: 'ACTIVE', isHouse: false, kycStatus: 'VERIFIED' } }),
      this.prisma.investor.count({ where: { status: 'ACTIVE', isHouse: false, OR: [{ kycStatus: { in: ['PENDING', 'IN_REVIEW', 'EXPIRED'] } }, { kycNextReviewAt: { lte: in30 } }] } }),
      this.limits.evaluate(),
      this.limits.activeLimits(),
      this.liquidity.load(),
      // trades booked but not settled at the custodian: failed, or past their settlement date
      this.prisma.settlement.findMany({
        where: { OR: [{ status: 'FAILED' }, { status: { in: ['PENDING', 'INSTRUCTED'] }, settlementDate: { lt: today } }] },
        select: { status: true, amount: true, currency: true },
        take: 200,
      }),
      this.prisma.corporateAction.findMany({ where: { status: 'ANNOUNCED', type: 'DIVIDEND', payDate: { lte: today } }, orderBy: { payDate: 'asc' }, take: 10, select: { ref: true, payDate: true, security: { select: { ticker: true } } } }),
      // serious open cases that no other item on this list already covers (limit breaches have the headroom item, KYC has its own item)
      this.prisma.complianceCase.findMany({
        where: { status: { in: OPEN_CASE }, severity: { in: ['HIGH', 'CRITICAL'] }, type: { notIn: ['LIMIT_BREACH', 'KYC_EXPIRY'] } },
        orderBy: [{ severity: 'desc' }, { createdAt: 'asc' }],
        take: 20,
        select: { ref: true, subject: true, severity: true, status: true },
      }),
    ]);
    const floor = liquidityFloor(activeLimits);
    const asOfIso = toISODate(today);

    /* ── sleeve (scope) filtering: real ─────────────────────────────────── */
    const fundNavTotal = sum(commitments.map((c) => c.nav));
    const whole = exposure(holdings, fundNavTotal);
    const scoped = holdings.filter((h) => inScope(scope, h.security.assetClass));
    const scopedFundNav = scope === 'whole' || scope === 'private' ? fundNavTotal : D(0);
    const scopeExp = exposure(scoped, scopedFundNav);
    const scopeValue = scopeExp.total;
    const books = new Set(scoped.map((h) => h.portfolioId)).size + (scopedFundNav.gt(0) ? new Set(commitments.filter((c) => D(c.nav).gt(0)).map((c) => c.fundId)).size : 0);
    const bookNote: Record<Scope, string> = { whole: 'public + private', listed: 'listed equity', fixed: 'fixed income', private: 'private markets', liquidity: 'cash & money market' };

    /* ── performance: real for the whole book, indicative sleeves otherwise ── */
    const wholeSeries = aggregate(seriesByPortfolio(valuations));
    const perfPoints = scope === 'whole' ? wholeSeries : sleeveSeries(wholeSeries, scope, scopeValue.toNumber());
    const ytd = ytdReturns(perfPoints);
    const lastN = <T>(arr: T[], n = 12): T[] => arr.slice(-n);
    const perfStart = perfPoints.length ? perfPoints.filter((p) => p.date >= `${perfPoints[perfPoints.length - 1]!.date.slice(0, 4)}-01-01`) : [];
    const base = perfStart[0];
    const activeSpark = base ? lastN(perfStart.map((p) => (p.value / base.value - 1) * 100 - (p.benchmark && base.benchmark ? (p.benchmark / base.benchmark - 1) * 100 : 0))) : [];

    /* ── one-day risk (REAL: historical simulation from stored price returns x the holdings in scope; null + reason without enough history) ─ */
    const varPositions: VarPosition[] = [
      ...scoped.map((h): VarPosition => ({ securityId: h.security.id, label: h.security.ticker, assetClass: h.security.assetClass, value: h.marketValue.toNumber() })),
      // private-fund NAV is valued by statements, so it has no price series
      ...(scopedFundNav.gt(0) ? [{ securityId: null, label: 'Private funds', assetClass: 'FUND_NAV' as const, value: scopedFundNav.toNumber() }] : []),
    ];
    const risk1d = (await this.riskCalc.varFor([{ key: 'scope', positions: varPositions }])).get('scope')!;

    /* ── liquidity cover (REAL: one engine, LiquidityService, shared with the limit book, the risk page and private markets) ──
       Firm-wide: the cover is not filtered by the sleeve selector, because resources and outflows are firm-level. ── */
    const callsOnly = openEvents.filter((e) => e.kind === 'CALL');
    const liq = this.liquidity.compute(liqInputs, { days: 30, scenario: 'BASE', step: 5 });
    const cover30 = liq.cover30 ?? 9.9;
    const horizon = liq.points.map((p) => ({ t: p.day, date: p.date, label: p.day === 0 ? 'Now' : `T+${p.day}`, cover: round2(Math.min(9.9, p.cover ?? 9.9)) }));

    /* ── approvals (real counts) ─────────────────────────────────────────── */
    const appBy = Object.fromEntries(appCounts.map((a) => [a.status, a._count._all])) as Record<string, number>;
    const appsToReview = (appBy.SUBMITTED ?? 0) + (appBy.RESUBMITTED ?? 0);
    const appsPending = appsToReview + (appBy.UNDER_REVIEW ?? 0);
    const statementsAwaiting = statementsDraft.length;
    const exceptionCount = exceptions.length;
    const approvalTotal = appsPending + statementsAwaiting + exceptionCount;

    const callsDue = callsOnly.filter((e) => !e.dueDate || e.dueDate <= in30);
    const callsAmount = sum(callsDue.map((e) => e.amount));
    const calls14 = callsOnly.filter((e) => e.dueDate && e.dueDate <= in14).length;
    const overdue = callsOnly.filter((e) => e.status === 'OVERDUE' || (e.dueDate && e.dueDate < today)).length;
    const nextCall = callsDue[0] ?? callsOnly[0];

    /* ── decision pulse (real amounts at stake) ──────────────────────────── */
    const cands: Candidate[] = [];
    if (exceptionCount) {
      const amount = sum(exceptions.map((e) => (e.item.quantity && e.item.price ? D(e.item.quantity).mul(D(e.item.price)).abs() : 0)));
      const first = exceptions[0]!;
      cands.push({
        key: 'exceptions',
        title: exceptionCount === 1 ? 'Resolve reconciliation exception' : `Resolve ${exceptionCount} reconciliation exceptions`,
        detail: `${[first.item.tradeReference, first.item.ticker].filter(Boolean).join(' · ') || titleCase(first.type)} · ${titleCase(first.type)} · release blocked until resolved`,
        metric: amount.gt(0) ? formatCompactMoney(amount.toFixed(2)) : 'Critical',
        severity: 'Critical',
        href: '/internal/operations/reconciliation',
        amount,
      });
    }
    // the single-issuer limit closest to (or beyond) its threshold, from the evaluated limit book
    const issuerAlert = limitEval.byLimit.filter((r) => r.metric === 'SINGLE_ISSUER' && r.state !== 'within').sort((a, b) => b.usedPct - a.usedPct)[0];
    if (issuerAlert) {
      const left = issuerAlert.headroom;
      cands.push({
        key: 'issuer',
        title: `Protect ${issuerAlert.driver ? issuerShortName(issuerAlert.driver) : 'single-issuer'} issuer headroom`,
        detail: `${Math.round(issuerAlert.usedPct)}% of the ${issuerAlert.threshold}% single-issuer limit (${issuerAlert.ref})${issuerAlert.portfolioName ? ` · ${issuerAlert.portfolioName}` : ''}`,
        metric: left >= 0 ? `${left.toFixed(2)}% left` : `${Math.abs(left).toFixed(2)}% over`,
        severity: issuerAlert.state === 'breach' ? 'High' : 'Medium',
        href: '/internal/risk',
        amount: D(0),
      });
    }
    if (callsDue.length) {
      const soonest = callsDue.find((c) => c.dueDate) ?? callsDue[0]!;
      const dueIn = soonest.dueDate ? daysBetween(soonest.dueDate, today) : null;
      cands.push({
        key: 'calls',
        title: callsDue.length === 1 ? `Fund private-market call ${soonest.ref}` : `Fund ${callsDue.length} private-market calls`,
        detail: `${soonest.commitment.fund.name} · ${soonest.commitment.investor.legalName}${soonest.dueDate ? ` · due ${formatDate(soonest.dueDate)}` : ''}`,
        metric: formatCompactMoney(callsAmount.toFixed(2)),
        severity: dueIn !== null && dueIn <= 3 ? 'Critical' : dueIn !== null && dueIn <= 14 ? 'High' : 'Medium',
        href: callsDue.length === 1 ? `/internal/investors/${soonest.commitment.investorId}` : '/internal/investors',
        amount: callsAmount,
      });
    }
    if (statementsAwaiting) {
      const valueOf = new Map<string, Prisma.Decimal>();
      for (const h of holdings) valueOf.set(h.portfolioId, (valueOf.get(h.portfolioId) ?? D(0)).add(h.marketValue));
      const ids = Array.from(new Set(statementsDraft.map((s) => s.portfolioId).filter((x): x is string => !!x)));
      const amount = sum(ids.map((id) => valueOf.get(id) ?? 0));
      cands.push({
        key: 'statements',
        title: `Approve ${statementsAwaiting} draft statement${statementsAwaiting === 1 ? '' : 's'}`,
        detail: 'Independent approval is required before investor publication',
        metric: amount.gt(0) ? formatCompactMoney(amount.toFixed(2)) : 'Approve',
        severity: 'Medium',
        href: '/internal/reports/investor',
        amount,
      });
    }
    if (appsPending) {
      const age = oldestApp?.submittedAt ? daysBetween(today, oldestApp.submittedAt) : 0;
      cands.push({
        key: 'applications',
        title: `Review ${appsPending} investor application${appsPending === 1 ? '' : 's'}`,
        detail: age > 0 ? `Oldest submitted ${age} day${age === 1 ? '' : 's'} ago` : 'Onboarding approvals are always a human decision',
        metric: `${appsPending} open`,
        severity: age >= 3 ? 'High' : 'Medium',
        href: '/internal/onboarding',
        amount: D(0),
      });
    }
    const overdueKyc = kycAttention.filter((k) => k.kycStatus === 'EXPIRED' || (k.kycNextReviewAt && k.kycNextReviewAt < today));
    if (kycAttentionCount) {
      cands.push({
        key: 'kyc',
        title: `Complete ${kycAttentionCount} KYC review${kycAttentionCount === 1 ? '' : 's'}`,
        detail: kycAttention[0] ? `${kycAttention[0].legalName}${kycAttention[0].kycNextReviewAt ? ` · next review ${formatDate(kycAttention[0].kycNextReviewAt)}` : ''}` : 'Investor KYC refresh due',
        metric: overdueKyc.length ? `${overdueKyc.length} overdue` : `${kycAttentionCount} due`,
        severity: overdueKyc.length ? 'High' : 'Medium',
        href: '/internal/investors?kycStatus=IN_REVIEW',
        amount: D(0),
      });
    }
    if (stlRisk.length) {
      const failedStl = stlRisk.filter((s) => s.status === 'FAILED').length;
      const usd = sum(stlRisk.filter((s) => s.currency === 'USD').map((s) => s.amount));
      cands.push({
        key: 'settlements',
        title: failedStl ? `Resolve ${failedStl} failed settlement${failedStl === 1 ? '' : 's'}` : `Chase ${stlRisk.length} overdue settlement${stlRisk.length === 1 ? '' : 's'}`,
        detail: failedStl ? `${failedStl} failed · ${stlRisk.length - failedStl} overdue · cash and securities not yet exchanged` : 'Settlement date has passed without confirmation from the custodian',
        metric: usd.gt(0) ? formatCompactMoney(usd.toFixed(2)) : `${stlRisk.length} open`,
        severity: failedStl ? 'Critical' : 'High',
        href: '/internal/operations?tab=settlements',
        amount: usd,
      });
    }
    if (payableActions.length) {
      const first = payableActions[0]!;
      cands.push({
        key: 'dividends',
        title: payableActions.length === 1 ? `Process dividend ${first.ref}` : `Process ${payableActions.length} payable dividends`,
        detail: `${first.security.ticker}${first.payDate ? ` · pay date ${formatDate(first.payDate)}` : ''} · posts cash to each entitled portfolio`,
        metric: `${payableActions.length} payable`,
        severity: 'Medium',
        href: '/internal/operations?tab=actions',
        amount: D(0),
      });
    }
    if (attentionCases.length) {
      const critical = attentionCases.filter((c) => c.severity === 'CRITICAL').length;
      cands.push({
        key: 'cases',
        title: attentionCases.length === 1 ? `Review compliance case ${attentionCases[0]!.ref}` : `Review ${attentionCases.length} compliance cases`,
        detail: attentionCases[0]!.subject,
        metric: critical ? `${critical} critical` : `${attentionCases.length} open`,
        severity: critical ? 'Critical' : 'High',
        href: '/internal/risk?tab=cases',
        amount: D(0),
      });
    }
    cands.sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || b.amount.comparedTo(a.amount));
    const top = cands.slice(0, 4);
    const capitalAtStake = sum(cands.map((c) => c.amount));

    /* ── headroom (the ACTIVE limit book evaluated against real holdings) ──── */
    // Percentage limits only: the liquidity-cover multiple is shown by its own tile. A house limit is measured per
    // portfolio, so each row shows the portfolio closest to the limit (`portfolio`, `portfolios` = how many were measured).
    const headroomRows = limitEval.byLimit
      .filter((r) => r.unit === '%')
      .sort(compareLimits)
      .map((r) => ({
        key: limitKey(r, 'issuer'),
        label: limitLabel(r),
        current: r.current,
        limit: r.threshold,
        used: r.usedPct,
        headroom: r.headroom,
        state: r.state,
        // additive: where the number comes from
        limitId: r.limitId,
        ref: r.ref,
        name: r.name,
        unit: r.unit,
        action: r.action,
        scope: r.scope,
        portfolio: r.portfolioName,
        portfolios: r.portfolios,
        driver: r.driver ?? null,
      }));

    /* ── topology (real, scope-filtered) ─────────────────────────────────── */
    const slices = GROUP_ORDER.map((g) => ({ key: g, label: GROUP_LABEL[g], value: scopeExp.groups[g].toNumber() }))
      .filter((s) => s.value > 0)
      .map((s) => ({ ...s, pct: round2(scopeValue.isZero() ? 0 : (s.value / scopeValue.toNumber()) * 100) }));
    const investedPct = scopeValue.isZero() ? 0 : round2(100 - ratioPct(scopeExp.cash, scopeValue));

    /* ── glance + misc ───────────────────────────────────────────────────── */
    const privateNavPct = ratioPct(fundNavTotal, whole.total);
    const syncedAt = [...valuations.map((v) => v.createdAt), ...holdings.map((h) => h.updatedAt), ...commitments.map((c) => c.updatedAt)].reduce<Date | null>((a, d) => (!a || d > a ? d : a), null);
    const metrics = portfolioMetrics(portfolios, holdings, seriesByPortfolio(valuations), limitEval.rows);
    const concentration = whole.topHoldings.map((h) => ({ ticker: h.ticker, name: h.name, group: h.group, value: h.value.toFixed(2), pct: round2(h.pct) }));

    return {
      scope,
      scopeLabel: SCOPE_LABEL[scope],
      asOf: asOfIso,
      currency: 'USD',
      syncedAt: syncedAt ? syncedAt.toISOString() : null,
      kpis: {
        aum: { value: scopeValue.toFixed(2), books, sub: `${books} book${books === 1 ? '' : 's'} · ${bookNote[scope]}`, spark: lastN(perfPoints.map((p) => p.value)), indicative: scope !== 'whole' ? (true as const) : undefined },
        activeReturn: { composite: ytd.composite, benchmark: ytd.benchmark, active: ytd.active, spark: activeSpark, indicative: scope !== 'whole' ? (true as const) : undefined },
        oneDayRisk: {
          varPct: risk1d.var1dPct,
          confidence: risk1d.confidence,
          basis: risk1d.available
            ? `${risk1d.model}${risk1d.unpricedPct > 0 ? `. ${risk1d.unpricedPct.toFixed(1)}% of ${SCOPE_LABEL[scope].toLowerCase()} has no price series and counts as zero variance` : ''}`
            : (risk1d.reason ?? 'Not available'),
          // additive
          available: risk1d.available,
          reason: risk1d.reason,
          model: risk1d.model,
          esPct: risk1d.esPct,
          observations: risk1d.observations,
          from: risk1d.from,
          to: risk1d.to,
          pricedPct: risk1d.pricedPct,
          unpricedPct: risk1d.unpricedPct,
          priceSources: risk1d.priceSources,
        },
        // REAL: LiquidityService (the same number as the limit book, the risk page and private markets); the floor is the active limit
        liquidityCover: {
          cover: cover30,
          floor: floor.threshold,
          floorRef: floor.ref,
          sub: `30-day cover, firm-wide · floor ${floor.threshold.toFixed(2)}×${floor.ref ? ` (${floor.ref})` : ''}`,
          assumptions: liq.basis,
          // additive
          resources: liq.resources.total,
          outflows30: liq.outflows30.total,
        },
        privateNav: {
          pct: round2(privateNavPct),
          nav: fundNavTotal.toFixed(2),
          sub: overdue ? `${overdue} capital call${overdue === 1 ? '' : 's'} overdue` : 'Calls + distributions current',
        },
        approvals: { total: approvalTotal, applications: appsPending, statements: statementsAwaiting, exceptions: exceptionCount },
      },
      glance: {
        applications: { count: appsToReview, underReview: appBy.UNDER_REVIEW ?? 0, infoRequested: appBy.INFORMATION_REQUESTED ?? 0 },
        statements: { count: statementsAwaiting, approvedUnpublished: statementsApproved },
        capitalCalls: {
          count: callsDue.length,
          amount: callsAmount.toFixed(2),
          within14: calls14,
          next: nextCall ? { ref: nextCall.ref, dueDate: nextCall.dueDate ? toISODate(nextCall.dueDate) : null, investor: nextCall.commitment.investor.legalName } : null,
        },
        activation: { ready: kycReady, outstanding: kycAttentionCount + (appBy.INFORMATION_REQUESTED ?? 0) },
      },
      performance: scope === 'whole' ? { points: perfPoints } : indicative({ points: perfPoints }),
      decisions: {
        capitalAtStake: capitalAtStake.toFixed(2),
        materialItems: cands.length,
        bars: top.map((c) => c.amount.toNumber()),
        items: top.map((c, i) => ({ rank: i + 1, title: c.title, detail: c.detail, metric: c.metric, severity: c.severity, href: c.href, amount: c.amount.toFixed(2) })),
      },
      topology: { slices, investedPct, total: scopeValue.toFixed(2) },
      headroom: {
        rows: headroomRows,
        asOf: limitEval.asOf,
        summary: limitEval.summary,
        note: 'Current exposure is calculated from your holdings against the active limit book. Each row shows the portfolio closest to its limit.',
      },
      liquidityHorizon: {
        points: horizon.map((h) => ({ label: h.label, day: h.t, date: h.date, cover: h.cover })),
        floor: floor.threshold,
        floorRef: floor.ref,
        current: cover30,
      },
      portfolios: metrics.map((m) => ({ id: m.id, ref: m.ref, name: m.name, type: m.type, benchmark: m.benchmark, aum: m.aum, ytd: m.ytd, benchmarkYtd: m.benchmarkYtd, active: m.active })),
      risk: {
        concentration,
        liquidity: {
          cash: whole.cash.toFixed(2),
          cashPct: round2(ratioPct(whole.cash, whole.total)),
          fixedIncome: whole.fixed.toFixed(2),
          callsDue: { count: callsDue.length, amount: callsAmount.toFixed(2) },
          cover30,
        },
      },
    };
  }
}

/** INDICATIVE sleeve path: whole-book cumulative returns scaled by a sleeve beta with a small deterministic wiggle. */
function sleeveSeries(series: SeriesPoint[], scope: Exclude<Scope, 'whole'>, level: number): SeriesPoint[] {
  if (!series.length) return [];
  const k = SLEEVE_BETA[scope];
  const rnd = seeded(`sleeve:${scope}`);
  const v0 = series[0]!.value || 1;
  const b0 = series[0]!.benchmark || series[0]!.value || 1;
  const anchor = level > 0 ? level : v0;
  let wiggle = 0;
  const raw = series.map((p, i) => {
    wiggle = wiggle * 0.55 + (rnd() - 0.5) * 0.01 * Math.max(0.3, k);
    const r = p.value / v0 - 1;
    const br = (p.benchmark ?? p.value) / b0 - 1;
    return { date: p.date, r: k * r + (i ? wiggle : 0), br: k * br };
  });
  const endR = raw[raw.length - 1]!.r;
  const startValue = anchor / (1 + endR);
  return raw.map((p) => ({ date: p.date, value: round2(startValue * (1 + p.r)), benchmark: round2(startValue * (1 + p.br)) }));
}
