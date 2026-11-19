import type { AssetClass } from '@nexus/shared';
import { dateOnly } from '../common/decimal';
import { SYNTHETIC_SERIES_BARS, buildSyntheticBars, defaultSector } from '../modules/market-data/synthetic-bars';
import type { SeedContext } from './seed-context';

const SOURCE = 'Synthetic seed';
/** Appraisal-valued asset classes have no daily price: they are left without a series on purpose. */
const PRICED: AssetClass[] = ['EQUITY', 'FIXED_INCOME'];

/**
 * Demo price history (Phase 3, group B). For every priced, non-cash security without any `SecurityPrice` rows, store
 * ~290 weekdays of deterministic OHLCV that ends exactly at the security's current `lastPrice` / `priceDate`
 * (source "Synthetic seed"), and fill `Security.sector` where it is empty.
 * Idempotent: securities that already have price rows are skipped, so it never overwrites imported prices.
 * Run on its own with `node dist/seed/index.js --only=market`.
 */
export async function seedMarket(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  const securities = await prisma.security.findMany({ where: { isActive: true, assetClass: { not: 'CASH' } }, orderBy: { ticker: 'asc' } });
  const have = new Set((await prisma.securityPrice.groupBy({ by: ['securityId'], _count: { _all: true } })).map((g) => g.securityId));

  let seeded = 0;
  let bars = 0;
  let sectors = 0;
  for (const s of securities) {
    if (!s.sector) {
      await prisma.security.update({ where: { id: s.id }, data: { sector: defaultSector(s.ticker, s.assetClass, s.name) } });
      sectors += 1;
    }
    if (have.has(s.id) || !PRICED.includes(s.assetClass)) continue;
    const series = buildSyntheticBars({ ticker: s.ticker, name: s.name, assetClass: s.assetClass, lastPrice: s.lastPrice.toNumber(), priceDate: s.priceDate });
    if (!series.length) continue;
    const r = await prisma.securityPrice.createMany({
      data: series.map((b) => ({ securityId: s.id, date: dateOnly(b.date), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, source: SOURCE })),
      skipDuplicates: true,
    });
    seeded += 1;
    bars += r.count;
  }
  ctx.log(`market data: ${seeded} securities with ${bars} bars (up to ${SYNTHETIC_SERIES_BARS} weekdays each), sector set on ${sectors}`);
}
