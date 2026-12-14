import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { MarketSourceKey } from '@nexus/shared';
import { randomBytes } from 'crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { dateOnly } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { PASTE_MAX_BYTES, PASTE_MAX_ROWS, PasteError, parsePaste } from './paste';
import { DEFAULT_SCHEDULE, SCHEDULE_KEY, STATE_KEY, dueNow, intradayDue, nextIntradayAt, nextRunAt, parseIntraday, parseSchedule, type Intraday, type Schedule } from './schedule';
import { getSource, MARKET_SOURCES } from './sources/registry';
import { accessConfigured, exchangeFromTitle, pageMetaOf, readPage, snapshotOf, titleOf, type Acquisition, type PageReading, type PageSnapshot } from './sources/african-financials.source';
import { harareDate, harareMinutes, harareWeekday } from './sources/html';
import { mansaConfigured } from './sources/mansa.source';
import { PAGE_IMPORT_KEY, PAGE_IMPORT_LABEL, SOURCE_LABELS, type Exchange, type FetchContext, type MarketSource, type PageReport, type SourceFetch, type SourceOutcome, type SourceRow } from './sources/types';
import { planRun, resolveRows, type ExistingSecurity, type Plan, type PlanInput, type PriorBar, type RowDecision } from './sync-plan';

type Db = Prisma.TransactionClient;
export type RunTrigger = 'MANUAL' | 'SCHEDULE' | 'BACKFILL';
export type RunStatus = 'SUCCESS' | 'PARTIAL' | 'FAILED';
const EXCHANGES: Exchange[] = ['ZSE', 'VFEX'];
const LOCK_STALE_MINUTES = 20;
/** The official market snapshot (status, index, movers: a few extra API calls) is taken once a day, on the first run after the 16:00 close. */
const SNAPSHOT_FROM_MINUTES = 16 * 60;
const cuidLike = () => `c${randomBytes(12).toString('hex')}`;
const MAX_LIST = 100;

export interface SourceRunSummary {
  key: string;
  label: string;
  status: RunStatus | 'SKIPPED';
  outcome: SourceOutcome | 'SKIPPED';
  message: string | null;
  rowsRead: number;
  rowsWritten: number;
  securitiesCreated: number;
  securitiesUpdated: number;
  securitiesDeactivated: number;
  pricesInserted: number;
  pricesUpdated: number;
  durationMs: number;
  asOf: string | null;
  perExchange: Record<string, { read: number; written: number; created: number }>;
  pages: PageReport[];
  runId: string | null;
}

export interface RunSummary {
  runGroup: string | null;
  trigger: RunTrigger;
  dryRun: boolean;
  status: RunStatus | 'SKIPPED';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  sources: SourceRunSummary[];
  discrepancies: Plan['discrepancies'];
  conflicts: Plan['conflicts'];
  warnings: string[];
  rejected: Array<{ source: string; reason: string }>;
  deactivated: Array<{ ticker: string; missedSyncs: number }>;
  error: string | null;
}

interface MissResult {
  increments: Array<{ id: string; missedSyncs: number }>;
  deactivate: Array<{ id: string; ticker: string; exchange: string; missedSyncs: number }>;
  warnings: string[];
  counted: boolean;
}

const statusOf = (o: SourceOutcome): RunStatus => (o === 'OK' ? 'SUCCESS' : o === 'PARTIAL' ? 'PARTIAL' : 'FAILED');
const short = (m: string) => (m.length > 300 ? `${m.slice(0, 297)}...` : m);
const json = <T>(v: T): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const labelToKey = (label: string): string | null => {
  const l = label.toLowerCase();
  if (l.startsWith('zse website')) return 'ZSE_PUBLIC';
  if (l.startsWith('african markets')) return 'AFRICAN_MARKETS';
  if (l.startsWith('africanfinancials')) return 'AFRICAN_FINANCIALS';
  if (l.startsWith('afx.kwayisi')) return 'AFX_KWAYISI';
  if (l.startsWith('mansa')) return 'MANSA_API';
  if (l.startsWith('manual paste')) return 'MANUAL_PASTE';
  return null;
};

/**
 * The market data run: reads the enabled source adapters, merges their rows (precedence, discrepancies, the currency rule), writes the result
 * in a few bulk statements inside one transaction, keeps `lastSeenAt` / `missedSyncs` current and records one `MarketSourceRun` per source.
 * One run at a time across every instance (a lock row in `SystemSetting`, taken atomically in the database).
 */
@Injectable()
export class MarketSyncService {
  private readonly log = new Logger('MarketSync');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ── lock and state ──────────────────────────────────────────────────────────

  private async acquireLock(by: string, scheduled: boolean, intraday = false): Promise<boolean> {
    const now = new Date().toISOString();
    // the intraday job keeps its own clock so it never moves the daily run's "already started today" marker
    const patch = JSON.stringify({ running: true, runningSince: now, runningBy: by, ...(intraday ? { lastIntradayStartedAt: now } : scheduled ? { lastScheduledStartedAt: now } : {}) });
    const n = await this.prisma.$executeRaw`
      INSERT INTO "SystemSetting" ("key", "value", "createdAt", "updatedAt") VALUES (${STATE_KEY}, ${patch}::jsonb, NOW(), NOW())
      ON CONFLICT ("key") DO UPDATE SET "value" = "SystemSetting"."value" || ${patch}::jsonb, "updatedAt" = NOW()
      WHERE COALESCE("SystemSetting"."value"->>'running', 'false') <> 'true'
         OR ("SystemSetting"."value"->>'runningSince')::timestamptz < NOW() - INTERVAL '20 minutes'`;
    return n > 0;
  }

  private async releaseLock(): Promise<void> {
    const patch = JSON.stringify({ running: false, runningSince: null, finishedAt: new Date().toISOString() });
    await this.prisma.$executeRaw`UPDATE "SystemSetting" SET "value" = "value" || ${patch}::jsonb, "updatedAt" = NOW() WHERE "key" = ${STATE_KEY}`;
  }

