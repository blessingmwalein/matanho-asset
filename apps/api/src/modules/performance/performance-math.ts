import { Prisma } from '@prisma/client';

/**
 * Pure performance maths (no database, no Nest). All return arithmetic uses Prisma `Decimal` (decimal.js, 20 significant
 * digits); fractions are returned (0.0125 = 1.25%) and converted to percent only at the edge.
 */
type Dc = Prisma.Decimal;
const Dec = Prisma.Decimal;
const ZERO = new Dec(0);
const ONE = new Dec(1);

export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** Fraction -> percent with `dp` decimals as a plain number (display / API edge only). */
export const toPct = (v: Dc | null | undefined, dp = 2): number | null => (v ? v.mul(100).toDecimalPlaces(dp, Prisma.Decimal.ROUND_HALF_UP).toNumber() : null);

/* ═══ Time-weighted return: chain-linked modified Dietz ═══════════════════════════════════════════ */
export interface ValuationPoint {
  date: string;
  nav: Dc;
  source: string;
}
/** Signed external flow: positive into the portfolio (CASH_IN), negative out (CASH_OUT). */
export interface ExternalFlow {
  date: string;
  amount: Dc;
}
export interface SubPeriod {
  from: string;
  to: string;
  days: number;
  startNav: Dc;
  endNav: Dc;
  netFlow: Dc;
  weightedFlow: Dc;
  /** modified-Dietz return for the sub-period as a fraction; null when it cannot be computed */
  ret: Dc | null;
  reason: string | null;
}

/**
 * One modified-Dietz sub-period between each pair of consecutive valuation points:
 *   R = (V1 - V0 - CF) / (V0 + sum(w_i * CF_i)),   w_i = (days from the flow to the period end) / (days in the period)
 * Flows dated in (from, to] belong to the sub-period; a flow dated on the end date has weight 0 (end-of-day).
 */
export function dietzSubPeriods(points: ValuationPoint[], flows: ExternalFlow[]): SubPeriod[] {
  const out: SubPeriod[] = [];
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1]!;
    const p1 = points[i]!;
    const days = daysBetween(p0.date, p1.date);
    let net = ZERO;
    let weighted = ZERO;
    for (const f of flows) {
      if (f.date > p0.date && f.date <= p1.date) {
        net = net.add(f.amount);
        if (days > 0) weighted = weighted.add(f.amount.mul(new Dec(daysBetween(f.date, p1.date)).div(days)));
      }
    }
    const denom = p0.nav.add(weighted);
    let ret: Dc | null = null;
    let reason: string | null = null;
    if (days <= 0) reason = `The valuation points ${p0.date} and ${p1.date} are not in date order.`;
    else if (!denom.gt(0)) reason = `Opening value plus day-weighted flows is not positive for ${p0.date} to ${p1.date}, so the return is undefined.`;
    else ret = p1.nav.sub(p0.nav).sub(net).div(denom);
    out.push({ from: p0.date, to: p1.date, days, startNav: p0.nav, endNav: p1.nav, netFlow: net, weightedFlow: weighted, ret, reason });
  }
  return out;
}

/** Geometric link of sub-period returns; null if the list is empty or any return is missing. */
export function linkReturns(rets: Array<Dc | null>): Dc | null {
  if (!rets.length) return null;
  let acc = ONE;
  for (const r of rets) {
    if (!r) return null;
    acc = acc.mul(ONE.add(r));
  }
  return acc.sub(ONE);
}

/** Cumulative index (first entry = `base`); null from the first missing return onwards (the chain cannot continue). */
export function cumulativeIndex(base: Dc, rets: Array<Dc | null>): Array<Dc | null> {
  const out: Array<Dc | null> = [base];
  let cur: Dc | null = base;
  for (const r of rets) {
    cur = cur && r ? cur.mul(ONE.add(r)) : null;
    out.push(cur);
  }
  return out;
}

/* ═══ Benchmark: effective-dated asset-class weights x asset-class index returns ══════════════════ */
export interface WeightRow {
  assetClass: string;
  /** fraction (0.6 = 60%) */
  weight: Dc;
  effectiveFrom: string;
}
export interface IndexRow {
  assetClass: string;
  asOf: string;
  level: Dc;
}

/** The weight set in force on `date`: all rows of the latest `effectiveFrom` on or before it (zero weights dropped). */
export function weightsAt(rows: WeightRow[], date: string): { effectiveFrom: string; weights: Map<string, Dc> } | null {
  let eff: string | null = null;
  for (const r of rows) if (r.effectiveFrom <= date && (eff === null || r.effectiveFrom > eff)) eff = r.effectiveFrom;
  if (eff === null) return null;
  const weights = new Map<string, Dc>();
  for (const r of rows) if (r.effectiveFrom === eff && r.weight.gt(0)) weights.set(r.assetClass, r.weight);
  return { effectiveFrom: eff, weights };
}

export interface IndexHit {
  level: Dc;
  asOf: string;
  /** calendar days between the requested date and the level used (0 = exact) */
  staleDays: number;
}

