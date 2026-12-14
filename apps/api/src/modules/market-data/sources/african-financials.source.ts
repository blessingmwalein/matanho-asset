import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { toISODate } from '../../../common/decimal';
import { endpoint, pageReport, politeGet } from './http';
import { canonicalStem } from './aliases';
import { numberFrom, stripHtml as cleanText } from './html';
import { SOURCE_LABELS, combinePages, type Exchange, type FetchContext, type Listing, type MarketSource, type PageReport, type SourceFetch, type SourceRow } from './types';

const CENTS_FACTOR = new Prisma.Decimal(100);
/** Snapshot of the price table kept in the run log: a table is a few KB; anything larger is not a share-price table. */
const MAX_TABLE_HTML = 60_000;

/** The original African Financials text cleaner, kept byte-for-byte so names already stored (for example "Hippo Valley Estates") never change spelling. */
function stripHtml(v: string): string {
  return v
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8217;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

interface PageMeta {
  exchange: Exchange;
  currency: string;
  source: string;
  /** the public page a person sees (read first) */
  pageUrl: string;
  /** the WordPress JSON route of the same page (read only when the public page gave no table and was not challenged) */
  jsonUrl: string;
}

const PAGES: PageMeta[] = [
  {
    exchange: 'ZSE',
    currency: 'ZWG',
    source: SOURCE_LABELS.AFRICAN_FINANCIALS_ZSE,
    pageUrl: 'https://africanfinancials.com/zimbabwe-stock-exchange-share-prices/',
    jsonUrl: 'https://africanfinancials.com/wp-json/wp/v2/pages?slug=zimbabwe-stock-exchange-share-prices',
  },
  {
    exchange: 'VFEX',
    currency: 'USD',
    source: SOURCE_LABELS.AFRICAN_FINANCIALS_VFEX,
    pageUrl: 'https://africanfinancials.com/victoria-falls-stock-exchange-share-prices/',
    jsonUrl: 'https://africanfinancials.com/wp-json/wp/v2/pages?slug=victoria-falls-stock-exchange-share-prices',
  },
];

export const pageMetaOf = (exchange: Exchange): PageMeta => PAGES.find((p) => p.exchange === exchange)!;

export type Acquisition = 'SERVER_FETCH' | 'UPLOAD' | 'BROWSER_CAPTURE';

/** A figure shown beside the prices (an exchange rate or an index level). Recorded with the snapshot only; never applied to a price or a valuation. */
export interface Reading {
  label: string;
  value: string;
  /** index tables only, as the page shows it, for example "▲ 4.55 / 0.86%" */
  change: string | null;
}

/** What one acquired page left behind: enough to prove where the prices came from and to re-read them later. Stored in `MarketSourceRun.details`. */
export interface PageSnapshot {
  exchange: Exchange;
  via: Acquisition;
  url: string | null;
  fileName: string | null;
  title: string | null;
  capturedAt: string;
  /** SHA-256 of the whole page (or of the captured payload) as received */
  sha256: string;
  bytes: number;
  marketDate: string | null;
  rowCount: number;
  zwgRate: string | null;
  rates: Reading[];
  indices: Reading[];
  /** the price table only (not the 1 MB page) */
  tableHtml: string;
}

export interface PageReading {
  exchange: Exchange | null;
  title: string | null;
  rows: SourceRow[];
  /** rows that were on the page but not usable, with the reason (for example "Zeco: no price"). */
  rejected: Array<{ name: string; reason: string }>;
  marketDate: string | null;
  rates: Reading[];
  indices: Reading[];
  zwgRate: string | null;
  tableHtml: string;
}

/** The credential the site's owner may grant us (a request header agreed with them). Optional; without it the page is requested like any visitor would. Never logged or stored. */
export function accessHeaders(): Record<string, string> | undefined {
  const name = process.env.AF_ACCESS_HEADER_NAME?.trim();
  const value = process.env.AF_ACCESS_HEADER_VALUE?.trim();
  if (!name || !value || !/^[A-Za-z0-9-]{1,64}$/.test(name)) return undefined;
  return { [name]: value };
}
export const accessConfigured = (): boolean => !!accessHeaders();

export const sha256Of = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * The WordPress pages of africanfinancials.com (ZSE and VFEX share-price tables: price in cents, volume, sector, updated date). The site's
 * bot protection often answers the app's HTTP client with a Cloudflare challenge: that is reported as BLOCKED and never worked around. When
 * the site grants access (an allow-listed address or an agreed request header, `AF_ACCESS_HEADER_NAME` / `AF_ACCESS_HEADER_VALUE`) this
 * adapter works unchanged; until then a person hands the page over (upload or capture from their own browser, `MarketSyncService.importPage`).
 * Terms: no terms of use were found for automated reading of these pages; the client must confirm permission before relying on it.
 */
export class AfricanFinancialsSource implements MarketSource {
  readonly key = 'AFRICAN_FINANCIALS' as const;
  readonly label = 'African Financials';
  readonly homepage = 'https://africanfinancials.com';
  readonly exchanges: Exchange[] = ['ZSE', 'VFEX'];
  readonly completeListingFor: Exchange[] = ['ZSE', 'VFEX'];
  readonly precedence = 3;
  readonly hosts = ['africanfinancials.com'];
  readonly policy = {
    minIntervalMinutes: 30,
    terms: 'Public WordPress pages; no terms of use found for automated reading and the site challenges automated clients. The client must confirm permission. Never read behind a login.',
  };
  readonly capabilities = { history: false };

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
    const rows: SourceRow[] = [];
    const pages: PageReport[] = [];
    const warnings: string[] = [];
    const coverage: Exchange[] = [];
    const snapshots: PageSnapshot[] = [];
    const headers = accessHeaders();
    let blockedBy: string | null = null;
    for (const meta of PAGES) {
      const pageUrl = endpoint(this.key, meta.exchange, meta.pageUrl);
      if (blockedBy) {
        pages.push({ page: meta.exchange, url: pageUrl, host: new URL(pageUrl).host, status: null, outcome: 'SKIPPED', rows: 0, ms: 0, message: `Not requested: ${blockedBy} challenged an earlier request in this run` });
        continue;
      }

      // 1. the public page a visitor sees
      const http = await politeGet(ctx, pageUrl, 'text/html,application/xhtml+xml', headers);
      if (http.outcome === 'BLOCKED') {
        blockedBy = http.host;
        pages.push(pageReport(meta.exchange, pageUrl, http, 0));
        continue;
      }
      let reading: PageReading | null = null;
      let used = { url: pageUrl, http, text: http.text };
      let firstProblem: string | null = null;
      if (http.outcome === 'OK') {
        reading = readPage(http.text, meta);
        if (!reading.rows.length) {
          firstProblem = 'the page had no price table';
          reading = null;
        }
      } else firstProblem = http.message ?? http.outcome.toLowerCase();

      // 2. only when that gave nothing and was not challenged: the same page through the WordPress JSON route
      if (!reading) {
        const jsonUrl = endpoint(this.key, meta.exchange, meta.jsonUrl);
        const jh = await politeGet(ctx, jsonUrl, 'application/json', headers);
        if (jh.outcome === 'BLOCKED') {
          blockedBy = jh.host;
          pages.push(pageReport(meta.exchange, jsonUrl, jh, 0));
          continue;
        }
        if (jh.outcome !== 'OK') {
          pages.push(pageReport(meta.exchange, jsonUrl, jh, 0, undefined, `Public page: ${firstProblem}; JSON route: ${jh.message ?? jh.outcome.toLowerCase()}`));
          continue;
        }
        let html: string | undefined;
        try {
          const data = JSON.parse(jh.text) as Array<{ content?: { rendered?: string } }>;
          html = data[0]?.content?.rendered;
        } catch {
          pages.push(pageReport(meta.exchange, jsonUrl, jh, 0, 'FAILED', 'The page did not return the expected JSON'));
          continue;
        }
        if (!html) {
          pages.push(pageReport(meta.exchange, jsonUrl, jh, 0, 'FAILED', 'No table payload in page content'));
          continue;
        }
        reading = readPage(html, meta);
        used = { url: jsonUrl, http: jh, text: html };
        if (!reading.rows.length) {
          pages.push(pageReport(meta.exchange, jsonUrl, jh, 0, 'FAILED', 'No rows parsed from source table'));
          continue;
        }
      }
      rows.push(...reading.rows);
      warnings.push(...reading.rejected.map((r) => `${meta.exchange} ${r.name}: ${r.reason}`));
      coverage.push(meta.exchange);
      snapshots.push(snapshotOf(reading, meta.exchange, { via: 'SERVER_FETCH', url: used.url, fileName: null, capturedAt: ctx.now, raw: used.text }));
      pages.push(pageReport(meta.exchange, used.url, used.http, reading.rows.length));
    }
    const { outcome, message } = combinePages(pages, rows.length);
    return { outcome, message, rows, pages, warnings, coverage, extra: { acquisition: 'SERVER_FETCH', snapshots } };
  }
}

