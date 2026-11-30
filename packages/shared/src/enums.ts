/**
 * Domain enums shared by API and web. These MUST mirror the Prisma enums in
 * apps/api/prisma/schema.prisma (same names, same values).
 * `label` maps are for display; `tone` maps drive status colour (see StatusIndicator).
 */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

function def<const T extends readonly string[]>(values: T) {
  return values;
}

// ── identity ────────────────────────────────────────────────────────────────
export const ORG_TYPES = def(['ASSET_MANAGER', 'INVESTOR', 'CUSTODIAN', 'PORTFOLIO_COMPANY'] as const);
export type OrgType = (typeof ORG_TYPES)[number];

/**
 * Keys of the SYSTEM roles (seeded and undeletable). Administrators can also create custom roles, whose keys are free
 * text, so anything that holds a role key from the database must treat it as `string`, not as `RoleKey`.
 */
export const ROLE_KEYS = def([
  'ADMIN',
  'ASSET_MANAGER',
  'OPERATIONS',
  'COMPLIANCE',
  'READ_ONLY',
  // V1 vocabulary (Consolidation Wave 1)
  'PORTFOLIO_MANAGER',
  'INVESTMENT_DIRECTOR',
  'DEALER',
  'ORDER_CHECKER',
  'OPERATIONS_MAKER',
  'OPERATIONS_CHECKER',
  'FUND_ACCOUNTANT_MAKER',
  'ACCOUNTING_CHECKER',
  'NAV_CHECKER',
  'REPORT_PREPARER',
  'REPORT_CHECKER',
  'CLIENT_SERVICES',
  'COMPLIANCE_CHECKER',
  'MODEL_DEVELOPER',
  'INDEPENDENT_VALIDATOR',
  'INTEGRATION_ADMINISTRATOR',
  'READ_ONLY_AUDITOR',
  // external portals
  'INVESTOR_USER',
  'CUSTODIAN_USER',
  'COMPANY_USER',
] as const);
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Record<RoleKey, string> = {
  ADMIN: 'Administrator',
  ASSET_MANAGER: 'Asset Manager',
  OPERATIONS: 'Operations Officer',
  COMPLIANCE: 'Compliance Reviewer',
  READ_ONLY: 'Read-only Staff',
  PORTFOLIO_MANAGER: 'Portfolio Manager',
  INVESTMENT_DIRECTOR: 'Investment Director',
  DEALER: 'Dealer / Order Maker',
  ORDER_CHECKER: 'Order Checker',
  OPERATIONS_MAKER: 'Operations Maker',
  OPERATIONS_CHECKER: 'Operations Checker',
  FUND_ACCOUNTANT_MAKER: 'Fund Accountant Maker',
  ACCOUNTING_CHECKER: 'Accounting Checker',
  NAV_CHECKER: 'NAV Checker',
  REPORT_PREPARER: 'Report Preparer',
  REPORT_CHECKER: 'Report Checker',
  CLIENT_SERVICES: 'Client Services',
  COMPLIANCE_CHECKER: 'Compliance Checker',
  MODEL_DEVELOPER: 'Model Developer',
  INDEPENDENT_VALIDATOR: 'Independent Validator',
  INTEGRATION_ADMINISTRATOR: 'Integration Administrator',
  READ_ONLY_AUDITOR: 'Read-only Auditor',
  INVESTOR_USER: 'Investor User',
  CUSTODIAN_USER: 'Custodian User',
  COMPANY_USER: 'Portfolio Company User',
};

/** Label for any role key (system or custom). Prefer the role's own `name` from the API when you have it. */
export const roleLabel = (key: string, fallback?: string): string => (ROLE_LABELS as Record<string, string>)[key] ?? fallback ?? key;

export const USER_STATUSES = def(['ACTIVE', 'DISABLED', 'INVITED'] as const);
export type UserStatus = (typeof USER_STATUSES)[number];

// ── onboarding ──────────────────────────────────────────────────────────────
export const APPLICATION_STATUSES = def([
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'INFORMATION_REQUESTED',
  'RESUBMITTED',
  'APPROVED',
  'REJECTED',
] as const);
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  INFORMATION_REQUESTED: 'Information requested',
  RESUBMITTED: 'Resubmitted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};
