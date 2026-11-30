import { z } from 'zod';
import {
  ALERT_DIRECTIONS,
  ASSET_CLASSES,
  LIMIT_ACTIONS,
  LIMIT_METRICS,
  LIMIT_METRIC_UNITS,
  LIMIT_SCOPES,
  SAVED_ITEM_KINDS,
  type LimitMetric,
  type LimitState,
  type TradeOutcome,
} from '../enums';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

/** Threshold sanity per metric: exposure limits are percentages (0–100], liquidity cover is a multiple (> 0). */
function thresholdError(metric: LimitMetric, threshold: number): string | null {
  if (LIMIT_METRIC_UNITS[metric] === '%') return threshold > 0 && threshold <= 100 ? null : 'Enter a percentage between 0 and 100';
  return threshold > 0 && threshold <= 20 ? null : 'Enter a cover multiple between 0 and 20';
}

/** No default here: in zod 4 a default inside `.optional()` is re-applied to an absent key, which would reset the stored value on a partial update. */
const warnFractionBase = z.number().min(0.5, 'Between 50% and 99%').max(0.99, 'Between 50% and 99%');

const limitFields = {
  name: z.string().trim().min(2, 'Name is required').max(80),
  scope: z.enum(LIMIT_SCOPES).default('HOUSE'),
  portfolioId: z.string().optional(),
  metric: z.enum(LIMIT_METRICS, { error: 'Select a metric' }),
  assetClass: z.enum(ASSET_CLASSES).optional(),
  threshold: z.number({ error: 'Enter a threshold' }),
  warnFraction: warnFractionBase.default(0.85),
  action: z.enum(LIMIT_ACTIONS).default('WARN'),
  effectiveFrom: isoDate,
  note: z.string().trim().max(500).optional(),
};

export const createLimitSchema = z.object(limitFields).superRefine((v, ctx) => {
  if (v.scope === 'PORTFOLIO' && !v.portfolioId) ctx.addIssue({ code: 'custom', path: ['portfolioId'], message: 'Select the portfolio this limit applies to' });
  if (v.scope === 'HOUSE' && v.portfolioId) ctx.addIssue({ code: 'custom', path: ['portfolioId'], message: 'House limits do not belong to one portfolio' });
  if (v.metric === 'ASSET_CLASS_MAX' && !v.assetClass) ctx.addIssue({ code: 'custom', path: ['assetClass'], message: 'Select the asset class' });
  if (v.metric !== 'ASSET_CLASS_MAX' && v.assetClass) ctx.addIssue({ code: 'custom', path: ['assetClass'], message: 'Asset class only applies to the asset-class limit' });
  const err = thresholdError(v.metric, v.threshold);
  if (err) ctx.addIssue({ code: 'custom', path: ['threshold'], message: err });
});
export type CreateLimitInput = z.infer<typeof createLimitSchema>;

/** Editing a DRAFT limit: scope / metric / asset class are fixed once created. */
export const updateLimitSchema = z.object({
  name: limitFields.name.optional(),
  threshold: z.number().optional(),
  warnFraction: warnFractionBase.optional(),
  action: z.enum(LIMIT_ACTIONS).optional(),
  effectiveFrom: isoDate.optional(),
  note: limitFields.note,
});
export type UpdateLimitInput = z.infer<typeof updateLimitSchema>;

export const limitDecisionSchema = z.object({ note: z.string().trim().max(500).optional() });
export const retireLimitSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(500) });

/** One evaluated limit as returned by GET /limits/evaluate. */
export interface LimitEvaluation {
  limitId: string;
  ref: string;
  name: string;
  scope: 'HOUSE' | 'PORTFOLIO';
  portfolioId: string | null;
  portfolioName: string | null;
  metric: LimitMetric;
  assetClass: string | null;
  unit: '%' | '×';
  threshold: number;
  warnFraction: number;
  action: 'WARN' | 'APPROVAL' | 'BLOCK';
  current: number;
  /** MAX metrics: threshold − current; MIN metrics: current − threshold (negative = breached) */
  headroom: number;
  /** current as a share of the threshold (MAX) or threshold as a share of current (MIN), 0–100+ */
  usedPct: number;
  state: LimitState;
  /** for SINGLE_ISSUER: the issuer driving the number */
  driver?: string | null;
}

