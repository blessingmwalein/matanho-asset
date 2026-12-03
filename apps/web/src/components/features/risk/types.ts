export type { Limit, LimitEvaluationResponse } from './limits-data';
export type { LimitEvaluation } from '@nexus/shared';

/** Response of GET /insights/risk. Blocks with `indicative: true` are sample / assumption based (see API risk.service.ts). */
export type Ind<T> = T & { indicative: true };

export type LimitState = 'within' | 'tight' | 'breach';

export interface LimitRow {
  key: string;
  label: string;
  scope: string;
  unit: '%' | 'x';
  direction: 'max' | 'min';
  current: number;
  stress: number;
  threshold: number;
  headroom: number;
  action: 'Approval' | 'Warn' | 'Block';
  state: LimitState;
  utilisationPct: number;
  href: string;
  /** Present once the limit book is backed by the limit register */
  limitId?: string;
  ref?: string;
  version?: number;
  /** ACTIVE for limits in force; a limit awaiting approval can be listed with PENDING_APPROVAL */
  status?: 'DRAFT' | 'PENDING_APPROVAL' | 'ACTIVE' | 'RETIRED';
}

export interface SleevePosition {
  label: string;
  sub: string;
  marketValue: string;
  weightPct: number;
}

export interface Sleeve {
  key: 'listed' | 'fixed' | 'private' | 'real' | 'cash';
  label: string;
  marketValue: string;
  weightPct: number;
  positionCount: number;
  positions: SleevePosition[];
}

export interface RiskModel {
  fixedIncomeDurationYears: number;
  privateAssetBeta: number;
  fixedIncomeLiquidityFactor: number;
  baselineOutflowPct: number;
  inflowOffset: number;
  liquidationCostPct: { cash: number; fixedIncome: number; equity: number };
  stress: { outflowMultiplier: number; liquidHaircut: number };
  defaults: { equityShockPct: number; zwgShockPct: number; ratesBps: number; redemptionPct: number };
  version: string;
  policy: { minLiquidityCover: number; nearLimitFraction: number };
  severe: { equityShockPct: number; zwgShockPct: number; ratesBps: number; redemptionPct: number; impactPct: number };
}

export interface ScenarioExposure {
  navUsd: number;
  cashUsd: number;
  fixedIncomeUsd: number;
  callsDue30dUsd: number;
  equityPct: number;
  fixedIncomePct: number;
  privatePct: number;
  cashPct: number;
  fxLinkedPct: number;
}

export interface VarPortfolioRow {
  id: string;
  ref: string;
  name: string;
  available: boolean;
  reason: string | null;
  var1dPct: number | null;
  esPct: number | null;
  var1dUsd: number | null;
  observations: number;
  pricedPct: number;
  unpricedPct: number;
}

export interface RiskMeasures {
  var1dPct: number | null;
  esPct: number | null;
  /** change against the same holdings one observation earlier, in bps of value; null when that window is too short */
  varDeltaBps: number | null;
  basis: string;
  available: boolean;
  reason: string | null;
  /** e.g. "Historical simulation · 99% · 250d window · 250 obs" */
  model: string;
  confidence: number;
  windowDays: number;
  observations: number;
  from: string | null;
  to: string | null;
  var1dUsd: number | null;
  esUsd: number | null;
  pricedPct: number;
  cashPct: number;
  /** share with no price series (private and appraisal-valued assets, fund NAV): counted as zero variance */
  unpricedPct: number;
  unpriced: string[];
  priceSources: string[];
  byPortfolio: VarPortfolioRow[];
  indicative?: true;
}

export interface Signal {
  id: string;
  title: string;
  sub: string;
  badge: string;
  tone: 'red' | 'amber' | 'blue';
  href: string;
  indicative?: true;
}

export interface CaseRow {
  id: string;
  kind: 'APPLICATION' | 'KYC' | 'EXCEPTION' | 'CASE';
  title: string;
  sub: string;
  badge: string;
  href: string;
}

export interface RiskOverview {
  asOf: string;
  totals: { nav: string; holdings: string; commitmentNav: string; cash: string; fixedIncome: string };
  exposure: { equityPct: number; fixedIncomePct: number; privatePct: number; realPct: number; cashPct: number; fxLinkedPct: number; usdPct: number; illiquidPct: number };
  singleIssuer: { ticker: string; name: string; portfolioId: string; portfolioName: string; pct: number } | null;
  liquidity: {
    liquid: string;
    callsDue30d: string;
    baselineOutflow: string;
    cover: number;
    basis: string;
    upcomingCalls: Array<{ ref: string; amount: string; dueDate: string | null; status: string; fund: string }>;
  };
  /** REAL: the downside-scenario 30-day cover from the liquidity engine */
  stressCover: { cover: number; scenario?: string; basis?: string };
  posture: Ind<{
    state: 'within' | 'amber' | 'breach';
    headline: string;
    body: string;
    closest: { label: string; utilisationPct: number; headroom: number; unit: '%' | 'x' };
    severeStressPct: number;
  }>;
  /** `openCases`, `criticalCases` and `caseReviews` come from the compliance case register (limit-breach cases are counted under `humanAction.limits`, not twice) */
  compliance: { total: number; enhancedReviews: number; kycReviews: number; exceptions: number; openCases?: number; criticalCases?: number; caseReviews?: number };
  humanAction: { total: number; limits: number; compliance: number };
  /** REAL: historical-simulation VaR / expected shortfall from stored prices. Values are null (with `reason`) when there is not enough price history. */
  riskMeasures: RiskMeasures;
  /** REAL: forward liquidity path from the liquidity engine (base case and downside scenario) */
  forward: { floor: number; floorRef?: string | null; points: Array<{ day: number; date: string; label: string; current: number; stress: number }>; assumptions: Record<string, number>; basis?: string; stressScenario?: string };
  budget: Ind<{ rows: Array<{ key: string; label: string; pct: number; derived: boolean }>; utilisationPct: number; availablePct: number; note: string }>;
  factors: Ind<{ rows: Array<{ key: string; label: string; blurb: string; action: string; current: number; severe: number }> }>;
  /** `basis[row][col]` says whether the cell's factor loading was computed from holdings and stored prices or is still an indicative constant */
  heatmap: Ind<{ rows: string[]; cols: Array<{ key: Sleeve['key']; label: string }>; scores: number[][]; basis?: Array<Array<'computed' | 'indicative'>>; computedCells?: number; totalCells?: number; note?: string }>;
  sleeves: Sleeve[];
  scenario: { inputs: ScenarioExposure; model: Ind<RiskModel> };
  sources: {
    positions: { count: number; commitments: number; asOf: string | null; updatedAt: string | null; status: 'Current' | 'Stale' };
    prices: { securities: number; oldest: string | null; latest: string | null; staleCount: number; status: 'Current' | 'Stale' };
    policy: { effective: string; limits: number; status: string; indicative?: true };
    model: Ind<{ version: string; status: string; note: string }>;
  };
  sourceCoverage: { current: number; total: number; indicative: number };
  /** `indicative` is only present while the block is still sample-based (the UI shows the tag only then) */
  limitBook: { rows: LimitRow[]; note: string; indicative?: true };
  signals: Signal[];
  cases: CaseRow[];
}

export const RISK_KEY = ['insights', 'risk'] as const;

export const fmtX = (n: number, dp = 2) => `${n.toFixed(dp)}×`;
export const fmtSignedPct = (n: number, dp = 2) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${Math.abs(n).toFixed(dp)}%`;
export const fmtUsdM = (n: number) => `${n < 0 ? '−' : ''}US$ ${(Math.abs(n) / 1e6).toFixed(2)}m`;