// ── parsing ────────────────────────────────────────────────────────────────────

const TBODY = /<tbody\b[^>]*class="[^"]*\bwpv-loop\b[^"]*"[^>]*>([\s\S]*?)<\/tbody>/gi;
const ROW = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
const FLAGS = /[\u{1F1E6}-\u{1F1FF}]/gu;

/** One data row of the price table, or the reason it cannot be used. Rows with fewer than 8 cells are not price rows and are ignored. */
function readRow(rowHtml: string, meta: Pick<PageMeta, 'exchange' | 'currency' | 'source'>): { row?: SourceRow; reject?: { name: string; reason: string } } {
  const cells = [...rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripHtml(m[1] ?? ''));
  if (cells.length < 8) return {};
  const title = rowHtml.match(/title="([^"]+)"/i)?.[1] ?? '';
  const titleParts = title.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  const marketCode = titleParts?.[2]?.trim() ?? '';
  const tickerStem = marketCode.split('.')[0] ?? cells[0] ?? '';
  const display = stripHtml(titleParts?.[1] ?? cells[0] ?? tickerStem) || tickerStem || 'row';
  if (!tickerStem) return { reject: { name: display, reason: 'no ticker on the page' } };
  const suffix = meta.exchange === 'VFEX' ? 'VX' : 'ZW';
  const ticker = `${canonicalStem(meta.exchange, tickerStem)}.${suffix}`;
  const closeCents = numberFrom(cells[1] ?? '');
  const volume = numberFrom(cells[4] ?? '') ?? new Prisma.Decimal(0);
  if (!closeCents) return { reject: { name: display, reason: `no price (the page shows "${cells[1] ?? ''}")` } };
  // a quote of 0.00 means "not quoted today", not a price of zero: writing it would value the holding at nothing
  if (closeCents.lte(0)) return { reject: { name: display, reason: 'no price (quoted 0.00); not imported' } };
  const updatedRaw = cells[7] ?? '';
  const updatedDate = new Date(`${updatedRaw} UTC`);
  if (Number.isNaN(updatedDate.getTime())) return { reject: { name: display, reason: `no valid date (the page shows "${updatedRaw}")` } };
  return {
    row: {
      ticker,
      name: display,
      exchange: meta.exchange,
      currency: meta.currency,
      sector: (cells[6] ?? '').trim() || null,
      open: null,
      high: null,
      low: null,
      close: closeCents.div(CENTS_FACTOR).toDecimalPlaces(6),
      volume: volume.toDecimalPlaces(2),
      quoteDate: toISODate(updatedDate),
      rawSource: meta.source,
    },
  };
}