/** One limit re-evaluated AFTER a proposed trade (POST /limits/pre-trade; stored on orders as `limitChecks`). */
export interface PreTradeCheck extends LimitEvaluation {
  before: number;
  after: number;
  /** true when this trade moves the metric in the unfavourable direction */
  worsened: boolean;
  /** true when this check triggers its action (post-trade breach that the trade made worse) */
  triggered: boolean;
}
export interface PreTradeResult {
  outcome: TradeOutcome;
  blocked: boolean;
  requiresApproval: boolean;
  checks: PreTradeCheck[];
  messages: string[];
}

// ── order ticket pre-trade assessment (POST /orders/pre-trade) ──────────────
export type TicketCheckKey = 'MANDATE' | 'CASH_POSITION' | 'LIQUIDITY' | 'ISSUER' | 'LIMIT_BOOK';
export type TicketCheckOutcome = 'PASS' | 'WARN' | 'BLOCK';
export const TICKET_CHECK_LABELS: Record<TicketCheckKey, string> = {
  MANDATE: 'Mandate eligibility',
  CASH_POSITION: 'Cash / position availability',
  LIQUIDITY: 'Liquidity & market impact',
  ISSUER: 'Issuer concentration',
  LIMIT_BOOK: 'Other limits',
};

/** One named pre-trade check. The first four always appear; `LIMIT_BOOK` appears only when another limit of the book is triggered. */
export interface TicketCheck {
  key: TicketCheckKey;
  label: string;
  outcome: TicketCheckOutcome;
  /** one line the ticket shows under the label */
  message: string;
  /** a WARN that, by policy, needs an independent approver (ADV above the approval threshold, a limit whose action is APPROVAL) */
  needsApproval?: boolean;
}

export type AdvStatus = 'WITHIN_GUIDE' | 'ABOVE_GUIDE' | 'NEEDS_APPROVAL';

/**
 * Structured pre-trade result for the order ticket. Money fields are decimal strings in the portfolio base currency
 * (`currency`), never converted for display. `outcome` is the overall result that decides what submit does:
 * BLOCK is refused, APPROVAL needs an independent approver, WARN and OK go through.
 */
export interface PreTradeAssessment {
  outcome: TradeOutcome;
  blocked: boolean;
  requiresApproval: boolean;
  currency: string;
  side: 'BUY' | 'SELL';
  quantity: string;
  price: string;
  dealingAccount: {
    /** "CBZ ZWG Operating · •••• 7731", or "No custodian account linked" */
    label: string;
    linked: boolean;
    /** where the label comes from: a linked custodian account, the portfolio setup's cash account, or nothing */
    source: 'CUSTODIAN_ACCOUNT' | 'PORTFOLIO_SETUP' | 'NONE';
    portfolioName: string;
    ledger: string;
    note: string;
  };
  cash: {
    available: string;
    /** signed effect of the trade on cash: negative for a buy (consideration plus estimated costs), positive for a sell (proceeds net of costs) */
    required: string;
    after: string;
    note: string;
  };
  fee: { pct: number; amount: string; minimumFee: string; minimumApplied: boolean };
  consideration: { amount: string; quantity: string; price: string };
  adv: {
    avgDailyVolume: number | null;
    participationPct: number | null;
    status: AdvStatus | null;
    guidePct: number;
    approvalPct: number;
    barsUsed: number;
    /** why the participation could not be measured */
    reason: string | null;
  };
  issuer: {
    ticker: string;
    /** share of the portfolio held in this security after the trade (null when the portfolio has no value) */
    weightAfterPct: number | null;
    weightBeforePct: number | null;
    /** the single-issuer limit that applies, null when none is active or it does not apply to this security */
    limitPct: number | null;
    limitAction: 'WARN' | 'APPROVAL' | 'BLOCK' | null;
    limitRef: string | null;
    applies: boolean;
  };
  checks: TicketCheck[];
  /** the limit book, limit by limit (the same structure POST /limits/pre-trade returns) */
  limits: PreTradeResult;
  /** one line per BLOCK or WARN, for the audit trail and the order timeline */
  messages: string[];
}

// ── saved items & price alerts ───────────────────────────────────────────────
export const saveItemSchema = z.object({
  kind: z.enum(SAVED_ITEM_KINDS),
  scope: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1, 'Name is required').max(80),
  payload: z.record(z.string(), z.unknown()),
});
export type SaveItemInput = z.infer<typeof saveItemSchema>;

export const createPriceAlertSchema = z.object({
  securityId: z.string().min(1, 'Select a security'),
  direction: z.enum(ALERT_DIRECTIONS),
  price: z.number({ error: 'Enter a price' }).positive('Price must be greater than zero'),
  note: z.string().trim().max(200).optional(),
});
export type CreatePriceAlertInput = z.infer<typeof createPriceAlertSchema>;
