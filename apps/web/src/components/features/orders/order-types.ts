import type { AssetClass, OrderStatus, OrderTif, OrderType, PortfolioStatus, PreTradeCheck, PreTradeResult, Side, TradeOutcome } from '@nexus/shared';
import type { ChipTone } from '@/components/os/os-ui';

/** One order as returned by `GET /orders` and `GET /orders/:id`. Quantities and prices are decimal strings; money is a string with 2dp. */
export interface OrderRow {
  id: string;
  ref: string;
  status: OrderStatus;
  portfolio: { id: string; ref: string; name: string; baseCurrency: string; status: PortfolioStatus };
  security: { id: string; ticker: string; name: string; currency: string; assetClass: AssetClass; exchange: string | null; lastPrice: string };
  side: Side;
  orderType: OrderType;
  tif: OrderTif;
  currency: string;
  quantity: string;
  limitPrice: string | null;
  estPrice: string | null;
  estValue: string | null;
  filledQuantity: string;
  remainingQuantity: string;
  avgFillPrice: string | null;
  filledValue: string | null;
  limitOutcome: TradeOutcome | null;
  note: string | null;
  /** investment / implementation rationale (mandatory to submit) */
  rationale: string | null;
  broker: string | null;
  settlementCycle: string | null;
  executionRoute: string | null;
  /** dealing fee at submit time: rate in percent and amount in the portfolio currency */
  feePct: string | null;
  estFee: string | null;
  decisionNote: string | null;
  createdById: string;
  createdBy: string | null;
  submittedById: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  decidedById: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderFillRow {
  id: string;
  seq: number;
  quantity: string;
  price: string;
  amount: string;
  executedAt: string;
  recordedBy: string | null;
  createdAt: string;
  transaction: { id: string; ref: string; tradeReference: string | null; broker: string | null; status: string } | null;
}

export interface OrderAuditRow {
  id: string;
  action: string;
  actor: string | null;
  at: string;
  note: string | null;
  messages: string[] | null;
}

export interface OrderDetail extends OrderRow {
  limitChecks: PreTradeCheck[];
  /** true when this order needs an approver other than its author / submitter (policy switch or an APPROVAL-level limit) */
  independentApproval: boolean;
  fills: OrderFillRow[];
  audit: OrderAuditRow[];
}

export interface OrderSummary {
  counts: Record<OrderStatus, number>;
  total: number;
  open: number;
  pendingApprovals: number;
  /** pending orders the signed-in user could decide right now */
  awaitingMyDecision: number;
  ownPending: number;
  /** policy.makerChecker.orders */
  makerChecker: boolean;
  oldestPendingAt: string | null;
}

/** Fill response: the updated order plus what the fill posted. */
export interface FillResult extends OrderRow {
  fill: { id: string; quantity: string; price: string; executedAt: string; transaction: { id: string; ref: string; tradeReference: string | null }; holdingChanges?: Array<{ ticker: string; before: string; after: string }> };
}

/** Query keys. A separate prefix from ORDERS_KEYS (market panel) so invalidating the order book never refetches candles. */
export const ORDER_KEYS = {
  root: ['order-book'] as const,
  list: (params: unknown) => ['order-book', 'list', params] as const,
  summary: ['order-book', 'summary'] as const,
  detail: (id: string) => ['order-book', 'detail', id] as const,
  working: (securityId: string) => ['order-book', 'working', securityId] as const,
  approvals: ['order-book', 'approvals'] as const,
  preTrade: (p: unknown) => ['order-book', 'pre-trade', p] as const,
};

/** Order-ticket queries live under their own prefix so saving an order (which invalidates `order-book`) never refetches the price history. */
export const TICKET_KEYS = {
  market: (securityId: string) => ['order-ticket', 'market', securityId] as const,
  assess: (p: unknown) => ['order-ticket', 'assess', p] as const,
};

/** Everything a fill (or a posted trade) can change on other screens. */
export const ORDER_FILL_INVALIDATE = [['order-book'], ['orders', 'position'], ['portfolio'], ['portfolios'], ['holdings'], ['transactions'], ['dashboard'], ['investor']] as const;

export const ORDER_STATUS_CHIP: Record<OrderStatus, ChipTone> = {
  DRAFT: 'grey',
  PENDING_APPROVAL: 'amber',
  APPROVED: 'blue',
  PARTIALLY_FILLED: 'violet',
  FILLED: 'green',
  REJECTED: 'red',
  CANCELLED: 'grey',
};

export const OUTCOME_CHIP: Record<TradeOutcome, { tone: ChipTone; label: string; blurb: string }> = {
  OK: { tone: 'green', label: 'Within limits', blurb: 'No limit is triggered by this order.' },
  WARN: { tone: 'amber', label: 'Warning', blurb: 'A limit with a warn action is breached. The order can still be submitted.' },
  APPROVAL: { tone: 'amber', label: 'Approval required', blurb: 'A limit that needs an independent approver is breached.' },
  BLOCK: { tone: 'red', label: 'Blocked', blurb: 'A hard limit would be breached. The order cannot be submitted.' },
};

export type PreTradeView = Pick<PreTradeResult, 'outcome' | 'checks' | 'messages'>;

/** Is this order one the signed-in user may not approve because they made or submitted it? */
export const isOwnOrder = (o: Pick<OrderRow, 'createdById' | 'submittedById'>, userId?: string) => !!userId && (o.createdById === userId || o.submittedById === userId);

export const AUDIT_LABEL: Record<string, { title: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }> = {
  ORDER_CREATED: { title: 'Order created as a draft', tone: 'neutral' },
  ORDER_EDITED: { title: 'Draft edited', tone: 'neutral' },
  ORDER_SUBMITTED: { title: 'Submitted: pre-trade limits checked', tone: 'info' },
  ORDER_SUBMIT_BLOCKED: { title: 'Submission blocked by a pre-trade control', tone: 'danger' },
  ORDER_APPROVE_BLOCKED: { title: 'Approval refused: the pre-trade check blocks it now', tone: 'danger' },
  ORDER_FILL_BLOCKED: { title: 'Fill refused: the pre-trade check blocks it', tone: 'danger' },
  ORDER_AUTO_APPROVED: { title: 'Approved automatically', tone: 'success' },
  ORDER_APPROVED: { title: 'Approved', tone: 'success' },
  ORDER_REJECTED: { title: 'Rejected', tone: 'danger' },
  ORDER_PARTIALLY_FILLED: { title: 'Fill recorded: partly filled', tone: 'info' },
  ORDER_FILLED: { title: 'Fill recorded: order filled', tone: 'success' },
  ORDER_CANCELLED: { title: 'Cancelled', tone: 'warning' },
};
