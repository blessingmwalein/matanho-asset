import { z } from 'zod';
import { CURRENCIES } from '../enums';

/**
 * Cash & ledgers. Reference screen: docs/reference/ui/cash-ledgers.png. Rules: docs/WAVE2.md.
 *
 * Sign convention: a cash account is an ASSET. A DEBIT to the cash line is cash IN (+); a CREDIT is cash OUT (-).
 * Journals are immutable once POSTED; a correction is a reversing journal that points at the original.
 * Money in API payloads is a decimal string (as everywhere else); never do arithmetic on the display value.
 *
 * Route response shapes (all under /cash; `Paged<T>` = `{ data: T[], meta: { page, pageSize, total, totalPages } }`):
 *   GET accounts?investorId&portfolioId&status&q&page&pageSize   Paged<CashAccountView>      GET accounts/:id  CashAccountView   PATCH accounts/:id  CashAccountView
 *   GET accounts/:id/position?asOf=(YYYY-MM-DD or ISO date-time)  CashPosition
 *   GET accounts/:id/ledger?from&to&status&source&q&page&pageSize LedgerPage                 GET journals/:id  LedgerJournalDetail
 *   POST journals | journals/:id/reverse  LedgerJournalView (PENDING_APPROVAL)               POST journals/:id/approve | reject  LedgerJournalView
 *   GET accounts/:id/reservations?status&page&pageSize            Paged<ReservationView>     POST reservations/:id/release  ReservationView
 *   GET accounts/:id/expected                                      ExpectedMovementView[]    (not paged)
 *   GET accounts/:id/holds?status=ACTIVE|RELEASED&page&pageSize   Paged<HoldView>            POST accounts/:id/holds  HoldView   POST holds/:id/release  HoldView
 *   GET withdrawals?status&cashAccountId&q&page&pageSize          Paged<WithdrawalView>      POST withdrawals | :id/approve | :id/reject | :id/cancel  WithdrawalView
 *   GET accounts/:id/statements?page&pageSize                     Paged<StatementImportView> POST statements  StatementImportDetail   GET statements/:id  StatementImportDetail
 *   POST statement-lines/:id/match | ignore                        StatementLineView         GET summary  CashSummary
 * Errors: 400 validation (`errors` by field), 403 permission or maker-is-checker, 404 unknown id, 409 wrong state, 422 business rule (`errors` by field).
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');
const money = (label: string) => z.number({ error: `${label} is required` }).positive(`${label} must be greater than zero`).max(1_000_000_000_000);

// ── enums, labels, tones ────────────────────────────────────────────────────
export const CASH_ACCOUNT_STATUSES = ['ACTIVE', 'FROZEN', 'CLOSED'] as const;
export type CashAccountStatus = (typeof CASH_ACCOUNT_STATUSES)[number];

export const JOURNAL_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'POSTED', 'REJECTED', 'REVERSED'] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];
export const JOURNAL_STATUS_LABELS: Record<JournalStatus, string> = { DRAFT: 'Draft', PENDING_APPROVAL: 'Pending approval', POSTED: 'Posted', REJECTED: 'Rejected', REVERSED: 'Reversed' };
export const JOURNAL_STATUS_TONES: Record<JournalStatus, 'neutral' | 'amber' | 'green' | 'red'> = { DRAFT: 'neutral', PENDING_APPROVAL: 'amber', POSTED: 'green', REJECTED: 'red', REVERSED: 'neutral' };

export const JOURNAL_SOURCES = ['OPENING_BALANCE', 'ORDER_SETTLEMENT', 'CLIENT_DEPOSIT', 'CLIENT_WITHDRAWAL', 'DIVIDEND', 'EXTERNAL_FEE', 'MANUAL_ADJUSTMENT', 'BANK_STATEMENT', 'REVERSAL'] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];
export const JOURNAL_SOURCE_LABELS: Record<JournalSource, string> = {
  OPENING_BALANCE: 'Opening balance',
  ORDER_SETTLEMENT: 'Order settlement',
  CLIENT_DEPOSIT: 'Client deposit',
  CLIENT_WITHDRAWAL: 'Client withdrawal',
  DIVIDEND: 'Dividend',
  EXTERNAL_FEE: 'External fee',
  MANUAL_ADJUSTMENT: 'Manual adjustment',
  BANK_STATEMENT: 'Bank statement entry',
  REVERSAL: 'Reversal',
};
/** Sources a person may enter by hand (the rest are posted by the system from orders, withdrawals, transactions and reversals). */
export const MANUAL_JOURNAL_SOURCES = ['CLIENT_DEPOSIT', 'EXTERNAL_FEE', 'DIVIDEND', 'MANUAL_ADJUSTMENT'] as const;