export const APPLICATION_STATUS_TONES: Record<ApplicationStatus, Tone> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  UNDER_REVIEW: 'warning',
  INFORMATION_REQUESTED: 'warning',
  RESUBMITTED: 'info',
  APPROVED: 'success',
  REJECTED: 'danger',
};

export const NOTE_KINDS = def(['NOTE', 'INFO_REQUEST', 'DECISION', 'APPLICANT_RESPONSE'] as const);
export type NoteKind = (typeof NOTE_KINDS)[number];

export const INVESTOR_TYPES = def([
  'INSTITUTIONAL',
  'PENSION_FUND',
  'CORPORATE_TREASURY',
  'FAMILY_OFFICE',
  'TRUST_FOUNDATION',
  'FUND_VEHICLE',
  'INDIVIDUAL_HNW',
] as const);
export type InvestorType = (typeof INVESTOR_TYPES)[number];
export const INVESTOR_TYPE_LABELS: Record<InvestorType, string> = {
  INSTITUTIONAL: 'Institutional investor',
  PENSION_FUND: 'Pension / provident fund',
  CORPORATE_TREASURY: 'Corporate treasury',
  FAMILY_OFFICE: 'Investment company / family office',
  TRUST_FOUNDATION: 'Trust / foundation',
  FUND_VEHICLE: 'Fund / collective investment vehicle',
  INDIVIDUAL_HNW: 'Individual / HNW',
};

export const INVESTOR_STATUSES = def(['ACTIVE', 'SUSPENDED', 'CLOSED'] as const);
export type InvestorStatus = (typeof INVESTOR_STATUSES)[number];

export const KYC_STATUSES = def(['PENDING', 'IN_REVIEW', 'VERIFIED', 'EXPIRED', 'REJECTED'] as const);
export type KycStatus = (typeof KYC_STATUSES)[number];
export const KYC_STATUS_LABELS: Record<KycStatus, string> = {
  PENDING: 'Pending',
  IN_REVIEW: 'In review',
  VERIFIED: 'Verified',
  EXPIRED: 'Expired',
  REJECTED: 'Rejected',
};
export const KYC_STATUS_TONES: Record<KycStatus, Tone> = {
  PENDING: 'neutral',
  IN_REVIEW: 'warning',
  VERIFIED: 'success',
  EXPIRED: 'danger',
  REJECTED: 'danger',
};

export const RISK_RATINGS = def(['LOW', 'MEDIUM', 'HIGH'] as const);
export type RiskRating = (typeof RISK_RATINGS)[number];

export const DECLARATION_ANSWERS = def(['NO', 'YES', 'UNKNOWN'] as const);
export type DeclarationAnswer = (typeof DECLARATION_ANSWERS)[number];

// ── documents ───────────────────────────────────────────────────────────────
export const DOCUMENT_CATEGORIES = def([
  'REGISTRATION',
  'IDENTITY',
  'PROOF_OF_ADDRESS',
  'OWNERSHIP_EVIDENCE',
  'BANK_VERIFICATION',
  'SOURCE_OF_FUNDS',
  'TAX',
  'AUTHORITY_TO_INVEST',
  'ADDITIONAL',
  'STATEMENT',
  'INVESTOR_REPORT',
  'NOTICE',
  'CAPITAL_CALL',
  'AUDITED_FINANCIALS',
  'DAY_END_FILE',
  'MANAGEMENT_ACCOUNTS',
  'BOARD_PACK',
  'COMPLIANCE_EVIDENCE',
  'REPORTING_SUPPORT',
  'OTHER',
] as const);
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  REGISTRATION: 'Registration documents',
  IDENTITY: 'Identity documents',
  PROOF_OF_ADDRESS: 'Proof of address',
  OWNERSHIP_EVIDENCE: 'Ownership evidence',
  BANK_VERIFICATION: 'Bank verification',
  SOURCE_OF_FUNDS: 'Source-of-funds evidence',
  TAX: 'Tax documents',
  AUTHORITY_TO_INVEST: 'Authority to invest',
  ADDITIONAL: 'Additional documents',
  STATEMENT: 'Statement',
  INVESTOR_REPORT: 'Investor report',
  NOTICE: 'Notice',
  CAPITAL_CALL: 'Capital call document',
  AUDITED_FINANCIALS: 'Audited financials',
  DAY_END_FILE: 'Day-end file',
  MANAGEMENT_ACCOUNTS: 'Management accounts',
  BOARD_PACK: 'Board pack',
  COMPLIANCE_EVIDENCE: 'Compliance evidence',
  REPORTING_SUPPORT: 'Reporting support',
  OTHER: 'Other',
};

