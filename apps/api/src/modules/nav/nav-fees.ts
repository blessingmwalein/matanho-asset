import { NAV_DAY_COUNT_DAYS } from '@nexus/shared';
import { Prisma } from '@prisma/client';

/**
 * Management fee accrual of a NAV run: the rules of `NavAccrualView` in packages/shared/src/schemas/nav.ts, pure (no database, no clock) and
 * in `Prisma.Decimal` only. Every function here is the single source of the figure it returns; the statement code (reports/statement-fees.ts)
 * re-derives `periodAccrual` with the same expression order and flags any run that disagrees.
 *
 *   days            valuationDate - previousNavDate, calendar days; 0 when there is no previous OFFICIAL NAV (fees accrue from the day after it)
 *   periodAccrual   round2(previousNav x managementFeePct / 100 x days / 365)
 *   daily rows      i = 1..days: round2(periodAccrual x i / days) - round2(periodAccrual x (i - 1) / days); they telescope to periodAccrual exactly
 *   feesPaid        COMPLETED FEE transactions of the period (already out of cash)
 *   feesSettled     min(those whose notes contain "management fee", openingAccruedFees + periodAccrual)
 *   accruedFees     openingAccruedFees + periodAccrual - feesSettled (the liability deducted from gross assets)
 *   feesAndAccruals -(periodAccrual + feesPaid - feesSettled) (the fee line of the NAV bridge)
 * The performance fee is recorded on the policy but never accrued.
 */

type Dec = Prisma.Decimal;
const D = (v: Prisma.Decimal.Value | null | undefined): Dec => new Prisma.Decimal(v === null || v === undefined ? 0 : v);
const round2 = (v: Dec): Dec => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

const DAY_MS = 86_400_000;
/** A fee transaction settles the management fee accrual when its notes say so (case-insensitive). */
export const MANAGEMENT_FEE_NOTE = /management fee/i;

export interface FeeAccrualInput {
  /** NAV of the latest RELEASED run before the valuation date; null on the first official NAV. */
  previousNav: Dec | null;
  previousNavDate: Date | null;
  valuationDate: Date;
  /** Percent per annum of the policy in force; null when no approved policy applies (nothing accrues). */
  managementFeePct: Dec | null;
  /** `accruedFees` of the previous released run (0 on the first official NAV). */
  openingAccruedFees: Dec;
  /** COMPLETED FEE transactions with trade date in (previousNavDate, valuationDate]. */
  feeTransactions: Array<{ amount: Prisma.Decimal.Value; notes: string | null }>;
}

export interface FeeAccrualResult {
  days: number;
  /** The prior official NAV the fee accrues on (null on the first official NAV). */
  basisNav: Dec | null;
  ratePct: Dec | null;
  periodAccrual: Dec;
  /** One row per calendar day of (previousNavDate, valuationDate]; empty when nothing accrues (no policy, no previous NAV). */
  daily: Array<{ date: Date; amount: Dec }>;
  feesPaid: Dec;
  /** The part of feesPaid whose notes say "management fee", before the cap. */
  managementFeesPaid: Dec;
  feesSettled: Dec;
  openingAccruedFees: Dec;
  accruedFees: Dec;
  feesAndAccruals: Dec;
}

/** Whole calendar days between two date-only values (UTC midnight). */
export function calendarDays(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / DAY_MS);
}

/**
 * The daily accrual rows of a period: round2(P x i / days) - round2(P x (i - 1) / days) for i = 1..days. Because P has two decimals the
 * last cumulative term is exactly P, so the rows sum to P to the cent whatever the number of days.
 */
export function dailyAccrual(periodAccrual: Dec, previousNavDate: Date, days: number): Array<{ date: Date; amount: Dec }> {
  const total = round2(periodAccrual);
  const rows: Array<{ date: Date; amount: Dec }> = [];
  let cumulativePrev = D(0);
  for (let i = 1; i <= days; i++) {
    const cumulative = round2(total.mul(i).div(days));
    rows.push({ date: new Date(previousNavDate.getTime() + i * DAY_MS), amount: cumulative.sub(cumulativePrev) });
    cumulativePrev = cumulative;
  }
  return rows;
}

export function computeFeeAccrual(input: FeeAccrualInput): FeeAccrualResult {
  const days = input.previousNavDate ? Math.max(0, calendarDays(input.previousNavDate, input.valuationDate)) : 0;
  const accrues = !!input.previousNav && !!input.previousNavDate && !!input.managementFeePct && days > 0;
  const periodAccrual = accrues ? round2(input.previousNav!.mul(input.managementFeePct!).div(100).mul(days).div(NAV_DAY_COUNT_DAYS)) : D(0);
  const daily = accrues ? dailyAccrual(periodAccrual, input.previousNavDate!, days) : [];

  let feesPaid = D(0);
  let managementFeesPaid = D(0);
  for (const tx of input.feeTransactions) {
    feesPaid = feesPaid.add(tx.amount);
    if (MANAGEMENT_FEE_NOTE.test(tx.notes ?? '')) managementFeesPaid = managementFeesPaid.add(tx.amount);
  }
  feesPaid = round2(feesPaid);
  managementFeesPaid = round2(managementFeesPaid);

  const openingAccruedFees = round2(input.openingAccruedFees);
  const available = openingAccruedFees.add(periodAccrual);
  const feesSettled = managementFeesPaid.lt(available) ? managementFeesPaid : available;
  const accruedFees = available.sub(feesSettled);
  const feesAndAccruals = D(0).sub(periodAccrual.add(feesPaid).sub(feesSettled));

  return {
    days,
    basisNav: input.previousNav,
    ratePct: input.managementFeePct,
    periodAccrual,
    daily,
    feesPaid,
    managementFeesPaid,
    feesSettled,
    openingAccruedFees,
    accruedFees,
    feesAndAccruals,
  };
}

/** `PortfolioSetup.operations.managementFeePct` as a 4 dp decimal, or null when the setup records none (or an invalid figure). */
export function setupManagementFeePct(operations: Prisma.JsonValue | undefined): Dec | null {
  if (!operations || typeof operations !== 'object' || Array.isArray(operations)) return null;
  const raw = (operations as Record<string, unknown>).managementFeePct;
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 10) return null;
  return D(raw).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}
