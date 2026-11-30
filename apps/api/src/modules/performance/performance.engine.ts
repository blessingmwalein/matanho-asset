import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ASSET_CLASS_LABELS, type AssetClass, type PerformanceCheck } from '@nexus/shared';
import { D } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PriceService } from '../market-data/price.service';
import { STALE_PRICE_DAYS, buildChecks } from './performance-checks';
import {
  IndexLookup,
  activeStats,
  benchmarkStep,
  brinsonFachler,
  classReturn,
  cumulativeIndex,
  daysBetween,
  dietzSubPeriods,
  linkReturns,
  toPct,
  weightsAt,
  type ExternalFlow,
  type SubPeriod,
  type ValuationPoint,
  type WeightRow,
} from './performance-math';

type Dc = Prisma.Decimal;
const ZERO = D(0);
const iso = (d: Date): string => d.toISOString().slice(0, 10);
const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const labelOf = (cls: string): string => ASSET_CLASS_LABELS[cls as AssetClass] ?? cls;

/** Minimum share of the start-of-period non-cash value that must have price history at both ends for a Brinson table. */
const MIN_PRICE_COVERAGE = 0.5;

interface SecInfo {
  id: string;
  ticker: string;
  name: string;
  assetClass: string;
  currency: string;
}
export interface TxnRow {
  type: 'TRADE' | 'CASH_IN' | 'CASH_OUT' | 'DIVIDEND' | 'FEE';
  side: 'BUY' | 'SELL' | null;
  quantity: Dc;
  price: Dc;
  amount: Dc;
  tradeDate: string;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED';
  security: SecInfo | null;
  reconStatus: string | null;
}
interface HoldingRow {
  security: SecInfo;
  quantity: Dc;
  averageCost: Dc;
  status: 'DRAFT' | 'CONFIRMED';
}
export interface BenchmarkDef {
  id: string;
  key: string;
  name: string;
  currency: string;
  weights: WeightRow[];
  lookup: IndexLookup;
}
export interface PerfBase {
  portfolio: { id: string; ref: string; name: string; baseCurrency: string; benchmarkLabel: string | null; inceptionDate: string; status: string };
  points: ValuationPoint[];
  txns: TxnRow[];
  holdings: HoldingRow[];
  benchmark: BenchmarkDef | null;
}

/** Lean time-weighted figures over a stored-valuation window (no attribution, price lookups or reconciliation reads). */
export interface QuickReturn {
  start: string;
  end: string;
  /** time-weighted return as a fraction (0.0125 = 1.25%); null when it cannot be computed */
  twr: Dc | null;
  /** benchmark return over the same window (fraction), null when none is assigned or it cannot be computed */
  benchmark: Dc | null;
  reason: string | null;
}

/** The standard client-facing windows, chosen from the stored valuation dates (ascending). */
export interface ReturnWindows {
  latest: string | null;
  ytd: { start: string; end: string } | null;
  oneYear: { start: string; end: string } | null;
  sinceInception: { start: string; end: string } | null;
}

/** Name of the return method, shown beside every client-facing return. */
export const TWR_METHOD_LABEL = 'Time-weighted return (modified Dietz sub-periods chain-linked between valuation points, contributions and withdrawals neutralised)';

export interface SubPeriodView {
  from: string;
  to: string;
  days: number;
  startNav: string;
  endNav: string;
  netFlow: string;
  weightedFlow: string;
  returnPct: number | null;
  benchmarkPct: number | null;
  reason: string | null;
}

export interface SeriesPoint {
  date: string;
  /** reported NAV of the portfolio (flows included) */
  value: number;
  /** same as `value`, named explicitly for new consumers */
  nav: number;
  /** cumulative time-weighted index on the first NAV's scale (flows neutralised); null when the chain cannot be computed */
  twr: number | null;
  /** cumulative benchmark index on the first NAV's scale (null before data / after a gap) */
  benchmark: number | null;
  /** net external flow booked in the sub-period that ends on this date */
  flow: number;
}

export interface AttributionRowOut {
  key: string;
  label: string;
  /** portfolio weight at the start of the period (%) */
  avgWeight: number;
  endWeight: number;
  benchmarkWeight: number;
  portfolioReturn: number | null;
  benchmarkReturn: number | null;
  allocation: number;
  selection: number | null;
  interaction: number | null;
  totalActive: number;
}

export interface AttributionOut {
  available: boolean;
  reason: string | null;
  rows: AttributionRowOut[];
  other: { label: string; total: number };
  /** bps */
  total: number;
  bridge: { components: Array<{ key: string; label: string; value: number; note?: string }>; total: number; largest: { text: string; note: string } | null } | null;
  details: {
    buyAndHold: { portfolio: number; benchmark: number } | null;
    reconstruction: { startValue: string; navAtStart: string; differencePct: number | null; issues: string[] } | null;
    pricing: { coveragePct: number; fallbacks: string[] } | null;
    currencyNote: string | null;
  };
}

