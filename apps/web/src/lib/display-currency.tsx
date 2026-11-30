'use client';

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { Info } from 'lucide-react';
import { describeConversion, formatCompactMoney, formatMoney, setDisplayCurrency, currencySymbol } from '@nexus/shared';
import { usePublicSettings } from './public-settings';
import { isNativeMoneyPath } from './os-nav';
import { createViewerPref } from './viewer-pref';

/**
 * DISPLAY CURRENCY (internal workspace)
 * ─────────────────────────────────────
 * USD is the default. A user can switch the display currency from the top bar (options = the `app.display` setting,
 * rates = the `fx.presentation` setting; both are public settings). The choice is remembered per viewer in
 * localStorage (try/catch, never required).
 *
 * How it works: this provider calls `setDisplayCurrency({ currency, rates })` from `@nexus/shared`, so every
 * `formatMoney` / `formatCompactMoney` call in the internal app converts the amount from the record's own currency
 * into the display currency via USD (amount / rate[record] * rate[display]). Those formatters are plain functions, so
 * `DisplayCurrencyBoundary` re-mounts the page content (not the shell) when the currency or the rates change; query
 * data stays in the TanStack cache, so the page repaints at once without a refetch.
 *
 * Opt-out (native values), two ways:
 *  - per call: `formatMoney(v, ccy, { native: true })` (also `formatCompactMoney`, `<Money native />`). Use it for a
 *    quoted price, an amount the user typed, and a booked line item that must show in its own currency;
 *  - per page: pages under `NATIVE_MONEY_PREFIXES` (lib/os-nav.ts: orders and the order ticket, investment activity,
 *    reconciliation, custodian and company submissions, report outputs) are never converted.
 * An explicit `fxRate` option also opts out (the investor portal translates by itself).
 *
 * Nothing here changes a valuation or a stored value. Money labels that were converted say so in a title
 * (`<Money>`) and the page shows a notice (`DisplayCurrencyNotice`) while a non-USD display currency is active.
 */

const DEFAULT_CURRENCY = 'USD';
const CODE = /^[A-Z]{3}$/;

const currencyPref = createViewerPref<string | null>(
  'nx.display.currency',
  null,
  (raw) => (raw && CODE.test(raw) ? raw : null),
  (v) => v ?? '',
);

const validRate = (r: number | undefined): r is number => typeof r === 'number' && Number.isFinite(r) && r > 0;

export interface DisplayCurrencyOption {
  code: string;
  /** units of this currency per US$ 1 */
  rate: number;
}

interface DisplayCurrencyValue {
  /** display currency in force for this viewer (their choice, else the platform default, else USD) */
  currency: string;
  /** platform default from the `app.display` setting */
  defaultCurrency: string;
  /** currencies the viewer may pick (allowed by the setting and with a presentation rate) */
  options: DisplayCurrencyOption[];
  /** presentation rates, units per US$ 1 */
  rates: Record<string, number>;
  /** true on pages that always show native amounts (nothing is converted there) */
  nativePage: boolean;
  /** true when amounts on this page are converted to a currency other than USD */
  converting: boolean;
  /** pick a display currency; null returns to the platform default */
  setCurrency: (code: string | null) => void;
}

const FALLBACK: DisplayCurrencyValue = {
  currency: DEFAULT_CURRENCY,
  defaultCurrency: DEFAULT_CURRENCY,
  options: [{ code: DEFAULT_CURRENCY, rate: 1 }],
  rates: { USD: 1 },
  nativePage: false,
  converting: false,
  setCurrency: () => undefined,
};

const Ctx = React.createContext<DisplayCurrencyValue>(FALLBACK);

export function useDisplayCurrency(): DisplayCurrencyValue {
  return React.useContext(Ctx);
}

