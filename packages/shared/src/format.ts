/**
 * Display formatters. The API serialises Decimal values as strings; these helpers
 * only convert for DISPLAY. Never do financial arithmetic on the result.
 */

type Numeric = string | number | null | undefined;

function toNumber(v: Numeric): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

const CURRENCY_SYMBOL: Record<string, string> = { USD: 'US$', ZAR: 'R', ZWG: 'ZWG ', GBP: '£', EUR: '€' };

export function currencySymbol(currency = 'USD'): string {
  return CURRENCY_SYMBOL[currency] ?? `${currency} `;
}

/* ═══ Display currency ══════════════════════════════════════════════════════════
 * The internal workspace lets a user switch the DISPLAY currency (top bar). The web app's display-currency
 * provider calls `setDisplayCurrency({ currency, rates })`; from then on `formatMoney` and `formatCompactMoney`
 * convert every amount from the record's own currency into that display currency, via USD:
 *
 *     displayed = amount / rates[recordCurrency] * rates[displayCurrency]      (rates are units per US$ 1)
 *
 * Rules (also documented in docs/UI_CLONE.md, "Display currency"):
 *  - Display only. Valuations, stored data, API values and exports never change.
 *  - Rates are the indicative `fx.presentation` setting. A record currency or a display currency with no rate
 *    is shown natively (never guessed).
 *  - OPT-OUT: pass `{ native: true }` where the record's own value must show (a quoted price, an order ticket,
 *    a settlement or reconciliation control figure, an amount that echoes a form input). Passing an explicit
 *    `fxRate` also opts out: that is the investor portal's own translation, which must not be applied twice.
 *  - No provider mounted (investor, custodian, company and public portals, API code): nothing is converted.
 */
export interface DisplayCurrencyConfig {
  /** ISO code the user wants to read amounts in */
  currency: string;
  /** units of each currency per US$ 1 (the `fx.presentation` setting; USD = 1) */
  rates: Record<string, number>;
}

let displayConfig: DisplayCurrencyConfig | null = null;

/** Set (or clear with null) the display currency used by the money formatters. Called by the web display-currency provider. */
export function setDisplayCurrency(config: DisplayCurrencyConfig | null): void {
  displayConfig = config;
}

export function getDisplayCurrency(): DisplayCurrencyConfig | null {
  return displayConfig;
}

export interface MoneyFormatOpts {
  /** show the record's own currency and value, no display conversion */
  native?: boolean;
  /** explicit presentation rate (investor portal); disables the automatic display conversion */
  fxRate?: number;
}

export interface DisplayConversion {
  /** amount to show */
  value: number;
  /** currency to show it in */
  currency: string;
  /** true when the value was converted from another currency */
  converted: boolean;
  /** units of `currency` per 1 unit of `from` (only when converted) */
  rate?: number;
  /** record currency the amount was converted from (only when converted) */
  from?: string;
}

const validRate = (r: number | undefined): r is number => typeof r === 'number' && Number.isFinite(r) && r > 0;

/** Apply the active display currency to an amount held in `currency`. Pure and never throws. */
export function convertForDisplay(amount: number, currency: string, opts?: MoneyFormatOpts): DisplayConversion {
  const native: DisplayConversion = { value: amount, currency, converted: false };
  const cfg = displayConfig;
  if (!cfg || opts?.native || opts?.fxRate !== undefined || cfg.currency === currency) return native;
  const from = cfg.rates[currency];
  const to = cfg.rates[cfg.currency];
  if (!validRate(from) || !validRate(to)) return native;
  const rate = to / from;
  return { value: amount * rate, currency: cfg.currency, converted: true, rate, from: currency };
}

