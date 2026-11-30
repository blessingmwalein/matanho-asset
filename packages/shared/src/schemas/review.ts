import { z } from 'zod';
import { RISK_RATINGS } from '../enums';

// ── onboarding review (staff) ───────────────────────────────────────────────
export const addNoteSchema = z.object({ body: z.string().trim().min(2, 'Write a note') });
export const requestInfoSchema = z.object({
  message: z.string().trim().min(5, 'Describe the information required'),
  step: z.number().int().min(0).max(5).optional(),
});
export const approveApplicationSchema = z.object({
  note: z.string().trim().optional(),
  riskRating: z.enum(RISK_RATINGS).default('MEDIUM'),
  relationshipManagerId: z.string().optional(),
  /**
   * The approver confirms they have reviewed every flag derived from the applicant's declarations (PEP, sanctions, adverse media,
   * high-risk jurisdiction, FATCA, classification). Required (true) whenever the application carries at least one flag.
   */
  acknowledgeFlags: z.boolean().default(false),
});

// ── KYC re-verification (the only way, besides application approval, to move an investor to VERIFIED) ──────
export const requestKycReverificationSchema = z.object({
  reason: z.string().trim().min(10, 'Explain why KYC needs to be re-verified (at least 10 characters)'),
});
export const approveKycReverificationSchema = z.object({
  reason: z.string().trim().min(10, 'Record the evidence reviewed and the basis for re-verification (at least 10 characters)'),
  riskRating: z.enum(RISK_RATINGS).optional(),
});
export const rejectApplicationSchema = z.object({ reason: z.string().trim().min(5, 'A reason is required') });
export const reopenApplicationSchema = z.object({ reason: z.string().trim().min(5, 'A reason is required') });
export const applicantResponseSchema = z.object({ message: z.string().trim().optional() });

// ── reconciliation ──────────────────────────────────────────────────────────
export const runReconciliationSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export const resolveExceptionSchema = z.object({
  note: z.string().trim().min(10, 'Add a resolution note (at least 10 characters)'),
});

/** How a reconciliation break was dealt with. Cash and holdings breaks are closed only through propose (maker) then confirm (independent checker). */
export const RECON_RESOLUTION_CODES = ['INTERNAL_ADJUSTMENT_BOOKED', 'CUSTODIAN_CORRECTED', 'TIMING_DIFFERENCE', 'DUPLICATE_OR_SUPERSEDED', 'OTHER'] as const;
export type ReconResolutionCode = (typeof RECON_RESOLUTION_CODES)[number];
export const RECON_RESOLUTION_LABELS: Record<ReconResolutionCode, string> = {
  INTERNAL_ADJUSTMENT_BOOKED: 'Internal record adjusted (posting booked)',
  CUSTODIAN_CORRECTED: 'Custodian corrected its record',
  TIMING_DIFFERENCE: 'Timing difference (settles later)',
  DUPLICATE_OR_SUPERSEDED: 'Duplicate or superseded record',
  OTHER: 'Other (explain in the note)',
};
/** Exception types that are closed by maker then checker (a free-text note alone never closes them). */
export const RECON_CHECKER_EXCEPTION_TYPES = ['CASH_DIFFERENCE', 'HOLDINGS_VALUE_DIFFERENCE'] as const;
export const proposeResolutionSchema = z
  .object({
    code: z.enum(RECON_RESOLUTION_CODES),
    note: z.string().trim().min(10, 'Add a resolution note (at least 10 characters)'),
    /** Reference of the posted evidence (transaction, journal or custodian record) when one exists. */
    evidenceRef: z.string().trim().max(120).optional(),
  })
  .refine((v) => v.code !== 'INTERNAL_ADJUSTMENT_BOOKED' || !!v.evidenceRef, { path: ['evidenceRef'], message: 'Reference the posting that corrected the internal record' });
export const confirmResolutionSchema = z.object({ note: z.string().trim().optional() });
export const rejectResolutionSchema = z.object({ reason: z.string().trim().min(5, 'A reason is required') });
export const addItemNoteSchema = z.object({ note: z.string().trim().min(3) });

// ── company reporting review ────────────────────────────────────────────────
export const raiseQuestionSchema = z.object({
  question: z.string().trim().min(5, 'Write the question'),
  requirementKey: z.string().optional(),
});
export const answerQuestionSchema = z.object({ answer: z.string().trim().min(2, 'Write an answer') });
export const requestCorrectionsSchema = z.object({ message: z.string().trim().min(5, 'Describe the corrections required') });
export const acceptSubmissionSchema = z.object({ note: z.string().trim().optional() });

// ── reports / documents ─────────────────────────────────────────────────────
export const generateStatementSchema = z.object({
  portfolioId: z.string().min(1, 'Select a portfolio'),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export const approveDocumentSchema = z.object({ note: z.string().trim().optional() });

// ── capital ─────────────────────────────────────────────────────────────────
export const acknowledgeCapitalCallSchema = z.object({ note: z.string().trim().optional() });
export const serviceRequestSchema = z.object({
  subject: z.string().trim().min(3, 'Add a subject'),
  message: z.string().trim().min(5, 'Write your message'),
});

// ── auth & admin ────────────────────────────────────────────────────────────
export const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** `roleKey` is any role key in the database: system keys and custom (administrator-created) keys alike. */
export const createUserSchema = z.object({
  email: z.email(),
  name: z.string().trim().min(2),
  organisationId: z.string().min(1),
  roleKey: z.string().trim().min(1, 'Select a role'),
  password: z.string().min(10, 'Use at least 10 characters'),
});
export const updateUserSchema = z.object({
  name: z.string().trim().min(2).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  roleKey: z.string().trim().min(1).optional(),
  password: z.string().min(10).optional(),
});

// ── roles ───────────────────────────────────────────────────────────────────
const roleNameSchema = z.string().trim().min(3, 'Name the role (at least 3 characters)').max(60, 'Use at most 60 characters');
const roleDescriptionSchema = z.string().trim().max(300, 'Use at most 300 characters');

/** Role key for a custom role: upper-case words joined by underscores ("Head of Risk" becomes HEAD_OF_RISK). */
export function roleKeyFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
    .replace(/_+$/g, '');
}

/** POST /admin/roles. Staff roles only. Start blank, from explicit `permissions`, or by cloning `cloneFromId`. */
export const createRoleSchema = z.object({
  name: roleNameSchema,
  description: roleDescriptionSchema.optional(),
  permissions: z.array(z.string()).optional(),
  cloneFromId: z.string().min(1).optional(),
});
/** PATCH /admin/roles/:id. Send only what changes; the key never changes. */
export const updateRoleSchema = z
  .object({
    name: roleNameSchema.optional(),
    description: roleDescriptionSchema.optional(),
    permissions: z.array(z.string()).optional(),
  })
  .refine((v) => v.name !== undefined || v.description !== undefined || v.permissions !== undefined, { message: 'Nothing to update' });
