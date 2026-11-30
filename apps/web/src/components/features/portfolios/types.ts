import type { ActivationGate, ActivationGateStatus, AssetClass, DocumentCategory, DocumentStatus, HoldingSource, HoldingStatus, LimitMetric, PortfolioSetupSections, PortfolioStatus, PortfolioType, SetupSectionKey, Side, TransactionStatus, TransactionType } from '@nexus/shared';

export interface PortfolioRow {
  id: string;
  ref: string;
  name: string;
  investor: { id: string; ref: string; legalName: string };
  type: PortfolioType;
  baseCurrency: string;
  manager: string | null;
  benchmark: string | null;
  inceptionDate: string;
  status: PortfolioStatus;
  currentValue: string;
}

export interface PortfolioOption {
  id: string;
  ref: string;
  name: string;
  baseCurrency: string;
  status: PortfolioStatus;
  investorId: string;
  investorName: string;
}

/** Label of a portfolio in a picker / filter: "BGF-001 · Balanced Growth", with "· In setup" for a non-tradable SETUP portfolio. */
export const portfolioOptionLabel = (p: Pick<PortfolioOption, 'ref' | 'name' | 'status'>) => `${p.ref} · ${p.name}${p.status === 'SETUP' ? ' · In setup' : ''}`;

export interface SecurityOption {
  id: string;
  ticker: string;
  name: string;
  isin: string | null;
  assetClass: AssetClass;
  currency: string;
  exchange: string | null;
  lastPrice: string;
  priceDate: string;
}

export interface HoldingRow {
  id: string;
  portfolioId: string;
  portfolio: { id: string; ref: string; name: string } | null;
  investorName?: string;
  security: { id: string; ticker: string; name: string; assetClass: AssetClass; exchange: string | null };
  quantity: string;
  averageCost: string;
  currentPrice: string;
  currency: string;
  marketValue: string;
  allocationPct: string;
  valuationDate: string;
  source: HoldingSource;
  priceSource: string | null;
  status: HoldingStatus;
  updatedAt: string;
}

export interface TxnRow {
  id: string;
  ref: string;
  tradeReference: string | null;
  portfolio: { id: string; ref: string; name: string; baseCurrency: string };
  security: { id: string; ticker: string; name: string; assetClass: AssetClass } | null;
  type: TransactionType;
  side: Side | null;
  quantity: string;
  price: string;
  amount: string;
  currency: string;
  tradeDate: string;
  settlementDate: string | null;
  broker: string | null;
  notes: string | null;
  status: TransactionStatus;
  createdAt: string;
}

export interface PortfolioDetail {
  id: string;
  ref: string;
  name: string;
  /** controlled-setup code (HZN-BAL-01); null for portfolios created before the setup flow */
  code: string | null;
  investmentTeam: string | null;
  accountingEntity: string | null;
  /** true when mandate, risk controls and activation gates exist (GET /portfolios/:id/setup) */
  hasSetup: boolean;
  description: string | null;
  investor: { id: string; ref: string; legalName: string };
  account: { id: string; ref: string; name: string } | null;
  manager: { id: string; name: string } | null;
  type: PortfolioType;
  baseCurrency: string;
  benchmark: string | null;
  inceptionDate: string;
  status: PortfolioStatus;
  createdAt: string;
  currentValue: string;
  holdingsCount: number;
  valuationDate: string | null;
  draftHoldings: number;
  performance: Array<{ date: string; value: number; benchmark: number | null }>;
  allocation: Array<{ key: string; label: string; value: number; pct: number }>;
  holdings: HoldingRow[];
  recentTransactions: Array<{
    id: string;
    ref: string;
    tradeReference: string | null;
    type: TransactionType;
    side: Side | null;
    security: { id: string; ticker: string; name: string } | null;
    quantity: string;
    price: string;
    amount: string;
    currency: string;
    tradeDate: string;
    status: TransactionStatus;
    notes: string | null;
  }>;
  documents: Array<{
    id: string;
    ref: string;
    title: string;
    category: DocumentCategory;
    status: DocumentStatus;
    audience: string;
    reportDate: string | null;
    createdAt: string;
    file: { fileName: string; mimeType: string; sizeBytes: number } | null;
  }>;
}

/** Query keys touched by any holding / transaction mutation. */
export const PORTFOLIO_QUERY_KEYS = [['portfolio'], ['portfolios'], ['holdings'], ['transactions'], ['dashboard'], ['investor']] as const;

/* ── GET /insights/portfolios (Whole Portfolio register) ─────────────────── */
export type RegisterRisk = 'within' | 'amber' | 'breach';

export interface RegisterRow {
  id: string;
  ref: string;
  name: string;
  type: PortfolioType;
  baseCurrency: string;
  status: PortfolioStatus;
  benchmark: string | null;
  manager: string | null;
  investor: { id: string; legalName: string };
  aum: string;
  cash: string;
  cashPct: number;
  ytd: number | null;
  benchmarkYtd: number | null;
  active: number | null;
  risk: { status: RegisterRisk; reasons: string[] };
}

export interface PortfolioRegister {
  asOf: string;
  currency: string;
  kpis: {
    totalAum: string;
    aumMtdPct: number | null;
    cash: string;
    cashPct: number;
    weightedReturn: number | null;
    benchmarkReturn: number | null;
    activeReturn: number | null;
    activeCount: number;
  };
  portfolios: RegisterRow[];
  /** `indicative` is only present while the policy block is still sample-based */
  policy: { indicative?: true; openBreaches: number; hardBreaches: number; note: string; limits: Record<string, number> };
  options: { currencies: string[]; investors: Array<{ id: string; name: string }> };
}

/* ── GET /portfolios/:id/setup (controlled setup and activation gates) ───── */
export type RiskControlState = 'ENFORCED' | 'PENDING' | 'RECORDED';

export interface SetupGate {
  gate: ActivationGate;
  label: string;
  status: ActivationGateStatus;
  approverRoleKey: string | null;
  approverRoleName: string | null;
  decidedById: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  /** what the signed-in user may do with this gate (computed by the API with the same rules the write routes apply) */
  viewer: { canApprove: boolean; canReject: boolean; reason: string | null };
}

export interface SetupControl {
  key: string;
  label: string;
  unit: '%' | '×' | 'stance';
  value: number | string;
  state: RiskControlState;
  metric: LimitMetric | null;
  limitRef: string | null;
  note: string | null;
}

export interface PortfolioSetupView {
  portfolioId: string;
  status: PortfolioStatus;
  createdById: string | null;
  createdBy: string | null;
  mandate: PortfolioSetupSections['mandate'];
  riskControls: PortfolioSetupSections['riskControls'];
  operations: PortfolioSetupSections['operations'];
  governance: PortfolioSetupSections['governance'];
  activationAuthorityRoleKey: string | null;
  activationAuthorityRoleName: string | null;
  evidence: { id: string; ref: string; title: string; fileName: string | null; mimeType: string | null; sizeBytes: number | null } | null;
  activatedAt: string | null;
  activatedBy: string | null;
  gates: SetupGate[];
  enforcement: SetupControl[];
  readiness: Record<SetupSectionKey, 'READY' | 'OPEN'>;
  viewer: { canActivate: boolean; activateReason: string | null };
}
