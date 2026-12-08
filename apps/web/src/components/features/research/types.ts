export interface CoverageRow {
  id: string;
  ticker: string;
  name: string;
  sector: string | null;
  exchange: string | null;
  currency: string;
  lastPrice: string;
  dayChangePct: number | null;
  recommendation: string | null;
}

export interface ResearchSummary {
  issuerWorkspaces: number;
  researchPacksLoaded: number;
  modelsRequiringReview: number;
  icQueue: number;
  securitiesCovered: number;
  portfolioCount: number;
  sourcesToCheck: number;
  /** What has actually been captured (drives the banner): EMPTY until an investment case, model, filing or note exists. */
  coverage: {
    status: 'EMPTY' | 'LOADED';
    coveredIssuers: number;
    universe: number;
    filings: number;
    notes: number;
    models: number;
    /** newest stored price date of the equity universe (YYYY-MM-DD) */
    latestPriceDate: string | null;
    lastResearchAt: string | null;
  };
}

export interface ValuationModel {
  revenueGrowthPct: number;
  ebitdaMarginPct: number;
  discountRatePct: number;
  targetPrice: string;
  recommendation: string;
  conviction: string;
  updatedAt: string;
  /** basis VOLATILITY = measured from stored price history; INDICATIVE = a fixed band, not measured. basisLabel says which and why. */
  sensitivity: { bandPct: number; basis: 'VOLATILITY' | 'INDICATIVE'; basisLabel: string; bear: number | null; base: number | null; bull: number | null };
  /** Extended model inputs for Investment Lab */
  baseEps?: number | null;
  epsGrowthPct?: number | null;
  exitMultiple?: number | null;
  projectionHorizonYears?: number | null;
  investmentRating?: string | null;
}

export interface InvestmentCase {
  thesis: string | null;
  internalTarget: string | null;
  upsidePct: number | null;
  conviction: string | null;
  updatedAt: string;
  primaryCatalyst?: string | null;
  keyRisk?: string | null;
  screeningScore?: number | null;
}

export interface ResearchFiling {
  id: string;
  title: string;
  source: string;
  period: string | null;
  filedAt: string | null;
  facts: Record<string, string>;
  importedAt: string;
  status?: 'Review' | 'Sample' | 'Draft';
}

export interface ResearchNote {
  id: string;
  kind: 'JOURNAL' | 'CATALYST' | 'RISK' | 'READTHROUGH';
  body: string;
  filingId: string | null;
  createdAt: string;
}

/** Portfolio exposure for a single security in a given portfolio */
export interface SecurityPortfolioExposure {
  portfolioId: string;
  portfolioName: string;
  currentWeightPct: number;
  targetWeightPct: number;
  limitPct: number;
  nav: number;
  currency: string;
  withinLimit: boolean;
  headroomPct: number;
  sectorExposurePct: number;
  availableLiquidityPct: number;
}

/** Screening factor scores 0-100 */
export interface ScreeningFactors {
  value: number;
  quality: number;
  growth: number;
  momentum: number;
}

/** Peer comparator */
export interface PeerComparable {
  ticker: string;
  name: string;
  isPrimary: boolean;
  pe: number | null;
  forwardGrowthPct: number | null;
  evEbitda: number | null;
}

/** Open review item */
export interface ReviewItem {
  id: string;
  title: string;
  description: string;
  priority: 'high' | 'medium' | 'low';
  actionPath?: string;
}

/** IC case for the IC decision tab */
export interface InvestmentCommitteeCase {
  id: string;
  ref: string;
  status: 'Draft' | 'Submitted' | 'RiskCleared' | 'Approved' | 'Rejected' | 'OrderProposed';
  recommendation: string | null;
  targetWeightPct: number | null;
  proposedValueUsd: number | null;
  investmentRationale: boolean;
  sourceEvidence: boolean;
  reviewedValuation: boolean;
  mandateConcentration: boolean;
  independentRiskReview: boolean;
  approvalHistory: Array<{ event: string; actor: string | null; ts: string | null; note?: string }>;
  portfolioId: string | null;
}

export interface IssuerWorkspace {
  id: string;
  ticker: string;
  name: string;
  sector: string | null;
  exchange: string | null;
  currency: string;
  price: { last: number; asOf: string; changePct: number | null; delayed: true };
  recommendation: string | null;
  investmentCase: InvestmentCase | null;
  valuationModel: ValuationModel | null;
  filings: ResearchFiling[];
  latestAnnualReport: { period: string | null; source: string } | null;
  notes: ResearchNote[];
  issuerRisk: { pct: number; thresholdPct: number | null };
  /** Extended data for the new tabs */
  portfolioExposure?: SecurityPortfolioExposure | null;
  screeningFactors?: ScreeningFactors | null;
  peers?: PeerComparable[];
  reviewItems?: ReviewItem[];
  icCase?: InvestmentCommitteeCase | null;
  /** Synthetic activity feed for "What changed" */
  recentActivity?: Array<{ title: string; description: string; date: string; kind: 'filing' | 'model' | 'portfolio' | 'case' }>;
  /** Reported financials table data */
  financialsTable?: {
    reportingBasis: string;
    displayCurrency: string;
    lastIngested: string;
    normalisation: string;
    rows: Array<{ metric: string; fy2023: number | null; fy2024: number | null; fy2025: number | null; trend3y: number | null }>;
  };
}

export interface PricePoint {
  date: string;
  close: number;
}

export interface IcPackAgendaRow {
  ref: string;
  proposal: string;
  amount: string;
  portfolioImpact: string;
  decision: string;
}

export interface IcPack {
  id: string;
  ref: string;
  title: string;
  reportingPeriod: string;
  currency: string;
  classification: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PUBLISHED' | 'REJECTED';
  version: number;
  sections: Record<string, string>;
  agenda: IcPackAgendaRow[];
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

export interface IcPackDetail extends IcPack {
  outline: ReadonlyArray<{ id: string; label: string }>;
  liveData: {
    aum: string;
    ytdReturnPct: number | null;
    benchmarkPct: number | null;
    cash: string;
    cashPct: number;
    activeBreaches: number;
  };
}

export const RECOMMENDATION_LABELS: Record<string, string> = {
  BUY: 'Buy',
  ACCUMULATE: 'Accumulate',
  HOLD: 'Hold',
  REDUCE: 'Reduce',
  SELL: 'Sell',
  REVIEW: 'Review',
};

export const CONVICTIONS = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C'] as const;

/** Prices below 1.00 (ZSE penny stocks) keep four decimals; the rest two, as quoted. */
export const priceDecimals = (value: number | string | null | undefined) => (Math.abs(Number(value)) >= 1 ? 2 : 4);
