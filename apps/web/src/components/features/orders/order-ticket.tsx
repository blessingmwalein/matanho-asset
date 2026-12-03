'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog as D } from 'radix-ui';
import { toast } from 'sonner';
import { Check, CircleAlert, X } from 'lucide-react';
import {
  ASSET_CLASS_LABELS,
  ORDER_TIFS,
  ORDER_TIF_LABELS,
  ORDER_TYPES,
  ORDER_TYPE_LABELS,
  TICKET_CHECK_LABELS,
  TICKET_RANGES,
  createOrderSchema,
  formatMoney,
  formatPercent,
  formatPrice,
  formatQuantity,
  updateOrderSchema,
  type AssetClass,
  type OrderMarketContext,
  type OrderTif,
  type OrderType,
  type PreTradeAssessment,
  type Side,
  type TicketRange,
} from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { usePublicSettings } from '@/lib/public-settings';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import { Textarea } from '@/components/ui/input';
import { OsSegmented, StatusChip, type ChipTone } from '@/components/os/os-ui';
import type { PortfolioOption, SecurityOption } from '@/components/features/portfolios/types';
import { ORDER_KEYS, TICKET_KEYS, type OrderRow } from './order-types';
import { assessKey, fetchAssessment, useAssessment, useDebounced } from './pre-trade-panel';
import { CheckRow, FIELD_CLS, IssuerTile, MiniTile, StatCell, TField, TSelect } from './ticket-parts';
import { SecuritySearch, exchangeTag } from './security-picker';
import { TicketPriceChart } from './ticket-chart';
import { UP, DOWN } from './candle-chart';
import { fmtPx } from './types';

/** Settlement cycles the ticket offers (the API accepts the same four). */
const CYCLES = ['T+0', 'T+1', 'T+2', 'T+3'];

interface Values {
  securityId: string;
  portfolioId: string;
  side: Side;
  orderType: OrderType;
  /** typed text, so "10,000" and a half-typed "12." survive */
  quantity: string;
  limitPrice: string;
  tif: OrderTif;
  settlementCycle: string;
  broker: string;
  executionRoute: string;
  rationale: string;
}
type Errors = Partial<Record<keyof Values, string>>;
const FIELDS: ReadonlyArray<keyof Values> = ['securityId', 'portfolioId', 'side', 'orderType', 'quantity', 'limitPrice', 'tif', 'settlementCycle', 'broker', 'executionRoute', 'rationale'];

const parseNum = (s: string): number | undefined => {
  const c = s.replace(/[,\s]/g, '');
  if (!c || c === '.') return undefined;
  const n = Number(c);
  return Number.isFinite(n) ? n : undefined;
};
/** 5000 → "5k", 25000 → "25k", 1500000 → "1.5M" */
const chipLabel = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : n >= 1_000 ? `${+(n / 1_000).toFixed(1)}k` : String(n));
const num = (n: number | string | null | undefined) => (n === null || n === undefined ? NaN : Number(n));
const unitOf = (assetClass?: string) => (assetClass === 'EQUITY' ? 'shares' : 'units');

const fromOrder = (o: OrderRow): Values => ({
  securityId: o.security.id,
  portfolioId: o.portfolio.id,
  side: o.side,
  orderType: o.orderType,
  quantity: String(Number(o.quantity)),
  limitPrice: o.limitPrice ? String(Number(o.limitPrice)) : '',
  tif: o.tif,
  settlementCycle: o.settlementCycle ?? '',
  broker: o.broker ?? '',
  executionRoute: o.executionRoute ?? '',
  rationale: o.rationale ?? '',
});

/**
 * New order ticket (and the editor for a DRAFT): a wide modal, cloned from the V1 reference screens. Left: security search, price &
 * valuation chart (1D / 1M / 3M / 1Y from the stored daily closes) and the stats grid. Right: the trade instruction, the dealing account
 * (cash now / required / after, estimated dealing costs), consideration, ADV participation, post-trade issuer weight and the four named
 * pre-trade checks.
 *
 * Every amount here is NATIVE (the portfolio's base currency, the security's currency): the display-currency switch never converts
 * the ticket. The dealing card updates live as the instruction changes; "Run pre-trade check" records a check for the exact
 * instruction on screen and Submit stays disabled until that check is fresh and not blocked. Changing the side, quantity, price,
 * portfolio or security outdates it. The server re-runs the whole assessment at submit, approval and every fill regardless.
 */
