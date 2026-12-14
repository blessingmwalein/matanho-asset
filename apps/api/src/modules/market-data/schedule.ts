import { harareMinutes, harareWeekday } from './sources/html';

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

/**
 * The intraday refresh (an API source that refreshes during the day: Mansa). Weekdays only, inside a Harare time window, every N minutes.
 * Paused together with the daily schedule (`enabled: false` there pauses everything); `intraday.enabled` switches only this part.
 */
export interface Intraday {
  enabled: boolean;
  everyMinutes: number;
  /** Harare time, "HH:MM". */
  from: string;
  to: string;
}

export const DEFAULT_INTRADAY: Intraday = { enabled: true, everyMinutes: 30, from: '09:00', to: '16:30' };

export interface Schedule {
  enabled: boolean;
  hourUtc: number;
  minuteUtc: number;
  weekdaysOnly: boolean;
  pausedAt: string | null;
  pausedBy: string | null;
  intraday: Intraday;
}

const clamp = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.trunc(Number(v)))) : d);

const hhmm = (v: unknown, d: string): string => {
  const m = typeof v === 'string' ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(v.trim()) : null;
  return m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : d;
};
const minutesOf = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export function parseIntraday(raw: unknown): Intraday {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const from = hhmm(o.from, DEFAULT_INTRADAY.from);
  const to = hhmm(o.to, DEFAULT_INTRADAY.to);
  // an inverted window falls back to the default rather than silently never running
  const ok = minutesOf(from) < minutesOf(to);
  return {
    enabled: o.enabled !== false,
    everyMinutes: clamp(o.everyMinutes, 15, 120, DEFAULT_INTRADAY.everyMinutes),
    from: ok ? from : DEFAULT_INTRADAY.from,
    to: ok ? to : DEFAULT_INTRADAY.to,
  };
}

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
    intraday: parseIntraday(o.intraday),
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

const isWeekday = (at: Date): boolean => {
  const wd = harareWeekday(at);
  return wd >= 1 && wd <= 5;
};

/** True when `now` is a weekday inside the intraday window and the last intraday tick is at least `everyMinutes` old (30 s of slack for the one-minute runner). */
export function intradayDue(s: Schedule, lastIntradayStartedAt: string | null, now: Date): boolean {
  const i = s.intraday;
  if (!s.enabled || !i.enabled || !isWeekday(now)) return false;
  const m = harareMinutes(now);
  if (m < minutesOf(i.from) || m > minutesOf(i.to)) return false;
  if (!lastIntradayStartedAt) return true;
  return now.getTime() - new Date(lastIntradayStartedAt).getTime() >= i.everyMinutes * 60_000 - 30_000;
}

/** The next intraday tick: the first slot at or after (last tick + interval, or now) that is a weekday inside the window; null when off. */
export function nextIntradayAt(s: Schedule, lastIntradayStartedAt: string | null, now: Date): string | null {
  const i = s.intraday;
  if (!s.enabled || !i.enabled) return null;
  const earliest = lastIntradayStartedAt ? Math.max(now.getTime(), new Date(lastIntradayStartedAt).getTime() + i.everyMinutes * 60_000) : now.getTime();
  const at = new Date(earliest);
  // Harare midnight of the day of `at` (UTC+2, no daylight saving)
  const midnight = (d: Date) => d.getTime() - harareMinutes(d) * 60_000 - d.getUTCSeconds() * 1000 - d.getUTCMilliseconds();
  for (let d = 0; d < 9; d++) {
    const day = new Date(at.getTime() + d * 86_400_000);
    if (!isWeekday(day)) continue;
    const from = midnight(day) + minutesOf(i.from) * 60_000;
    const to = midnight(day) + minutesOf(i.to) * 60_000;
    const t = Math.max(earliest, from);
    if (t <= to) return new Date(t).toISOString();
  }
  return null;
}
