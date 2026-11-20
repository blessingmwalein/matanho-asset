import type { ScheduleFrequency } from '@nexus/shared';

/** Scheduled reports are produced at 06:00 UTC (08:00 in Harare) on the chosen day. */
export const RUN_HOUR_UTC = 6;
const DAY = 86_400_000;
const at = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d, RUN_HOUR_UTC, 0, 0, 0));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface CadenceInput {
  frequency: ScheduleFrequency | string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
}

/**
 * The next run time strictly after `after`.
 *  WEEKLY     the chosen weekday
 *  MONTHLY    the chosen day (1-28) of every month
 *  QUARTERLY  the chosen day (1-28) of the first month of each calendar quarter (Jan, Apr, Jul, Oct)
 */
export function computeNextRun(s: CadenceInput, after: Date): Date {
  if (s.frequency === 'WEEKLY') {
    const dow = s.dayOfWeek ?? 1;
    for (let i = 0; i <= 7; i++) {
      const c = at(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate() + i);
      if (c.getUTCDay() === dow && c.getTime() > after.getTime()) return c;
    }
  }
  const dom = Math.min(Math.max(s.dayOfMonth ?? 1, 1), 28);
  let y = after.getUTCFullYear();
  let m = after.getUTCMonth();
  for (let i = 0; i < 16; i++) {
    if (s.frequency !== 'QUARTERLY' || m % 3 === 0) {
      const c = at(y, m, dom);
      if (c.getTime() > after.getTime()) return c;
    }
    m++;
    if (m > 11) {
      m = 0;
      y++;
    }
  }
  return new Date(after.getTime() + DAY); // unreachable for valid input
}

/** The period a run covers: the period that ended before the run date (weekly: the 7 days to yesterday; monthly / quarterly: the previous calendar month / quarter). */
export function reportingPeriod(frequency: ScheduleFrequency | string, runDate: Date): { from: Date; to: Date } {
  const y = runDate.getUTCFullYear();
  const m = runDate.getUTCMonth();
  if (frequency === 'WEEKLY') {
    const to = new Date(Date.UTC(y, m, runDate.getUTCDate() - 1));
    return { from: new Date(to.getTime() - 6 * DAY), to };
  }
  if (frequency === 'QUARTERLY') {
    const qs = Math.floor(m / 3) * 3;
    return { from: new Date(Date.UTC(y, qs - 3, 1)), to: new Date(Date.UTC(y, qs, 0)) };
  }
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 0)) };
}

export function cadenceLabel(s: CadenceInput): string {
  const time = `${String(RUN_HOUR_UTC).padStart(2, '0')}:00 UTC`;
  if (s.frequency === 'WEEKLY') return `Weekly on ${WEEKDAYS[s.dayOfWeek ?? 1]} at ${time}`;
  if (s.frequency === 'QUARTERLY') return `Quarterly on day ${s.dayOfMonth ?? 1} of ${MONTHS.filter((_, i) => i % 3 === 0).join(', ')} at ${time}`;
  return `Monthly on day ${s.dayOfMonth ?? 1} at ${time}`;
}