export const RESERVATION_STATUSES = ['ACTIVE', 'RELEASED', 'CONSUMED'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];
export const HOLD_KINDS = ['COMPLIANCE', 'LEGAL', 'OPERATIONAL'] as const;
export type CashHoldKind = (typeof HOLD_KINDS)[number];
export const HOLD_KIND_LABELS: Record<CashHoldKind, string> = { COMPLIANCE: 'Compliance hold', LEGAL: 'Legal hold', OPERATIONAL: 'Operational hold' };

export const WITHDRAWAL_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type WithdrawalStatus = (typeof WITHDRAWAL_STATUSES)[number];
export const WITHDRAWAL_STATUS_LABELS: Record<WithdrawalStatus, string> = { PENDING_APPROVAL: 'Pending approval', APPROVED: 'Approved and posted', REJECTED: 'Rejected', CANCELLED: 'Cancelled' };

export const STATEMENT_MATCH_STATUSES = ['UNMATCHED', 'SUGGESTED', 'MATCHED', 'IGNORED'] as const;
export type StatementLineMatch = (typeof STATEMENT_MATCH_STATUSES)[number];

/** Chart of accounts used by the double-entry lines. CLIENT_CASH is the cash line itself. */
export const LEDGER_ACCOUNTS = ['CLIENT_CASH', 'CLIENT_FUNDS_CONTROL', 'INVESTMENTS', 'DIVIDEND_INCOME', 'BANK_FEES', 'ADJUSTMENT'] as const;
export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];
export const LEDGER_ACCOUNT_LABELS: Record<LedgerAccount, string> = {
  CLIENT_CASH: 'Client cash',
  CLIENT_FUNDS_CONTROL: 'Client funds control',
  INVESTMENTS: 'Investments',
  DIVIDEND_INCOME: 'Dividend income',
  BANK_FEES: 'Bank fees',
  ADJUSTMENT: 'Adjustment',
};

/** Version label shown on the available-cash proof ("Order eligible · rule AVAIL-USD-v1"). */
export const AVAILABLE_CASH_RULE = 'AVAIL-v1';

export const STATEMENT_CSV_COLUMNS = ['date', 'description', 'reference', 'amount'] as const;

// ── inputs ──────────────────────────────────────────────────────────────────
/** A person entering a journal by hand (maker). It is created PENDING_APPROVAL and posts only when an independent checker approves. */
export const createManualJournalSchema = z.object({
  cashAccountId: z.string().min(1, 'Select a cash account'),
  source: z.enum(MANUAL_JOURNAL_SOURCES),
  /** IN = cash into the account (debit the cash line), OUT = cash out of the account (credit the cash line). */
  direction: z.enum(['IN', 'OUT']),
  amount: money('Amount'),
  valueDate: isoDate,
  description: z.string().trim().min(3, 'Describe the movement').max(200),
  /** Bank advice, statement line or document reference supporting the entry (required: no unsupported manual journals). */
  evidenceRef: z.string().trim().min(3, 'Give the supporting evidence reference').max(120),
});
export type CreateManualJournalInput = z.infer<typeof createManualJournalSchema>;

export const journalDecisionSchema = z.object({ note: z.string().trim().max(1000).optional() });
export const journalRejectSchema = z.object({ note: z.string().trim().min(3, 'Give a reason').max(1000) });
export const reverseJournalSchema = z.object({ reason: z.string().trim().min(5, 'Explain why this journal is reversed').max(500) });

