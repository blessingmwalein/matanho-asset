'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { PRESENTATION_FX, SETTING_DEFINITIONS, isMarketOpen, type DisplaySettings, type MarketHours, type TradingDefaults } from '@nexus/shared';
import { api } from './api';

/** Settings every signed-in user may read (GET /settings/public). */
export interface PublicSettings {
  'fx.presentation'?: unknown;
  'market.hours'?: unknown;
  'app.display'?: unknown;
  'trading.defaults'?: unknown;
}

export const PUBLIC_SETTINGS_KEY = ['settings', 'public'] as const;

const DEFAULT_HOURS = SETTING_DEFINITIONS['market.hours'].defaults as MarketHours;
const DEFAULT_FX = PRESENTATION_FX as Record<string, number>;
const DEFAULT_DISPLAY = SETTING_DEFINITIONS['app.display'].defaults as DisplaySettings;
const DEFAULT_TRADING = SETTING_DEFINITIONS['trading.defaults'].defaults as TradingDefaults;

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** True when the IANA timezone is one the browser can format (an unknown zone makes Intl throw). */
export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const minutesToTime = (m: number) => `${String(Math.floor(Math.min(m, 1439) / 60)).padStart(2, '0')}:${String(Math.min(m, 1439) % 60).padStart(2, '0')}`;

/** "09:00–16:00 · Mon–Fri · Africa/Harare" */
export function describeHours(h: MarketHours): string {
  const days = [...h.weekdays].sort((a, b) => a - b);
  const consecutive = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1]! + 1);
  const dayText = consecutive ? `${WEEKDAY_SHORT[days[0]!]}–${WEEKDAY_SHORT[days[days.length - 1]!]}` : days.map((d) => WEEKDAY_SHORT[d]).join(', ');
  return `${minutesToTime(h.openMinutes)}–${h.closeMinutes >= 1440 ? '24:00' : minutesToTime(h.closeMinutes)} · ${dayText} · ${h.timezone}`;
}

/**
 * Presentation FX rates, market hours, display-currency options and order-ticket defaults for the shells.
 * Falls back to the shared defaults while loading or when the request fails, so the top bar, the display
 * currency switch and the investor currency selector never break.
 */
export function usePublicSettings() {
  const q = useQuery({ queryKey: PUBLIC_SETTINGS_KEY, queryFn: () => api<PublicSettings>('/settings/public'), staleTime: 5 * 60_000, retry: 1 });

  const fx = React.useMemo<Record<string, number>>(() => {
    const parsed = SETTING_DEFINITIONS['fx.presentation'].schema.safeParse(q.data?.['fx.presentation']);
    return parsed.success && Object.keys(parsed.data).length > 0 ? parsed.data : DEFAULT_FX;
  }, [q.data]);

  const hours = React.useMemo<MarketHours>(() => {
    const parsed = SETTING_DEFINITIONS['market.hours'].schema.safeParse(q.data?.['market.hours']);
    return parsed.success && isValidTimezone(parsed.data.timezone) ? parsed.data : DEFAULT_HOURS;
  }, [q.data]);

  const display = React.useMemo<DisplaySettings>(() => {
    const parsed = SETTING_DEFINITIONS['app.display'].schema.safeParse(q.data?.['app.display']);
    return parsed.success ? parsed.data : DEFAULT_DISPLAY;
  }, [q.data]);

  const trading = React.useMemo<TradingDefaults>(() => {
    const parsed = SETTING_DEFINITIONS['trading.defaults'].schema.safeParse(q.data?.['trading.defaults']);
    return parsed.success ? parsed.data : DEFAULT_TRADING;
  }, [q.data]);

  return { fx, hours, display, trading, loaded: !!q.data, failed: q.isError };
}

/** Market open/closed for a config at a moment in time. Never throws: a bad config reports closed. */
export function marketOpenAt(h: MarketHours, now: Date): boolean {
  try {
    return isMarketOpen(h, now);
  } catch {
    return false;
  }
}
