import { Prisma } from '@prisma/client';
import { canonicalStem } from './aliases';
import { endpoint, pageReport, politeGet } from './http';
import { harareDate, looseDate, numberFrom, readTables, stripHtml, type TableRow } from './html';
import { SOURCE_LABELS, combinePages, type Exchange, type FetchContext, type Listing, type MarketSource, type PageReport, type SourceFetch, type SourceRow } from './types';

const URL_ZSE = 'https://afx.kwayisi.org/zse/';
const TICKER = /^[A-Z][A-Z0-9]{0,9}$/;

/**
 * afx.kwayisi.org/zse/ : the full list of ZSE counters (Ticker, Name, Volume, Price in ZWG, Change) plus the ZSE All Share index. Approved by
 * the client on 3 Dec 2026 as a second ZSE source.
 *
 * Politeness (the site's robots.txt is `User-agent: *`, `Crawl-delay: 60`, no Disallow): ONE request per run, to `/zse/` only; never the
 * sitemap, never the company pages, never `/vfex/` (404: there is no VFEX page); at most one run a day (`policy.dailyCap`) and never two
 * requests to the host within 60 s (`HOST_MIN_GAP_MS` in http.ts). The page uses HTML5 tolerant markup (rows and cells without closing
 * tags), read by `readTables`. Prices are ZWG. No terms of use were found on the page: the client confirms them before relying on this
 * source; the price is shown as "Source: afx.kwayisi.org".
 */
export class AfxKwayisiSource implements MarketSource {
  readonly key = 'AFX_KWAYISI' as const;
  readonly label = 'afx.kwayisi.org (ZSE)';
  readonly homepage = 'https://afx.kwayisi.org/zse/';
  readonly exchanges: Exchange[] = ['ZSE'];
  readonly completeListingFor: Exchange[] = ['ZSE'];
  readonly precedence = 4;
  readonly hosts = ['afx.kwayisi.org'];
  readonly policy = {
    minIntervalMinutes: 24 * 60,
    dailyCap: 1,
    terms: 'robots.txt: Crawl-delay 60 s, no Disallow. One request per run (/zse/ only), at most one run a day. No terms of use were found on the page; the client must confirm them. Source credit shown: afx.kwayisi.org.',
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
      const pages: PageReport[] = [pageReport('ZSE', url, http, 0)];
      const { outcome, message } = combinePages(pages, 0);
      return { outcome, message, rows: [], pages, warnings: [], coverage: [] };
    }
    const parsed = parseZsePage(http.text, ctx.now);
    if (!parsed.rows.length) {
      const pages = [pageReport('ZSE', url, http, 0, 'FAILED', parsed.error ?? 'No rows parsed from the page')];
      return { outcome: 'FAILED', message: parsed.error ?? 'No rows parsed from the page', rows: [], pages, warnings: parsed.warnings, coverage: [], extra: parsed.index ? { index: parsed.index } : undefined };
    }
    const pages = [pageReport('ZSE', url, http, parsed.rows.length)];
    return { outcome: 'OK', message: null, rows: parsed.rows, pages, warnings: parsed.warnings, coverage: parsed.complete ? ['ZSE'] : [], extra: parsed.index ? { index: parsed.index } : undefined };
  }
}

const cellsOf = (r: TableRow) => r.cells.map((c) => c.text);

