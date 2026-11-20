import { z } from 'zod';
import { ASSET_CLASSES, CURRENCIES, FORECAST_KINDS, FORECAST_SCENARIOS, FORECAST_STATUSES, FUND_TYPES, LIQUIDITY_SOURCE_KINDS, PACING_PROFILES } from '../enums';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

// ── private-market investments (a fund + the house commitment + optional generated forecast) ──
export const createInvestmentSchema = z
  .object({
    name: z.string().trim().min(2, 'Name is required').max(100),
    type: z.enum(FUND_TYPES, { error: 'Select a type' }),
    currency: z.enum(CURRENCIES).default('USD'),
    vintage: z.number().int().min(1990).max(2100).optional(),
    description: z.string().trim().max(500).optional(),
    pacingProfile: z.enum(PACING_PROFILES).default('LINEAR'),
    commitmentAmount: z.number({ error: 'Enter the commitment' }).positive('Commitment must be greater than zero'),
    calledAmount: z.number().min(0).default(0),
    nav: z.number().min(0).default(0),
    asOf: isoDate,
    /** generate BASE-scenario call forecast items for the uncalled amount */
    generateForecast: z.boolean().default(true),
    /** months over which the uncalled amount is expected to be drawn */
    drawdownMonths: z.number().int().min(3).max(120).default(36),
  })
  .superRefine((v, ctx) => {
    if (v.calledAmount > v.commitmentAmount) ctx.addIssue({ code: 'custom', path: ['calledAmount'], message: 'Called amount cannot exceed the commitment' });
  });
export type CreateInvestmentInput = z.infer<typeof createInvestmentSchema>;

// ── forecast items ──
/** Fields WITHOUT defaults: `.partial()` on a schema that carries defaults re-applies them to absent keys in zod 4 and would reset stored values on a partial update. */
const forecastBase = z.object({
  fundId: z.string().optional(),
  portfolioId: z.string().optional(),
  kind: z.enum(FORECAST_KINDS, { error: 'Select a type' }),
  scenario: z.enum(FORECAST_SCENARIOS),
  expectedDate: isoDate,
  amount: z.number({ error: 'Enter an amount' }).positive('Amount must be greater than zero'),
  currency: z.enum(CURRENCIES),
  probability: z.number().min(0, 'Between 0 and 1').max(1, 'Between 0 and 1'),
  label: z.string().trim().max(120).optional(),
});
export const forecastItemSchema = forecastBase.extend({
  scenario: z.enum(FORECAST_SCENARIOS).default('BASE'),
  currency: z.enum(CURRENCIES).default('USD'),
  probability: z.number().min(0, 'Between 0 and 1').max(1, 'Between 0 and 1').default(1),
});
export type ForecastItemInput = z.infer<typeof forecastItemSchema>;
export const updateForecastItemSchema = forecastBase.partial().extend({ status: z.enum(FORECAST_STATUSES).optional() });
export type UpdateForecastItemInput = z.infer<typeof updateForecastItemSchema>;

// ── liquidity sources (funding plan) ──
export const liquiditySourceSchema = z.object({
  kind: z.enum(LIQUIDITY_SOURCE_KINDS, { error: 'Select a source type' }),
  name: z.string().trim().min(2, 'Name is required').max(100),
  amount: z.number({ error: 'Enter an amount' }).min(0, 'Amount cannot be negative'),
  currency: z.enum(CURRENCIES).default('USD'),
  asOf: isoDate,
  note: z.string().trim().max(300).optional(),
  isActive: z.boolean().default(true),
});
export type LiquiditySourceInput = z.infer<typeof liquiditySourceSchema>;

// ── benchmarks ──
export const benchmarkSchema = z
  .object({
    key: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_-]+$/, 'Use capitals, digits, - or _'),
    name: z.string().trim().min(2, 'Name is required').max(100),
    description: z.string().trim().max(300).optional(),
    currency: z.enum(CURRENCIES).default('USD'),
    effectiveFrom: isoDate,
    weights: z
      .array(z.object({ assetClass: z.enum(ASSET_CLASSES), weightPct: z.number().min(0).max(100) }))
      .min(1, 'Add at least one asset class'),
  })
  .superRefine((v, ctx) => {
    const sum = v.weights.reduce((a, w) => a + w.weightPct, 0);
    if (Math.abs(sum - 100) > 0.0001) ctx.addIssue({ code: 'custom', path: ['weights'], message: `Weights must add up to 100% (currently ${sum.toFixed(2)}%)` });
    const seen = new Set<string>();
    for (const w of v.weights) {
      if (seen.has(w.assetClass)) ctx.addIssue({ code: 'custom', path: ['weights'], message: `${w.assetClass} appears twice` });
      seen.add(w.assetClass);
    }
  });
export type BenchmarkInput = z.infer<typeof benchmarkSchema>;

/** CSV columns: benchmark,assetClass,date,level (header required; one row per month-end per asset class). */
export const BENCHMARK_INDEX_CSV_COLUMNS = ['benchmark', 'assetClass', 'date', 'level'] as const;
export const benchmarkIndexImportSchema = z.object({
  csv: z.string().min(10, 'Paste or upload a CSV').max(1_000_000, 'File is too large (1 MB max)'),
  dryRun: z.boolean().default(false),
});
export type BenchmarkIndexImportInput = z.infer<typeof benchmarkIndexImportSchema>;

export const assignBenchmarkSchema = z.object({ benchmarkId: z.string().nullable() });

// ── performance lock (official return) ──
export const prepareLockSchema = z
  .object({
    portfolioId: z.string().min(1, 'Select a portfolio'),
    periodStart: isoDate,
    periodEnd: isoDate,
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.periodEnd <= v.periodStart) ctx.addIssue({ code: 'custom', path: ['periodEnd'], message: 'The period must end after it starts' });
  });
export type PrepareLockInput = z.infer<typeof prepareLockSchema>;
export const lockDecisionSchema = z.object({ note: z.string().trim().max(500).optional() });
export const rejectLockSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(500) });

/** A governance check shown next to a lock candidate and stored with it. */
export interface PerformanceCheck {
  key: string;
  label: string;
  state: 'ok' | 'warn' | 'fail';
  detail: string;
}
