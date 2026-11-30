import { z } from 'zod';
import { ORDER_TIFS, ORDER_TYPES, SIDES } from '../enums';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

// ── orders ──────────────────────────────────────────────────────────────────
const orderFields = {
  portfolioId: z.string().min(1, 'Select a portfolio'),
  securityId: z.string().min(1, 'Select a security'),
  side: z.enum(SIDES, { error: 'Select buy or sell' }),
  orderType: z.enum(ORDER_TYPES).default('MARKET'),
  quantity: z.number({ error: 'Enter a quantity' }).positive('Quantity must be greater than zero'),
  limitPrice: z.number().positive('Limit price must be greater than zero').optional(),
  tif: z.enum(ORDER_TIFS).default('DAY'),
  note: z.string().trim().max(500).optional(),
};

/**
 * Order-ticket instruction fields (no defaults: in Zod 4 a default inside `.optional()` is re-applied to an absent key,
 * which would overwrite the stored value on a partial update). The rationale is mandatory to SUBMIT (checked by the API
 * and the ticket) but a draft may be saved without it. Broker, route and settlement cycle are validated against the
 * `trading.defaults` setting by the API.
 */
const ticketFields = {
  rationale: z.string().trim().max(1000, 'Keep the rationale under 1,000 characters').optional(),
  broker: z.string().trim().max(80).optional(),
  settlementCycle: z.string().trim().regex(/^T\+\d{1,2}$/, 'Use a settlement cycle such as T+3').optional(),
  executionRoute: z.string().trim().max(80).optional(),
};

export const createOrderSchema = z
  .object({ ...orderFields, ...ticketFields, /** create and submit for approval in one step */ submit: z.boolean().default(false) })
  .superRefine((v, ctx) => {
    if (v.orderType === 'LIMIT' && v.limitPrice === undefined) ctx.addIssue({ code: 'custom', path: ['limitPrice'], message: 'Enter the limit price' });
    if (v.orderType === 'MARKET' && v.limitPrice !== undefined) ctx.addIssue({ code: 'custom', path: ['limitPrice'], message: 'A market order has no limit price' });
  });
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

/**
 * Editing a DRAFT order. Every field is optional and has no default (Zod 4 trap, see `ticketFields`). Portfolio, security
 * and side may change while the order is still a draft; the API re-validates them exactly as on create.
 */
export const updateOrderSchema = z.object({
  portfolioId: orderFields.portfolioId.optional(),
  securityId: orderFields.securityId.optional(),
  side: z.enum(SIDES, { error: 'Select buy or sell' }).optional(),
  orderType: z.enum(ORDER_TYPES).optional(),
  quantity: orderFields.quantity.optional(),
  limitPrice: orderFields.limitPrice.nullable().optional(),
  tif: z.enum(ORDER_TIFS).optional(),
  note: orderFields.note,
  ...ticketFields,
});
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

/** Body of POST /orders/pre-trade: the ticket's live check. `price` defaults to the security's latest price. */
export const orderPreTradeSchema = z.object({
  portfolioId: z.string().min(1, 'Select a portfolio'),
  securityId: z.string().min(1, 'Select a security'),
  side: z.enum(SIDES, { error: 'Select buy or sell' }),
  quantity: z.number({ error: 'Enter a quantity' }).positive('Quantity must be greater than zero'),
  price: z.number().positive('Price must be greater than zero').optional(),
});
export type OrderPreTradeInput = z.infer<typeof orderPreTradeSchema>;

export const orderDecisionSchema = z.object({ note: z.string().trim().max(500).optional() });
export const rejectOrderSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(500) });
export const cancelOrderSchema = z.object({ reason: z.string().trim().max(500).optional() });

export const recordFillSchema = z.object({
  quantity: z.number({ error: 'Enter the filled quantity' }).positive('Quantity must be greater than zero'),
  price: z.number({ error: 'Enter the execution price' }).positive('Price must be greater than zero'),
  /** defaults to today */
  executedAt: isoDate.optional(),
  broker: z.string().trim().max(80).optional(),
  /** the broker's or exchange's own reference for this execution: mandatory, unique per portfolio (it also stops a fill being booked twice) */
  tradeReference: z.string({ error: 'Enter the broker or exchange execution reference' }).trim().min(2, 'Enter the broker or exchange execution reference').max(80),
});
export type RecordFillInput = z.infer<typeof recordFillSchema>;

