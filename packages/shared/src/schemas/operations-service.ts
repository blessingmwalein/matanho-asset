import { z } from 'zod';
import {
  CASE_SEVERITIES,
  CASE_STATUSES,
  CASE_TYPES,
  CORPORATE_ACTION_TYPES,
  CURRENCIES,
  OPS_CATEGORIES,
  OPS_PRIORITIES,
  OPS_TASK_STATUSES,
  SCHEDULE_FREQUENCIES,
  SERVICE_REQUEST_CATEGORIES,
  SERVICE_REQUEST_STATUSES,
} from '../enums';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

// ── operations tasks ────────────────────────────────────────────────────────
/** Fields WITHOUT defaults: `.partial()` on a schema that carries defaults re-applies them to absent keys in zod 4 and would reset stored values on a partial update. */
const taskBase = z.object({
  title: z.string().trim().min(3, 'Title is required').max(140),
  description: z.string().trim().max(1000).optional(),
  category: z.enum(OPS_CATEGORIES),
  priority: z.enum(OPS_PRIORITIES),
  dueAt: isoDate.optional(),
  ownerId: z.string().optional(),
  dependsOnId: z.string().optional(),
});
export const createTaskSchema = taskBase.extend({
  category: z.enum(OPS_CATEGORIES).default('OTHER'),
  priority: z.enum(OPS_PRIORITIES).default('NORMAL'),
});
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export const updateTaskSchema = taskBase
  .partial()
  .extend({ ownerId: z.string().nullable().optional(), dueAt: isoDate.nullable().optional(), dependsOnId: z.string().nullable().optional(), status: z.enum(OPS_TASK_STATUSES).optional() });
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

// ── settlements ─────────────────────────────────────────────────────────────
export const instructSettlementSchema = z.object({ counterparty: z.string().trim().max(120).optional() });
export const failSettlementSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(300) });

// ── corporate actions ───────────────────────────────────────────────────────
export const corporateActionSchema = z
  .object({
    securityId: z.string().min(1, 'Select a security'),
    type: z.enum(CORPORATE_ACTION_TYPES).default('DIVIDEND'),
    exDate: isoDate.optional(),
    recordDate: isoDate.optional(),
    payDate: isoDate.optional(),
    ratePerShare: z.number().positive('Rate must be greater than zero').optional(),
    currency: z.enum(CURRENCIES).default('USD'),
    description: z.string().trim().max(300).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.type === 'DIVIDEND') {
      if (v.ratePerShare === undefined) ctx.addIssue({ code: 'custom', path: ['ratePerShare'], message: 'Enter the dividend per share' });
      if (!v.recordDate) ctx.addIssue({ code: 'custom', path: ['recordDate'], message: 'Enter the record date' });
      if (!v.payDate) ctx.addIssue({ code: 'custom', path: ['payDate'], message: 'Enter the payment date' });
    }
  });
export type CorporateActionInput = z.infer<typeof corporateActionSchema>;

// ── compliance cases ────────────────────────────────────────────────────────
export const createCaseSchema = z.object({
  type: z.enum(CASE_TYPES).default('OTHER'),
  severity: z.enum(CASE_SEVERITIES).default('MEDIUM'),
  subject: z.string().trim().min(3, 'Subject is required').max(160),
  detail: z.string().trim().max(2000).optional(),
  ownerId: z.string().optional(),
  dueAt: isoDate.optional(),
});
export type CreateCaseInput = z.infer<typeof createCaseSchema>;
export const updateCaseSchema = z.object({
  status: z.enum(CASE_STATUSES.filter((s) => s !== 'CLOSED') as ['OPEN', 'IN_REVIEW', 'ESCALATED']).optional(),
  severity: z.enum(CASE_SEVERITIES).optional(),
  ownerId: z.string().nullable().optional(),
  dueAt: isoDate.nullable().optional(),
  note: z.string().trim().max(1000).optional(),
});
export type UpdateCaseInput = z.infer<typeof updateCaseSchema>;
export const closeCaseSchema = z.object({ resolution: z.string().trim().min(3, 'A resolution is required').max(1000) });

// ── service desk ────────────────────────────────────────────────────────────
/** Investor portal: open a request with its first message. */
export const createServiceRequestSchema = z.object({
  subject: z.string().trim().min(3, 'Subject is required').max(140),
  category: z.enum(SERVICE_REQUEST_CATEGORIES).default('General'),
  message: z.string().trim().min(3, 'Write your message').max(4000),
});
export type CreateServiceRequestInput = z.infer<typeof createServiceRequestSchema>;
export const replySchema = z.object({
  body: z.string().trim().min(1, 'Write a reply').max(4000),
  /** staff only: an internal note, never shown to the investor */
  internal: z.boolean().default(false),
});
export type ReplyInput = z.infer<typeof replySchema>;
export const updateServiceRequestSchema = z.object({
  status: z.enum(SERVICE_REQUEST_STATUSES).optional(),
  priority: z.enum(OPS_PRIORITIES).optional(),
  ownerId: z.string().nullable().optional(),
});
export type UpdateServiceRequestInput = z.infer<typeof updateServiceRequestSchema>;

// ── signatures (typed-name acknowledgement) ─────────────────────────────────
export const createSignatureRequestSchema = z.object({
  investorId: z.string().min(1, 'Select an investor'),
  title: z.string().trim().min(3, 'Title is required').max(140),
  instructions: z.string().trim().max(1000).optional(),
  documentId: z.string().optional(),
  dueAt: isoDate.optional(),
});
export type CreateSignatureRequestInput = z.infer<typeof createSignatureRequestSchema>;
export const signSchema = z.object({
  typedName: z.string().trim().min(2, 'Type your full name'),
  confirm: z.literal(true, { error: 'Confirm that you agree' }),
});
export const declineSignatureSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(300) });

// ── report schedules ────────────────────────────────────────────────────────
const scheduleBase = z.object({
  name: z.string().trim().min(3, 'Name is required').max(100),
  kind: z.string().trim().min(2, 'Select a report'),
  frequency: z.enum(SCHEDULE_FREQUENCIES),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  dayOfMonth: z.number().int().min(1).max(28).optional(),
  portfolioId: z.string().optional(),
  investorId: z.string().optional(),
  isActive: z.boolean(),
});
export const reportScheduleSchema = scheduleBase
  .extend({ frequency: z.enum(SCHEDULE_FREQUENCIES).default('MONTHLY'), isActive: z.boolean().default(true) })
  .superRefine((v, ctx) => {
    if (v.frequency === 'WEEKLY' && v.dayOfWeek === undefined) ctx.addIssue({ code: 'custom', path: ['dayOfWeek'], message: 'Select the day of the week' });
    if (v.frequency !== 'WEEKLY' && v.dayOfMonth === undefined) ctx.addIssue({ code: 'custom', path: ['dayOfMonth'], message: 'Select the day of the month (1-28)' });
  });
export type ReportScheduleInput = z.infer<typeof reportScheduleSchema>;
/** Partial update: no defaults, so absent keys stay as stored. The service re-checks the weekly/monthly day rule against the merged result. */
export const updateReportScheduleSchema = scheduleBase.partial().extend({ portfolioId: z.string().nullable().optional(), investorId: z.string().nullable().optional() });
export type UpdateReportScheduleInput = z.infer<typeof updateReportScheduleSchema>;
