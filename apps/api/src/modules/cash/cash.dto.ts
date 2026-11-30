import { z } from 'zod';
import { CASH_ACCOUNT_STATUSES, JOURNAL_SOURCES, JOURNAL_STATUSES, RESERVATION_STATUSES, WITHDRAWAL_STATUSES, listQuerySchema } from '@nexus/shared';
import { csvEnum, isoDay } from './cash.util';

/** Query schemas of the /cash routes (the body schemas live in `@nexus/shared`, `schemas/cash.ts`). Query schemas: Zod 4, no defaults beyond the shared list defaults. */
export const cashAccountListSchema = listQuerySchema.extend({
  investorId: z.string().optional(),
  portfolioId: z.string().optional(),
  status: z.enum(CASH_ACCOUNT_STATUSES).optional(),
});
export type CashAccountListQuery = z.infer<typeof cashAccountListSchema>;

export const positionQuerySchema = z.object({ asOf: z.string().trim().optional() });
export type PositionQuery = z.infer<typeof positionQuerySchema>;

export const ledgerQuerySchema = listQuerySchema.extend({
  from: isoDay.optional(),
  to: isoDay.optional(),
  status: csvEnum(JOURNAL_STATUSES),
  source: csvEnum(JOURNAL_SOURCES),
});
export type LedgerQuery = z.infer<typeof ledgerQuerySchema>;

export const reservationListSchema = listQuerySchema.extend({ status: z.enum(RESERVATION_STATUSES).optional() });
export type ReservationListQuery = z.infer<typeof reservationListSchema>;

export const holdListSchema = listQuerySchema.extend({ status: z.enum(['ACTIVE', 'RELEASED']).optional() });
export type HoldListQuery = z.infer<typeof holdListSchema>;

export const withdrawalListSchema = listQuerySchema.extend({
  status: csvEnum(WITHDRAWAL_STATUSES),
  cashAccountId: z.string().optional(),
});
export type WithdrawalListQuery = z.infer<typeof withdrawalListSchema>;

export const statementListSchema = listQuerySchema;
export type StatementListQuery = z.infer<typeof statementListSchema>;
