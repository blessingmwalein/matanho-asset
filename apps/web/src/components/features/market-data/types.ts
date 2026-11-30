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
  summary: { securities: number; withHistory: number; withoutHistory: number; latestBar: string | null };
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

/** POST /market-data/sources/africanfinancials/sync */
export interface AfricanFinancialsSyncResult {
  dryRun: boolean;
  rowsRead: number;
  asOf: string | null;
  securitiesCreated: number;
  securitiesUpdated: number;
  pricesInserted: number;
  pricesUpdated: number;
  rejected: Array<{ source: string; reason: string }>;
}

/** GET /market-data/sources/africanfinancials/job */
export interface AfricanFinancialsJobResponse {
  jobId: string;
  schedule: {
    enabled: boolean;
    hourUtc: number;
    minuteUtc: number;
    nextRunAt: string | null;
    dueNow: boolean;
  };
  status: {
    running: boolean;
    currentRunStartedAt: string | null;
    lastRunStartedAt: string | null;
    lastRunCompletedAt: string | null;
    lastRunStatus: 'SUCCEEDED' | 'FAILED' | null;
    lastResult: AfricanFinancialsSyncResult | null;
    lastError: string | null;
  };
  runs: Array<{
    id: string;
    createdAt: string;
    action: 'AFRICAN_FINANCIALS_SYNC_COMPLETED' | 'AFRICAN_FINANCIALS_SYNC_FAILED';
    trigger: 'MANUAL' | 'SCHEDULED';
    startedAt: string | null;
    completedAt: string | null;
    durationMs: number | null;
    rowsRead: number | null;
    pricesUpserted: number | null;
    asOf: string | null;
    message: string | null;
  }>;
}

export const MARKET_KEYS = { securities: ['market-data', 'securities'] as const };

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
