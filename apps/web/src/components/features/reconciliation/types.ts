import type { ExceptionStatus, ExceptionType, ReconItemKind, ReconStatus } from '@nexus/shared';

export interface PrimaryDifference {
  field: string;
  label: string;
  custodian: string;
  internal: string;
  /** signed: custodian minus internal */
  delta: string;
}

export interface SourceFeed {
  custodianId: string;
  name: string;
  status: 'LIVE' | 'STALE' | 'NONE';
  lastSubmissionAt: string | null;
  pending: number;
  accounts: Array<{ accountNumber: string; lastSubmissionAt: string | null; pending: number }>;
}
export interface SourceHealth {
  feeds: SourceFeed[];
  live: number;
  total: number;
}

export interface ReconSummary {
  counts: Record<ReconStatus, number>;
  totalItems: number;
  openExceptions: number;
  needsAction: number;
  waitingSource: number;
  unreconciledSubmissions: { executions: number; dayEnds: number; total: number };
  /** resolutions proposed by a maker that wait for an independent checker */
  pendingConfirmation: number;
  /** Ready only when a run exists, it reconciled something, every expected source arrived and no break or pending confirmation is open */
  closeReadiness: {
    ready: boolean;
    reasons: string[];
    batch: { ref: string; businessDate: string; status: string; items: number } | null;
    expectedSources: number;
    missingSources: string[];
  };
  lastRun: { batchRef: string | null; businessDate: string | null; at: string; by: string | null; processed: number | null } | null;
}

export interface ReconRow {
  id: string;
  kind: ReconItemKind;
  status: ReconStatus;
  batch: { id: string; ref: string; businessDate: string };
  portfolio: { id: string; ref: string; name: string } | null;
  tradeReference: string | null;
  ticker: string | null;
  quantity: string | null;
  price: string | null;
  currency: string | null;
  date: string | null;
  custodianRef: string | null;
  custodian: string | null;
  accountNumber: string | null;
  transactionRef: string | null;
  amount: string | null;
  difference: PrimaryDifference | null;
  exceptionCount: number;
  openExceptions: number;
  openExceptionTypes: ExceptionType[];
  superseded: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DiffRow {
  field: string;
  label: string;
  custodian: string | null;
  internal: string | null;
  differs: boolean;
  note?: string;
}

export interface ReconException {
  id: string;
  type: ExceptionType;
  description: string;
  expected: string | null;
  actual: string | null;
  status: ExceptionStatus;
  resolutionNote: string | null;
  resolvedById: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  resolutionCode: string | null;
  resolutionLabel: string | null;
  /** cash and holdings breaks are closed only by propose (maker) then confirm (a different checker) */
  requiresChecker: boolean;
  proposal: { code: string | null; codeLabel: string | null; note: string | null; evidenceRef: string | null; proposedById: string | null; proposedByName: string | null; proposedAt: string } | null;
  reopenedAt: string | null;
  reopenCount: number;
  createdAt: string;
}

export interface ReconDetail {
  id: string;
  kind: ReconItemKind;
  status: ReconStatus;
  batch: { id: string; ref: string; businessDate: string };
  portfolio: { id: string; ref: string; name: string; baseCurrency: string } | null;
  tradeReference: string | null;
  ticker: string | null;
  currency: string | null;
  matchKey: string | null;
  superseded: boolean;
  source: Record<string, unknown> | null;
  internal: Record<string, unknown> | null;
  differences: DiffRow[];
  primaryDifference: PrimaryDifference | null;
  exceptions: ReconException[];
  openExceptions: number;
  submission: {
    kind: 'EXECUTION' | 'DAY_END';
    id: string;
    ref: string;
    version: number;
    isCurrent: boolean;
    reconStatus: ReconStatus;
    correctionReason?: string | null;
    custodian: { id: string; name: string };
    account: { id: string; accountNumber: string; name: string };
    submittedByName: string | null;
    createdAt: string;
    fileName?: string | null;
    fileSha256?: string | null;
    rawPayload: Record<string, unknown>;
    document: { id: string; title: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; version: number } | null;
  } | null;
  transaction: {
    id: string;
    ref: string;
    tradeReference: string | null;
    side: 'BUY' | 'SELL' | null;
    ticker: string | null;
    security: string | null;
    quantity: string;
    price: string;
    amount: string;
    currency: string;
    tradeDate: string;
    settlementDate: string | null;
    broker: string | null;
    status: string;
  } | null;
  timeline: Array<{ id: string; title: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; body?: string; at: string; actor: string | null }>;
  createdAt: string;
  updatedAt: string;
}

export const EXCEPTION_LABELS: Record<ExceptionType, string> = {
  NO_INTERNAL_MATCH: 'No internal match',
  NO_CUSTODIAN_RECORD: 'No custodian record',
  PROBABLE_MATCH: 'Probable match',
  QUANTITY_DIFFERENCE: 'Quantity difference',
  PRICE_DIFFERENCE: 'Price difference',
  CURRENCY_DIFFERENCE: 'Currency difference',
  SETTLEMENT_DATE_DIFFERENCE: 'Settlement date difference',
  CASH_DIFFERENCE: 'Cash difference',
  HOLDINGS_VALUE_DIFFERENCE: 'Holdings value difference',
  TRADE_COUNT_DIFFERENCE: 'Trade count difference',
};

export const ITEM_KIND_LABELS: Record<ReconItemKind, string> = {
  EXECUTION: 'Execution',
  DAY_END: 'Day-end',
  INTERNAL_ORPHAN: 'Internal only',
};