export interface Analysis {
  window: { start: string; end: string; points: number } | null;
  windowIssue: string | null;
  twr: { fraction: Dc | null; pct: number | null; reason: string | null; simplePct: number | null; subPeriods: SubPeriodView[] };
  benchmark: {
    assigned: { id: string; key: string; name: string } | null;
    fraction: Dc | null;
    pct: number | null;
    reason: string | null;
    startStaleDays: number | null;
    endStaleDays: number | null;
  };
  activePct: number | null;
  activeFraction: Dc | null;
  rolling: { trackingError: number | null; informationRatio: number | null; observations: number };
  series: SeriesPoint[];
  attribution: AttributionOut;
  checks: PerformanceCheck[];
}

interface Pos {
  securityId: string;
  ticker: string;
  name: string;
  assetClass: string;
  currency: string;
  qty: Dc;
  avgCost: Dc;
}

const UNAVAILABLE = (reason: string): AttributionOut => ({
  available: false,
  reason,
  rows: [],
  other: { label: 'Trading / implementation and flows', total: 0 },
  total: 0,
  bridge: null,
  details: { buyAndHold: null, reconstruction: null, pricing: null, currencyNote: null },
});

/**
 * Performance engine. Returns are time-weighted by chain-linking modified-Dietz sub-periods between consecutive
 * PortfolioValuation points, neutralising real external flows (completed CASH_IN / CASH_OUT) by days outstanding.
 * The benchmark is the portfolio's `Benchmark`: effective-dated asset-class weights x asset-class index returns for the same
 * sub-periods. Attribution is a single-period Brinson-Fachler by asset class on reconstructed start-of-period holdings.
 * Nothing is ever fabricated: missing inputs give null plus a reason.
 */
