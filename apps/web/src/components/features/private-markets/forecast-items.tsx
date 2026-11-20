'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react';
import { FORECAST_INFLOW, FORECAST_KINDS, FORECAST_KIND_LABELS, FORECAST_SCENARIOS, FORECAST_SCENARIO_LABELS, FORECAST_STATUS_LABELS, P, formatDate, forecastItemSchema, type ForecastKind, type ForecastScenario } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button, IconButton } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';
import { CurrencyField, DateField, FormSection, FullWidth, PercentField, SelectField, TextField } from '@/components/form/fields';
import { todayIso } from '@/components/features/portfolios/form-utils';
import { OsButton, OsCard, OsCardHeader, OsSegmented, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { usdM } from './format';
import { PM_INVALIDATE, PM_KEYS, scenarioKey, type PmForecastItem, type PmOverview, type Scenario } from './types';

type ScenarioFilter = 'ALL' | ForecastScenario;
type StatusFilter = 'OPEN' | 'ALL';

const STATUS_TONE: Record<string, ChipTone> = { FORECAST: 'blue', ISSUED: 'green', REALISED: 'green', CANCELLED: 'grey' };
const NO_FUND = '__firm__';

interface Values {
  fundId: string;
  kind: ForecastKind | '';
  scenario: ForecastScenario;
  expectedDate: string;
  amount: number | undefined;
  probabilityPct: number | undefined;
  label: string;
}

const blank = (scenario: ForecastScenario): Values => ({ fundId: NO_FUND, kind: '', scenario, expectedDate: todayIso(), amount: undefined, probabilityPct: 100, label: '' });
const fromItem = (i: PmForecastItem): Values => ({ fundId: i.fundId ?? NO_FUND, kind: i.kind, scenario: i.scenario, expectedDate: i.expectedDate, amount: Number(i.amount), probabilityPct: Math.round(i.probability * 10000) / 100, label: i.label ?? '' });
const alias = (path: string) => (path === 'probability' ? 'probabilityPct' : path);

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const k of PM_INVALIDATE) void qc.invalidateQueries({ queryKey: k });
  };
}

