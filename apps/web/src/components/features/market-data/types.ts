import type { AssetClass, PriceImportResult } from '@nexus/shared';

export type { PriceImportResult };

/** GET /market-data/securities */
export interface MarketSecurityRow {
  id: string;
  ticker: string;
  name: string;
  assetClass: AssetClass;
  currency: string;
  exchange: string | null;
  sector: string | null;
  lastPrice: string;
  priceDate: string;
  /** source recorded on the securities master (what holdings are marked from) */
  source: string;
  dayChange: number | null;
  dayChangePct: number | null;
  historyLength: number;
  historyFrom: string | null;
  historyTo: string | null;
  /** source of the newest stored bar */
  barSource: string | null;
}

export interface MarketSecuritiesResponse {
  data: MarketSecurityRow[];
  summary: {
    securities: number;
    withHistory: number;
    withoutHistory: number;
    latestBar: string | null;
    /** newest master price date over the active securities */
    newestPrice: string | null;
    /** weekdays between that date and today (Harare) */
    priceAgeBusinessDays: number | null;
    /** the NAV policy limit (`nav.policy.maxPriceAgeBusinessDays`) */
    maxPriceAgeBusinessDays: number;
    priceStale: boolean;
  };
}

/** POST /market-data/revalue */
export interface RevalueResult {
  dryRun: boolean;
  asOf: string;
  holdingsConsidered: number;
  holdingsChanged: number;
  holdingsRepriced: number;
  holdingsUnchanged: number;
  skipped: { cash: number; currencyMismatch: number; noPrice: number; changedConcurrently: number };
  navBefore: string;
  navAfter: string;
  navDelta: string;
  portfolios: Array<{ id: string; ref: string; name: string; holdingsChanged: number; navBefore: string; navAfter: string; delta: string }>;
  changes: Array<{ portfolioRef: string; ticker: string; quantity: string; oldPrice: string; newPrice: string; priceDate: string; oldValue: string; newValue: string; delta: string }>;
}

export type SourceChipStatus = 'HEALTHY' | 'PARTIAL' | 'UNAVAILABLE' | 'BLOCKED' | 'FAILED' | 'PAUSED' | 'NEVER_RUN';
export type ExchangeCode = 'ZSE' | 'VFEX';

export interface SourcePageReport {
  page: string;
  url: string;
  host: string;
  status: number | null;
  outcome: 'OK' | 'UNAVAILABLE' | 'BLOCKED' | 'FAILED' | 'SKIPPED';
  rows: number;
  ms: number;
  message: string | null;
}

export interface SourceConflict {
  ticker: string;
  name: string;
  existingCurrency: string;
  sourceCurrency: string;
  sourcePrice: string;
  source: string;
}

export interface SourceDiscrepancy {
  ticker: string;
  date: string;
  kept: { source: string; price: string };
  other: { source: string; price: string };
  diffPct: number;
  note: string;
}