export const DOCUMENT_STATUSES = def(['DRAFT', 'UPLOADED', 'UNDER_REVIEW', 'APPROVED', 'PUBLISHED', 'REJECTED'] as const);
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const DOCUMENT_STATUS_TONES: Record<DocumentStatus, Tone> = {
  DRAFT: 'neutral',
  UPLOADED: 'info',
  UNDER_REVIEW: 'warning',
  APPROVED: 'success',
  PUBLISHED: 'success',
  REJECTED: 'danger',
};

export const DOCUMENT_AUDIENCES = def(['INTERNAL', 'INVESTOR', 'COMPANY', 'CUSTODIAN'] as const);
export type DocumentAudience = (typeof DOCUMENT_AUDIENCES)[number];

// ── investment management ───────────────────────────────────────────────────
export const ASSET_CLASSES = def([
  'EQUITY',
  'FIXED_INCOME',
  'CASH',
  'PRIVATE_EQUITY',
  'PRIVATE_CREDIT',
  'REAL_ESTATE',
  'OTHER',
] as const);
export type AssetClass = (typeof ASSET_CLASSES)[number];
export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  EQUITY: 'Equities',
  FIXED_INCOME: 'Fixed Income',
  CASH: 'Cash',
  PRIVATE_EQUITY: 'Private Equity',
  PRIVATE_CREDIT: 'Private Credit',
  REAL_ESTATE: 'Real Estate',
  OTHER: 'Other',
};

export const PORTFOLIO_TYPES = def(['MANAGED_ACCOUNT', 'SEGREGATED_MANDATE', 'ADVISORY', 'LIQUIDITY'] as const);
export type PortfolioType = (typeof PORTFOLIO_TYPES)[number];
export const PORTFOLIO_TYPE_LABELS: Record<PortfolioType, string> = {
  MANAGED_ACCOUNT: 'Managed account',
  SEGREGATED_MANDATE: 'Segregated mandate',
  ADVISORY: 'Advisory',
  LIQUIDITY: 'Liquidity mandate',
};

export const PORTFOLIO_STATUSES = def(['ACTIVE', 'ON_HOLD', 'CLOSED', 'SETUP'] as const);
export type PortfolioStatus = (typeof PORTFOLIO_STATUSES)[number];
export const PORTFOLIO_STATUS_LABELS: Record<PortfolioStatus, string> = { ACTIVE: 'Active', ON_HOLD: 'On hold', CLOSED: 'Closed', SETUP: 'In setup (not tradable)' };

/** Approvals a SETUP portfolio needs before it becomes tradable. */
export const ACTIVATION_GATES = def(['MANDATE', 'RISK', 'OPERATIONS', 'ACCOUNTING'] as const);
export type ActivationGate = (typeof ACTIVATION_GATES)[number];
export const ACTIVATION_GATE_LABELS: Record<ActivationGate, string> = { MANDATE: 'Mandate', RISK: 'Risk controls', OPERATIONS: 'Operations (custody and cash)', ACCOUNTING: 'Fund accounting' };
export const ACTIVATION_GATE_STATUSES = def(['OPEN', 'APPROVED', 'REJECTED'] as const);
export type ActivationGateStatus = (typeof ACTIVATION_GATE_STATUSES)[number];

export const ACCOUNT_TYPES = def(['MANDATE', 'FUND_INTEREST'] as const);
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const HOLDING_STATUSES = def(['DRAFT', 'CONFIRMED'] as const);
export type HoldingStatus = (typeof HOLDING_STATUSES)[number];
export const HOLDING_SOURCES = def(['MANUAL', 'TRANSACTION', 'SEED', 'CUSTODIAN'] as const);
export type HoldingSource = (typeof HOLDING_SOURCES)[number];

export const TRANSACTION_TYPES = def(['TRADE', 'CASH_IN', 'CASH_OUT', 'DIVIDEND', 'FEE'] as const);
export type TransactionType = (typeof TRANSACTION_TYPES)[number];
export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  TRADE: 'Trade',
  CASH_IN: 'Cash in',
  CASH_OUT: 'Cash out',
  DIVIDEND: 'Dividend',
  FEE: 'Fee',
};
export const SIDES = def(['BUY', 'SELL'] as const);
export type Side = (typeof SIDES)[number];
export const TRANSACTION_STATUSES = def(['PENDING', 'COMPLETED', 'CANCELLED'] as const);
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];
export const TRANSACTION_STATUS_TONES: Record<TransactionStatus, Tone> = {
  PENDING: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
};

