import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PriceImportInput, PriceImportResult, RevalueInput } from '@nexus/shared';
import { randomBytes } from 'crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, marketValue, money, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { SavedItemsService } from '../saved-items/saved-items.service';
import { syncValuation } from '../portfolios/valuation';
import { CsvPriceProvider, type PriceProvider, type PriceRejection, type RawPriceRow } from './price-provider';
import { PriceService } from './price.service';
import { harareDate } from './sources/html';

const NUM = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Cap on the rejected rows echoed back (the counts stay exact). */
const MAX_REJECTED_ECHO = 500;
const CHUNK = 500;
const MAX_PRICE = new Prisma.Decimal('1000000000000');
const MAX_VOLUME = new Prisma.Decimal('100000000000000');

interface ValidRow {
  line: number;
  securityId: string;
  ticker: string;
  date: string;
  open: Prisma.Decimal;
  high: Prisma.Decimal;
  low: Prisma.Decimal;
  close: Prisma.Decimal;
  volume: Prisma.Decimal;
}

const validIsoDate = (s: string): boolean => {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && toISODate(d) === s;
};
const cuidLike = () => `c${randomBytes(12).toString('hex')}`;

/** Weekdays (Monday to Friday) after `from` up to and including `to`, both YYYY-MM-DD. */
function businessDaysBetween(from: string, to: string): number {
  let n = 0;
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d < end) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n += 1;
  }
  return n;
}

type Db = Prisma.TransactionClient;

/**
 * Market data operations: the securities price table, CSV import (idempotent, validated per row) and re-marking holdings
 * to the latest stored close. The read side (series, returns, day change) is `PriceService`.
 */
