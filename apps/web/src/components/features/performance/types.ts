import type { LockStatus, PerformanceCheck } from '@nexus/shared';

/**
 * Response of GET /insights/performance. Percent values are plain numbers (12.84 = 12.84%); attribution effects are in bps.
 * Everything is computed from stored records; a value the data cannot support is null and `reasons` says why.
 */
export type PerfPeriod = '1M' | '3M' | 'YTD' | '1Y';
export type PerfView = 'cumulative' | 'active' | 'drawdown';

export interface PerfSeriesPoint {
  date: string;
  /** reported NAV (flows included) */
  value: number;
  nav: number;
  /** cumulative time-weighted index (flows neutralised) on the first NAV's scale */
  twr: number | null;
  /** cumulative benchmark index on the same scale */
  benchmark: number | null;
  /** net external flow booked in the sub-period that ends on this date */
  flow: number;
}

export interface PerfBridge {
  components: Array<{ key: string; label: string; value: number; note?: string }>;
  total: number;
  largest: { text: string; note: string } | null;
}

export interface PerfAttributionRow {
  key: string;
  label: string;
  /** portfolio weight at the start of the period (%) */
  avgWeight: number;
  endWeight: number;
  benchmarkWeight: number;
  portfolioReturn: number | null;
  benchmarkReturn: number | null;
  allocation: number;
  selection: number | null;
  interaction: number | null;
  totalActive: number;
}

export interface PerfAttribution {
  rows: PerfAttributionRow[];
  other: { label: string; total: number };
  total: number;
  details: {
    buyAndHold: { portfolio: number; benchmark: number } | null;
    reconstruction: { startValue: string; navAtStart: string; differencePct: number | null; issues: string[] } | null;
    pricing: { coveragePct: number; fallbacks: string[] } | null;
    currencyNote: string | null;
  };
}

export interface PerfGovernanceItem {
  key: string;
  label: string;
  detail: string;
  state: 'ok' | 'warn' | 'fail';
  indicative: boolean;
}

export interface PerfSubPeriod {
  from: string;
  to: string;
  days: number;
  startNav: string;
  endNav: string;
  netFlow: string;
  weightedFlow: string;
  returnPct: number | null;
  benchmarkPct: number | null;
  reason: string | null;
}

export interface OfficialReturn {
  ref: string;
  periodStart: string;
  periodEnd: string;
  twr: number;
  benchmarkReturn: number | null;
  activeReturn: number | null;
  decidedAt: string | null;
}

export interface PerfData {
  empty: false;
  asOf: string;
  period: PerfPeriod;
  portfolios: Array<{ id: string; ref: string; name: string; nav: string }>;
  portfolio: { id: string; ref: string; name: string; benchmark: string | null; benchmarkId: string | null; benchmarkKey: string | null; benchmarkName: string | null; baseCurrency: string; nav: string; inceptionDate: string };
  benchmarks: Array<{ id: string; key: string; name: string }>;
  range: { from: string | null; to: string | null; points: number };
  basis: string;
  state: string;
  stateDetail: string;
  official: OfficialReturn | null;
  officialReturns: OfficialReturn[];
  pendingLocks: number;
  series: PerfSeriesPoint[];
  kpis: {
    portfolioReturn: number | null;
    benchmarkReturn: number | null;
    activeReturn: number | null;
    trackingError: number | null;
    informationRatio: number | null;
    rollingObservations: number;
    pending: number;
    simpleReturn: number | null;
    officialReturn: number | null;
  };
  reasons: { portfolioReturn: string | null; benchmarkReturn: string | null; attribution: string | null };
  subPeriods: PerfSubPeriod[];
  bridge: PerfBridge | null;
  attribution: PerfAttribution | null;
  governance: { items: PerfGovernanceItem[]; pending: number };
  method: { returnMethod: string; benchmarkMethod: string; attributionMethod: string; limits: string[]; valuation: string };
}

export interface PerfEmpty {
  empty: true;
  portfolios: [];
}

/* ── benchmarks (GET /performance/benchmarks) ── */
export interface BenchmarkRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  currency: string;
  isActive: boolean;
  weightsEffectiveFrom: string | null;
  weightSets: number;
  weights: Array<{ assetClass: string; label: string; weightPct: number }>;
  coverage: Array<{ assetClass: string; label: string; from: string | null; to: string | null; levels: number }>;
  portfolios: Array<{ id: string; ref: string; name: string }>;
}

export interface IndexImportResult {
  dryRun: boolean;
  rowsRead: number;
  accepted: number;
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: Array<{ line: number; reason: string; raw: string }>;
  benchmarks: string[];
  from: string | null;
  to: string | null;
}

/* ── locks (GET /performance/locks) ── */
export interface PerfLock {
  id: string;
  ref: string;
  portfolioId: string;
  portfolioRef: string;
  portfolioName: string;
  periodStart: string;
  periodEnd: string;
  twr: number;
  benchmarkReturn: number | null;
  activeReturn: number | null;
  checks: PerformanceCheck[];
  failing: number;
  warnings: number;
  status: LockStatus;
  statusLabel: string;
  preparedBy: string | null;
  preparedById: string;
  preparedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

export interface LockPreview {
  portfolio: { id: string; ref: string; name: string; baseCurrency: string };
  periodStart: string;
  periodEnd: string;
  valuationDates: string[];
  twr: { pct: number | null; reason: string | null; simplePct: number | null; subPeriods: PerfSubPeriod[] };
  benchmark: { assigned: { id: string; key: string; name: string } | null; pct: number | null; reason: string | null };
  activeReturn: number | null;
  checks: PerformanceCheck[];
  failing: number;
  warnings: number;
  canPrepare: boolean;
  blockedReason: string | null;
  existing: { pending: string | null; locked: string | null };
}
