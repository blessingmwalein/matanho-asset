import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CASE_SEVERITY_LABELS, CASE_STATUS_LABELS, LIMIT_METRIC_DIRECTION, LIMIT_METRIC_UNITS, formatCompactMoney, titleCase, type AssetClass, type LimitEvaluation, type LimitMetric } from '@nexus/shared';
import { D, money, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CaseGenerator, OPEN_CASE } from '../cases/case-generator.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { LimitsService } from '../limits/limits.service';
import { LiquidityService } from '../liquidity/liquidity.service';
import { compareLimits, isoDate, issuerShortName, latestEffective, limitKey, limitLabel, liquidityFloor } from './limit-view';
import { LOCAL_EXCHANGES, RiskCalcService, SLEEVES, bookExposure, sleeveOf, type Sleeve, type VarBook, type VarPosition } from './risk-calc';
import { computeLoadings, type LoadingHolding, type LoadingMatrix } from './factor-loadings';
import type { ReturnSeries } from '../market-data/price.service';
import { indicative } from './sample-data';

/**
 * Insights: Risk & Compliance.
 *
 * What is REAL here: exposures (weights by asset class, FX-linked share, illiquid share, single-issuer concentration),
 * cash / fixed income balances, upcoming capital calls, price dates, holdings counts, the compliance queue (applications
 * with risk flags, KYC reviews, reconciliation exceptions), the LIMIT BOOK (thresholds, actions, versions, current usage and
 * state come from `LimitEngine` / `LimitsService`, including drafts pending approval) and the one-day VaR / expected
 * shortfall (historical simulation from stored price returns x current holdings, see risk-calc.ts; it returns `null` plus a
 * reason when there is not enough price history, never an estimate).
 * The liquidity KPI, the forward liquidity path and the stress cover come from LiquidityService (one engine for the limit book,
 * dashboard, risk page and private markets).
 * What is INDICATIVE (wrapped with `indicative()`): risk budget (its tracking-error row), factor scores, the heatmap, stress
 * sensitivities, the risk-model label, and the per-limit stress column.
 */

/** Indicative sensitivities and assumptions. Shown to the user as such; never presented as a calibrated model. */
export const RISK_MODEL = {
  fixedIncomeDurationYears: 3.5,
  privateAssetBeta: 0.5,
  fixedIncomeLiquidityFactor: 0.5,
  baselineOutflowPct: 6,
  inflowOffset: 0.8,
  liquidationCostPct: { cash: 0, fixedIncome: 0.5, equity: 3 },
  stress: { outflowMultiplier: 1.6, liquidHaircut: 0.1 },
  defaults: { equityShockPct: -20, zwgShockPct: -15, ratesBps: 150, redemptionPct: 10 },
  version: 'RM-IND-1',
} as const;

const STALE_DAYS = 5;
const DAY = 86400000;

const FACTORS = ['Growth', 'Rates', 'FX', 'Credit', 'Liquidity'] as const;
/**
 * Indicative loading of each factor on each sleeve (0..1). These constants are only the FALLBACK: `computeLoadings` replaces them with values
 * measured from holdings and stored prices wherever that data exists (see factor-loadings.ts); each heatmap cell says which it used.
 */
const LOADINGS: Record<(typeof FACTORS)[number], Record<Sleeve, number>> = {
  Growth: { listed: 1, fixed: 0.1, private: 0.8, real: 0.4, cash: 0 },
  Rates: { listed: 0.3, fixed: 1, private: 0.4, real: 0.5, cash: 0.05 },
  FX: { listed: 0.7, fixed: 0.5, private: 0.3, real: 0.3, cash: 0.2 },
  Credit: { listed: 0.4, fixed: 0.7, private: 0.9, real: 0.3, cash: 0 },
  Liquidity: { listed: 0.5, fixed: 0.4, private: 1, real: 0.8, cash: 0.05 },
};

const FACTOR_COPY: Record<string, { label: string; blurb: string; action: string }> = {
  growth: { label: 'Equity beta', blurb: 'Listed equity and private-growth exposures dominate the shock path.', action: 'Check concentration, liquidity and stress transmission before releasing new exposure.' },
  rates: { label: 'Rates', blurb: 'Sovereign fixed income carries the duration; a parallel rates shock hits that sleeve first.', action: 'Review duration against the mandate benchmark before adding bonds.' },
  fx: { label: 'FX', blurb: 'ZSE and VFEX listings behave as ZWG-linked even when quoted in USD.', action: 'Confirm hedging intent for the local-currency sleeve and the USD cap.' },
  credit: { label: 'Credit spread', blurb: 'Private credit and corporate-linked exposures widen first in a spread shock.', action: 'Ask the private-markets team for the latest valuation evidence.' },
  liquidity: { label: 'Liquidity', blurb: 'Cash and saleable fixed income must cover calls and redemptions in the window.', action: 'Compare cash with upcoming capital calls before approving large trades.' },
  concentration: { label: 'Concentration', blurb: 'The largest single-issuer position is close to the single-issuer limit.', action: 'Seek approval before increasing the largest issuer position.' },
};

/* ── heatmap cell drill-through (GET /insights/risk/cell) ───────────────────── */
/** Underlying asset classes behind each sleeve, used to match the sleeve to a real ASSET_CLASS_MAX limit. */
const SLEEVE_ASSET_CLASSES: Record<Sleeve, string[]> = {
  listed: ['EQUITY'],
  fixed: ['FIXED_INCOME'],
  private: ['PRIVATE_EQUITY', 'PRIVATE_CREDIT'],
  real: ['REAL_ESTATE', 'OTHER'],
  cash: ['CASH'],
};
/** Same multiplier the dashboard UI used for its own derivation, now computed server-side. */
const CELL_SEVERE_MULTIPLIER = 1.45;
const CELL_SOURCE_TAG = 'IBOR / Risk Cube';

/** The real active limit (if any) that governs a given heatmap cell. Picks the tightest (highest usedPct) match. */
function matchLimitForCell(factor: (typeof FACTORS)[number], sleeveKey: Sleeve, rows: Array<LimitEvaluation & { portfolios: number }>): (LimitEvaluation & { portfolios: number }) | null {
  const byUsage = (a: LimitEvaluation, b: LimitEvaluation) => b.usedPct - a.usedPct;
  if (factor === 'Liquidity') {
    const cover = rows.filter((r) => r.metric === 'LIQUIDITY_COVER_MIN').sort(byUsage);
    if (cover.length) return cover[0]!;
  }
  if (sleeveKey === 'private' || sleeveKey === 'real') {
    const illiquid = rows.filter((r) => r.metric === 'ILLIQUID').sort(byUsage);
    if (illiquid.length) return illiquid[0]!;
  }
  if (factor === 'FX') {
    const usd = rows.filter((r) => r.metric === 'USD_EXPOSURE').sort(byUsage);
    if (usd.length) return usd[0]!;
  }
  const classes = SLEEVE_ASSET_CLASSES[sleeveKey];
  const classMatch = rows.filter((r) => r.metric === 'ASSET_CLASS_MAX' && r.assetClass && classes.includes(r.assetClass)).sort(byUsage);
  if (classMatch.length) return classMatch[0]!;
  return null;
}

/** Readable exposure type for a contributor row, from its exchange (local listings vs OTC/unlisted). */
function exposureTypeFor(sleeveKey: Sleeve, exchange: string | null): string {
  if (sleeveKey === 'fixed') return 'Listed fixed income';
  if (sleeveKey === 'cash') return 'Cash & money market';
  if (sleeveKey === 'real') return exchange ? 'Listed real estate' : 'Direct property';
  return exchange ? 'Listed equity' : 'Unlisted equity';
}

