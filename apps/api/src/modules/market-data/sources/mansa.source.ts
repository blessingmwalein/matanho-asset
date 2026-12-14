import { Prisma } from '@prisma/client';
import { canonicalStem } from './aliases';
import { harareDate, harareWeekday } from './html';
import { endpoint, pageReport, politeGet, type HttpPage } from './http';
import { SOURCE_LABELS, combinePages, type Exchange, type FetchContext, type Listing, type MarketSource, type PageReport, type SourceFetch, type SourceRow } from './types';

const BASE = 'https://mansaapi.com/api/v1/markets/exchanges';
const BOARDS: Array<{ exchange: Exchange; id: string; currency: 'ZWG' | 'USD'; suffix: 'ZW' | 'VX' }> = [
  { exchange: 'ZSE', id: 'ZIMBABWE', currency: 'ZWG', suffix: 'ZW' },
  { exchange: 'VFEX', id: 'vfex', currency: 'USD', suffix: 'VX' },
];
const STEM = /^[A-Z][A-Z0-9]{0,9}$/;
/** Below this a "price" is a placeholder (the feed shows ZECO at 0.000018 while the exchange shows no quote), never a quote. */
const MIN_PRICE = 0.0001;
const KEEP_UPPER = new Set(['PLC', 'ETF', 'REIT', 'TSL', 'ZSE', 'NMBZ', 'ZB', 'FBC', 'CBZ', 'CFI', 'BAT', 'ART', 'TN', 'USD', 'ZWG']);

/** The server-side key. Never logged, never stored in a run record, never sent to anyone but mansaapi.com. */
const apiKey = (): string | null => process.env.MANSA_API_KEY?.trim() || null;
export const mansaConfigured = (): boolean => !!apiKey();

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const round = (v: number | null, dp = 4): number | null => (v === null ? null : Math.round(v * 10 ** dp) / 10 ** dp);

