/** Response of GET /insights/private-markets (money in real blocks is a decimal string; chart arrays are plain numbers). */
export type Scenario = 'base' | 'downside' | 'upside';
export type Horizon = '90D' | '6M' | '12M';
export type FlowMode = 'gross' | 'net';

export interface PmMonth {
  key: string; // YYYY-MM
  label: string; // Sep
  fullLabel: string; // Sep 2026
  callsReal: number;
  callsIndicative: number;
  calls: number;
  distReal: number;
  distIndicative: number;
  dist: number;
  fees: number;
  net: number;
  closing: number;
}

export interface PmForecast {
  indicative: true;
  months: PmMonth[];
  projectedCalls: number;
  projectedDistributions: number;
  netTotal: number;
  openingLiquidity: number;
  houseFloor: number;
  cover: number | null;
  minCover: number;
  coverState: 'above' | 'below' | 'none';
  realCallsInWindow: number;
}

export interface PmWaterfallRow {
  key: string;
  label: string;
  value: number;
  source: 'real' | 'indicative';
}

export interface PmEvent {
  id: string;
  date: string;
  confidence: number | null;
  confidenceLabel: string;
  title: string;
  plan: string;
  net: number;
  kind: string;
  source: 'real' | 'indicative';
}

export interface PmExceptionTarget {
  kind: 'vehicle' | 'link' | 'model' | 'info';
  ref?: string;
  href?: string;
}

export interface PmException {
  id: string;
  severity: 'red' | 'amber' | 'blue';
  title: string;
  detail: string;
  action: string;
  target: PmExceptionTarget;
  indicative: boolean;
}

export interface PmCommitmentRow {
  id: string;
  investor: string;
  investorRef: string;
  amount: string;
  called: string;
  distributed: string;
  nav: string;
  unfunded: string;
  irr: number | null;
  tvpi: number | null;
  dpi: number | null;
  asOf: string;
}

export interface PmFundEvent {
  ref: string;
  kind: string;
  amount: string;
  issueDate: string;
  dueDate: string | null;
  status: string;
  investor: string;
}

export interface PmRealRow {
  key: string;
  kind: 'real';
  name: string;
  ref: string;
  typeKey: string;
  type: string;
  vintage: number | null;
  commitment: string;
  called: string;
  distributed: string;
  nav: string;
  unfunded: string;
  irr: number | null;
  tvpi: number | null;
  dpi: number | null;
  asOf: string;
  commitments: PmCommitmentRow[];
  events: PmFundEvent[];
}

export interface PmSampleRow {
  key: string;
  kind: 'indicative';
  name: string;
  ref: string;
  typeKey: string;
  type: string;
  commitment: string;
  nav: string;
  unfunded: string | null;
  irr: number;
}

export type PmInventoryRow = PmRealRow | PmSampleRow;

export interface PmOverview {
  asOf: string;
  currency: string;
  scenario: Scenario;
  scenarioLabel: string;
  horizon: Horizon;
  kpis: {
    privateNav: string;
    pctOfWhole: number;
    totalAum: string;
    unfunded: string;
    vehicles: number;
    netCashflow90d: { value: number; scenarioLabel: string; indicative: true };
  };
  openingLiquidity: { value: string; cash: string; shortTerm: string; basis: string };
  forecast: PmForecast;
  waterfall: PmWaterfallRow[];
  nextEvents: PmEvent[];
  exceptions: PmException[];
  inventory: { real: PmRealRow[]; samples: { indicative: true; rows: PmSampleRow[] } };
  valuations: Array<{ id: string; fund: string; fundRef: string; investor: string; nav: string; asOf: string; ageDays: number; stale: boolean }>;
  capitalCalls: Array<{ ref: string; kind: string; amount: string; issueDate: string; dueDate: string | null; status: string; fund: string; investor: string }>;
  lineage: Array<{ item: string; source: 'real' | 'indicative'; basis: string }>;
}
