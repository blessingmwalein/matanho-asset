import type { ApplicationStatus, CompanySubmissionStatus, InvestorType, ReconStatus, Side, TransactionStatus, TransactionType } from '@nexus/shared';

export type TaskKind = 'APPLICATION' | 'KYC_REVIEW' | 'RECON_EXCEPTION' | 'CUSTODIAN_SUBMISSION' | 'COMPANY_PACK' | 'CAPITAL_CALL';

export interface DashboardTask {
  id: string;
  kind: TaskKind;
  priority: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  href: string;
  at: string | null;
  dueInDays: number | null;
}

export interface DashboardOverview {
  asOf: string;
  currency: string;
  metrics: {
    aum: string;
    totalPortfolioValue: string;
    fundNav: string;
    activeInvestors: number;
    activePortfolios: number;
    pendingApplications: number;
    pendingKycReviews: number;
    pendingCustodianSubmissions: number;
    openReconExceptions: number;
    upcomingCapitalCalls: { count: number; total: string };
    companyReporting: { byStatus: Record<CompanySubmissionStatus, number>; total: number; awaitingReview: number };
  };
  performance: Array<{ date: string; value: number; benchmark: number | null }>;
  allocation: Array<{ key: string; label: string; value: number; pct: number }>;
  recentActivity: Array<{
    id: string;
    ref: string;
    tradeReference: string | null;
    type: TransactionType;
    side: Side | null;
    security: { ticker: string; name: string } | null;
    portfolio: { id: string; ref: string; name: string };
    quantity: string;
    price: string;
    amount: string;
    currency: string;
    tradeDate: string;
    status: TransactionStatus;
  }>;
  queue: {
    counts: Array<{ kind: TaskKind; label: string; count: number; href: string }>;
    tasks: DashboardTask[];
    total: number;
  };
  recentApplications: Array<{ id: string; reference: string; legalName: string | null; investorType: InvestorType | null; country: string | null; status: ApplicationStatus; submittedAt: string | null }>;
  recentCustodianSubmissions: Array<{ id: string; ref: string; kind: 'EXECUTION' | 'DAY_END'; account: string; custodian: string; summary: string; reconStatus: ReconStatus; createdAt: string }>;
  recentCompanySubmissions: Array<{ id: string; ref: string; company: { id: string; name: string }; period: string; status: CompanySubmissionStatus; completionPct: number; submittedAt: string | null }>;
}

/* ── GET /insights/dashboard (Investment OS) ─────────────────────────────── */
export type DashboardScope = 'whole' | 'listed' | 'fixed' | 'private' | 'liquidity';
export type LimitState = 'within' | 'amber' | 'breach';
export type Severity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface InsightsDashboard {
  scope: DashboardScope;
  scopeLabel: string;
  asOf: string;
  currency: string;
  syncedAt: string | null;
  kpis: {
    aum: { value: string; books: number; sub: string; spark: number[]; indicative?: true };
    activeReturn: { composite: number | null; benchmark: number | null; active: number | null; spark: number[]; indicative?: true };
    /** REAL: historical-simulation VaR for the scope. `varPct` is null (with `reason`) when there is not enough stored price history. */
    oneDayRisk: { varPct: number | null; confidence: number; basis: string; available?: boolean; reason?: string | null; model?: string; esPct?: number | null; observations?: number; unpricedPct?: number; priceSources?: string[]; indicative?: true };
    /** REAL: the liquidity engine's 30-day cover (firm-wide, the same number as the limit book, risk page and private markets) */
    liquidityCover: { cover: number; floor: number; floorRef?: string | null; sub: string; assumptions: string; resources?: number; outflows30?: number };
    privateNav: { pct: number; nav: string; sub: string };
    approvals: { total: number; applications: number; statements: number; exceptions: number };
  };
  glance: {
    applications: { count: number; underReview: number; infoRequested: number };
    statements: { count: number; approvedUnpublished: number };
    capitalCalls: { count: number; amount: string; within14: number; next: { ref: string; dueDate: string | null; investor: string } | null };
    activation: { ready: number; outstanding: number };
  };
  performance: { points: Array<{ date: string; value: number; benchmark: number | null }>; indicative?: true };
  decisions: {
    capitalAtStake: string;
    materialItems: number;
    bars: number[];
    items: Array<{ rank: number; title: string; detail: string; metric: string; severity: Severity; href: string; amount: string }>;
  };
  topology: { slices: Array<{ key: string; label: string; value: number; pct: number }>; investedPct: number; total: string };
  headroom: {
    /** only present while the block is still sample-based */
    indicative?: true;
    note: string;
    rows: Array<{ key: string; label: string; current: number; limit: number; used: number; headroom: number; state: LimitState; driver?: string | null }>;
  };
  liquidityHorizon: { points: Array<{ label: string; day: number; date: string; cover: number }>; floor: number; floorRef?: string | null; current: number };
  portfolios: Array<{ id: string; ref: string; name: string; type: string; benchmark: string | null; aum: string; ytd: number | null; benchmarkYtd: number | null; active: number | null }>;
  risk: {
    concentration: Array<{ ticker: string; name: string; group: string; value: string; pct: number }>;
    liquidity: { cash: string; cashPct: number; fixedIncome: string; callsDue: { count: number; amount: string }; cover30: number };
  };
}