/** The existing African Financials table parser: cell 1 is the price in CENTS (divided by 100), cell 4 the volume, cell 6 the sector, cell 7 the "updated" date. Reads the first `wpv-loop` table in the markup given. */
export function parseTable(contentHtml: string, meta: { exchange: Exchange; currency: string; source: string }): SourceRow[] {
  const rows: SourceRow[] = [];
  const body = contentHtml.match(/<tbody[^>]*class="wpv-loop[^"]*"[^>]*>([\s\S]*?)<\/tbody>/i)?.[1];
  if (!body) return rows;
  for (const m of body.matchAll(ROW)) {
    const r = readRow(m[1] ?? '', meta).row;
    if (r) rows.push(r);
  }
  return rows;
}

/** Which exchange a saved page or capture is, from its title (or the page address): "Zimbabwe Stock Exchange (ZSE) Share Prices" or "Victoria Falls Stock Exchange (VFEX) Share Prices". */
export function exchangeFromTitle(...hints: Array<string | null | undefined>): Exchange | null {
  for (const h of hints) {
    const t = (h ?? '').toLowerCase();
    if (!t) continue;
    if (/victoria[\s-]+falls|\bvfex\b/.test(t)) return 'VFEX';
    if (/zimbabwe[\s-]+stock[\s-]+exchange|\bzse\b/.test(t)) return 'ZSE';
  }
  return null;
}

