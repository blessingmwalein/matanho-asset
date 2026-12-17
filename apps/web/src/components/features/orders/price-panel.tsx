'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BellRing, Check, Trash2 } from 'lucide-react';
import { formatDate } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/menus';
import { Switch } from '@/components/ui/controls';
import { ErrorState } from '@/components/nx/layout';
import { IndicativeTag, OsSegmented } from '@/components/os/os-ui';
import { Skeleton } from '@/components/ui/controls';
import { CandleChart, DOWN, UP, type AlertLine, type ChartOptions, type CompareLine } from './candle-chart';
import type { usePriceAlerts } from './price-alerts';
import { ORDERS_KEYS, fmtPx, fmtVol, pxDecimals, type Candle, type CandleRange, type CandlesResponse, type MarketSecurity } from './types';

const RANGES: ReadonlyArray<{ value: CandleRange; label: string }> = [
  { value: '1M', label: '1M' },
  { value: '3M', label: '3M' },
  { value: '1Y', label: '1Y' },
];

function CtlButton({ active, className, ...props }: React.ComponentProps<'button'> & { active?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'h-[38px] shrink-0 rounded-[10px] border px-3.5 text-[13.5px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
        active ? 'border-[#bcd0fd] bg-[#f3f7ff] text-[#1f4fd8]' : 'border-transparent text-[#1f2937] hover:bg-[#f4f6fa]',
        className,
      )}
    />
  );
}
const Sep = () => <span className="mx-1 hidden h-6 w-px bg-[#e1e7f0] sm:block" aria-hidden />;

type AlertsApi = ReturnType<typeof usePriceAlerts>;