@Injectable()
export class PerformanceEngine {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PriceService,
  ) {}

  /** Everything about a portfolio that does not depend on the period (4 parallel queries). */
  async load(portfolioId: string): Promise<PerfBase> {
    const [p, valuations, txns, holdings] = await Promise.all([
      this.prisma.portfolio.findUnique({
        where: { id: portfolioId },
        select: {
          id: true,
          ref: true,
          name: true,
          baseCurrency: true,
          benchmark: true,
          inceptionDate: true,
          status: true,
          benchmarkDef: { select: { id: true, key: true, name: true, currency: true, weights: true, indices: { select: { assetClass: true, asOf: true, level: true } } } },
        },
      }),
      this.prisma.portfolioValuation.findMany({ where: { portfolioId }, orderBy: { asOf: 'asc' }, select: { asOf: true, nav: true, source: true } }),
      this.prisma.investmentTransaction.findMany({
        where: { portfolioId },
        select: {
          type: true,
          side: true,
          quantity: true,
          price: true,
          amount: true,
          tradeDate: true,
          status: true,
          security: { select: { id: true, ticker: true, name: true, assetClass: true, currency: true } },
          reconItem: { select: { status: true } },
        },
      }),
      this.prisma.holding.findMany({
        where: { portfolioId },
        select: { quantity: true, averageCost: true, status: true, security: { select: { id: true, ticker: true, name: true, assetClass: true, currency: true } } },
      }),
    ]);
    if (!p) throw new NotFoundException('Portfolio not found');
    const b = p.benchmarkDef;
    return {
      portfolio: { id: p.id, ref: p.ref, name: p.name, baseCurrency: p.baseCurrency, benchmarkLabel: p.benchmark, inceptionDate: iso(p.inceptionDate), status: p.status },
      points: valuations.map((v) => ({ date: iso(v.asOf), nav: D(v.nav), source: v.source })),
      txns: txns.map((t) => ({
        type: t.type,
        side: t.side,
        quantity: D(t.quantity),
        price: D(t.price),
        amount: D(t.amount),
        tradeDate: iso(t.tradeDate),
        status: t.status,
        security: t.security,
        reconStatus: t.reconItem?.status ?? null,
      })),
      holdings: holdings.map((h) => ({ security: h.security, quantity: D(h.quantity), averageCost: D(h.averageCost), status: h.status })),
      benchmark: b
        ? {
            id: b.id,
            key: b.key,
            name: b.name,
            currency: b.currency,
            weights: b.weights.map((w) => ({ assetClass: w.assetClass, weight: D(w.weightPct).div(100), effectiveFrom: iso(w.effectiveFrom) })),
            lookup: new IndexLookup(b.indices.map((x) => ({ assetClass: x.assetClass, asOf: iso(x.asOf), level: D(x.level) }))),
          }
        : null,
    };
  }

  // ── lean figures for client-facing screens (portal, statements) ──────────────
  /** Completed external flows of a loaded portfolio: CASH_IN positive, CASH_OUT negative. */
  externalFlows(base: PerfBase): ExternalFlow[] {
    return base.txns.filter((t) => t.status === 'COMPLETED' && (t.type === 'CASH_IN' || t.type === 'CASH_OUT')).map((t) => ({ date: t.tradeDate, amount: t.type === 'CASH_IN' ? t.amount : t.amount.neg() }));
  }

  /** Window start / end dates from stored valuation dates: YTD (last point before 1 January, else the first), 1Y, since inception. */
  windows(dates: readonly string[]): ReturnWindows {
    if (dates.length < 2) return { latest: dates[dates.length - 1] ?? null, ytd: null, oneYear: null, sinceInception: null };
    const end = dates[dates.length - 1]!;
    const yearStart = `${end.slice(0, 4)}-01-01`;
    const ytdStart = [...dates].reverse().find((d) => d < yearStart) ?? dates[0]!;
    const yearAgo = `${Number(end.slice(0, 4)) - 1}${end.slice(4)}`;
    const oneYearStart = [...dates].reverse().find((d) => d <= yearAgo) ?? null;
    const w = (start: string | null) => (start && start < end ? { start, end } : null);
    return { latest: end, ytd: w(ytdStart), oneYear: w(oneYearStart), sinceInception: w(dates[0]!) };
  }

  /** Time-weighted return of one point series with its external flows over [start, end] (both must be stored points). */
  chain(points: ValuationPoint[], flows: ExternalFlow[], start: string, end: string): { twr: Dc | null; reason: string | null; subs: SubPeriod[] } {
    const dates = points.map((p) => p.date);
    const si = dates.indexOf(start);
    const ei = dates.indexOf(end);
    if (points.length < 2) return { twr: null, reason: 'Fewer than two valuation points, so no return can be measured yet.', subs: [] };
    if (si < 0 || ei < 0) return { twr: null, reason: `There is no valuation point on ${[si < 0 ? start : null, ei < 0 ? end : null].filter(Boolean).join(' or ')}.`, subs: [] };
    if (ei <= si) return { twr: null, reason: 'The period must end after it starts.', subs: [] };
    const subs = dietzSubPeriods(points, flows).slice(si, ei);
    const twr = linkReturns(subs.map((x) => x.ret));
    return { twr, reason: twr ? null : (subs.find((x) => !x.ret)?.reason ?? 'The return cannot be computed.'), subs };
  }

  /** Time-weighted and benchmark return of one portfolio over a stored-valuation window. Same arithmetic as `analyse`, without its extra reads. */
  quickReturn(base: PerfBase, start: string, end: string): QuickReturn {
    const { twr, reason, subs } = this.chain(base.points, this.externalFlows(base), start, end);
    let benchmark: Dc | null = null;
    if (twr && base.benchmark) {
      const bm = base.benchmark;
      benchmark = linkReturns(subs.map((x) => benchmarkStep(bm.weights, bm.lookup, x.from, x.to).ret));
    }
    return { start, end, twr, benchmark, reason };
  }

  /**
   * One consolidated chain across portfolios: NAV is the sum of each portfolio's latest valuation at or before each date (carry-forward);
   * real CASH_IN / CASH_OUT flows of every portfolio are external flows; a portfolio whose series starts after the first date enters as an
   * inflow of its first NAV on that date (so joining the chain is never counted as a gain).
   */
  consolidate(bases: PerfBase[]): { points: ValuationPoint[]; flows: ExternalFlow[] } {
    const withPoints = bases.filter((b) => b.points.length);
    const dates = Array.from(new Set(withPoints.flatMap((b) => b.points.map((p) => p.date)))).sort();
    const first = dates[0];
    const idx = withPoints.map(() => -1);
    const points: ValuationPoint[] = [];
    for (const d of dates) {
      let nav = ZERO;
      withPoints.forEach((b, i) => {
        while (idx[i]! + 1 < b.points.length && b.points[idx[i]! + 1]!.date <= d) idx[i] = idx[i]! + 1;
        if (idx[i]! >= 0) nav = nav.add(b.points[idx[i]!]!.nav);
      });
      points.push({ date: d, nav, source: 'Consolidated' });
    }
    const flows: ExternalFlow[] = withPoints.flatMap((b) => this.externalFlows(b));
    for (const b of withPoints) {
      const p0 = b.points[0]!;
      if (first && p0.date > first) flows.push({ date: p0.date, amount: p0.nav });
    }
    return { points, flows };
  }

  /**
   * Consolidated time-weighted return over [start, end] plus a benchmark that is the start-NAV-weighted blend of each portfolio's own
   * benchmark return (reported only when every portfolio in the window has one).
   */
  quickConsolidated(bases: PerfBase[], start: string, end: string): QuickReturn {
    const c = this.consolidate(bases);
    const { twr, reason } = this.chain(c.points, c.flows, start, end);
    let benchmark: Dc | null = null;
    if (twr) {
      let wSum = ZERO;
      let acc = ZERO;
      let all = true;
      for (const b of bases) {
        const startPoint = b.points.find((p) => p.date === start) ?? [...b.points].reverse().find((p) => p.date < start);
        if (!startPoint || !b.points.some((p) => p.date === end)) continue; // not part of the window
        const q = b.points.some((p) => p.date === start) ? this.quickReturn(b, start, end) : null;
        if (!q || !q.benchmark) {
          all = false;
          break;
        }
        wSum = wSum.add(startPoint.nav);
        acc = acc.add(startPoint.nav.mul(q.benchmark));
      }
      if (all && wSum.gt(0)) benchmark = acc.div(wSum);
    }
    return { start, end, twr, benchmark, reason };
  }

  /** Cumulative time-weighted index of a series on the first NAV's scale (null once the chain breaks), aligned to `points`. */
  twrIndex(points: ValuationPoint[], flows: ExternalFlow[]): Array<Dc | null> {
    if (!points.length) return [];
    return cumulativeIndex(points[0]!.nav, dietzSubPeriods(points, flows).map((x) => x.ret));
  }

  /** Positions at the close of `asOf`, rebuilt from today's confirmed holdings by reversing completed transactions after it. */
  private reconstruct(base: PerfBase, asOf: string): { positions: Pos[]; issues: string[] } {
    const map = new Map<string, Pos>();
    let cashKey: string | null = null;
    for (const h of base.holdings) {
      if (h.status !== 'CONFIRMED') continue;
      map.set(h.security.id, { securityId: h.security.id, ticker: h.security.ticker, name: h.security.name, assetClass: h.security.assetClass, currency: h.security.currency, qty: h.quantity, avgCost: h.averageCost });
      if (h.security.assetClass === 'CASH' && !cashKey) cashKey = h.security.id;
    }
    if (!cashKey) {
      cashKey = 'CASH';
      map.set(cashKey, { securityId: cashKey, ticker: `CASH-${base.portfolio.baseCurrency}`, name: `${base.portfolio.baseCurrency} cash`, assetClass: 'CASH', currency: base.portfolio.baseCurrency, qty: ZERO, avgCost: D(1) });
    }
    const cash = map.get(cashKey)!;
    for (const t of base.txns) {
      if (t.status !== 'COMPLETED' || t.tradeDate <= asOf) continue;
      if (t.type === 'TRADE') {
        if (!t.security) continue;
        let pos = map.get(t.security.id);
        if (!pos) {
          pos = { securityId: t.security.id, ticker: t.security.ticker, name: t.security.name, assetClass: t.security.assetClass, currency: t.security.currency, qty: ZERO, avgCost: t.price };
          map.set(t.security.id, pos);
        }
        if (t.side === 'BUY') {
          pos.qty = pos.qty.sub(t.quantity);
          cash.qty = cash.qty.add(t.amount);
        } else {
          pos.qty = pos.qty.add(t.quantity);
          cash.qty = cash.qty.sub(t.amount);
        }
      } else if (t.type === 'CASH_IN' || t.type === 'DIVIDEND') cash.qty = cash.qty.sub(t.amount);
      else cash.qty = cash.qty.add(t.amount); // CASH_OUT, FEE
    }
    const issues: string[] = [];
    for (const p of map.values()) if (p.qty.isNegative()) issues.push(`${p.ticker}: the reconstructed quantity at ${asOf} would be negative (${p.qty.toString()})`);
    return { positions: Array.from(map.values()).filter((p) => !p.qty.isZero()), issues };
  }

  /** Returns, benchmark, attribution and governance checks for [start, end] (both should be stored valuation dates). */
  async analyse(base: PerfBase, start: string, end: string): Promise<Analysis> {
    const pts = base.points;
    const dates = pts.map((p) => p.date);
    const si = dates.indexOf(start);
    const ei = dates.indexOf(end);
    const hasStart = si >= 0;
    const hasEnd = ei >= 0;
    const validWindow = hasStart && hasEnd && ei > si;
    const nearest = (d: string): string | null => (dates.length ? dates.reduce((a, b) => (Math.abs(daysBetween(d, b)) < Math.abs(daysBetween(d, a)) ? b : a)) : null);

    /* ── whole-history chain (series, rolling statistics) ── */
    const extFlows: ExternalFlow[] = base.txns.filter((t) => t.status === 'COMPLETED' && (t.type === 'CASH_IN' || t.type === 'CASH_OUT')).map((t) => ({ date: t.tradeDate, amount: t.type === 'CASH_IN' ? t.amount : t.amount.neg() }));
    const subs: SubPeriod[] = dietzSubPeriods(pts, extFlows);
    const bm = base.benchmark;
    const benchSteps = bm ? subs.map((s) => benchmarkStep(bm.weights, bm.lookup, s.from, s.to)) : null;

    const nav0 = pts[0]?.nav ?? ZERO;
    const twrIdx = pts.length ? cumulativeIndex(nav0, subs.map((s) => s.ret)) : [];
    const benchIdx: Array<Dc | null> = pts.map(() => null);
    if (benchSteps) {
      let cur: Dc | null = null;
      let started = false;
      for (let k = 0; k < benchSteps.length; k++) {
        const step = benchSteps[k]!.ret;
        if (!started) {
          if (!step || !twrIdx[k]) continue;
          started = true;
          cur = twrIdx[k]!; // anchor on the portfolio's own index where the benchmark chain begins
          benchIdx[k] = cur;
        }
        cur = cur && step ? cur.mul(D(1).add(step)) : null;
        benchIdx[k + 1] = cur;
      }
    }
    const series: SeriesPoint[] = pts.map((p, k) => ({
      date: p.date,
      value: p.nav.toDecimalPlaces(2).toNumber(),
      nav: p.nav.toDecimalPlaces(2).toNumber(),
      twr: twrIdx[k] ? twrIdx[k]!.toDecimalPlaces(2).toNumber() : null,
      benchmark: benchIdx[k] ? benchIdx[k]!.toDecimalPlaces(2).toNumber() : null,
      flow: k === 0 ? 0 : subs[k - 1]!.netFlow.toDecimalPlaces(2).toNumber(),
    }));

    const rollingActive: number[] = [];
    if (benchSteps) {
      for (let k = subs.length - 1; k >= 0 && rollingActive.length < 12; k--) {
        const s = subs[k]!;
        const b = benchSteps[k]!.ret;
        if (s.ret && b && s.days >= 20 && s.days <= 40) rollingActive.push(s.ret.sub(b).toNumber());
      }
    }
    const rolling = activeStats(rollingActive);

    /* ── window figures ── */
    const wSubs = validWindow ? subs.slice(si, ei) : [];
    const wBench = validWindow && benchSteps ? benchSteps.slice(si, ei) : [];
    const twrFrac = validWindow ? linkReturns(wSubs.map((s) => s.ret)) : null;
    let twrReason: string | null = null;
    if (pts.length < 2) twrReason = 'The portfolio has fewer than two valuation points, so no return can be measured yet.';
    else if (!validWindow) twrReason = !hasStart || !hasEnd ? `There is no valuation point on ${[!hasStart ? start : null, !hasEnd ? end : null].filter(Boolean).join(' or ')}.` : 'The period must end after it starts.';
    else if (!twrFrac) twrReason = wSubs.find((s) => !s.ret)?.reason ?? 'The return cannot be computed.';
    const simplePct = validWindow && pts[si]!.nav.gt(0) ? toPct(pts[ei]!.nav.div(pts[si]!.nav).sub(1), 4) : null;

    let benchFrac: Dc | null = null;
    let benchReason: string | null = null;
    let startStale: number | null = null;
    let endStale: number | null = null;
    if (!bm) benchReason = 'No benchmark is assigned to this portfolio.';
    else if (!validWindow) benchReason = 'There is no valid period to measure.';
    else {
      benchFrac = linkReturns(wBench.map((b) => b.ret));
      if (!benchFrac) benchReason = wBench.find((b) => !b.ret)?.reason ?? 'The benchmark return cannot be computed.';
      const w0 = weightsAt(bm.weights, start);
      if (w0) {
        const sS: number[] = [];
        const eS: number[] = [];
        for (const cls of w0.weights.keys()) {
          const a = bm.lookup.at(cls, start);
          const b = bm.lookup.at(cls, end);
          if (a) sS.push(a.staleDays);
          if (b) eS.push(b.staleDays);
        }
        if (sS.length === w0.weights.size) startStale = Math.max(0, ...sS);
        if (eS.length === w0.weights.size) endStale = Math.max(0, ...eS);
      }
    }
    const activeFrac = twrFrac && benchFrac ? twrFrac.sub(benchFrac) : null;

    /* ── holdings at the period ends and price lookups ── */
    const startRec = validWindow ? this.reconstruct(base, start) : null;
    const endRec = validWindow ? this.reconstruct(base, end) : null;
    const priced = (r: { positions: Pos[] } | null) => (r ? r.positions.filter((p) => p.assetClass !== 'CASH' && p.qty.gt(0)).map((p) => p.securityId) : []);
    const ids0 = priced(startRec);
    const idsAll = Array.from(new Set([...ids0, ...priced(endRec)]));

    const [closes0, closes1, exceptions, dayEnd] = await Promise.all([
      validWindow && ids0.length ? this.prices.closesAtOrBefore(ids0, start) : Promise.resolve(new Map<string, { date: string; close: string; source: string }>()),
      validWindow && idsAll.length ? this.prices.closesAtOrBefore(idsAll, end) : Promise.resolve(new Map<string, { date: string; close: string; source: string }>()),
      this.prisma.reconciliationException.findMany({ where: { status: 'OPEN', item: { portfolioId: base.portfolio.id } }, select: { item: { select: { batch: { select: { businessDate: true } } } } } }),
      this.prisma.reconciliationItem.findFirst({
        where: { portfolioId: base.portfolio.id, kind: 'DAY_END' },
        orderBy: { batch: { businessDate: 'desc' } },
        select: { status: true, batch: { select: { ref: true, businessDate: true } }, exceptions: { where: { status: 'OPEN' }, select: { id: true } } },
      }),
    ]);

    /* ── attribution (Brinson-Fachler, buy-and-hold, asset-class level) ── */
    const attribution = this.attribute({ base, start, end, validWindow, twrFrac, twrReason, benchFrac, benchReason, activeFrac, startRec, closes0, closes1, navAtStart: validWindow ? pts[si]!.nav : null });

    /* ── governance checks ── */
    const inWin = (d: string) => d > start && d <= end;
    const winTx = validWindow ? base.txns.filter((t) => inWin(t.tradeDate)) : [];
    const ext = winTx.filter((t) => t.type === 'CASH_IN' || t.type === 'CASH_OUT');
    const extDone = ext.filter((t) => t.status === 'COMPLETED');
    const sumOf = (rows: TxnRow[]) => rows.reduce((a, t) => a.add(t.amount), ZERO);
    const fees = winTx.filter((t) => t.type === 'FEE' && t.status === 'COMPLETED');
    const divs = winTx.filter((t) => t.type === 'DIVIDEND' && t.status === 'COMPLETED');
    const stale: Array<{ ticker: string; date: string | null; days: number | null }> = [];
    let unpriced = 0;
    let checked = 0;
    for (const p of endRec?.positions ?? []) {
      if (p.assetClass === 'CASH' || !p.qty.gt(0)) continue;
      checked += 1;
      const c = closes1.get(p.securityId);
      if (!c) {
        unpriced += 1;
        stale.push({ ticker: p.ticker, date: null, days: null });
      } else {
        const days = daysBetween(c.date, end);
        if (days > STALE_PRICE_DAYS) stale.push({ ticker: p.ticker, date: c.date, days });
      }
    }
    const window = validWindow ? pts.filter((p) => p.date >= start && p.date <= end) : [];
    const checks = buildChecks({
      currency: base.portfolio.baseCurrency,
      start,
      end,
      window: { valid: validWindow, points: window.length, hasStart, hasEnd, seeded: window.filter((p) => p.source === 'Seed').length, longestSubPeriodDays: Math.max(0, ...wSubs.map((s) => s.days)), nearestStart: hasStart ? null : nearest(start), nearestEnd: hasEnd ? null : nearest(end) },
      holdings: { total: base.holdings.length, confirmed: base.holdings.filter((h) => h.status === 'CONFIRMED').length },
      openExceptions: exceptions.map((e) => ({ date: iso(e.item.batch.businessDate) })),
      dayEnd: dayEnd ? { ref: dayEnd.batch.ref, date: iso(dayEnd.batch.businessDate), status: dayEnd.status, open: dayEnd.exceptions.length } : null,
      flows: {
        externalCount: extDone.length,
        externalNet: extDone.reduce((a, t) => a.add(t.type === 'CASH_IN' ? t.amount : t.amount.neg()), ZERO),
        externalPending: ext.filter((t) => t.status === 'PENDING').length,
        feeCount: fees.length,
        feeTotal: sumOf(fees),
        dividendCount: divs.length,
        dividendTotal: sumOf(divs),
        pendingTrades: winTx.filter((t) => t.type === 'TRADE' && t.status === 'PENDING').length,
        unreconciledTrades: winTx.filter((t) => t.type === 'TRADE' && t.status === 'COMPLETED' && t.reconStatus !== null && t.reconStatus !== 'MATCHED' && t.reconStatus !== 'RESOLVED').length,
      },
      freshness: { checked, stale, unpriced },
      benchmark: {
        assigned: bm ? { key: bm.key, name: bm.name } : null,
        startStale,
        endStale,
        reason: bm && validWindow && benchReason ? benchReason : null,
        latestIndexDate: bm ? (Array.from(new Set(bm.weights.map((w) => w.assetClass))).map((c) => bm.lookup.latest(c)).filter((x): x is string => !!x).sort().pop() ?? null) : null,
      },
    });

    return {
      window: validWindow ? { start, end, points: window.length } : null,
      windowIssue: validWindow ? null : twrReason,
      twr: {
        fraction: twrFrac,
        pct: toPct(twrFrac, 4),
        reason: twrReason,
        simplePct,
        subPeriods: wSubs.map((s, k) => ({
          from: s.from,
          to: s.to,
          days: s.days,
          startNav: s.startNav.toFixed(2),
          endNav: s.endNav.toFixed(2),
          netFlow: s.netFlow.toFixed(2),
          weightedFlow: s.weightedFlow.toFixed(2),
          returnPct: toPct(s.ret, 4),
          benchmarkPct: toPct(wBench[k]?.ret, 4),
          reason: s.reason,
        })),
      },
      benchmark: { assigned: bm ? { id: bm.id, key: bm.key, name: bm.name } : null, fraction: benchFrac, pct: toPct(benchFrac, 4), reason: benchFrac ? null : benchReason, startStaleDays: startStale, endStaleDays: endStale },
      activePct: toPct(activeFrac, 4),
      activeFraction: activeFrac,
      rolling,
      series,
      attribution,
      checks,
    };
  }

  /** Brinson-Fachler by asset class on reconstructed start-of-period holdings (single period, buy-and-hold, price return). */
  private attribute(a: {
    base: PerfBase;
    start: string;
    end: string;
    validWindow: boolean;
    twrFrac: Dc | null;
    twrReason: string | null;
    benchFrac: Dc | null;
    benchReason: string | null;
    activeFrac: Dc | null;
    startRec: { positions: Pos[]; issues: string[] } | null;
    closes0: Map<string, { date: string; close: string; source: string }>;
    closes1: Map<string, { date: string; close: string; source: string }>;
    navAtStart: Dc | null;
  }): AttributionOut {
    const cur = a.base.portfolio.baseCurrency;
    const bm = a.base.benchmark;
    if (!a.validWindow) return UNAVAILABLE('There is no valid period to attribute.');
    if (!a.twrFrac) return UNAVAILABLE(a.twrReason ?? 'The return cannot be computed for this period.');
    if (!bm) return UNAVAILABLE('This portfolio has no benchmark assigned, so there is no active return to attribute.');
    if (!a.benchFrac || !a.activeFrac) return UNAVAILABLE(`The benchmark return is not available: ${a.benchReason ?? 'index data is missing'}`);
    const rec = a.startRec;
    if (!rec) return UNAVAILABLE('Start-of-period holdings are not available.');
    if (rec.issues.length) return UNAVAILABLE(`Start-of-period holdings could not be reconstructed from the transaction history: ${rec.issues.slice(0, 2).join('; ')}.`);

    // value each start position at the start and end dates (closest close on or before; average cost when there is none)
    interface Val {
      pos: Pos;
      p0: Dc;
      p1: Dc;
      measured: boolean;
      fallback: string | null;
    }
    const vals: Val[] = [];
    for (const pos of rec.positions) {
      if (!pos.qty.gt(0)) continue;
      if (pos.assetClass === 'CASH') {
        vals.push({ pos, p0: D(1), p1: D(1), measured: true, fallback: null });
        continue;
      }
      const c0 = a.closes0.get(pos.securityId);
      const c1 = a.closes1.get(pos.securityId);
      const p0 = c0 ? D(c0.close) : pos.avgCost;
      const p1 = c1 ? D(c1.close) : pos.avgCost;
      const notes = [!c0 ? 'start' : null, !c1 ? 'end' : null].filter(Boolean).join(' and ');
      vals.push({ pos, p0, p1, measured: !!c0 && !!c1, fallback: notes ? `${pos.ticker} valued at average cost at the ${notes}` : null });
    }
    const total0 = vals.reduce((x, v) => x.add(v.pos.qty.mul(v.p0)), ZERO);
    if (!total0.gt(0)) return UNAVAILABLE('The reconstructed start-of-period portfolio value is not positive.');
    const nonCash = vals.filter((v) => v.pos.assetClass !== 'CASH');
    const nonCash0 = nonCash.reduce((x, v) => x.add(v.pos.qty.mul(v.p0)), ZERO);
    const measured0 = nonCash.filter((v) => v.measured).reduce((x, v) => x.add(v.pos.qty.mul(v.p0)), ZERO);
    const coverage = nonCash0.gt(0) ? measured0.div(nonCash0).toNumber() : 1;
    if (nonCash0.gt(0) && coverage < MIN_PRICE_COVERAGE) {
      return UNAVAILABLE(`Only ${Math.round(coverage * 100)}% of the start-of-period non-cash value has price history at both period ends (minimum ${Math.round(MIN_PRICE_COVERAGE * 100)}%), so a buy-and-hold attribution would not be meaningful.`);
    }

    // portfolio side by asset class
    const cls = new Map<string, { mv0: Dc; mv1: Dc }>();
    for (const v of vals) {
      const e = cls.get(v.pos.assetClass) ?? { mv0: ZERO, mv1: ZERO };
      e.mv0 = e.mv0.add(v.pos.qty.mul(v.p0));
      e.mv1 = e.mv1.add(v.pos.qty.mul(v.p1));
      cls.set(v.pos.assetClass, e);
    }
    const total1 = Array.from(cls.values()).reduce((x, e) => x.add(e.mv1), ZERO);

    // benchmark side: weights in force at the start, buy-and-hold over the whole period
    const w0 = weightsAt(bm.weights, a.start);
    if (!w0) return UNAVAILABLE(`The benchmark has no weights in force on ${a.start}.`);
    const rbClass = new Map<string, Dc>();
    let rbTotal = ZERO;
    for (const [c, w] of w0.weights) {
      const r = classReturn(bm.lookup, c, a.start, a.end);
      if (!r.ret) return UNAVAILABLE(r.reason ?? `The ${c} index return is not available.`);
      rbClass.set(c, r.ret);
      rbTotal = rbTotal.add(w.mul(r.ret));
    }

    const keys = Array.from(new Set([...cls.keys(), ...w0.weights.keys()]));
    const inputs = keys.map((k) => {
      const e = cls.get(k);
      const held = !!e && e.mv0.gt(0);
      const wb = w0.weights.get(k) ?? ZERO;
      const rb = rbClass.get(k) ?? rbTotal; // class outside the benchmark: neutral reference, so no allocation or selection effect
      const rp = held ? e!.mv1.div(e!.mv0).sub(1) : rb; // class not held: no selection decision to measure
      return { key: k, wp: held ? e!.mv0.div(total0) : ZERO, rp, wb, rb, held, inBench: rbClass.has(k) };
    });
    const eff = brinsonFachler(inputs, rbTotal);
    const sumA = eff.reduce((x, r) => x.add(r.allocation), ZERO);
    const sumS = eff.reduce((x, r) => x.add(r.selection), ZERO);
    const sumI = eff.reduce((x, r) => x.add(r.interaction), ZERO);
    const residual = a.activeFrac.sub(sumA).sub(sumS).sub(sumI);
    const rpTotal = total1.div(total0).sub(1);

    const bps = (v: Dc): number => v.mul(10000).toNumber();
    const rows: AttributionRowOut[] = eff
      .map((r, i) => {
        const input = inputs[i]!;
        const e = cls.get(r.key);
        return {
          key: r.key,
          label: labelOf(r.key),
          avgWeight: r1(r.wp.mul(100).toNumber()),
          endWeight: e && total1.gt(0) ? r1(e.mv1.div(total1).mul(100).toNumber()) : 0,
          benchmarkWeight: r1(r.wb.mul(100).toNumber()),
          portfolioReturn: input.held ? r2(r.rp.mul(100).toNumber()) : null,
          benchmarkReturn: input.inBench ? r2(r.rb.mul(100).toNumber()) : null,
          allocation: r1(bps(r.allocation)),
          selection: r1(bps(r.selection)),
          interaction: r1(bps(r.interaction)),
          totalActive: r1(bps(r.allocation.add(r.selection).add(r.interaction))),
        };
      })
      .sort((x, y) => y.avgWeight - x.avgWeight || y.benchmarkWeight - x.benchmarkWeight);

    // largest single-position price contribution (weight at start x price return), measured positions only
    let largest: { text: string; note: string } | null = null;
    let best: { ticker: string; c: number } | null = null;
    for (const v of nonCash) {
      if (!v.measured || !v.p0.gt(0)) continue;
      const c = v.pos.qty.mul(v.p0).div(total0).mul(v.p1.div(v.p0).sub(1)).mul(10000).toNumber();
      if (!best || Math.abs(c) > Math.abs(best.c)) best = { ticker: v.pos.ticker, c };
    }
    if (best) {
      const n = Math.round(Math.abs(best.c));
      largest = {
        text: `${best.ticker} ${best.c >= 0 ? 'added' : 'detracted'} ${best.c >= 0 ? '+' : '−'}${n} bps`,
        note: 'Price-return contribution of the position held at the start of the period (start weight x price return). Not linked to an investment-committee decision: the decision log is outside the MVP.',
      };
    }

    const nonBase = rec.positions.filter((p) => p.assetClass !== 'CASH' && p.currency !== cur);
    const currencyNote = nonBase.length
      ? `${nonBase.length} position${nonBase.length === 1 ? ' is' : 's are'} priced in a currency other than ${cur}. FX rate history is not stored, so the currency effect is not separated and remains inside selection.`
      : `All start-of-period holdings are in ${cur}; there is no currency effect to separate.`;
    const navAtStart = a.navAtStart ?? ZERO;
    return {
      available: true,
      reason: null,
      rows,
      other: { label: 'Trading / implementation and flows', total: r1(bps(residual)) },
      total: r1(bps(a.activeFrac)),
      bridge: {
        components: [
          { key: 'selection', label: 'Security selection', value: r2(sumS.mul(100).toNumber()) },
          { key: 'allocation', label: 'Asset allocation', value: r2(sumA.mul(100).toNumber()) },
          { key: 'interaction', label: 'Interaction', value: r2(sumI.mul(100).toNumber()) },
          { key: 'currency', label: 'Currency', value: 0, note: currencyNote },
          { key: 'trading', label: 'Trading / implementation and flows', value: r2(residual.mul(100).toNumber()), note: 'Residual: active return not explained by the buy-and-hold asset-class effects (trading, flows, income, benchmark rebalancing, valuation-source differences).' },
        ],
        total: r2(a.activeFrac.mul(100).toNumber()),
        largest,
      },
      details: {
        buyAndHold: { portfolio: r2(rpTotal.mul(100).toNumber()), benchmark: r2(rbTotal.mul(100).toNumber()) },
        reconstruction: {
          startValue: total0.toFixed(2),
          navAtStart: navAtStart.toFixed(2),
          differencePct: navAtStart.gt(0) ? r2(total0.div(navAtStart).sub(1).mul(100).toNumber()) : null,
          issues: [],
        },
        pricing: { coveragePct: Math.round(coverage * 1000) / 10, fallbacks: vals.map((v) => v.fallback).filter((x): x is string => !!x) },
        currencyNote,
      },
    };
  }
}