@Injectable()
export class MarketDataService {
  private readonly provider: PriceProvider = new CsvPriceProvider();

  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PriceService,
    private readonly audit: AuditService,
    private readonly savedItems: SavedItemsService,
    private readonly settings: SettingsService,
  ) {}

  // ── read ──────────────────────────────────────────────────────────────────

  /** Tradeable (non-cash) securities with last price, day change, sector, source and how much history is stored. */
  async securities() {
    const secs = await this.prisma.security.findMany({ where: { isActive: true, assetClass: { not: 'CASH' } }, orderBy: { ticker: 'asc' } });
    const ids = secs.map((s) => s.id);
    const [stats, changes, last] = await Promise.all([this.prices.historyStats(ids), this.prices.dayChangeMany(ids), this.prices.barsMany(ids, 1)]);
    const data = secs.map((s) => {
      const st = stats.get(s.id);
      const ch = changes.get(s.id) ?? null;
      const bar = last.get(s.id)?.[0] ?? null;
      return {
        id: s.id,
        ticker: s.ticker,
        name: s.name,
        assetClass: s.assetClass,
        currency: s.currency,
        exchange: s.exchange,
        sector: s.sector,
        lastPrice: s.lastPrice.toFixed(),
        priceDate: toISODate(s.priceDate),
        source: s.priceSource,
        dayChange: ch ? Math.round(ch.change * 1e6) / 1e6 : null,
        dayChangePct: ch ? Math.round(ch.changePct * 100) / 100 : null,
        historyLength: st?.count ?? 0,
        historyFrom: st?.from ?? null,
        historyTo: st?.to ?? null,
        barSource: bar?.source ?? null,
      };
    });
    const withHistory = data.filter((d) => d.historyLength > 0).length;
    const latestBar = data.reduce<string | null>((a, d) => (d.historyTo && (!a || d.historyTo > a) ? d.historyTo : a), null);
    // freshness against the NAV policy: the newest master price must not be older than `maxPriceAgeBusinessDays` weekdays
    const newestPrice = data.reduce<string | null>((a, d) => (!a || d.priceDate > a ? d.priceDate : a), null);
    const policy = await this.settings.get('nav.policy');
    const priceAgeBusinessDays = newestPrice ? businessDaysBetween(newestPrice, harareDate(new Date())) : null;
    return {
      data,
      summary: {
        securities: data.length,
        withHistory,
        withoutHistory: data.length - withHistory,
        latestBar,
        newestPrice,
        priceAgeBusinessDays,
        maxPriceAgeBusinessDays: policy.maxPriceAgeBusinessDays,
        priceStale: priceAgeBusinessDays !== null && priceAgeBusinessDays > policy.maxPriceAgeBusinessDays,
      },
    };
  }

  /** Stored bars of one security within `days` calendar days of its latest bar. */
  async priceHistory(ticker: string, days: number) {
    const sec = await this.prisma.security.findFirst({ where: { ticker: { equals: ticker.trim(), mode: 'insensitive' } }, select: { id: true, ticker: true, name: true, currency: true } });
    if (!sec) throw new NotFoundException(`Security "${ticker}" not found`);
    const bars = await this.prices.series(sec.id, days);
    return { ticker: sec.ticker, name: sec.name, securityId: sec.id, currency: sec.currency, days, count: bars.length, bars };
  }

  // ── import ────────────────────────────────────────────────────────────────

  /**
   * Validate a price file row by row, then (unless `dryRun`) upsert the accepted rows on [securityId, date]. Re-importing the
   * same file changes nothing. The securities master moves to the newest imported close when its date is on or after the
   * current price date, and price alerts for those securities are evaluated.
   */
  async importPrices(ctx: RequestContext, input: PriceImportInput): Promise<PriceImportResult> {
    let read;
    try {
      read = this.provider.read(input.csv);
    } catch (e) {
      // an unreadable header is a problem with the file as a whole (not one row)
      if (e instanceof BadRequestException) throw new UnprocessableEntityException((e.getResponse() as { message?: string }).message ?? e.message);
      throw e;
    }
    const secs = await this.prisma.security.findMany({ select: { id: true, ticker: true, assetClass: true, priceDate: true, lastPrice: true, priceSource: true } });
    const byTicker = new Map(secs.map((s) => [s.ticker.toUpperCase(), s]));

    const rejected: PriceRejection[] = [...read.rejected];
    const accepted: ValidRow[] = [];
    const seen = new Map<string, number>();
    const today = toISODate(todayUtc());
    for (const row of read.rows) {
      const bad = this.validate(row, byTicker, today);
      if (typeof bad === 'string') {
        rejected.push({ line: row.line, reason: bad, raw: row.raw });
        continue;
      }
      const key = `${bad.securityId}|${bad.date}`;
      const dup = seen.get(key);
      if (dup) {
        rejected.push({ line: row.line, reason: `Duplicate of line ${dup} (same ticker and date)`, raw: row.raw });
        continue;
      }
      seen.set(key, row.line);
      accepted.push(bad);
    }
    rejected.sort((a, b) => a.line - b.line);

    // what is already stored: inserted vs updated vs unchanged
    const dates = accepted.map((r) => r.date).sort();
    const existing = accepted.length
      ? await this.prisma.securityPrice.findMany({
          where: { securityId: { in: Array.from(new Set(accepted.map((r) => r.securityId))) }, date: { gte: dateOnly(dates[0]!), lte: dateOnly(dates[dates.length - 1]!) } },
          select: { securityId: true, date: true, open: true, high: true, low: true, close: true, volume: true, source: true },
        })
      : [];
    const stored = new Map(existing.map((e) => [`${e.securityId}|${toISODate(e.date)}`, e]));
    const toWrite: ValidRow[] = [];
    let inserted = 0;
    let updated = 0;
    for (const r of accepted) {
      const e = stored.get(`${r.securityId}|${r.date}`);
      if (!e) {
        inserted += 1;
        toWrite.push(r);
      } else if (!e.open.eq(r.open) || !e.high.eq(r.high) || !e.low.eq(r.low) || !e.close.eq(r.close) || !e.volume.eq(r.volume) || e.source !== input.source) {
        updated += 1;
        toWrite.push(r);
      }
    }

    // newest accepted bar per security, applied to the securities master when it is not older than the current price date
    const newest = new Map<string, ValidRow>();
    for (const r of accepted) {
      const n = newest.get(r.securityId);
      if (!n || r.date > n.date) newest.set(r.securityId, r);
    }
    const masterUpdates = Array.from(newest.values()).flatMap((r) => {
      const s = secs.find((x) => x.id === r.securityId)!;
      if (r.date < toISODate(s.priceDate)) return [];
      const same = s.lastPrice.eq(r.close) && toISODate(s.priceDate) === r.date && s.priceSource === input.source;
      return same ? [] : [r];
    });

    const result: PriceImportResult = {
      dryRun: input.dryRun,
      rowsRead: read.rowsRead,
      accepted: accepted.length,
      inserted,
      updated,
      rejected: rejected.slice(0, MAX_REJECTED_ECHO),
      securities: newest.size,
      from: dates[0] ?? null,
      to: dates[dates.length - 1] ?? null,
      alertsFired: 0,
    };
    if (input.dryRun || !accepted.length) return result;

    await this.prisma.$transaction(
      async (tx) => {
        for (let i = 0; i < toWrite.length; i += CHUNK) await this.upsertChunk(tx, toWrite.slice(i, i + CHUNK), input.source);
        for (const r of masterUpdates) await tx.security.update({ where: { id: r.securityId }, data: { lastPrice: r.close, priceDate: dateOnly(r.date), priceSource: input.source } });
        await this.audit.record(
          {
            ctx,
            entityType: 'MarketData',
            action: 'PRICES_IMPORTED',
            after: { source: input.source, rowsRead: read.rowsRead, accepted: accepted.length, inserted, updated, rejected: rejected.length, securities: newest.size, securitiesRepriced: masterUpdates.length, from: result.from, to: result.to },
          },
          tx,
        );
      },
      { timeout: 60_000, maxWait: 10_000 },
    );

    // alerts compare against Security.lastPrice, so only securities whose master price moved can fire
    for (const r of masterUpdates) result.alertsFired += (await this.savedItems.evaluate({ securityId: r.securityId })).fired;
    return result;
  }

  /** Returns a reason string when the row is invalid, else the typed row. */
  private validate(row: RawPriceRow, byTicker: Map<string, { id: string; ticker: string; assetClass: string }>, today: string): ValidRow | string {
    const ticker = row.ticker.trim();
    if (!ticker) return 'Ticker is missing';
    const sec = byTicker.get(ticker.toUpperCase());
    if (!sec) return `Unknown ticker "${ticker}"`;
    if (sec.assetClass === 'CASH') return `"${sec.ticker}" is a cash line and has no price history`;
    const date = row.date.trim();
    if (!validIsoDate(date)) return `Date "${date}" is not valid. Use YYYY-MM-DD`;
    if (date > today) return `Date ${date} is in the future`;

    const num = (label: string, text: string, opts: { allowBlank?: boolean; max: Prisma.Decimal; dp: number; positive: boolean }): Prisma.Decimal | string => {
      const t = text.trim().replace(/^\+/, '');
      if (t === '' && opts.allowBlank) return new Prisma.Decimal(0);
      if (!NUM.test(t)) return `${label} "${text.trim()}" is not a number`;
      const v = new Prisma.Decimal(t);
      if (opts.positive ? v.lte(0) : v.lt(0)) return opts.positive ? `${label} must be greater than zero` : `${label} cannot be negative`;
      if (v.gte(opts.max)) return `${label} is too large`;
      return v.toDecimalPlaces(opts.dp);
    };
    const price = { max: MAX_PRICE, dp: 6, positive: true };
    const open = num('open', row.open, price);
    if (typeof open === 'string') return open;
    const high = num('high', row.high, price);
    if (typeof high === 'string') return high;
    const low = num('low', row.low, price);
    if (typeof low === 'string') return low;
    const close = num('close', row.close, price);
    if (typeof close === 'string') return close;
    const volume = num('volume', row.volume, { allowBlank: true, max: MAX_VOLUME, dp: 2, positive: false });
    if (typeof volume === 'string') return volume;

    if (high.lt(low)) return `high (${high.toFixed()}) is lower than low (${low.toFixed()})`;
    if (close.gt(high) || close.lt(low)) return `close (${close.toFixed()}) is outside the day's range [${low.toFixed()}, ${high.toFixed()}]`;
    if (open.gt(high) || open.lt(low)) return `open (${open.toFixed()}) is outside the day's range [${low.toFixed()}, ${high.toFixed()}]`;
    return { line: row.line, securityId: sec.id, ticker: sec.ticker, date, open, high, low, close, volume };
  }

  private async upsertChunk(tx: Db, rows: ValidRow[], source: string) {
    if (!rows.length) return;
    const values = rows.map((r) => Prisma.sql`(${cuidLike()}, ${r.securityId}, ${r.date}::date, ${r.open.toFixed(6)}::numeric, ${r.high.toFixed(6)}::numeric, ${r.low.toFixed(6)}::numeric, ${r.close.toFixed(6)}::numeric, ${r.volume.toFixed(2)}::numeric, ${source})`);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "SecurityPrice" ("id", "securityId", "date", "open", "high", "low", "close", "volume", "source")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("securityId", "date") DO UPDATE SET
        "open" = EXCLUDED."open", "high" = EXCLUDED."high", "low" = EXCLUDED."low", "close" = EXCLUDED."close", "volume" = EXCLUDED."volume", "source" = EXCLUDED."source"`);
  }

  // ── revalue ───────────────────────────────────────────────────────────────

  /**
   * Re-mark holdings to the latest stored close on or before `asOf` (default today): price, market value, valuation date and
   * price source, then today's NAV point per affected portfolio. Cash lines, holdings in a currency other than the security's
   * and securities without a price are left alone. One transaction; `dryRun` returns the delta without writing.
   */
  async revalue(ctx: RequestContext, input: RevalueInput) {
    const asOfIso = input.asOf ?? toISODate(todayUtc());
    if (!validIsoDate(asOfIso)) throw new BadRequestException('asOf must be a valid date (YYYY-MM-DD)');
    const asOf = dateOnly(asOfIso);
    if (input.portfolioId) {
      const p = await this.prisma.portfolio.findUnique({ where: { id: input.portfolioId }, select: { id: true } });
      if (!p) throw new NotFoundException('Portfolio not found');
    }
    if (input.dryRun) return this.revalueIn(this.prisma, ctx, asOf, asOfIso, input, false);
    return this.prisma.$transaction((tx) => this.revalueIn(tx, ctx, asOf, asOfIso, input, true), { timeout: 60_000, maxWait: 10_000 });
  }

  private async revalueIn(db: Db, ctx: RequestContext, asOf: Date, asOfIso: string, input: RevalueInput, write: boolean) {
    const holdings = await db.holding.findMany({
      where: { portfolio: { status: { not: 'CLOSED' }, ...(input.portfolioId ? { id: input.portfolioId } : {}) } },
      include: { security: { select: { id: true, ticker: true, assetClass: true, currency: true } }, portfolio: { select: { id: true, ref: true, name: true } } },
      orderBy: [{ portfolio: { ref: 'asc' } }, { security: { ticker: 'asc' } }],
    });
    const securityIds = Array.from(new Set(holdings.filter((h) => h.security.assetClass !== 'CASH').map((h) => h.securityId)));
    const priced = securityIds.length
      ? await db.$queryRaw<Array<{ securityId: string; date: Date; close: string; source: string }>>(Prisma.sql`
          SELECT DISTINCT ON ("securityId") "securityId", "date", "close"::text AS "close", "source"
          FROM "SecurityPrice"
          WHERE "securityId" IN (${Prisma.join(securityIds)}) AND "date" <= ${asOfIso}::date
          ORDER BY "securityId", "date" DESC`)
      : [];
    const latest = new Map(priced.map((p) => [p.securityId, { date: p.date, close: new Prisma.Decimal(p.close), source: p.source }]));

    const skipped = { cash: 0, currencyMismatch: 0, noPrice: 0, changedConcurrently: 0 };
    type Change = { holdingId: string; quantity: Prisma.Decimal; portfolioId: string; portfolioRef: string; ticker: string; oldPrice: Prisma.Decimal; newPrice: Prisma.Decimal; priceDate: Date; source: string; oldValue: Prisma.Decimal; newValue: Prisma.Decimal };
    const changes: Change[] = [];
    let considered = 0;
    const navBefore = new Map<string, Prisma.Decimal>();
    const portfolios = new Map<string, { id: string; ref: string; name: string }>();
    for (const h of holdings) {
      portfolios.set(h.portfolioId, h.portfolio);
      navBefore.set(h.portfolioId, (navBefore.get(h.portfolioId) ?? D(0)).add(h.marketValue));
      if (h.security.assetClass === 'CASH') {
        skipped.cash += 1;
        continue;
      }
      if (h.currency !== h.security.currency) {
        skipped.currencyMismatch += 1;
        continue;
      }
      const px = latest.get(h.securityId);
      if (!px) {
        skipped.noPrice += 1;
        continue;
      }
      considered += 1;
      const newValue = marketValue(h.quantity, px.close);
      const differs = !h.currentPrice.eq(px.close) || !h.marketValue.eq(newValue) || toISODate(h.valuationDate) !== toISODate(px.date) || h.priceSource !== px.source;
      if (!differs) continue;
      changes.push({ holdingId: h.id, quantity: h.quantity, portfolioId: h.portfolioId, portfolioRef: h.portfolio.ref, ticker: h.security.ticker, oldPrice: h.currentPrice, newPrice: px.close, priceDate: px.date, source: px.source, oldValue: h.marketValue, newValue });
    }

    const applied: Change[] = [];
    if (write) {
      for (const c of changes) {
        const r = await db.holding.updateMany({ where: { id: c.holdingId, quantity: c.quantity }, data: { currentPrice: c.newPrice, marketValue: c.newValue, valuationDate: c.priceDate, priceSource: c.source } });
        if (r.count) applied.push(c);
        else skipped.changedConcurrently += 1;
      }
    } else applied.push(...changes);

    const perPortfolio = new Map<string, { changed: number; delta: Prisma.Decimal }>();
    for (const c of applied) {
      const p = perPortfolio.get(c.portfolioId) ?? { changed: 0, delta: D(0) };
      p.changed += 1;
      p.delta = p.delta.add(c.newValue.sub(c.oldValue));
      perPortfolio.set(c.portfolioId, p);
    }
    const rows = [];
    let totalBefore = D(0);
    let totalAfter = D(0);
    for (const [pid, p] of perPortfolio) {
      const before = money(navBefore.get(pid) ?? 0);
      // the stored NAV point is rewritten from the holdings after the update (authoritative); a dry run adds the delta
      const after = write ? money(await syncValuation(db, pid, 'Market data revalue')) : money(before.add(p.delta));
      totalBefore = totalBefore.add(before);
      totalAfter = totalAfter.add(after);
      const meta = portfolios.get(pid)!;
      rows.push({ id: pid, ref: meta.ref, name: meta.name, holdingsChanged: p.changed, navBefore: before.toFixed(2), navAfter: after.toFixed(2), delta: after.sub(before).toFixed(2) });
    }
    rows.sort((a, b) => a.ref.localeCompare(b.ref));
    const navDelta = totalAfter.sub(totalBefore);

    const result = {
      dryRun: !write,
      asOf: asOfIso,
      holdingsConsidered: considered,
      holdingsChanged: applied.length,
      /** of those, how many moved in price or value (the rest only gained a valuation date / price source) */
      holdingsRepriced: applied.filter((c) => !c.oldPrice.eq(c.newPrice) || !c.oldValue.eq(c.newValue)).length,
      holdingsUnchanged: considered - changes.length,
      skipped,
      navBefore: totalBefore.toFixed(2),
      navAfter: totalAfter.toFixed(2),
      navDelta: navDelta.toFixed(2),
      portfolios: rows,
      changes: applied
        .map((c) => ({
          portfolioRef: c.portfolioRef,
          ticker: c.ticker,
          quantity: c.quantity.toFixed(),
          oldPrice: c.oldPrice.toFixed(),
          newPrice: c.newPrice.toFixed(),
          priceDate: toISODate(c.priceDate),
          oldValue: c.oldValue.toFixed(2),
          newValue: c.newValue.toFixed(2),
          delta: c.newValue.sub(c.oldValue).toFixed(2),
        }))
        .sort((a, b) => Math.abs(Number(b.delta)) - Math.abs(Number(a.delta)))
        .slice(0, 100),
    };

    if (write) {
      await this.audit.record(
        {
          ctx,
          entityType: 'MarketData',
          action: 'HOLDINGS_REVALUED',
          after: { asOf: asOfIso, scope: input.portfolioId ?? 'all portfolios', holdingsChanged: result.holdingsChanged, navBefore: result.navBefore, navAfter: result.navAfter, navDelta: result.navDelta, portfolios: rows.map((r) => ({ ref: r.ref, delta: r.delta })) },
        },
        db,
      );
    }
    return result;
  }
}
