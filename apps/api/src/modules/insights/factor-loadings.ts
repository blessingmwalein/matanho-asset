import type { ReturnSeries } from '../market-data/price.service';
import { MIN_OBSERVATIONS, SLEEVES, type Sleeve } from './risk-calc';

/**
 * Factor loadings of each sleeve for the risk heatmap, computed from the holdings and the stored price history where that data
 * exists, and falling back to fixed indicative constants where it does not.
 *
 *  - FX        = share of the sleeve's value that is FX-linked (non-USD currency or ZSE / VFEX listing), straight from the holdings.
 *  - Growth    = correlation of the sleeve's daily return series with the listed-equity sleeve (listed equity itself = 1).
 *  - Rates     = correlation of the sleeve's daily return series with the fixed-income sleeve (fixed income itself = 1).
 *  - Credit and Liquidity: no spread or depth series is stored, so these stay indicative constants (flagged per cell).
 *
 * A sleeve return series is the value-weighted average of its priced holdings (those with at least MIN_OBSERVATIONS stored returns),
 * built only when those holdings cover at least half of the sleeve's value, so a series never stands for an unpriced sleeve.
 * Cash has no price risk by definition: its Growth and Rates loadings are zero (computed, not assumed). Correlations below zero count as zero.
 */
export type Factor = 'Growth' | 'Rates' | 'FX' | 'Credit' | 'Liquidity';
export type LoadingBasis = 'computed' | 'indicative';
export interface LoadingCell {
  value: number;
  basis: LoadingBasis;
  note: string;
}
export type LoadingMatrix = Record<Factor, Record<Sleeve, LoadingCell>>;

export interface LoadingHolding {
  securityId: string;
  sleeve: Sleeve;
  value: number;
  fxLinked: boolean;
}

const MIN_COVERAGE = 0.5;
const r2 = (n: number) => Math.round(n * 100) / 100;

interface SleeveSeries {
  dates: string[];
  returns: Map<string, number>;
  coveragePct: number;
}

/** Value-weighted daily return of the priced holdings of one sleeve; null when too little of the sleeve is priced. */
function sleeveSeries(holdings: LoadingHolding[], sleeveValue: number, series: Map<string, ReturnSeries>): SleeveSeries | null {
  const byId = new Map<string, number>();
  for (const h of holdings) byId.set(h.securityId, (byId.get(h.securityId) ?? 0) + h.value);
  const priced: Array<{ value: number; byDate: Map<string, number> }> = [];
  for (const [id, value] of byId) {
    const s = series.get(id);
    if (!s || s.returns.length < MIN_OBSERVATIONS || !(value > 0)) continue;
    priced.push({ value, byDate: new Map(s.dates.map((d, i) => [d, s.returns[i]!])) });
  }
  const pricedValue = priced.reduce((a, p) => a + p.value, 0);
  if (!priced.length || !(sleeveValue > 0) || pricedValue / sleeveValue < MIN_COVERAGE) return null;
  const dates = new Set<string>();
  for (const p of priced) for (const d of p.byDate.keys()) dates.add(d);
  const out = new Map<string, number>();
  for (const d of [...dates].sort()) {
    let w = 0;
    let acc = 0;
    for (const p of priced) {
      const r = p.byDate.get(d);
      if (r === undefined) continue;
      w += p.value;
      acc += p.value * r;
    }
    if (w > 0) out.set(d, acc / w);
  }
  return out.size >= MIN_OBSERVATIONS ? { dates: [...out.keys()], returns: out, coveragePct: (pricedValue / sleeveValue) * 100 } : null;
}

/** Pearson correlation over the dates two series share; null with fewer than MIN_OBSERVATIONS common dates or no variance. */
function correlation(a: SleeveSeries, b: SleeveSeries): { rho: number; n: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const d of a.dates) {
    const y = b.returns.get(d);
    if (y !== undefined) {
      xs.push(a.returns.get(d)!);
      ys.push(y);
    }
  }
  const n = xs.length;
  if (n < MIN_OBSERVATIONS) return null;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  if (!(sxx > 0) || !(syy > 0)) return null;
  return { rho: sxy / Math.sqrt(sxx * syy), n };
}