/** Pure parser (checked offline against the saved page). */
export function parseZsePage(html: string, now: Date): { rows: SourceRow[]; index: Record<string, unknown> | null; warnings: string[]; complete: boolean; error: string | null } {
  const warnings: string[] = [];
  const tables = readTables(html);
  const text = stripHtml(html.slice(html.indexOf('<main') >= 0 ? html.indexOf('<main') : 0));

  // the trading day: the page's own "ZSE TRADING SUMMARY FOR WEDNESDAY, DECEMBER 2, 2026", else the last-update stamp
  const summary = /TRADING SUMMARY FOR\s+[A-Z]+,\s*([A-Z]+\s+\d{1,2},\s*\d{4})/i.exec(text)?.[1];
  let quoteDate = summary ? looseDate(summary) : null;
  if (!quoteDate) {
    const stamp = /<time[^>]*datetime=["']?([0-9T:+\-Z.]+)/i.exec(html)?.[1];
    const d = stamp ? new Date(stamp) : null;
    if (d && !Number.isNaN(d.getTime())) {
      quoteDate = harareDate(d);
      warnings.push('The page gives no trading-summary date; dated by its last-update stamp');
    }
  }
  const currencyStated = /quoted in Zimbabwe Gold|\bZWG\b/i.test(text);

  // table 0: the All Share index
  let index: Record<string, unknown> | null = null;
  const idxTable = tables.find((t) => /ZSE-ASI/i.test(cellsOf(t[0] ?? { attrs: '', header: true, cells: [] }).join(' ')) && /Market Cap/i.test(cellsOf(t[0]!).join(' ')));
  const idxRow = idxTable?.find((r) => !r.header);
  if (idxRow && idxRow.cells.length >= 3) {
    const [lvl, ytd, cap] = cellsOf(idxRow);
    const value = numberFrom((/^([\d,.]+)/.exec(lvl ?? '')?.[1] ?? ''));
    const change = numberFrom((/\(([+-]?[\d.,]+)\)/.exec(lvl ?? '')?.[1] ?? ''));
    const ytdMatch = /([+-]?[\d.,]+)\s*\(([+-]?[\d.]+)%\)/.exec(ytd ?? '');
    const capMatch = /([A-Z]{3})\s*([\d.,]+)\s*(Tn|Bn|Mn|B|M|K)?/i.exec(cap ?? '');
    const mult: Record<string, number> = { tn: 1e12, bn: 1e9, b: 1e9, mn: 1e6, m: 1e6, k: 1e3 };
    index = {
      name: 'ZSE-ASI',
      date: quoteDate,
      value: value?.toString() ?? null,
      change: change?.toString() ?? null,
      ytdChange: numberFrom(ytdMatch?.[1] ?? '')?.toString() ?? null,
      ytdPct: numberFrom(ytdMatch?.[2] ?? '')?.toString() ?? null,
      marketCap: capMatch ? { currency: capMatch[1]!.toUpperCase(), text: (cap ?? '').trim(), value: Number(capMatch[2]!.replace(/,/g, '')) * (mult[(capMatch[3] ?? '').toLowerCase()] ?? 1) } : null,
    };
  }

  // table 3: the full list of counters
  const list = tables.find((t) => {
    const h = cellsOf(t[0] ?? { attrs: '', header: true, cells: [] }).map((x) => x.toLowerCase());
    return h[0] === 'ticker' && h.includes('name') && h.includes('price');
  });
  if (!list) return { rows: [], index, warnings, complete: false, error: 'The page has no Ticker / Name / Volume / Price table (the layout may have changed)' };
  if (!quoteDate) return { rows: [], index, warnings, complete: false, error: 'The page states no trading date, so no price can be dated' };
  if (!currencyStated) return { rows: [], index, warnings, complete: false, error: 'The page does not state the currency, so nothing was read' };
  const head = cellsOf(list[0]!).map((x) => x.toLowerCase());
  const at = (n: string) => head.indexOf(n);
  const iTicker = at('ticker');
  const iName = at('name');
  const iVol = at('volume');
  const iPrice = at('price');

  const rows: SourceRow[] = [];
  const seen = new Set<string>();
  let stale = 0;
  for (const r of list.slice(1)) {
    if (r.header) continue;
    const c = cellsOf(r);
    const stem = (c[iTicker] ?? '').trim().toUpperCase();
    if (!TICKER.test(stem)) continue;
    const price = numberFrom(c[iPrice] ?? '');
    if (!price || price.lte(0)) {
      warnings.push(`${stem}: no usable price`);
      continue;
    }
    const ticker = `${canonicalStem('ZSE', stem)}.ZW`;
    if (seen.has(ticker)) continue;
    seen.add(ticker);
    const isStale = /\bss\b/.test(r.attrs);
    if (isStale) stale += 1;
    rows.push({
      ticker,
      name: (c[iName] ?? '').trim() || stem,
      exchange: 'ZSE',
      sector: null,
      currency: 'ZWG',
      open: null,
      high: null,
      low: null,
      close: price.toDecimalPlaces(6),
      volume: (numberFrom(c[iVol] ?? '') ?? new Prisma.Decimal(0)).toDecimalPlaces(2),
      quoteDate,
      rawSource: SOURCE_LABELS.AFX_KWAYISI,
      stale: isStale || undefined,
    });
  }
  if (stale) warnings.push(`${stale} counter${stale === 1 ? '' : 's'} marked by the site as not traded recently`);
  // "Showing 1 - 44 of 44 listings": a complete listing only when every listed counter was read
  const total = /Showing\s+\d+\s*-\s*\d+\s+of\s+(\d+)\s+listings/i.exec(text)?.[1];
  const complete = !!total && Number(total) === rows.length;
  if (total && Number(total) !== rows.length) warnings.push(`The page lists ${total} counters; ${rows.length} were read`);
  if (!total) warnings.push('The page states no listing total; not treated as a complete listing');
  return { rows, index, warnings, complete, error: null };
}
