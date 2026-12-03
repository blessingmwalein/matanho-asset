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
}

export interface InvestmentCase {
  thesis: string | null;
  internalTarget: string | null;
  upsidePct: number | null;
  conviction: string | null;
  updatedAt: string;
}

export interface ResearchFiling {
  id: string;
  title: string;
  source: string;
  period: string | null;
  filedAt: string | null;
  facts: Record<string, string>;
  importedAt: string;
}

export interface ResearchNote {
  id: string;
  kind: 'JOURNAL' | 'CATALYST' | 'RISK' | 'READTHROUGH';
  body: string;
  filingId: string | null;
  createdAt: string;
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