export function computeLoadings(input: {
  holdings: LoadingHolding[];
  /** private-fund NAV: part of the private sleeve, valued in USD and not FX-linked (as in `bookExposure`) */
  privateFundNav: number;
  series: Map<string, ReturnSeries>;
  /** the indicative constants used where nothing can be computed */
  fallback: Record<Factor, Record<Sleeve, number>>;
}): LoadingMatrix {
  const { holdings, privateFundNav, series, fallback } = input;
  const value = new Map<Sleeve, number>(SLEEVES.map((s) => [s.key, 0]));
  const fx = new Map<Sleeve, number>(SLEEVES.map((s) => [s.key, 0]));
  for (const h of holdings) {
    value.set(h.sleeve, value.get(h.sleeve)! + h.value);
    if (h.fxLinked) fx.set(h.sleeve, fx.get(h.sleeve)! + h.value);
  }
  value.set('private', value.get('private')! + privateFundNav);

  const ss = new Map<Sleeve, SleeveSeries | null>(SLEEVES.map((s) => [s.key, s.key === 'cash' ? null : sleeveSeries(holdings.filter((h) => h.sleeve === s.key), value.get(s.key)!, series)]));

  const indicativeCell = (f: Factor, s: Sleeve, why: string): LoadingCell => ({ value: fallback[f][s], basis: 'indicative', note: `Indicative constant: ${why}` });
  const out = {} as LoadingMatrix;
  for (const f of ['Growth', 'Rates', 'FX', 'Credit', 'Liquidity'] as const) out[f] = {} as Record<Sleeve, LoadingCell>;

  for (const { key: s } of SLEEVES) {
    const v = value.get(s)!;
    // FX: share of the sleeve that is FX-linked
    out.FX[s] =
      v > 0
        ? { value: r2(fx.get(s)! / v), basis: 'computed', note: `${((fx.get(s)! / v) * 100).toFixed(1)}% of the sleeve's value is non-USD or listed on the ZSE / VFEX.` }
        : indicativeCell('FX', s, 'the sleeve holds nothing');
    out.Credit[s] = indicativeCell('Credit', s, 'no credit-spread series is stored');
    out.Liquidity[s] = indicativeCell('Liquidity', s, 'no market-depth series is stored');

    for (const [f, ref] of [['Growth', 'listed'], ['Rates', 'fixed']] as const) {
      const refLabel = ref === 'listed' ? 'listed equity' : 'fixed income';
      const refSeries = ss.get(ref);
      if (v > 0 && s === 'cash') {
        out[f][s] = { value: 0, basis: 'computed', note: `Cash carries no ${f === 'Growth' ? 'equity' : 'rates'} price risk.` };
      } else if (s === ref && refSeries) {
        out[f][s] = { value: 1, basis: 'computed', note: `This is the ${refLabel} sleeve the ${f} factor is measured on (${refSeries.coveragePct.toFixed(0)}% of it priced).` };
      } else if (!refSeries) {
        out[f][s] = indicativeCell(f, s, `the ${refLabel} sleeve has too little stored price history to measure against`);
      } else {
        const mine = ss.get(s);
        const c = mine ? correlation(mine, refSeries) : null;
        out[f][s] = c
          ? { value: r2(Math.max(0, c.rho)), basis: 'computed', note: `Correlation ${c.rho.toFixed(2)} of the sleeve's daily returns with ${refLabel} over ${c.n} common days (negative counts as 0).` }
          : indicativeCell(f, s, v > 0 ? 'too little of the sleeve has stored price history' : 'the sleeve holds nothing');
      }
    }
  }
  return out;
}
