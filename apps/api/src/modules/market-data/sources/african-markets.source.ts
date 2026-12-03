import { Prisma } from '@prisma/client';
import { endpoint, maintenanceBody, pageReport, politeGet } from './http';
import { lastCompletedSession, looseDate, numberFrom, readTables, stripHtml } from './html';
import { MAINTENANCE_MESSAGE, SOURCE_LABELS, combinePages, type Exchange, type FetchContext, type Listing, type MarketSource, type SourceFetch, type SourceRow } from './types';

const URL_ZSE = 'https://www.african-markets.com/en/stock-markets/zse';
const TICKER = /^[A-Z0-9]{2,10}$/;

/**
 * african-markets.com, Zimbabwe Stock Exchange page. On 3 Dec 2026 the site served a "We'll be back soon" maintenance page, so the layout of
 * the real table could NOT be verified. This adapter is therefore written defensively and does not guess selectors:
 *  - a maintenance page (or any answer without a price table) is UNAVAILABLE ("Source in maintenance"), never a failure;
 *  - a table is read only when its header row names a ticker/symbol/code column and a price column; the currency must be stated on the
 *    page (a "(ZWG)" in the header or "prices in ZWG" text), otherwise nothing is read (it will not guess);
 *  - a table that does not match is reported as such.
 * It is not a complete-listing source (never drives a missed-sync count). Terms: the site's terms of use must be read by the client.
 */
export class AfricanMarketsSource implements MarketSource {
  readonly key = 'AFRICAN_MARKETS' as const;
  readonly label = 'African Markets (ZSE)';
  readonly homepage = 'https://www.african-markets.com';
  readonly exchanges: Exchange[] = ['ZSE'];
  readonly completeListingFor: Exchange[] = [];
  readonly precedence = 2;
  readonly hosts = ['www.african-markets.com', 'african-markets.com'];
  readonly policy = {
    minIntervalMinutes: 30,
    terms: 'Public page; the site terms of use must be read by the client before relying on it. It currently serves a maintenance page; the adapter switches on by itself when the table returns.',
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
    const url = endpoint(this.key, 'ZSE', URL_ZSE);
    const http = await politeGet(ctx, url, 'text/html');
    if (http.outcome !== 'OK') {
      const pages = [pageReport('ZSE', url, http, 0)];
      const { outcome, message } = combinePages(pages, 0);
      return { outcome, message, rows: [], pages, warnings: [], coverage: [] };
    }
    const parsed = parseMarkets(http.text, ctx.now);
    if (parsed.rows.length) return { outcome: 'OK', message: null, rows: parsed.rows, pages: [pageReport('ZSE', url, http, parsed.rows.length)], warnings: parsed.warnings, coverage: [] };
    const message = parsed.refused ?? (maintenanceBody(http.text) ? MAINTENANCE_MESSAGE : 'No recognisable price table on the page (the layout may have changed); nothing was read');
    const outcome = parsed.refused ? 'FAILED' : 'UNAVAILABLE';
    return { outcome, message, rows: [], pages: [pageReport('ZSE', url, http, 0, outcome, message)], warnings: parsed.warnings, coverage: [] };
  }
}

const HEAD = {
  ticker: /^(ticker|symbol|code|epic|market code|mnemonic)\b/i,
  name: /^(company|name|security|stock|issuer|counter)\b/i,
  price: /^(price|last|last price|close|closing|closing price|last traded)\b/i,
  volume: /^(volume|vol)\b/i,
  sector: /^(sector|industry)\b/i,
  date: /^(date|updated|last updated|as of)\b/i,
};

/** Pure parser. `refused` is set when a price table was found but cannot be read safely (no stated currency). */
export function parseMarkets(html: string, now: Date): { rows: SourceRow[]; warnings: string[]; refused: string | null } {
  const warnings: string[] = [];
  const pageText = stripHtml(html);
  for (const t of readTables(html)) {
    const headRow = t.find((r) => r.header) ?? t[0];
    if (!headRow) continue;
    const head = headRow.cells.map((c) => c.text.trim());
    const idx = (re: RegExp) => head.findIndex((h) => re.test(h));
    const iTicker = idx(HEAD.ticker);
    const iPrice = idx(HEAD.price);
    if (iTicker < 0 || iPrice < 0) continue;
    const iName = idx(HEAD.name);
    const iVol = idx(HEAD.volume);
    const iSector = idx(HEAD.sector);
    const iDate = idx(HEAD.date);
    const priceHead = head[iPrice] ?? '';
    const currency = /\(([A-Za-z]{3})\)/.exec(priceHead)?.[1]?.toUpperCase() ?? /\bprices?\s+(?:are\s+)?(?:quoted\s+)?in\s+([A-Za-z]{3})\b/i.exec(pageText)?.[1]?.toUpperCase() ?? null;
    if (!currency) return { rows: [], warnings, refused: 'A price table was found but the page does not state its currency, so nothing was read (the adapter will not guess)' };
    const inCents = /cent/i.test(priceHead);
    const stated = looseDate(/(?:as of|last updated|updated)[:\s]*([^|]{6,30})/i.exec(pageText)?.[1] ?? '');
    const fallback = lastCompletedSession(now);
    if (iDate < 0 && !stated) warnings.push(`The page states no date: prices are dated ${fallback}, the last completed ZSE session`);
    const rows: SourceRow[] = [];
    const seen = new Set<string>();
    for (const r of t) {
      if (r === headRow || r.header) continue;
      const stem = (r.cells[iTicker]?.text ?? '').split('.')[0]!.trim().toUpperCase();
      if (!TICKER.test(stem)) continue;
      let price = numberFrom(r.cells[iPrice]?.text ?? '');
      if (!price || price.lte(0)) continue;
      if (inCents) price = price.div(100);
      const ticker = `${stem}.ZW`;
      if (seen.has(ticker)) continue;
      seen.add(ticker);
      rows.push({
        ticker,
        name: (iName >= 0 ? r.cells[iName]?.text.trim() : '') || '',
        exchange: 'ZSE',
        sector: (iSector >= 0 ? r.cells[iSector]?.text.trim() : '') || null,
        currency,
        open: null,
        high: null,
        low: null,
        close: price.toDecimalPlaces(6),
        volume: (numberFrom(iVol >= 0 ? (r.cells[iVol]?.text ?? '') : '') ?? new Prisma.Decimal(0)).toDecimalPlaces(2),
        quoteDate: (iDate >= 0 ? looseDate(r.cells[iDate]?.text ?? '') : null) ?? stated ?? fallback,
        rawSource: SOURCE_LABELS.AFRICAN_MARKETS,
      });
    }
    if (rows.length) return { rows, warnings, refused: null };
  }
  return { rows: [], warnings, refused: null };
}
