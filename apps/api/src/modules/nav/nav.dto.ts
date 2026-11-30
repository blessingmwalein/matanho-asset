import { NAV_FEE_POLICY_STATUSES, NAV_OVERRIDE_STATUSES, NAV_RUN_MODES, NAV_RUN_STATUSES, NAV_UNIT_EVENT_STATUSES, listQuerySchema } from '@nexus/shared';
import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

export const navRunListQuerySchema = listQuerySchema.extend({
  portfolioId: z.string().trim().optional(),
  mode: z.enum(NAV_RUN_MODES).optional(),
  status: z.string().trim().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export type NavRunListQuery = z.infer<typeof navRunListQuerySchema>;

export const navWorkbenchQuerySchema = z.object({
  portfolioId: z.string().trim().min(1, 'Select a portfolio'),
  valuationDate: isoDate.optional(),
});

export type NavWorkbenchQuery = z.infer<typeof navWorkbenchQuerySchema>;

export const navOverrideListQuerySchema = listQuerySchema.extend({
  portfolioId: z.string().trim().optional(),
  runId: z.string().trim().optional(),
  status: z.string().trim().optional(),
});

export type NavOverrideListQuery = z.infer<typeof navOverrideListQuerySchema>;

export const navFeePolicyListQuerySchema = listQuerySchema.extend({
  portfolioId: z.string().trim().optional(),
  status: z.string().trim().optional(),
});

export type NavFeePolicyListQuery = z.infer<typeof navFeePolicyListQuerySchema>;

export const navRestatementListQuerySchema = listQuerySchema.extend({
  portfolioId: z.string().trim().optional(),
});

export type NavRestatementListQuery = z.infer<typeof navRestatementListQuerySchema>;

export const navUnitEventsQuerySchema = listQuerySchema.extend({
  portfolioId: z.string().trim().min(1, 'Select a portfolio'),
  runId: z.string().trim().optional(),
  status: z.string().trim().optional(),
});

export type NavUnitEventsQuery = z.infer<typeof navUnitEventsQuerySchema>;

export const navRunStatuses = new Set(NAV_RUN_STATUSES);
export const navOverrideStatuses = new Set(NAV_OVERRIDE_STATUSES);
export const navFeePolicyStatuses = new Set(NAV_FEE_POLICY_STATUSES);
export const navUnitEventStatuses = new Set(NAV_UNIT_EVENT_STATUSES);
