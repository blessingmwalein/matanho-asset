import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ASSET_CLASS_LABELS, type AssetClass } from '@nexus/shared';
import { D, sum, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { buildSeries, type SeriesPoint } from '../portfolios/valuation';
import { hashSeed, indicative, seeded, type Indicative } from './sample-data';

export const PERF_PERIODS = ['1M', '3M', 'YTD', '1Y'] as const;
export type PerfPeriod = (typeof PERF_PERIODS)[number];

export const performanceQuerySchema = z.object({
  portfolioId: z.string().trim().min(1).optional(),
  period: z.enum(PERF_PERIODS).default('YTD'),
});
export type PerformanceQuery = z.infer<typeof performanceQuerySchema>;

const STALE_PRICE_DAYS = 7;

interface AttributionRow {
  key: string;
  label: string;
  avgWeight: number;
  benchmarkWeight: number;
  allocation: number;
  selection: number | null;
  interaction: number | null;
  totalActive: number;
}

/** Same window rule as the shared web chart helper (`sliceForPeriod`) so server KPIs match the chart. */
function sliceWindow(points: SeriesPoint[], period: PerfPeriod): SeriesPoint[] {
  if (points.length < 2) return points;
  const last = new Date(points[points.length - 1]!.date);
  const start = new Date(last);
  if (period === 'YTD') start.setUTCMonth(0, 1);
  else start.setUTCMonth(start.getUTCMonth() - { '1M': 1, '3M': 3, '1Y': 12 }[period]);
  const sliced = points.filter((p) => new Date(p.date) >= start);
  return sliced.length > 1 ? sliced : points.slice(-2);
}

const pct = (a: number, b: number): number => (b ? (a / b - 1) * 100 : 0);
const r2 = (n: number): number => Math.round(n * 100) / 100;
const r1 = (n: number): number => Math.round(n * 10) / 10;

/** Monthly simple returns and active returns over the trailing 12 returns (rolling 12m). */
function rollingStats(points: SeriesPoint[]) {
  const w = points.slice(-13);
  const active: number[] = [];
  for (let i = 1; i < w.length; i++) {
    const p0 = w[i - 1]!;
    const p1 = w[i]!;
    if (!p0.value || p0.benchmark == null || p1.benchmark == null || !p0.benchmark) continue;
    active.push(p1.value / p0.value - p1.benchmark / p0.benchmark);
  }
  if (active.length < 3) return { trackingError: null as number | null, informationRatio: null as number | null, observations: active.length };
  const mean = active.reduce((a, b) => a + b, 0) / active.length;
  const sd = Math.sqrt(active.reduce((a, b) => a + (b - mean) ** 2, 0) / (active.length - 1));
  const te = sd * Math.sqrt(12) * 100;
  return { trackingError: te, informationRatio: sd > 0 ? (mean / sd) * Math.sqrt(12) : null, observations: active.length };
}

/** Zero-sum deterministic noise around `base` shares so signs mix while the total stays exact. */
function spread(total: number, weights: number[], rnd: () => number, noise: number): number[] {
  const wsum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map((w) => (total * w) / wsum);
  const jitter = weights.map(() => (rnd() - 0.5) * 2 * Math.abs(total) * noise);
  const mean = jitter.reduce((a, b) => a + b, 0) / (jitter.length || 1);
  return raw.map((v, i) => v + jitter[i]! - mean);
}

@Injectable()
export class PerformanceInsightsService {
  constructor(protected readonly prisma: PrismaService) {}

  async performance(q: PerformanceQuery) {
    const today = todayUtc();

    /* ── REAL: portfolio picker (largest first) ───────────────────────────── */
    const [portfolios, valueGroups] = await Promise.all([
      this.prisma.portfolio.findMany({ where: { status: 'ACTIVE' }, select: { id: true, ref: true, name: true, benchmark: true, baseCurrency: true, inceptionDate: true } }),
      this.prisma.holding.groupBy({ by: ['portfolioId'], where: { status: 'CONFIRMED' }, _sum: { marketValue: true } }),
    ]);
    const valueOf = new Map(valueGroups.map((g) => [g.portfolioId, D(g._sum.marketValue)]));
    const ranked = portfolios
      .map((p) => ({ ...p, nav: valueOf.get(p.id) ?? D(0) }))
      .sort((a, b) => b.nav.comparedTo(a.nav) || a.ref.localeCompare(b.ref));
    if (!ranked.length) return { empty: true as const, portfolios: [] };

    const selected = q.portfolioId ? ranked.find((p) => p.id === q.portfolioId) : ranked[0];
    if (!selected) throw new NotFoundException('Portfolio not found');

    const [valuations, holdings, openExceptions, dayEnd] = await Promise.all([
      this.prisma.portfolioValuation.findMany({ where: { portfolioId: selected.id }, orderBy: { asOf: 'asc' } }),
      this.prisma.holding.findMany({
        where: { portfolioId: selected.id },
        select: { status: true, marketValue: true, valuationDate: true, priceSource: true, security: { select: { ticker: true, name: true, assetClass: true } } },
      }),
      this.prisma.reconciliationException.count({ where: { status: 'OPEN', item: { portfolioId: selected.id } } }),
      this.prisma.reconciliationItem.findFirst({
        where: { portfolioId: selected.id, kind: 'DAY_END' },
        orderBy: { batch: { businessDate: 'desc' } },
        select: { status: true, batch: { select: { ref: true, businessDate: true } }, exceptions: { where: { status: 'OPEN' }, select: { type: true } } },
      }),
    ]);

    /* ── REAL: returns from the simplified valuation series ───────────────── */
    const series = buildSeries(valuations);
    const window = sliceWindow(series, q.period);
    const first = window[0];
    const last = window[window.length - 1];
    const hasBenchmark = !!first && !!last && first.benchmark != null && last.benchmark != null && first.benchmark !== 0;
    const portfolioReturn = first && last && window.length > 1 ? pct(last.value, first.value) : null;
    const benchmarkReturn = hasBenchmark && window.length > 1 ? pct(last!.benchmark!, first!.benchmark!) : null;
    const active = portfolioReturn !== null && benchmarkReturn !== null ? portfolioReturn - benchmarkReturn : null;
    const roll = rollingStats(series);

    /* ── REAL: weights by asset class (current confirmed holdings) ─────────── */
    const confirmed = holdings.filter((h) => h.status === 'CONFIRMED');
    const total = sum(confirmed.map((h) => h.marketValue));
    const byClass = new Map<string, Prisma.Decimal>();
    for (const h of confirmed) byClass.set(h.security.assetClass, (byClass.get(h.security.assetClass) ?? D(0)).add(D(h.marketValue)));
    const segments = Array.from(byClass.entries())
      .filter(([, v]) => v.gt(0))
      .map(([key, v]) => ({ key, label: ASSET_CLASS_LABELS[key as AssetClass] ?? key, weight: total.isZero() ? 0 : v.div(total).mul(100).toNumber() }))
      .sort((a, b) => b.weight - a.weight);
    const topHolding = confirmed
      .filter((h) => h.security.assetClass !== 'CASH')
      .sort((a, b) => D(b.marketValue).comparedTo(D(a.marketValue)))[0];

    /* ── INDICATIVE: active-return bridge and Brinson table (reconcile to the real active return) ── */
    let bridge: Indicative<{ components: Array<{ key: string; label: string; value: number }>; total: number; largest: { text: string; note: string } | null }> | null = null;
    let attribution: Indicative<{ rows: AttributionRow[]; other: { label: string; total: number }; total: number }> | null = null;
    if (active !== null) {
      const rnd = seeded(hashSeed(`attribution:${selected.id}`));
      const A = r2(active);
      const sel = r2(A * (0.62 + rnd() * 0.08));
      const alloc = r2(A * (0.3 + rnd() * 0.06));
      const ccy = r2(A * (0.16 + rnd() * 0.04));
      const trading = r2(A - sel - alloc - ccy); // remainder: negative share of a positive active return, exact sum
      const contribution = sel * 0.38;
      bridge = indicative({
        components: [
          { key: 'selection', label: 'Security selection', value: sel },
          { key: 'allocation', label: 'Asset allocation', value: alloc },
          { key: 'currency', label: 'Currency', value: ccy },
          { key: 'trading', label: 'Trading / implementation', value: trading },
        ],
        total: A,
        largest: topHolding
          ? {
              text: `${topHolding.security.ticker} ${contribution >= 0 ? 'overweight' : 'position'} · ${contribution >= 0 ? '+' : '−'}${Math.round(Math.abs(contribution) * 100)} bps`,
              note: 'Indicative split: not linked to a recorded investment-committee decision (the decision log is outside the MVP).',
            }
          : null,
      });

      // Brinson: benchmark weights are a deterministic tilt of the real weights
      const rawBm = segments.map((s) => Math.max(0.5, s.weight + (rnd() - 0.5) * 2 * Math.min(4, s.weight * 0.25 + 1)));
      const bmSum = rawBm.reduce((a, b) => a + b, 0) || 1;
      const bm = rawBm.map((v) => r1((v / bmSum) * 100));
      const nonCashIdx = segments.map((s, i) => (s.key === 'CASH' ? -1 : i)).filter((i) => i >= 0);
      const allocBps = spread(alloc, segments.map((s) => s.weight * (0.5 + rnd())), rnd, 0.8).map((v) => v * 100);
      const selW = nonCashIdx.map((i) => segments[i]!.weight * (0.5 + rnd()));
      const selVals = spread(sel, selW, rnd, 0.5).map((v) => v * 100);
      const inter = nonCashIdx.map(() => (rnd() - 0.5) * Math.abs(A) * 6);
      const interMean = inter.reduce((a, b) => a + b, 0) / (inter.length || 1);
      const interactionVals = inter.map((v) => v - interMean);
      const rows: AttributionRow[] = segments.map((s, i) => {
        const k = nonCashIdx.indexOf(i);
        const selection = k >= 0 ? r1(selVals[k]!) : null;
        const interaction = k >= 0 ? r1(interactionVals[k]!) : null;
        const allocation = r1(allocBps[i]!);
        return {
          key: s.key,
          label: s.label,
          avgWeight: r1(s.weight), // REAL (current confirmed holdings; the MVP keeps no historical position snapshots)
          benchmarkWeight: bm[i]!, // INDICATIVE
          allocation,
          selection,
          interaction,
          totalActive: r1(allocation + (selection ?? 0) + (interaction ?? 0)),
        };
      });
      const otherBps = r1((ccy + trading) * 100);
      attribution = indicative({
        rows,
        other: { label: 'Currency and implementation', total: otherBps },
        total: r1(A * 100),
      });
    }

    /* ── REAL governance checks (+ two indicative controls) ─────────────────── */
    const staleCut = new Date(today.getTime() - STALE_PRICE_DAYS * 86400000);
    const stale = holdings.filter((h) => h.valuationDate < staleCut).length;
    const noSource = holdings.filter((h) => !h.priceSource).length;
    const latestPrice = holdings.reduce<Date | null>((a, h) => (!a || h.valuationDate > a ? h.valuationDate : a), null);
    const cashState = !dayEnd
      ? { state: 'warn' as const, detail: 'No custodian day-end statement has been reconciled for this portfolio yet.' }
      : (dayEnd.status === 'MATCHED' || dayEnd.status === 'RESOLVED') && dayEnd.exceptions.length === 0
        ? { state: 'ok' as const, detail: `Day-end ${toISODate(dayEnd.batch.businessDate)} (${dayEnd.batch.ref}) reconciled to the custodian.` }
        : { state: 'warn' as const, detail: `Day-end ${toISODate(dayEnd.batch.businessDate)}: ${dayEnd.status.toLowerCase().replace('_', ' ')}, ${dayEnd.exceptions.length} open exception${dayEnd.exceptions.length === 1 ? '' : 's'}.` };
    const iborOk = openExceptions === 0 && holdings.length > 0 && confirmed.length === holdings.length;
    const items = [
      {
        key: 'ibor',
        label: 'IBOR positions reconciled',
        detail: `${confirmed.length} / ${holdings.length} positions confirmed · ${openExceptions} open reconciliation exception${openExceptions === 1 ? '' : 's'}.`,
        state: iborOk ? ('ok' as const) : ('warn' as const),
        indicative: false as const,
      },
      { key: 'cash', label: 'Cash reconciled', detail: cashState.detail, state: cashState.state, indicative: false as const },
      {
        key: 'valuation',
        label: 'Valuation sources approved',
        detail: stale || noSource ? `${stale} position${stale === 1 ? '' : 's'} priced over ${STALE_PRICE_DAYS} days ago${noSource ? `, ${noSource} without a price source` : ''}.` : `All positions priced within ${STALE_PRICE_DAYS} days${latestPrice ? ` (latest ${toISODate(latestPrice)})` : ''} with a recorded source.`,
        state: stale || noSource ? ('warn' as const) : ('ok' as const),
        indicative: false as const,
      },
      indicative({ key: 'composite', label: 'Composite membership review', detail: 'One new mandate requires independent confirmation.', state: 'warn' as const }),
      indicative({ key: 'fees', label: 'Fees and flows validated', detail: 'Net-return inputs agree to accounting control totals.', state: 'ok' as const }),
    ];
    const pending = items.filter((i) => i.state === 'warn').length;

    return {
      empty: false as const,
      asOf: last?.date ?? toISODate(today),
      period: q.period,
      portfolios: ranked.map((p) => ({ id: p.id, ref: p.ref, name: p.name, nav: p.nav.toFixed(2) })),
      portfolio: {
        id: selected.id,
        ref: selected.ref,
        name: selected.name,
        benchmark: selected.benchmark,
        baseCurrency: selected.baseCurrency,
        nav: selected.nav.toFixed(2),
        inceptionDate: toISODate(selected.inceptionDate),
      },
      range: { from: first?.date ?? null, to: last?.date ?? null, points: window.length },
      basis: 'Simple return (MVP)',
      state: 'Provisional',
      series,
      kpis: {
        portfolioReturn: portfolioReturn === null ? null : r2(portfolioReturn),
        benchmarkReturn: benchmarkReturn === null ? null : r2(benchmarkReturn),
        activeReturn: active === null ? null : r2(active),
        trackingError: roll.trackingError === null ? null : r2(roll.trackingError),
        informationRatio: roll.informationRatio === null ? null : r2(roll.informationRatio),
        rollingObservations: roll.observations,
        pending,
      },
      bridge,
      attribution,
      governance: { items, pending },
    };
  }
}