export function PricePanel({ security, securities, alertsApi }: { security: MarketSecurity; securities: MarketSecurity[]; alertsApi: AlertsApi }) {
  const [range, setRange] = React.useState<CandleRange>('3M');
  const [opts, setOpts] = React.useState<ChartOptions>({ type: 'candles', ma: true, ema: true, volume: true, log: false, auto: true });
  const [compareTicker, setCompareTicker] = React.useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = React.useState<number | null>(null);
  const [replay, setReplay] = React.useState<number | null>(null);
  const [alertOpen, setAlertOpen] = React.useState(false);
  const ticker = security.ticker;

  const q = useQuery({ queryKey: ORDERS_KEYS.candles(ticker, range), queryFn: () => api<CandlesResponse>(`/insights/orders/${encodeURIComponent(ticker)}/candles`, { query: { range } }), staleTime: 5 * 60_000 });
  const cmpQ = useQuery({
    queryKey: ORDERS_KEYS.candles(compareTicker ?? '', range),
    queryFn: () => api<CandlesResponse>(`/insights/orders/${encodeURIComponent(compareTicker!)}/candles`, { query: { range } }),
    enabled: !!compareTicker,
    staleTime: 5 * 60_000,
  });

  // reset transient state when the security or range changes
  React.useEffect(() => {
    setReplay(null);
    setHoverIdx(null);
  }, [ticker, range]);
  React.useEffect(() => {
    setCompareTicker((c) => (c === ticker ? null : c));
  }, [ticker]);

  // replay animation
  React.useEffect(() => {
    if (replay === null) return;
    const total = q.data?.candles.length ?? 0;
    if (replay >= total) {
      setReplay(null);
      return;
    }
    const t = setTimeout(() => setReplay((r) => (r === null ? null : r + 1)), 90);
    return () => clearTimeout(t);
  }, [replay, q.data]);

  const candles: Candle[] = q.data?.candles ?? [];
  const compare = React.useMemo<CompareLine | null>(() => {
    if (!compareTicker || !cmpQ.data) return null;
    const byDate = new Map(cmpQ.data.candles.map((c) => [c.t, c.c]));
    return { ticker: compareTicker, closes: candles.map((c) => byDate.get(c.t) ?? null) };
  }, [compareTicker, cmpQ.data, candles]);

  const mine = alertsApi.alerts.filter((a) => a.ticker === ticker);
  const alertLines: AlertLine[] = mine.map((a) => ({ id: a.id, price: a.price, direction: a.direction, triggered: !!a.triggeredAt }));

  const shown = replay ?? candles.length;
  const readIdx = hoverIdx ?? Math.max(0, shown - 1);
  const bar = candles[readIdx];
  // the first stored day has no earlier close: its change is only shown when the candle itself has a range (close against open)
  const prevClose = readIdx > 0 ? candles[readIdx - 1]!.c : bar && bar.o !== bar.c ? bar.o : null;
  // a carried day (no new price) is not a move: no change figure, only the "previous close carried" badge
  const chg = bar && prevClose && !bar.carried ? bar.c - prevClose : null;
  const chgPct = bar && prevClose && !bar.carried ? ((bar.c - prevClose) / prevClose) * 100 : null;
  // days with a stored price, and days drawn (the gaps in between carry the previous close)
  const storedBars = q.data?.historyBars ?? candles.length;
  const shownBars = q.data?.seriesBars ?? candles.length;
  const carriedBars = Math.max(0, shownBars - storedBars);
  const thin = !q.isLoading && !q.error && candles.length > 0 && shownBars < 20;
  const dp = bar ? pxDecimals(bar.c) : 2;

  const anyInd = opts.ma || opts.ema || opts.volume;
  const startReplay = () => {
    if (replay !== null) return setReplay(null);
    const total = candles.length;
    if (total < 12) return;
    setReplay(Math.max(10, Math.floor(total * 0.3)));
  };

  return (
    <div>
      {/* controls */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[#e8edf4] px-4 py-3">
        <CtlButton active onClick={() => setOpts((o) => ({ ...o, type: o.type === 'candles' ? 'line' : 'candles' }))} title="Switch between candlesticks and a line">
          {opts.type === 'candles' ? 'Candles' : 'Line'}
        </CtlButton>
        <Popover>
          <PopoverTrigger asChild>
            <CtlButton active={anyInd} className="ml-1">
              Indicators
            </CtlButton>
          </PopoverTrigger>
          <PopoverContent className="w-60 p-2">
            <div className="os-eyebrow px-2 pb-1.5 pt-1">Indicators</div>
            {([
              ['ma', 'MA 20', 'Simple 20-day average'],
              ['ema', 'EMA 9', 'Exponential 9-day average'],
              ['volume', 'Volume', 'Daily traded volume'],
            ] as const).map(([k, label, hint]) => (
              <label key={k} className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-[#f4f6fa]">
                <span>
                  <span className="block text-[13.5px] font-bold">{label}</span>
                  <span className="block text-[12px] text-[#6d7a8f]">{hint}</span>
                </span>
                <Switch checked={opts[k]} onCheckedChange={(v) => setOpts((o) => ({ ...o, [k]: v }))} aria-label={label} />
              </label>
            ))}
          </PopoverContent>
        </Popover>
        <Popover>
          <PopoverTrigger asChild>
            <CtlButton active={!!compareTicker} className="ml-1">
              {compareTicker ? `Compare · ${compareTicker}` : 'Compare'}
            </CtlButton>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-2">
            <div className="os-eyebrow px-2 pb-1.5 pt-1">Overlay a second security (rebased to 100)</div>
            <div className="nx-scroll max-h-60 overflow-y-auto">
              {securities
                .filter((s) => s.ticker !== ticker)
                .map((s) => (
                  <button key={s.ticker} type="button" onClick={() => setCompareTicker(s.ticker)} className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-[13px] hover:bg-[#f4f6fa]">
                    <span className="min-w-0">
                      <b className="font-bold">{s.ticker}</b> <span className="truncate text-[#6d7a8f]">{s.name}</span>
                    </span>
                    {compareTicker === s.ticker && <Check className="size-4 shrink-0 text-[#245cff]" />}
                  </button>
                ))}
            </div>
            {compareTicker && (
              <Button variant="secondary" size="sm" className="mt-2 w-full" onClick={() => setCompareTicker(null)}>
                Clear comparison
              </Button>
            )}
          </PopoverContent>
        </Popover>
        <Sep />
        <CtlButton active={mine.length > 0} onClick={() => setAlertOpen(true)} className="flex items-center gap-1.5">
          {mine.length > 0 && <BellRing className="size-3.5" />} Alert{mine.length > 0 ? ` · ${mine.length}` : ''}
        </CtlButton>
        <CtlButton active={replay !== null} onClick={startReplay}>
          {replay !== null ? 'Stop' : 'Replay'}
        </CtlButton>
        <Sep />
        <CtlButton active={opts.log} onClick={() => setOpts((o) => ({ ...o, log: !o.log }))} title="Logarithmic price scale">
          Log
        </CtlButton>
        <CtlButton active={opts.auto} onClick={() => setOpts((o) => ({ ...o, auto: !o.auto }))} title="Auto-fit the price axis to the visible candles">
          Auto
        </CtlButton>
      </div>

      {/* OHLC readout */}
      <div className="num flex min-h-[44px] flex-wrap items-center gap-x-4 gap-y-1 border-b border-[#e8edf4] px-4 py-2.5 text-[13.5px]">
        <b className="text-[14px] font-extrabold">{ticker}</b>
        {bar ? (
          <>
            {([['O', bar.o], ['H', bar.h], ['L', bar.l], ['C', bar.c]] as const).map(([k, v]) => (
              <span key={k} className="text-[#6d7a8f]">
                {k} <b className="font-extrabold text-foreground">{fmtPx(v, dp)}</b>
              </span>
            ))}
            {chg !== null && chgPct !== null && (
              <span className="font-semibold" style={{ color: chg >= 0 ? UP : DOWN }}>
                {chg >= 0 ? '+' : '−'}
                {fmtPx(Math.abs(chg), dp)} ({chg >= 0 ? '+' : '−'}
                {Math.abs(chgPct).toFixed(2)}%)
              </span>
            )}
            <span className="text-[#6d7a8f]">
              Vol <b className="font-extrabold text-foreground">{fmtVol(bar.v)}</b>
            </span>
            <span className="text-[#6d7a8f]">{bar.t}</span>
            {bar.carried && <span className="rounded-md bg-[#f1f4f9] px-2 py-0.5 text-[11.5px] font-semibold text-[#6d7a8f]">No new price: previous close carried</span>}
            {bar.derived && <span className="rounded-md bg-[#f1f4f9] px-2 py-0.5 text-[11.5px] font-semibold text-[#6d7a8f]" data-testid="c2c-badge">Close-to-close: open is the previous close</span>}
          </>
        ) : (
          <span className="text-[#6d7a8f]">{q.isLoading ? 'Loading price history…' : 'No price history for this security yet.'}</span>
        )}
        {replay !== null && <span className="rounded-md bg-[#eef3ff] px-2 py-0.5 text-[12px] font-bold text-[#2052dc]">Replaying {replay}/{candles.length}</span>}
      </div>

      {/* thin history: say what is going on instead of leaving a near-empty chart unexplained */}
      {thin && (
        <div className="mx-4 mt-3 rounded-[10px] border border-[#dbe6fb] bg-[#f5f8ff] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#44516b]" data-testid="thin-history">
          <b className="text-foreground">History builds one trading day at a time.</b> {shownBars} trading day{shownBars === 1 ? '' : 's'} shown{q.data?.firstBar ? ` since ${formatDate(q.data.firstBar)}` : ''}
          {carriedBars > 0 ? ` (${storedBars} with an exchange price, the other ${carriedBars} carry the previous close, drawn muted)` : ''}: the exchange feeds publish today's prices, not an archive. Candles widen through the day as new price readings arrive, and the 20-day average line appears once 20 trading days are shown ({Math.max(0, 20 - shownBars)} to go).
        </div>
      )}

      {/* chart */}
      <div className="relative px-2 pt-1">
        {q.isLoading ? (
          <Skeleton className="m-3 h-[500px]" />
        ) : q.error ? (
          <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
        ) : candles.length === 0 ? (
          <div className="grid h-[400px] place-items-center text-[13px] text-muted-foreground">This security has no last price yet, so no chart can be drawn.</div>
        ) : (
          <>
            <CandleChart
              candles={candles}
              visibleCount={replay ?? undefined}
              options={opts}
              currency={q.data?.currency ?? security.currency}
              range={range}
              compare={compare}
              alerts={alertLines}
              onHover={setHoverIdx}
              onToggleIndicator={(k) => setOpts((o) => ({ ...o, [k]: !o[k] }))}
            />
            <div className="pointer-events-none absolute bottom-[6px] left-5 flex gap-1.5">
              <button type="button" onClick={() => setOpts((o) => ({ ...o, type: o.type === 'candles' ? 'line' : 'candles' }))} className="pointer-events-auto h-[30px] rounded-[9px] border border-[#e1e7f0] bg-white px-3 text-[12.5px] font-bold hover:bg-[#f4f6fa]">
                {opts.type === 'candles' ? 'Candles' : 'Line'}
              </button>
              <button type="button" onClick={() => setOpts((o) => ({ ...o, log: !o.log }))} className="pointer-events-auto h-[30px] rounded-[9px] border border-[#e1e7f0] bg-white px-3 text-[12.5px] font-bold hover:bg-[#f4f6fa]">
                {opts.log ? 'Log' : 'Linear'}
              </button>
            </div>
          </>
        )}
      </div>

      {/* range + footnote */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8edf4] px-4 py-3">
        <OsSegmented value={range} onChange={setRange} options={RANGES} />
        <div className="flex items-center gap-2 text-[12px] text-[#6d7a8f]">
          <IndicativeTag />
          Indicative chart. Production would use a licensed ZSE/VFEX/broker feed.
          {candles.some((c) => c.derived) && <span data-testid="c2c-note"> Days without a stored intraday range are drawn close-to-close (previous close to that day&apos;s close).</span>}
        </div>
      </div>

      <AlertDialog open={alertOpen} onOpenChange={setAlertOpen} security={security} alertsApi={alertsApi} />
    </div>
  );
}

function AlertDialog({ open, onOpenChange, security, alertsApi }: { open: boolean; onOpenChange: (o: boolean) => void; security: MarketSecurity; alertsApi: AlertsApi }) {
  const last = Number(security.lastPrice);
  const [direction, setDirection] = React.useState<'above' | 'below'>('above');
  const [price, setPrice] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (open) {
      setDirection('above');
      setPrice(last > 0 ? String(Number((last * 1.05).toPrecision(4))) : '');
      setError(null);
    }
  }, [open, last]);
  const mine = alertsApi.alerts.filter((a) => a.ticker === security.ticker);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const p = Number(price);
    if (!Number.isFinite(p) || p <= 0) return setError('Enter a price above zero.');
    setError(null);
    alertsApi
      .add({ securityId: security.id, direction, price: p })
      .then(() => {
        toast.success(`Alert set: ${security.ticker} ${direction} ${fmtPx(p)}`, { description: 'Saved to your account. You are notified in the bell and on this page once the price is reached. No email or SMS is sent.' });
        onOpenChange(false);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'The alert could not be saved. Try again.'));
  };

  const removeAlert = (id: string) => {
    alertsApi.remove(id).catch((err) => toast.error(err instanceof ApiError ? err.message : 'The alert could not be removed. Try again.'));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`Price alert · ${security.ticker}`} description="Alerts are saved to your account and checked against the latest price whenever Orders & Execution loads. You get a notification when one is reached. They are not shared with other users." size="sm">
        <form onSubmit={submit} noValidate className="space-y-4">
          <div>
            <div className="os-label mb-2">Notify me when the price is</div>
            <OsSegmented
              value={direction}
              onChange={setDirection}
              options={[
                { value: 'above', label: 'At or above' },
                { value: 'below', label: 'At or below' },
              ]}
            />
          </div>
          <div>
            <label className="os-label mb-2 block" htmlFor="alert-price">
              Price ({security.currency})
            </label>
            <Input id="alert-price" type="number" step="any" min="0" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className="num h-10 text-[14px]" aria-invalid={!!error} />
            <p className="mt-1.5 text-[12px] text-[#6d7a8f]">Last price {fmtPx(last)}. A dashed amber line is drawn on the chart.</p>
            {error && <p role="alert" className="mt-1.5 text-[12px] font-semibold text-danger">{error}</p>}
          </div>
          {mine.length > 0 && (
            <div>
              <div className="os-label mb-2">Your alerts on {security.ticker}</div>
              <ul className="divide-y divide-[#eceff4] rounded-[10px] border border-[#e1e7f0]">
                {mine.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
                    <span>
                      <b className="num">{a.direction === 'above' ? 'At or above' : 'At or below'} {fmtPx(a.price)}</b>
                      {a.triggeredAt && <span className="ml-2 text-[12px] text-[#6d7a8f]">reached</span>}
                    </span>
                    <button type="button" aria-label="Remove alert" disabled={alertsApi.removing} onClick={() => removeAlert(a.id)} className="grid size-7 place-items-center rounded-md text-[#6d7a8f] hover:bg-[#f4f6fa] hover:text-danger">
                      <Trash2 className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button type="submit" variant="primary" loading={alertsApi.adding}>
              Set alert
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