export function OrderTicket({
  open,
  onOpenChange,
  securityId,
  portfolioId,
  side,
  order,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** preselect a security (a security link, the Orders & Execution workspace) */
  securityId?: string;
  /** preselect a portfolio (the portfolio page) */
  portfolioId?: string;
  side?: Side;
  /** edit this DRAFT instead of creating a new order */
  order?: OrderRow | null;
  onSaved?: (o: OrderRow) => void;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-[#0b1420]/40 data-[state=open]:animate-fade-in" />
        <D.Content
          aria-describedby="order-ticket-sub"
          className="fixed left-1/2 top-1/2 z-50 flex h-[min(876px,calc(100dvh-24px))] w-[min(1525px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[16px] border border-[#dde4ed] bg-white shadow-[var(--shadow-pop)] outline-none data-[state=open]:animate-rise"
        >
          <TicketBody onClose={() => onOpenChange(false)} securityId={securityId} portfolioId={portfolioId} side={side} order={order ?? null} onSaved={onSaved} />
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function TicketBody({ onClose, securityId, portfolioId, side, order, onSaved }: { onClose: () => void; securityId?: string; portfolioId?: string; side?: Side; order: OrderRow | null; onSaved?: (o: OrderRow) => void }) {
  const qc = useQueryClient();
  const { trading } = usePublicSettings();
  const createKey = useIdempotencyKey();
  const submitKey = useIdempotencyKey();

  const [v, setV] = React.useState<Values>(() =>
    order
      ? fromOrder(order)
      : { securityId: securityId ?? '', portfolioId: portfolioId ?? '', side: side ?? 'BUY', orderType: 'LIMIT', quantity: '', limitPrice: '', tif: 'DAY', settlementCycle: '', broker: '', executionRoute: '', rationale: '' },
  );
  const [errors, setErrors] = React.useState<Errors>({});
  const [serverError, setServerError] = React.useState<string | null>(null);
  // the draft created by this ticket (or the one being edited): later saves PATCH it, a submit targets it
  const [draft, setDraft] = React.useState<OrderRow | null>(order);
  const [range, setRange] = React.useState<TicketRange>('3M');
  const [checked, setChecked] = React.useState<{ key: string; result: PreTradeAssessment } | null>(null);
  // submit flow (as in the V1 reference): final-review dialog, then an order-submitted confirmation
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [submitted, setSubmitted] = React.useState<OrderRow | null>(null);
  const priceTouched = React.useRef(!!order?.limitPrice);

  const set = <K extends keyof Values>(k: K, val: Values[K]) => {
    setV((p) => ({ ...p, [k]: val }));
    setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));
  };

  const portfolios = useQuery({ queryKey: ['portfolio-options'], queryFn: () => api<PortfolioOption[]>('/portfolios/options'), staleTime: 60_000 });
  // the security picker searches the server as you type; the chosen security is kept here, so it never depends on a downloaded list
  const [picked, setPicked] = React.useState<SecurityOption | undefined>();
  const market = useQuery({ queryKey: TICKET_KEYS.market(v.securityId), queryFn: () => api<OrderMarketContext>(`/orders/market/${v.securityId}`), enabled: !!v.securityId, staleTime: 60_000, retry: false });

  const ms = market.data?.security && market.data.security.id === v.securityId ? market.data.security : undefined;
  const secOpt: SecurityOption | undefined =
    picked && picked.id === v.securityId
      ? picked
      : ms
        ? { id: ms.id, ticker: ms.ticker, name: ms.name, isin: ms.isin, assetClass: ms.assetClass as SecurityOption['assetClass'], currency: ms.currency, exchange: ms.exchange, lastPrice: ms.lastPrice, priceDate: ms.priceDate }
        : order && order.security.id === v.securityId
          ? { id: order.security.id, ticker: order.security.ticker, name: order.security.name, isin: null, assetClass: order.security.assetClass, currency: order.security.currency, exchange: order.security.exchange, lastPrice: order.security.lastPrice, priceDate: '' }
          : undefined;
  const currency = ms?.currency ?? secOpt?.currency ?? order?.security.currency ?? 'USD';
  const lastPrice = num(market.data?.quote.last ?? secOpt?.lastPrice ?? order?.security.lastPrice);
  const ticker = ms?.ticker ?? secOpt?.ticker ?? order?.security.ticker;
  const secName = ms?.name ?? secOpt?.name ?? order?.security.name;
  const assetClass = ms?.assetClass ?? secOpt?.assetClass ?? order?.security.assetClass;

  const qty = parseNum(v.quantity);
  const price = v.orderType === 'LIMIT' ? parseNum(v.limitPrice) : lastPrice > 0 ? lastPrice : undefined;
  const key = assessKey({ portfolioId: v.portfolioId, securityId: v.securityId, side: v.side, quantity: qty, price });
  const debounced = useDebounced(key);
  const live = useAssessment(debounced);
  const a: PreTradeAssessment | undefined = key && debounced ? live.data : undefined;
  const refreshing = key !== debounced || live.isFetching;
  const liveError = key && debounced && live.error ? (live.error as Error).message : null;

  // selecting a limit order prefills the limit with the latest close until the user types one
  React.useEffect(() => {
    if (v.orderType === 'LIMIT' && !priceTouched.current && lastPrice > 0 && !v.limitPrice) set('limitPrice', String(lastPrice));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.orderType, lastPrice, v.securityId]);

  // only active portfolios in the security's currency (an order books in the portfolio base currency)
  const portfolioOptions = React.useMemo(() => {
    const rows = (portfolios.data ?? []).filter((p) => (p.status === 'ACTIVE' || p.id === order?.portfolio.id) && (!v.securityId || !secOpt || p.baseCurrency === secOpt.currency));
    const dupes = new Set(rows.map((p) => p.name).filter((n, i, all) => all.indexOf(n) !== i));
    return rows.map((p) => ({ value: p.id, label: dupes.has(p.name) ? `${p.name} · ${p.ref}` : p.name }));
  }, [portfolios.data, order?.portfolio.id, v.securityId, secOpt]);
  React.useEffect(() => {
    if (v.portfolioId && portfolios.data && secOpt && !portfolioOptions.some((o) => o.value === v.portfolioId)) set('portfolioId', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secOpt?.id, portfolioOptions]);

  const brokerOptions = withCurrent(trading.brokers, v.broker || order?.broker);
  const routeOptions = withCurrent(trading.executionRoutes, v.executionRoute || order?.executionRoute);
  const broker = v.broker || trading.brokers[0] || '';
  const route = v.executionRoute || trading.executionRoutes[0] || '';
  const cycle = v.settlementCycle || trading.settlementCycle;
  const cycleOptions = withCurrent(CYCLES, cycle);

  // ── explicit check, drafts and submit ──
  const fresh = !!checked && key !== null && checked.key === key;
  const status: { tone: ChipTone; text: string } = !checked
    ? { tone: 'grey', text: 'Draft — run pre-trade check' }
    : !fresh
      ? { tone: 'amber', text: 'Check outdated — run it again' }
      : checked.result.blocked
        ? { tone: 'red', text: 'Checked · blocked' }
        : checked.result.requiresApproval
          ? { tone: 'amber', text: 'Checked · needs approval' }
          : checked.result.outcome === 'WARN'
            ? { tone: 'amber', text: 'Checked · warnings' }
            : { tone: 'green', text: 'Ready for approval' };

  const missing = (): Errors => {
    const e: Errors = {};
    if (!v.securityId) e.securityId = 'Select a security';
    if (!v.portfolioId) e.portfolioId = 'Select a portfolio';
    if (!qty || qty <= 0) e.quantity = 'Enter a quantity';
    if (!price || price <= 0) e.limitPrice = v.orderType === 'LIMIT' ? 'Enter the limit price' : 'No reference price yet for this security';
    return e;
  };

  const run = useMutation({
    mutationFn: async () => {
      if (!key) throw new Error('Complete the instruction first');
      const result = await qc.fetchQuery({ queryKey: TICKET_KEYS.assess(key), queryFn: () => fetchAssessment(key), staleTime: 0 });
      return { key, result };
    },
    onSuccess: (r) => {
      setChecked(r);
      setServerError(null);
    },
    onError: (err) => setServerError(err instanceof ApiError ? err.message : 'The pre-trade check could not run. Check your connection and try again.'),
  });
  const runCheck = () => {
    const e = missing();
    if (Object.keys(e).length) {
      setErrors((p) => ({ ...p, ...e }));
      return;
    }
    setServerError(null);
    run.mutate();
  };

  /** Validate with the shared schemas (the same ones the API applies). Submitting also needs the rationale. */
  const build = (forSubmit: boolean) => {
    const errs: Errors = {};
    const common = { portfolioId: v.portfolioId, securityId: v.securityId, side: v.side, orderType: v.orderType, quantity: qty, tif: v.tif, broker: broker || undefined, settlementCycle: cycle || undefined, executionRoute: route || undefined };
    const created = createOrderSchema.safeParse({ ...common, rationale: v.rationale.trim() || undefined, limitPrice: v.orderType === 'LIMIT' ? price : undefined, submit: false });
    const patched = updateOrderSchema.safeParse({ ...common, rationale: v.rationale.trim(), limitPrice: v.orderType === 'LIMIT' ? (price ?? null) : null });
    for (const r of [created, patched]) {
      if (r.success) continue;
      for (const issue of r.error.issues) {
        const f = issue.path[0];
        if (typeof f === 'string' && FIELDS.includes(f as keyof Values) && !errs[f as keyof Values]) errs[f as keyof Values] = issue.message;
      }
    }
    if (forSubmit && !v.rationale.trim()) errs.rationale = 'Enter the investment / implementation rationale';
    if (Object.keys(errs).length || !created.success || !patched.success) {
      setErrors(errs);
      return null;
    }
    return { create: created.data, patch: patched.data };
  };

  const save = useMutation<OrderRow, Error, { mode: 'draft' | 'submit'; create: unknown; patch: unknown }>({
    mutationFn: async ({ mode, create, patch }) => {
      let cur = draft;
      if (!cur) {
        cur = await api<OrderRow>('/orders', { method: 'POST', body: create, idempotencyKey: createKey.get() });
        createKey.reset();
        setDraft(cur);
        void qc.invalidateQueries({ queryKey: ORDER_KEYS.root });
      } else if (cur.status === 'DRAFT') {
        // an existing draft (opened for editing, or created earlier in this ticket) is updated in place
        cur = await api<OrderRow>(`/orders/${cur.id}`, { method: 'PATCH', body: patch });
        setDraft(cur);
      }
      if (mode === 'submit') cur = await api<OrderRow>(`/orders/${cur.id}/submit`, { method: 'POST', body: {}, idempotencyKey: submitKey.get() });
      return cur;
    },
    onSuccess: (o, { mode }) => {
      createKey.reset();
      submitKey.reset();
      void qc.invalidateQueries({ queryKey: ORDER_KEYS.root });
      if (mode === 'submit') {
        // the Order submitted dialog replaces the toast; its Done button closes the ticket and reports the order
        setConfirmOpen(false);
        setSubmitted(o);
        return;
      }
      toast.success(`Draft ${o.ref} saved`, { description: 'Run the pre-trade check and submit it when it is ready.' });
      onClose();
      onSaved?.(o);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The order could not be saved. Check your connection and try again.';
      if (err instanceof ApiError && err.errors) {
        const mapped: Errors = {};
        for (const [p, m] of Object.entries(err.errors)) if (FIELDS.includes(p as keyof Values)) mapped[p as keyof Values] = m;
        if (Object.keys(mapped).length) setErrors((e) => ({ ...e, ...mapped }));
      }
      setServerError(msg);
      // the draft may have been created before a refused submit: make sure the register shows it
      void qc.invalidateQueries({ queryKey: ORDER_KEYS.root });
    },
  });
  const doSave = (mode: 'draft' | 'submit') => {
    setServerError(null);
    const p = build(mode === 'submit');
    if (p) save.mutate({ mode, ...p });
  };

  /** Submit for approval opens the final review; nothing is sent until Confirm & submit. */
  const openConfirm = () => {
    setServerError(null);
    if (build(true)) setConfirmOpen(true);
  };
  const finishSubmitted = () => {
    const o = submitted;
    setSubmitted(null);
    onClose();
    if (o) onSaved?.(o);
  };
  const busy = save.isPending || run.isPending;
  const canSubmit = fresh && !!checked && !checked.result.blocked && !busy;
  const isBuy = v.side === 'BUY';
  const fm = (x: string | number | null | undefined, decimals = 2) => formatMoney(x, a?.currency ?? currency, { native: true, decimals });
  const q = market.data;
  const change = q?.quote.changePct ?? null;
  const series = q?.series[range] ?? [];
  const stats = q?.stats;

  return (
    <>
      {/* ── header ── */}
      <header className="flex shrink-0 items-start gap-[15px] border-b border-[#e8edf4] bg-white px-[21px] py-[22px]">
        <IssuerTile name={secName ?? 'New order'} logoUrl={ms?.logoUrl} />
        <div className="min-w-0 flex-1">
          <div className="os-eyebrow text-[13px]">{draft ? `Draft ${draft.ref}` : 'New order'} · Controlled OMS instruction</div>
          <D.Title className="mt-[7px] truncate text-[24px] font-extrabold leading-tight tracking-[-0.02em]">{ticker ? `${ticker} · ${secName}` : 'Select a security'}</D.Title>
          <D.Description id="order-ticket-sub" className="mt-[5px] text-[12.5px] leading-snug text-[#5a677c]">
            {ticker ? `${exchangeTag(ms?.exchange ?? secOpt?.exchange)} · ${ms?.sector ?? (assetClass ? (ASSET_CLASS_LABELS[assetClass as AssetClass] ?? assetClass) : 'Security')}` : 'Choose a security'} · search below to change security before submission
          </D.Description>
        </div>
        <div className="flex shrink-0 items-start gap-[18px]">
          {ticker && lastPrice > 0 && (
            <div className="text-right" title={q ? `${q.security.priceSource} · price date ${q.security.priceDate}` : undefined}>
              <div className="num text-[25px] font-extrabold leading-none tracking-[-0.02em]">
                {currency} {formatPrice(lastPrice)}
              </div>
              <div className="num mt-[9px] text-[12.5px] text-[#5a677c]">
                {change !== null && (
                  <span className="font-semibold" style={{ color: change >= 0 ? UP : DOWN }}>
                    {formatPercent(change, 2, { signed: true })}
                  </span>
                )}
                {change !== null ? ' · ' : ''}
                {q?.quote.caption ?? 'latest close'}
              </div>
            </div>
          )}
          <D.Close asChild>
            <button type="button" aria-label="Close order ticket" className="grid size-[44px] place-items-center rounded-[12px] border border-[#e1e7f0] bg-white text-[#111827] outline-none transition-colors hover:bg-[#f4f6fa] focus-visible:ring-2 focus-visible:ring-[#245cff]/40">
              <X className="size-[18px]" />
            </button>
          </D.Close>
        </div>
      </header>

      {/* ── body ── */}
      <div className="nx-scroll min-h-0 flex-1 overflow-y-auto bg-[#f4f7fb] p-[15px]">
        <div className="grid items-stretch gap-[13px] xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          {/* left: security, price & valuation */}
          <section className="min-w-0 rounded-[14px] border border-[#dde4ed] bg-white">
            <div className="flex gap-[11px] p-[15px]">
              <div className="min-w-0 flex-1">
                <SecuritySearch
                  selected={secOpt}
                  invalid={!!errors.securityId}
                  onSelect={(s) => {
                    setPicked(s);
                    priceTouched.current = false;
                    setV((p) => ({ ...p, securityId: s.id, limitPrice: '' }));
                    setErrors((e) => ({ ...e, securityId: undefined }));
                  }}
                />
                {errors.securityId && (
                  <p role="alert" className="mt-1.5 text-[12px] font-medium text-[#d23d54]">
                    {errors.securityId}
                  </p>
                )}
              </div>
              <div className="flex h-[49px] shrink-0 items-center rounded-[10px] border border-[#dfe5ee] bg-[#fbfcfe] px-[15px] text-[13px] text-[#4a5568]" title={q ? `Price source: ${q.security.priceSource}` : undefined}>
                Source · {ms || secOpt ? exchangeTag(ms?.exchange ?? secOpt?.exchange) : '—'}
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 px-[15px] pb-[14px]">
              <div>
                <div className="os-eyebrow">Security analysis</div>
                <h3 className="mt-[7px] text-[16px] font-extrabold leading-tight">Price &amp; valuation</h3>
              </div>
              <OsSegmented value={range} onChange={setRange} options={TICKET_RANGES.map((r) => ({ value: r, label: r }))} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-t border-[#e8edf4] px-[17px] py-[13px] text-[12.5px] text-[#5a677c]">
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-2">
                  <span className="h-[2px] w-[18px] rounded-full bg-[#2864ff]" aria-hidden />
                  Price
                </span>
                <span className="min-w-0">
                  {range === '1D' ? 'Last two daily closes: no intraday ticks are stored' : q?.history.to ? `Daily closes from stored history${q.history.source ? ` (${q.history.source})` : ''} · ${q.history.bars} sessions to ${q.history.to}` : 'Daily closes from stored history'}
                </span>
              </div>
              <span>Hover or tap the line for price detail</span>
            </div>

            <div className="px-[10px]">
              {!v.securityId ? (
                <div className="grid h-[min(430px,50vh)] place-items-center text-[13.5px] text-[#6d7a8f]">Search and choose a security to see its price history.</div>
              ) : market.isLoading ? (
                <Skeleton className="m-4 h-[calc(min(430px,50vh)-2rem)]" />
              ) : market.error ? (
                <div className="grid h-[min(430px,50vh)] place-items-center px-6 text-center text-[13.5px] text-[#b32b43]">The market data could not be loaded: {(market.error as Error).message}</div>
              ) : (
                <TicketPriceChart points={series} currency={currency} range={range} />
              )}
            </div>

            <div className="grid grid-cols-1 gap-px border-t border-[#e8edf4] bg-[#e8edf4] sm:grid-cols-3">
              <StatCell className="bg-white" label="P / E" value={stats?.pe.value != null ? `${stats.pe.value.toFixed(1)}×` : null} sub={stats?.pe.value != null ? stats.pe.note : (stats?.pe.note ?? 'Needs a security')} />
              <StatCell className="bg-white" label="P / B" value={stats?.pb.value != null ? `${stats.pb.value.toFixed(1)}×` : null} sub={stats?.pb.value != null ? stats.pb.note : (stats?.pb.note ?? 'Needs a security')} />
              <StatCell className="bg-white" label="Dividend yield" value={stats?.dividendYield.value != null ? formatPercent(stats.dividendYield.value, 2) : null} sub={stats?.dividendYield.value != null ? 'Trailing 12 months, corporate actions register' : (stats?.dividendYield.note ?? 'Needs a security')} />
              <StatCell className="bg-white" label="Market cap" value={stats?.marketCap.value != null ? `${currency} ${stats.marketCap.value}` : null} sub={stats?.marketCap.value != null ? currency : (stats?.marketCap.note ?? 'Needs a security')} />
              <StatCell
                className="bg-white"
                label="52-week range"
                value={stats?.range52w.value ? `${fmtPx(stats.range52w.value.low)} – ${fmtPx(stats.range52w.value.high)}` : null}
                sub={stats?.range52w.value ? `${currency} · ${stats.range52w.note}` : (stats?.range52w.note ?? 'Needs a security')}
              />
              <StatCell
                className="bg-white"
                label="Avg / current volume"
                value={stats?.avgVolume.value != null ? `${stats.avgVolume.value.toLocaleString('en-US')}${stats.lastVolume.value != null ? ` / ${stats.lastVolume.value.toLocaleString('en-US')}` : ''}` : null}
                sub={stats?.avgVolume.value != null ? stats.avgVolume.note : (stats?.avgVolume.note ?? 'Needs a security')}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-[#e8edf4] px-[17px] py-[13px] text-[12.5px] text-[#5a677c]">
              <span className="inline-flex items-center gap-2">
                <span className="h-[2px] w-[18px] rounded-full bg-[#2864ff]" aria-hidden />
                Price
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-[2px] w-[18px] rounded-full bg-[#7357f6]" aria-hidden />
                Selected point
              </span>
            </div>
          </section>

          {/* right: trade instruction and pre-trade */}
          <section className="min-w-0 rounded-[14px] border border-[#dde4ed] bg-white">
            <div className="flex items-start justify-between gap-3 border-b border-[#e8edf4] px-[17px] py-[17px]">
              <div>
                <div className="os-eyebrow">Execution</div>
                <h3 className="mt-[7px] text-[16px] font-extrabold leading-tight">Trade instruction</h3>
              </div>
              {fresh && checked && !checked.result.blocked ? (
                <span className="inline-flex h-[28px] items-center rounded-full border border-[#96d3c4] bg-[#f0faf7] px-3 text-[12.5px] font-bold text-[#087a61]">Pre-trade checked</span>
              ) : (
                <StatusChip tone="grey" className="h-[28px] rounded-full bg-[#eef1f6] px-3">
                  Draft
                </StatusChip>
              )}
            </div>

            <div className="space-y-[11px] p-[17px]">
              <div className="grid grid-cols-2 gap-[10px]" role="radiogroup" aria-label="Side">
                {(['BUY', 'SELL'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={v.side === s}
                    onClick={() => set('side', s)}
                    className={cn(
                      'h-[55px] rounded-[10px] border text-[14.5px] font-extrabold tracking-[0.02em] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#245cff]/40',
                      v.side === s ? (s === 'BUY' ? 'border-[#7fcdb6] bg-[#e7f6f0] text-[#1f4fd8]' : 'border-[#f0b3be] bg-[#fdecef] text-[#b32b43]') : 'border-[#e1e7f0] bg-white text-[#111827] hover:bg-[#f9fbfd]',
                    )}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-x-[10px] gap-y-[11px]">
                <TField label="Portfolio" required htmlFor="tk-portfolio" error={errors.portfolioId}>
                  <TSelect id="tk-portfolio" value={v.portfolioId} onChange={(x) => set('portfolioId', x)} options={portfolioOptions} placeholder={portfolios.isLoading ? 'Loading…' : portfolioOptions.length ? 'Select a portfolio' : 'No active portfolio'} invalid={!!errors.portfolioId} />
                </TField>
                <TField label="Order type" htmlFor="tk-type" error={errors.orderType}>
                  <TSelect
                    id="tk-type"
                    value={v.orderType}
                    onChange={(x) => {
                      set('orderType', x as OrderType);
                      if (x === 'LIMIT') priceTouched.current = false;
                    }}
                    options={ORDER_TYPES.map((t) => ({ value: t, label: ORDER_TYPE_LABELS[t] }))}
                  />
                </TField>

                <div className="col-span-2">
                  <TField label="Quantity" required htmlFor="tk-qty" error={errors.quantity}>
                    <div className="flex gap-[8px]">
                      <input
                        id="tk-qty"
                        inputMode="decimal"
                        autoComplete="off"
                        value={v.quantity}
                        aria-invalid={!!errors.quantity || undefined}
                        onChange={(e) => /^[\d,]*\.?\d{0,6}$/.test(e.target.value) && set('quantity', e.target.value)}
                        className={cn(FIELD_CLS, 'num min-w-0 flex-1')}
                      />
                      {trading.quantityChips.map((n) => (
                        <button key={n} type="button" onClick={() => set('quantity', String(n))} aria-label={`Set quantity to ${n.toLocaleString('en-US')}`} className="num h-[49px] w-[52px] shrink-0 rounded-[10px] border border-[#dfe5ee] bg-white text-[12.5px] font-extrabold outline-none transition-colors hover:border-[#c8d3e2] hover:bg-[#f9fbfd] focus-visible:ring-2 focus-visible:ring-[#245cff]/40">
                          {chipLabel(n)}
                        </button>
                      ))}
                    </div>
                  </TField>
                </div>

                <TField label="Limit / reference price" required htmlFor="tk-price" error={errors.limitPrice} help={v.orderType === 'MARKET' ? 'Market order: the latest close is the reference.' : v.side === 'BUY' ? 'Fills must be at or below this price.' : 'Fills must be at or above this price.'}>
                  <input
                    id="tk-price"
                    inputMode="decimal"
                    autoComplete="off"
                    disabled={v.orderType === 'MARKET'}
                    value={v.orderType === 'MARKET' ? (lastPrice > 0 ? String(lastPrice) : '') : v.limitPrice}
                    aria-invalid={!!errors.limitPrice || undefined}
                    onChange={(e) => {
                      if (!/^\d*\.?\d{0,6}$/.test(e.target.value)) return;
                      priceTouched.current = true;
                      set('limitPrice', e.target.value);
                    }}
                    className={cn(FIELD_CLS, 'num')}
                  />
                </TField>
                <TField label="Time in force" htmlFor="tk-tif">
                  <TSelect id="tk-tif" value={v.tif} onChange={(x) => set('tif', x as OrderTif)} options={ORDER_TIFS.map((t) => ({ value: t, label: ORDER_TIF_LABELS[t] }))} />
                </TField>

                <TField label="Settlement" htmlFor="tk-cycle" error={errors.settlementCycle}>
                  <TSelect id="tk-cycle" value={cycle} onChange={(x) => set('settlementCycle', x)} options={cycleOptions.map((c) => ({ value: c, label: c }))} />
                </TField>
                <TField label="Broker / counterparty" htmlFor="tk-broker" error={errors.broker}>
                  <TSelect id="tk-broker" value={broker} onChange={(x) => set('broker', x)} options={brokerOptions.map((b) => ({ value: b, label: b }))} />
                </TField>

                <div className="col-span-2">
                  <TField label="Execution route" htmlFor="tk-route" error={errors.executionRoute}>
                    <TSelect id="tk-route" value={route} onChange={(x) => set('executionRoute', x)} options={routeOptions.map((r) => ({ value: r, label: r }))} />
                  </TField>
                </div>
                <div className="col-span-2">
                  <TField label="Investment / implementation rationale" required htmlFor="tk-rationale" error={errors.rationale}>
                    <Textarea id="tk-rationale" rows={3} value={v.rationale} maxLength={1000} aria-invalid={!!errors.rationale} onChange={(e) => set('rationale', e.target.value)} placeholder="Why this order, and why now" className="min-h-[84px] rounded-[10px] border-[#dfe5ee] px-[14px] py-[11px] text-[15px] leading-snug" />
                  </TField>
                </div>
              </div>

              {/* dealing account */}
              <div className="rounded-[14px] border border-[#e1e7f0] bg-[#fbfcfe] p-[15px]">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-extrabold uppercase tracking-[0.1em] text-[#5a677c]">Dealing account</div>
                    <div className="mt-[9px] text-[14.5px] font-extrabold leading-snug [overflow-wrap:anywhere]" title={a?.dealingAccount.note}>
                      {a ? a.dealingAccount.label : v.portfolioId ? '—' : 'Select a portfolio'}
                    </div>
                    {a && a.dealingAccount.source === 'PORTFOLIO_SETUP' && <div className="mt-0.5 text-[11.5px] text-[#6d7a8f]">From the portfolio setup, no custodian account is linked</div>}
                  </div>
                  <span className="inline-flex h-[28px] items-center whitespace-nowrap rounded-full border border-[#dfe5ee] bg-white px-3 text-[12px] text-[#4a5568]" title={a?.dealingAccount.note}>
                    IBOR cash ledger · live order estimate
                  </span>
                </div>

                <div className={cn('mt-[14px] grid grid-cols-1 overflow-hidden rounded-[12px] border border-[#e1e7f0] bg-white sm:grid-cols-3 sm:divide-x sm:divide-[#e8edf4]', refreshing && 'opacity-70 transition-opacity')} aria-live="polite">
                  <CashTile label="Available now" value={a ? fm(a.cash.available) : '—'} sub={a?.dealingAccount.portfolioName ?? (portfolioOptions.find((o) => o.value === v.portfolioId)?.label ?? 'Select a portfolio')} />
                  <CashTile
                    label={isBuy ? 'Trade cash required' : 'Net cash proceeds'}
                    tone={isBuy ? 'blue' : 'green'}
                    value={a ? `${isBuy ? '–' : '+'} ${fm(Math.abs(Number(a.cash.required)))}` : '—'}
                    sub={a && qty && price ? `${formatQuantity(qty)} ${unitOf(assetClass)} × ${currency} ${formatPrice(price)}` : 'Quantity × price, plus costs'}
                  />
                  <CashTile label="Available after trade" tone={a && Number(a.cash.after) < 0 ? 'red' : 'green'} value={a ? fm(a.cash.after) : '—'} sub="Estimated post-trade cash" />
                </div>

                <div className="mt-[13px] grid gap-x-6 gap-y-1.5 text-[12px] leading-snug text-[#5a677c] sm:grid-cols-2">
                  <span className="num">
                    {a ? (
                      <>
                        Estimated dealing costs {a.fee.pct}% · {fm(a.fee.amount)}
                        {a.fee.minimumApplied ? ` (minimum fee ${fm(a.fee.minimumFee)} applies)` : ''}
                      </>
                    ) : (
                      'Estimated dealing costs follow the dealing-fee setting'
                    )}
                  </span>
                  <span>Updates instantly with side, quantity, price, portfolio and security.</span>
                </div>
              </div>

              {/* consideration, ADV, issuer */}
              <div className={cn('grid grid-cols-3 gap-[10px]', refreshing && 'opacity-70 transition-opacity')}>
                <MiniTile label="Consideration" value={a ? fm(a.consideration.amount) : '—'} sub={qty ? `${formatQuantity(qty)} ${unitOf(assetClass)}` : 'Enter a quantity'} />
                <MiniTile
                  label="ADV participation"
                  value={a?.adv.participationPct != null ? `${a.adv.participationPct.toFixed(1)}%` : '—'}
                  title={a?.adv.reason ?? (a?.adv.avgDailyVolume ? `Average daily volume ${a.adv.avgDailyVolume.toLocaleString('en-US')} over ${a.adv.barsUsed} sessions` : undefined)}
                  sub={!a ? 'Order size over average daily volume' : a.adv.status === 'WITHIN_GUIDE' ? 'Within guide' : a.adv.status === 'ABOVE_GUIDE' ? 'Above guide' : a.adv.status === 'NEEDS_APPROVAL' ? 'Needs approval' : 'No volume history'}
                />
                <MiniTile
                  label="Post-trade issuer"
                  value={a?.issuer.weightAfterPct != null ? `${a.issuer.weightAfterPct.toFixed(2)}%` : '—'}
                  sub={!a ? 'Share of the portfolio after the trade' : a.issuer.limitPct != null ? `${a.issuer.limitPct.toFixed(2)}% ${a.issuer.limitAction === 'BLOCK' ? 'hard limit' : `limit (${a.issuer.limitAction?.toLowerCase()})`}` : a.issuer.applies ? 'No single-issuer limit' : 'Single-name limit n/a'}
                />
              </div>

              {/* the named checks */}
              {liveError && !a ? (
                <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-[#e6c3c9] bg-[#fff6f7] px-3 py-2.5 text-[12.5px] text-[#b32b43]">
                  <CircleAlert className="mt-px size-4 shrink-0" />
                  <span>The pre-trade check could not run: {liveError}</span>
                </div>
              ) : (
                <ul className={cn('space-y-[10px]', refreshing && 'opacity-70 transition-opacity')} aria-label="Pre-trade checks">
                  {a
                    ? a.checks.map((c) => <CheckRow key={c.key} check={c} />)
                    : (['MANDATE', 'CASH_POSITION', 'LIQUIDITY', 'ISSUER'] as const).map((k) => (
                        <li key={k} className="flex items-center gap-3 rounded-[10px] border border-[#e1e7f0] bg-white px-[15px] py-[10px]">
                          <span className="size-[9px] shrink-0 rounded-full bg-[#c8d1de]" aria-hidden />
                          <span className="flex-1 text-[13.5px] font-bold leading-snug text-[#4a5568]">{TICKET_CHECK_LABELS[k]}</span>
                          <span className="text-[12.5px] font-semibold text-[#8a98aa]">Pending</span>
                        </li>
                      ))}
                </ul>
              )}
              {!a && !liveError && <p className="text-[12px] text-[#6d7a8f]">Choose a security and portfolio and enter a quantity and price to run the checks.</p>}
            </div>
          </section>
        </div>
      </div>

      {/* ── footer ── */}
      <footer className="shrink-0 border-t border-[#e1e7f0] bg-white px-[21px] py-[13px]">
        {serverError && (
          <div role="alert" className="mb-3 flex items-start gap-2 rounded-[10px] border border-[#e6c3c9] bg-[#fff6f7] px-3 py-2.5 text-[12.5px] leading-snug text-[#b32b43]">
            <CircleAlert className="mt-px size-4 shrink-0" />
            <span>{serverError}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-[#5a677c]">
            <span>Order status</span>
            <span className={cn('inline-flex h-[30px] items-center rounded-full border px-3 text-[12.5px] font-bold', CHIP_CLS[status.tone])}>{status.text}</span>
            <span>{fresh && checked && !checked.result.blocked ? 'Current instruction has not changed since validation.' : 'Any change to the instruction requires a fresh check.'}</span>
          </div>
          <div className="flex w-full flex-wrap gap-[11px] xl:w-auto">
            <Button variant="osSecondary" disabled={busy} loading={save.isPending && save.variables?.mode === 'draft'} onClick={() => doSave('draft')} className="h-[54px] min-w-[150px] flex-1 rounded-[12px] text-[14.5px] font-extrabold xl:w-[292px] xl:flex-none">
              Save draft
            </Button>
            <Button variant="osSecondary" disabled={save.isPending} loading={run.isPending} onClick={runCheck} className="h-[54px] min-w-[150px] flex-1 rounded-[12px] text-[14.5px] font-extrabold xl:w-[292px] xl:flex-none">
              Run pre-trade check
            </Button>
            <Button
              variant="osPrimary"
              disabled={!canSubmit}
              loading={save.isPending && save.variables?.mode === 'submit'}
              title={canSubmit ? undefined : !checked ? 'Run the pre-trade check first' : !fresh ? 'The instruction changed: run the pre-trade check again' : checked.result.blocked ? 'A pre-trade control blocks this order' : undefined}
              onClick={openConfirm}
              className={cn('h-[54px] min-w-[150px] flex-1 rounded-[12px] text-[14.5px] font-extrabold xl:w-[292px] xl:flex-none', !canSubmit && 'border-[#e1e7f0] bg-none bg-[#eef1f7] text-[#aab4c4] shadow-none disabled:opacity-100')}
            >
              Submit for approval
            </Button>
          </div>
        </div>
      </footer>

      {/* ── final review (Submit for approval) ── */}
      {checked && (
        <D.Root open={confirmOpen} onOpenChange={(o) => { if (!save.isPending) setConfirmOpen(o); }}>
          <D.Portal>
            <D.Overlay className="fixed inset-0 z-[60] bg-[#0b1420]/45 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
            <D.Content
              aria-describedby="confirm-order-sub"
              className="fixed left-1/2 top-1/2 z-[60] max-h-[calc(100dvh-24px)] w-[min(775px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[18px] border border-[#dde4ed] bg-white shadow-[var(--shadow-pop)] outline-none data-[state=open]:animate-rise"
            >
              <div className="flex items-start justify-between gap-4 border-b border-[#e8edf4] px-6 py-5">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#5a677c]">Final review</div>
                  <D.Title className="mt-1 text-[26px] font-extrabold leading-tight tracking-[-0.01em]">Confirm {isBuy ? 'buy' : 'sell'} order</D.Title>
                  <D.Description id="confirm-order-sub" className="mt-1 text-[13.5px] text-[#5a677c]">
                    {ticker} · {secName} · {checked.result.dealingAccount.portfolioName}
                  </D.Description>
                </div>
                <D.Close aria-label="Close" className="grid size-[42px] shrink-0 place-items-center rounded-[12px] bg-[#f1f4f9] text-[#111827] outline-none hover:bg-[#e8edf4] focus-visible:ring-2 focus-visible:ring-primary/40">
                  <X className="size-[18px]" />
                </D.Close>
              </div>
              <div className="grid gap-4 p-6">
                <div className="grid overflow-hidden rounded-[12px] border border-[#e1e7f0] sm:grid-cols-2 sm:divide-x sm:divide-[#e1e7f0]">
                  <div className="px-4 py-3.5">
                    <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#5a677c]">{isBuy ? 'Buy' : 'Sell'}</div>
                    <div className="num mt-1.5 text-[22px] font-extrabold leading-tight">
                      {formatQuantity(qty)} {ticker}
                    </div>
                    <div className="mt-1 text-[12.5px] text-[#6d7a8f]">
                      @ {currency} {formatPrice(price)} · {ORDER_TYPE_LABELS[v.orderType]}
                    </div>
                  </div>
                  <div className="border-t border-[#e1e7f0] px-4 py-3.5 sm:border-t-0">
                    <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#5a677c]">Consideration</div>
                    <div className="num mt-1.5 text-[22px] font-extrabold leading-tight">{fm(checked.result.consideration.amount)}</div>
                    <div className="mt-1 text-[12.5px] text-[#6d7a8f]">Estimated costs {fm(checked.result.fee.amount)}</div>
                  </div>
                </div>
                <div className="grid items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
                  <div className="rounded-[12px] border border-[#e1e7f0] px-4 py-3">
                    <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#5a677c]">Cash before</div>
                    <div className="num mt-1.5 text-[20px] font-extrabold leading-tight">{fm(checked.result.cash.available)}</div>
                  </div>
                  <span aria-hidden className="hidden text-[18px] text-[#6d7a8f] sm:block">→</span>
                  <div className="rounded-[12px] border border-[#e1e7f0] px-4 py-3">
                    <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#5a677c]">Cash after</div>
                    <div className={cn('num mt-1.5 text-[20px] font-extrabold leading-tight', Number(checked.result.cash.after) < 0 && 'text-[#b32b43]')}>{fm(checked.result.cash.after)}</div>
                  </div>
                </div>
                <dl className="divide-y divide-[#e8edf4] border-y border-[#e8edf4] text-[13.5px]">
                  {[
                    ['Broker', broker || '—'],
                    ['Route', route || '—'],
                    ['Settlement', cycle || '—'],
                    ['Dealing account', checked.result.dealingAccount.label],
                  ].map(([k, val]) => (
                    <div key={k} className="grid grid-cols-[170px_1fr] gap-3 py-[11px]">
                      <dt className="text-[#5a677c]">{k}</dt>
                      <dd className="font-semibold [overflow-wrap:anywhere]">{val}</dd>
                    </div>
                  ))}
                </dl>
                <div className="rounded-[12px] border border-[#e1e7f0] bg-[#fafbfd] px-4 py-3.5">
                  <div className="text-[13.5px] font-extrabold">Approval routing</div>
                  <p className="mt-1 text-[12.5px] leading-snug text-[#5a677c]">
                    {checked.result.requiresApproval
                      ? 'Submitting freezes this instruction version and sends it to an independent approver. It does not transmit to a broker until the configured approval and routing gates are satisfied.'
                      : 'Submitting freezes this instruction version and sends it for approval under the order approval policy. It does not transmit to a broker until the configured approval and routing gates are satisfied.'}
                  </p>
                </div>
                {serverError && (
                  <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-[#e6c3c9] bg-[#fff6f7] px-3 py-2.5 text-[12.5px] leading-snug text-[#b32b43]">
                    <CircleAlert className="mt-px size-4 shrink-0" />
                    <span>{serverError}</span>
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-[1fr_1.5fr]">
                  <D.Close asChild>
                    <Button variant="osSecondary" disabled={save.isPending} className="h-[52px] rounded-[12px] text-[14.5px] font-bold">
                      Back to order
                    </Button>
                  </D.Close>
                  <Button variant="osPrimary" loading={save.isPending} disabled={save.isPending} onClick={() => doSave('submit')} className="h-[52px] rounded-[12px] text-[14.5px] font-extrabold">
                    Confirm &amp; submit
                  </Button>
                </div>
              </div>
            </D.Content>
          </D.Portal>
        </D.Root>
      )}

      {/* ── order submitted ── */}
      <D.Root open={!!submitted} onOpenChange={(o) => { if (!o) finishSubmitted(); }}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-[60] bg-[#0b1420]/45 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
          <D.Content
            aria-describedby="order-submitted-sub"
            className="fixed left-1/2 top-1/2 z-[60] max-h-[calc(100dvh-24px)] w-[min(775px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[22px] border border-[#dde4ed] bg-white px-6 py-8 text-center shadow-[var(--shadow-pop)] outline-none data-[state=open]:animate-rise"
          >
            <div className="mx-auto grid size-[68px] place-items-center rounded-full bg-[linear-gradient(135deg,#245cff,#13a3b5)] text-white shadow-[0_10px_24px_-10px_rgba(36,92,255,0.7)]">
              <Check className="size-[34px]" strokeWidth={3} aria-hidden />
            </div>
            <D.Title className="mt-6 text-[11.5px] font-extrabold uppercase tracking-[0.14em] text-[#5a677c]">Order submitted</D.Title>
            <div className="num mt-1.5 text-[34px] font-extrabold leading-tight tracking-[-0.01em]">{submitted?.ref}</div>
            <D.Description id="order-submitted-sub" className="mt-1 text-[14px] text-[#5a677c]">
              {submitted ? `${submitted.side === 'BUY' ? 'Buy' : 'Sell'} ${formatQuantity(submitted.quantity)} ${ticker ?? ''} @ ${currency} ${formatPrice(price)}` : ''}
            </D.Description>
            <div className="mt-6 grid gap-3 text-center sm:grid-cols-3">
              <div className="rounded-[12px] border border-[#e1e7f0] px-3 py-3">
                <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#5a677c]">Status</div>
                <div className="mt-1.5 text-[15px] font-extrabold">{submitted?.status === 'APPROVED' ? 'Approved automatically' : 'Awaiting approval'}</div>
              </div>
              <div className="rounded-[12px] border border-[#e1e7f0] px-3 py-3">
                <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#5a677c]">Portfolio</div>
                <div className="mt-1.5 text-[15px] font-extrabold">{checked?.result.dealingAccount.portfolioName ?? '—'}</div>
              </div>
              <div className="rounded-[12px] border border-[#e1e7f0] px-3 py-3">
                <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#5a677c]">Estimated cash after</div>
                <div className="num mt-1.5 text-[15px] font-extrabold">{checked ? fm(checked.result.cash.after) : '—'}</div>
              </div>
            </div>
            <Button variant="osPrimary" onClick={finishSubmitted} className="mx-auto mt-6 h-[52px] w-full max-w-[292px] rounded-[12px] text-[14.5px] font-extrabold">
              Done
            </Button>
          </D.Content>
        </D.Portal>
      </D.Root>
    </>
  );
}

const CHIP_CLS: Record<ChipTone, string> = {
  grey: 'border-[#dbe2ec] bg-white text-[#111827]',
  amber: 'border-[#e0c397] bg-[#fffaf0] text-[#8c5a0b]',
  green: 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]',
  red: 'border-[#f2b8c2] bg-[#fff0f2] text-[#b32b43]',
  blue: 'border-[#c9d9ff] bg-[#eef3ff] text-[#2052dc]',
  violet: 'border-[#d5cbfb] bg-[#f4f1ff] text-[#5b3fd6]',
};

/** The list plus the value the order already carries (so editing a draft never loses a broker or route that left the settings). */
function withCurrent(list: readonly string[], current?: string | null): string[] {
  return current && !list.includes(current) ? [current, ...list] : [...list];
}

const CASH_TONE = { blue: 'text-[#1f4fd8]', green: 'text-[#111827]', red: 'text-[#b32b43]', plain: 'text-[#111827]' } as const;

function CashTile({ label, value, sub, tone = 'plain' }: { label: string; value: string; sub?: React.ReactNode; tone?: keyof typeof CASH_TONE }) {
  return (
    <div className="@container min-w-0 px-[15px] py-[14px]">
      <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] leading-snug text-[#5a677c]">{label}</div>
      <div className={cn('num mt-[8px] text-[length:clamp(1rem,9.5cqw,1.5rem)] font-extrabold leading-tight tracking-[-0.015em] [overflow-wrap:anywhere]', CASH_TONE[tone])}>{value}</div>
      <div className="mt-[6px] text-[11.5px] leading-snug text-[#6d7a8f]">{sub}</div>
    </div>
  );
}
