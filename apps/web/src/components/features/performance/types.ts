/** Response of GET /insights/performance. Percent values are plain numbers (12.84 = 12.84%); attribution effects are in bps. */
export type PerfPeriod = '1M' | '3M' | 'YTD' | '1Y';
export type PerfView = 'cumulative' | 'active' | 'drawdown';

export interface PerfSeriesPoint {
  date: string;
  value: number;
  benchmark: number | null;
}

export interface PerfBridge {
  indicative: true;
  components: Array<{ key: string; label: string; value: number }>;
  total: number;
  largest: { text: string; note: string } | null;
}

export interface PerfAttributionRow {
  key: string;
  label: string;
  avgWeight: number;
  benchmarkWeight: number;
  allocation: number;
  selection: number | null;
  interaction: number | null;
  totalActive: number;
}

export interface PerfAttribution {
  indicative: true;
  rows: PerfAttributionRow[];
  other: { label: string; total: number };
  total: number;
}

export interface PerfGovernanceItem {
  key: string;
  label: string;
  detail: string;
  state: 'ok' | 'warn';
  indicative: boolean;
}

export interface PerfData {
  empty: false;
  asOf: string;
  period: PerfPeriod;
  portfolios: Array<{ id: string; ref: string; name: string; nav: string }>;
  portfolio: { id: string; ref: string; name: string; benchmark: string | null; baseCurrency: string; nav: string; inceptionDate: string };
  range: { from: string | null; to: string | null; points: number };
  basis: string;
  state: string;
  series: PerfSeriesPoint[];
  kpis: {
    portfolioReturn: number | null;
    benchmarkReturn: number | null;
    activeReturn: number | null;
    trackingError: number | null;
    informationRatio: number | null;
    rollingObservations: number;
    pending: number;
  };
  bridge: PerfBridge | null;
  attribution: PerfAttribution | null;
  governance: { items: PerfGovernanceItem[]; pending: number };
}

export interface PerfEmpty {
  empty: true;
  portfolios: [];
}