/** Index levels per asset class. A level is used for a date when it is dated on or before it, within `toleranceDays`. */
export class IndexLookup {
  private readonly byClass = new Map<string, IndexRow[]>();
  constructor(
    rows: IndexRow[],
    readonly toleranceDays = 5,
  ) {
    for (const r of rows) {
      const list = this.byClass.get(r.assetClass) ?? [];
      list.push(r);
      this.byClass.set(r.assetClass, list);
    }
    for (const list of this.byClass.values()) list.sort((a, b) => a.asOf.localeCompare(b.asOf));
  }
  at(assetClass: string, date: string): IndexHit | null {
    const list = this.byClass.get(assetClass);
    if (!list) return null;
    let best: IndexRow | null = null;
    for (const r of list) {
      if (r.asOf > date) break;
      best = r;
    }
    if (!best) return null;
    const stale = daysBetween(best.asOf, date);
    return stale > this.toleranceDays ? null : { level: best.level, asOf: best.asOf, staleDays: stale };
  }
  range(assetClass: string): { from: string; to: string; count: number } | null {
    const list = this.byClass.get(assetClass);
    return list && list.length ? { from: list[0]!.asOf, to: list[list.length - 1]!.asOf, count: list.length } : null;
  }
  latest(assetClass: string): string | null {
    return this.range(assetClass)?.to ?? null;
  }
}

export interface ClassReturn {
  ret: Dc | null;
  reason: string | null;
}

/** Index return of one asset class between two dates (level ratio). */
export function classReturn(lookup: IndexLookup, assetClass: string, d0: string, d1: string): ClassReturn {
  const a = lookup.at(assetClass, d0);
  const b = lookup.at(assetClass, d1);
  if (!a) {
    const latest = lookup.latest(assetClass);
    return { ret: null, reason: latest ? `No ${assetClass} index level within ${lookup.toleranceDays} days on or before ${d0} (index data runs to ${latest}).` : `No ${assetClass} index levels are stored for this benchmark.` };
  }
  if (!b) {
    const latest = lookup.latest(assetClass);
    return { ret: null, reason: `No ${assetClass} index level within ${lookup.toleranceDays} days on or before ${d1}${latest ? ` (index data runs to ${latest})` : ''}.` };
  }
  if (!a.level.gt(0)) return { ret: null, reason: `The ${assetClass} index level on ${a.asOf} is not positive.` };
  return { ret: b.level.div(a.level).sub(ONE), reason: null };
}

/** Benchmark return over one sub-period: weights in force at its start x asset-class index returns. */
export function benchmarkStep(weightRows: WeightRow[], lookup: IndexLookup, d0: string, d1: string): ClassReturn {
  const w = weightsAt(weightRows, d0);
  if (!w || !w.weights.size) return { ret: null, reason: `The benchmark has no weights in force on ${d0}.` };
  let total = ZERO;
  for (const [cls, weight] of w.weights) {
    const r = classReturn(lookup, cls, d0, d1);
    if (!r.ret) return { ret: null, reason: r.reason };
    total = total.add(weight.mul(r.ret));
  }
  return { ret: total, reason: null };
}

/* ═══ Brinson-Fachler (single period, buy-and-hold) ═══════════════════════════════════════════════ */
export interface BrinsonIn {
  key: string;
  /** portfolio weight at the start of the period (fraction) */
  wp: Dc;
  /** portfolio buy-and-hold return of the class (fraction) */
  rp: Dc;
  /** benchmark weight (fraction) */
  wb: Dc;
  /** benchmark class return (fraction) */
  rb: Dc;
}
export interface BrinsonOut extends BrinsonIn {
  allocation: Dc;
  selection: Dc;
  interaction: Dc;
}

/**
 * Brinson-Fachler by asset class, relative to the total benchmark return Rb = sum(wb x rb):
 *   allocation_c  = (wp - wb) x (rb - Rb)
 *   selection_c   = wb x (rp - rb)
 *   interaction_c = (wp - wb) x (rp - rb)
 * and sum(allocation + selection + interaction) = Rp - Rb exactly (both weight sets sum to 1).
 */
export function brinsonFachler(rows: BrinsonIn[], rbTotal: Dc): BrinsonOut[] {
  return rows.map((r) => ({
    ...r,
    allocation: r.wp.sub(r.wb).mul(r.rb.sub(rbTotal)),
    selection: r.wb.mul(r.rp.sub(r.rb)),
    interaction: r.wp.sub(r.wb).mul(r.rp.sub(r.rb)),
  }));
}

/* ═══ Rolling active-return statistics ════════════════════════════════════════════════════════════ */
export function activeStats(active: number[]): { trackingError: number | null; informationRatio: number | null; observations: number } {
  if (active.length < 3) return { trackingError: null, informationRatio: null, observations: active.length };
  const mean = active.reduce((a, b) => a + b, 0) / active.length;
  const sd = Math.sqrt(active.reduce((a, b) => a + (b - mean) ** 2, 0) / (active.length - 1));
  return { trackingError: sd * Math.sqrt(12) * 100, informationRatio: sd > 0 ? (mean / sd) * Math.sqrt(12) : null, observations: active.length };
}
