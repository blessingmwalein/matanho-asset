import { Prisma } from '@prisma/client';
import { toISODate } from '../../../common/decimal';
import { endpoint, pageReport, politeGet } from './http';
import { numberFrom } from './html';
import { SOURCE_LABELS, combinePages, type Exchange, type FetchContext, type Listing, type MarketSource, type PageReport, type SourceFetch, type SourceRow } from './types';

const CENTS_FACTOR = new Prisma.Decimal(100);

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

const PAGES = [
  {
    exchange: 'ZSE' as Exchange,
    currency: 'ZWG',
    source: SOURCE_LABELS.AFRICAN_FINANCIALS_ZSE,
    url: 'https://africanfinancials.com/wp-json/wp/v2/pages?slug=zimbabwe-stock-exchange-share-prices',
  },
  {
    exchange: 'VFEX' as Exchange,
    currency: 'USD',
    source: SOURCE_LABELS.AFRICAN_FINANCIALS_VFEX,
    url: 'https://africanfinancials.com/wp-json/wp/v2/pages?slug=victoria-falls-stock-exchange-share-prices',
  },
];

/**
 * The WordPress pages of africanfinancials.com (ZSE and VFEX share-price tables: price in cents, volume, sector, updated date). The site's
 * bot protection often answers the app's HTTP client with a Cloudflare challenge: that is reported as BLOCKED and never worked around.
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
    let blockedBy: string | null = null;
    for (const meta of PAGES) {
      const url = endpoint(this.key, meta.exchange, meta.url);
      if (blockedBy) {
        pages.push({ page: meta.exchange, url, host: new URL(url).host, status: null, outcome: 'SKIPPED', rows: 0, ms: 0, message: `Not requested: ${blockedBy} challenged an earlier request in this run` });
        continue;
      }
      const http = await politeGet(ctx, url, 'application/json');
      if (http.outcome === 'BLOCKED') blockedBy = http.host;
      if (http.outcome !== 'OK') {
        pages.push(pageReport(meta.exchange, url, http, 0));
        continue;
      }
      let html: string | undefined;
      try {
        const data = JSON.parse(http.text) as Array<{ content?: { rendered?: string } }>;
        html = data[0]?.content?.rendered;
      } catch {
        pages.push(pageReport(meta.exchange, url, http, 0, 'FAILED', 'The page did not return the expected JSON'));
        continue;
      }
      if (!html) {
        pages.push(pageReport(meta.exchange, url, http, 0, 'FAILED', 'No table payload in page content'));
        continue;
      }
      const parsed = parseTable(html, meta);
      if (!parsed.length) {
        pages.push(pageReport(meta.exchange, url, http, 0, 'FAILED', 'No rows parsed from source table'));
        continue;
      }
      rows.push(...parsed);
      coverage.push(meta.exchange);
      pages.push(pageReport(meta.exchange, url, http, parsed.length));
    }
    const { outcome, message } = combinePages(pages, rows.length);
    return { outcome, message, rows, pages, warnings, coverage };
  }
}

/** The existing African Financials table parser, unchanged in behaviour: cell 1 is the price in CENTS (divided by 100), cell 4 the volume, cell 6 the sector, cell 7 the "updated" date. */
export function parseTable(contentHtml: string, meta: { exchange: Exchange; currency: string; source: string }): SourceRow[] {
  const rows: SourceRow[] = [];
  const body = contentHtml.match(/<tbody[^>]*class="wpv-loop[^"]*"[^>]*>([\s\S]*?)<\/tbody>/i)?.[1];
  if (!body) return rows;
  const tr = body.match(/<tr>([\s\S]*?)<\/tr>/gi) ?? [];
  for (const rowHtml of tr) {
    const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripHtml(m[1] ?? ''));
    if (cells.length < 8) continue;
    const title = rowHtml.match(/title="([^"]+)"/i)?.[1] ?? '';
    const titleParts = title.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
    const marketCode = titleParts?.[2]?.trim() ?? '';
    const tickerStem = marketCode.split('.')[0] ?? cells[0] ?? '';
    if (!tickerStem) continue;
    const suffix = meta.exchange === 'VFEX' ? 'VX' : 'ZW';
    const ticker = `${tickerStem.toUpperCase()}.${suffix}`;
    const name = stripHtml(titleParts?.[1] ?? cells[0] ?? tickerStem);
    const closeCents = numberFrom(cells[1] ?? '');
    const volume = numberFrom(cells[4] ?? '') ?? new Prisma.Decimal(0);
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
      open: null,
      high: null,
      low: null,
      close: closeCents.div(CENTS_FACTOR).toDecimalPlaces(6),
      volume: volume.toDecimalPlaces(2),
      quoteDate: toISODate(updatedDate),
      rawSource: meta.source,
    });
  }
  return rows;
}