// ── custodian & reconciliation ──────────────────────────────────────────────
export const RECON_STATUSES = def(['NOT_STARTED', 'MATCHED', 'UNMATCHED', 'DIFFERENCE', 'PENDING_REVIEW', 'RESOLVED'] as const);
export type ReconStatus = (typeof RECON_STATUSES)[number];
export const RECON_STATUS_LABELS: Record<ReconStatus, string> = {
  NOT_STARTED: 'Not reconciled',
  MATCHED: 'Matched',
  UNMATCHED: 'Unmatched',
  DIFFERENCE: 'Difference detected',
  PENDING_REVIEW: 'Pending review',
  RESOLVED: 'Resolved',
};
export const RECON_STATUS_TONES: Record<ReconStatus, Tone> = {
  NOT_STARTED: 'neutral',
  MATCHED: 'success',
  UNMATCHED: 'danger',
  DIFFERENCE: 'warning',
  PENDING_REVIEW: 'info',
  RESOLVED: 'success',
};

export const RECON_ITEM_KINDS = def(['EXECUTION', 'DAY_END', 'INTERNAL_ORPHAN'] as const);
export type ReconItemKind = (typeof RECON_ITEM_KINDS)[number];

export const EXCEPTION_TYPES = def([
  'NO_INTERNAL_MATCH',
  'NO_CUSTODIAN_RECORD',
  'PROBABLE_MATCH',
  'QUANTITY_DIFFERENCE',
  'PRICE_DIFFERENCE',
  'CURRENCY_DIFFERENCE',
  'SETTLEMENT_DATE_DIFFERENCE',
  'CASH_DIFFERENCE',
  'HOLDINGS_VALUE_DIFFERENCE',
  'TRADE_COUNT_DIFFERENCE',
] as const);
export type ExceptionType = (typeof EXCEPTION_TYPES)[number];
export const EXCEPTION_STATUSES = def(['OPEN', 'RESOLVED'] as const);
export type ExceptionStatus = (typeof EXCEPTION_STATUSES)[number];

export const BATCH_STATUSES = def(['OPEN', 'COMPLETED'] as const);
export type BatchStatus = (typeof BATCH_STATUSES)[number];

// ── portfolio companies ─────────────────────────────────────────────────────
export const PERIOD_STATUSES = def(['OPEN', 'CLOSED'] as const);
export type PeriodStatus = (typeof PERIOD_STATUSES)[number];

export const REQUIREMENT_CATEGORIES = def([
  'MANAGEMENT_ACCOUNTS',
  'OPERATING_KPIS',
  'DEBT_CASH',
  'BOARD_PACK',
  'COMPLIANCE',
] as const);
export type RequirementCategory = (typeof REQUIREMENT_CATEGORIES)[number];
export const REQUIREMENT_STATUSES = def(['PENDING', 'IN_PROGRESS', 'COMPLETE'] as const);
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];

export const COMPANY_SUBMISSION_STATUSES = def([
  'DRAFT',
  'SUBMITTED',
  'QUESTIONS_OPEN',
  'CORRECTIONS_REQUESTED',
  'RESUBMITTED',
  'ACCEPTED',
] as const);
export type CompanySubmissionStatus = (typeof COMPANY_SUBMISSION_STATUSES)[number];
export const COMPANY_SUBMISSION_LABELS: Record<CompanySubmissionStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  QUESTIONS_OPEN: 'Questions open',
  CORRECTIONS_REQUESTED: 'Corrections requested',
  RESUBMITTED: 'Resubmitted',
  ACCEPTED: 'Accepted',
};
export const COMPANY_SUBMISSION_TONES: Record<CompanySubmissionStatus, Tone> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  QUESTIONS_OPEN: 'warning',
  CORRECTIONS_REQUESTED: 'warning',
  RESUBMITTED: 'info',
  ACCEPTED: 'success',
};

export const QUESTION_STATUSES = def(['OPEN', 'ANSWERED', 'CLOSED'] as const);
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