export const createHoldSchema = z.object({
  kind: z.enum(HOLD_KINDS),
  amount: money('Amount'),
  reason: z.string().trim().min(3, 'Give a reason').max(300),
});
export const releaseHoldSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(300) });
export const releaseReservationSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(300) });

/** Update-style schema without defaults (Zod 4 trap). */
export const updateCashAccountSchema = z.object({
  minimumBuffer: z.number().min(0).max(1_000_000_000_000).optional(),
  status: z.enum(['ACTIVE', 'FROZEN']).optional(),
});

export const createWithdrawalSchema = z.object({
  cashAccountId: z.string().min(1, 'Select a cash account'),
  amount: money('Amount'),
  reason: z.string().trim().min(3, 'Give a reason').max(300),
  valueDate: isoDate,
});
export type CreateWithdrawalInput = z.infer<typeof createWithdrawalSchema>;

/** The statement file is parsed by the API from CSV text (columns: date, description, reference, amount). Amounts are signed: positive = money in. */
export const importStatementSchema = z.object({
  cashAccountId: z.string().min(1, 'Select a cash account'),
  fileName: z.string().trim().min(1).max(200),
  csv: z.string().min(1, 'The file is empty').max(2_000_000),
  asOf: isoDate.optional(),
  openingBalance: z.number().optional(),
  closingBalance: z.number().optional(),
});
export type ImportStatementInput = z.infer<typeof importStatementSchema>;

export const matchStatementLineSchema = z.object({ journalId: z.string().min(1) });

// ── responses (shapes the API returns and the web renders) ──────────────────
export interface CashAccountView {
  id: string;
  ref: string;
  name: string;
  maskedNumber: string | null;
  currency: string;
  status: CashAccountStatus;
  minimumBuffer: string;
  portfolio: { id: string; ref: string; name: string; status: string };
  investor: { id: string; ref: string; legalName: string };
  openedAt: string;
}

/** One line of the "Available cash proof". */
export interface CashProofLine {
  key: 'POSTED_SETTLED' | 'COMMITTED_OUTFLOWS' | 'RESERVATIONS' | 'HOLDS' | 'PENDING_WITHDRAWALS' | 'MINIMUM_BUFFER';
  label: string;
  /** Signed contribution to available cash (outflows negative). */
  amount: string;
  /** LEDGER | POLICY | RESERVATION | CONTROL: the right-hand tag of the proof table. */
  source: 'LEDGER' | 'POLICY' | 'RESERVATION' | 'CONTROL';
  /** e.g. RSV-784 or the count behind the amount. */
  ref?: string;
}

/**
 * GET /cash/accounts/:id/position?asOf=
 *  postedSettled      = signed sum of cash lines of POSTED journals with valueDate <= asOf
 *  bookCash           = signed sum of cash lines of ALL POSTED journals (including future-dated)
 *  expectedNet        = bookCash - postedSettled (POSTED journals with valueDate > asOf), informational
 *  committedOutflows  = absolute value of the negative part of future-dated POSTED movements (a buy booked today that settles later has committed the cash)
 *  reserved           = sum of ACTIVE reservations;  holds = sum of unreleased holds;  pendingWithdrawals = sum of PENDING_APPROVAL withdrawals
 *  availableTrading   = max(0, postedSettled - committedOutflows - reserved - holds - pendingWithdrawals - minimumBuffer)
 *  withdrawable       = same inputs as availableTrading today (unsettled sale proceeds are never counted); kept as its own field for the screen
 */
export interface CashPosition {
  cashAccountId: string;
  /** Additive: the account reference and status (a FROZEN account blocks new orders, withdrawals and manual journals). */
  accountRef?: string;
  accountStatus?: CashAccountStatus;
  currency: string;
  asOf: string;
  postedSettled: string;
  bookCash: string;
  expectedNet: string;
  expectedMovements: number;
  committedOutflows: string;
  reserved: string;
  reservationCount: number;
  holds: string;
  holdCount: number;
  pendingWithdrawals: string;
  minimumBuffer: string;
  availableTrading: string;
  withdrawable: string;
  ruleVersion: string;
  proof: CashProofLine[];
  integrity: {
    /** Sum of all POSTED debits and credits on this account: must be equal. */
    debits: string;
    credits: string;
    balanced: boolean;
    /** Market value of the portfolio's CASH holding in the account currency (the book cash the rest of the app uses), null when none. */
    holdingCash: string | null;
    /** bookCash equals holdingCash to the cent. */
    matchesHolding: boolean;
  };
}