/** GET /market-data/sources/status */
export interface SourcesStatus {
  now: string;
  timezone: string;
  running: boolean;
  runningSince: string | null;
  schedule: {
    enabled: boolean;
    paused: boolean;
    pausedAt: string | null;
    pausedBy: string | null;
    hourUtc: number;
    minuteUtc: number;
    weekdaysOnly: boolean;
    /** the run time in Harare, HH:MM */
    harareTime: string;
    nextRunAt: string | null;
    isDefault: boolean;
    lastScheduledStartedAt: string | null;
    /** The intraday refresh of the API source (Mansa): weekdays, Harare time window, every N minutes. */
    intraday: { enabled: boolean; everyMinutes: number; from: string; to: string; nextRunAt: string | null; lastStartedAt: string | null };
  };
  settings: { enabled: string[]; discrepancyPct: number; missedSyncLimit: number; requestDelayMs: number };
  sources: Array<{
    key: string;
    label: string;
    homepage: string;
    exchanges: ExchangeCode[];
    precedence: number;
    enabled: boolean;
    status: SourceChipStatus;
    lastRun: {
      id: string;
      trigger: string;
      startedAt: string;
      finishedAt: string | null;
      durationMs: number | null;
      rowsRead: number;
      rowsWritten: number;
      securitiesCreated: number;
      securitiesDeactivated: number;
      message: string | null;
      outcome: string | null;
      perExchange: Record<string, { read: number; written: number; created: number }>;
      pages: SourcePageReport[];
    } | null;
    lastSuccess: { startedAt: string; rowsRead: number; rowsWritten: number } | null;
    nextScheduledRun: string | null;
    runBlockedUntil: string | null;
    runBlockedReason: string | null;
    capabilities: { history: boolean };
    terms: string;
    /** African Financials: an access header agreed with the site's owner; Mansa API: the API key. True when configured on the server (the value is never sent). */
    accessConfigured?: boolean;
    /** `INTRADAY`: also read by the intraday job. */
    cadence?: 'INTRADAY';
  }>;
  /** The newest African Financials page the app holds, however it arrived. Rates and indices are recorded readings, never applied. */
  latestPage: LatestPage | null;
  /** The newest Mansa API market snapshot (recorded only). */
  latestSnapshot: MarketSnapshot | null;
  exchanges: Array<{ exchange: string; active: number; priced7: number; latest: string | null; feed: 'OK' | 'BLOCKED' | 'UNAVAILABLE' | 'NONE'; message: string | null; sources: string[] }>;
  discrepancies: SourceDiscrepancy[];
  conflicts: SourceConflict[];
  index: { name: string; date: string | null; value: string | null; change: string | null; ytdChange: string | null; ytdPct: string | null; marketCap: { currency: string; text: string; value: number } | null } | null;
  history: { supported: boolean; message: string };
}

export interface SnapshotMover {
  ticker: string;
  name: string;
  price: number | null;
  changePct: number | null;
}

export interface SnapshotBoard {
  exchange: ExchangeCode;
  asOf: string | null;
  stocks: number;
  advancers: number;
  decliners: number;
  unchanged: number;
  /** computed from the stock list of the latest read */
  gainers: SnapshotMover[];
  losers: SnapshotMover[];
  /** the exchange summary and movers the API publishes, taken once a day after the close; null until then */
  official: { status: string | null; asOf: string | null; tradingHours: string | null; indexName: string | null; indexValue: number | null; indexChange: number | null; indexChangePct: number | null; marketCap: number | null; ytdChange: number | null; gainersCount: number | null; losersCount: number | null; stocksCount: number | null } | null;
  officialMovers: { gainers: SnapshotMover[]; losers: SnapshotMover[]; status: string | null; stale: boolean } | null;
}

export interface MarketSnapshot {
  at: string;
  officialAt: string | null;
  boards: SnapshotBoard[];
}

/** GET /market-data/sources/runs */
export interface SourceRunRow {
  id: string;
  runGroup: string | null;
  sourceKey: string;
  label: string;
  trigger: string;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  outcome: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  rowsRead: number;
  rowsWritten: number;
  securitiesCreated: number;
  securitiesDeactivated: number;
  message: string | null;
  triggeredBy: string | null;
  perExchange: Record<string, { read: number; written: number; created: number }>;
  discrepancyCount: number;
  conflictCount: number;
  warnings: string[];
  /** how the page reached the app: SERVER_FETCH, UPLOAD, BROWSER_CAPTURE (null for the other sources) */
  acquisition: string | null;
}

/** POST /market-data/sources/run and /market-data/sources/:key/run */
export interface SourcesRunResult {
  runGroup: string | null;
  trigger: string;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'SKIPPED';
  durationMs: number;
  error: string | null;
  sources: Array<{ key: string; label: string; status: string; outcome: string; message: string | null; rowsRead: number; rowsWritten: number; securitiesCreated: number; securitiesDeactivated: number; durationMs: number }>;
  discrepancies: SourceDiscrepancy[];
  conflicts: SourceConflict[];
  warnings: string[];
  deactivated: Array<{ ticker: string; missedSyncs: number }>;
}

