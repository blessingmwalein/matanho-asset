import { Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { D, toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PerformanceEngine } from '../performance/performance.engine';

export const PERF_PERIODS = ['1M', '3M', 'YTD', '1Y'] as const;
export type PerfPeriod = (typeof PERF_PERIODS)[number];

export const performanceQuerySchema = z.object({
  portfolioId: z.string().trim().min(1).optional(),
  period: z.enum(PERF_PERIODS).default('YTD'),
});
export type PerformanceQuery = z.infer<typeof performanceQuerySchema>;

const r2 = (n: number | null): number | null => (n === null ? null : Math.round(n * 100) / 100);

/**
 * Same window rule as the shared web chart helper (`sliceForPeriod`) so server KPIs match the chart: points on or after the
 * nominal window start (YTD = 1 January of the latest point's year), or the last two points when fewer fall inside it.
 */
function windowOf(dates: string[], period: PerfPeriod): { start: string; end: string } | null {
  if (dates.length < 2) return null;
  const last = new Date(dates[dates.length - 1]!);
  const start = new Date(last);
  if (period === 'YTD') start.setUTCMonth(0, 1);
  else start.setUTCMonth(start.getUTCMonth() - { '1M': 1, '3M': 3, '1Y': 12 }[period]);
  const sliced = dates.filter((d) => new Date(d) >= start);
  const w = sliced.length > 1 ? sliced : dates.slice(-2);
  return { start: w[0]!, end: w[w.length - 1]! };
}

const METHOD = {
  returnMethod:
    'Time-weighted return: modified-Dietz sub-periods between consecutive valuation points, chain-linked. Completed external cash flows (CASH_IN / CASH_OUT) are neutralised and weighted by days outstanding. Fees stay inside the return (net of management fees) and dividends count as income.',
  benchmarkMethod:
    "Benchmark return: for each valuation sub-period, the benchmark's asset-class weights in force at its start x the asset-class index return (level ratio), chain-linked. Active return is the time-weighted return less the benchmark return (a simple difference).",
  attributionMethod:
    'Brinson-Fachler by asset class, single period: start-of-period holdings are rebuilt by reversing completed transactions from today\'s confirmed holdings and priced from stored closes (closest close on or before the date; average cost, flagged, when none). Allocation, selection and interaction use start weights and buy-and-hold class price returns against the benchmark class returns; the remainder is shown as "Trading / implementation and flows".',
  limits: [
    'Valuation points are roughly monthly, so modified Dietz approximates the return inside each sub-period.',
    'Start-of-period holdings are reconstructed from today\'s holdings and the transaction history. Corporate actions, accruals and positions the portfolio no longer records cannot be rebuilt.',
    'Class returns are price returns without income, and cash is held at par without interest, so income and cash yield land in the residual.',
    'Attribution is buy-and-hold over the whole window, while the headline benchmark return is chain-linked with weights reset at each sub-period; the difference sits in "Trading / implementation and flows".',
    'The currency effect is not separated: FX rate history is not stored (every holding is currently in its portfolio currency).',
    'Composite membership is not modelled; this is the return of one portfolio.',
  ],
};

@Injectable()
export class PerformanceInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    protected readonly engine: PerformanceEngine,
  ) {}

  async performance(q: PerformanceQuery) {
    const today = todayUtc();

    /* ── portfolio picker (largest first) ─────────────────────────────────── */
    const [portfolios, valueGroups, benchmarks] = await Promise.all([
      this.prisma.portfolio.findMany({ where: { status: 'ACTIVE' }, select: { id: true, ref: true, name: true } }),
      this.prisma.holding.groupBy({ by: ['portfolioId'], where: { status: 'CONFIRMED' }, _sum: { marketValue: true } }),
      this.prisma.benchmark.findMany({ where: { isActive: true }, select: { id: true, key: true, name: true }, orderBy: { key: 'asc' } }),
    ]);
    const valueOf = new Map(valueGroups.map((g) => [g.portfolioId, D(g._sum.marketValue)]));
    const ranked = portfolios.map((p) => ({ ...p, nav: valueOf.get(p.id) ?? D(0) })).sort((a, b) => b.nav.comparedTo(a.nav) || a.ref.localeCompare(b.ref));
    if (!ranked.length) return { empty: true as const, portfolios: [] };

    const selected = q.portfolioId ? ranked.find((p) => p.id === q.portfolioId) : ranked[0];
    if (!selected) throw new NotFoundException('Portfolio not found');

    const [base, locks] = await Promise.all([
      this.engine.load(selected.id),
      this.prisma.performanceLock.findMany({ where: { portfolioId: selected.id, status: { in: ['LOCKED', 'PENDING_APPROVAL'] } }, orderBy: [{ periodEnd: 'desc' }, { preparedAt: 'desc' }], take: 20 }),
    ]);

    /* ── the measurement window and the engine ───────────────────────────── */
    const dates = base.points.map((p) => p.date);
    const win = windowOf(dates, q.period);
    const a = await this.engine.analyse(base, win?.start ?? dates[0] ?? toISODate(today), win?.end ?? dates[0] ?? toISODate(today));

    const same = (l: { periodStart: Date; periodEnd: Date }) => !!win && toISODate(l.periodStart) === win.start && toISODate(l.periodEnd) === win.end;
    const official = locks.find((l) => l.status === 'LOCKED' && same(l)) ?? null;
    const pendingLock = locks.find((l) => l.status === 'PENDING_APPROVAL' && same(l)) ?? null;
    const lockedList = locks.filter((l) => l.status === 'LOCKED').slice(0, 5);

    const items = a.checks.map((c) => ({ key: c.key, label: c.label, detail: c.detail, state: c.state, indicative: false as const }));
    const pending = items.filter((i) => i.state !== 'ok').length;

    const seeded = win ? base.points.filter((p) => p.date >= win.start && p.date <= win.end && p.source === 'Seed').length : 0;
    const inWindow = win ? base.points.filter((p) => p.date >= win.start && p.date <= win.end).length : 0;
    const last = base.points[base.points.length - 1];
    const attr = a.attribution;

    return {
      empty: false as const,
      asOf: win?.end ?? last?.date ?? toISODate(today),
      period: q.period,
      portfolios: ranked.map((p) => ({ id: p.id, ref: p.ref, name: p.name, nav: p.nav.toFixed(2) })),
      portfolio: {
        id: selected.id,
        ref: selected.ref,
        name: selected.name,
        benchmark: base.portfolio.benchmarkLabel,
        benchmarkId: a.benchmark.assigned?.id ?? null,
        benchmarkKey: a.benchmark.assigned?.key ?? null,
        benchmarkName: a.benchmark.assigned?.name ?? null,
        baseCurrency: base.portfolio.baseCurrency,
        nav: selected.nav.toFixed(2),
        inceptionDate: base.portfolio.inceptionDate,
      },
      benchmarks,
      range: { from: win?.start ?? null, to: win?.end ?? null, points: inWindow },
      basis: 'Time-weighted (modified Dietz, chain-linked)',
      state: official ? 'Official' : pendingLock ? 'Pending approval' : 'Provisional',
      stateDetail: official
        ? `${official.ref} locked ${toISODate(official.periodStart)} to ${toISODate(official.periodEnd)}`
        : pendingLock
          ? `${pendingLock.ref} is waiting for an independent approver`
          : 'Computed from stored records. Not an official return until it is locked and approved.',
      /** the official return exists only when a LOCKED row matches this exact window */
      official: official
        ? { ref: official.ref, periodStart: toISODate(official.periodStart), periodEnd: toISODate(official.periodEnd), twr: official.twr.toNumber(), benchmarkReturn: official.benchmarkReturn?.toNumber() ?? null, activeReturn: official.activeReturn?.toNumber() ?? null, decidedAt: official.decidedAt }
        : null,
      officialReturns: lockedList.map((l) => ({ ref: l.ref, periodStart: toISODate(l.periodStart), periodEnd: toISODate(l.periodEnd), twr: l.twr.toNumber(), benchmarkReturn: l.benchmarkReturn?.toNumber() ?? null, activeReturn: l.activeReturn?.toNumber() ?? null, decidedAt: l.decidedAt })),
      pendingLocks: locks.filter((l) => l.status === 'PENDING_APPROVAL').length,
      series: a.series,
      kpis: {
        portfolioReturn: r2(a.twr.pct),
        benchmarkReturn: r2(a.benchmark.pct),
        activeReturn: r2(a.activePct),
        trackingError: r2(a.rolling.trackingError),
        informationRatio: r2(a.rolling.informationRatio),
        rollingObservations: a.rolling.observations,
        pending,
        simpleReturn: r2(a.twr.simplePct),
        officialReturn: official ? official.twr.toNumber() : null,
      },
      reasons: {
        portfolioReturn: a.twr.pct === null ? a.twr.reason : null,
        benchmarkReturn: a.benchmark.pct === null ? a.benchmark.reason : null,
        attribution: attr.available ? null : attr.reason,
      },
      subPeriods: a.twr.subPeriods,
      /** real once computed; both stay null (with `reasons.attribution`) when an input is missing */
      bridge: attr.bridge,
      attribution: attr.available ? { rows: attr.rows, other: attr.other, total: attr.total, details: attr.details } : null,
      governance: { items, pending },
      method: {
        ...METHOD,
        valuation:
          seeded > 0
            ? `${seeded} of the ${inWindow} valuation points in this window are seeded demonstration values (source "Seed"). The seeded NAV path does not reflect every recorded cash flow, so the time-weighted return is computed from it as stored and is not an administrator or custodian figure.`
            : `All ${inWindow} valuation points in this window come from recorded valuations (holdings updates, transactions or revaluations).`,
      },
    };
  }
}
