import { Prisma } from '@prisma/client';
import { endpoint, pageReport, politeGet } from './http';
import { lastCompletedSession, numberFrom, readTables, type TableRow } from './html';
import { SOURCE_LABELS, combinePages, type Exchange, type FetchContext, type Listing, type MarketSource, type SourceFetch, type SourceRow } from './types';

const URL_HOME = 'https://www.zse.co.zw/';
const CENTS = new Prisma.Decimal(100);

/**
 * The public home page of the Zimbabwe Stock Exchange (www.zse.co.zw): the Top Gainers, Top Losers, Exchange Traded Funds and Real Estate
 * Investment Trusts tables. Values are in CENTS of ZWG ("Value (Cents)") and are divided by 100 here. It is a cross-check and the
 * highest-precedence source for the tickers it shows: only top movers, not the full list (so it never drives a missed-sync count).
 *
 * IMPORTANT: when the page was probed on 3 Dec 2026 its tables were still the loading skeleton (the figures are filled in by the browser,
 * not present in the page the app receives). In that case this adapter reports UNAVAILABLE with a plain explanation; it does not look for
 * a hidden data endpoint. If a copy of the page ever carries real figures, they are read exactly as described above.
 * The page states no date: rows are dated by the last completed ZSE session (a warning says so).
 * Terms: the exchange's website terms of use must be read by the client before relying on this source; only the public home page is read.
 */
export class ZsePublicSource implements MarketSource {
  readonly key = 'ZSE_PUBLIC' as const;
  readonly label = 'ZSE website (top movers)';
  readonly homepage = 'https://www.zse.co.zw';
  readonly exchanges: Exchange[] = ['ZSE'];
  readonly completeListingFor: Exchange[] = [];
  readonly precedence = 1;
  readonly hosts = ['www.zse.co.zw', 'zse.co.zw'];
  readonly policy = {
    minIntervalMinutes: 30,
    terms: 'Public home page only; the website terms of use must be read by the client. Official full feed: ZSE Data Direct (account and terms required, not built).',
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
    const url = endpoint(this.key, 'HOME', URL_HOME);
    const http = await politeGet(ctx, url, 'text/html');
    if (http.outcome !== 'OK') {
      const pages = [pageReport('Home page', url, http, 0)];
      const { outcome, message } = combinePages(pages, 0);
      return { outcome, message, rows: [], pages, warnings: [], coverage: [] };
    }
    const parsed = parseHome(http.text, ctx.now);
    if (parsed.skeleton && !parsed.rows.length) {
      const msg = 'The home page tables are filled in by the browser; the page the app receives carries no figures to read';
      return { outcome: 'UNAVAILABLE', message: msg, rows: [], pages: [pageReport('Home page', url, http, 0, 'UNAVAILABLE', msg)], warnings: [], coverage: [] };
    }
    if (!parsed.rows.length) {
      const msg = 'No recognisable Top Gainers / Top Losers / ETF / REIT figures on the page (the layout may have changed)';
      return { outcome: 'FAILED', message: msg, rows: [], pages: [pageReport('Home page', url, http, 0, 'FAILED', msg)], warnings: [], coverage: [] };
    }
    return { outcome: 'OK', message: null, rows: parsed.rows, pages: [pageReport('Home page', url, http, parsed.rows.length)], warnings: parsed.warnings, coverage: [] };
  }
}

const WANTED = [/top gainers/i, /top losers/i, /exchange traded funds/i, /real estate investment trusts/i];

/** Pure parser (checked offline). A symbol cell is a ticker; an ETF or REIT cell is a name: a ticker is taken from it only when the cell itself holds a code. */
export function parseHome(html: string, now: Date): { rows: SourceRow[]; skeleton: boolean; warnings: string[] } {
  const warnings: string[] = [];
  const quoteDate = lastCompletedSession(now);
  warnings.push(`The page states no date: prices are dated ${quoteDate}, the last completed ZSE session`);
  const tables = readTables(html);
  let skeleton = false;
  let dataTables = 0;
  const rows: SourceRow[] = [];
  const seen = new Set<string>();
  for (const t of tables) {
    const title = (t[0]?.cells[0]?.text ?? '').trim();
    if (!WANTED.some((w) => w.test(title))) continue;
    dataTables += 1;
    const head = (t.find((r, i) => i > 0 && r.header) ?? t[1])?.cells.map((c) => c.text.toLowerCase()) ?? [];
    const iName = head.findIndex((h) => /symbol|name/.test(h));
    const iVal = head.findIndex((h) => /value/.test(h));
    const data = t.filter((r): r is TableRow => !r.header && r.cells.length >= 2);
    if (data.length && data.every((r) => /animate-pulse/.test(r.cells.map((c) => c.html).join('')) && !r.cells.some((c) => /\d/.test(c.text)))) {
      skeleton = true;
      continue;
    }
    for (const r of data) {
      const label = r.cells[iName >= 0 ? iName : 0]?.text.trim() ?? '';
      const cents = numberFrom(r.cells[iVal >= 0 ? iVal : 1]?.text ?? '');
      if (!label || !cents || cents.lte(0)) continue;
      const isSymbolTable = /gainers|losers/i.test(title);
      let stem: string | null = null;
      const code = /^([A-Za-z0-9]{2,10})(?:\.[A-Za-z]{2})?$/.exec(label)?.[1] ?? /\(([A-Za-z0-9]{2,10})(?:\.[A-Za-z]{2})?\)\s*$/.exec(label)?.[1] ?? null;
      if (code && (isSymbolTable || label === label.toUpperCase() || /\(/.test(label))) stem = code.toUpperCase();
      const ticker = stem ? `${stem}.ZW` : null;
      const key = ticker ?? `name:${label.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        ticker,
        // a bare symbol carries no company name: the sync then never renames a security nor creates one from this row
        name: ticker ? (/^[A-Za-z0-9]{2,10}(\.[A-Za-z]{2})?$/.test(label) ? '' : label.replace(/\s*\([^)]*\)\s*$/, '').trim()) : label,
        exchange: 'ZSE',
        sector: null,
        currency: 'ZWG',
        open: null,
        high: null,
        low: null,
        close: cents.div(CENTS).toDecimalPlaces(6),
        volume: new Prisma.Decimal(0),
        quoteDate,
        rawSource: SOURCE_LABELS.ZSE_PUBLIC,
      });
    }
  }
  if (!dataTables) skeleton = false;
  return { rows, skeleton, warnings };
}