/** POST /market-data/prices/paste (`dryRun: true` is the preview and writes nothing) */
export interface PasteResult {
  dryRun: boolean;
  exchange: ExchangeCode;
  limits: { maxRows: number; maxKb: number };
  columns: string[];
  headerFound: boolean;
  rowsRead: number;
  recognised: number;
  newSecurities: number;
  existingSecurities: number;
  pricesToInsert: number;
  pricesToUpdate: number;
  unchanged: number;
  conflicts: SourceConflict[];
  rejected: Array<{ line: number; reason: string; raw: string }>;
  rejectedCount: number;
  warnings: string[];
  rows: Array<{ line: number | null; ticker: string; name: string; currency: string; price: string; volume: string; quoteDate: string; status: 'NEW' | 'UPDATE' | 'UNCHANGED' | 'CONFLICT' | 'KEPT_HIGHER'; existingCurrency: string | null; existingPrice: string | null }>;
  runId: string | null;
  written: { securitiesCreated: number; pricesInserted: number; pricesUpdated: number };
}

export type PageVia = 'SERVER_FETCH' | 'UPLOAD' | 'BROWSER_CAPTURE';
export const VIA_LABEL: Record<PageVia, string> = { SERVER_FETCH: 'automatic download', UPLOAD: 'uploaded page', BROWSER_CAPTURE: 'browser capture' };

/** A figure shown beside the prices on the site (an exchange rate or an index level). */
export interface PageReading {
  label: string;
  value: string;
  change: string | null;
}

export interface LatestPage {
  runId: string;
  at: string;
  via: PageVia;
  by: string | null;
  trigger: string;
  pages: Array<{ exchange: ExchangeCode; via: PageVia; url: string | null; fileName: string | null; title: string | null; capturedAt: string; sha256: string; bytes: number; marketDate: string | null; rowCount: number; zwgRate: string | null; rates: PageReading[]; indices: PageReading[] }>;
}

/** POST /market-data/page-import (multipart) and /market-data/page-capture: `dryRun: true` is the preview and writes nothing */
export interface PageImportResult {
  dryRun: boolean;
  pages: Array<{ exchange: ExchangeCode; via: PageVia; fileName: string | null; url: string | null; title: string | null; bytes: number; sha256: string; marketDate: string | null; rowsFound: number; rejected: Array<{ name: string; reason: string }>; zwgRate: string | null; rates: PageReading[]; indices: PageReading[] }>;
  recognised: number;
  newSecurities: number;
  pricesToInsert: number;
  pricesToUpdate: number;
  unchanged: number;
  keptHigher: number;
  conflicts: SourceConflict[];
  rejected: Array<{ source: string; reason: string }>;
  warnings: string[];
  rows: Array<{ exchange: ExchangeCode; ticker: string; name: string; currency: string; price: string; volume: string; quoteDate: string; status: 'NEW' | 'UPDATE' | 'UNCHANGED' | 'CONFLICT' | 'KEPT_HIGHER'; existingCurrency: string | null; existingPrice: string | null }>;
  runId: string | null;
  written: { securitiesCreated: number; pricesInserted: number; pricesUpdated: number };
}

/** What the bookmarklet hands to the capture page (in the URL fragment). */
export interface CapturePayload {
  v: 1;
  title: string;
  url: string;
  capturedAt: string;
  html: string;
}

export const MARKET_KEYS = {
  securities: ['market-data', 'securities'] as const,
  sourcesStatus: ['market-data', 'sources', 'status'] as const,
  sourceRuns: ['market-data', 'sources', 'runs'] as const,
};

/** The same days-old rule the API uses for its "stale price" early-warning signal. */
export const STALE_DAYS = 5;

export const daysOld = (iso: string, now: Date = new Date()): number => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`).getTime();
  const t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.round((t - d) / 86400000));
};

/** Saves text as a downloaded file (CSV template, rejected rows). */
export function downloadText(filename: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const CSV_TEMPLATE = 'ticker,date,open,high,low,close,volume\nDLTA.ZW,2026-11-18,0.1830,0.1860,0.1815,0.1845,1250000\n';

/** Quote a CSV cell when it needs it. */
export const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
