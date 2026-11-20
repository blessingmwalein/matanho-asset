import type { PacingProfile } from '@nexus/shared';

export interface ScheduledCall {
  date: string;
  amount: string;
  label: string;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** `date` plus `months` calendar months (UTC), keeping the day of month where the target month has it. */
export function addMonths(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(date.getUTCDate(), last)));
}

/**
 * Spreads the uncalled amount over `drawdownMonths` in quarterly calls shaped by the pacing profile:
 * LINEAR = equal calls, FRONT = each call smaller than the last, BACK = each call larger than the last.
 * Each call falls at the middle of its quarter. Amounts are rounded to cents and the last call takes the remainder so the schedule
 * adds up exactly. Pure and deterministic: the preview and the saved forecast use this one function.
 */
export function buildCallSchedule(a: { uncalled: number; profile: PacingProfile; drawdownMonths: number; start: Date; name: string }): ScheduledCall[] {
  if (!(a.uncalled > 0)) return [];
  const n = Math.max(1, Math.round(a.drawdownMonths / 3));
  const weights = Array.from({ length: n }, (_, k) => (a.profile === 'FRONT' ? n - k : a.profile === 'BACK' ? k + 1 : 1));
  const totalW = weights.reduce((x, y) => x + y, 0);
  let allocated = 0;
  return weights.map((w, k) => {
    const amount = k === n - 1 ? round2(a.uncalled - allocated) : round2((a.uncalled * w) / totalW);
    allocated = round2(allocated + amount);
    const offset = Math.max(1, Math.round(((k + 0.5) * a.drawdownMonths) / n));
    return { date: addMonths(a.start, offset).toISOString().slice(0, 10), amount: amount.toFixed(2), label: `Call ${k + 1} of ${n} · ${a.name} (${a.profile.toLowerCase()} pacing)` };
  });
}

const ROMAN = /^[IVX]+$/;
/** MGFI-style reference from the initials of the name; a numeral word (I, II, III) is kept whole. "Matanho Growth Fund I" gives MGFI. */
export function fundRefFromName(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const base = words.map((w) => (ROMAN.test(w) ? w : w[0]!.toUpperCase())).join('').slice(0, 8);
  return base.length >= 2 ? base : `${base}FUND`;
}

/** First free reference: the base, then base2, base3, ... */
export function uniqueFundRef(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
  return `${base}${Date.now()}`;
}
