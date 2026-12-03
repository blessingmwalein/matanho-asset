import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PriceImportInput, PriceImportResult, RevalueInput } from '@nexus/shared';
import { randomBytes } from 'crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, marketValue, money, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SavedItemsService } from '../saved-items/saved-items.service';
import { syncValuation } from '../portfolios/valuation';
import { CsvPriceProvider, type PriceProvider, type PriceRejection, type RawPriceRow } from './price-provider';
import { PriceService } from './price.service';

const NUM = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Cap on the rejected rows echoed back (the counts stay exact). */
const MAX_REJECTED_ECHO = 500;
const CHUNK = 500;
const MAX_PRICE = new Prisma.Decimal('1000000000000');
const MAX_VOLUME = new Prisma.Decimal('100000000000000');
const CENTS_FACTOR = new Prisma.Decimal(100);
const AFRICAN_FINANCIALS_JOB_ID = 'africanfinancials-eod';
const AFRICAN_FINANCIALS_SCHEDULE_KEY = 'jobs.marketData.africanFinancials.schedule';
const AFRICAN_FINANCIALS_STATUS_KEY = 'jobs.marketData.africanFinancials.status';
const AFRICAN_FINANCIALS_DEFAULT_SCHEDULE = { enabled: true, hourUtc: 16, minuteUtc: 0 };
const AF_STATUS_STALE_MS = 90 * 60_000;

const AFRICAN_FINANCIALS_SOURCES = [
  {
    exchange: 'VFEX',
    currency: 'USD',
    source: 'AfricanFinancials VFEX',
    endpoint: 'https://africanfinancials.com/wp-json/wp/v2/pages?slug=victoria-falls-stock-exchange-share-prices',
  },
  {
    exchange: 'ZSE',
    currency: 'ZWG',
    source: 'AfricanFinancials ZSE',
    endpoint: 'https://africanfinancials.com/wp-json/wp/v2/pages?slug=zimbabwe-stock-exchange-share-prices',
  },
] as const;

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

interface SourceRow {
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  sector: string | null;
  updated: string;
  close: Prisma.Decimal;
  volume: Prisma.Decimal;
  source: string;
}

interface SourceSyncResult {
  dryRun: boolean;
  rowsRead: number;
  asOf: string | null;
  securitiesCreated: number;
  securitiesUpdated: number;
  pricesInserted: number;
  pricesUpdated: number;
  rejected: Array<{ source: string; reason: string }>;
  /** Rows skipped because the source quotes the ticker in a different currency from the security already in the master: a sync never changes a security's currency (its holdings and orders are valued in it). */
  conflicts?: Array<{ ticker: string; name: string; existingCurrency: string; sourceCurrency: string; sourcePrice: string }>;
}

type SyncTrigger = 'MANUAL' | 'SCHEDULED';
type RunStatus = 'SUCCEEDED' | 'FAILED';

interface AfricanFinancialsSchedule {
  enabled: boolean;
  hourUtc: number;
  minuteUtc: number;
}

interface AfricanFinancialsJobStatus {
  running: boolean;
  currentRunStartedAt: string | null;
  lastRunStartedAt: string | null;
  lastRunCompletedAt: string | null;
  lastRunStatus: RunStatus | null;
  lastResult: SourceSyncResult | null;
  lastError: string | null;
}

const validIsoDate = (s: string): boolean => {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && toISODate(d) === s;
};
const cuidLike = () => `c${randomBytes(12).toString('hex')}`;

type Db = Prisma.TransactionClient;

/**
 * Market data operations: the securities price table, CSV import (idempotent, validated per row) and re-marking holdings
 * to the latest stored close. The read side (series, returns, day change) is `PriceService`.
 */
