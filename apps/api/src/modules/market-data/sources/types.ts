import type { Prisma } from '@prisma/client';
import type { MarketSourceKey } from '@nexus/shared';

/**
 * Market data source framework.
 *
 * A source adapter reads ONE public page (or a few pages of one site), turns it into normalised rows and reports what happened
 * (`outcome`). It never touches the database: the sync service merges the rows of every adapter (precedence, discrepancies, the
 * currency rule), writes them in bulk and records one `MarketSourceRun` per source per run.
 *
 * PLUG-IN POINT FOR A CREDENTIALED FEED (ZSE Data Direct, `ZSE_DATADIRECT` / `VFEX_DATADIRECT`): NOT built, by the client's decision.
 * To add one later: implement `MarketSource` in `sources/`, add its key to `MARKET_SOURCE_KEYS` in `@nexus/shared`, register it in
 * `sources/registry.ts`, and read its credentials from a server-side setting or environment variable (never from code, never logged,
 * never written into a run `details`). Everything else (merge policy, schedule, status card, run history) already works per source key.
 */

export type Exchange = 'ZSE' | 'VFEX';

/** What one adapter run ended as. UNAVAILABLE = the site is up but says it is not serving data (maintenance, tables not in the page). BLOCKED = the site's bot protection answered; we never try to get past it. */
export type SourceOutcome = 'OK' | 'PARTIAL' | 'UNAVAILABLE' | 'BLOCKED' | 'FAILED';
export type PageOutcome = Exclude<SourceOutcome, 'PARTIAL'> | 'SKIPPED';

export const BLOCKED_MESSAGE = "Blocked by the site's bot protection; automatic collection is not permitted for this page";
export const MAINTENANCE_MESSAGE = 'Source in maintenance';

/** One quote exactly as the shared pipeline understands it, whichever site it came from. */
export interface SourceRow {
  /** App ticker (`STEM.ZW` for ZSE, `STEM.VX` for VFEX). Null only when the page gives a company name and no symbol: the sync resolves it against the master by exact normalised name and never creates a security from it. */
  ticker: string | null;
  name: string;
  exchange: Exchange;
  sector: string | null;
  currency: string;
  /** Daily sources only carry a last price: open, high and low then equal the close when stored. */
  open: Prisma.Decimal | null;
  high: Prisma.Decimal | null;
  low: Prisma.Decimal | null;
  close: Prisma.Decimal;
  volume: Prisma.Decimal;
  /** YYYY-MM-DD, the trading day the price belongs to. */
  quoteDate: string;
  /** The label stored in `SecurityPrice.source` and `Security.priceSource` ("where did this price come from"). */
  rawSource: string;
  /** The site marks the row as not traded recently. Informational. */
  stale?: boolean;
  /** The source may name and classify NEW securities but never renames or re-sectors one that already exists (feeds with upper-case or short names). */
  fillOnly?: boolean;
}

export interface PageReport {
  page: string;
  url: string;
  host: string;
  status: number | null;
  outcome: PageOutcome;
  rows: number;
  ms: number;
  message: string | null;
}

export interface SourceFetch {
  outcome: SourceOutcome;
  message: string | null;
  rows: SourceRow[];
  pages: PageReport[];
  warnings: string[];
  /** Exchanges for which this read is a COMPLETE listing (a security missing from it is really not listed). Top-mover tables are not. */
  coverage: Exchange[];
  /** Extra readings that are not securities (for example the ZSE All Share index). Stored in the run `details`. */
  extra?: Record<string, unknown>;
}

export interface Listing {
  ticker: string | null;
  name: string;
  exchange: Exchange;
  sector: string | null;
  currency: string;
}

export interface FetchContext {
  /** Pause between two requests to the same host within one run (setting `marketdata.sources.requestDelayMs`). */
  delayMs: number;
  now: Date;
  /** Per-run memo: the pages already read, so `fetchListings` and `fetchQuotes` share one request. */
  memo: Map<string, unknown>;
  /** Per-run time of the last request to each host (for the polite delay). */
  lastRequestAt: Map<string, number>;
  /** Set by the sync service: the once-a-day official market snapshot (extra API calls) has not been taken today and the market has closed. */
  snapshotDue?: boolean;
}

