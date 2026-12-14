import { Logger } from '@nestjs/common';
import { BLOCKED_MESSAGE, MAINTENANCE_MESSAGE, type FetchContext, type PageOutcome, type PageReport } from './types';

const log = new Logger('MarketSource');

/**
 * Identifies the application and nothing else: no user, customer, portfolio or personal detail is ever sent. A site owner who reads the
 * logs can tell who is calling and where to complain.
 */
export const USER_AGENT = 'NexusMarketDataSync/1.0 (+https://matanho-asset.matanho.com)';
export const REQUEST_TIMEOUT_MS = 20_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;

/** Minimum gap between two requests to the same host from this process, from the host's robots.txt crawl-delay (afx.kwayisi.org asks for 60 s). */
const HOST_MIN_GAP_MS: Record<string, number> = { 'afx.kwayisi.org': 60_000 };
const lastRequestByHost = new Map<string, number>();

export interface HttpPage {
  outcome: PageOutcome;
  status: number | null;
  text: string;
  message: string | null;
  ms: number;
  host: string;
}

const CHALLENGE_BODY = /just a moment|cf-chl|challenge-platform|checking your browser|attention required/i;
const MAINTENANCE_BODY = /we['’]?ll be back soon|undergoing (scheduled )?maintenance|down for maintenance|site is under maintenance|temporarily unavailable/i;

/**
 * One GET with a hard 20 s timeout. Never retries, never follows up a refusal. A reply from the site's bot protection (`cf-mitigated:
 * challenge`, or a "Just a moment" page) is classified BLOCKED and the adapter stops asking that host for the rest of the run: this code
 * does not try to get past it (no browser or header disguise, no challenge solving, no headless browser).
 *
 * Robots and terms: every adapter documents its terms in `MarketSource.policy.terms`. Nothing behind a login is ever requested. A
 * crawl-delay in robots.txt is honoured by the per-host gap above, one request per page per run, and the per-source daily cap.
 */
export async function politeGet(ctx: FetchContext, url: string, accept: string, extraHeaders?: Record<string, string>): Promise<HttpPage> {
  const host = new URL(url).host;
  const gap = HOST_MIN_GAP_MS[host] ?? 0;
  const lastProcess = lastRequestByHost.get(host) ?? 0;
  if (gap && Date.now() - lastProcess < gap) {
    const msg = `Skipped: ${host} asks for ${gap / 1000} s between requests (robots.txt crawl-delay)`;
    log.warn(msg);
    return { outcome: 'SKIPPED', status: null, text: '', message: msg, ms: 0, host };
  }
  // polite delay between two requests to the same host inside one run
  const lastRun = ctx.lastRequestAt.get(host);
  if (lastRun && ctx.delayMs > 0) {
    const wait = ctx.delayMs - (Date.now() - lastRun);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  const started = Date.now();
  ctx.lastRequestAt.set(host, started);
  lastRequestByHost.set(host, started);
  try {
    // `extraHeaders` is only for a credential the site's owner has granted us (never logged, never stored); the User-Agent stays honest.
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { ...extraHeaders, Accept: accept, 'User-Agent': USER_AGENT } });
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.subarray(0, MAX_BODY_BYTES).toString('utf8');
    const ms = Date.now() - started;
    const mitigated = (res.headers.get('cf-mitigated') ?? '').toLowerCase().includes('challenge');
    if (mitigated || ((res.status === 403 || res.status === 503 || res.status === 429) && CHALLENGE_BODY.test(text.slice(0, 6000))) || /<title>\s*just a moment/i.test(text.slice(0, 6000))) {
      log.warn(`${host} answered with its bot protection (HTTP ${res.status}); not retrying and not trying to bypass it`);
      return { outcome: 'BLOCKED', status: res.status, text: '', message: BLOCKED_MESSAGE, ms, host };
    }
    if (res.status === 429) return { outcome: 'FAILED', status: res.status, text: '', message: 'The site asked us to slow down (HTTP 429)', ms, host };
    if (!res.ok) {
      if (res.status === 503 && MAINTENANCE_BODY.test(text.slice(0, 20_000))) return { outcome: 'UNAVAILABLE', status: res.status, text: '', message: MAINTENANCE_MESSAGE, ms, host };
      return { outcome: 'FAILED', status: res.status, text: '', message: `HTTP ${res.status}`, ms, host };
    }
    return { outcome: 'OK', status: res.status, text, message: null, ms, host };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    const ms = Date.now() - started;
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return { outcome: 'FAILED', status: null, text: '', message: `Timed out after ${REQUEST_TIMEOUT_MS / 1000} s`, ms, host };
    const code = err.cause?.code ? ` (${err.cause.code})` : '';
    return { outcome: 'FAILED', status: null, text: '', message: `Could not reach ${host}${code}`, ms, host };
  }
}

/** The URL an adapter reads. One place, so a different endpoint (for example a licensed feed's) is a one-line change. */
export const endpoint = (_key: string, _page: string, url: string): string => url;

export const maintenanceBody =(text: string): boolean => MAINTENANCE_BODY.test(text.slice(0, 40_000));

export function pageReport(page: string, url: string, http: HttpPage, rows: number, outcome?: PageOutcome, message?: string | null): PageReport {
  return { page, url, host: http.host, status: http.status, outcome: outcome ?? http.outcome, rows, ms: http.ms, message: message === undefined ? http.message : message };
}
