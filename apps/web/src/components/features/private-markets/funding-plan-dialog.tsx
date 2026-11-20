'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { CircleAlert, Pencil, Plus, Trash2 } from 'lucide-react';
import { LIQUIDITY_SOURCE_KINDS, LIQUIDITY_SOURCE_LABELS, P, formatDate, liquiditySourceSchema, type LiquiditySourceKind } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button, IconButton } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Skeleton, Switch } from '@/components/ui/controls';
import { CurrencyField, DateField, FormSection, FullWidth, SelectField, TextField } from '@/components/form/fields';
import { todayIso } from '@/components/features/portfolios/form-utils';
import { OsButton } from '@/components/os/os-ui';
import { usdM } from './format';
import { PM_INVALIDATE, PM_KEYS, type PmLiquiditySource, type PmOverview } from './types';

type FormIn = z.input<typeof liquiditySourceSchema>;
type FormOut = z.output<typeof liquiditySourceSchema>;

const KIND_HELP: Record<LiquiditySourceKind, string> = {
  CASH: 'Adds to available liquidity.',
  TBILL_MMF: 'Adds to available liquidity (same-day paper).',
  COMMITTED_LINE: 'Adds to available liquidity (an undrawn committed facility).',
  RESERVED: 'Held back for settlement or margin: subtracts from available liquidity.',
};

const blank = (): FormIn => ({ kind: 'CASH', name: '', amount: undefined as unknown as number, currency: 'USD', asOf: todayIso(), note: '', isActive: true });
const fromRow = (r: PmLiquiditySource): FormIn => ({ kind: r.kind, name: r.name, amount: Number(r.amount), currency: r.currency as FormIn['currency'], asOf: r.asOf, note: r.note ?? '', isActive: r.isActive });

