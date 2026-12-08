import { listQuerySchema } from '@nexus/shared';
import { z } from 'zod';

/* ── coverage / issuer workspace ──────────────────────────────────────────── */
export const coverageQuerySchema = z.object({
  exchange: z.enum(['ALL', 'ZSE', 'VFEX']).optional(),
  q: z.string().trim().optional(),
});
export type CoverageQuery = z.infer<typeof coverageQuerySchema>;

export const priceHistoryQuerySchema = z.object({
  days: z.coerce.number().int().min(5).max(365).optional(),
});
export type PriceHistoryQuery = z.infer<typeof priceHistoryQuerySchema>;

/* ── valuation model / investment case ────────────────────────────────────── */
export const RESEARCH_RECOMMENDATIONS = ['BUY', 'ACCUMULATE', 'HOLD', 'REDUCE', 'SELL', 'REVIEW'] as const;
export const CONVICTIONS = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C'] as const;

export const saveValuationModelSchema = z.object({
  revenueGrowthPct: z.coerce.number().min(-100).max(500),
  ebitdaMarginPct: z.coerce.number().min(-100).max(100),
  discountRatePct: z.coerce.number().min(0).max(100),
  targetPrice: z.coerce.number().positive(),
  recommendation: z.enum(RESEARCH_RECOMMENDATIONS),
  conviction: z.enum(CONVICTIONS),
  /** Investment Lab: EPS-based model inputs (optional) */
  baseEps: z.coerce.number().optional(),
  epsGrowthPct: z.coerce.number().min(-80).max(200).optional(),
  exitMultiple: z.coerce.number().min(1).max(100).optional(),
  projectionHorizonYears: z.coerce.number().int().min(1).max(20).optional(),
  investmentRating: z.string().trim().max(60).optional(),
});
export type SaveValuationModelInput = z.infer<typeof saveValuationModelSchema>;

export const saveInvestmentCaseSchema = z.object({
  thesis: z.string().trim().max(4000).optional(),
  internalTarget: z.coerce.number().positive().optional(),
  conviction: z.enum(CONVICTIONS).optional(),
  primaryCatalyst: z.string().trim().max(500).optional(),
  keyRisk: z.string().trim().max(500).optional(),
});
export type SaveInvestmentCaseInput = z.infer<typeof saveInvestmentCaseSchema>;

/* ── filings ───────────────────────────────────────────────────────────────── */
export const importFilingSchema = z.object({
  title: z.string().trim().min(2).max(300),
  source: z.string().trim().min(2).max(200),
  period: z.string().trim().max(60).optional(),
  filedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date')
    .optional(),
  facts: z.record(z.string(), z.string()).optional(),
  readThrough: z.array(z.string().trim().min(1)).max(10).optional(),
});
export type ImportFilingInput = z.infer<typeof importFilingSchema>;

/* ── analyst notes ─────────────────────────────────────────────────────────── */
export const RESEARCH_NOTE_KINDS = ['JOURNAL', 'CATALYST', 'RISK', 'READTHROUGH'] as const;
export const addNoteSchema = z.object({
  kind: z.enum(RESEARCH_NOTE_KINDS).default('JOURNAL'),
  body: z.string().trim().min(2).max(4000),
  filingId: z.string().trim().optional(),
});
export type AddNoteInput = z.infer<typeof addNoteSchema>;

/* ── IC packs ──────────────────────────────────────────────────────────────── */
export const icPackListQuerySchema = listQuerySchema.extend({
  status: z.string().trim().optional(),
});
export type IcPackListQuery = z.infer<typeof icPackListQuerySchema>;

export const ICPACK_CLASSIFICATIONS = ['INTERNAL', 'CLIENT_CONFIDENTIAL', 'BOARD_CONFIDENTIAL'] as const;

export const createIcPackSchema = z.object({
  reportingPeriod: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM'),
  currency: z.string().trim().length(3).optional(),
  classification: z.enum(ICPACK_CLASSIFICATIONS).optional(),
});
export type CreateIcPackInput = z.infer<typeof createIcPackSchema>;

export const updateIcPackSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  reportingPeriod: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM')
    .optional(),
  currency: z.string().trim().length(3).optional(),
  classification: z.enum(ICPACK_CLASSIFICATIONS).optional(),
  sections: z.record(z.string(), z.string()).optional(),
});
export type UpdateIcPackInput = z.infer<typeof updateIcPackSchema>;

export const decideIcPackSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});
export type DecideIcPackInput = z.infer<typeof decideIcPackSchema>;

export const DOCUMENT_OUTLINE = [
  { id: 'cover', label: 'Cover' },
  { id: 'executive-summary', label: 'Executive summary' },
  { id: 'portfolio-position', label: 'Portfolio position' },
  { id: 'performance', label: 'Performance' },
  { id: 'risk-compliance', label: 'Risk & compliance' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'disclosures', label: 'Disclosures' },
] as const;