/** "NEDBANK GROUP LIMITED DEPOSITORY RECEIPTS" to "Nedbank Group Limited Depository Receipts"; a name that already has lower-case letters is kept. */
export function displayName(raw: string): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name || /[a-z]/.test(name)) return name;
  return name.replace(/[A-Z][A-Z']*/g, (w) => (KEEP_UPPER.has(w) ? w : w[0]! + w.slice(1).toLowerCase()));
}

/** The trading day of a feed timestamp: its Harare date, with Saturday and Sunday moved back to Friday (the market is closed; the figures are Friday's). */
export function tradingDate(asOf: Date): string {
  const day = harareDate(asOf);
  const back = harareWeekday(asOf) === 6 ? 1 : harareWeekday(asOf) === 0 ? 2 : 0;
  return back ? new Date(Date.parse(`${day}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10) : day;
}

export interface Mover {
  ticker: string;
  name: string;
  price: number | null;
  changePct: number | null;
}

interface BoardRead {
  rows: SourceRow[];
  warnings: string[];
  error: string | null;
  complete: boolean;
  asOf: string | null;
  movers: { gainers: Mover[]; losers: Mover[]; advancers: number; decliners: number; unchanged: number };
}

/** Pure parser of `/exchanges/{id}/stocks` (checked offline against the payloads the client pasted). */
export function parseStocks(body: unknown, board: (typeof BOARDS)[number]): BoardRead {
  const empty = { gainers: [], losers: [], advancers: 0, decliners: 0, unchanged: 0 };
  const fail = (error: string): BoardRead => ({ rows: [], warnings: [], error, complete: false, asOf: null, movers: empty });
  const b = body as { success?: boolean; data?: unknown; meta?: { price_unit?: string }; pagination?: { has_more?: boolean } } | null;
  if (!b || b.success !== true || !Array.isArray(b.data)) return fail('Mansa answered with an unexpected shape (no data list)');
  // prices are in whole currency units ("major"); anything else would be off by a factor of 100 or more
  if (b.meta?.price_unit !== 'major') return fail(`Mansa quotes prices in "${b.meta?.price_unit ?? 'an unknown unit'}", not whole currency units; nothing was read`);

  const warnings: string[] = [];
  const rows: SourceRow[] = [];
  const movers: Array<Mover & { volume: number }> = [];
  const seen = new Set<string>();
  let asOfMax: string | null = null;
  for (const it of b.data as Array<Record<string, unknown>>) {
    const stem = canonicalStem(board.exchange, String(it.ticker ?? ''));
    if (!STEM.test(stem)) {
      warnings.push(`${String(it.ticker ?? '?')}: not a usable ticker; skipped`);
      continue;
    }
    const price = num(it.price);
    if (price === null || price < MIN_PRICE) {
      warnings.push(`${stem}: no price (the feed shows ${price ?? 'none'}); not imported`);
      continue;
    }
    const asOf = typeof it.as_of === 'string' ? new Date(it.as_of) : null;
    if (!asOf || Number.isNaN(asOf.getTime())) {
      warnings.push(`${stem}: no valid as_of date; not imported`);
      continue;
    }
    const ticker = `${stem}.${board.suffix}`;
    if (seen.has(ticker)) continue;
    seen.add(ticker);
    const cur = String(it.currency ?? '').toUpperCase();
    const volume = num(it.volume) ?? 0;
    const changePct = num(it.change_pct);
    if (!asOfMax || asOf.toISOString() > asOfMax) asOfMax = asOf.toISOString();
    rows.push({
      ticker,
      name: displayName(String(it.name ?? '')) || stem,
      exchange: board.exchange,
      sector: null,
      currency: cur === 'ZWG' || cur === 'USD' ? cur : board.currency,
      open: null,
      high: null,
      low: null,
      close: new Prisma.Decimal(String(price)).toDecimalPlaces(6),
      volume: new Prisma.Decimal(String(Math.max(0, volume))).toDecimalPlaces(2),
      quoteDate: tradingDate(asOf),
      rawSource: SOURCE_LABELS.MANSA_API,
      fillOnly: true,
    });
    movers.push({ ticker, name: displayName(String(it.name ?? '')) || stem, price: round(price, 6), changePct: round(changePct, 2), volume });
  }
  const up = movers.filter((m) => (m.changePct ?? 0) > 0).sort((a, c) => (c.changePct ?? 0) - (a.changePct ?? 0));
  const down = movers.filter((m) => (m.changePct ?? 0) < 0).sort((a, c) => (a.changePct ?? 0) - (c.changePct ?? 0));
  const slim = ({ volume: _v, ...m }: Mover & { volume: number }): Mover => m;
  return {
    rows,
    warnings,
    error: null,
    complete: b.pagination?.has_more === false,
    asOf: asOfMax,
    movers: { gainers: up.slice(0, 5).map(slim), losers: down.slice(0, 5).map(slim), advancers: up.length, decliners: down.length, unchanged: movers.length - up.length - down.length },
  };
}

const moverList = (v: unknown): Mover[] =>
  (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : []).slice(0, 5).map((m) => ({ ticker: String(m.ticker ?? '').toUpperCase(), name: displayName(String(m.name ?? '')), price: round(num(m.price), 6), changePct: round(num(m.change_pct), 2) }));

/**
 * Mansa API (https://mansaapi.com): a licensed JSON feed of the ZSE ("ZIMBABWE") and VFEX boards, refreshed about every 30 minutes, with a key
 * in `MANSA_API_KEY` (free tier: 100 requests a day). Two calls a run (one per board); once a day, after the 16:00 close, four more for the
 * official market snapshot (status, index, counts, movers), which is recorded only. Read by the intraday job as well as the daily run.
 * Its VFEX closes were seen one trading day behind African Financials, hence precedence 3.5 (a page for the same day wins).
 */
export class MansaApiSource implements MarketSource {
  readonly key = 'MANSA_API' as const;
  readonly label = 'Mansa API';
  readonly homepage = 'https://mansaapi.com';
  readonly exchanges: Exchange[] = ['ZSE', 'VFEX'];
  readonly completeListingFor: Exchange[] = ['ZSE', 'VFEX'];
  readonly precedence = 3.5;
  readonly cadence = 'INTRADAY' as const;
  readonly hosts = ['mansaapi.com'];
  readonly policy = {
    minIntervalMinutes: 25,
    dailyCap: 28,
    terms: 'Licensed API with a personal key (MANSA_API_KEY on the server, never shown). Free tier: 100 requests a day; this source uses about 36 (2 per run, 4 more once a day) and is capped at 28 runs a day.',
  };
  readonly capabilities = { history: false };

  isReady(): boolean {
    return mansaConfigured();
  }

  async fetchListings(ctx: FetchContext) {
    const f = await this.fetchQuotes(ctx);
    const listings: Listing[] = f.rows.map((r) => ({ ticker: r.ticker, name: r.name, exchange: r.exchange, sector: r.sector, currency: r.currency }));
    const { rows: _rows, ...rest } = f;
    return { ...rest, listings };
  }

  fetchQuotes(ctx: FetchContext): Promise<SourceFetch> {
    const memo = ctx.memo.get(this.key) as Promise<SourceFetch> | undefined;
    if (memo) return memo;
    const p = this.read(ctx);
    ctx.memo.set(this.key, p);
    return p;
  }

  private async read(ctx: FetchContext): Promise<SourceFetch> {
    const key = apiKey();
    if (!key) return { outcome: 'FAILED', message: 'Mansa API key is not configured: set MANSA_API_KEY on the server', rows: [], pages: [], warnings: [], coverage: [] };
    const headers = { Authorization: `Bearer ${key}` };
    const rows: SourceRow[] = [];
    const pages: PageReport[] = [];
    const warnings: string[] = [];
    const coverage: Exchange[] = [];
    const boards: Array<Record<string, unknown>> = [];
    const okBoards: Array<(typeof BOARDS)[number]> = [];
    let stop: string | null = null;

    const fail = (h: HttpPage): string => (h.status === 401 || h.status === 403 ? 'Mansa rejected the API key (check MANSA_API_KEY)' : h.status === 429 ? 'Mansa daily request quota reached (free tier: 100 a day); try again tomorrow' : (h.message ?? h.outcome.toLowerCase()));

    for (const board of BOARDS) {
      const url = endpoint(this.key, board.exchange, `${BASE}/${board.id}/stocks`);
      if (stop) {
        pages.push({ page: board.exchange, url, host: new URL(url).host, status: null, outcome: 'SKIPPED', rows: 0, ms: 0, message: `Not requested: ${stop}` });
        continue;
      }
      const http = await politeGet(ctx, url, 'application/json', headers);
      if (http.outcome !== 'OK') {
        const msg = fail(http);
        if (http.status === 401 || http.status === 403 || http.status === 429) stop = msg;
        pages.push(pageReport(board.exchange, url, http, 0, 'FAILED', msg));
        continue;
      }
      let body: unknown;
      try {
        body = JSON.parse(http.text);
      } catch {
        pages.push(pageReport(board.exchange, url, http, 0, 'FAILED', 'Mansa did not return JSON'));
        continue;
      }
      const read = parseStocks(body, board);
      warnings.push(...read.warnings.map((w) => `${board.exchange} ${w}`));
      if (read.error || !read.rows.length) {
        pages.push(pageReport(board.exchange, url, http, 0, 'FAILED', read.error ?? 'No prices in the answer'));
        continue;
      }
      rows.push(...read.rows);
      if (read.complete) coverage.push(board.exchange);
      else warnings.push(`${board.exchange}: Mansa says there are more rows than it returned; not treated as a complete listing`);
      okBoards.push(board);
      pages.push(pageReport(board.exchange, url, http, read.rows.length));
      boards.push({ exchange: board.exchange, asOf: read.asOf, stocks: read.rows.length, advancers: read.movers.advancers, decliners: read.movers.decliners, unchanged: read.movers.unchanged, gainers: read.movers.gainers, losers: read.movers.losers });
    }

    // the official snapshot, once a day after the close; optional, so a failure here is a warning and never fails the read
    let official = false;
    if (ctx.snapshotDue && !stop) {
      for (const board of okBoards) {
        const entry = boards.find((b) => b.exchange === board.exchange)!;
        const sum = await politeGet(ctx, endpoint(this.key, board.exchange, `${BASE}/${board.id}`), 'application/json', headers);
        if (sum.outcome === 'OK') {
          try {
            const d = (JSON.parse(sum.text) as { data?: Record<string, unknown> }).data ?? {};
            entry.official = {
              status: typeof d.status === 'string' ? d.status : null,
              asOf: typeof d.as_of === 'string' ? d.as_of : null,
              tradingHours: typeof d.trading_hours === 'string' ? d.trading_hours : null,
              indexName: typeof d.index_name === 'string' ? d.index_name : null,
              indexValue: round(num(d.index_value), 2),
              indexChange: round(num(d.index_change), 2),
              indexChangePct: round(num(d.index_change_pct), 2),
              marketCap: num(d.market_cap),
              ytdChange: round(num(d.ytd_change), 2),
              gainersCount: num(d.gainers_count),
              losersCount: num(d.losers_count),
              stocksCount: num(d.stocks_count),
            };
            official = true;
          } catch {
            warnings.push(`${board.exchange} snapshot: the exchange summary was not JSON`);
          }
        } else warnings.push(`${board.exchange} snapshot: exchange summary ${fail(sum)}`);
        if (sum.status === 429 || sum.status === 401 || sum.status === 403) break;
        const mv = await politeGet(ctx, endpoint(this.key, board.exchange, `${BASE}/${board.id}/movers`), 'application/json', headers);
        if (mv.outcome === 'OK') {
          try {
            const j = JSON.parse(mv.text) as { data?: { gainers?: unknown; losers?: unknown }; meta?: { movers_status?: string; source_stale?: boolean } };
            entry.officialMovers = { gainers: moverList(j.data?.gainers), losers: moverList(j.data?.losers), status: j.meta?.movers_status ?? null, stale: j.meta?.source_stale === true };
            official = true;
          } catch {
            warnings.push(`${board.exchange} snapshot: the movers were not JSON`);
          }
        } else warnings.push(`${board.exchange} snapshot: movers ${fail(mv)}`);
        if (mv.status === 429 || mv.status === 401 || mv.status === 403) break;
      }
    }

    const { outcome, message } = combinePages(pages, rows.length);
    return { outcome, message, rows, pages, warnings, coverage, extra: { acquisition: 'API', officialSnapshot: official, snapshot: { fetchedAt: ctx.now.toISOString(), boards } } };
  }
}