export interface LedgerLineView {
  id: string;
  account: LedgerAccount | string;
  isCashLine: boolean;
  debit: string;
  credit: string;
  currency: string;
}

export interface LedgerJournalView {
  id: string;
  ref: string;
  source: JournalSource;
  sourceRef: string | null;
  /** Deep link target of the source object, when there is one (order, transaction, withdrawal). */
  sourceLink: { kind: 'ORDER' | 'TRANSACTION' | 'WITHDRAWAL'; id: string; label: string } | null;
  description: string;
  valueDate: string;
  postedAt: string | null;
  status: JournalStatus;
  cashLine: { account: string; debit: string; credit: string; signed: string; currency: string } | null;
  lines: LedgerLineView[];
  maker: { id: string; name: string | null };
  checker: { id: string; name: string | null } | null;
  decisionNote: string | null;
  evidenceRef: string | null;
  reconStatus: 'UNMATCHED' | 'SUGGESTED' | 'MATCHED';
  reversalOf: { id: string; ref: string } | null;
  reversedBy: { id: string; ref: string } | null;
  /** Additive. The cash account the journal posts to ("CCA-1001 · USD" in the ledger table). */
  cashAccount?: { id: string; ref: string; currency: string };
  /** Additive. 0..1 score of the statement line that suggests or confirms the match ("Suggested 0.98"), null when none. */
  reconScore?: number | null;
  /** Additive. What the caller may do now (server-computed with the same rules as the write routes). */
  actions?: { approve: boolean; reject: boolean; reverse: boolean };
}

/** One step of a journal's trace (its audit trail). */
export interface JournalTraceEvent {
  at: string;
  action: string;
  actor: string | null;
  note: string | null;
}

/** GET /cash/journals/:id: the journal with its audit trail and the statement lines that match or suggest it. */
export interface LedgerJournalDetail extends LedgerJournalView {
  trace: JournalTraceEvent[];
  statementLines: Array<{ id: string; importId: string; importRef: string; valueDate: string; description: string; reference: string | null; amount: string; matchStatus: StatementLineMatch; suggestionScore: number | null }>;
}