// ── capital ─────────────────────────────────────────────────────────────────
export const FUND_TYPES = def(['PRIVATE_EQUITY', 'PRIVATE_CREDIT', 'INFRASTRUCTURE', 'REAL_ESTATE', 'VENTURE', 'DIRECT_CREDIT', 'CO_INVESTMENT'] as const);
export type FundType = (typeof FUND_TYPES)[number];
export const FUND_TYPE_LABELS: Record<FundType, string> = {
  PRIVATE_EQUITY: 'Private equity fund',
  PRIVATE_CREDIT: 'Private credit fund',
  INFRASTRUCTURE: 'Infrastructure',
  REAL_ESTATE: 'Real estate',
  VENTURE: 'Venture',
  DIRECT_CREDIT: 'Direct credit',
  CO_INVESTMENT: 'Co-investment',
};
/** How capital calls are spread over the drawdown period when a forecast is generated. */
export const PACING_PROFILES = def(['FRONT', 'LINEAR', 'BACK'] as const);
export type PacingProfile = (typeof PACING_PROFILES)[number];
export const PACING_PROFILE_LABELS: Record<PacingProfile, string> = { FRONT: 'Front-loaded', LINEAR: 'Linear', BACK: 'Back-loaded' };

// ── liquidity forecast and funding sources (Phase 3 · Wave C) ───────────────
export const FORECAST_KINDS = def(['CALL', 'DISTRIBUTION', 'FEE', 'OTHER'] as const);
export type ForecastKind = (typeof FORECAST_KINDS)[number];
export const FORECAST_KIND_LABELS: Record<ForecastKind, string> = { CALL: 'Capital call', DISTRIBUTION: 'Distribution', FEE: 'Fee', OTHER: 'Other' };
/** CALL / FEE / OTHER are outflows; DISTRIBUTION is an inflow. */
export const FORECAST_INFLOW: Record<ForecastKind, boolean> = { CALL: false, DISTRIBUTION: true, FEE: false, OTHER: false };

export const FORECAST_SCENARIOS = def(['BASE', 'DOWNSIDE', 'UPSIDE'] as const);
export type ForecastScenario = (typeof FORECAST_SCENARIOS)[number];
export const FORECAST_SCENARIO_LABELS: Record<ForecastScenario, string> = { BASE: 'Base', DOWNSIDE: 'Downside', UPSIDE: 'Upside' };

export const FORECAST_STATUSES = def(['FORECAST', 'ISSUED', 'REALISED', 'CANCELLED'] as const);
export type ForecastStatus = (typeof FORECAST_STATUSES)[number];
export const FORECAST_STATUS_LABELS: Record<ForecastStatus, string> = { FORECAST: 'Forecast', ISSUED: 'Issued', REALISED: 'Realised', CANCELLED: 'Cancelled' };

export const LIQUIDITY_SOURCE_KINDS = def(['CASH', 'TBILL_MMF', 'COMMITTED_LINE', 'RESERVED'] as const);
export type LiquiditySourceKind = (typeof LIQUIDITY_SOURCE_KINDS)[number];
export const LIQUIDITY_SOURCE_LABELS: Record<LiquiditySourceKind, string> = {
  CASH: 'Cash',
  TBILL_MMF: 'T-bills / money-market',
  COMMITTED_LINE: 'Committed credit line',
  RESERVED: 'Reserved (held back)',
};

// ── performance lock (Phase 3 · Wave C) ─────────────────────────────────────
export const LOCK_STATUSES = def(['PENDING_APPROVAL', 'LOCKED', 'REJECTED', 'SUPERSEDED'] as const);
export type LockStatus = (typeof LOCK_STATUSES)[number];
export const LOCK_STATUS_LABELS: Record<LockStatus, string> = { PENDING_APPROVAL: 'Pending approval', LOCKED: 'Locked', REJECTED: 'Returned', SUPERSEDED: 'Superseded' };
export const LOCK_STATUS_TONES: Record<LockStatus, Tone> = { PENDING_APPROVAL: 'warning', LOCKED: 'success', REJECTED: 'danger', SUPERSEDED: 'neutral' };
export const CAPITAL_EVENT_KINDS = def(['CALL', 'DISTRIBUTION'] as const);
export type CapitalEventKind = (typeof CAPITAL_EVENT_KINDS)[number];
export const CAPITAL_EVENT_STATUSES = def(['ISSUED', 'FUNDED', 'PAID', 'OVERDUE', 'CANCELLED'] as const);
export type CapitalEventStatus = (typeof CAPITAL_EVENT_STATUSES)[number];

