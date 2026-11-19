import { ASSET_CLASS_LABELS, type AssetClass } from '@nexus/shared';
import { toISODate } from '../../common/decimal';
import { seeded } from '../insights/sample-data';

/**
 * Deterministic OHLCV generator used ONLY to seed demo price history (`seed/market.ts`, source "Synthetic seed").
 * It used to run on every request inside the orders insights; the series is now stored in `SecurityPrice` and every
 * reader (candles, sparklines, VaR) uses the stored rows. Nothing here is called at request time.
 */

export type SecurityKind = 'EQUITY' | 'ETF' | 'FIXED_INCOME' | 'OTHER';

export const kindOf = (assetClass: AssetClass, name: string): SecurityKind => {
  if (assetClass === 'EQUITY') return /\bETF\b/i.test(name) ? 'ETF' : 'EQUITY';
  if (assetClass === 'FIXED_INCOME') return 'FIXED_INCOME';
  return 'OTHER';
};

/** Sector labels for the issuers in the demo book (written to `Security.sector` by the market seed). */
export const SECTORS: Record<string, string> = {
  'DLTA.ZW': 'Consumer staples',
  'ECO.ZW': 'Telecommunications',
  'INN.ZW': 'Diversified industrials',
  'OMU.ZW': 'Financials',
  'SEED.ZW': 'Agriculture',
  'NPN.JO': 'Technology and media',
  'ANG.JO': 'Mining',
};

/** Sector for a security without an explicit one: the demo map, else "Exchange-traded fund" for ETFs, else the asset class label. */
export const defaultSector = (ticker: string, assetClass: AssetClass, name: string): string => SECTORS[ticker] ?? (kindOf(assetClass, name) === 'ETF' ? 'Exchange-traded fund' : ASSET_CLASS_LABELS[assetClass]);

export interface SyntheticBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Bars generated per security (260 shown by the 1Y chart + 30 of indicator warm-up). */
export const SYNTHETIC_SERIES_BARS = 290;

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Weekdays only, ascending, ending on `end` (or the weekday before it). */
function barDates(end: Date, n: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (out.length < n) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(toISODate(d));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out.reverse();
}

/** Ornstein-Uhlenbeck closes around a drifting anchor, scaled so the last close equals `lastPrice`. */
export function buildSyntheticBars(sec: { ticker: string; name: string; assetClass: AssetClass; lastPrice: number; priceDate: Date }, bars = SYNTHETIC_SERIES_BARS): SyntheticBar[] {
  const last = sec.lastPrice;
  if (!(last > 0)) return [];
  const kind = kindOf(sec.assetClass, sec.name);
  const vol = kind === 'FIXED_INCOME' ? 0.0022 : kind === 'ETF' ? 0.0085 : kind === 'EQUITY' ? 0.017 : 0.005;
  const rnd = seeded(`${sec.ticker}:ohlc`);
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.7;

  // log-price mean-reverting walk around 0 (rebased below)
  const raw: number[] = [];
  let x = 0;
  for (let i = 0; i < bars; i++) {
    x += -0.018 * x + vol * gauss();
    raw.push(Math.exp(x));
  }
  const scale = last / raw[bars - 1]!;
  const closes = raw.map((p) => p * scale);
  closes[bars - 1] = last;

  const dates = barDates(sec.priceDate, bars);
  const baseVol = kind === 'FIXED_INCOME' ? 18_000 : kind === 'ETF' ? 90_000 : 350_000 + Math.floor(seeded(`${sec.ticker}:vol`)() * 1_400_000);

  const out: SyntheticBar[] = [];
  for (let i = 0; i < bars; i++) {
    const c = closes[i]!;
    const prev = i === 0 ? c / (1 + vol * gauss()) : closes[i - 1]!;
    const o = prev * (1 + vol * 0.35 * gauss());
    const h = Math.max(o, c) * (1 + Math.abs(gauss()) * vol * 0.45);
    const l = Math.min(o, c) * (1 - Math.abs(gauss()) * vol * 0.45);
    const move = Math.abs(c / prev - 1) / vol;
    const v = Math.round(baseVol * (0.55 + rnd() * 0.9) * (0.8 + Math.min(move, 3) * 0.25));
    out.push({ date: dates[i]!, open: r6(o), high: r6(h), low: r6(l), close: r6(c), volume: v });
  }
  return out;
}
