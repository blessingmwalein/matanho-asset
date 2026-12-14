import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { P, priceImportSchema, revalueSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { MarketDataService } from './market-data.service';
import { MarketSyncService } from './market-sync.service';
import { PRICE_CSV_TEMPLATE } from './price-provider';

const pricesQuery = z.object({
  ticker: z.string().trim().min(1, 'ticker is required'),
  days: z.coerce.number().int().min(1).max(3650).default(90),
});
const sourceSyncSchema = z.object({ dryRun: z.boolean().optional().default(false) });
const scheduleSchema = z
  .object({
    enabled: z.boolean().optional(),
    hourUtc: z.number().int().min(0).max(23).optional(),
    minuteUtc: z.number().int().min(0).max(59).optional(),
    weekdaysOnly: z.boolean().optional(),
    /** The intraday refresh of the API source (Mansa): on/off, every 15 to 120 minutes, inside a Harare time window. */
    intraday: z
      .object({
        enabled: z.boolean().optional(),
        everyMinutes: z.number().int().min(15).max(120).optional(),
        from: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').optional(),
        to: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').optional(),
      })
      .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one intraday field')
      .optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');
const runsQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });
/** Pasted table (limits are enforced again by the parser: 500 rows, 200 KB, no formulas, no control characters). `dryRun` defaults to TRUE: the preview writes nothing. */
const pasteSchema = z.object({
  exchange: z.enum(['ZSE', 'VFEX']),
  text: z.string().min(1, 'Paste the price table into the box').max(210_000, 'The pasted text is larger than 200 KB'),
  priceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
  priceInCents: z.boolean().optional().default(true),
  dryRun: z.boolean().optional().default(true),
});

const PAGE_MAX_BYTES = 3 * 1024 * 1024;
/** A browser capture: the price table (and the small rate/index tables) read from the page the person is looking at. `dryRun` defaults to TRUE: the preview writes nothing. */
const captureSchema = z.object({
  pages: z
    .array(
      z.object({
        html: z.string().min(1).max(400_000, 'The captured table is larger than expected'),
        title: z.string().trim().max(300).optional(),
        url: z.string().trim().max(500).optional(),
        capturedAt: z.string().trim().max(40).optional(),
      }),
    )
    .min(1)
    .max(2),
  dryRun: z.boolean().optional().default(true),
});

/** Prices, price import and holdings revaluation. Reading needs `transactions.read`; changing anything needs `market.import`. */
@ApiTags('Market data')
@Controller('market-data')
export class MarketDataController {
  constructor(
    private readonly svc: MarketDataService,
    private readonly sync: MarketSyncService,
  ) {}

  /** Tradeable securities with last price, day change, sector, price source and the amount of stored history. */
  @Get('securities')
  @Perms(P.TRANSACTIONS_READ)
  securities() {
    return this.svc.securities();
  }

  /** Stored OHLCV bars of one security within `days` calendar days of its latest bar. */
  @Get('prices')
  @Perms(P.TRANSACTIONS_READ)
  @ApiQuery({ name: 'ticker', required: true })
  @ApiQuery({ name: 'days', required: false, type: Number })
  prices(@Query(new ZodPipe(pricesQuery)) q: z.infer<typeof pricesQuery>) {
    return this.svc.priceHistory(q.ticker, q.days);
  }

  /** The CSV header and an example row (the upload dialog offers it as a download). */
  @Get('prices/template')
  @Perms(P.TRANSACTIONS_READ)
  template() {
    return { filename: 'price-import-template.csv', csv: PRICE_CSV_TEMPLATE };
  }

  /** Validate and upsert a price file. `dryRun: true` reports what would happen and writes nothing. */
  @Post('prices/import')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(priceImportSchema)
  import(@Ctx() ctx: RequestContext, @Body(new ZodPipe(priceImportSchema)) body: z.infer<typeof priceImportSchema>) {
    return this.svc.importPrices(ctx, body);
  }

  /** Re-mark holdings to the latest stored close on or before `asOf` and refresh today's NAV point. */
  @Post('revalue')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(revalueSchema)
  revalue(@Ctx() ctx: RequestContext, @Body(new ZodPipe(revalueSchema)) body: z.infer<typeof revalueSchema>) {
    return this.svc.revalue(ctx, body);
  }

  /** Paste-the-table importer (manual route for VFEX, and for ZSE when automatic collection is blocked). `dryRun: true` is the preview. */
  @Post('prices/paste')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(pasteSchema)
  paste(@Ctx() ctx: RequestContext, @Body(new ZodPipe(pasteSchema)) body: z.infer<typeof pasteSchema>) {
    return this.sync.paste(ctx, body);
  }

  /**
   * Import an African Financials share-prices page the person saved from their browser (Ctrl+S, one `.html` per exchange, at most two).
   * The exchange is read from the page title. Multipart; `dryRun` (form field, default true) is the preview and writes nothing.
   */
  @Post('page-import')
  @Perms(P.MARKET_IMPORT)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FilesInterceptor('files', 2, { limits: { fileSize: PAGE_MAX_BYTES, files: 2 } }))
  pageImport(@Ctx() ctx: RequestContext, @UploadedFiles() files: Express.Multer.File[] | undefined, @Body('dryRun') dryRun?: string) {
    if (!files?.length) throw new BadRequestException('Choose the saved page (.html) to import');
    const pages = files.map((f) => {
      const name = Buffer.from(f.originalname, 'latin1').toString('utf8');
      if (!/\.html?$/i.test(name)) throw new BadRequestException(`${name}: only a saved web page (.html) can be imported`);
      const text = f.buffer.toString('utf8');
      if (!/<html|<table|<tbody/i.test(text.slice(0, 200_000))) throw new BadRequestException(`${name}: this does not look like a saved web page`);
      return { html: text, via: 'UPLOAD' as const, fileName: name };
    });
    return this.sync.importPage(ctx, { pages, dryRun: dryRun === undefined ? true : !/^(false|0|no)$/i.test(dryRun.trim()) });
  }

  /** The same import for a capture made in the person's own browser (bookmarklet): the page's price table as HTML, plus the title and address of the page it was read from. */
  @Post('page-capture')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(captureSchema)
  pageCapture(@Ctx() ctx: RequestContext, @Body(new ZodPipe(captureSchema)) body: z.infer<typeof captureSchema>) {
    return this.sync.importPage(ctx, { dryRun: body.dryRun, pages: body.pages.map((p) => ({ html: p.html, via: 'BROWSER_CAPTURE' as const, title: p.title ?? null, url: p.url ?? null, capturedAt: p.capturedAt ?? null })) });
  }

  /** Per source: state, last run, last success, rows, duration, message, next scheduled run; per-exchange counts; schedule; latest discrepancies. */
  @Get('sources/status')
  @Perms(P.MARKET_IMPORT)
  sourcesStatus() {
    return this.sync.status();
  }

  /** Run history, newest first. */
  @Get('sources/runs')
  @Perms(P.MARKET_IMPORT)
  @ApiQuery({ name: 'limit', required: false, type: Number })
  sourceRuns(@Query(new ZodPipe(runsQuery)) q: z.infer<typeof runsQuery>) {
    return this.sync.runs(q.limit);
  }

  /** Run every enabled source now. */
  @Post('sources/run')
  @Perms(P.MARKET_IMPORT)
  runAll(@Ctx() ctx: RequestContext) {
    return this.sync.run(ctx, { trigger: 'MANUAL' });
  }

  /** Run one source now. 429 when the source's courtesy interval or daily cap says it must not be read again yet. */
  @Post('sources/:key/run')
  @Perms(P.MARKET_IMPORT)
  runOne(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.sync.run(ctx, { keys: [key], trigger: 'MANUAL' });
  }

  /** Pause or resume the daily schedule and set its time (UTC; Harare is UTC+2). */
  @Patch('sources/schedule')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(scheduleSchema)
  updateSchedule(@Ctx() ctx: RequestContext, @Body(new ZodPipe(scheduleSchema)) body: z.infer<typeof scheduleSchema>) {
    return this.sync.updateSchedule(ctx, body);
  }

  // ── the previous AfricanFinancials endpoints, kept working ──────────────────

  /** African Financials only; `dryRun: true` reads the pages and reports what would change without writing. */
  @Post('sources/africanfinancials/sync')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(sourceSyncSchema)
  syncAfricanFinancials(@Ctx() ctx: RequestContext, @Body(new ZodPipe(sourceSyncSchema)) body: z.infer<typeof sourceSyncSchema>) {
    return this.sync.legacySync(ctx, body.dryRun);
  }

  @Get('sources/africanfinancials/job')
  @Perms(P.MARKET_IMPORT)
  africanFinancialsJob() {
    return this.sync.legacyJob();
  }

  @Patch('sources/africanfinancials/job')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(scheduleSchema)
  async updateAfricanFinancialsJob(@Ctx() ctx: RequestContext, @Body(new ZodPipe(scheduleSchema)) body: z.infer<typeof scheduleSchema>) {
    await this.sync.updateSchedule(ctx, body);
    return this.sync.legacyJob();
  }

  @Post('sources/africanfinancials/job/run-now')
  @Perms(P.MARKET_IMPORT)
  runAfricanFinancialsNow(@Ctx() ctx: RequestContext) {
    return this.sync.legacySync(ctx, false);
  }
}