/** Title text for a converted amount: "Converted from US$ 11,860,000.00 at 1 US$ = ZAR 17.9 (indicative rate, display only)". */
export function describeConversion(value: Numeric, currency = 'USD', opts?: MoneyFormatOpts): string | null {
  const n = toNumber(value);
  if (n === null) return null;
  const c = convertForDisplay(n, currency, opts);
  if (!c.converted || c.rate === undefined || !c.from) return null;
  const rate = Number(c.rate.toPrecision(5));
  return `Converted from ${formatMoney(n, c.from, { native: true })} at 1 ${c.from} = ${c.currency} ${rate} (indicative presentation rate, display only; the valuation is unchanged)`;
}

/** Full money: "US$ 11,860,000.00" (converted to the display currency unless `native`, see above) */
export function formatMoney(value: Numeric, currency = 'USD', opts?: MoneyFormatOpts & { decimals?: number }): string {
  const n = toNumber(value);
  if (n === null) return '—';
  const decimals = opts?.decimals ?? 2;
  const c = convertForDisplay(n * (opts?.fxRate ?? 1), currency, opts);
  const v = c.value;
  const cur = c.currency;
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${v < 0 ? '−' : ''}${currencySymbol(cur)}${cur === 'ZWG' ? '' : ' '}${abs}`.replace('  ', ' ');
}

/** Compact money: "US$ 11.86M", "US$ 250k" (converted to the display currency unless `native`, see above) */
export function formatCompactMoney(value: Numeric, currency = 'USD', opts?: MoneyFormatOpts & { digits?: number }): string {
  const n = toNumber(value);
  if (n === null) return '—';
  const c = convertForDisplay(n * (opts?.fxRate ?? 1), currency, opts);
  const v = c.value;
  const sym = currencySymbol(c.currency);
  const sp = c.currency === 'ZWG' ? '' : ' ';
  const sign = v < 0 ? '−' : '';
  const abs = Math.abs(v);
  const d = opts?.digits ?? 2;
  if (abs >= 1e9) return `${sign}${sym}${sp}${(abs / 1e9).toFixed(d)}B`;
  if (abs >= 1e6) return `${sign}${sym}${sp}${(abs / 1e6).toFixed(d)}M`;
  if (abs >= 1e3) return `${sign}${sym}${sp}${(abs / 1e3).toFixed(abs >= 1e5 ? 0 : 1)}k`;
  return `${sign}${sym}${sp}${abs.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function formatNumber(value: Numeric, decimals = 0): string {
  const n = toNumber(value);
  if (n === null) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Quantities: up to 6 dp, trims trailing zeros. */
export function formatQuantity(value: Numeric): string {
  const n = toNumber(value);
  if (n === null) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

/** Prices: min 2, max 6 dp. */
export function formatPrice(value: Numeric): string {
  const n = toNumber(value);
  if (n === null) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

export function formatPercent(value: Numeric, decimals = 2, opts?: { signed?: boolean }): string {
  const n = toNumber(value);
  if (n === null) return '—';
  const s = `${Math.abs(n).toFixed(decimals)}%`;
  if (n < 0) return `−${s}`;
  return opts?.signed && n > 0 ? `+${s}` : s;
}

export function formatMultiple(value: Numeric): string {
  const n = toNumber(value);
  return n === null ? '—' : `${n.toFixed(2)}x`;
}

type DateInput = string | Date | null | undefined;

function toDate(d: DateInput): Date | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "31 Aug 2026" (UTC so seeded dates never shift by timezone) */
export function formatDate(d: DateInput): string {
  const date = toDate(d);
  if (!date) return '—';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "31 Aug 2026, 14:05 CAT" (Africa/Harare). */
export function formatDateTime(d: DateInput): string {
  const date = toDate(d);
  if (!date) return '—';
  const text = date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Harare',
  });
  return `${text} CAT`;
}

/** Whole days from today (UTC) to date; negative if past. */
export function daysUntil(d: DateInput, now: Date = new Date()): number | null {
  const date = toDate(d);
  if (!date) return null;
  const a = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const b = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((a - b) / 86400000);
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : '')).toUpperCase() || '?';
}

export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
