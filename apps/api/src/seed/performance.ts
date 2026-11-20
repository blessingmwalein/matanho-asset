import type { AssetClass } from '@nexus/shared';
import { dateOnly, toISODate } from '../common/decimal';
import { seeded } from '../modules/insights/sample-data';
import type { SeedContext } from './seed-context';

/**
 * Performance demo data (Phase 3, group C2). Idempotent and additive: benchmarks are created only when their key is missing,
 * index levels are inserted only where (benchmark, asset class, date) has no row, and a portfolio is assigned only when it has no
 * benchmark yet. Run on its own with `node dist/seed/index.js --only=performance`.
 *
 * Everything here is SYNTHETIC: deterministic random walks per asset class, labelled as such in the benchmark description.
 * Two benchmarks are created: a balanced one (60% equities / 30% fixed income / 10% cash) and an income one (65% fixed income /
 * 25% equities / 10% cash). Both use the same index series per asset class, as a real index family would.
 * The `Portfolio.benchmark` label text is left untouched; the assignment follows the mandate type:
 *   BGF-001 Balanced Growth, ARF-001 Absolute Return -> BALANCED;  INC-001 Income Mandate, CED-001 Cedar Income -> INCOME.
 * (The labels "US T-Bill + 4%" and "1Y T-Bill + 2%" describe cash-plus hurdles; the attribution model holds cash at par, so a
 *  cash-only benchmark would show a misleading cash-yield "selection" effect and is deliberately not seeded.)
 */
const BENCHMARKS: Array<{ key: string; name: string; description: string; weights: Array<{ assetClass: AssetClass; weightPct: number }>; portfolios: string[] }> = [
  {
    key: 'BALANCED',
    name: 'Balanced growth composite',
    description: 'Strategic mix of 60% equities, 30% fixed income and 10% cash for balanced and absolute-return mandates. Index levels are a synthetic seed series (demonstration only), not a licensed index.',
    weights: [
      { assetClass: 'EQUITY', weightPct: 60 },
      { assetClass: 'FIXED_INCOME', weightPct: 30 },
      { assetClass: 'CASH', weightPct: 10 },
    ],
    portfolios: ['BGF-001', 'ARF-001'],
  },
  {
    key: 'INCOME',
    name: 'Income composite',
    description: 'Strategic mix of 65% fixed income, 25% equities and 10% cash for income and fixed-income mandates. Index levels are a synthetic seed series (demonstration only), not a licensed index.',
    weights: [
      { assetClass: 'FIXED_INCOME', weightPct: 65 },
      { assetClass: 'EQUITY', weightPct: 25 },
      { assetClass: 'CASH', weightPct: 10 },
    ],
    portfolios: ['INC-001', 'CED-001'],
  },
];

/** monthly drift and volatility of the synthetic index of each asset class */
const SERIES: Partial<Record<AssetClass, { drift: number; vol: number }>> = {
  EQUITY: { drift: 0.0075, vol: 0.032 },
  FIXED_INCOME: { drift: 0.0048, vol: 0.009 },
  CASH: { drift: 0.0034, vol: 0.0002 },
};

const MONTHS = 24;
const monthEnd = (y: number, m: number): Date => new Date(Date.UTC(y, m + 1, 0));
const gauss = (rnd: () => number) => (rnd() + rnd() + rnd() - 1.5) * 2;

/** Month-end levels (base 1000 at the first month-end) plus a level for any extra date after the last month-end. */
function levelsFor(cls: AssetClass, today: Date, extraDates: Date[]): Array<{ date: Date; level: number }> {
  const p = SERIES[cls]!;
  const rnd = seeded(`perf-index:${cls}`);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  // last COMPLETED month-end (today's month-end is still in the future unless today is the last day)
  const lastMe = monthEnd(y, m).getTime() <= today.getTime() ? monthEnd(y, m) : monthEnd(y, m - 1);
  const ends: Date[] = [];
  for (let k = MONTHS - 1; k >= 0; k--) ends.push(monthEnd(lastMe.getUTCFullYear(), lastMe.getUTCMonth() - k));
  const out: Array<{ date: Date; level: number }> = [];
  let level = 1000;
  ends.forEach((d, i) => {
    if (i > 0) level *= Math.exp(p.drift + p.vol * gauss(rnd));
    out.push({ date: d, level: Math.round(level * 1e6) / 1e6 });
  });
  const last = out[out.length - 1]!;
  for (const d of extraDates) {
    if (d.getTime() <= last.date.getTime()) continue;
    const days = (d.getTime() - last.date.getTime()) / 86400000;
    const r = seeded(`perf-index:${cls}:${toISODate(d)}`);
    out.push({ date: d, level: Math.round(last.level * Math.exp((p.drift * days) / 30.4 + p.vol * 0.35 * Math.sqrt(days / 30.4) * gauss(r)) * 1e6) / 1e6 });
  }
  return out;
}

export async function seedPerformance(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  // levels for every date a valuation point exists on after the last month-end, plus today, so the current point has benchmark data
  const valuationDates = await prisma.portfolioValuation.findMany({ distinct: ['asOf'], select: { asOf: true }, orderBy: { asOf: 'asc' } });
  const extra = [...valuationDates.map((v) => v.asOf), ctx.today].filter((d, i, a) => a.findIndex((x) => x.getTime() === d.getTime()) === i);

  let created = 0;
  let levels = 0;
  let assigned = 0;
  const effectiveFrom = ((await prisma.portfolio.findFirst({ orderBy: { inceptionDate: 'asc' }, select: { inceptionDate: true } }))?.inceptionDate) ?? dateOnly('2023-11-30');

  for (const def of BENCHMARKS) {
    let bm = await prisma.benchmark.findUnique({ where: { key: def.key }, select: { id: true } });
    if (!bm) {
      bm = await prisma.benchmark.create({
        data: { key: def.key, name: def.name, description: def.description, currency: 'USD', weights: { create: def.weights.map((w) => ({ assetClass: w.assetClass, weightPct: w.weightPct, effectiveFrom })) } },
        select: { id: true },
      });
      created += 1;
    }
    const data = def.weights.flatMap((w) => levelsFor(w.assetClass, ctx.today, extra).map((l) => ({ benchmarkId: bm!.id, assetClass: w.assetClass, asOf: l.date, level: l.level })));
    const r = await prisma.benchmarkIndex.createMany({ data, skipDuplicates: true });
    levels += r.count;

    for (const ref of def.portfolios) {
      const res = await prisma.portfolio.updateMany({ where: { ref, benchmarkId: null }, data: { benchmarkId: bm.id } });
      assigned += res.count;
    }
  }
  ctx.log(`performance: ${created} benchmarks created, ${levels} synthetic index levels added (${MONTHS} month-ends + current valuation dates), ${assigned} portfolios assigned`);
}
