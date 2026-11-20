import type { ForecastKind, ForecastScenario, ForecastStatus, LiquiditySourceKind, PacingProfile } from '@nexus/shared';

/** Response of GET /insights/private-markets (money in stored blocks is a decimal string; chart arrays are plain numbers). */
export type Scenario = 'base' | 'downside' | 'upside';
export type Horizon = '90D' | '6M' | '12M';
export type FlowMode = 'gross' | 'net';

/** Lower-case scenario used by the page controls to the upper-case scenario stored on forecast items. */
export const scenarioKey = (s: Scenario): ForecastScenario => s.toUpperCase() as ForecastScenario;

export interface PmMonth {
  key: string; // YYYY-MM
  label: string; // Sep
  fullLabel: string; // Sep 2026
  /** issued notices */
  callsReal: number;
  /** always 0 (forecast items are stored data now); kept so older consumers keep working */
  callsIndicative: number;
  /** stored forecast calls, scenario-adjusted */
  callsForecast: number;
  calls: number;
  distReal: number;
  distIndicative: number;
  distForecast: number;
  dist: number;
  fees: number;
  net: number;
  closing: number;
}

export interface ScenarioParams {
  callMultiplier: number;
  distributionMultiplier: number;
  distributionDelayDays: number;
}

export interface PmForecast {
  months: PmMonth[];
  projectedCalls: number;
  projectedDistributions: number;
  netTotal: number;
  openingLiquidity: number;
  houseFloor: number;
  /** the 30-day cover: the same number as the limit book, the dashboard and the risk page */
  cover: number | null;
  minCover: number;
  minCoverRef?: string | null;
  coverState: 'above' | 'below' | 'none';
  realCallsInWindow: number;
  coverHorizon?: number | null;
  horizonDays?: number;
  basis?: string;
}

export interface PmLiquiditySummary {
  scenario: ForecastScenario;
  scenarioParams: ScenarioParams;
  cover30: number | null;
  coverHorizon: number | null;
  days: number;
  resources: { total: number; bookCash: number; bookFixedLiquid: number; fixedIncomeFactor: number; houseCash: number; tbillMmf: number; committedLine: number; reserved: number };
  baseline: { pct: number; bookTotal: number; amount30: number };
  outflows30: { issuedCalls: number; forecastCalls: number; forecastOther: number; baseline: number; total: number };
  inflows30: number;
  inflowsCounted: false;
  excluded: { forecastItems: number; sources: number; pastDueForecast: number };
  basis: string;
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
  isHouse?: boolean;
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
  holder?: 'house' | 'mixed' | 'clients';
  pacingProfile?: PacingProfile | null;
  pacingLabel?: string | null;
  forecastCalls?: string;
  forecastCallItems?: number;
  commitments: PmCommitmentRow[];
  events: PmFundEvent[];
}

export type PmInventoryRow = PmRealRow;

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
    netCashflow90d: { value: number; scenarioLabel: string };
  };
  openingLiquidity: { value: string; cash: string; shortTerm: string; basis: string; committedLine?: string; reserved?: string };
  forecast: PmForecast;
  liquidity?: PmLiquiditySummary;
  /** the scenario levers from the liquidity.scenarios setting */
  scenarios?: Record<ForecastScenario, ScenarioParams>;
  waterfall: PmWaterfallRow[];
  nextEvents: PmEvent[];
  exceptions: PmException[];
  inventory: { real: PmRealRow[] };
  valuations: Array<{ id: string; fund: string; fundRef: string; investor: string; nav: string; asOf: string; ageDays: number; stale: boolean }>;
  capitalCalls: Array<{ ref: string; kind: string; amount: string; issueDate: string; dueDate: string | null; status: string; fund: string; investor: string }>;
  lineage: Array<{ item: string; source: 'real' | 'indicative'; basis: string }>;
}

/** GET /private-markets/forecast-items */
export interface PmForecastItem {
  id: string;
  fundId: string | null;
  fundRef: string | null;
  fundName: string | null;
  portfolioId: string | null;
  kind: ForecastKind;
  scenario: ForecastScenario;
  expectedDate: string;
  amount: string;
  currency: string;
  probability: number;
  status: ForecastStatus;
  label: string | null;
  capitalCallId: string | null;
}

/** GET /private-markets/liquidity-sources */
export interface PmLiquiditySource {
  id: string;
  kind: LiquiditySourceKind;
  name: string;
  amount: string;
  currency: string;
  asOf: string;
  note: string | null;
  isActive: boolean;
}

/** POST /private-markets/investments/preview */
export interface PmInvestmentPreview {
  fundRef: string;
  uncalled: string;
  profile: PacingProfile;
  drawdownMonths: number;
  generated: boolean;
  items: Array<{ date: string; amount: string; label: string }>;
  total: string;
}

/** Query keys shared by the private-markets components so one invalidation refreshes everything that reads the same records. */
export const PM_KEYS = {
  overview: ['insights', 'private-markets'] as const,
  forecastItems: ['private-markets', 'forecast-items'] as const,
  sources: ['private-markets', 'liquidity-sources'] as const,
};
/** Everything that depends on forecast items, sources or funds: the overview page, the risk page, the dashboard and the limit book. */
export const PM_INVALIDATE: ReadonlyArray<readonly string[]> = [PM_KEYS.overview, PM_KEYS.forecastItems, PM_KEYS.sources, ['insights', 'risk'], ['dashboard'], ['limits']];