export interface LedgerPage {
  data: LedgerJournalView[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
  /** Totals over the filtered POSTED journals of the period: opening posted cash, inflows, outflows, closing. Plus debit = credit check. */
  totals: { opening: string; inflows: string; outflows: string; closing: string; debits: string; credits: string; balanced: boolean };
}

export interface ReservationView {
  id: string;
  ref: string;
  amount: string;
  currency: string;
  status: ReservationStatus;
  reason: string;
  order: { id: string; ref: string; status: string } | null;
  createdAt: string;
  releasedAt: string | null;
  releaseReason: string | null;
}

export interface HoldView {
  id: string;
  kind: CashHoldKind;
  amount: string;
  reason: string;
  placedBy: { id: string; name: string | null };
  placedAt: string;
  releasedAt: string | null;
  releaseReason: string | null;
}

/** Row of the Expected cash tab: money that is booked or known but not yet settled. */
export interface ExpectedMovementView {
  kind: 'FUTURE_JOURNAL' | 'UNSETTLED_TRADE' | 'PENDING_WITHDRAWAL' | 'PENDING_JOURNAL';
  ref: string;
  description: string;
  expectedDate: string;
  /** Signed: positive = inflow, negative = outflow. */
  amount: string;
  currency: string;
  status: string;
  link: { kind: 'JOURNAL' | 'ORDER' | 'TRANSACTION' | 'WITHDRAWAL'; id: string } | null;
}

export interface WithdrawalView {
  id: string;
  ref: string;
  cashAccount: { id: string; ref: string; name: string; currency: string };
  portfolio: { id: string; ref: string; name: string };
  amount: string;
  currency: string;
  beneficiaryName: string;
  beneficiaryBank: string;
  beneficiaryAccountMasked: string;
  reason: string;
  valueDate: string;
  status: WithdrawalStatus;
  requestedBy: { id: string; name: string | null };
  approvedBy: { id: string; name: string | null } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  journal: { id: string; ref: string } | null;
  createdAt: string;
  /** What the caller may do now (server-computed with the same rules as the write routes). */
  actions: { approve: boolean; reject: boolean; cancel: boolean };
}

export interface StatementImportView {
  id: string;
  ref: string;
  fileName: string;
  asOf: string;
  openingBalance: string | null;
  closingBalance: string | null;
  lineCount: number;
  matchedCount: number;
  unmatchedCount: number;
  /** Additive: lines with a suggested journal waiting for confirmation, lines ignored by a person, and the account. */
  suggestedCount?: number;
  ignoredCount?: number;
  cashAccountId?: string;
  importedBy: { id: string; name: string | null };
  createdAt: string;
}

/** POST /cash/statements and GET /cash/statements/:id: the import, its lines and the statement-to-ledger difference. */
export interface StatementImportDetail extends StatementImportView {
  /** Posted ledger cash of the account at the statement date (value date on or before it); null when the statement gives no closing balance. */
  ledgerBalance: string | null;
  /** closingBalance minus ledgerBalance (zero = the external statement agrees with the ledger); null when there is no closing balance. */
  difference: string | null;
  /** Lines of the file that were skipped as exact duplicates of lines already imported for this account (only on the POST response). */
  skippedDuplicates?: number;
  lines: StatementLineView[];
}

export interface StatementLineView {
  id: string;
  valueDate: string;
  description: string;
  reference: string | null;
  amount: string;
  matchStatus: StatementLineMatch;
  matchedJournal: { id: string; ref: string } | null;
  suggestionScore: number | null;
  /** Additive. */
  importId?: string;
  importRef?: string;
}

export interface CashSummary {
  accounts: number;
  /** Per currency: sum of book cash of all active accounts. */
  bookCashByCurrency: Record<string, string>;
  pendingApprovals: { journals: number; withdrawals: number };
  unmatchedStatementLines: number;
  activeReservations: number;
  /** Accounts whose ledger does not agree with the portfolio CASH holding. */
  integrityBreaks: number;
}

/** Posting templates: which two lines a system journal gets (debit account, credit account). The cash line is CLIENT_CASH. */
export const JOURNAL_TEMPLATES: Record<Exclude<JournalSource, 'REVERSAL' | 'MANUAL_ADJUSTMENT' | 'ORDER_SETTLEMENT'>, { debitIn: LedgerAccount; creditIn: LedgerAccount; direction: 'IN' | 'OUT' }> = {
  OPENING_BALANCE: { debitIn: 'CLIENT_CASH', creditIn: 'CLIENT_FUNDS_CONTROL', direction: 'IN' },
  CLIENT_DEPOSIT: { debitIn: 'CLIENT_CASH', creditIn: 'CLIENT_FUNDS_CONTROL', direction: 'IN' },
  CLIENT_WITHDRAWAL: { debitIn: 'CLIENT_FUNDS_CONTROL', creditIn: 'CLIENT_CASH', direction: 'OUT' },
  DIVIDEND: { debitIn: 'CLIENT_CASH', creditIn: 'DIVIDEND_INCOME', direction: 'IN' },
  EXTERNAL_FEE: { debitIn: 'BANK_FEES', creditIn: 'CLIENT_CASH', direction: 'OUT' },
  BANK_STATEMENT: { debitIn: 'CLIENT_CASH', creditIn: 'CLIENT_FUNDS_CONTROL', direction: 'IN' },
};
/** ORDER_SETTLEMENT: BUY = debit INVESTMENTS / credit CLIENT_CASH (cash out); SELL = debit CLIENT_CASH / credit INVESTMENTS (cash in). MANUAL_ADJUSTMENT: IN = debit CLIENT_CASH / credit ADJUSTMENT; OUT = debit ADJUSTMENT / credit CLIENT_CASH. REVERSAL mirrors every line of the original. */

export const CASH_CURRENCIES = CURRENCIES;