interface LimitRow {
  key: string;
  label: string;
  scope: string;
  unit: '%' | 'x';
  direction: 'max' | 'min';
  current: number;
  /** SAMPLE value (indicative multiplier of current, or the minimum of the indicative forward path). See `stressIndicative`. */
  stress: number;
  threshold: number;
  headroom: number;
  action: 'Approval' | 'Warn' | 'Block';
  state: 'within' | 'tight' | 'breach';
  utilisationPct: number;
  href: string;
  /* additive: provenance from the limit book */
  limitId: string;
  ref: string;
  version: number;
  status: 'ACTIVE' | 'PENDING_APPROVAL';
  metric: LimitMetric;
  assetClass: string | null;
  scopeType: 'HOUSE' | 'PORTFOLIO';
  portfolioId: string | null;
  portfolioName: string | null;
  /** how many portfolios were measured (a house limit shows the one closest to its threshold) */
  portfolios: number;
  driver: string | null;
  warnFraction: number;
  effectiveFrom: string | null;
  supersedesId: string | null;
  createdBy: string | null;
  submittedBy: string | null;
  /** false when the limit could not be measured (no value in scope): numbers are zero */
  evaluated: boolean;
  /** the stress column is a sample value until stress is computed per order (Wave B) */
  stressIndicative: true;
}

/** Indicative stress multipliers applied to the current value of each limit metric (sample, flagged in the payload). */
const STRESS_MULT: Record<LimitMetric, number> = { SINGLE_ISSUER: 1.15, ASSET_CLASS_MAX: 1.12, USD_EXPOSURE: 1.1, ILLIQUID: 1.18, LIQUIDITY_COVER_MIN: 1 };
const ACTION_LABEL = { WARN: 'Warn', APPROVAL: 'Approval', BLOCK: 'Block' } as const;
type LimitSource = LimitEvaluation & { portfolios: number };

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);
/** Heatmap score of one cell: factor loading x a weight scaler of the sleeve (0.35 + 1.8 x weight, capped at 1) x 100. One formula for the map and the cell drill-through. */
const cellScore = (loading: number, sleeveWeightPct: number) => Math.round(clamp(loading * clamp(0.35 + 1.8 * (sleeveWeightPct / 100), 0, 1) * 100, 2, 98));

/** Same formula as the browser Scenario Lab (apps/web components/features/risk/scenario.ts). */
export function scenarioImpact(
  e: { equityPct: number; privatePct: number; fxLinkedPct: number; fixedIncomePct: number; cashPct: number },
  s: { equityShockPct: number; zwgShockPct: number; ratesBps: number; redemptionPct: number },
) {
  const m = RISK_MODEL;
  const equity = ((e.equityPct + m.privateAssetBeta * e.privatePct) / 100) * s.equityShockPct;
  const fx = (e.fxLinkedPct / 100) * s.zwgShockPct;
  const rates = -(e.fixedIncomePct / 100) * m.fixedIncomeDurationYears * (s.ratesBps / 100);
  const liquidWeight = e.equityPct + e.fixedIncomePct + e.cashPct;
  const blended = liquidWeight > 0 ? (e.fixedIncomePct * m.liquidationCostPct.fixedIncome + e.equityPct * m.liquidationCostPct.equity) / liquidWeight : 0;
  const redemptions = -(s.redemptionPct / 100) * blended;
  return { equity, fx, rates, redemptions, total: equity + fx + rates + redemptions };
}