// ── limits & saved items (Phase 3, group A) ─────────────────────────────────
export const LIMIT_SCOPES = def(['HOUSE', 'PORTFOLIO'] as const);
export type LimitScope = (typeof LIMIT_SCOPES)[number];

export const LIMIT_METRICS = def(['SINGLE_ISSUER', 'ASSET_CLASS_MAX', 'USD_EXPOSURE', 'ILLIQUID', 'LIQUIDITY_COVER_MIN'] as const);
export type LimitMetric = (typeof LIMIT_METRICS)[number];
export const LIMIT_METRIC_LABELS: Record<LimitMetric, string> = {
  SINGLE_ISSUER: 'Single issuer',
  ASSET_CLASS_MAX: 'Asset class maximum',
  USD_EXPOSURE: 'USD exposure',
  ILLIQUID: 'Illiquid assets',
  LIQUIDITY_COVER_MIN: 'Liquidity cover (minimum)',
};
/** '%' for exposure limits (threshold 10 = 10%), '×' for the liquidity cover multiple. */
export const LIMIT_METRIC_UNITS: Record<LimitMetric, '%' | '×'> = {
  SINGLE_ISSUER: '%',
  ASSET_CLASS_MAX: '%',
  USD_EXPOSURE: '%',
  ILLIQUID: '%',
  LIQUIDITY_COVER_MIN: '×',
};
/** Whether the metric is breached when current is ABOVE the threshold (max) or BELOW it (min). */
export const LIMIT_METRIC_DIRECTION: Record<LimitMetric, 'MAX' | 'MIN'> = {
  SINGLE_ISSUER: 'MAX',
  ASSET_CLASS_MAX: 'MAX',
  USD_EXPOSURE: 'MAX',
  ILLIQUID: 'MAX',
  LIQUIDITY_COVER_MIN: 'MIN',
};

export const LIMIT_ACTIONS = def(['WARN', 'APPROVAL', 'BLOCK'] as const);
export type LimitAction = (typeof LIMIT_ACTIONS)[number];
export const LIMIT_ACTION_LABELS: Record<LimitAction, string> = { WARN: 'Warn', APPROVAL: 'Approval', BLOCK: 'Block' };

