import { z } from 'zod';
import { CURRENCIES, SIDES } from '../enums';

/** True only for a real calendar day: 2026-02-30 is rejected (JavaScript's Date silently rolls it over to 2 March). */
export function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}
/** Same check for the date part of an ISO date-time (the time part is validated by the API when it parses the instant). */
export function isCalendarDateTime(s: string): boolean {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[zZ]|[+-]\d{2}:?\d{2})?)?$/.exec(s.trim());
  return !!m && isCalendarDate(m[1]!);
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date (YYYY-MM-DD)')
  .refine(isCalendarDate, 'This date does not exist in the calendar');
const isoDateTime = z
  .string()
  .min(10, 'Enter the execution date and time')
  .refine(isCalendarDateTime, 'Enter a valid execution date and time');

/** Execution submission (JSON body). Mirrors the "Trade execution" tab of custodian-portal.html. */
const executionBase = z.object({
  tradeReference: z.string().trim().min(3, 'Trade reference is required'),
  executedAt: isoDateTime,
  custodianAccountId: z.string().min(1, 'Select the account / portfolio'),
  ticker: z.string().trim().min(1, 'Security / ticker is required').transform((s) => s.toUpperCase()),
  side: z.enum(SIDES),
  quantity: z.number({ error: 'Quantity is required' }).positive('Quantity must be greater than zero'),
  price: z.number({ error: 'Execution price is required' }).positive('Price must be greater than zero'),
  /** Required: a missing currency is never assumed to be USD. */
  currency: z.enum(CURRENCIES, { error: 'Select the currency' }),
  settlementDate: isoDate,
  broker: z.string().trim().min(2, 'Executing broker is required'),
  note: z.string().trim().optional(),
});

/** Settlement cannot be dated before the trade (execution) date. */
const settlementNotBeforeTrade = (v: { executedAt: string; settlementDate: string }, ctx: z.RefinementCtx) => {
  const trade = v.executedAt.trim().slice(0, 10);
  if (isCalendarDate(trade) && isCalendarDate(v.settlementDate) && v.settlementDate < trade) {
    ctx.addIssue({ code: 'custom', path: ['settlementDate'], message: 'Settlement date cannot be before the trade date' });
  }
};

export const executionSchema = executionBase.superRefine(settlementNotBeforeTrade);
export type ExecutionInput = z.infer<typeof executionSchema>;

/** A correction supersedes a prior execution (new version; the original is kept). */
export const executionCorrectionSchema = executionBase
  .extend({
    correctionReason: z.string().trim().min(5, 'Explain the correction'),
  })
  .superRefine(settlementNotBeforeTrade);
export type ExecutionCorrectionInput = z.infer<typeof executionCorrectionSchema>;

/**
 * Day-end submission. Sent as multipart/form-data (fields as strings + the file), so the
 * API validates these with coercion; the web form uses `dayEndFormSchema` (numbers).
 */
export const dayEndFormSchema = z.object({
  statementDate: isoDate,
  custodianAccountId: z.string().min(1, 'Select the custodian account'),
  closingCash: z.number({ error: 'Closing cash is required' }),
  currency: z.enum(CURRENCIES, { error: 'Select the currency' }),
  holdingsMarketValue: z.number({ error: 'Holdings market value is required' }).min(0),
  tradeCount: z.number({ error: 'Trade count is required' }).int().min(0),
  controlNote: z.string().trim().optional(),
});
export type DayEndFormInput = z.infer<typeof dayEndFormSchema>;

export const dayEndApiSchema = z.object({
  statementDate: isoDate,
  custodianAccountId: z.string().min(1),
  closingCash: z.coerce.number(),
  currency: z.enum(CURRENCIES, { error: 'Select the currency' }),
  holdingsMarketValue: z.coerce.number().min(0),
  tradeCount: z.coerce.number().int().min(0),
  controlNote: z.string().trim().optional(),
});