/** Funding plan: edits the LiquiditySource rows the liquidity engine adds (cash, T-bills / money-market, committed line) or subtracts (reserved). */
export function FundingPlanDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (o: boolean) => void; data: PmOverview | undefined }) {
  const can = useCan();
  const canManage = can(P.PRIVATEMARKETS_MANAGE);
  const qc = useQueryClient();
  const [editing, setEditing] = React.useState<PmLiquiditySource | 'new' | null>(null);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(liquiditySourceSchema), defaultValues: blank() });
  const list = useQuery({ queryKey: PM_KEYS.sources, queryFn: async () => (await api<{ data: PmLiquiditySource[] }>('/private-markets/liquidity-sources')).data, enabled: open, staleTime: 15_000 });

  React.useEffect(() => {
    if (!open) setEditing(null);
  }, [open]);
  React.useEffect(() => {
    if (editing === null) return;
    form.reset(editing === 'new' ? blank() : fromRow(editing));
    setServerError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing === 'new' ? 'new' : editing?.id]);

  const invalidate = () => {
    for (const k of PM_INVALIDATE) void qc.invalidateQueries({ queryKey: k });
  };
  const err = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

  const save = useMutation({
    mutationFn: (body: FormOut) => (editing && editing !== 'new' ? api<PmLiquiditySource>(`/private-markets/liquidity-sources/${editing.id}`, { method: 'PATCH', body }) : api<PmLiquiditySource>('/private-markets/liquidity-sources', { method: 'POST', body })),
    onSuccess: () => {
      toast.success(editing === 'new' ? 'Funding source added' : 'Funding source updated', { description: 'The liquidity cover and forecast use it from now on.' });
      invalidate();
      setEditing(null);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.errors) for (const [path, message] of Object.entries(e.errors)) if (path !== '_') form.setError(path as never, { type: 'server', message });
      setServerError(err(e, 'The source could not be saved. Try again.'));
    },
  });
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => api(`/private-markets/liquidity-sources/${id}`, { method: 'PATCH', body: { isActive } }),
    onSuccess: invalidate,
    onError: (e) => toast.error(err(e, 'The source could not be updated.')),
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/private-markets/liquidity-sources/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Funding source deleted');
      invalidate();
    },
    onError: (e) => toast.error(err(e, 'The source could not be deleted.')),
  });

  const L = data?.liquidity;
  const rows = list.data ?? [];
  const th = 'h-8 whitespace-nowrap border-b border-border px-3 text-left text-[10.5px] font-bold uppercase tracking-[0.07em] text-ink-3';
  const td = 'px-3 py-2.5 text-[13px]';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Funding plan" description="The firm's own liquidity resources, added to portfolio cash and liquid fixed income in the 30-day cover. Nothing here moves money: it records what is available." size="xl">
        <dl className="grid gap-px overflow-hidden rounded-lg border border-border-soft bg-border-soft text-[12.5px] sm:grid-cols-4">
          <Stat label="30-day cover" value={L?.cover30 == null ? '—' : `${L.cover30.toFixed(2)}×`} hint={data ? `house floor ${data.forecast.minCover.toFixed(2)}×` : undefined} />
          <Stat label="Resources" value={L ? usdM(L.resources.total) : '—'} hint="net of reserved" />
          <Stat label="Next 30 days out" value={L ? usdM(L.outflows30.total) : '—'} hint={L ? `${usdM(L.outflows30.issuedCalls + L.outflows30.forecastCalls)} calls · ${usdM(L.outflows30.baseline)} baseline` : undefined} />
          <Stat label="Inflows in 30 days" value={L ? usdM(L.inflows30) : '—'} hint="shown, not counted" />
        </dl>
        {L && (
          <p className="mt-3 text-[12px] leading-relaxed text-muted-foreground">
            {L.basis} Portfolio cash {usdM(L.resources.bookCash)} and liquid fixed income {usdM(L.resources.bookFixedLiquid)} come from confirmed holdings; the sources below add {usdM(L.resources.houseCash + L.resources.tbillMmf + L.resources.committedLine)} and reserve {usdM(L.resources.reserved)}.
          </p>
        )}

        <div className="mt-5 flex items-center justify-between gap-3">
          <div className="eyebrow">Funding sources</div>
          {canManage && editing === null && (
            <OsButton tone="secondary" onClick={() => setEditing('new')}>
              <Plus /> Add source
            </OsButton>
          )}
        </div>
        <div className="nx-scroll mt-1.5 overflow-x-auto rounded-lg border border-border">
          {list.isLoading ? (
            <Skeleton className="m-3 h-24" />
          ) : list.isError ? (
            <p className="px-4 py-6 text-center text-[12.5px] text-danger">{(list.error as Error).message}</p>
          ) : (
            <table className="w-full min-w-[640px] border-collapse">
              <thead className="bg-surface-2">
                <tr>
                  <th className={th}>Source</th>
                  <th className={th}>Type</th>
                  <th className={cn(th, 'text-right')}>Amount</th>
                  <th className={th}>As of</th>
                  <th className={th}>Counted</th>
                  {canManage && <th className={cn(th, 'text-right')} />}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={cn('border-b border-border-soft last:border-b-0', !r.isActive && 'text-muted-foreground')}>
                    <td className={td}>
                      <div className="font-semibold">{r.name}</div>
                      {r.note && <div className="text-[11.5px] text-muted-foreground">{r.note}</div>}
                    </td>
                    <td className={td}>{LIQUIDITY_SOURCE_LABELS[r.kind]}</td>
                    <td className={cn(td, 'num text-right font-bold')}>
                      {r.kind === 'RESERVED' ? '−' : ''}
                      {usdM(Number(r.amount), r.currency)}
                      {r.currency !== 'USD' && <div className="text-[11px] font-semibold text-[#b4730a]">not counted (non-USD)</div>}
                    </td>
                    <td className={cn(td, 'num')}>{formatDate(r.asOf)}</td>
                    <td className={td}>
                      <Switch checked={r.isActive} disabled={!canManage || toggle.isPending} onCheckedChange={(v) => toggle.mutate({ id: r.id, isActive: v })} aria-label={`Count ${r.name}`} />
                    </td>
                    {canManage && (
                      <td className={cn(td, 'text-right')}>
                        <div className="inline-flex items-center gap-1">
                          <IconButton label="Edit source" size="icon-sm" onClick={() => setEditing(r)}>
                            <Pencil />
                          </IconButton>
                          <IconButton label="Delete source" size="icon-sm" disabled={del.isPending} onClick={() => del.mutate(r.id)}>
                            <Trash2 />
                          </IconButton>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={canManage ? 6 : 5} className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">
                      No funding sources recorded. The cover currently uses portfolio cash and liquid fixed income only.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {editing !== null && canManage && (
          <FormProvider {...form}>
            <form
              onSubmit={form.handleSubmit((v) => {
                setServerError(null);
                save.mutate(v);
              })}
              noValidate
              className="mt-5 rounded-lg border border-border-soft bg-surface-2 p-4"
            >
              <div className="mb-3 text-[13px] font-semibold">{editing === 'new' ? 'Add funding source' : 'Edit funding source'}</div>
              <FormSection columns={2}>
                <SelectField<FormIn> name="kind" label="Type" required options={LIQUIDITY_SOURCE_KINDS.map((k) => ({ value: k, label: LIQUIDITY_SOURCE_LABELS[k] }))} help={KIND_HELP[form.watch('kind')]} />
                <TextField<FormIn> name="name" label="Name" required placeholder="e.g. Committed bank line" />
                <CurrencyField<FormIn> name="amount" label="Amount" required help="USD. Non-USD sources are kept but not counted." />
                <DateField<FormIn> name="asOf" label="As of" required fromYear={new Date().getFullYear() - 2} toYear={new Date().getFullYear() + 1} />
                <FullWidth>
                  <TextField<FormIn> name="note" label="Note" optional />
                </FullWidth>
              </FormSection>
              {serverError && (
                <div role="alert" className="mt-3 flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
                  <CircleAlert className="mt-px size-4 shrink-0" />
                  <span>{serverError}</span>
                </div>
              )}
              <div className="mt-4 flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" loading={save.isPending}>
                  {editing === 'new' ? 'Add source' : 'Save changes'}
                </Button>
              </div>
            </form>
          </FormProvider>
        )}

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-surface px-3.5 py-3">
      <dt className="eyebrow">{label}</dt>
      <dd className="num mt-1 text-[16px] font-semibold">{value}</dd>
      {hint && <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}