@Injectable()
export class MarketDataService {
  private readonly provider: PriceProvider = new CsvPriceProvider();
  private readonly log = new Logger('MarketData');
  private afSyncBusy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PriceService,
    private readonly audit: AuditService,
    private readonly savedItems: SavedItemsService,
  ) {}

  private parseSchedule(raw: unknown): AfricanFinancialsSchedule {
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<AfricanFinancialsSchedule>;
    const hour = Number.isFinite(obj.hourUtc) ? Math.min(23, Math.max(0, Math.trunc(Number(obj.hourUtc)))) : AFRICAN_FINANCIALS_DEFAULT_SCHEDULE.hourUtc;
    const minute = Number.isFinite(obj.minuteUtc) ? Math.min(59, Math.max(0, Math.trunc(Number(obj.minuteUtc)))) : AFRICAN_FINANCIALS_DEFAULT_SCHEDULE.minuteUtc;
    return { enabled: obj.enabled === true, hourUtc: hour, minuteUtc: minute };
  }

  private parseStatus(raw: unknown): AfricanFinancialsJobStatus {
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<AfricanFinancialsJobStatus>;
    const started = typeof obj.currentRunStartedAt === 'string' ? obj.currentRunStartedAt : null;
    const isStale = started ? Date.now() - new Date(started).getTime() > AF_STATUS_STALE_MS : false;
    return {
      running: obj.running === true && !isStale,
      currentRunStartedAt: isStale ? null : started,
      lastRunStartedAt: typeof obj.lastRunStartedAt === 'string' ? obj.lastRunStartedAt : null,
      lastRunCompletedAt: typeof obj.lastRunCompletedAt === 'string' ? obj.lastRunCompletedAt : null,
      lastRunStatus: obj.lastRunStatus === 'SUCCEEDED' || obj.lastRunStatus === 'FAILED' ? obj.lastRunStatus : null,
      lastResult: (obj.lastResult && typeof obj.lastResult === 'object' ? (obj.lastResult as SourceSyncResult) : null),
      lastError: typeof obj.lastError === 'string' ? obj.lastError : null,
    };
  }

  private jsonObject(v: unknown): Record<string, unknown> {
    return (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}) as Record<string, unknown>;
  }

  private async getSchedule(): Promise<AfricanFinancialsSchedule> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: AFRICAN_FINANCIALS_SCHEDULE_KEY }, select: { value: true } });
    return this.parseSchedule(row?.value);
  }

  private async setSchedule(ctx: RequestContext, schedule: AfricanFinancialsSchedule): Promise<void> {
    const before = await this.getSchedule();
    await this.prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { key: AFRICAN_FINANCIALS_SCHEDULE_KEY },
        create: { key: AFRICAN_FINANCIALS_SCHEDULE_KEY, value: schedule as unknown as Prisma.InputJsonValue, updatedById: ctx.userId },
        update: { value: schedule as unknown as Prisma.InputJsonValue, updatedById: ctx.userId },
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'MarketDataSourceJob',
          entityId: AFRICAN_FINANCIALS_JOB_ID,
          action: 'AFRICAN_FINANCIALS_SCHEDULE_UPDATED',
          before,
          after: schedule,
        },
        tx,
      );
    });
  }

  private async getStatus(): Promise<AfricanFinancialsJobStatus> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: AFRICAN_FINANCIALS_STATUS_KEY }, select: { value: true } });
    return this.parseStatus(row?.value);
  }

  private async setStatus(status: AfricanFinancialsJobStatus): Promise<void> {
    await this.prisma.systemSetting.upsert({
      where: { key: AFRICAN_FINANCIALS_STATUS_KEY },
      create: { key: AFRICAN_FINANCIALS_STATUS_KEY, value: status as unknown as Prisma.InputJsonValue },
      update: { value: status as unknown as Prisma.InputJsonValue },
    });
  }

  private scheduleInstant(schedule: AfricanFinancialsSchedule, date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), schedule.hourUtc, schedule.minuteUtc, 0, 0));
  }

  private nextRunAt(schedule: AfricanFinancialsSchedule, now: Date): string | null {
    if (!schedule.enabled) return null;
    const at = this.scheduleInstant(schedule, now);
    if (at.getTime() <= now.getTime()) at.setUTCDate(at.getUTCDate() + 1);
    return at.toISOString();
  }

  private dueNow(schedule: AfricanFinancialsSchedule, status: AfricanFinancialsJobStatus, now: Date): boolean {
    if (!schedule.enabled || status.running) return false;
    const at = this.scheduleInstant(schedule, now);
    if (now.getTime() < at.getTime()) return false;
    if (!status.lastRunStartedAt) return true;
    return new Date(status.lastRunStartedAt).getTime() < at.getTime();
  }

  async africanFinancialsJob() {
    const [schedule, status, events] = await Promise.all([
      this.getSchedule(),
      this.getStatus(),
      this.prisma.auditEvent.findMany({
        where: {
          entityType: 'MarketDataSourceJob',
          entityId: AFRICAN_FINANCIALS_JOB_ID,
          action: { in: ['AFRICAN_FINANCIALS_SYNC_COMPLETED', 'AFRICAN_FINANCIALS_SYNC_FAILED'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);
    const now = new Date();
    return {
      jobId: AFRICAN_FINANCIALS_JOB_ID,
      schedule: { ...schedule, nextRunAt: this.nextRunAt(schedule, now), dueNow: this.dueNow(schedule, status, now) },
      status,
      runs: events.map((e) => {
        const metadata = this.jsonObject(e.metadata);
        return {
          id: e.id,
          createdAt: e.createdAt,
          action: e.action,
          trigger: metadata.trigger === 'SCHEDULED' ? 'SCHEDULED' : 'MANUAL',
          startedAt: typeof metadata.startedAt === 'string' ? metadata.startedAt : null,
          completedAt: typeof metadata.completedAt === 'string' ? metadata.completedAt : null,
          durationMs: typeof metadata.durationMs === 'number' ? metadata.durationMs : null,
          rowsRead: typeof metadata.rowsRead === 'number' ? metadata.rowsRead : null,
          pricesUpserted: typeof metadata.pricesUpserted === 'number' ? metadata.pricesUpserted : null,
          asOf: typeof metadata.asOf === 'string' ? metadata.asOf : null,
          message: typeof metadata.message === 'string' ? metadata.message : null,
        };
      }),
    };
  }

  async updateAfricanFinancialsSchedule(ctx: RequestContext, input: { enabled?: boolean; hourUtc?: number; minuteUtc?: number }) {
    const current = await this.getSchedule();
    const next = this.parseSchedule({
      enabled: input.enabled === undefined ? current.enabled : input.enabled,
      hourUtc: input.hourUtc === undefined ? current.hourUtc : input.hourUtc,
      minuteUtc: input.minuteUtc === undefined ? current.minuteUtc : input.minuteUtc,
    });
    await this.setSchedule(ctx, next);
    return this.africanFinancialsJob();
  }

  async runScheduledAfricanFinancialsIfDue(): Promise<boolean> {
    const [schedule, status] = await Promise.all([this.getSchedule(), this.getStatus()]);
    if (!this.dueNow(schedule, status, new Date())) return false;
    await this.syncAfricanFinancials(null, false, 'SCHEDULED');
    return true;
  }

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
    return { data, summary: { securities: data.length, withHistory, withoutHistory: data.length - withHistory, latestBar } };
  }

  /** Stored bars of one security within `days` calendar days of its latest bar. */
  async priceHistory(ticker: string, days: number) {
    const sec = await this.prisma.security.findFirst({ where: { ticker: { equals: ticker.trim(), mode: 'insensitive' } }, select: { id: true, ticker: true, name: true, currency: true } });
    if (!sec) throw new NotFoundException(`Security "${ticker}" not found`);
    const bars = await this.prices.series(sec.id, days);
    return { ticker: sec.ticker, name: sec.name, securityId: sec.id, currency: sec.currency, days, count: bars.length, bars };
  }

  // ── source sync (AfricanFinancials) ─────────────────────────────────────

  private stripHtml(v: string): string {
    return v
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&#8217;/g, '\'')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, '\'')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private numberFrom(v: string): Prisma.Decimal | null {
    const raw = v.replace(/,/g, '').trim();
    if (!raw || !NUM.test(raw)) return null;
    return new Prisma.Decimal(raw);
  }

  private parseAfricanFinancialsTable(contentHtml: string, meta: (typeof AFRICAN_FINANCIALS_SOURCES)[number]): SourceRow[] {
    const rows: SourceRow[] = [];
    const body = contentHtml.match(/<tbody[^>]*class="wpv-loop[^"]*"[^>]*>([\s\S]*?)<\/tbody>/i)?.[1];
    if (!body) return rows;
    const tr = body.match(/<tr>([\s\S]*?)<\/tr>/gi) ?? [];
    for (const rowHtml of tr) {
      const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => this.stripHtml(m[1] ?? ''));
      if (cells.length < 8) continue;
      const title = rowHtml.match(/title="([^"]+)"/i)?.[1] ?? '';
      const titleParts = title.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
      const marketCode = titleParts?.[2]?.trim() ?? '';
      const tickerStem = marketCode.split('.')[0] ?? cells[0] ?? '';
      if (!tickerStem) continue;
      const suffix = meta.exchange === 'VFEX' ? 'VX' : 'ZW';
      const ticker = `${tickerStem.toUpperCase()}.${suffix}`;
      const name = this.stripHtml(titleParts?.[1] ?? cells[0] ?? tickerStem);
      const closeCents = this.numberFrom(cells[1] ?? '');
      const volume = this.numberFrom(cells[4] ?? '') ?? new Prisma.Decimal(0);
      if (!closeCents || closeCents.lt(0)) continue;
      const updatedRaw = cells[7] ?? '';
      const updatedDate = new Date(`${updatedRaw} UTC`);
      if (Number.isNaN(updatedDate.getTime())) continue;
      rows.push({
        ticker,
        name,
        exchange: meta.exchange,
        currency: meta.currency,
        sector: (cells[6] ?? '').trim() || null,
        updated: toISODate(updatedDate),
        close: closeCents.div(CENTS_FACTOR).toDecimalPlaces(6),
        volume: volume.toDecimalPlaces(2),
        source: meta.source,
      });
    }
    return rows;
  }

  async syncAfricanFinancials(ctx: RequestContext | null, dryRun = false, trigger: SyncTrigger = 'MANUAL'): Promise<SourceSyncResult> {
    if (!dryRun) {
      if (this.afSyncBusy) throw new ConflictException('AfricanFinancials sync already running');
      const status = await this.getStatus();
      if (status.running) throw new ConflictException('AfricanFinancials sync already running');
    }

    const startedAt = new Date();
    const startedIso = startedAt.toISOString();
    if (!dryRun) {
      this.afSyncBusy = true;
      try {
        await this.setStatus({
          ...(await this.getStatus()),
          running: true,
          currentRunStartedAt: startedIso,
          lastRunStartedAt: startedIso,
          lastError: null,
        });
        await this.audit.recordBestEffort({
          ctx,
          entityType: 'MarketDataSourceJob',
          entityId: AFRICAN_FINANCIALS_JOB_ID,
          action: 'AFRICAN_FINANCIALS_SYNC_STARTED',
          metadata: { trigger, startedAt: startedIso },
        });
      } catch (e) {
        this.afSyncBusy = false;
        throw e;
      }
    }

    try {
      const result = await this.syncAfricanFinancialsCore(ctx, dryRun);
      if (!dryRun) {
        const completedAt = new Date();
        const completedIso = completedAt.toISOString();
        const durationMs = completedAt.getTime() - startedAt.getTime();
        const runStatus: RunStatus = result.rowsRead > 0 ? 'SUCCEEDED' : 'FAILED';
        const message = runStatus === 'SUCCEEDED' ? 'Sync completed' : result.rejected.map((r) => `${r.source}: ${r.reason}`).join(' ; ') || 'No rows imported';
        try {
          await this.setStatus({
            running: false,
            currentRunStartedAt: null,
            lastRunStartedAt: startedIso,
            lastRunCompletedAt: completedIso,
            lastRunStatus: runStatus,
            lastResult: result,
            lastError: runStatus === 'FAILED' ? message : null,
          });
          await this.audit.recordBestEffort({
            ctx,
            entityType: 'MarketDataSourceJob',
            entityId: AFRICAN_FINANCIALS_JOB_ID,
            action: runStatus === 'SUCCEEDED' ? 'AFRICAN_FINANCIALS_SYNC_COMPLETED' : 'AFRICAN_FINANCIALS_SYNC_FAILED',
            metadata: {
              trigger,
              startedAt: startedIso,
              completedAt: completedIso,
              durationMs,
              rowsRead: result.rowsRead,
              pricesUpserted: result.pricesInserted + result.pricesUpdated,
              asOf: result.asOf,
              rejected: result.rejected,
              message,
            },
          });
        } catch (statusError) {
          this.log.error(`AfricanFinancials sync status update failed: ${(statusError as Error).message}`);
        }
      }
      return result;
    } catch (e) {
      if (!dryRun) {
        const completedAt = new Date().toISOString();
        const reason = e instanceof Error ? e.message : 'Sync failed';
        try {
          await this.setStatus({
            running: false,
            currentRunStartedAt: null,
            lastRunStartedAt: startedIso,
            lastRunCompletedAt: completedAt,
            lastRunStatus: 'FAILED',
            lastResult: null,
            lastError: reason,
          });
          await this.audit.recordBestEffort({
            ctx,
            entityType: 'MarketDataSourceJob',
            entityId: AFRICAN_FINANCIALS_JOB_ID,
            action: 'AFRICAN_FINANCIALS_SYNC_FAILED',
            metadata: { trigger, startedAt: startedIso, completedAt, message: reason },
          });
        } catch (statusError) {
          this.log.error(`AfricanFinancials sync failure status update failed: ${(statusError as Error).message}`);
        }
      }
      throw e;
    } finally {
      if (!dryRun) this.afSyncBusy = false;
    }
  }

  private async syncAfricanFinancialsCore(ctx: RequestContext | null, dryRun: boolean): Promise<SourceSyncResult> {
    const allRows: SourceRow[] = [];
    const rejected: Array<{ source: string; reason: string }> = [];
    for (const src of AFRICAN_FINANCIALS_SOURCES) {
      try {
        const res = await fetch(src.endpoint, {
          signal: AbortSignal.timeout(20_000),
          headers: {
            Accept: 'application/json',
            'User-Agent': 'NexusMarketDataSync/1.0 (+https://matanho-asset.matanho.com)',
          },
        });
        if (!res.ok) {
          rejected.push({ source: src.source, reason: `HTTP ${res.status}` });
          continue;
        }
        const data = (await res.json()) as Array<{ content?: { rendered?: string } }>;
        const html = data[0]?.content?.rendered;
        if (!html) {
          rejected.push({ source: src.source, reason: 'No table payload in page content' });
          continue;
        }
        const parsed = this.parseAfricanFinancialsTable(html, src);
        if (!parsed.length) rejected.push({ source: src.source, reason: 'No rows parsed from source table' });
        allRows.push(...parsed);
      } catch (e) {
        rejected.push({ source: src.source, reason: e instanceof Error ? e.message : 'Fetch failed' });
      }
    }

    const byTickerDate = new Map<string, SourceRow>();
    for (const row of allRows) byTickerDate.set(`${row.ticker}|${row.updated}`, row);
    const rows = [...byTickerDate.values()];
    const asOf = rows.reduce<string | null>((acc, r) => (!acc || r.updated > acc ? r.updated : acc), null);
    if (!rows.length) {
      return { dryRun, rowsRead: 0, asOf: null, securitiesCreated: 0, securitiesUpdated: 0, pricesInserted: 0, pricesUpdated: 0, rejected, conflicts: [] };
    }

    // The previous version did 3 to 4 database round trips PER SECURITY inside one interactive transaction. At about 0.45 s per
    // round trip to the hosted database that is minutes for ~150 securities, and Prisma closed the transaction mid-run
    // (P2028 "Transaction not found"). Now: two reads, the decisions are made in memory, and the writes are a handful of bulk
    // statements inside one short transaction (explicit timeout), so the cost no longer grows with the number of securities.
    const tickers = [...new Set(rows.map((r) => r.ticker))];
    const existingList = await this.prisma.security.findMany({
      where: { ticker: { in: tickers } },
      select: { id: true, ticker: true, name: true, exchange: true, currency: true, sector: true, isActive: true, priceDate: true, lastPrice: true, priceSource: true },
    });
    const existingByTicker = new Map(existingList.map((x) => [x.ticker, x]));
    const wantedDates = [...new Set(rows.map((r) => r.updated))].map((d) => dateOnly(d));
    const priorList = existingList.length
      ? await this.prisma.securityPrice.findMany({
          where: { securityId: { in: existingList.map((x) => x.id) }, date: { in: wantedDates } },
          select: { id: true, securityId: true, date: true, open: true, high: true, low: true, close: true, volume: true, source: true },
        })
      : [];
    const priorByKey = new Map(priorList.map((x) => [`${x.securityId}|${toISODate(x.date)}`, x]));

    // oldest first, so when one ticker appears for several dates the latest row becomes the master record
    const ordered = [...rows].sort((x, y) => (x.updated < y.updated ? -1 : x.updated > y.updated ? 1 : 0));
    const createByTicker = new Map<string, Prisma.SecurityCreateManyInput>();
    const secUpdates = new Map<string, { id: string; name: string; exchange: string; currency: string; sector: string | null; promote: boolean; lastPrice: string; priceDate: string; priceSource: string }>();
    const priceInserts: Array<{ ticker: string; securityId: string | null; row: SourceRow }> = [];
    const conflicts: NonNullable<SourceSyncResult['conflicts']> = [];
    const priceUpdates: Array<{ id: string; row: SourceRow }> = [];

    for (const r of ordered) {
      const existing = existingByTicker.get(r.ticker);
      if (existing && existing.currency !== r.currency) {
        // Never overwrite the currency (or the price scale) of a security that already exists: portfolios hold it in that
        // currency. The source's quote is reported for a person to resolve (for example a separate ZWG listing).
        conflicts.push({ ticker: r.ticker, name: r.name, existingCurrency: existing.currency, sourceCurrency: r.currency, sourcePrice: r.close.toString() });
        continue;
      }
      if (!existing) {
        createByTicker.set(r.ticker, {
          ticker: r.ticker,
          name: r.name,
          assetClass: 'EQUITY',
          currency: r.currency,
          exchange: r.exchange,
          sector: r.sector,
          isActive: true,
          lastPrice: r.close,
          priceDate: dateOnly(r.updated),
          priceSource: r.source,
        });
        priceInserts.push({ ticker: r.ticker, securityId: null, row: r });
        continue;
      }

      const existingPriceDate = existing.priceDate ? toISODate(existing.priceDate) : null;
      const shouldPromoteMaster = !existingPriceDate || existingPriceDate <= r.updated;
      // rewriting the master price with the identical value is not a change: only count and write real differences
      const masterDiffers = !existing.lastPrice.eq(r.close) || existingPriceDate !== r.updated || existing.priceSource !== r.source;
      const securityNeedsUpdate =
        existing.name !== r.name ||
        existing.exchange !== r.exchange ||
        existing.currency !== r.currency ||
        (existing.sector ?? null) !== r.sector ||
        !existing.isActive ||
        (shouldPromoteMaster && masterDiffers);
      if (securityNeedsUpdate) {
        secUpdates.set(existing.id, {
          id: existing.id,
          name: r.name,
          exchange: r.exchange,
          currency: r.currency,
          sector: r.sector,
          promote: shouldPromoteMaster,
          lastPrice: r.close.toString(),
          priceDate: r.updated,
          priceSource: r.source,
        });
      }

      const prior = priorByKey.get(`${existing.id}|${r.updated}`);
      if (!prior) priceInserts.push({ ticker: r.ticker, securityId: existing.id, row: r });
      else if (!prior.open.eq(r.close) || !prior.high.eq(r.close) || !prior.low.eq(r.close) || !prior.close.eq(r.close) || !prior.volume.eq(r.volume) || prior.source !== r.source) priceUpdates.push({ id: prior.id, row: r });
    }

    const securitiesCreated = createByTicker.size;
    const securitiesUpdated = secUpdates.size;
    const pricesInserted = priceInserts.length;
    const pricesUpdated = priceUpdates.length;

    if (!dryRun && (securitiesCreated || securitiesUpdated || pricesInserted || pricesUpdated)) {
      await this.prisma.$transaction(
        async (tx) => {
          // new securities (one statement), then their ids (one statement)
          const newIds = new Map<string, string>();
          if (createByTicker.size) {
            await tx.security.createMany({ data: [...createByTicker.values()], skipDuplicates: true });
            const made = await tx.security.findMany({ where: { ticker: { in: [...createByTicker.keys()] } }, select: { id: true, ticker: true } });
            for (const m of made) newIds.set(m.ticker, m.id);
          }

          // changed securities (one statement): names, exchange, sector, reactivation, and the master price only when this row is not older
          if (secUpdates.size) {
            const u = [...secUpdates.values()];
            await tx.$executeRaw`
              UPDATE "Security" AS s SET
                "name" = v.name,
                "exchange" = v.exchange,
                "currency" = v.currency,
                "sector" = NULLIF(v.sector, ''),
                "isActive" = true,
                "lastPrice" = CASE WHEN v.promote THEN v.last_price ELSE s."lastPrice" END,
                "priceDate" = CASE WHEN v.promote THEN v.price_date ELSE s."priceDate" END,
                "priceSource" = CASE WHEN v.promote THEN v.price_source ELSE s."priceSource" END,
                "updatedAt" = NOW()
              FROM unnest(
                ${u.map((x) => x.id)}::text[], ${u.map((x) => x.name)}::text[], ${u.map((x) => x.exchange)}::text[], ${u.map((x) => x.currency)}::text[],
                ${u.map((x) => x.sector ?? '')}::text[], ${u.map((x) => x.promote)}::boolean[], ${u.map((x) => x.lastPrice)}::numeric[],
                ${u.map((x) => x.priceDate)}::date[], ${u.map((x) => x.priceSource)}::text[]
              ) AS v(id, name, exchange, currency, sector, promote, last_price, price_date, price_source)
              WHERE s.id = v.id`;
          }

          // new daily prices (one statement; the unique [securityId, date] makes a re-run harmless)
          if (priceInserts.length) {
            await tx.securityPrice.createMany({
              data: priceInserts.map((p) => ({
                securityId: (p.securityId ?? newIds.get(p.ticker))!,
                date: dateOnly(p.row.updated),
                open: p.row.close,
                high: p.row.close,
                low: p.row.close,
                close: p.row.close,
                volume: p.row.volume,
                source: p.row.source,
              })),
              skipDuplicates: true,
            });
          }

          // corrected daily prices (one statement)
          if (priceUpdates.length) {
            await tx.$executeRaw`
              UPDATE "SecurityPrice" AS p SET "open" = v.px, "high" = v.px, "low" = v.px, "close" = v.px, "volume" = v.vol, "source" = v.src
              FROM unnest(${priceUpdates.map((x) => x.id)}::text[], ${priceUpdates.map((x) => x.row.close.toString())}::numeric[], ${priceUpdates.map((x) => x.row.volume.toString())}::numeric[], ${priceUpdates.map((x) => x.row.source)}::text[]) AS v(id, px, vol, src)
              WHERE p.id = v.id`;
          }

          await this.audit.record(
            {
              ctx: ctx ?? null,
              entityType: 'MarketData',
              action: 'PRICES_IMPORTED',
              after: { source: 'AfricanFinancials (ZSE + VFEX)', rowsRead: rows.length, securitiesCreated, securitiesUpdated, pricesInserted, pricesUpdated, asOf, rejected, currencyConflicts: conflicts.map((c) => c.ticker) },
            },
            tx,
          );
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    }

    return { dryRun, rowsRead: rows.length, asOf, securitiesCreated, securitiesUpdated, pricesInserted, pricesUpdated, rejected, conflicts };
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
