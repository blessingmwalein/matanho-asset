import type { AssetClass } from '@nexus/shared';

export type SecurityKind = 'EQUITY' | 'ETF' | 'FIXED_INCOME' | 'OTHER';

export interface MarketSecurity {
  id: string;
  ticker: string;
  name: string;
  isin: string | null;
  assetClass: AssetClass;
  kind: SecurityKind;
  currency: string;
  exchange: string | null;
  exchangeName: string | null;
  lastPrice: string;
  priceDate: string;
  priceSource: string;
}

export interface SecuritiesResponse {
  securities: MarketSecurity[];
  /** INDICATIVE block */
  market: { indicative: true; note: string; bySecurity: Record<string, { sector: string; dayChangePct: number | null; spark: number[]; hasHistory?: boolean; lastBar?: string | null }> };
}

export type CandleRange = '1M' | '3M' | '1Y';

export interface Candle {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  ma20: number | null;
  ema9: number;
  /** no new price that day: the previous close is carried (flat, no volume) */
  carried?: boolean;
  /** close-to-close candle: the open is the previous trading day's close (no intraday range stored for that day) */
  derived?: boolean;
}

export interface CandlesResponse {
  indicative: true;
  ticker: string;
  range: CandleRange;
  currency: string;
  lastPrice: string;
  priceDate: string;
  /** null until two daily bars are stored */
  dayChangePct: number | null;
  candles: Candle[];
  /** how many daily bars are stored in all, and the date of the oldest */
  hasHistory?: boolean;
  historyBars?: number;
  seriesBars?: number;
  firstBar?: string | null;
  research: {
    rating: 'Overweight' | 'Neutral' | 'Underweight';
    targetPrice: number;
    range52w: { low: number; high: number };
    summary: string;
    bullets: string[];
    disclaimer: string;
  };
}

export interface PositionRow {
  id: string;
  portfolio: { id: string; ref: string; name: string; investorName: string };
  quantity: string;
  averageCost: string;
  currentPrice: string;
  currency: string;
  marketValue: string;
  costBasis: string;
  weightPct: number;
  unrealisedPnl: string;
  unrealisedPct: number;
  valuationDate: string;
  status: 'DRAFT' | 'CONFIRMED';
}

export interface PositionResponse {
  security: { id: string; ticker: string; name: string; currency: string; lastPrice: string; priceDate: string; priceSource: string };
  holdings: PositionRow[];
  totals: { portfolios: number; quantity: string; marketValue: string; costBasis: string; unrealisedPnl: string; unrealisedPct: number; weightOfAumPct: number };
}

export const ORDERS_KEYS = {
  securities: ['orders', 'securities'] as const,
  candles: (ticker: string, range: CandleRange) => ['orders', 'candles', ticker, range] as const,
  position: (ticker: string) => ['orders', 'position', ticker] as const,
};

/** Default decimals for a price level (sub-dollar ZSE prices need 3 to 4 dp). */
export const pxDecimals = (v: number): number => (Math.abs(v) >= 10 ? 2 : Math.abs(v) >= 1 ? 3 : 4);

/** Price formatter that keeps enough decimals for sub-dollar prices. */
export function fmtPx(v: number, dp?: number): string {
  if (!Number.isFinite(v)) return '—';
  const d = dp ?? pxDecimals(v);
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtVol(v: number): string {
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}K`;
  return String(Math.round(v));
}