  private async readState() {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: STATE_KEY }, select: { value: true } });
    const o = (row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? row.value : {}) as Record<string, unknown>;
    const since = typeof o.runningSince === 'string' ? o.runningSince : null;
    const stale = since ? Date.now() - new Date(since).getTime() > LOCK_STALE_MINUTES * 60_000 : false;
    return {
      running: o.running === true && !stale,
      runningSince: o.running === true && !stale ? since : null,
      runningBy: o.running === true && !stale && typeof o.runningBy === 'string' ? o.runningBy : null,
      lastScheduledStartedAt: typeof o.lastScheduledStartedAt === 'string' ? o.lastScheduledStartedAt : null,
      lastIntradayStartedAt: typeof o.lastIntradayStartedAt === 'string' ? o.lastIntradayStartedAt : null,
      lastSnapshotDay: typeof o.lastSnapshotDay === 'string' ? o.lastSnapshotDay : null,
    };
  }

  private async patchState(patch: Record<string, unknown>): Promise<void> {
    const p = JSON.stringify(patch);
    await this.prisma.$executeRaw`UPDATE "SystemSetting" SET "value" = "value" || ${p}::jsonb, "updatedAt" = NOW() WHERE "key" = ${STATE_KEY}`;
  }

  // ── schedule ────────────────────────────────────────────────────────────────

  async getSchedule(): Promise<Schedule> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: SCHEDULE_KEY }, select: { value: true } });
    return parseSchedule(row?.value);
  }

  async updateSchedule(ctx: RequestContext, input: { enabled?: boolean; hourUtc?: number; minuteUtc?: number; weekdaysOnly?: boolean; intraday?: Partial<Intraday> }) {
    const current = await this.getSchedule();
    const enabled = input.enabled ?? current.enabled;
    const next = parseSchedule({
      enabled,
      hourUtc: input.hourUtc ?? current.hourUtc,
      minuteUtc: input.minuteUtc ?? current.minuteUtc,
      weekdaysOnly: input.weekdaysOnly ?? current.weekdaysOnly,
      intraday: parseIntraday({ ...current.intraday, ...(input.intraday ?? {}) }),
      ...(enabled ? {} : { pausedAt: current.enabled ? new Date().toISOString() : current.pausedAt, pausedBy: current.enabled ? ctx.email : current.pausedBy }),
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key: SCHEDULE_KEY }, create: { key: SCHEDULE_KEY, value: json(next), updatedById: ctx.userId }, update: { value: json(next), updatedById: ctx.userId } });
      await this.audit.record({ ctx, entityType: 'MarketDataSourceJob', entityId: 'market-sources', action: 'MARKET_SOURCE_SCHEDULE_UPDATED', before: current, after: next }, tx);
    });
    return next;
  }

  /** Called every minute by the in-process runner. True when a scheduled run was executed. */
  async runScheduledIfDue(): Promise<boolean> {
    const [schedule, state] = await Promise.all([this.getSchedule(), this.readState()]);
    if (state.running) return false;
    const now = new Date();
    try {
      if (dueNow(schedule, state.lastScheduledStartedAt, now)) {
        await this.run(null, { trigger: 'SCHEDULE' });
        return true;
      }
      // the intraday job: only the sources that refresh during the day (an API with its own request budget), never the page scrapers
      if (intradayDue(schedule, state.lastIntradayStartedAt, now)) {
        const cfg = await this.settings.get('marketdata.sources');
        const keys = MARKET_SOURCES.filter((x) => x.cadence === 'INTRADAY' && x.isReady?.() !== false && cfg.enabled.includes(x.key)).map((x) => x.key);
        if (!keys.length) return false;
        await this.run(null, { trigger: 'SCHEDULE', keys, intraday: true });
        return true;
      }
      return false;
    } catch (e) {
      if (e instanceof ConflictException) return false;
      // a source still inside its courtesy gap or daily cap is not an error for a scheduled tick
      if (e instanceof HttpException && e.getStatus() === 429) return false;
      throw e;
    }
  }

  // ── politeness ──────────────────────────────────────────────────────────────

  /** Per source: when it may be read again, from the runs that actually reached its site (a run against another host, for example a test server, does not count). */
  private async politeness(sources: MarketSource[], now: Date, scheduled = false): Promise<Map<string, { until: Date; reason: string }>> {
    const out = new Map<string, { until: Date; reason: string }>();
    const rows = await this.prisma.marketSourceRun.findMany({
      where: { sourceKey: { in: sources.map((s) => s.key) }, startedAt: { gte: new Date(now.getTime() - 48 * 3_600_000) } },
      select: { sourceKey: true, startedAt: true, details: true },
      orderBy: { startedAt: 'desc' },
    });
    for (const s of sources) {
      const reached = rows.filter((r) => {
        const pages = ((r.details as { pages?: PageReport[] } | null)?.pages ?? []) as PageReport[];
        return pages.some((p) => p.status !== null && s.hosts.includes(p.host));
      });
      if (!reached.length) continue;
      const last = reached[0]!.startedAt;
      if (s.policy.dailyCap) {
        const today = harareDate(now);
        const todays = reached.filter((r) => harareDate(r.startedAt) === today).length;
        if (todays >= s.policy.dailyCap) {
          const until = new Date(new Date(`${today}T00:00:00.000Z`).getTime() + 24 * 3_600_000 - 2 * 3_600_000);
          out.set(s.key, { until, reason: s.cadence === 'INTRADAY' ? `${s.label} was already read ${todays} times today (the daily limit that keeps it inside its free request quota); it can be read again tomorrow` : `${s.label} may be read once a day (its robots.txt asks for a 60 second crawl delay); it was read today at ${last.toISOString().slice(11, 16)} UTC` });
          continue;
        }
      }
      // the daily scheduled run does not read again a source that was read by hand a moment ago (3 hours), whatever its own courtesy gap
      // (an intraday source is read on its own interval, so the 3 hours do not apply to it)
      const gap = Math.max(s.policy.minIntervalMinutes, scheduled && s.cadence !== 'INTRADAY' ? 180 : 0);
      const until = new Date(last.getTime() + gap * 60_000);
      if (until.getTime() > now.getTime()) out.set(s.key, { until, reason: `${s.label} was read ${Math.max(1, Math.round((now.getTime() - last.getTime()) / 60_000))} minute(s) ago; wait ${Math.ceil((until.getTime() - now.getTime()) / 60_000)} more minute(s) before reading it again` });
    }
    return out;
  }

  // ── the run ─────────────────────────────────────────────────────────────────

  async run(ctx: RequestContext | null, opts: { keys?: string[]; trigger: RunTrigger; dryRun?: boolean; intraday?: boolean }): Promise<RunSummary> {
    const dryRun = opts.dryRun === true;
    const cfg = await this.settings.get('marketdata.sources');
    let sources: MarketSource[];
    if (opts.keys) {
      sources = opts.keys.map((k) => {
        const s = getSource(k);
        if (!s) throw new NotFoundException(`Unknown market data source "${k}"`);
        return s;
      });
    } else sources = MARKET_SOURCES.filter((s) => cfg.enabled.includes(s.key));
    if (!sources.length) throw new BadRequestException('No market data source is enabled. Enable at least one in Settings.');
    const explicitSingle = !!opts.keys && opts.keys.length === 1 && !opts.intraday;

    const started = new Date();
    const guard = await this.politeness(sources, started, opts.trigger === 'SCHEDULE');
    if (explicitSingle && guard.has(sources[0]!.key)) {
      const g = guard.get(sources[0]!.key)!;
      throw new HttpException({ statusCode: 429, message: g.reason, retryAt: g.until.toISOString() }, 429);
    }

    if (!dryRun && !(await this.acquireLock(ctx?.email ?? 'scheduler', opts.trigger === 'SCHEDULE', opts.intraday === true))) {
      throw new ConflictException('A market data run is already in progress. Wait for it to finish.');
    }
    try {
      return await this.runLocked(ctx, sources, guard, { trigger: opts.trigger, dryRun, cfg, started });
    } finally {
      if (!dryRun) await this.releaseLock().catch((e) => this.log.error(`Could not release the run lock: ${(e as Error).message}`));
    }
  }

  private async runLocked(
    ctx: RequestContext | null,
    sources: MarketSource[],
    guard: Map<string, { until: Date; reason: string }>,
    o: { trigger: RunTrigger; dryRun: boolean; cfg: { enabled: MarketSourceKey[]; discrepancyPct: number; missedSyncLimit: number; requestDelayMs: number }; started: Date },
  ): Promise<RunSummary> {
    const { cfg, started } = o;
    const fctx: FetchContext = { delayMs: cfg.requestDelayMs, now: started, memo: new Map(), lastRequestAt: new Map() };
    if (!o.dryRun) {
      const wd = harareWeekday(started);
      fctx.snapshotDue = wd >= 1 && wd <= 5 && harareMinutes(started) >= SNAPSHOT_FROM_MINUTES && (await this.readState()).lastSnapshotDay !== harareDate(started);
    }

    // 1. read every source (one after the other; each adapter makes at most one request per page)
    const reads: Array<{ source: MarketSource; fetch: SourceFetch | null; skipped: string | null; ms: number }> = [];
    for (const s of sources) {
      const g = guard.get(s.key);
      if (g) {
        reads.push({ source: s, fetch: null, skipped: g.reason, ms: 0 });
        continue;
      }
      const t0 = Date.now();
      let fetch: SourceFetch;
      try {
        fetch = await s.fetchQuotes(fctx);
      } catch (e) {
        this.log.error(`${s.key} adapter threw: ${(e as Error).stack ?? (e as Error).message}`);
        fetch = { outcome: 'FAILED', message: 'Unexpected error while reading the source', rows: [], pages: [], warnings: [], coverage: [] };
      }
      this.log.log(`${s.key}: ${fetch.outcome}, ${fetch.rows.length} row(s) in ${Date.now() - t0} ms${fetch.message ? ` (${fetch.message})` : ''}`);
      reads.push({ source: s, fetch, skipped: null, ms: Date.now() - t0 });
    }

    // 2. decisions
    const inputs: PlanInput[] = reads.filter((r) => r.fetch && r.fetch.rows.length).map((r) => ({ sourceKey: r.source.key, rows: r.fetch!.rows }));
    const preWarnings: string[] = [];
    let securities: ExistingSecurity[] = [];
    let plan: Plan = planRun([], [], [], { discrepancyPct: cfg.discrepancyPct, now: started });
    if (inputs.length) {
      securities = await this.loadSecurities();
      const rows = resolveRows(inputs, securities, preWarnings);
      plan = await this.planFor(rows, securities, cfg.discrepancyPct, started);
      plan.warnings.unshift(...preWarnings);
    }

    // 3. missed syncs and deactivation (only when the sources that completely list an exchange all read it successfully today)
    const misses = o.dryRun ? null : await this.missedSyncs(securities, plan, reads, cfg, started);

    // 4. summaries
    const finished = () => new Date();
    const sourceRows = this.summaries(reads, plan, misses);
    const status = this.overall(sourceRows);

    const runGroup = o.dryRun ? null : cuidLike();
    const summary = (extra: Partial<RunSummary> = {}): RunSummary => ({
      runGroup,
      trigger: o.trigger,
      dryRun: o.dryRun,
      status,
      startedAt: started.toISOString(),
      finishedAt: finished().toISOString(),
      durationMs: finished().getTime() - started.getTime(),
      sources: sourceRows,
      discrepancies: plan.discrepancies.slice(0, MAX_LIST),
      conflicts: plan.conflicts.slice(0, MAX_LIST),
      warnings: [...plan.warnings, ...(misses?.warnings ?? [])].slice(0, MAX_LIST),
      rejected: plan.rejected.slice(0, MAX_LIST),
      deactivated: (misses?.deactivate ?? []).map((d) => ({ ticker: d.ticker, missedSyncs: d.missedSyncs })),
      error: null,
      ...extra,
    });
    if (o.dryRun || status === 'SKIPPED') return summary();

    // 5. write (one transaction) and record
    const hasWrites = plan.creates.size || plan.secUpdates.size || plan.priceInserts.length || plan.priceUpdates.length || plan.seenIds.size || misses?.increments.length || misses?.deactivate.length;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          if (hasWrites) await this.writePlan(tx, plan, started, misses);
          const ids = await this.createRunRows(tx, ctx, o.trigger, runGroup!, reads, sourceRows, plan, misses, started);
          sourceRows.forEach((s) => (s.runId = ids.get(s.key) ?? null));
          await this.audit.record(
            {
              ctx,
              entityType: 'MarketSourceRun',
              entityId: runGroup!,
              action: 'MARKET_SOURCE_RUN',
              after: {
                trigger: o.trigger,
                status,
                sources: sourceRows.filter((s) => s.status !== 'SKIPPED').map((s) => ({ key: s.key, status: s.status, outcome: s.outcome, rowsRead: s.rowsRead, rowsWritten: s.rowsWritten, securitiesCreated: s.securitiesCreated, securitiesDeactivated: s.securitiesDeactivated })),
                currencyConflicts: plan.conflicts.map((c) => c.ticker),
                discrepancies: plan.discrepancies.length,
              },
            },
            tx,
          );
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (e) {
      const reason = short(e instanceof Error ? e.message.split('\n').filter(Boolean).slice(-1)[0] ?? 'write failed' : 'write failed');
      this.log.error(`Market data write failed: ${(e as Error).message}`);
      // nothing was written (one transaction); record the failure so the card shows it
      await this.recordWriteFailure(ctx, o.trigger, runGroup!, reads, started, reason).catch((x) => this.log.error(`Could not record the failure: ${(x as Error).message}`));
      sourceRows.forEach((s) => {
        if (s.status !== 'SKIPPED') {
          s.status = 'FAILED';
          s.message = `The prices could not be saved: ${reason}`;
          s.rowsWritten = 0;
          s.securitiesCreated = 0;
        }
      });
      return summary({ status: 'FAILED', error: `The prices could not be saved: ${reason}` });
    }
    // the day's official snapshot is in: do not ask for it again until tomorrow (best effort; a failure only means one more try)
    if (reads.some((r) => r.fetch?.extra?.officialSnapshot === true)) await this.patchState({ lastSnapshotDay: harareDate(started) }).catch(() => undefined);
    return summary();
  }

  private async loadSecurities(): Promise<ExistingSecurity[]> {
    return this.prisma.security.findMany({
      where: { assetClass: { not: 'CASH' } },
      select: { id: true, ticker: true, name: true, exchange: true, currency: true, sector: true, isActive: true, priceDate: true, lastPrice: true, priceSource: true, lastSeenAt: true, missedSyncs: true, assetClass: true },
    });
  }

  private async planFor(rows: ReturnType<typeof resolveRows>, securities: ExistingSecurity[], discrepancyPct: number, now: Date): Promise<Plan> {
    const tickers = new Set(rows.map((r) => r.ticker));
    const ids = securities.filter((s) => tickers.has(s.ticker)).map((s) => s.id);
    const dates = [...new Set(rows.map((r) => r.quoteDate))].map((d) => dateOnly(d));
    const prior: PriorBar[] = ids.length
      ? await this.prisma.securityPrice.findMany({ where: { securityId: { in: ids }, date: { in: dates } }, select: { id: true, securityId: true, date: true, open: true, high: true, low: true, close: true, volume: true, source: true } })
      : [];
    return planRun(rows, securities, prior, { discrepancyPct, now });
  }

  /**
   * A previously synced security that no source listed increments `missedSyncs`; at the limit it is deactivated, but only when nothing
   * depends on it (no holdings, no open orders, no pending corporate action), otherwise it stays active with a warning. Only counted when
   * every enabled source that lists an exchange completely read it successfully in this run, at most once per weekday.
   */
  private async missedSyncs(securities: ExistingSecurity[], plan: Plan, reads: Array<{ source: MarketSource; fetch: SourceFetch | null }>, cfg: { enabled: MarketSourceKey[]; missedSyncLimit: number }, now: Date): Promise<MissResult> {
    const none: MissResult = { increments: [], deactivate: [], warnings: [], counted: false };
    const wd = harareWeekday(now);
    if (wd < 1 || wd > 5) return none;
    const countable = new Set<string>();
    for (const x of EXCHANGES) {
      const expected = MARKET_SOURCES.filter((s) => cfg.enabled.includes(s.key) && s.completeListingFor.includes(x));
      if (expected.length && expected.every((s) => reads.find((r) => r.source.key === s.key)?.fetch?.coverage.includes(x))) countable.add(x);
    }
    if (!countable.size) return none;
    const lastCounted = await this.prisma.marketSourceRun.findFirst({ where: { details: { path: ['countedMisses'], equals: true } }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } });
    if (lastCounted && harareDate(lastCounted.startedAt) === harareDate(now)) return { ...none, counted: false };

    const candidates = securities.filter((s) => s.isActive && s.lastSeenAt && !plan.seenIds.has(s.id) && s.exchange && countable.has(s.exchange));
    const atLimit = candidates.filter((s) => s.missedSyncs + 1 >= cfg.missedSyncLimit);
    const blockers = new Map<string, string[]>();
    if (atLimit.length) {
      const ids = atLimit.map((s) => s.id);
      const [holds, orders, actions] = await Promise.all([
        this.prisma.holding.groupBy({ by: ['securityId'], where: { securityId: { in: ids }, quantity: { gt: 0 } }, _count: { _all: true } }),
        this.prisma.order.groupBy({ by: ['securityId'], where: { securityId: { in: ids }, status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_FILLED'] } }, _count: { _all: true } }),
        this.prisma.corporateAction.groupBy({ by: ['securityId'], where: { securityId: { in: ids }, status: 'ANNOUNCED' }, _count: { _all: true } }),
      ]);
      const add = (id: string, t: string) => blockers.set(id, [...(blockers.get(id) ?? []), t]);
      holds.forEach((h) => add(h.securityId, `${h._count._all} holding${h._count._all === 1 ? '' : 's'}`));
      orders.forEach((h) => add(h.securityId, `${h._count._all} open order${h._count._all === 1 ? '' : 's'}`));
      actions.forEach((h) => add(h.securityId, `${h._count._all} pending corporate action${h._count._all === 1 ? '' : 's'}`));
    }
    const res: MissResult = { increments: [], deactivate: [], warnings: [], counted: true };
    for (const s of candidates) {
      const m = s.missedSyncs + 1;
      res.increments.push({ id: s.id, missedSyncs: m });
      if (m >= cfg.missedSyncLimit) {
        const b = blockers.get(s.id);
        if (b?.length) res.warnings.push(`${s.ticker}: delisted? no source has listed it for ${m} weekday runs, but it is still held (${b.join(', ')}); left active`);
        else res.deactivate.push({ id: s.id, ticker: s.ticker, exchange: s.exchange!, missedSyncs: m });
      }
    }
    return res;
  }

  private summaries(reads: Array<{ source: MarketSource; fetch: SourceFetch | null; skipped: string | null; ms: number }>, plan: Plan, misses: MissResult | null): SourceRunSummary[] {
    const covered = new Set<string>(); // exchange already credited with the deactivations
    return reads.map((r) => {
      const st = plan.stats.get(r.source.key);
      const f = r.fetch;
      const skipped = !f;
      const deact = !skipped && misses ? misses.deactivate.filter((d) => f!.coverage.includes(d.exchange as Exchange) && !covered.has(d.exchange)) : [];
      deact.forEach((d) => covered.add(d.exchange));
      const dates = (f?.rows ?? []).map((x) => x.quoteDate).sort();
      return {
        key: r.source.key,
        label: r.source.label,
        status: skipped ? 'SKIPPED' : statusOf(f!.outcome),
        outcome: skipped ? 'SKIPPED' : f!.outcome,
        message: skipped ? r.skipped : f!.message,
        rowsRead: st?.rowsRead ?? f?.rows.length ?? 0,
        rowsWritten: (st?.pricesInserted ?? 0) + (st?.pricesUpdated ?? 0),
        securitiesCreated: st?.securitiesCreated ?? 0,
        securitiesUpdated: st?.securitiesUpdated ?? 0,
        securitiesDeactivated: deact.length,
        pricesInserted: st?.pricesInserted ?? 0,
        pricesUpdated: st?.pricesUpdated ?? 0,
        durationMs: r.ms,
        asOf: dates.length ? dates[dates.length - 1]! : null,
        perExchange: (st?.perExchange ?? {}) as SourceRunSummary['perExchange'],
        pages: f?.pages ?? [],
        runId: null,
      };
    });
  }

  /** SUCCESS when every source that ran succeeded, PARTIAL when at least one produced rows and another did not, FAILED when none produced rows. */
  private overall(rows: SourceRunSummary[]): RunStatus | 'SKIPPED' {
    const ran = rows.filter((r) => r.status !== 'SKIPPED');
    if (!ran.length) return 'SKIPPED';
    if (ran.every((r) => r.status === 'SUCCESS')) return 'SUCCESS';
    return ran.some((r) => r.rowsRead > 0) ? 'PARTIAL' : 'FAILED';
  }

  // ── writes ──────────────────────────────────────────────────────────────────

  /** The lead's bulk write path, generalised to several sources: a few statements, no per-security round trips. Runs inside the caller's transaction. */
  private async writePlan(tx: Db, plan: Plan, now: Date, misses: MissResult | null): Promise<void> {
    const chunks = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_x, i) => a.slice(i * n, i * n + n));

    // new securities, then their ids
    const newIds = new Map<string, string>();
    if (plan.creates.size) {
      for (const c of chunks([...plan.creates.values()], 500)) await tx.security.createMany({ data: c, skipDuplicates: true });
      const made = await tx.security.findMany({ where: { ticker: { in: [...plan.creates.keys()] } }, select: { id: true, ticker: true } });
      for (const m of made) newIds.set(m.ticker, m.id);
    }

    // changed securities: names, exchange, sector, reactivation and (when this row is not older) the master price. Never the currency.
    for (const c of chunks([...plan.secUpdates.values()], 100)) {
      await tx.$executeRaw`
        UPDATE "Security" AS s SET
          "name" = v.name,
          "exchange" = v.exchange,
          "sector" = NULLIF(v.sector, ''),
          "isActive" = true,
          "lastPrice" = CASE WHEN v.promote THEN v.last_price ELSE s."lastPrice" END,
          "priceDate" = CASE WHEN v.promote THEN v.price_date ELSE s."priceDate" END,
          "priceSource" = CASE WHEN v.promote THEN v.price_source ELSE s."priceSource" END,
          "updatedAt" = NOW()
        FROM unnest(
          ${c.map((x) => x.id)}::text[], ${c.map((x) => x.name)}::text[], ${c.map((x) => x.exchange)}::text[], ${c.map((x) => x.sector ?? '')}::text[],
          ${c.map((x) => x.promote)}::boolean[], ${c.map((x) => x.lastPrice)}::numeric[], ${c.map((x) => x.priceDate)}::date[], ${c.map((x) => x.priceSource)}::text[]
        ) AS v(id, name, exchange, sector, promote, last_price, price_date, price_source)
        WHERE s.id = v.id`;
    }

    // new daily prices (the unique [securityId, date] makes a re-run harmless)
    for (const c of chunks(plan.priceInserts, 500)) {
      await tx.securityPrice.createMany({
        data: c.map((p) => ({
          securityId: (p.securityId ?? newIds.get(p.ticker))!,
          date: dateOnly(p.row.quoteDate),
          open: p.row.open ?? p.row.close,
          high: p.row.high ?? p.row.close,
          low: p.row.low ?? p.row.close,
          close: p.row.close,
          volume: p.row.volume,
          source: p.row.rawSource,
        })),
        skipDuplicates: true,
      });
    }

    // corrected daily prices
    for (const c of chunks(plan.priceUpdates, 100)) {
      await tx.$executeRaw`
        UPDATE "SecurityPrice" AS p SET "open" = v.o, "high" = v.h, "low" = v.l, "close" = v.c, "volume" = v.vol, "source" = v.src
        FROM unnest(${c.map((x) => x.id)}::text[], ${c.map((x) => (x.row.open ?? x.row.close).toString())}::numeric[], ${c.map((x) => (x.row.high ?? x.row.close).toString())}::numeric[], ${c.map((x) => (x.row.low ?? x.row.close).toString())}::numeric[], ${c.map((x) => x.row.close.toString())}::numeric[], ${c.map((x) => x.row.volume.toString())}::numeric[], ${c.map((x) => x.row.rawSource)}::text[]) AS v(id, o, h, l, c, vol, src)
        WHERE p.id = v.id`;
    }

    // lastSeenAt / missedSyncs
    if (plan.seenIds.size) await tx.security.updateMany({ where: { id: { in: [...plan.seenIds] } }, data: { lastSeenAt: now, missedSyncs: 0 } });
    if (misses?.increments.length) {
      for (const c of chunks(misses.increments, 100)) {
        await tx.$executeRaw`UPDATE "Security" AS s SET "missedSyncs" = v.m, "updatedAt" = NOW() FROM unnest(${c.map((x) => x.id)}::text[], ${c.map((x) => x.missedSyncs)}::int[]) AS v(id, m) WHERE s.id = v.id`;
      }
    }
    if (misses?.deactivate.length) await tx.security.updateMany({ where: { id: { in: misses.deactivate.map((d) => d.id) } }, data: { isActive: false } });
  }

  private async createRunRows(
    tx: Db,
    ctx: RequestContext | null,
    trigger: RunTrigger,
    runGroup: string,
    reads: Array<{ source: MarketSource; fetch: SourceFetch | null; skipped: string | null; ms: number }>,
    rows: SourceRunSummary[],
    plan: Plan,
    misses: MissResult | null,
    started: Date,
    /** which run a price-source label belongs to (the page import maps every African Financials label to its own run) */
    keyOf: (label: string) => string | null = labelToKey,
  ): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    let first = true;
    for (const s of rows) {
      if (s.status === 'SKIPPED') continue;
      const read = reads.find((r) => r.source.key === s.key)!;
      const label = (l: string) => keyOf(l);
      const mine = <T>(list: T[], pick: (x: T) => string) => list.filter((x) => label(pick(x)) === s.key);
      const details = {
        runGroup,
        outcome: s.outcome,
        pages: s.pages,
        coverage: read.fetch?.coverage ?? [],
        perExchange: s.perExchange,
        asOf: s.asOf,
        discrepancies: mine(plan.discrepancies, (d) => d.other.source).slice(0, MAX_LIST),
        conflicts: mine(plan.conflicts, (c) => c.source).slice(0, MAX_LIST),
        warnings: [...(read.fetch?.warnings ?? []), ...(first ? [...plan.warnings, ...(misses?.warnings ?? [])] : [])].slice(0, MAX_LIST),
        rejected: first ? plan.rejected.slice(0, MAX_LIST) : [],
        securitiesUpdated: s.securitiesUpdated,
        pricesInserted: s.pricesInserted,
        pricesUpdated: s.pricesUpdated,
        ...(read.fetch?.extra ?? {}),
        ...(first && misses?.counted ? { countedMisses: true } : {}),
        ...(first && misses?.deactivate.length ? { deactivated: misses.deactivate.map((d) => d.ticker) } : {}),
      };
      first = false;
      const created = await tx.marketSourceRun.create({
        data: {
          sourceKey: s.key,
          trigger,
          status: s.status as RunStatus,
          startedAt: started,
          finishedAt: new Date(),
          durationMs: s.durationMs,
          rowsRead: s.rowsRead,
          rowsWritten: s.rowsWritten,
          securitiesCreated: s.securitiesCreated,
          securitiesDeactivated: s.securitiesDeactivated,
          message: s.message ? short(s.message) : null,
          details: json(details),
          triggeredById: ctx?.userId ?? null,
        },
        select: { id: true },
      });
      ids.set(s.key, created.id);
    }
    return ids;
  }

  private async recordWriteFailure(ctx: RequestContext | null, trigger: RunTrigger, runGroup: string, reads: Array<{ source: MarketSource; fetch: SourceFetch | null }>, started: Date, reason: string) {
    for (const r of reads) {
      if (!r.fetch) continue;
      await this.prisma.marketSourceRun.create({
        data: { sourceKey: r.source.key, trigger, status: 'FAILED', startedAt: started, finishedAt: new Date(), durationMs: Date.now() - started.getTime(), rowsRead: r.fetch.rows.length, message: short(`The prices could not be saved: ${reason}`), details: json({ runGroup, outcome: 'FAILED', pages: r.fetch.pages, coverage: [] }), triggeredById: ctx?.userId ?? null },
      });
    }
  }

  // ── paste table (manual route) ─────────────────────────────────────────────

  /**
   * Pasted price table (African Financials, copied from the browser). `dryRun` is the preview: nothing is written. Importing goes through
   * the same decisions, the same bulk write and the same currency rule as the automatic sync; the source label is "Manual paste
   * (African Financials)" and the run is logged with the importing user. Never touches the network.
   */
  async paste(ctx: RequestContext, input: { exchange: Exchange; text: string; priceDate?: string; priceInCents: boolean; dryRun: boolean }) {
    let parsed;
    try {
      parsed = parsePaste(input.text, { exchange: input.exchange, priceInCents: input.priceInCents });
    } catch (e) {
      if (e instanceof PasteError) throw new BadRequestException(e.message);
      throw e;
    }
    const now = new Date();
    const today = harareDate(now);
    const securities = await this.loadSecurities();
    const suffix = input.exchange === 'VFEX' ? 'VX' : 'ZW';
    const defaultCurrency = input.exchange === 'VFEX' ? 'USD' : 'ZWG';
    const byName = new Map<string, ExistingSecurity | null>();
    for (const s of securities.filter((x) => x.exchange === input.exchange)) {
      const k = s.name.toLowerCase().replace(/[^a-z0-9]+/g, '');
      byName.set(k, byName.has(k) ? null : s);
    }
    const rejected = [...parsed.rejected];
    const lineOf = new Map<string, number>();
    const rows: SourceRow[] = [];
    for (const r of parsed.rows) {
      const date = r.date ?? input.priceDate ?? null;
      if (!date) {
        rejected.push({ line: r.line, reason: 'No price date: add a date column or enter the price date', raw: r.raw });
        continue;
      }
      if (date > today) {
        rejected.push({ line: r.line, reason: `Date ${date} is in the future`, raw: r.raw });
        continue;
      }
      let ticker = r.tickerStem ? `${r.tickerStem}.${suffix}` : null;
      let existing = ticker ? securities.find((s) => s.ticker === ticker) : undefined;
      if (!ticker) {
        const hit = byName.get(r.name.toLowerCase().replace(/[^a-z0-9]+/g, ''));
        if (!hit) {
          rejected.push({ line: r.line, reason: 'Company not recognised: add a Ticker column, or create the security first', raw: r.raw });
          continue;
        }
        ticker = hit.ticker;
        existing = hit;
      }
      if (!existing && !r.name) {
        rejected.push({ line: r.line, reason: 'A new security needs a company name', raw: r.raw });
        continue;
      }
      lineOf.set(`${ticker}|${date}`, r.line);
      rows.push({ ticker, name: r.name || existing?.name || '', exchange: input.exchange, sector: r.sector, currency: r.currency ?? defaultCurrency, open: null, high: null, low: null, close: r.price, volume: r.volume, quoteDate: date, rawSource: SOURCE_LABELS.MANUAL_PASTE });
    }
    rejected.sort((a, b) => a.line - b.line);

    const cfg = await this.settings.get('marketdata.sources');
    const warnings: string[] = [];
    const resolved = resolveRows([{ sourceKey: 'MANUAL_PASTE', rows }], securities, warnings);
    const plan = resolved.length ? await this.planFor(resolved, securities, cfg.discrepancyPct, now) : planRun([], [], [], { discrepancyPct: cfg.discrepancyPct, now });
    plan.warnings.unshift(...warnings);

    const st = plan.stats.get('MANUAL_PASTE');
    const result = {
      dryRun: input.dryRun,
      exchange: input.exchange,
      limits: { maxRows: PASTE_MAX_ROWS, maxKb: PASTE_MAX_BYTES / 1024 },
      columns: parsed.columns,
      headerFound: parsed.headerFound,
      rowsRead: parsed.rowsRead,
      recognised: rows.length,
      newSecurities: plan.creates.size,
      existingSecurities: new Set(plan.decisions.filter((d) => d.status !== 'NEW' || !plan.creates.has(d.ticker)).map((d) => d.ticker)).size,
      pricesToInsert: st?.pricesInserted ?? 0,
      pricesToUpdate: st?.pricesUpdated ?? 0,
      unchanged: plan.decisions.filter((d) => d.status === 'UNCHANGED').length,
      conflicts: plan.conflicts,
      rejected: rejected.slice(0, 500),
      rejectedCount: rejected.length,
      warnings: plan.warnings,
      rows: plan.decisions.slice(0, PASTE_MAX_ROWS).map((d: RowDecision) => ({ line: lineOf.get(`${d.ticker}|${d.quoteDate}`) ?? null, ticker: d.ticker, name: d.name, currency: d.currency, price: d.price, volume: d.volume, quoteDate: d.quoteDate, status: d.status, existingCurrency: d.existingCurrency ?? null, existingPrice: d.existingPrice ?? null })),
      runId: null as string | null,
      written: { securitiesCreated: 0, pricesInserted: 0, pricesUpdated: 0 },
    };
    if (input.dryRun) return result;
    if (!resolved.length) throw new BadRequestException('Nothing to import: no row was recognised');

    if (!(await this.acquireLock(ctx.email, false))) throw new ConflictException('A market data run is already in progress. Wait for it to finish.');
    try {
      const runGroup = cuidLike();
      const read = { source: { key: 'MANUAL_PASTE' } as unknown as MarketSource, fetch: { outcome: 'OK', message: null, rows, pages: [], warnings: [], coverage: [] } as SourceFetch, skipped: null, ms: 0 };
      const sums = this.summaries([read], plan, null);
      sums[0]!.label = SOURCE_LABELS.MANUAL_PASTE;
      await this.prisma.$transaction(
        async (tx) => {
          await this.writePlan(tx, plan, now, null);
          const ids = await this.createRunRows(tx, ctx, 'MANUAL', runGroup, [read], sums, plan, null, now);
          result.runId = ids.get('MANUAL_PASTE') ?? null;
          await this.audit.record(
            { ctx, entityType: 'MarketSourceRun', entityId: runGroup, action: 'MARKET_SOURCE_RUN', after: { trigger: 'MANUAL', source: SOURCE_LABELS.MANUAL_PASTE, exchange: input.exchange, rowsRead: parsed.rowsRead, recognised: rows.length, securitiesCreated: plan.creates.size, pricesInserted: st?.pricesInserted ?? 0, pricesUpdated: st?.pricesUpdated ?? 0, currencyConflicts: plan.conflicts.map((c) => c.ticker) } },
            tx,
          );
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
      result.written = { securitiesCreated: plan.creates.size, pricesInserted: st?.pricesInserted ?? 0, pricesUpdated: st?.pricesUpdated ?? 0 };
    } finally {
      await this.releaseLock().catch((e) => this.log.error(`Could not release the run lock: ${(e as Error).message}`));
    }
    return result;
  }

  // ── African Financials page handed over by a person (upload / browser capture) ──

  /**
   * An African Financials share-prices page (ZSE and/or VFEX) that a person hands over: a saved `.html` page or a capture taken in their own
   * browser. It is the same pipeline as the automatic read (parse, snapshot, plan, bulk write, run log) with the person as the acquisition
   * step. `dryRun` is the preview: nothing is written. Never touches the network. The rows keep the African Financials price labels (same
   * data and precedence as the automatic read) and the run is logged under `AF_PAGE_IMPORT`, with the importing user, the way the page
   * arrived, its SHA-256 and the price table, so the source chip of the automatic read is not changed by a hand-over.
   */
  async importPage(
    ctx: RequestContext,
    input: { pages: Array<{ html: string; via: Exclude<Acquisition, 'SERVER_FETCH'>; fileName?: string | null; url?: string | null; title?: string | null; capturedAt?: string | null }>; dryRun: boolean },
  ) {
    if (!input.pages.length) throw new BadRequestException('Choose the saved page to import');
    const now = new Date();
    const started = Date.now();
    const today = harareDate(now);
    const warnings: string[] = [];
    const seen = new Set<Exchange>();
    const parts: Array<{ exchange: Exchange; reading: PageReading; snapshot: PageSnapshot; report: PageReport }> = [];
    for (const p of input.pages) {
      const fileName = p.fileName ? p.fileName.replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f]/g, '').slice(0, 120) : null;
      const where = fileName ?? p.url ?? 'The page';
      if (p.via === 'BROWSER_CAPTURE') {
        let host = '';
        try {
          host = new URL(p.url ?? '').hostname.toLowerCase();
        } catch {
          /* no usable address */
        }
        if (host !== 'africanfinancials.com' && !host.endsWith('.africanfinancials.com')) throw new BadRequestException('The capture must come from a page on africanfinancials.com');
      }
      const t = titleOf(p.html);
      const exchange = exchangeFromTitle(p.title, t.title, t.canonical, p.url, fileName);
      if (!exchange) throw new BadRequestException(`${where}: this is not the African Financials ZSE or VFEX share prices page. Save "Zimbabwe Stock Exchange (ZSE) Share Prices" or "Victoria Falls Stock Exchange (VFEX) Share Prices" and try again.`);
      if (seen.has(exchange)) throw new BadRequestException(`Two pages for ${exchange}: choose one page per exchange`);
      seen.add(exchange);
      const reading = readPage(p.html, pageMetaOf(exchange));
      if (p.title) reading.title = p.title.slice(0, 200);
      if (!reading.rows.length) throw new BadRequestException(`${where}: no share prices found in the ${exchange} page${reading.rejected.length ? ` (${reading.rejected.length} rows had no usable price)` : ''}. Save the whole page (Ctrl+S) while the prices table is showing.`);
      const asked = p.capturedAt ? new Date(p.capturedAt) : null;
      const capturedAt = asked && !Number.isNaN(asked.getTime()) && asked.getTime() <= now.getTime() + 5 * 60_000 ? asked : now;
      const snapshot = snapshotOf(reading, exchange, { via: p.via, url: p.url ?? null, fileName, capturedAt, raw: p.html });
      const host = p.url ? (() => { try { return new URL(p.url).host; } catch { return 'browser capture'; } })() : 'uploaded file';
      parts.push({ exchange, reading, snapshot, report: { page: exchange, url: p.url ?? fileName ?? '', host, status: null, outcome: 'OK', rows: reading.rows.length, ms: 0, message: null } });
      warnings.push(...reading.rejected.map((r) => `${exchange} ${r.name}: ${r.reason}`));
      if (reading.marketDate) {
        const age = Math.round((Date.parse(today) - Date.parse(reading.marketDate)) / 86_400_000);
        if (age > 7) warnings.push(`${exchange}: the newest price on this page is dated ${reading.marketDate}, ${age} days ago`);
      }
    }
    const rows = parts.flatMap((p) => p.reading.rows);
    const securities = await this.loadSecurities();
    const cfg = await this.settings.get('marketdata.sources');
    const resolved = resolveRows([{ sourceKey: PAGE_IMPORT_KEY, rows }], securities, warnings);
    const plan = await this.planFor(resolved, securities, cfg.discrepancyPct, now);
    plan.warnings.unshift(...warnings);
    const st = plan.stats.get(PAGE_IMPORT_KEY);
    const result = {
      dryRun: input.dryRun,
      pages: parts.map((p) => ({
        exchange: p.exchange,
        via: p.snapshot.via,
        fileName: p.snapshot.fileName,
        url: p.snapshot.url,
        title: p.snapshot.title,
        bytes: p.snapshot.bytes,
        sha256: p.snapshot.sha256,
        marketDate: p.snapshot.marketDate,
        rowsFound: p.reading.rows.length,
        rejected: p.reading.rejected,
        zwgRate: p.snapshot.zwgRate,
        rates: p.snapshot.rates,
        indices: p.snapshot.indices,
      })),
      recognised: rows.length,
      newSecurities: plan.creates.size,
      pricesToInsert: st?.pricesInserted ?? 0,
      pricesToUpdate: st?.pricesUpdated ?? 0,
      unchanged: plan.decisions.filter((d) => d.status === 'UNCHANGED').length,
      keptHigher: plan.decisions.filter((d) => d.status === 'KEPT_HIGHER').length,
      conflicts: plan.conflicts,
      rejected: plan.rejected,
      warnings: plan.warnings,
      rows: plan.decisions.map((d: RowDecision) => ({ exchange: d.exchange, ticker: d.ticker, name: d.name, currency: d.currency, price: d.price, volume: d.volume, quoteDate: d.quoteDate, status: d.status, existingCurrency: d.existingCurrency ?? null, existingPrice: d.existingPrice ?? null })),
      runId: null as string | null,
      written: { securitiesCreated: 0, pricesInserted: 0, pricesUpdated: 0 },
    };
    if (input.dryRun) return result;
    if (!resolved.length || !plan.decisions.length) throw new BadRequestException('Nothing to import: no price in the page can be used (check the dates and the rejected list)');

    if (!(await this.acquireLock(ctx.email, false))) throw new ConflictException('A market data run is already in progress. Wait for it to finish.');
    try {
      const runGroup = cuidLike();
      const via = [...new Set(parts.map((p) => p.snapshot.via))].join('+');
      const fetch: SourceFetch = { outcome: 'OK', message: null, rows, pages: parts.map((p) => p.report), warnings: warnings.slice(0, MAX_LIST), coverage: [], extra: { acquisition: via, snapshots: parts.map((p) => p.snapshot) } };
      const read = { source: { key: PAGE_IMPORT_KEY, label: PAGE_IMPORT_LABEL } as unknown as MarketSource, fetch, skipped: null, ms: Date.now() - started };
      const sums = this.summaries([read], plan, null);
      sums[0]!.label = PAGE_IMPORT_LABEL;
      await this.prisma.$transaction(
        async (tx) => {
          await this.writePlan(tx, plan, now, null);
          const ids = await this.createRunRows(tx, ctx, 'MANUAL', runGroup, [read], sums, plan, null, now, () => PAGE_IMPORT_KEY);
          result.runId = ids.get(PAGE_IMPORT_KEY) ?? null;
          await this.audit.record(
            {
              ctx,
              entityType: 'MarketSourceRun',
              entityId: runGroup,
              action: 'MARKET_SOURCE_RUN',
              after: {
                trigger: 'MANUAL',
                source: PAGE_IMPORT_LABEL,
                via,
                pages: parts.map((p) => ({ exchange: p.exchange, sha256: p.snapshot.sha256, marketDate: p.snapshot.marketDate, rows: p.reading.rows.length })),
                recognised: rows.length,
                securitiesCreated: plan.creates.size,
                pricesInserted: st?.pricesInserted ?? 0,
                pricesUpdated: st?.pricesUpdated ?? 0,
                currencyConflicts: plan.conflicts.map((c) => c.ticker),
              },
            },
            tx,
          );
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
      result.written = { securitiesCreated: plan.creates.size, pricesInserted: st?.pricesInserted ?? 0, pricesUpdated: st?.pricesUpdated ?? 0 };
    } finally {
      await this.releaseLock().catch((e) => this.log.error(`Could not release the run lock: ${(e as Error).message}`));
    }
    return result;
  }

  // ── status and history ──────────────────────────────────────────────────────

  async status() {
    const now = new Date();
    type RunRow = { id: string; sourceKey: string; trigger: string; status: string; startedAt: Date; finishedAt: Date | null; durationMs: number | null; rowsRead: number; rowsWritten: number; securitiesCreated: number; securitiesDeactivated: number; message: string | null; details: Record<string, unknown> | null; triggeredById: string | null };
    const [cfg, schedule, state, latest, success, counts, guard] = await Promise.all([
      this.settings.get('marketdata.sources'),
      this.getSchedule(),
      this.readState(),
      this.prisma.$queryRaw<RunRow[]>`SELECT DISTINCT ON ("sourceKey") * FROM "MarketSourceRun" ORDER BY "sourceKey", "startedAt" DESC`,
      this.prisma.$queryRaw<RunRow[]>`SELECT DISTINCT ON ("sourceKey") "id", "sourceKey", "startedAt", "finishedAt", "rowsRead", "rowsWritten" FROM "MarketSourceRun" WHERE "status" = 'SUCCESS' ORDER BY "sourceKey", "startedAt" DESC`,
      this.exchangeCounts(),
      this.politeness(MARKET_SOURCES, now),
    ]);
    const lastBy = new Map(latest.map((r) => [r.sourceKey, r]));
    const okBy = new Map(success.map((r) => [r.sourceKey, r]));
    const detailsOf = (r: RunRow | undefined) => (r?.details && typeof r.details === 'object' ? r.details : {}) as Record<string, unknown>;
    const next = nextRunAt(schedule, now);
    const nextIntraday = nextIntradayAt(schedule, state.lastIntradayStartedAt, now);

    const sources = MARKET_SOURCES.map((s) => {
      const last = lastBy.get(s.key);
      const ok = okBy.get(s.key);
      const enabled = cfg.enabled.includes(s.key);
      const d = detailsOf(last);
      const outcome = (typeof d.outcome === 'string' ? d.outcome : last ? (last.status === 'SUCCESS' ? 'OK' : last.status) : null) as SourceOutcome | null;
      const chip = !enabled ? 'PAUSED' : !last ? 'NEVER_RUN' : outcome === 'OK' ? 'HEALTHY' : outcome === 'PARTIAL' ? 'PARTIAL' : outcome === 'UNAVAILABLE' ? 'UNAVAILABLE' : outcome === 'BLOCKED' ? 'BLOCKED' : 'FAILED';
      const g = guard.get(s.key);
      return {
        key: s.key,
        label: s.label,
        homepage: s.homepage,
        exchanges: s.exchanges,
        precedence: s.precedence,
        enabled,
        status: chip,
        lastRun: last ? { id: last.id, trigger: last.trigger, startedAt: last.startedAt, finishedAt: last.finishedAt, durationMs: last.durationMs, rowsRead: last.rowsRead, rowsWritten: last.rowsWritten, securitiesCreated: last.securitiesCreated, securitiesDeactivated: last.securitiesDeactivated, message: last.message, outcome, perExchange: d.perExchange ?? {}, pages: d.pages ?? [] } : null,
        lastSuccess: ok ? { startedAt: ok.startedAt, rowsRead: ok.rowsRead, rowsWritten: ok.rowsWritten } : null,
        nextScheduledRun: schedule.enabled && enabled ? (s.cadence === 'INTRADAY' && schedule.intraday.enabled ? nextIntraday : next) : null,
        ...(s.cadence === 'INTRADAY' ? { cadence: 'INTRADAY' as const } : {}),
        runBlockedUntil: g ? g.until.toISOString() : null,
        runBlockedReason: g?.reason ?? null,
        capabilities: { history: s.capabilities.history },
        terms: s.policy.terms,
        ...(s.key === 'AFRICAN_FINANCIALS' ? { accessConfigured: accessConfigured() } : {}),
        ...(s.key === 'MANSA_API' ? { accessConfigured: mansaConfigured() } : {}),
      };
    });

    // per-exchange feed state: is some source delivering this exchange?
    const exchanges = counts.map((c) => {
      const listing = MARKET_SOURCES.filter((s) => s.exchanges.includes(c.exchange as Exchange));
      const reads = listing.map((s) => ({ s, last: lastBy.get(s.key) })).filter((x) => x.last);
      const delivering = reads.find((x) => {
        const pe = (detailsOf(x.last) as { perExchange?: Record<string, { read?: number }> }).perExchange?.[c.exchange];
        return (pe?.read ?? 0) > 0;
      });
      let feed: 'OK' | 'BLOCKED' | 'UNAVAILABLE' | 'NONE' = 'NONE';
      let message: string | null = null;
      if (delivering) feed = 'OK';
      else if (reads.some((x) => detailsOf(x.last).outcome === 'BLOCKED')) feed = 'BLOCKED';
      else if (reads.length) feed = 'UNAVAILABLE';
      if (c.exchange === 'VFEX' && feed !== 'OK') message = 'No open automatic source: African Financials answers the app with a bot challenge and the VFEX site data sits behind ZSE Data Direct. Use Import page (a saved African Financials page or a capture from your browser), Paste table or the CSV price import.';
      return { ...c, feed, message, sources: listing.map((s) => s.key) };
    });

    // the newest African Financials page the app holds, however it arrived (its own download, an upload or a browser capture)
    const snapsOf = (r: RunRow | undefined): Array<Record<string, unknown>> => {
      const s = detailsOf(r).snapshots;
      return Array.isArray(s) ? (s as Array<Record<string, unknown>>).map(({ tableHtml: _t, ...rest }) => rest) : [];
    };
    const snapRun = [lastBy.get(PAGE_IMPORT_KEY), lastBy.get('AFRICAN_FINANCIALS')]
      .filter((r): r is RunRow => !!r && snapsOf(r).length > 0)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
    const snapUser = snapRun?.triggeredById ? await this.prisma.user.findUnique({ where: { id: snapRun.triggeredById }, select: { name: true } }) : null;
    const latestPage = snapRun
      ? { runId: snapRun.id, at: snapRun.startedAt, via: snapRun.sourceKey === PAGE_IMPORT_KEY ? (snapsOf(snapRun)[0]?.via ?? 'UPLOAD') : 'SERVER_FETCH', by: snapUser?.name ?? null, trigger: snapRun.trigger, pages: snapsOf(snapRun) }
      : null;

    const latestSnapshot = await this.mansaSnapshot();

    const take = <T>(f: (d: Record<string, unknown>) => T[] | undefined): T[] => latest.flatMap((r) => f(detailsOf(r)) ?? []);
    const discrepancies = take<unknown>((d) => d.discrepancies as unknown[] | undefined).slice(0, 20);
    const conflicts = take<{ ticker: string; source: string }>((d) => d.conflicts as Array<{ ticker: string; source: string }> | undefined);
    const idx = detailsOf(lastBy.get('AFX_KWAYISI')).index ?? null;

    return {
      now: now.toISOString(),
      timezone: 'Africa/Harare',
      running: state.running,
      runningSince: state.runningSince,
      schedule: {
        enabled: schedule.enabled,
        paused: !schedule.enabled,
        pausedAt: schedule.pausedAt,
        pausedBy: schedule.pausedBy,
        hourUtc: schedule.hourUtc,
        minuteUtc: schedule.minuteUtc,
        weekdaysOnly: schedule.weekdaysOnly,
        harareTime: `${String((schedule.hourUtc + 2) % 24).padStart(2, '0')}:${String(schedule.minuteUtc).padStart(2, '0')}`,
        nextRunAt: next,
        isDefault: schedule.enabled && schedule.hourUtc === DEFAULT_SCHEDULE.hourUtc && schedule.minuteUtc === DEFAULT_SCHEDULE.minuteUtc,
        lastScheduledStartedAt: state.lastScheduledStartedAt,
        intraday: { ...schedule.intraday, nextRunAt: nextIntraday, lastStartedAt: state.lastIntradayStartedAt },
      },
      settings: cfg,
      sources,
      exchanges,
      /** The newest African Financials page held (market date, when and how it arrived, the ZWG rate and index readings: recorded only, never applied). */
      latestPage,
      /** The newest Mansa API market snapshot: top gainers and losers from every read, plus the official status, index and movers taken once a day (recorded only). */
      latestSnapshot,
      discrepancies,
      conflicts: conflicts.slice(0, MAX_LIST),
      index: idx,
      history: { supported: false, message: 'No source offers price history: daily snapshots accumulate from the first run.' },
    };
  }

  /** The newest Mansa snapshot (local movers from the latest good run) with the official figures of the latest run that took them. Null before the first read. */
  private async mansaSnapshot() {
    const [latest, official] = await Promise.all([
      this.prisma.marketSourceRun.findFirst({ where: { sourceKey: 'MANSA_API', status: { in: ['SUCCESS', 'PARTIAL'] } }, orderBy: { startedAt: 'desc' }, select: { startedAt: true, details: true } }),
      this.prisma.marketSourceRun.findFirst({ where: { sourceKey: 'MANSA_API', details: { path: ['officialSnapshot'], equals: true } }, orderBy: { startedAt: 'desc' }, select: { startedAt: true, details: true } }),
    ]);
    type Board = Record<string, unknown> & { exchange?: string };
    const boardsOf = (r: typeof latest): Board[] => {
      const sn = (r?.details as { snapshot?: { boards?: Board[] } } | null)?.snapshot;
      return Array.isArray(sn?.boards) ? sn!.boards! : [];
    };
    const now = boardsOf(latest);
    if (!latest || !now.length) return null;
    const off = boardsOf(official);
    return {
      at: latest.startedAt,
      officialAt: official?.startedAt ?? null,
      boards: now.map((b) => {
        const o = off.find((x) => x.exchange === b.exchange);
        return { ...b, official: o?.official ?? null, officialMovers: o?.officialMovers ?? null };
      }),
    };
  }

  /** Active securities and securities with a stored price in the last 7 days, per exchange (ZSE and VFEX always listed). */
  async exchangeCounts() {
    const rows = await this.prisma.$queryRaw<Array<{ exchange: string; active: number; priced7: number; latest: string | null }>>`
      SELECT COALESCE(s."exchange", 'Other') AS exchange,
             COUNT(*) FILTER (WHERE s."isActive")::int AS active,
             COUNT(*) FILTER (WHERE s."isActive" AND EXISTS (SELECT 1 FROM "SecurityPrice" p WHERE p."securityId" = s.id AND p."date" >= (CURRENT_DATE - 7)))::int AS priced7,
             MAX(s."priceDate")::text AS latest
      FROM "Security" s WHERE s."assetClass" <> 'CASH' GROUP BY 1`;
    const by = new Map(rows.map((r) => [r.exchange, r]));
    const ordered = [...EXCHANGES.map((e) => by.get(e) ?? { exchange: e, active: 0, priced7: 0, latest: null }), ...rows.filter((r) => !EXCHANGES.includes(r.exchange as Exchange)).sort((a, b) => b.active - a.active)];
    return ordered;
  }

  async runs(limit: number) {
    const rows = await this.prisma.marketSourceRun.findMany({ orderBy: { startedAt: 'desc' }, take: Math.min(200, Math.max(1, limit)) });
    const userIds = [...new Set(rows.map((r) => r.triggeredById).filter((x): x is string => !!x))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      data: rows.map((r) => {
        const d = (r.details && typeof r.details === 'object' && !Array.isArray(r.details) ? r.details : {}) as Record<string, unknown>;
        const src = getSource(r.sourceKey);
        return {
          id: r.id,
          runGroup: typeof d.runGroup === 'string' ? d.runGroup : null,
          sourceKey: r.sourceKey,
          label: src?.label ?? (r.sourceKey === 'MANUAL_PASTE' ? SOURCE_LABELS.MANUAL_PASTE : r.sourceKey === PAGE_IMPORT_KEY ? PAGE_IMPORT_LABEL : r.sourceKey),
          trigger: r.trigger,
          status: r.status,
          outcome: typeof d.outcome === 'string' ? d.outcome : null,
          startedAt: r.startedAt,
          finishedAt: r.finishedAt,
          durationMs: r.durationMs,
          rowsRead: r.rowsRead,
          rowsWritten: r.rowsWritten,
          securitiesCreated: r.securitiesCreated,
          securitiesDeactivated: r.securitiesDeactivated,
          message: r.message,
          triggeredBy: r.triggeredById ? (names.get(r.triggeredById) ?? null) : null,
          perExchange: d.perExchange ?? {},
          discrepancyCount: Array.isArray(d.discrepancies) ? d.discrepancies.length : 0,
          conflictCount: Array.isArray(d.conflicts) ? d.conflicts.length : 0,
          warnings: Array.isArray(d.warnings) ? (d.warnings as string[]).slice(0, 5) : [],
          /** how the page reached the app: SERVER_FETCH, UPLOAD, BROWSER_CAPTURE (null for the other sources) */
          acquisition: typeof d.acquisition === 'string' ? d.acquisition : null,
        };
      }),
    };
  }

  // ── the previous endpoints (kept working) ───────────────────────────────────

  /** `POST /market-data/sources/africanfinancials/sync` and `.../job/run-now`: runs the African Financials adapter and answers in the old shape. */
  async legacySync(ctx: RequestContext, dryRun: boolean) {
    const r = await this.run(ctx, { keys: ['AFRICAN_FINANCIALS'], trigger: 'MANUAL', dryRun });
    const s = r.sources[0]!;
    return {
      dryRun,
      rowsRead: s.rowsRead,
      asOf: s.asOf,
      securitiesCreated: s.securitiesCreated,
      securitiesUpdated: s.securitiesUpdated,
      pricesInserted: s.pricesInserted,
      pricesUpdated: s.pricesUpdated,
      rejected: s.pages.filter((p) => p.outcome !== 'OK').map((p) => ({ source: `AfricanFinancials ${p.page}`, reason: p.message ?? p.outcome })),
      conflicts: r.conflicts,
      status: r.status,
    };
  }

  /** `GET /market-data/sources/africanfinancials/job`: schedule, state and the African Financials run history in the old shape. */
  async legacyJob() {
    const now = new Date();
    const [schedule, state, runs] = await Promise.all([this.getSchedule(), this.readState(), this.prisma.marketSourceRun.findMany({ where: { sourceKey: 'AFRICAN_FINANCIALS' }, orderBy: { startedAt: 'desc' }, take: 20 })]);
    const last = runs[0];
    return {
      jobId: 'africanfinancials-eod',
      schedule: { enabled: schedule.enabled, hourUtc: schedule.hourUtc, minuteUtc: schedule.minuteUtc, nextRunAt: nextRunAt(schedule, now), dueNow: dueNow(schedule, state.lastScheduledStartedAt, now) },
      status: {
        running: state.running,
        currentRunStartedAt: state.runningSince,
        lastRunStartedAt: last?.startedAt ?? null,
        lastRunCompletedAt: last?.finishedAt ?? null,
        lastRunStatus: last ? (last.status === 'FAILED' ? 'FAILED' : 'SUCCEEDED') : null,
        lastResult: null,
        lastError: last?.status === 'FAILED' ? last.message : null,
      },
      runs: runs.map((r) => ({
        id: r.id,
        createdAt: r.startedAt,
        action: r.status === 'FAILED' ? 'AFRICAN_FINANCIALS_SYNC_FAILED' : 'AFRICAN_FINANCIALS_SYNC_COMPLETED',
        trigger: r.trigger === 'SCHEDULE' ? 'SCHEDULED' : 'MANUAL',
        startedAt: r.startedAt,
        completedAt: r.finishedAt,
        durationMs: r.durationMs,
        rowsRead: r.rowsRead,
        pricesUpserted: r.rowsWritten,
        asOf: ((r.details as { asOf?: string } | null)?.asOf ?? null) as string | null,
        message: r.message,
      })),
    };
  }
}

