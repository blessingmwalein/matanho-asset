import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface PricePoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  source: string;
}

export interface DayChange {
  last: number;
  previous: number;
  change: number;
  /** percent, e.g. 1.25 = +1.25% */
  changePct: number;
  date: string;
  previousDate: string;
}

export interface ReturnSeries {
  /** date of each return (the later close of the pair), ascending */
  dates: string[];
  /** simple returns, close(t) / close(t-1) - 1 */
  returns: number[];
  /** distinct price sources of the bars used (e.g. "Synthetic seed", "CSV import") */
  sources: string[];
}

export interface HistoryStat {
  count: number;
  from: string | null;
  to: string | null;
}

type RawBar = { securityId: string; date: Date; open: number; high: number; low: number; close: number; volume: number; source: string };
const toPoint = (r: RawBar): PricePoint => ({ date: toISODate(r.date), open: Number(r.open), high: Number(r.high), low: Number(r.low), close: Number(r.close), volume: Number(r.volume), source: r.source });

/**
 * Read side of the market data: daily OHLCV stored in `SecurityPrice`. Everything that shows a price history (candles,
 * sparklines, day change) or measures risk (returns for VaR) reads through here, so a licensed feed that fills the
 * table later changes nothing downstream. All methods are batch-friendly (one query for many securities).
 */
@Injectable()
export class PriceService {
  constructor(private readonly prisma: PrismaService) {}

  /** The most recent `n` bars of each security, oldest first. Securities without rows map to an empty array. */
  async barsMany(securityIds: string[], n: number): Promise<Map<string, PricePoint[]>> {
    const out = new Map<string, PricePoint[]>(securityIds.map((id) => [id, []]));
    if (!securityIds.length || n < 1) return out;
    const rows = await this.prisma.$queryRaw<RawBar[]>(Prisma.sql`
      SELECT "securityId", "date", "open"::float8 AS "open", "high"::float8 AS "high", "low"::float8 AS "low", "close"::float8 AS "close", "volume"::float8 AS "volume", "source"
      FROM (
        SELECT p.*, ROW_NUMBER() OVER (PARTITION BY p."securityId" ORDER BY p."date" DESC) AS rn
        FROM "SecurityPrice" p
        WHERE p."securityId" IN (${Prisma.join(securityIds)})
      ) t
      WHERE t.rn <= ${n}
      ORDER BY "securityId", "date" ASC`);
    for (const r of rows) out.get(r.securityId)?.push(toPoint(r));
    return out;
  }

  /** The most recent `n` bars of one security, oldest first. */
  async bars(securityId: string, n: number): Promise<PricePoint[]> {
    return (await this.barsMany([securityId], n)).get(securityId) ?? [];
  }

  /** Latest stored bar, or null when the security has no price history. */
  async latest(securityId: string): Promise<PricePoint | null> {
    const b = await this.bars(securityId, 1);
    return b[0] ?? null;
  }

  /** Bars within `days` calendar days of the latest stored bar, oldest first. */
  async series(securityId: string, days: number): Promise<PricePoint[]> {
    const rows = await this.prisma.$queryRaw<RawBar[]>(Prisma.sql`
      SELECT "securityId", "date", "open"::float8 AS "open", "high"::float8 AS "high", "low"::float8 AS "low", "close"::float8 AS "close", "volume"::float8 AS "volume", "source"
      FROM "SecurityPrice"
      WHERE "securityId" = ${securityId}
        AND "date" >= (SELECT MAX("date") FROM "SecurityPrice" WHERE "securityId" = ${securityId}) - ${Math.max(0, Math.floor(days))}::int
      ORDER BY "date" ASC`);
    return rows.map(toPoint);
  }

  /** Last close against the one before it, per security (null when fewer than two bars are stored). */
  async dayChangeMany(securityIds: string[]): Promise<Map<string, DayChange | null>> {
    const bars = await this.barsMany(securityIds, 2);
    return new Map(
      securityIds.map((id) => {
        const b = bars.get(id) ?? [];
        if (b.length < 2) return [id, null] as const;
        const [prev, last] = [b[b.length - 2]!, b[b.length - 1]!];
        return [id, { last: last.close, previous: prev.close, change: last.close - prev.close, changePct: prev.close > 0 ? (last.close / prev.close - 1) * 100 : 0, date: last.date, previousDate: prev.date }] as const;
      }),
    );
  }

  async dayChange(securityId: string): Promise<DayChange | null> {
    return (await this.dayChangeMany([securityId])).get(securityId) ?? null;
  }

  /** Closes of the last `n` bars per security, oldest first (for sparklines). */
  async sparklineMany(securityIds: string[], n: number): Promise<Map<string, number[]>> {
    const bars = await this.barsMany(securityIds, n);
    return new Map(securityIds.map((id) => [id, (bars.get(id) ?? []).map((b) => b.close)]));
  }

  async sparkline(securityId: string, n: number): Promise<number[]> {
    return (await this.sparklineMany([securityId], n)).get(securityId) ?? [];
  }

  /** Simple daily returns over the last `window` observations per security (needs `window + 1` closes). */
  async returnsMany(securityIds: string[], window: number): Promise<Map<string, ReturnSeries>> {
    const bars = await this.barsMany(securityIds, window + 1);
    return new Map(
      securityIds.map((id) => {
        const b = bars.get(id) ?? [];
        const dates: string[] = [];
        const returns: number[] = [];
        const sources = new Set<string>();
        for (let i = 1; i < b.length; i++) {
          if (b[i - 1]!.close > 0) {
            dates.push(b[i]!.date);
            returns.push(b[i]!.close / b[i - 1]!.close - 1);
            sources.add(b[i]!.source);
          }
        }
        return [id, { dates, returns, sources: [...sources].sort() }] as const;
      }),
    );
  }

  async returns(securityId: string, window: number): Promise<ReturnSeries> {
    return (await this.returnsMany([securityId], window)).get(securityId) ?? { dates: [], returns: [], sources: [] };
  }

  /**
   * Closest stored close on or before `date` (YYYY-MM-DD) for each security (one query). Securities with no bar on or before
   * that date are absent from the map. The close is returned as exact text so callers can use Decimal arithmetic.
   */
  async closesAtOrBefore(securityIds: string[], date: string): Promise<Map<string, { date: string; close: string; source: string }>> {
    const out = new Map<string, { date: string; close: string; source: string }>();
    if (!securityIds.length) return out;
    const rows = await this.prisma.$queryRaw<Array<{ securityId: string; date: Date; close: string; source: string }>>(Prisma.sql`
      SELECT DISTINCT ON ("securityId") "securityId", "date", "close"::text AS "close", "source"
      FROM "SecurityPrice"
      WHERE "securityId" IN (${Prisma.join(securityIds)}) AND "date" <= ${date}::date
      ORDER BY "securityId", "date" DESC`);
    for (const r of rows) out.set(r.securityId, { date: toISODate(r.date), close: r.close, source: r.source });
    return out;
  }

  /** Number of stored bars and their first / last date per security. */
  async historyStats(securityIds?: string[]): Promise<Map<string, HistoryStat>> {
    const groups = await this.prisma.securityPrice.groupBy({
      by: ['securityId'],
      where: securityIds ? { securityId: { in: securityIds } } : undefined,
      _count: { _all: true },
      _min: { date: true },
      _max: { date: true },
    });
    return new Map(groups.map((g) => [g.securityId, { count: g._count._all, from: g._min.date ? toISODate(g._min.date) : null, to: g._max.date ? toISODate(g._max.date) : null }]));
  }
}