/** Forecast cash events editor: every item feeds the liquidity cover, the monthly plan and the risk page. */
export function ForecastItemsCard({ data, scenario }: { data: PmOverview | undefined; scenario: Scenario }) {
  const can = useCan();
  const canManage = can(P.PRIVATEMARKETS_MANAGE);
  const invalidate = useInvalidate();
  const [sf, setSf] = React.useState<ScenarioFilter>('ALL');
  const [stf, setStf] = React.useState<StatusFilter>('OPEN');
  const [editing, setEditing] = React.useState<PmForecastItem | 'new' | null>(null);
  const [removing, setRemoving] = React.useState<PmForecastItem | null>(null);

  const q = useQuery({ queryKey: PM_KEYS.forecastItems, queryFn: async () => (await api<{ data: PmForecastItem[] }>('/private-markets/forecast-items')).data, staleTime: 15_000 });
  const rows = (q.data ?? []).filter((r) => (sf === 'ALL' || r.scenario === sf) && (stf === 'ALL' || r.status === 'FORECAST'));

  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api<PmForecastItem>(`/private-markets/forecast-items/${id}`, { method: 'PATCH', body }),
    onSuccess: (r) => {
      toast.success(r.status === 'CANCELLED' ? 'Forecast item cancelled' : 'Forecast item updated', { description: 'The liquidity forecast and cover use it from now on.' });
      invalidate();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'The item could not be updated.'),
  });

  const th = 'whitespace-nowrap border-b border-[#e3e9f1] bg-[#f9fbfd] px-4 py-3 text-left text-[12px] font-bold uppercase tracking-[0.06em] text-[#2e3a4d]';
  const td = 'border-b border-[#eef1f6] px-4 py-3 text-[13.5px]';

  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader
        eyebrow="Cash planning"
        title="Forecast items"
        description="Expected calls, distributions and fees. Base items are flexed by the scenario multipliers; items tagged Downside or Upside are used as entered in that scenario only. Each item is weighted by its probability."
        actions={
          canManage ? (
            <OsButton tone="primary" onClick={() => setEditing('new')}>
              <Plus /> Add item
            </OsButton>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#eef1f6] px-[22px] py-3">
        <OsSegmented<ScenarioFilter> value={sf} onChange={setSf} options={[{ value: 'ALL', label: 'All scenarios' }, ...FORECAST_SCENARIOS.map((s) => ({ value: s, label: FORECAST_SCENARIO_LABELS[s] }))]} />
        <OsSegmented<StatusFilter> value={stf} onChange={setStf} options={[{ value: 'OPEN', label: 'Open' }, { value: 'ALL', label: 'All statuses' }]} />
      </div>
      <div className="nx-scroll overflow-x-auto border-t border-[#eef1f6]">
        {q.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : q.isError ? (
          <p className="px-6 py-8 text-center text-[13px] text-danger">{(q.error as Error).message}</p>
        ) : (
          <table className="w-full min-w-[860px] border-collapse">
            <thead>
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Investment</th>
                <th className={th}>Type</th>
                <th className={th}>Scenario</th>
                <th className={cn(th, 'text-right')}>Amount</th>
                <th className={cn(th, 'text-right')}>Probability</th>
                <th className={th}>Status</th>
                {canManage && <th className={cn(th, 'text-right')}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const inflow = FORECAST_INFLOW[r.kind];
                const locked = r.status === 'ISSUED' || r.status === 'REALISED';
                const past = r.status === 'FORECAST' && r.expectedDate < todayIso();
                return (
                  <tr key={r.id} className={cn(r.status === 'CANCELLED' && 'text-muted-foreground')}>
                    <td className={cn(td, 'num whitespace-nowrap')}>
                      {formatDate(r.expectedDate)}
                      {past && <div className="text-[11.5px] font-semibold text-[#b4730a]">past date: counts as due today</div>}
                    </td>
                    <td className={td}>
                      <div className="font-bold">{r.fundName ?? 'Firm-level'}</div>
                      {r.label && <div className="max-w-[280px] truncate text-[12px] text-[#6d7a8f]" title={r.label}>{r.label}</div>}
                    </td>
                    <td className={td}>{FORECAST_KIND_LABELS[r.kind]}</td>
                    <td className={td}>{FORECAST_SCENARIO_LABELS[r.scenario]}</td>
                    <td className={cn(td, 'num text-right font-bold', inflow ? 'text-[#087f5b]' : '')}>{usdM(Number(r.amount) * (inflow ? 1 : -1), r.currency, { signed: true })}</td>
                    <td className={cn(td, 'num text-right')}>{Math.round(r.probability * 100)}%</td>
                    <td className={td}>
                      <StatusChip tone={STATUS_TONE[r.status] ?? 'grey'} className="h-[24px] text-[12px]">
                        {FORECAST_STATUS_LABELS[r.status]}
                      </StatusChip>
                    </td>
                    {canManage && (
                      <td className={cn(td, 'text-right')}>
                        {!locked && (
                          <div className="inline-flex items-center gap-1">
                            {r.status === 'FORECAST' && (
                              <IconButton label="Edit item" size="icon-sm" onClick={() => setEditing(r)}>
                                <Pencil />
                              </IconButton>
                            )}
                            {r.status === 'FORECAST' ? (
                              <IconButton label="Cancel item" size="icon-sm" disabled={patch.isPending} onClick={() => patch.mutate({ id: r.id, body: { status: 'CANCELLED' } })}>
                                <X />
                              </IconButton>
                            ) : (
                              <IconButton label="Reinstate item" size="icon-sm" disabled={patch.isPending} onClick={() => patch.mutate({ id: r.id, body: { status: 'FORECAST' } })}>
                                <Undo2 />
                              </IconButton>
                            )}
                            <IconButton label="Delete item" size="icon-sm" onClick={() => setRemoving(r)}>
                              <Trash2 />
                            </IconButton>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={canManage ? 8 : 7} className="px-6 py-10 text-center text-[13px] text-muted-foreground">
                    {(q.data ?? []).length ? 'No items match these filters.' : 'No forecast items yet. Add the calls and distributions you expect, or create an investment to generate its call schedule.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
      <p className="border-t border-[#eef1f6] px-[22px] py-3 text-[12.5px] leading-snug text-[#6d7a8f]">
        Only USD items are counted. Issued capital-call notices are real records and are counted as entered; an item should be cancelled once its call has been issued, so the same cash is not counted twice.
      </p>

      <ItemDialog item={editing} defaultScenario={scenarioKey(scenario)} funds={(data?.inventory.real ?? []).map((f) => ({ id: f.key, label: `${f.ref} · ${f.name}` }))} onClose={() => setEditing(null)} onSaved={invalidate} />
      <DeleteDialog item={removing} onClose={() => setRemoving(null)} onDeleted={invalidate} />
    </OsCard>
  );
}

function ItemDialog({ item, defaultScenario, funds, onClose, onSaved }: { item: PmForecastItem | 'new' | null; defaultScenario: ForecastScenario; funds: Array<{ id: string; label: string }>; onClose: () => void; onSaved: () => void }) {
  const open = item !== null;
  const editing = item && item !== 'new' ? item : null;
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<Values>({ defaultValues: blank(defaultScenario) });
  React.useEffect(() => {
    if (!open) return;
    form.reset(editing ? fromItem(editing) : blank(defaultScenario));
    setServerError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  const save = useMutation({
    mutationFn: (body: unknown) => (editing ? api<PmForecastItem>(`/private-markets/forecast-items/${editing.id}`, { method: 'PATCH', body }) : api<PmForecastItem>('/private-markets/forecast-items', { method: 'POST', body })),
    onSuccess: () => {
      toast.success(editing ? 'Forecast item updated' : 'Forecast item added', { description: 'The liquidity forecast and cover use it from now on.' });
      onSaved();
      onClose();
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The item could not be saved. Try again.';
      if (err instanceof ApiError && err.errors) for (const [path, message] of Object.entries(err.errors)) if (path !== '_') form.setError(alias(path) as never, { type: 'server', message });
      setServerError(msg);
    },
  });

  const onSubmit = (v: Values) => {
    setServerError(null);
    const payload = {
      fundId: v.fundId === NO_FUND ? undefined : v.fundId,
      kind: v.kind || undefined,
      scenario: v.scenario,
      expectedDate: v.expectedDate,
      amount: v.amount,
      probability: typeof v.probabilityPct === 'number' ? v.probabilityPct / 100 : undefined,
      label: v.label.trim() || undefined,
    };
    const parsed = forecastItemSchema.safeParse(payload);
    if (!parsed.success) {
      const seen = new Set<string>();
      for (const i of parsed.error.issues) {
        const p = alias(String(i.path[0] ?? ''));
        if (p && !seen.has(p)) {
          seen.add(p);
          form.setError(p as never, { type: 'validate', message: i.message });
        }
      }
      return;
    }
    // the investment is fixed once an item exists (the update schema cannot clear it); every other field is sent
    const { fundId: _fixed, ...rest } = parsed.data;
    save.mutate(editing ? rest : parsed.data);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={editing ? 'Edit forecast item' : 'Add forecast item'} description="Probability weights the amount; calls, fees and other outflows reduce liquidity and distributions are shown as inflows (not counted in the cover)." size="md">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            <FormSection columns={2}>
              <FullWidth>
                <SelectField<Values> name="fundId" label="Investment" disabled={!!editing} help={editing ? 'Fixed once the item exists. Cancel it and add a new one to move it.' : undefined} options={[{ value: NO_FUND, label: 'Firm-level (not tied to an investment)' }, ...funds.map((f) => ({ value: f.id, label: f.label }))]} />
              </FullWidth>
              <SelectField<Values> name="kind" label="Type" required placeholder="Select a type" options={FORECAST_KINDS.map((k) => ({ value: k, label: FORECAST_KIND_LABELS[k] }))} />
              <SelectField<Values> name="scenario" label="Scenario" required options={FORECAST_SCENARIOS.map((s) => ({ value: s, label: FORECAST_SCENARIO_LABELS[s] }))} help="Base items apply to every scenario." />
              <DateField<Values> name="expectedDate" label="Expected date" required fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 10} />
              <CurrencyField<Values> name="amount" label="Amount" required help="USD." />
              <PercentField<Values> name="probabilityPct" label="Probability" required decimals={0} help="0 to 100. A 70% item counts for 70% of its amount." />
              <FullWidth>
                <TextField<Values> name="label" label="Note" optional placeholder="e.g. Capex draw, sponsor to confirm" />
              </FullWidth>
            </FormSection>
            {serverError && (
              <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
                <CircleAlert className="mt-px size-4 shrink-0" />
                <span>{serverError}</span>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={save.isPending}>
                {editing ? 'Save changes' : 'Add item'}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ item, onClose, onDeleted }: { item: PmForecastItem | null; onClose: () => void; onDeleted: () => void }) {
  const del = useMutation({
    mutationFn: (id: string) => api(`/private-markets/forecast-items/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Forecast item deleted');
      onDeleted();
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'The item could not be deleted.'),
  });
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Delete forecast item" description="The deletion is recorded in the audit trail. Cancel the item instead if you may want it back." size="sm">
        <p className="text-[13px] leading-relaxed text-ink-2">
          {item ? `${FORECAST_KIND_LABELS[item.kind]} of ${usdM(Number(item.amount), item.currency)} on ${formatDate(item.expectedDate)}${item.fundName ? ` for ${item.fundName}` : ''} will be removed from the forecast.` : ''}
        </p>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="primary" loading={del.isPending} onClick={() => item && del.mutate(item.id)}>
            Delete item
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