export const LIMIT_STATUSES = def(['DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'RETIRED'] as const);
export type LimitStatus = (typeof LIMIT_STATUSES)[number];
export const LIMIT_STATUS_LABELS: Record<LimitStatus, string> = { DRAFT: 'Draft', PENDING_APPROVAL: 'Pending approval', ACTIVE: 'Active', RETIRED: 'Retired' };
export const LIMIT_STATUS_TONES: Record<LimitStatus, Tone> = { DRAFT: 'neutral', PENDING_APPROVAL: 'warning', ACTIVE: 'success', RETIRED: 'neutral' };

/** Evaluation state of a limit against current exposure. */
export const LIMIT_STATES = def(['within', 'amber', 'breach'] as const);
export type LimitState = (typeof LIMIT_STATES)[number];

export const SAVED_ITEM_KINDS = def(['VIEW', 'SCENARIO'] as const);
export type SavedItemKind = (typeof SAVED_ITEM_KINDS)[number];

export const ALERT_DIRECTIONS = def(['ABOVE', 'BELOW'] as const);
export type AlertDirection = (typeof ALERT_DIRECTIONS)[number];
export const ALERT_STATUSES = def(['ACTIVE', 'TRIGGERED', 'CANCELLED'] as const);
export type AlertStatus = (typeof ALERT_STATUSES)[number];

// ── orders (Phase 3 · Wave B) ───────────────────────────────────────────────
export const ORDER_TYPES = def(['MARKET', 'LIMIT'] as const);
export type OrderType = (typeof ORDER_TYPES)[number];
export const ORDER_TYPE_LABELS: Record<OrderType, string> = { MARKET: 'Market', LIMIT: 'Limit' };

export const ORDER_TIFS = def(['DAY', 'GTC'] as const);
export type OrderTif = (typeof ORDER_TIFS)[number];
export const ORDER_TIF_LABELS: Record<OrderTif, string> = { DAY: 'Day', GTC: 'Good till cancelled' };

export const ORDER_STATUSES = def(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_FILLED', 'FILLED', 'REJECTED', 'CANCELLED'] as const);
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Pending approval',
  APPROVED: 'Approved',
  PARTIALLY_FILLED: 'Partially filled',
  FILLED: 'Filled',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};
export const ORDER_STATUS_TONES: Record<OrderStatus, Tone> = {
  DRAFT: 'neutral',
  PENDING_APPROVAL: 'warning',
  APPROVED: 'info',
  PARTIALLY_FILLED: 'info',
  FILLED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};
/** Orders in these states can still be acted on (approve / fill / cancel). */
export const ORDER_OPEN_STATUSES: OrderStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_FILLED'];

/** Outcome of the pre-trade limit check, worst first. */
export const TRADE_OUTCOMES = def(['BLOCK', 'APPROVAL', 'WARN', 'OK'] as const);
export type TradeOutcome = (typeof TRADE_OUTCOMES)[number];

// ── operations, compliance, service desk (Phase 3 · Wave D) ─────────────────
export const OPS_PRIORITIES = def(['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const);
export type OpsPriority = (typeof OPS_PRIORITIES)[number];
export const OPS_PRIORITY_LABELS: Record<OpsPriority, string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent' };
export const OPS_PRIORITY_TONES: Record<OpsPriority, Tone> = { LOW: 'neutral', NORMAL: 'info', HIGH: 'warning', URGENT: 'danger' };

export const OPS_CATEGORIES = def(['RECONCILIATION', 'SETTLEMENT', 'CORPORATE_ACTION', 'CAPITAL_CALL', 'REPORTING', 'KYC', 'ACCOUNTING', 'OTHER'] as const);
export type OpsCategory = (typeof OPS_CATEGORIES)[number];
export const OPS_CATEGORY_LABELS: Record<OpsCategory, string> = {
  RECONCILIATION: 'Reconciliation',
  SETTLEMENT: 'Settlement',
  CORPORATE_ACTION: 'Corporate action',
  CAPITAL_CALL: 'Capital call',
  REPORTING: 'Reporting',
  KYC: 'KYC',
  ACCOUNTING: 'Accounting',
  OTHER: 'Other',
};

export const OPS_TASK_STATUSES = def(['OPEN', 'IN_PROGRESS', 'BLOCKED', 'DONE', 'CANCELLED'] as const);
export type OpsTaskStatus = (typeof OPS_TASK_STATUSES)[number];
export const OPS_TASK_STATUS_LABELS: Record<OpsTaskStatus, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', BLOCKED: 'Blocked', DONE: 'Done', CANCELLED: 'Cancelled' };
export const OPS_TASK_STATUS_TONES: Record<OpsTaskStatus, Tone> = { OPEN: 'info', IN_PROGRESS: 'info', BLOCKED: 'danger', DONE: 'success', CANCELLED: 'neutral' };

export const SETTLEMENT_STATUSES = def(['PENDING', 'INSTRUCTED', 'SETTLED', 'FAILED'] as const);
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];
export const SETTLEMENT_STATUS_LABELS: Record<SettlementStatus, string> = { PENDING: 'Pending', INSTRUCTED: 'Instructed', SETTLED: 'Settled', FAILED: 'Failed' };
export const SETTLEMENT_STATUS_TONES: Record<SettlementStatus, Tone> = { PENDING: 'warning', INSTRUCTED: 'info', SETTLED: 'success', FAILED: 'danger' };

export const CORPORATE_ACTION_TYPES = def(['DIVIDEND', 'SPLIT', 'RIGHTS', 'MERGER', 'OTHER'] as const);
export type CorporateActionType = (typeof CORPORATE_ACTION_TYPES)[number];
export const CORPORATE_ACTION_TYPE_LABELS: Record<CorporateActionType, string> = { DIVIDEND: 'Dividend', SPLIT: 'Split', RIGHTS: 'Rights issue', MERGER: 'Merger', OTHER: 'Other' };
/** Only dividends can be processed automatically (cash to portfolios); other types are tracked only. */
export const CORPORATE_ACTION_PROCESSABLE: CorporateActionType[] = ['DIVIDEND'];
export const CORPORATE_ACTION_STATUSES = def(['ANNOUNCED', 'PROCESSED', 'CANCELLED'] as const);
export type CorporateActionStatus = (typeof CORPORATE_ACTION_STATUSES)[number];
export const CORPORATE_ACTION_STATUS_LABELS: Record<CorporateActionStatus, string> = { ANNOUNCED: 'Announced', PROCESSED: 'Processed', CANCELLED: 'Cancelled' };
export const ENTITLEMENT_STATUSES = def(['PENDING', 'PAID', 'CANCELLED'] as const);
export type EntitlementStatus = (typeof ENTITLEMENT_STATUSES)[number];

export const CASE_TYPES = def(['LIMIT_BREACH', 'KYC_EXPIRY', 'AML_ALERT', 'COMPLAINT', 'OTHER'] as const);
export type CaseType = (typeof CASE_TYPES)[number];
export const CASE_TYPE_LABELS: Record<CaseType, string> = { LIMIT_BREACH: 'Limit breach', KYC_EXPIRY: 'KYC expiry', AML_ALERT: 'AML alert', COMPLAINT: 'Complaint', OTHER: 'Other' };
export const CASE_SEVERITIES = def(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const);
export type CaseSeverity = (typeof CASE_SEVERITIES)[number];
export const CASE_SEVERITY_LABELS: Record<CaseSeverity, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' };
export const CASE_SEVERITY_TONES: Record<CaseSeverity, Tone> = { LOW: 'neutral', MEDIUM: 'info', HIGH: 'warning', CRITICAL: 'danger' };
export const CASE_STATUSES = def(['OPEN', 'IN_REVIEW', 'ESCALATED', 'CLOSED'] as const);
export type CaseStatus = (typeof CASE_STATUSES)[number];
export const CASE_STATUS_LABELS: Record<CaseStatus, string> = { OPEN: 'Open', IN_REVIEW: 'In review', ESCALATED: 'Escalated', CLOSED: 'Closed' };
export const CASE_STATUS_TONES: Record<CaseStatus, Tone> = { OPEN: 'info', IN_REVIEW: 'info', ESCALATED: 'danger', CLOSED: 'neutral' };

export const SERVICE_REQUEST_STATUSES = def(['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'RESOLVED', 'CLOSED'] as const);
export type ServiceRequestStatus = (typeof SERVICE_REQUEST_STATUSES)[number];
export const SERVICE_REQUEST_STATUS_LABELS: Record<ServiceRequestStatus, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', WAITING_CLIENT: 'Waiting for client', RESOLVED: 'Resolved', CLOSED: 'Closed' };
export const SERVICE_REQUEST_STATUS_TONES: Record<ServiceRequestStatus, Tone> = { OPEN: 'info', IN_PROGRESS: 'info', WAITING_CLIENT: 'warning', RESOLVED: 'success', CLOSED: 'neutral' };
export const SERVICE_REQUEST_CATEGORIES = def(['General', 'Statement or report', 'Capital call', 'Account details', 'Documents', 'Other'] as const);

export const SIGNATURE_STATUSES = def(['PENDING', 'SIGNED', 'DECLINED', 'EXPIRED', 'CANCELLED'] as const);
export type SignatureStatus = (typeof SIGNATURE_STATUSES)[number];
export const SIGNATURE_STATUS_LABELS: Record<SignatureStatus, string> = { PENDING: 'Awaiting signature', SIGNED: 'Signed', DECLINED: 'Declined', EXPIRED: 'Expired', CANCELLED: 'Cancelled' };
export const SIGNATURE_STATUS_TONES: Record<SignatureStatus, Tone> = { PENDING: 'warning', SIGNED: 'success', DECLINED: 'danger', EXPIRED: 'neutral', CANCELLED: 'neutral' };

export const SCHEDULE_FREQUENCIES = def(['WEEKLY', 'MONTHLY', 'QUARTERLY'] as const);
export type ScheduleFrequency = (typeof SCHEDULE_FREQUENCIES)[number];
export const SCHEDULE_FREQUENCY_LABELS: Record<ScheduleFrequency, string> = { WEEKLY: 'Weekly', MONTHLY: 'Monthly', QUARTERLY: 'Quarterly' };
export const REPORT_RUN_STATUSES = def(['SUCCEEDED', 'FAILED', 'SKIPPED'] as const);
export type ReportRunStatus = (typeof REPORT_RUN_STATUSES)[number];

// ── currencies ──────────────────────────────────────────────────────────────
export const CURRENCIES = def(['USD', 'ZWG', 'ZAR', 'GBP', 'EUR'] as const);
export type Currency = (typeof CURRENCIES)[number];