@Injectable()
export class RiskInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly limitEngine: LimitEngine,
    private readonly limitsService: LimitsService,
    private readonly riskCalc: RiskCalcService,
    private readonly liquidity: LiquidityService,
    private readonly caseGenerator: CaseGenerator,
  ) {}

  async overview() {
    // keep the auto-opened compliance cases fresh without making this page wait for them (the generator is throttled to once a minute)
    void this.caseGenerator.syncThrottled();
    const today = todayUtc();
    const in30 = new Date(today.getTime() + 30 * DAY);
    const staleBefore = new Date(today.getTime() - STALE_DAYS * DAY);
    const openApps = { status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUESTED', 'RESUBMITTED'] }, riskFlags: { isEmpty: false } } satisfies Prisma.InvestorApplicationWhereInput;
    const kycWhere = { status: 'ACTIVE', isHouse: false, OR: [{ kycStatus: 'EXPIRED' }, { kycNextReviewAt: { lte: in30 } }] } satisfies Prisma.InvestorWhereInput;

    const [holdings, commitments, calls, heldSecurities, apps, appCount, kyc, kycCount, exceptions, exceptionCount, limitEval, activeLimits, limitViews, liqInputs, openCases] = await Promise.all([
      this.prisma.holding.findMany({
        where: { portfolio: { status: { not: 'CLOSED' } } },
        select: {
          portfolioId: true,
          securityId: true,
          marketValue: true,
          currency: true,
          valuationDate: true,
          updatedAt: true,
          status: true,
          portfolio: { select: { id: true, ref: true, name: true } },
          security: { select: { ticker: true, name: true, assetClass: true, exchange: true, currency: true } },
        },
      }),
      this.prisma.commitment.findMany({ where: { status: 'ACTIVE' }, select: { id: true, nav: true, asOf: true, fund: { select: { ref: true, name: true } }, investor: { select: { legalName: true } } } }),
      this.prisma.capitalCall.findMany({
        where: { kind: 'CALL', status: { in: ['ISSUED', 'OVERDUE'] } },
        orderBy: { dueDate: 'asc' },
        select: { id: true, ref: true, amount: true, dueDate: true, status: true, commitment: { select: { fund: { select: { name: true } } } } },
      }),
      this.prisma.security.findMany({ where: { isActive: true, assetClass: { not: 'CASH' }, holdings: { some: {} } }, select: { ticker: true, priceDate: true } }),
      this.prisma.investorApplication.findMany({ where: openApps, orderBy: { submittedAt: 'asc' }, take: 5, select: { id: true, reference: true, legalName: true, riskFlags: true, submittedAt: true } }),
      this.prisma.investorApplication.count({ where: openApps }),
      this.prisma.investor.findMany({ where: kycWhere, orderBy: { kycNextReviewAt: 'asc' }, take: 5, select: { id: true, ref: true, legalName: true, kycStatus: true, kycNextReviewAt: true } }),
      this.prisma.investor.count({ where: kycWhere }),
      this.prisma.reconciliationException.findMany({
        where: { status: 'OPEN' },
        orderBy: { createdAt: 'asc' },
        take: 3,
        select: { id: true, description: true, createdAt: true, item: { select: { ticker: true, tradeReference: true } } },
      }),
      this.prisma.reconciliationException.count({ where: { status: 'OPEN' } }),
      this.limitEngine.evaluate(),
      this.limitEngine.activeLimits(),
      this.limitsService.list({}),
      this.liquidity.load(),
      this.prisma.complianceCase.findMany({
        where: { status: { in: OPEN_CASE } },
        orderBy: [{ severity: 'desc' }, { createdAt: 'asc' }],
        take: 200,
        select: { id: true, ref: true, type: true, severity: true, status: true, subject: true, sourceKey: true, dueAt: true },
      }),
    ]);

    // ── REAL exposures ───────────────────────────────────────────────────────
    const book = bookExposure(holdings, commitments.reduce((a, c) => a.add(D(c.nav)), D(0)));
    const { bySleeve, portfolioNav, holdingsValue, commitmentNav, total, totalN, cashValue, w, exposure } = book;

    // single issuer: largest non-cash, non-sovereign, non-ETF position as a share of its portfolio
    let issuer: { ticker: string; name: string; portfolioId: string; portfolioName: string; pct: number } | null = null;
    for (const h of holdings) {
      const a = h.security.assetClass;
      if (a === 'CASH' || a === 'FIXED_INCOME' || /\bETF\b/i.test(h.security.name)) continue;
      const pn = portfolioNav.get(h.portfolioId) ?? D(0);
      if (pn.isZero()) continue;
      const pct = D(h.marketValue).div(pn).mul(100).toNumber();
      if (!issuer || pct > issuer.pct) issuer = { ticker: h.security.ticker, name: h.security.name, portfolioId: h.portfolio.id, portfolioName: h.portfolio.name, pct };
    }

    // ── liquidity: ONE engine (LiquidityService), shared with the limit book, the dashboard and private markets ────────────
    // Base = the 30-day cover the limit book measures; stress = the downside scenario of the liquidity.scenarios setting.
    const m = RISK_MODEL;
    const liqBase = this.liquidity.compute(liqInputs, { days: 90, scenario: 'BASE', step: 5 });
    const liqDown = this.liquidity.compute(liqInputs, { days: 90, scenario: 'DOWNSIDE', step: 5 });
    const cover = liqBase.cover30 ?? 0;
    const stressCover = liqDown.cover30 ?? 0;
    const callsDue30 = liqBase.outflows30.issuedCalls + liqBase.outflows30.forecastCalls;
    const fixedValue = bySleeve.get('fixed')!;
    // forward path D0..D90 every 5 days: the conservative rolling cover, base and downside (distributions are not counted)
    const points = liqBase.points.map((p, i) => ({ day: p.day, date: p.date, label: p.label, current: r2(p.cover ?? 0), stress: r2(liqDown.points[i]?.cover ?? 0) }));

    // ── limit book (REAL: thresholds, actions, versions, usage and state come from LimitEngine / LimitsService) ──
    const floor = liquidityFloor(activeLimits);
    const minStress = Math.min(...points.map((p) => p.stress));
    const meta = new Map(limitViews.data.map((l) => [l.id, l]));
    const hrefOf = (s: LimitSource) => (s.metric === 'LIQUIDITY_COVER_MIN' || s.metric === 'ILLIQUID' ? '/internal/private-markets' : s.portfolioId ? `/internal/portfolios/${s.portfolioId}` : '/internal/holdings');
    const scopeLabel = (s: LimitSource) =>
      s.scope === 'PORTFOLIO' ? (s.portfolioName ?? 'Portfolio') : s.metric === 'LIQUIDITY_COVER_MIN' ? 'All portfolios' : s.portfolios > 1 && s.portfolioName ? `${s.portfolioName} (tightest of ${s.portfolios})` : (s.portfolioName ?? 'All portfolios');
    const toRow = (s: LimitSource, status: LimitRow['status'], evaluated: boolean): LimitRow => {
      const m = meta.get(s.limitId);
      const isMin = LIMIT_METRIC_DIRECTION[s.metric] === 'MIN';
      return {
        key: status === 'ACTIVE' ? limitKey(s, 'single-issuer') : s.ref.toLowerCase(),
        label: limitLabel(s),
        scope: scopeLabel(s),
        unit: s.unit === '×' ? 'x' : '%',
        direction: isMin ? 'min' : 'max',
        current: s.current,
        stress: !evaluated ? 0 : isMin ? r2(minStress) : r1(Math.min(100, s.current * STRESS_MULT[s.metric])),
        threshold: s.threshold,
        headroom: s.headroom,
        action: ACTION_LABEL[s.action],
        state: s.state === 'amber' ? 'tight' : s.state,
        utilisationPct: r1(s.usedPct),
        href: hrefOf(s),
        limitId: s.limitId,
        ref: s.ref,
        version: m?.version ?? 1,
        status,
        metric: s.metric,
        assetClass: s.assetClass,
        scopeType: s.scope,
        portfolioId: s.portfolioId,
        portfolioName: s.portfolioName,
        portfolios: s.portfolios,
        driver: s.driver ?? null,
        warnFraction: s.warnFraction,
        effectiveFrom: m ? isoDate(new Date(m.effectiveFrom)) : null,
        supersedesId: m?.supersedesId ?? null,
        createdBy: m?.createdBy ?? null,
        submittedBy: m?.submittedBy ?? null,
        evaluated,
        stressIndicative: true,
      };
    };

    // ACTIVE limits: one headline per limit (tightest portfolio); a limit with nothing to measure is still listed, flagged `evaluated: false`
    const evaluatedIds = new Set(limitEval.byLimit.map((e) => e.limitId));
    const unmeasured: LimitSource[] = activeLimits
      .filter((l) => !evaluatedIds.has(l.id))
      .map((l) => ({
        limitId: l.id, ref: l.ref, name: l.name, scope: l.scope, portfolioId: l.portfolioId, portfolioName: meta.get(l.id)?.portfolioName ?? null, metric: l.metric, assetClass: l.assetClass,
        unit: LIMIT_METRIC_UNITS[l.metric], threshold: l.threshold.toNumber(), warnFraction: l.warnFraction.toNumber(), action: l.action, current: 0, headroom: 0, usedPct: 0, state: 'within' as const, driver: null, portfolios: 0,
      }));
    const limitRows: LimitRow[] = [...limitEval.byLimit.map((e) => toRow(e, 'ACTIVE', true)), ...unmeasured.map((s) => toRow(s, 'ACTIVE', false))].sort((a, b) => compareLimits(
      { metric: a.metric, scope: a.scopeType, ref: a.ref },
      { metric: b.metric, scope: b.scopeType, ref: b.ref },
    ));

    // drafts waiting for an independent approver: previewed against current exposure with the same state rule the engine applies
    const classShare = (assetClass: string, portfolioId: string | null): number | null => {
      let best: number | null = null;
      for (const [pid, nav] of portfolioNav) {
        if ((portfolioId && pid !== portfolioId) || nav.isZero()) continue;
        const v = holdings.filter((h) => h.portfolioId === pid && h.security.assetClass === assetClass).reduce((a, h) => a.add(D(h.marketValue)), D(0));
        const pct = v.div(nav).mul(100).toNumber();
        best = best === null ? pct : Math.max(best, pct);
      }
      return best;
    };
    const pendingRows: LimitRow[] = limitViews.data
      .filter((l) => l.status === 'PENDING_APPROVAL')
      .map((l) => {
        const isMin = LIMIT_METRIC_DIRECTION[l.metric] === 'MIN';
        // the same measure for the same scope, taken from the evaluated rows (worst first); asset-class drafts can also be measured from holdings
        const same = limitEval.rows.filter((r) => r.metric === l.metric && r.assetClass === l.assetClass && (l.scope === 'PORTFOLIO' ? r.portfolioId === l.portfolioId : true));
        const worst = same.length ? same.reduce((a, b) => (isMin ? (b.current < a.current ? b : a) : b.current > a.current ? b : a)) : null;
        const cur = worst ? worst.current : l.metric === 'ASSET_CLASS_MAX' && l.assetClass ? classShare(l.assetClass, l.portfolioId) : null;
        const st = cur === null ? { state: 'within' as const, headroom: 0, usedPct: 0 } : LimitEngine.stateOf(l.metric, cur, l.threshold, l.warnFraction);
        const src: LimitSource = {
          limitId: l.id, ref: l.ref, name: l.name, scope: l.scope, portfolioId: l.portfolioId ?? worst?.portfolioId ?? null, portfolioName: l.portfolioName ?? worst?.portfolioName ?? null,
          metric: l.metric, assetClass: l.assetClass, unit: l.unit, threshold: l.threshold, warnFraction: l.warnFraction, action: l.action, current: cur === null ? 0 : Math.round(cur * 100) / 100,
          headroom: st.headroom, usedPct: st.usedPct, state: st.state, driver: worst?.driver ?? null, portfolios: same.length,
        };
        return toRow(src, 'PENDING_APPROVAL', cur !== null);
      })
      .sort((a, b) => a.ref.localeCompare(b.ref));
    const limitBookRows = [...limitRows, ...pendingRows];

    const worstOf = (metric: LimitMetric) => limitRows.filter((r) => r.metric === metric).sort((a, b) => b.utilisationPct - a.utilisationPct)[0];
    const issuerRow = worstOf('SINGLE_ISSUER');
    const illiquidRow = worstOf('ILLIQUID');
    const breaches = limitRows.filter((r) => r.state === 'breach');
    const ambers = limitRows.filter((r) => r.state === 'tight');
    const closest = [...limitRows].sort((a, b) => b.utilisationPct - a.utilisationPct)[0] ?? null;
    const fmtLimit = (n: number, unit: LimitRow['unit']) => (unit === 'x' ? `${n.toFixed(2)}×` : `${n.toFixed(1)}%`);

    const severe = scenarioImpact(exposure, m.defaults);

    // ── compliance queue (REAL) ──────────────────────────────────────────────
    const daysUntil = (d: Date) => Math.round((d.getTime() - today.getTime()) / DAY);
    // REAL compliance cases (CASE-####): auto-opened limit breaches and overdue KYC reviews plus manual cases. A KYC review that already has a
    // case is shown as that case, not twice; limit-breach cases are counted under `limits` (humanAction), not again under compliance.
    const kycCaseKeys = new Set(openCases.filter((c) => c.sourceKey?.startsWith('kyc:')).map((c) => c.sourceKey as string));
    const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 } as const;
    const caseItems = [...openCases]
      .sort((a, b) => rank[a.severity] - rank[b.severity])
      .slice(0, 4)
      .map((c) => ({
        id: `case-${c.id}`,
        kind: 'CASE' as const,
        title: c.subject,
        sub: `${c.ref} · ${CASE_SEVERITY_LABELS[c.severity]} · ${CASE_STATUS_LABELS[c.status]}${c.dueAt ? ` · due ${toISODate(c.dueAt)}` : ''}`,
        badge: CASE_SEVERITY_LABELS[c.severity],
        href: '/internal/risk?tab=cases',
      }));
    const cases = [
      ...caseItems,
      ...apps.map((a) => ({
        id: `app-${a.id}`,
        kind: 'APPLICATION' as const,
        title: `Enhanced review: ${a.legalName ?? a.reference}`,
        sub: `${a.reference} · ${a.riskFlags.map((f) => titleCase(f)).join(', ')}`,
        badge: a.submittedAt ? (daysUntil(a.submittedAt) === 0 ? 'Today' : `${Math.abs(daysUntil(a.submittedAt))} d open`) : 'Draft',
        href: `/internal/onboarding/${a.id}`,
      })),
      ...kyc.filter((k) => !kycCaseKeys.has(`kyc:${k.id}`)).map((k) => {
        const due = k.kycNextReviewAt ? daysUntil(k.kycNextReviewAt) : null;
        const expired = k.kycStatus === 'EXPIRED' || (due !== null && due < 0);
        return {
          id: `kyc-${k.id}`,
          kind: 'KYC' as const,
          title: `KYC refresh: ${k.legalName}`,
          sub: `${k.ref} · ${expired ? 'KYC expired' : `review due ${toISODate(k.kycNextReviewAt!)}`}`,
          badge: expired ? 'Overdue' : due === 0 ? 'Today' : `${due} days`,
          href: `/internal/investors/${k.id}`,
        };
      }),
      ...exceptions.map((e) => ({
        id: `exc-${e.id}`,
        kind: 'EXCEPTION' as const,
        title: 'Open reconciliation exception',
        sub: `${e.item.ticker ?? e.item.tradeReference ?? 'Item'} · ${e.description}`,
        badge: 'Open',
        href: '/internal/operations/reconciliation',
      })),
    ].slice(0, 8);
    const casesCounted = openCases.filter((c) => c.type !== 'LIMIT_BREACH').length;
    const complianceTotal = appCount + Math.max(0, kycCount - kycCaseKeys.size) + exceptionCount + casesCounted;

    // ── early-warning signals ────────────────────────────────────────────────
    const stale = heldSecurities.filter((s) => s.priceDate < staleBefore).sort((a, b) => a.priceDate.getTime() - b.priceDate.getTime());
    const draftHoldings = holdings.filter((h) => h.status === 'DRAFT').length;
    const signals: Array<{ id: string; title: string; sub: string; badge: string; tone: 'red' | 'amber' | 'blue'; href: string; indicative?: true }> = [
      ...limitRows
        .filter((r) => r.state !== 'within')
        .sort((a, b) => b.utilisationPct - a.utilisationPct)
        .map((r) => ({
          id: `limit-${r.key}`,
          title: r.state === 'breach' ? `${r.label} beyond threshold` : `${r.label} approaching threshold`,
          sub: `${r.scope} · ${fmtLimit(r.current, r.unit)} vs ${fmtLimit(r.threshold, r.unit)} (${r.ref} · ${r.action.toLowerCase()})`,
          badge: `${Math.round(r.utilisationPct)}%`,
          tone: r.state === 'breach' ? ('red' as const) : ('amber' as const),
          href: r.href,
        })),
      // serious cases a person opened (limit breaches already appear above as limit signals; overdue KYC is in the compliance queue)
      ...openCases
        .filter((c) => (c.severity === 'CRITICAL' || c.severity === 'HIGH') && c.type !== 'LIMIT_BREACH' && c.type !== 'KYC_EXPIRY')
        .slice(0, 2)
        .map((c) => ({
          id: `case-${c.id}`,
          title: `${c.ref}: ${c.subject}`,
          sub: `Compliance case · ${CASE_SEVERITY_LABELS[c.severity]} · ${CASE_STATUS_LABELS[c.status]}`,
          badge: CASE_SEVERITY_LABELS[c.severity],
          tone: c.severity === 'CRITICAL' || c.status === 'ESCALATED' ? ('red' as const) : ('amber' as const),
          href: '/internal/risk?tab=cases',
        })),
      ...calls
        .filter((c) => c.dueDate && c.dueDate <= in30)
        .slice(0, 2)
        .map((c) => {
          const due = daysUntil(c.dueDate!);
          return {
            id: `call-${c.id}`,
            title: `Capital call ${c.ref} ${due < 0 ? 'overdue' : `due in ${due} days`}`,
            sub: `${c.commitment.fund.name} · ${formatCompactMoney(c.amount.toFixed(2))} against cash of ${formatCompactMoney(cashValue.toFixed(2))}`,
            badge: due < 0 ? 'Overdue' : 'Watch',
            tone: due < 0 ? ('red' as const) : ('amber' as const),
            href: '/internal/private-markets',
          };
        }),
      ...(exceptionCount
        ? [{ id: 'recon', title: `${exceptionCount} open reconciliation exception${exceptionCount === 1 ? '' : 's'}`, sub: 'Custodian records not yet matched to internal transactions', badge: 'Open', tone: 'amber' as const, href: '/internal/operations/reconciliation' }]
        : []),
      ...(stale.length
        ? [{ id: 'stale', title: `${stale.length} held security price${stale.length === 1 ? '' : 's'} older than ${STALE_DAYS} days`, sub: `Oldest: ${stale[0]!.ticker}, priced ${toISODate(stale[0]!.priceDate)}`, badge: 'Review', tone: 'amber' as const, href: '/internal/holdings' }]
        : []),
      ...(draftHoldings
        ? [{ id: 'draft', title: `${draftHoldings} draft holding${draftHoldings === 1 ? '' : 's'} not yet confirmed`, sub: 'Draft positions are included in these exposures', badge: 'Draft', tone: 'blue' as const, href: '/internal/holdings' }]
        : []),
    ].slice(0, 8);

    // ── indicative blocks ────────────────────────────────────────────────────
    // REAL: historical-simulation VaR / expected shortfall from stored price returns (null + reason when history is too short)
    const loaded = await this.riskCalc.loadReturns(holdings.map((h) => h.securityId));
    const riskMeasures = await this.riskMeasures(holdings, commitments, loaded);
    const loadings = this.loadingsFor(holdings, commitments, loaded.series);
    const severeStressPct = r2(
      riskMeasures.available && typeof riskMeasures.var1dPct === 'number'
        ? -Math.max(Math.abs(severe.total), riskMeasures.var1dPct * 2)
        : severe.total,
    );

    const scores = FACTORS.map((f) => SLEEVES.map((s) => cellScore(loadings[f][s.key].value, w(s.key))));
    const basis = FACTORS.map((f) => SLEEVES.map((s) => loadings[f][s.key].basis));
    const computedCells = basis.flat().filter((b) => b === 'computed').length;
    const heatmap = indicative({
      rows: FACTORS.map((f) => f),
      cols: SLEEVES.map((s) => ({ key: s.key, label: s.short })),
      scores,
      // which cells use a loading measured from holdings and stored prices and which still use an indicative constant
      basis,
      computedCells,
      totalCells: basis.flat().length,
      note: 'Weights come from holdings. FX, Growth and Rates loadings are measured from holdings and stored prices where the data exists; Credit and Liquidity loadings and any cell without enough price history use indicative constants.',
    });

    const sleeves = SLEEVES.map((s) => {
      const positions =
        s.key === 'private'
          ? [
              ...holdings.filter((h) => sleeveOf(h.security.assetClass) === 'private').map((h) => ({ label: h.security.ticker, sub: `${h.portfolio.ref} · ${h.security.name}`, marketValue: D(h.marketValue) })),
              ...commitments.map((c) => ({ label: c.fund.ref, sub: `${c.investor.legalName} · ${c.fund.name} (fund NAV)`, marketValue: D(c.nav) })),
            ]
          : holdings.filter((h) => sleeveOf(h.security.assetClass) === s.key).map((h) => ({ label: h.security.ticker, sub: `${h.portfolio.ref} · ${h.security.name}`, marketValue: D(h.marketValue) }));
      positions.sort((a, b) => b.marketValue.comparedTo(a.marketValue));
      return {
        key: s.key,
        label: s.label,
        marketValue: money(bySleeve.get(s.key)!).toFixed(2),
        weightPct: r2(w(s.key)),
        positionCount: positions.length,
        positions: positions.slice(0, 10).map((p) => ({ label: p.label, sub: p.sub, marketValue: money(p.marketValue).toFixed(2), weightPct: r2(ratio(p.marketValue.toNumber(), totalN) * 100) })),
      };
    });

    const colWeight = SLEEVES.map((s) => w(s.key) / 100);
    const colTotal = colWeight.reduce((a, x) => a + x, 0) || 1;
    const lensRows = [
      ...FACTORS.map((f, i) => {
        const cur = Math.round(clamp((scores[i]!.reduce((a, sc, j) => a + sc * colWeight[j]!, 0) / colTotal) * 1.5, 5, 98));
        return { key: f.toLowerCase(), cur };
      }),
      { key: 'concentration', cur: Math.round(clamp(issuerRow?.utilisationPct ?? 0, 5, 98)) },
    ].map(({ key, cur }) => ({
      key,
      label: FACTOR_COPY[key]!.label,
      blurb: FACTOR_COPY[key]!.blurb,
      action: FACTOR_COPY[key]!.action,
      current: cur,
      severe: Math.round(clamp(cur + 4 + cur / 20, cur, 99)),
    }));
    const order = ['growth', 'rates', 'fx', 'credit', 'liquidity', 'concentration'];
    lensRows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    const factors = indicative({ rows: lensRows });

    const nonConcentration = lensRows.filter((r) => r.key !== 'concentration');
    const factorAverage = nonConcentration.reduce((a, r) => a + r.current, 0) / Math.max(1, nonConcentration.length);
    const concentrationUtil = issuerRow?.utilisationPct ?? 0;
    const trackErr = Math.round(
      clamp(
        riskMeasures.available && typeof riskMeasures.var1dPct === 'number'
          ? 25 + riskMeasures.var1dPct * 18
          : 35 + factorAverage * 0.35 + concentrationUtil * 0.2,
        40,
        90,
      ),
    );
    const liqUtil = Math.round(clamp(worstOf('LIQUIDITY_COVER_MIN')?.utilisationPct ?? ratio(floor.threshold, cover) * 100, 0, 100));
    const budgetRows = [
      { key: 'issuer', label: 'Issuer concentration', pct: Math.round(clamp(issuerRow?.utilisationPct ?? 0, 0, 100)), derived: true },
      { key: 'te', label: 'Tracking error', pct: trackErr, derived: true },
      { key: 'liquidity', label: 'Liquidity', pct: liqUtil, derived: true },
      { key: 'private', label: 'Private / Level 3', pct: Math.round(clamp(illiquidRow?.utilisationPct ?? 0, 0, 100)), derived: true },
    ];
    const utilisation = Math.round(budgetRows.reduce((a, r) => a + r.pct, 0) / budgetRows.length);
    const budget = indicative({
      rows: budgetRows,
      utilisationPct: utilisation,
      availablePct: 100 - utilisation,
      note: 'Issuer, liquidity and private rows are derived from real exposures against the active limit book. Tracking error is derived from one-day VaR when available, otherwise from the current factor profile.',
    });

    // REAL: the forward liquidity path from LiquidityService (stored calls, forecast items, funding-plan sources and the scenario settings)
    const forward = {
      floor: floor.threshold,
      floorRef: floor.ref,
      points,
      assumptions: {
        baselineOutflowPct: liqBase.baseline.pct,
        fixedIncomeLiquidityFactor: liqBase.resources.fixedIncomeFactor,
        callMultiplier: liqDown.scenarioParams.callMultiplier,
        distributionMultiplier: liqDown.scenarioParams.distributionMultiplier,
        distributionDelayDays: liqDown.scenarioParams.distributionDelayDays,
      },
      basis: liqBase.basis,
      stressScenario: 'DOWNSIDE' as const,
    };

    // ── source populations ───────────────────────────────────────────────────
    const latestValuation = holdings.reduce<Date | null>((a, h) => (!a || h.valuationDate > a ? h.valuationDate : a), null);
    const latestUpdate = holdings.reduce<Date | null>((a, h) => (!a || h.updatedAt > a ? h.updatedAt : a), null);
    const oldestPrice = heldSecurities.reduce<Date | null>((a, s) => (!a || s.priceDate < a ? s.priceDate : a), null);
    const latestPrice = heldSecurities.reduce<Date | null>((a, s) => (!a || s.priceDate > a ? s.priceDate : a), null);
    const positionsCurrent = !!latestValuation && latestValuation >= staleBefore;
    const priceCurrent = !!oldestPrice && oldestPrice >= staleBefore;
    const sources = {
      positions: { count: holdings.length, commitments: commitments.length, asOf: latestValuation ? toISODate(latestValuation) : null, updatedAt: latestUpdate?.toISOString() ?? null, status: positionsCurrent ? 'Current' : 'Stale' },
      prices: { securities: heldSecurities.length, oldest: oldestPrice ? toISODate(oldestPrice) : null, latest: latestPrice ? toISODate(latestPrice) : null, staleCount: stale.length, status: priceCurrent ? 'Current' : 'Stale' },
      // the limit book is a real, versioned, maker-checked source: effective date and counts come straight from it
      policy: { effective: latestEffective(activeLimits) ?? toISODate(today), limits: activeLimits.length, pending: pendingRows.length, status: activeLimits.length ? 'Active' : 'No active limits' },
      model: indicative({ version: m.version, status: 'Indicative', note: 'Stress sensitivities are fixed constants, not a calibrated model. One-day VaR is a historical simulation from stored prices.' }),
    };
    const sourceCurrent = [positionsCurrent, priceCurrent, activeLimits.length > 0].filter(Boolean).length;

    const state = breaches.length ? 'breach' : ambers.length ? 'amber' : 'within';
    // posture stays flagged because it carries `severeStressPct` (scenario stress, floored by VaR-derived stress when available); the state and headline come from the real limit book
    const posture = indicative({
      state,
      headline: breaches.length
        ? `${breaches.length} limit breach${breaches.length === 1 ? '' : 'es'} · ${ambers.length} amber constraint${ambers.length === 1 ? '' : 's'}`
        : ambers.length
          ? `Within hard mandate · ${ambers.length} amber constraint${ambers.length === 1 ? '' : 's'}`
          : 'Within mandate · no constraint near its threshold',
      body: breaches.length
        ? `Most immediate decision: ${breaches[0]!.label}${breaches[0]!.portfolioName ? ` in ${breaches[0]!.portfolioName}` : ''} is beyond its limit (${breaches[0]!.ref}).`
        : ambers.length
          ? `Most immediate decision: ${ambers[0]!.label} headroom before proposed order release.`
          : 'No limit is near its warning level.',
      closest: closest
        ? { label: closest.metric === 'SINGLE_ISSUER' && closest.driver ? issuerShortName(closest.driver) : closest.label, utilisationPct: Math.round(closest.utilisationPct), headroom: closest.headroom, unit: closest.unit }
        : { label: 'No active limits', utilisationPct: 0, headroom: 0, unit: '%' as const },
      severeStressPct,
    });

    return {
      asOf: new Date().toISOString(),
      totals: { nav: money(total).toFixed(2), holdings: money(holdingsValue).toFixed(2), commitmentNav: money(commitmentNav).toFixed(2), cash: money(cashValue).toFixed(2), fixedIncome: money(fixedValue).toFixed(2) },
      exposure,
      singleIssuer: issuer ? { ticker: issuer.ticker, name: issuer.name, portfolioId: issuer.portfolioId, portfolioName: issuer.portfolioName, pct: r2(issuer.pct) } : null,
      liquidity: {
        liquid: money(D(liqBase.resources.total)).toFixed(2),
        callsDue30d: money(D(callsDue30)).toFixed(2),
        baselineOutflow: money(D(liqBase.baseline.amount30)).toFixed(2),
        cover: r2(cover),
        basis: liqBase.basis,
        // additive: the engine summary behind the cover
        resources: liqBase.resources,
        outflows30: liqBase.outflows30,
        coverHorizon: liqBase.coverHorizon,
        horizonDays: 90,
        inflowsCounted: false as const,
        upcomingCalls: calls.slice(0, 5).map((c) => ({ ref: c.ref, amount: c.amount.toFixed(2), dueDate: c.dueDate ? toISODate(c.dueDate) : null, status: c.status, fund: c.commitment.fund.name })),
      },
      // REAL: the downside-scenario 30-day cover from the same engine
      stressCover: { cover: r2(stressCover), scenario: 'DOWNSIDE' as const, basis: 'Downside scenario of the liquidity engine: base forecast calls and fees flexed by the downside call multiplier, distributions not counted.' },
      posture,
      compliance: { total: complianceTotal, enhancedReviews: appCount, kycReviews: Math.max(0, kycCount - kycCaseKeys.size), exceptions: exceptionCount, openCases: openCases.length, criticalCases: openCases.filter((c) => c.severity === 'CRITICAL').length, caseReviews: casesCounted },
      humanAction: { total: breaches.length + ambers.length + complianceTotal, limits: breaches.length + ambers.length, compliance: complianceTotal },
      riskMeasures,
      forward,
      budget,
      factors,
      heatmap,
      sleeves,
      scenario: {
        inputs: {
          navUsd: totalN,
          cashUsd: cashValue.toNumber(),
          fixedIncomeUsd: fixedValue.toNumber(),
          callsDue30dUsd: liqBase.outflows30.issuedCalls,
          equityPct: exposure.equityPct,
          fixedIncomePct: exposure.fixedIncomePct,
          privatePct: exposure.privatePct,
          cashPct: exposure.cashPct,
          fxLinkedPct: exposure.fxLinkedPct,
        },
        // sensitivities are sample constants (flagged); the cover floor and warning band are the active liquidity-cover limit
        model: indicative({ ...m, policy: { minLiquidityCover: floor.threshold, nearLimitFraction: floor.warnFraction, minLiquidityCoverRef: floor.ref }, severe: { ...m.defaults, impactPct: severeStressPct } }),
      },
      sources,
      sourceCoverage: { current: sourceCurrent, total: 4, indicative: 1 },
      // real: thresholds, actions, versions, usage and state; only the stress column is a sample value (see `stressIndicative`)
      limitBook: {
        rows: limitBookRows,
        note: 'Current usage, thresholds, actions and states come from the limit book. Each house limit shows the portfolio closest to it.',
        stressIndicative: true as const,
        stressNote: 'The stress column is an indicative estimate until stress is calculated per order.',
        counts: { active: limitRows.length, pendingApproval: pendingRows.length },
      },
      signals,
      cases,
    };
  }

  /**
   * One heatmap cell (factor × sleeve) drill-through for the risk page and dashboard modal. Contributors come from current holdings
   * (and fund NAV for the private sleeve) with their own line-item detail (quantity, price and date, portfolio, weight, share of the cell
   * score, headroom to the matched limit); the matched limit (when one exists for this factor/sleeve) is the real active limit. The
   * cell's loading is computed from holdings and stored prices where that data exists (same function as the heatmap), and the response
   * says which values are still indicative (`basis`). Lineage records cite the same holdings snapshot and risk-model version.
   */
  async cellDetail(factorParam: string, sleeveParam: string) {
    const factor = FACTORS.find((f) => f.toLowerCase() === factorParam.toLowerCase());
    const sleeve = SLEEVES.find((s) => s.key === sleeveParam.toLowerCase());
    if (!factor || !sleeve) throw new BadRequestException(`Unknown risk heatmap cell: ${factorParam} × ${sleeveParam}`);

    const [holdings, commitments, limitEval, limitViews] = await Promise.all([
      this.prisma.holding.findMany({
        where: { portfolio: { status: { not: 'CLOSED' } } },
        select: {
          portfolioId: true,
          securityId: true,
          quantity: true,
          currentPrice: true,
          marketValue: true,
          currency: true,
          valuationDate: true,
          priceSource: true,
          updatedAt: true,
          portfolio: { select: { id: true, ref: true, name: true } },
          security: { select: { ticker: true, name: true, assetClass: true, exchange: true, currency: true } },
        },
      }),
      this.prisma.commitment.findMany({ where: { status: 'ACTIVE' }, select: { id: true, nav: true, asOf: true, fund: { select: { ref: true, name: true } }, investor: { select: { legalName: true } } } }),
      this.limitEngine.evaluate(),
      this.limitsService.list({}),
    ]);

    const book = bookExposure(holdings, commitments.reduce((a, c) => a.add(D(c.nav)), D(0)));
    const { w, portfolioNav } = book;
    const sleeveWeightPct = r2(w(sleeve.key));

    // one price query serves the loading and the book VaR
    const loaded = await this.riskCalc.loadReturns(holdings.map((h) => h.securityId));
    const loadings = this.loadingsFor(holdings, commitments, loaded.series);
    const loading = loadings[factor][sleeve.key];
    // same formula as the heatmap in overview()
    const score = cellScore(loading.value, sleeveWeightPct);

    type Position = {
      kind: 'HOLDING' | 'FUND_NAV';
      securityId: string | null;
      ticker: string;
      name: string;
      marketValue: Prisma.Decimal;
      currency: string;
      exposureType: string;
      portfolioId: string | null;
      portfolio: { id: string; ref: string; name: string } | null;
      assetClass: AssetClass | null;
      quantity: string | null;
      price: string | null;
      priceDate: string | null;
      priceSource: string | null;
      /** fund NAV: the investor holding it */
      investor: string | null;
    };
    const toHolding = (h: (typeof holdings)[number], exposureType: string): Position => ({
      kind: 'HOLDING',
      securityId: h.securityId,
      ticker: h.security.ticker,
      name: h.security.name,
      marketValue: D(h.marketValue),
      currency: h.currency,
      exposureType,
      portfolioId: h.portfolio.id,
      portfolio: h.portfolio,
      assetClass: h.security.assetClass,
      quantity: h.quantity.toString(),
      price: h.currentPrice.toString(),
      priceDate: toISODate(h.valuationDate),
      priceSource: h.priceSource,
      investor: null,
    });
    const positions: Position[] =
      sleeve.key === 'private'
        ? [
            ...holdings.filter((h) => sleeveOf(h.security.assetClass) === 'private').map((h) => toHolding(h, 'Private investment')),
            ...commitments.map(
              (c): Position => ({
                kind: 'FUND_NAV',
                securityId: null,
                ticker: c.fund.ref,
                name: `${c.investor.legalName} · ${c.fund.name}`,
                marketValue: D(c.nav),
                currency: 'USD',
                exposureType: 'Fund NAV look-through',
                portfolioId: null,
                portfolio: null,
                assetClass: null,
                quantity: null,
                price: null,
                priceDate: toISODate(c.asOf),
                priceSource: 'Fund NAV statement',
                investor: c.investor.legalName,
              }),
            ),
          ]
        : holdings.filter((h) => sleeveOf(h.security.assetClass) === sleeve.key).map((h) => toHolding(h, exposureTypeFor(sleeve.key, h.security.exchange)));
    positions.sort((a, b) => b.marketValue.comparedTo(a.marketValue));
    const sleeveTotal = positions.reduce((a, p) => a.add(p.marketValue), D(0));

    // real whole-book VaR (same engine as everywhere else); the cell's share of it is an indicative allocation by score
    const riskMeasures = await this.riskMeasures(holdings, commitments, loaded);
    const varPct = riskMeasures.available ? riskMeasures.var1dPct : null;
    const riskContribution = varPct !== null ? r2((score / 100) * varPct) : null;
    const severeStress = riskContribution !== null ? r2(-(riskContribution * CELL_SEVERE_MULTIPLIER)) : null;

    // match a real active limit to this cell, when one applies (ILLIQUID for private/real, USD_EXPOSURE for FX,
    // LIQUIDITY_COVER_MIN for the liquidity factor, else ASSET_CLASS_MAX for the sleeve's underlying asset class)
    const matched = matchLimitForCell(factor, sleeve.key, limitEval.byLimit);
    const matchedMeta = matched ? limitViews.data.find((l) => l.id === matched.limitId) : undefined;
    const unitOf = (u: string): 'x' | '%' => (u === '×' ? 'x' : '%');
    const fmtU = (n: number, u: string) => (u === '×' ? `${n.toFixed(2)}×` : `${n.toFixed(1)}%`);

    /** Headroom of one contributor to the matched limit: position-level for the single-issuer limit, portfolio-level for the rest. */
    const limitFor = (p: Position, weightInPortfolioPct: number | null) => {
      if (!matched || !p.portfolioId) return null;
      const row = limitEval.rows.find((r) => r.metric === matched.metric && r.assetClass === matched.assetClass && r.portfolioId === p.portfolioId);
      if (!row) return null;
      const base = { ref: row.ref, label: limitLabel(row), unit: unitOf(row.unit), threshold: row.threshold, action: row.action };
      if (row.metric === 'SINGLE_ISSUER') {
        if (p.assetClass === 'CASH' || p.assetClass === 'FIXED_INCOME' || /\bETF\b/i.test(p.name) || weightInPortfolioPct === null) return null;
        const hr = r1(row.threshold - weightInPortfolioPct);
        return {
          ...base,
          scope: 'position' as const,
          current: r1(weightInPortfolioPct),
          headroom: hr,
          state: hr < 0 ? ('breach' as const) : weightInPortfolioPct >= row.threshold * row.warnFraction ? ('tight' as const) : ('within' as const),
          basis: `This position is ${weightInPortfolioPct.toFixed(1)}% of ${p.portfolio?.ref ?? 'its portfolio'} against the ${row.threshold.toFixed(1)}% single-issuer ceiling.`,
        };
      }
      return {
        ...base,
        scope: 'portfolio' as const,
        current: r1(row.current),
        headroom: r1(row.headroom),
        state: row.state === 'amber' ? ('tight' as const) : row.state,
        basis: `${limitLabel(row)} is measured for the whole portfolio (${p.portfolio?.ref ?? ''}): ${fmtU(row.current, row.unit)} against ${fmtU(row.threshold, row.unit)}.`,
      };
    };

    const contributors = positions.slice(0, 8).map((p) => {
      const cellSharePct = sleeveTotal.isZero() ? 0 : r1(D(p.marketValue).div(sleeveTotal).mul(100).toNumber());
      const pn = p.portfolioId ? (portfolioNav.get(p.portfolioId) ?? D(0)) : D(0);
      const weightInPortfolioPct = p.portfolioId && !pn.isZero() ? r2(D(p.marketValue).div(pn).mul(100).toNumber()) : null;
      return {
        kind: p.kind,
        securityId: p.securityId,
        ticker: p.ticker,
        name: p.name,
        exposureType: p.exposureType,
        marketValue: money(p.marketValue).toFixed(2),
        currency: p.currency,
        cellContributionPct: cellSharePct,
        /** points of the cell's 0..100 score this position accounts for */
        scoreContribution: r1((score * cellSharePct) / 100),
        severeStressPct: severeStress === null ? null : r2(severeStress * (cellSharePct / 100)),
        source: CELL_SOURCE_TAG,
        portfolioId: p.portfolioId,
        portfolio: p.portfolio,
        weightInPortfolioPct,
        quantity: p.quantity,
        price: p.price,
        priceDate: p.priceDate,
        priceSource: p.priceSource,
        investor: p.investor,
        limit: limitFor(p, weightInPortfolioPct),
      };
    });

    const limits = matched
      ? {
          matched: true as const,
          limitId: matched.limitId,
          ref: matched.ref,
          label: limitLabel(matched),
          unit: unitOf(matched.unit),
          threshold: matched.threshold,
          currentUsage: r1(matched.current),
          headroom: r1(matched.headroom),
          utilisationPct: r1(matched.usedPct),
          action: matched.action,
          state: matched.state === 'amber' ? ('tight' as const) : matched.state,
          version: matchedMeta?.version ?? 1,
          note: `From the active limit book (${matched.ref}).`,
        }
      : {
          matched: false as const,
          limitId: null,
          ref: null,
          label: null,
          unit: '%' as const,
          threshold: r1(Math.max(8, score * 0.32)),
          currentUsage: r1(score * 0.29),
          headroom: null,
          utilisationPct: null,
          action: null,
          state: null,
          version: null,
          note: 'No active limit maps directly to this factor/sleeve combination; values are an indicative illustration.',
        };

    // the scenario-lab inputs that stress this factor on its own (the lab has no credit-spread input: credit is proxied)
    const dflt = RISK_MODEL.defaults;
    const focusedStress = {
      equityShockPct: factor === 'Growth' ? dflt.equityShockPct : factor === 'Credit' ? -10 : 0,
      zwgShockPct: factor === 'FX' ? dflt.zwgShockPct : 0,
      ratesBps: factor === 'Rates' ? dflt.ratesBps : factor === 'Credit' ? 100 : 0,
      redemptionPct: factor === 'Liquidity' ? dflt.redemptionPct : 0,
      label: `${factor} × ${sleeve.label}`,
      note:
        factor === 'Credit'
          ? 'The scenario lab has no credit-spread input, so credit is proxied by a 10% equity fall and a 100 bps rates rise.'
          : `Applies only the ${factor.toLowerCase()} shock of the severe preset; the other shocks are set to zero.`,
    };

    const asOfIso = holdings.reduce<Date | null>((a, h) => (!a || h.updatedAt > a ? h.updatedAt : a), null);
    const asOf = asOfIso ? toISODate(asOfIso) : toISODate(todayUtc());
    const lineage = [
      {
        block: 'Positions',
        title: 'IBOR position snapshot',
        note: `${positions.length} position${positions.length === 1 ? '' : 's'} in the ${sleeve.label.toLowerCase()} sleeve · as of ${asOf} · portfolio and sleeve mapping applied.`,
        recordId: `IBOR.POSITIONS/${asOf}`,
      },
      {
        block: 'Market data',
        title: 'Approved price & FX snapshot',
        note: riskMeasures.priceSources.length ? `Prices from ${riskMeasures.priceSources.join(', ')}.` : 'Controlled market close and approved FX set used for exposure conversion.',
        recordId: `MD.PRICES-FX/${asOf}/CLOSE`,
      },
      {
        block: 'Risk model',
        title: `${factor} loading ${loading.value.toFixed(2)} · ${loading.basis}`,
        note: `${loading.note} Model version ${RISK_MODEL.version} · ${riskMeasures.model}.`,
        recordId: `MODEL.RISK/${RISK_MODEL.version}/${factor.toUpperCase()}`,
      },
      {
        block: 'Cell output',
        title: `${factor} × ${sleeve.label} · ${score}/100`,
        note: 'Calculated from mapped positions, the factor loading above and current effective limits.',
        recordId: `RISK-CUBE/${factor.toUpperCase()}/${sleeve.key.toUpperCase()}/${asOf}`,
      },
    ];

    return {
      asOf,
      factor,
      sleeve: { key: sleeve.key, label: sleeve.label },
      score,
      mappedExposure: money(sleeveTotal).toFixed(2),
      weightPct: sleeveWeightPct,
      riskContribution,
      severeStress,
      // what each headline value rests on: 'computed' from holdings and stored prices, 'indicative' (a fixed constant or an allocation by score), 'limit-book' (a real active limit)
      loading: { value: loading.value, basis: loading.basis, note: loading.note },
      basis: {
        score: loading.basis,
        mappedExposure: 'computed' as const,
        riskContribution: 'indicative' as const,
        severeStress: 'indicative' as const,
        limit: matched ? ('limit-book' as const) : ('indicative' as const),
      },
      focusedStress,
      contributors,
      limits,
      lineage,
    };
  }

  /** Factor loadings per sleeve: measured from holdings and stored prices where possible, indicative constants elsewhere. */
  private loadingsFor(
    holdings: Array<{ securityId: string; marketValue: Prisma.Decimal; currency: string; security: { assetClass: AssetClass; exchange: string | null } }>,
    commitments: Array<{ nav: Prisma.Decimal }>,
    series: Map<string, ReturnSeries>,
  ): LoadingMatrix {
    const lh: LoadingHolding[] = holdings.map((h) => ({
      securityId: h.securityId,
      sleeve: sleeveOf(h.security.assetClass),
      value: h.marketValue.toNumber(),
      fxLinked: h.currency !== 'USD' || (!!h.security.exchange && LOCAL_EXCHANGES.includes(h.security.exchange)),
    }));
    return computeLoadings({ holdings: lh, privateFundNav: commitments.reduce((a, c) => a.add(D(c.nav)), D(0)).toNumber(), series, fallback: LOADINGS });
  }

  /**
   * REAL: historical-simulation 1-day VaR and expected shortfall for the whole book (holdings plus private-fund NAV) and for each
   * portfolio. Confidence and window come from the `risk.params` setting. See risk-calc.ts for the method and its limits.
   */
  private async riskMeasures(
    holdings: Array<{ securityId: string; marketValue: Prisma.Decimal; portfolioId: string; portfolio: { id: string; ref: string; name: string }; security: { ticker: string; assetClass: AssetClass } }>,
    commitments: Array<{ nav: Prisma.Decimal; fund: { ref: string } }>,
    loaded?: Awaited<ReturnType<RiskCalcService['loadReturns']>>,
  ) {
    const pos = (h: (typeof holdings)[number]): VarPosition => ({ securityId: h.securityId, label: h.security.ticker, assetClass: h.security.assetClass, value: h.marketValue.toNumber() });
    const portfolios = new Map<string, { id: string; ref: string; name: string }>();
    for (const h of holdings) portfolios.set(h.portfolioId, h.portfolio);
    const books: VarBook[] = [
      { key: 'whole', positions: [...holdings.map(pos), ...commitments.map((c): VarPosition => ({ securityId: null, label: c.fund.ref, assetClass: 'FUND_NAV', value: c.nav.toNumber() }))] },
      ...Array.from(portfolios.keys()).map((id) => ({ key: id, positions: holdings.filter((h) => h.portfolioId === id).map(pos) })),
    ];
    const out = await this.riskCalc.varFor(books, loaded);
    const v = out.get('whole')!;
    return {
      var1dPct: v.var1dPct,
      esPct: v.esPct,
      varDeltaBps: v.varDeltaBps,
      basis: v.available ? `${v.model}. Stored closes applied to current holdings; ${v.unpricedPct.toFixed(1)}% of NAV has no price series and counts as zero variance.` : (v.reason ?? 'Not available'),
      // additive
      available: v.available,
      reason: v.reason,
      model: v.model,
      confidence: v.confidence,
      windowDays: v.windowDays,
      observations: v.observations,
      from: v.from,
      to: v.to,
      var1dUsd: v.var1dUsd,
      esUsd: v.esUsd,
      pricedPct: v.pricedPct,
      cashPct: v.cashPct,
      unpricedPct: v.unpricedPct,
      unpriced: v.unpriced,
      priceSources: v.priceSources,
      byPortfolio: Array.from(portfolios.values())
        .sort((x, y) => x.ref.localeCompare(y.ref))
        .map((p) => {
          const r = out.get(p.id)!;
          return { id: p.id, ref: p.ref, name: p.name, available: r.available, reason: r.reason, var1dPct: r.var1dPct, esPct: r.esPct, var1dUsd: r.var1dUsd, observations: r.observations, pricedPct: r.pricedPct, unpricedPct: r.unpricedPct };
        }),
    };
  }
}
