'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { formatDate, formatMoney, formatPrice, revalueSchema } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/controls';
import { portfolioOptionLabel, type PortfolioOption } from '@/components/features/portfolios/types';
import type { RevalueResult } from './types';

const ALL = '__all__';
const todayIso = () => new Date().toISOString().slice(0, 10);

const signed = (v: string) => {
  const n = Number(v);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatMoney(Math.abs(n), 'USD')}`;
};

function Tile({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'up' | 'down' }) {
  return (
    <div className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3">
      <div className="os-label text-[11px]">{label}</div>
      <div className={cn('num mt-1.5 text-[20px] font-extrabold tracking-[-0.02em]', tone === 'up' && 'text-success', tone === 'down' && 'text-danger')}>{value}</div>
      {sub && <div className="mt-1 text-[12px] text-[#6d7a8f]">{sub}</div>}
    </div>
  );
}

/** Re-mark holdings to the latest stored close, previewing the NAV change first (dry run), then applying it in one transaction. */
export function RevalueDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [scope, setScope] = React.useState(ALL);
  const [asOf, setAsOf] = React.useState('');
  const [preview, setPreview] = React.useState<RevalueResult | null>(null);
  const [applied, setApplied] = React.useState<RevalueResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const portfolios = useQuery({ queryKey: ['portfolio-options'], queryFn: () => api<PortfolioOption[]>('/portfolios/options'), staleTime: 60_000, enabled: open });

  React.useEffect(() => {
    if (!open) return;
    setScope(ALL);
    setAsOf('');
    setPreview(null);
    setApplied(null);
    setError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const body = (dryRun: boolean) => ({ dryRun, ...(scope !== ALL ? { portfolioId: scope } : {}), ...(asOf ? { asOf } : {}) });

  const run = useMutation({
    mutationFn: (dryRun: boolean) => {
      const parsed = revalueSchema.safeParse(body(dryRun));
      if (!parsed.success) throw new ApiError(parsed.error.issues[0]?.message ?? 'Check the date', 400);
      return api<RevalueResult>('/market-data/revalue', { method: 'POST', body: parsed.data, ...(dryRun ? {} : { idempotencyKey: key.get() }) });
    },
    onSuccess: (r, dryRun) => {
      setError(null);
      if (dryRun) setPreview(r);
      else {
        setApplied(r);
        key.reset();
        toast.success(`${r.holdingsChanged} holding${r.holdingsChanged === 1 ? '' : 's'} revalued`, { description: `NAV change ${signed(r.navDelta)} across ${r.portfolios.length} portfolio${r.portfolios.length === 1 ? '' : 's'}.` });
        void qc.invalidateQueries();
      }
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'The revaluation could not be completed. Nothing was changed. Try again.'),
  });

  const result = applied ?? preview;
  // a portfolio in setup holds nothing and is not tradable: never offered for a revaluation
  const options = (portfolios.data ?? []).filter((p) => p.status !== 'CLOSED' && p.status !== 'SETUP');
  const delta = result ? Number(result.navDelta) : 0;
  const skippedTotal = result ? result.skipped.cash + result.skipped.currencyMismatch + result.skipped.noPrice + result.skipped.changedConcurrently : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="xl"
        title="Revalue holdings"
        description="Re-mark holdings to the latest stored close on or before the chosen date, then refresh today's NAV point. Cash lines, other-currency holdings and securities without a price are left alone."
      >
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
          <div className="grid gap-1.5">
            <Label>Portfolio</Label>
            <Select
              value={scope}
              onValueChange={(v) => {
                setScope(v);
                setPreview(null);
              }}
              disabled={!!applied}
            >
              <SelectTrigger aria-label="Portfolio">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All open portfolios</SelectItem>
                {options.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {portfolioOptionLabel(p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="revalue-asof">Value as of</Label>
            <Input
              id="revalue-asof"
              type="date"
              value={asOf}
              max={todayIso()}
              onChange={(e) => {
                setAsOf(e.target.value);
                setPreview(null);
              }}
              disabled={!!applied}
            />
            <span className="text-[11px] text-[#6d7a8f]">Empty = latest available close</span>
          </div>
        </div>

        {error && (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
            <CircleAlert className="mt-px size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div className="mt-4 space-y-3" aria-live="polite">
            <div className={cn('flex items-start gap-2 rounded-md border px-3 py-2.5 text-[12.5px]', applied ? 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]' : 'border-[#c9d9ff] bg-[#eef3ff] text-[#2052dc]')}>
              <CircleCheck className="mt-px size-4 shrink-0" />
              <span>
                {applied
                  ? `Applied as of ${formatDate(result.asOf)}. Holdings, market values and today's NAV points are updated and the change is in the audit trail.`
                  : result.holdingsChanged
                    ? `Preview as of ${formatDate(result.asOf)}. Nothing has been changed yet.`
                    : `Preview as of ${formatDate(result.asOf)}. Every holding already carries its latest close, so there is nothing to change.`}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="Holdings re-marked" value={result.holdingsChanged} sub={`${result.holdingsRepriced} moved in price · ${result.holdingsUnchanged} already current`} />
              <Tile label="NAV before" value={formatMoney(result.navBefore, 'USD', { decimals: 0 })} sub={`${result.portfolios.length} portfolio${result.portfolios.length === 1 ? '' : 's'} affected`} />
              <Tile label="NAV after" value={formatMoney(result.navAfter, 'USD', { decimals: 0 })} />
              <Tile label="NAV change" value={signed(result.navDelta)} tone={delta > 0 ? 'up' : delta < 0 ? 'down' : undefined} />
            </div>
            {skippedTotal > 0 && (
              <p className="text-[12.5px] text-[#6d7a8f]">
                Left alone: {result.skipped.cash} cash line{result.skipped.cash === 1 ? '' : 's'}
                {result.skipped.currencyMismatch ? `, ${result.skipped.currencyMismatch} in another currency` : ''}
                {result.skipped.noPrice ? `, ${result.skipped.noPrice} with no price on or before ${formatDate(result.asOf)}` : ''}
                {result.skipped.changedConcurrently ? `, ${result.skipped.changedConcurrently} changed while this ran` : ''}.
              </p>
            )}

            {result.portfolios.length > 0 && (
              <div className="overflow-x-auto rounded-[12px] border border-[#e1e7f0]">
                <table className="w-full min-w-[560px] border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[#fbfcfe] text-left">
                      {['Portfolio', 'Holdings', 'NAV before', 'NAV after', 'Change'].map((h, i) => (
                        <th key={h} className={cn('h-10 px-4 text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#4a5568]', i > 0 && 'text-right')}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.portfolios.map((p) => (
                      <tr key={p.id} className="border-t border-[#eceff2]">
                        <td className="px-4 py-2.5">
                          <span className="font-bold">{p.ref}</span> <span className="text-[#5a677c]">{p.name}</span>
                        </td>
                        <td className="num px-4 py-2.5 text-right">{p.holdingsChanged}</td>
                        <td className="num px-4 py-2.5 text-right">{formatMoney(p.navBefore, 'USD', { decimals: 0 })}</td>
                        <td className="num px-4 py-2.5 text-right">{formatMoney(p.navAfter, 'USD', { decimals: 0 })}</td>
                        <td className={cn('num px-4 py-2.5 text-right font-bold', Number(p.delta) > 0 && 'text-success', Number(p.delta) < 0 && 'text-danger')}>{signed(p.delta)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {result.changes.length > 0 && (
              <details className="rounded-[12px] border border-[#e1e7f0]">
                <summary className="cursor-pointer px-4 py-2.5 text-[13px] font-bold">
                  Holding detail{result.changes.length < result.holdingsChanged ? ` (largest ${result.changes.length} of ${result.holdingsChanged})` : ` (${result.changes.length})`}
                </summary>
                <div className="nx-scroll max-h-[260px] overflow-auto border-t border-[#eceff2]">
                  <table className="w-full min-w-[720px] border-collapse text-[12.5px]">
                    <thead>
                      <tr className="bg-[#fbfcfe] text-left">
                        {['Portfolio', 'Security', 'Quantity', 'Old price', 'New price', 'Price date', 'Change'].map((h, i) => (
                          <th key={h} className={cn('h-9 px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]', i > 1 && 'text-right')}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.changes.map((c) => (
                        <tr key={`${c.portfolioRef}-${c.ticker}`} className="border-t border-[#eceff2]">
                          <td className="px-3 py-2 font-semibold">{c.portfolioRef}</td>
                          <td className="px-3 py-2">{c.ticker}</td>
                          <td className="num px-3 py-2 text-right">{Number(c.quantity).toLocaleString('en-US', { maximumFractionDigits: 6 })}</td>
                          <td className="num px-3 py-2 text-right">{formatPrice(c.oldPrice)}</td>
                          <td className="num px-3 py-2 text-right">{formatPrice(c.newPrice)}</td>
                          <td className="num px-3 py-2 text-right">{formatDate(c.priceDate)}</td>
                          <td className={cn('num px-3 py-2 text-right font-bold', Number(c.delta) > 0 && 'text-success', Number(c.delta) < 0 && 'text-danger')}>{signed(c.delta)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {applied ? 'Close' : 'Cancel'}
          </Button>
          {!applied && (
            <>
              <Button type="button" variant="secondary" onClick={() => run.mutate(true)} loading={run.isPending && run.variables === true} disabled={run.isPending}>
                {preview ? 'Refresh preview' : 'Preview'}
              </Button>
              <Button type="button" variant="primary" onClick={() => run.mutate(false)} loading={run.isPending && run.variables === false} disabled={!preview || preview.holdingsChanged === 0 || run.isPending}>
                {preview && preview.holdingsChanged > 0 ? `Apply to ${preview.holdingsChanged} holding${preview.holdingsChanged === 1 ? '' : 's'}` : 'Apply'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