export interface MarketSource {
  readonly key: MarketSourceKey;
  readonly label: string;
  readonly homepage: string;
  readonly exchanges: Exchange[];
  /** Exchanges for which a successful read is a COMPLETE listing of the board (only then does a missing security count as "not listed"). */
  readonly completeListingFor: Exchange[];
  /** Lower wins when two sources quote the same ticker and date. */
  readonly precedence: number;
  /** Real hostnames this adapter reads (used by the politeness guard; a run against a test server does not count). */
  readonly hosts: string[];
  readonly policy: {
    /** Courtesy gap between two runs that reached the site (minutes). */
    minIntervalMinutes: number;
    /** Hard cap of runs per Harare calendar day (robots.txt crawl-delay sources). */
    dailyCap?: number;
    /** Terms of use that apply and what the client must confirm. Shown in the Settings card. */
    terms: string;
  };
  readonly capabilities: { history: boolean };
  /** `INTRADAY`: also read by the intraday job (an API that refreshes during the day). Every other source is read once a day by the daily run. */
  readonly cadence?: 'INTRADAY';
  /** Optional: false when the source needs server configuration it does not have (an API key). The intraday job then skips it instead of logging a failed run every tick. */
  isReady?(): boolean;
  /** Identity of every listed security. Shares the page read with `fetchQuotes`. */
  fetchListings(ctx: FetchContext): Promise<Omit<SourceFetch, 'rows'> & { listings: Listing[] }>;
  fetchQuotes(ctx: FetchContext): Promise<SourceFetch>;
  /** Optional. No adapter offers history today ("daily snapshots accumulate from the first run"). */
  fetchHistory?(ctx: FetchContext, days: number): Promise<SourceFetch>;
}

/** Labels written to `SecurityPrice.source`. Keep the African Financials ones exactly as before so existing rows still match. */
export const SOURCE_LABELS = {
  ZSE_PUBLIC: 'ZSE website',
  AFRICAN_MARKETS: 'African Markets',
  AFRICAN_FINANCIALS_ZSE: 'AfricanFinancials ZSE',
  AFRICAN_FINANCIALS_VFEX: 'AfricanFinancials VFEX',
  AFX_KWAYISI: 'afx.kwayisi.org',
  MANSA_API: 'Mansa API',
  MANUAL_PASTE: 'Manual paste (African Financials)',
} as const;

/**
 * Run-log key of an African Financials page handed over by a person (an uploaded saved page or a capture from their own browser). It is NOT a
 * source adapter: the rows keep the African Financials labels above (same data, same precedence, so a later automatic read of the same
 * prices is a no-op), while the run is logged under its own key so the African Financials source chip stays truthful (an upload must not
 * turn "blocked" into "healthy").
 */
export const PAGE_IMPORT_KEY = 'AF_PAGE_IMPORT';
export const PAGE_IMPORT_LABEL = 'African Financials (page import)';

/**
 * Precedence of a stored price source label (lower wins): ZSE website, African Markets, African Financials (and the manual paste of its
 * table), Mansa API, afx.kwayisi.org, then anything else a person imported, then seeded demonstration data.
 */
export function precedenceOf(label: string | null | undefined): number {
  const l = (label ?? '').toLowerCase();
  if (l.startsWith('zse website')) return 1;
  if (l.startsWith('african markets')) return 2;
  if (l.startsWith('africanfinancials') || l.startsWith('manual paste')) return 3;
  // Mansa API: a licensed feed, but its VFEX closes were seen one trading day behind African Financials, so a page for the same day wins
  if (l.startsWith('mansa')) return 3.5;
  if (l.startsWith('afx.kwayisi')) return 4;
  if (l.includes('seed') || l.includes('synthetic')) return 9;
  return 5;
}

/** The outcome of an adapter that read several pages. */
export function combinePages(pages: PageReport[], rowCount: number): { outcome: SourceOutcome; message: string | null } {
  const real = pages.filter((p) => p.outcome !== 'SKIPPED');
  const failed = pages.filter((p) => p.outcome !== 'OK');
  const why = failed.map((p) => `${p.page}: ${p.message ?? p.outcome.toLowerCase()}`).join(' ; ');
  if (rowCount > 0) return failed.length ? { outcome: 'PARTIAL', message: why } : { outcome: 'OK', message: null };
  if (real.some((p) => p.outcome === 'BLOCKED')) return { outcome: 'BLOCKED', message: BLOCKED_MESSAGE };
  if (real.length && real.every((p) => p.outcome === 'UNAVAILABLE')) return { outcome: 'UNAVAILABLE', message: real[0]!.message ?? MAINTENANCE_MESSAGE };
  return { outcome: 'FAILED', message: why || 'No rows read' };
}
