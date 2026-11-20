import type { CorporateActionStatus, CorporateActionType, OpsCategory, OpsPriority, OpsTaskStatus, SettlementStatus } from '@nexus/shared';

export type RunState = 'due' | 'blocked' | 'scheduled';

export interface RunbookItem {
  id: string;
  at: string;
  area: 'Settlement' | 'Cash' | 'Valuation' | 'Reporting' | 'Onboarding' | 'Corporate actions' | 'Operations';
  title: string;
  detail: string;
  state: RunState;
  href: string;
  ref: string | null;
}

export interface CalendarEntry {
  date: string;
  kind: 'CAPITAL_CALL' | 'DISTRIBUTION' | 'REPORTING_PERIOD';
  title: string;
  detail: string;
  overdue: boolean;
  href: string;
}

export interface WorkloadHour {
  hour: string;
  /** null for hours that have not happened yet */
  active: number | null;
  completed: number | null;
  blocked: number | null;
  /** staff actions in the audit log during that hour */
  events: number | null;
}

export interface OperationsInsight {
  asOf: string;
  today: string;
  kpis: {
    dueToday: { value: number; due: number; blocked: number };
    /** real: Settlement rows (pending, instructed and failed trades) */
    settlementExposure: { indicative?: true; amount: string; unsettled: number; currency: string; pending?: number; instructed?: number; failed?: number; overdue?: number; otherCurrencies?: string[] };
    cashDeadlines: { count: number; gross: string; currency: string; overdue: number };
    /** real: CorporateAction rows (`count` announced, `due` payable now) */
    corporateActions: { indicative?: true; count: number; due: number; upcoming7?: number };
    closeBlockers: { value: number; openExceptions: number; packsToReview: number; failedSettlements?: number };
  };
  runbook: RunbookItem[];
  closeDependencies: {
    settlement: { pct: number; openExceptions: number; unreconciled: number };
    cash: { pct: number; outstanding: number; overdue: number };
    valuation: { pct: number; packsAwaitingReview: number; reviewable: number };
    /** the only sample block left: there is no accounting module */
    accounting: { indicative: true; pct: number; note: string };
  };
  workload: { indicative?: true; hours: WorkloadHour[]; timezone?: string; basis?: string };
  cashChart: { indicative?: true; currency: string; events: Array<{ key: string; label: string; inflow: string; outflow: string; indicative: boolean }>; basis?: string };
  calendar: CalendarEntry[];
}

export interface HealthDetail {
  status: string;
  database?: string;
  storage?: string;
}

/* ── tasks ─────────────────────────────────────────────────────────────────── */
export interface TaskDependency {
  id: string;
  ref: string;
  title: string;
  status: OpsTaskStatus;
}

export interface OpsTask {
  id: string;
  ref: string;
  title: string;
  description: string | null;
  blockedReason: string | null;
  category: OpsCategory;
  categoryLabel: string;
  priority: OpsPriority;
  status: OpsTaskStatus;
  dueAt: string | null;
  overdue: boolean;
  ownerId: string | null;
  ownerName: string | null;
  dependsOn: TaskDependency | null;
  generated: boolean;
  sourceKey: string | null;
  href: string | null;
  completedAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskList {
  data: OpsTask[];
  counts: { open: number; inProgress: number; blocked: number; done: number; cancelled: number; overdue: number; unassigned: number };
  note: string;
}

export interface StaffOption {
  id: string;
  name: string;
  role: string | null;
}

/* ── settlements ───────────────────────────────────────────────────────────── */
export interface SettlementRow {
  id: string;
  transactionRef: string;
  tradeReference: string | null;
  portfolio: { id: string; ref: string; name: string };
  security: { id: string; ticker: string; name: string } | null;
  side: 'BUY' | 'SELL' | null;
  tradeDate: string;
  settlementDate: string;
  amount: string;
  currency: string;
  status: SettlementStatus;
  counterparty: string | null;
  failReason: string | null;
  instructedAt: string | null;
  settledAt: string | null;
  overdue: boolean;
  daysToSettle: number;
}

export interface SettlementSummary {
  pending: number;
  instructed: number;
  settled: number;
  failed: number;
  overdue: number;
  unsettledCount: number;
  exposureAmount: string;
  exposureCurrency: string;
  otherCurrencies: string[];
}

export interface SettlementList {
  data: SettlementRow[];
  summary: SettlementSummary;
}

/* ── corporate actions ─────────────────────────────────────────────────────── */
export interface EntitlementSummary {
  count: number;
  total: string;
  pending: number;
  paid: number;
  cancelled: number;
}

export interface CorporateActionRow {
  id: string;
  ref: string;
  security: { id: string; ticker: string; name: string; currency: string };
  type: CorporateActionType;
  typeLabel: string;
  status: CorporateActionStatus;
  exDate: string | null;
  recordDate: string | null;
  payDate: string | null;
  ratePerShare: string | null;
  currency: string;
  description: string | null;
  processable: boolean;
  payable: boolean;
  daysToPay: number | null;
  processedAt: string | null;
  processedBy: string | null;
  createdAt: string;
  entitlements: EntitlementSummary;
  basis: string;
}

export interface EntitlementRow {
  id: string;
  portfolio: { id: string; ref: string; name: string; baseCurrency: string };
  quantity: string;
  amount: string;
  currency: string;
  status: 'PENDING' | 'PAID' | 'CANCELLED';
  transactionRef: string | null;
  currencyMatch: boolean;
  note: string | null;
}

export interface CorporateActionDetail extends CorporateActionRow {
  entitlementRows: EntitlementRow[];
}

export interface CorporateActionList {
  data: CorporateActionRow[];
  summary: { announced: number; payable: number; processed: number; cancelled: number };
  basis: string;
}

export interface ProcessResult {
  action: CorporateActionDetail;
  paid: Array<{ portfolio: string; amount: string; transaction: string }>;
  skipped: Array<{ portfolio: string; reason: string }>;
  totalPaid: string;
  summary: string;
}