/** Mount once around the internal shell (top bar and page). Registers the display currency with the shared formatters. */
export function DisplayCurrencyProvider({ children }: { children: React.ReactNode }) {
  const { fx, display } = usePublicSettings();
  const pathname = usePathname();
  const chosen = currencyPref.use();
  const nativePage = isNativeMoneyPath(pathname);

  const options = React.useMemo<DisplayCurrencyOption[]>(() => {
    const out: DisplayCurrencyOption[] = [];
    for (const code of display.currencies) {
      const rate = code === DEFAULT_CURRENCY ? (fx[code] ?? 1) : fx[code];
      if (validRate(rate) && !out.some((o) => o.code === code)) out.push({ code, rate });
    }
    return out.length ? out : FALLBACK.options;
  }, [display.currencies, fx]);

  const currency = React.useMemo(() => {
    if (chosen && options.some((o) => o.code === chosen)) return chosen;
    if (options.some((o) => o.code === display.defaultCurrency)) return display.defaultCurrency;
    return DEFAULT_CURRENCY;
  }, [chosen, options, display.defaultCurrency]);

  // The shared formatters are plain functions: register the configuration BEFORE the children render (idempotent;
  // client only, so the server never holds per-viewer state). Pages under NATIVE_MONEY_PREFIXES get no conversion.
  const config = React.useMemo(() => (nativePage ? null : { currency, rates: fx }), [nativePage, currency, fx]);
  if (typeof window !== 'undefined') setDisplayCurrency(config);
  // set again after commit (StrictMode re-runs effects) and clear when the shell unmounts, so a portal never inherits it
  React.useEffect(() => {
    setDisplayCurrency(config);
    return () => setDisplayCurrency(null);
  }, [config]);

  const value = React.useMemo<DisplayCurrencyValue>(
    () => ({
      currency,
      defaultCurrency: display.defaultCurrency,
      options,
      rates: fx,
      nativePage,
      converting: !nativePage && currency !== DEFAULT_CURRENCY,
      setCurrency: (code) => currencyPref.set(code),
    }),
    [currency, display.defaultCurrency, options, fx, nativePage],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Wrap the page content: re-mounts it when the display currency, its rates or the page's native/converted mode change. */
export function DisplayCurrencyBoundary({ children }: { children: React.ReactNode }) {
  const { currency, rates, nativePage } = useDisplayCurrency();
  const key = `${currency}|${nativePage ? 'n' : 'c'}|${Object.entries(rates)
    .map(([k, v]) => `${k}:${v}`)
    .join(',')}`;
  return <React.Fragment key={key}>{children}</React.Fragment>;
}

/** One line under the tab bar while a non-USD display currency is chosen (or the page is native), so nobody mistakes a converted number for the record. */
export function DisplayCurrencyNotice() {
  const { currency, options, rates, nativePage, setCurrency } = useDisplayCurrency();
  if (currency === DEFAULT_CURRENCY) return null;
  const rate = rates[currency];
  const back = options.find((o) => o.code === DEFAULT_CURRENCY) ?? options.find((o) => o.code !== currency);
  return (
    <div role="note" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[12px] border border-[#d3e0ff] bg-[#f3f7ff] px-3.5 py-2 text-[13px] leading-snug text-[#2b3f6b]">
      <Info className="size-4 shrink-0" aria-hidden />
      {nativePage ? (
        <span>
          Amounts on this page always show in their own currency; the <b>{currency}</b> display currency is not applied here.
        </span>
      ) : (
        <span>
          Amounts are shown in <b>{currency}</b>, converted from each record&apos;s own currency{validRate(rate) ? <> at <span className="num font-semibold">1 US$ = {currencySymbol(currency).trim()} {Number(rate.toPrecision(5))}</span></> : null} (indicative presentation rate, display only). Valuations and records are unchanged.
        </span>
      )}
      {back && (
        <button onClick={() => setCurrency(back.code)} className="ml-auto text-[13px] font-bold text-[#245cff] hover:underline">
          Show {back.code}
        </button>
      )}
    </div>
  );
}

/**
 * A money label that carries its provenance: when the amount was converted for display, hovering it says
 * "Converted from X at <rate>". Same options as the formatters; `native` opts out of the conversion.
 */
export function Money({
  value,
  currency = 'USD',
  compact,
  decimals,
  digits,
  native,
  className,
}: {
  value: string | number | null | undefined;
  currency?: string;
  compact?: boolean;
  decimals?: number;
  digits?: number;
  native?: boolean;
  className?: string;
}) {
  const text = compact ? formatCompactMoney(value, currency, { native, digits }) : formatMoney(value, currency, { native, decimals });
  const title = describeConversion(value, currency, { native });
  return title ? (
    <span title={title} className={className}>
      {text}
    </span>
  ) : (
    <span className={className}>{text}</span>
  );
}