// ── order ticket: market context ────────────────────────────────────────────
export const TICKET_RANGES = ['1D', '1M', '3M', '1Y'] as const;
export type TicketRange = (typeof TICKET_RANGES)[number];

export interface TicketPoint {
  /** ISO date of the daily bar */
  t: string;
  /** closing price */
  c: number;
}

/** A statistic that is shown only when the data exists: `value` is null and `reason` says why otherwise. */
export interface TicketStat<T = number> {
  value: T | null;
  /** where the number comes from, or why it is not available */
  note: string;
}

/** GET /orders/market/:securityId: everything the order ticket's left column draws, all from stored data (no sample numbers). */
export interface OrderMarketContext {
  security: {
    id: string;
    ticker: string;
    name: string;
    isin: string | null;
    assetClass: string;
    currency: string;
    exchange: string | null;
    exchangeName: string | null;
    sector: string | null;
    lastPrice: string;
    priceDate: string;
    priceSource: string;
    /** no logo is stored today; the ticket shows an initials tile when this is null */
    logoUrl: string | null;
  };
  quote: { last: string; changePct: number | null; change: number | null; previousClose: string | null; asOf: string; caption: string };
  history: { bars: number; from: string | null; to: string | null; source: string | null };
  series: Record<TicketRange, TicketPoint[]>;
  stats: {
    marketCap: TicketStat<string>;
    pe: TicketStat;
    pb: TicketStat;
    dividendYield: TicketStat;
    range52w: TicketStat<{ low: number; high: number }>;
    avgVolume: TicketStat;
    lastVolume: TicketStat;
  };
}

// ── market data ─────────────────────────────────────────────────────────────
/** CSV columns: ticker,date,open,high,low,close,volume (header row required; volume optional). */
export const PRICE_CSV_COLUMNS = ['ticker', 'date', 'open', 'high', 'low', 'close', 'volume'] as const;

export const priceImportSchema = z.object({
  csv: z.string().min(10, 'Paste or upload a CSV').max(2_000_000, 'File is too large (2 MB max)'),
  /** validate and report without writing anything */
  dryRun: z.boolean().default(false),
  /** label stored on each row, e.g. "ZSE close file" */
  source: z.string().trim().min(2).max(60).default('CSV import'),
});
export type PriceImportInput = z.infer<typeof priceImportSchema>;

export interface PriceImportResult {
  dryRun: boolean;
  rowsRead: number;
  accepted: number;
  inserted: number;
  updated: number;
  rejected: Array<{ line: number; reason: string; raw: string }>;
  securities: number;
  from: string | null;
  to: string | null;
  /** price alerts that fired because of this import */
  alertsFired: number;
}

export const revalueSchema = z.object({
  /** value as of the latest close on or before this date (default: latest available) */
  asOf: isoDate.optional(),
  portfolioId: z.string().optional(),
  dryRun: z.boolean().default(false),
});
export type RevalueInput = z.infer<typeof revalueSchema>;

// ── stress ──────────────────────────────────────────────────────────────────
/** Signed shocks: negative equity / FX = loss. Names match the Scenario Lab inputs. */
export const stressParamsSchema = z.object({
  equityShockPct: z.number().min(-90).max(50),
  zwgShockPct: z.number().min(-90).max(90),
  ratesBps: z.number().min(-500).max(1000),
  redemptionPct: z.number().min(0).max(100),
});
export type StressParams = z.infer<typeof stressParamsSchema>;

export const saveStressScenarioSchema = z.object({
  name: z.string().trim().min(2, 'Name is required').max(80),
  description: z.string().trim().max(300).optional(),
  params: stressParamsSchema,
});
export type SaveStressScenarioInput = z.infer<typeof saveStressScenarioSchema>;

export const runStressSchema = z.object({
  scenarioId: z.string().optional(),
  /** omit for the whole book */
  portfolioId: z.string().optional(),
  label: z.string().trim().max(80).optional(),
  params: stressParamsSchema,
});
export type RunStressInput = z.infer<typeof runStressSchema>;
