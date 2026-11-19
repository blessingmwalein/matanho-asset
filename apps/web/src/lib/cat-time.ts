'use client';

import { useEffect, useState } from 'react';

const TZ = 'Africa/Harare'; // CAT, UTC+2, no DST

export interface CatClock {
  /** "19 NOV 2026" */
  date: string;
  /** "06:18" */
  time: string;
  /** whole minutes since midnight CAT */
  minutes: number;
  /** 0 = Sunday … 6 = Saturday (CAT) */
  weekday: number;
}

function read(now: Date): CatClock {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const hh = Number(get('hour')) % 24;
  const mm = Number(get('minute'));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { date: `${get('day')} ${get('month').toUpperCase()} ${get('year')}`, time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, minutes: hh * 60 + mm, weekday: wd };
}

/** Live CAT clock. Returns null until mounted so server and client markup match. */
export function useCatClock(intervalMs = 30_000): CatClock | null {
  const [clock, setClock] = useState<CatClock | null>(null);
  useEffect(() => {
    const tick = () => setClock(read(new Date()));
    tick();
    const t = setInterval(tick, intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return clock;
}
