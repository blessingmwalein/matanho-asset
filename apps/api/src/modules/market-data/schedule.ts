import { harareWeekday } from './sources/html';

/**
 * The market data schedule. Stored under the existing setting key `jobs.marketData.africanFinancials.schedule` in the existing format
 * `{ enabled, hourUtc, minuteUtc }` (a saved schedule still wins), extended with optional `weekdaysOnly`, `pausedAt` and `pausedBy`.
 *
 * Default when nothing is stored: ON, weekdays at 16:30 Africa/Harare (after the 16:00 close). Harare is UTC+2 all year (no daylight
 * saving), so that is 14:30 UTC. Only an explicit `enabled: false` pauses the schedule, and then it is shown as "Paused by an administrator".
 */
export const SCHEDULE_KEY = 'jobs.marketData.africanFinancials.schedule';
export const STATE_KEY = 'jobs.marketData.sources.state';
export const DEFAULT_SCHEDULE = { enabled: true, hourUtc: 14, minuteUtc: 30, weekdaysOnly: true } as const;

export interface Schedule {
  enabled: boolean;
  hourUtc: number;
  minuteUtc: number;
  weekdaysOnly: boolean;
  pausedAt: string | null;
  pausedBy: string | null;
}

const clamp = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.trunc(Number(v)))) : d);

export function parseSchedule(raw: unknown): Schedule {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const enabled = o.enabled !== false;
  return {
    enabled,
    hourUtc: clamp(o.hourUtc, 0, 23, DEFAULT_SCHEDULE.hourUtc),
    minuteUtc: clamp(o.minuteUtc, 0, 59, DEFAULT_SCHEDULE.minuteUtc),
    weekdaysOnly: o.weekdaysOnly !== false,
    pausedAt: !enabled && typeof o.pausedAt === 'string' ? o.pausedAt : null,
    pausedBy: !enabled && typeof o.pausedBy === 'string' ? o.pausedBy : null,
  };
}

const instantOn = (s: Schedule, day: Date): Date => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), s.hourUtc, s.minuteUtc, 0, 0));
const runsOn = (s: Schedule, at: Date): boolean => {
  if (!s.weekdaysOnly) return true;
  const wd = harareWeekday(at);
  return wd >= 1 && wd <= 5;
};

export function nextRunAt(s: Schedule, now: Date): string | null {
  if (!s.enabled) return null;
  for (let i = 0; i < 9; i++) {
    const day = new Date(now.getTime() + i * 86_400_000);
    const at = instantOn(s, day);
    if (at.getTime() > now.getTime() && runsOn(s, at)) return at.toISOString();
  }
  return null;
}

/** True when today's run time has passed on a run day and no scheduled run has started since it. */
export function dueNow(s: Schedule, lastScheduledStartedAt: string | null, now: Date): boolean {
  if (!s.enabled) return false;
  const at = instantOn(s, now);
  if (now.getTime() < at.getTime() || !runsOn(s, at)) return false;
  return !lastScheduledStartedAt || new Date(lastScheduledStartedAt).getTime() < at.getTime();
}
