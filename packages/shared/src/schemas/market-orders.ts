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

export const createOrderSchema = z
  .object({ ...orderFields, /** create and submit for approval in one step */ submit: z.boolean().default(false) })
  .superRefine((v, ctx) => {
    if (v.orderType === 'LIMIT' && v.limitPrice === undefined) ctx.addIssue({ code: 'custom', path: ['limitPrice'], message: 'Enter the limit price' });
    if (v.orderType === 'MARKET' && v.limitPrice !== undefined) ctx.addIssue({ code: 'custom', path: ['limitPrice'], message: 'A market order has no limit price' });
  });
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

/** Editing a DRAFT order: portfolio, security and side are fixed once created. */
export const updateOrderSchema = z.object({
  orderType: z.enum(ORDER_TYPES).optional(),
  quantity: orderFields.quantity.optional(),
  limitPrice: orderFields.limitPrice.nullable().optional(),
  tif: z.enum(ORDER_TIFS).optional(),
  note: orderFields.note,
});
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

export const orderDecisionSchema = z.object({ note: z.string().trim().max(500).optional() });
export const rejectOrderSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(500) });
export const cancelOrderSchema = z.object({ reason: z.string().trim().max(500).optional() });

export const recordFillSchema = z.object({
  quantity: z.number({ error: 'Enter the filled quantity' }).positive('Quantity must be greater than zero'),
  price: z.number({ error: 'Enter the execution price' }).positive('Price must be greater than zero'),
  /** defaults to today */
  executedAt: isoDate.optional(),
  broker: z.string().trim().max(80).optional(),
  tradeReference: z.string().trim().max(80).optional(),
});
export type RecordFillInput = z.infer<typeof recordFillSchema>;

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