/** The title of a full saved page, or its canonical address when the title is missing. */
export function titleOf(html: string): { title: string | null; canonical: string | null } {
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const c = /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1] ?? /<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i.exec(html)?.[1];
  return { title: t ? cleanText(t) : null, canonical: c ?? null };
}

const cleanLabel = (v: string): string => cleanText(v).replace(FLAGS, '').replace(/\s+/g, ' ').trim();

/**
 * Reads a whole African Financials page, or only the tables a browser capture hands over: the price table (the `wpv-loop` table whose rows
 * have at least 8 cells) plus the small rate table (one figure per row) and index table (a level and a change per row). A row quoted 0.00 is
 * reported, never imported. Pure: no network, no database.
 */
export function readPage(html: string, meta: Pick<PageMeta, 'exchange' | 'currency' | 'source'>): PageReading {
  const out: PageReading = { exchange: meta.exchange, title: null, rows: [], rejected: [], marketDate: null, rates: [], indices: [], zwgRate: null, tableHtml: '' };
  out.title = titleOf(html).title;
  let priceFound = false;
  for (const m of html.matchAll(TBODY)) {
    const body = m[1] ?? '';
    const rows = [...body.matchAll(ROW)].map((r) => r[1] ?? '');
    const tdCounts = rows.map((r) => (r.match(/<td\b/gi) ?? []).length);
    if (!priceFound && tdCounts.some((n) => n >= 8)) {
      priceFound = true;
      for (const r of rows) {
        const res = readRow(r, meta);
        if (res.row) out.rows.push(res.row);
        else if (res.reject) out.rejected.push(res.reject);
      }
      out.tableHtml = m[0].replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\s+/g, ' ').slice(0, MAX_TABLE_HTML);
      continue;
    }
    // small readings tables: <th> label, then one value (rate) or a value and a change (index)
    for (const r of rows) {
      const th = /<th\b[^>]*>([\s\S]*?)<\/th>/i.exec(r)?.[1];
      const tds = [...r.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => cleanText(x[1] ?? ''));
      if (!th || !tds.length || tds.length > 3) continue;
      const label = cleanLabel(th);
      const value = numberFrom(tds[0] ?? '');
      if (!label || !value) continue;
      const change = tds[1] && !/^[-–—]+$/.test(tds[1]) ? tds[1] : null;
      (tds.length === 1 ? out.rates : out.indices).push({ label, value: value.toString(), change });
    }
  }
  const zwg = out.rates.find((r) => /\bzwg\b|\bzwl\b/i.test(r.label));
  out.zwgRate = zwg ? zwg.value : null;
  out.marketDate = out.rows.reduce<string | null>((a, r) => (!a || r.quoteDate > a ? r.quoteDate : a), null);
  return out;
}

/** `readPage` for a page whose exchange is not known yet: it is taken from the title or the page address, or `null` exchange comes back with no rows. */
export function readUnknownPage(html: string, hints: Array<string | null | undefined> = []): PageReading {
  const t = titleOf(html);
  const exchange = exchangeFromTitle(t.title, t.canonical, ...hints);
  if (!exchange) return { exchange: null, title: t.title, rows: [], rejected: [], marketDate: null, rates: [], indices: [], zwgRate: null, tableHtml: '' };
  return readPage(html, pageMetaOf(exchange));
}

export function snapshotOf(reading: PageReading, exchange: Exchange, from: { via: Acquisition; url: string | null; fileName: string | null; capturedAt: Date | string; raw: string }): PageSnapshot {
  return {
    exchange,
    via: from.via,
    url: from.url,
    fileName: from.fileName,
    title: reading.title,
    capturedAt: from.capturedAt instanceof Date ? from.capturedAt.toISOString() : from.capturedAt,
    sha256: sha256Of(from.raw),
    bytes: Buffer.byteLength(from.raw, 'utf8'),
    marketDate: reading.marketDate,
    rowCount: reading.rows.length,
    zwgRate: reading.zwgRate,
    rates: reading.rates,
    indices: reading.indices,
    tableHtml: reading.tableHtml,
  };
}
