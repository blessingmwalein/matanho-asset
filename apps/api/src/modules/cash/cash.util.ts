import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { D } from '../../common/decimal';

/** Prisma client or an interactive-transaction client: every cash helper runs on either. */
export type Db = PrismaClient | Prisma.TransactionClient;

/** 422 with an optional field-error map (`{ message, errors }`, the shape the web's ApiError understands). */
export const cashFail = (message: string, errors?: Record<string, string>) => new UnprocessableEntityException({ message, ...(errors ? { errors } : {}) });

/** 409 for a request the current state does not allow. */
export const cashConflict = (message: string) => new ConflictException(message);

/** Interactive transactions run several sequential statements against a remote database: give them room (the Prisma default is 5s). */
export const CASH_TX = { maxWait: 10_000, timeout: 30_000 } as const;

/** Cash dates follow Africa/Harare (UTC+2, no daylight saving): "today" and the journal reference date are CAT days. */
const CAT_OFFSET_MS = 2 * 3600 * 1000;

/** The CAT calendar day of an instant, as UTC midnight (matches @db.Date columns). */
export const catDay = (d: Date = new Date()): Date => {
  const x = new Date(d.getTime() + CAT_OFFSET_MS);
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()));
};

/** yymmdd of the CAT day (journal references: JRN-260826-031). */
export const yymmdd = (d: Date = new Date()): string => {
  const c = catDay(d);
  const yy = String(c.getUTCFullYear()).slice(-2);
  return `${yy}${String(c.getUTCMonth() + 1).padStart(2, '0')}${String(c.getUTCDate()).padStart(2, '0')}`;
};

/** `asOf` query value: a date (YYYY-MM-DD, taken as that CAT day, end of day) or an ISO date-time. */
export function parseAsOf(raw: string | undefined): { instant: Date; day: Date } {
  if (!raw) {
    const now = new Date();
    return { instant: now, day: catDay(now) };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const day = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== raw) throw cashFail('Use a valid as-of date', { asOf: 'Use a valid date' });
    return { instant: new Date(day.getTime() + 24 * 3600 * 1000 - CAT_OFFSET_MS - 1), day };
  }
  const instant = new Date(raw);
  if (Number.isNaN(instant.getTime())) throw cashFail('Use a valid as-of date and time', { asOf: 'Use a valid date or date-time' });
  return { instant, day: catDay(instant) };
}

/** `a,b` or `a` as a list of enum values (the same convention as the orders register). */
export const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .optional()
    .transform((s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(values)).optional());

export const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

/** Last four digits of an account number (or its last four alphanumerics), never more. */
export const last4 = (account: string) => {
  const digits = account.match(/(\d{1,4})$/);
  return digits ? digits[1]! : account.replace(/[^A-Za-z0-9]/g, '').slice(-4);
};

export const dec2 = (v: Prisma.Decimal.Value | null | undefined) => D(v).toFixed(2);

export const labelOf = (s: string) => s.toLowerCase().replace(/_/g, ' ');

/** Names of users by id (one query). */
export async function userNames(db: Db, ids: Array<string | null | undefined>): Promise<Map<string, string | null>> {
  const unique = Array.from(new Set(ids.filter((x): x is string => !!x)));
  if (!unique.length) return new Map();
  const rows = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(rows.map((u) => [u.id, u.name]));
}

export const person = (names: Map<string, string | null>, id: string) => ({ id, name: names.get(id) ?? null });
