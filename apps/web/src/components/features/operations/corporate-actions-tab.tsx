'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CORPORATE_ACTION_STATUS_LABELS, CORPORATE_ACTION_TYPES, CORPORATE_ACTION_TYPE_LABELS, CURRENCIES, P, corporateActionSchema, formatDate, formatMoney, type CorporateActionStatus, type CorporateActionType } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useCan } from '@/lib/session';
import { useIdempotencyKey } from '@/lib/idempotency';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { DateField, FormSection, FullWidth, NumberField, SearchableSelectField, SelectField, TextareaField } from '@/components/form/fields';
import { OsButton, OsCard, OsKpiCard, PillTabs, StatusChip, type ChipTone } from '@/components/os/os-ui';
import type { SecurityOption } from '@/components/features/portfolios/types';
import { ErrorBanner, OPS_KEYS, Th, invalidateOps } from './ops-shared';
import type { CorporateActionDetail, CorporateActionList, CorporateActionRow, ProcessResult } from './types';

const STATUS_CHIP: Record<CorporateActionStatus, ChipTone> = { ANNOUNCED: 'blue', PROCESSED: 'green', CANCELLED: 'grey' };
const ENTITLEMENT_CHIP = { PENDING: 'amber', PAID: 'green', CANCELLED: 'grey' } as const;
type View = 'open' | 'processed' | 'cancelled' | 'all';
const VIEW_STATUS: Record<View, string | undefined> = { open: 'ANNOUNCED', processed: 'PROCESSED', cancelled: 'CANCELLED', all: undefined };

/* ═══ Create ══════════════════════════════════════════════════════════════════ */
interface Values {
  securityId: string;
  type: CorporateActionType;
  exDate: string;
  recordDate: string;
  payDate: string;
  ratePerShare: number | undefined;
  currency: (typeof CURRENCIES)[number];
  description: string;
}
const blank = (): Values => ({ securityId: '', type: 'DIVIDEND', exDate: '', recordDate: '', payDate: '', ratePerShare: undefined, currency: 'USD', description: '' });

function CreateActionDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (a: CorporateActionDetail) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<Values>({ defaultValues: blank() });
  const securities = useQuery({ queryKey: ['securities', ''], queryFn: () => api<SecurityOption[]>('/securities'), staleTime: 60_000, enabled: open });
  React.useEffect(() => {
    if (!open) return;
    form.reset(blank());
    setServerError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const type = form.watch('type');
  const securityId = form.watch('securityId');

  // follow the security's currency by default
  React.useEffect(() => {
    const sec = securities.data?.find((s) => s.id === securityId);
    if (sec && (CURRENCIES as readonly string[]).includes(sec.currency)) form.setValue('currency', sec.currency as Values['currency']);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [securityId, securities.data]);

  const create = useMutation({
    mutationFn: (body: unknown) => api<CorporateActionDetail>('/operations/corporate-actions', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (a) => {
      toast.success(`${a.ref} created`, { description: a.type === 'DIVIDEND' ? `${a.entitlements.count} portfolio${a.entitlements.count === 1 ? '' : 's'} entitled, ${formatMoney(a.entitlements.total, a.currency)} in total (from current holdings).` : 'Tracked only: no entitlement is calculated for this type.' });
      key.reset();
      invalidateOps(qc);
      onOpenChange(false);
      onCreated(a);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The action could not be saved. Try again.';
      const mapped = applyFieldErrors(err, ((name: string, e: { type: string; message: string }) => form.setError(name as never, e)) as never);
      setServerError(msg);
      if (!mapped) toast.error(msg);
    },
  });

  const onSubmit = (v: Values) => {
    setServerError(null);
    const parsed = corporateActionSchema.safeParse({
      securityId: v.securityId,
      type: v.type,
      exDate: v.exDate || undefined,
      recordDate: v.recordDate || undefined,
      payDate: v.payDate || undefined,
      ratePerShare: v.type === 'DIVIDEND' ? v.ratePerShare : undefined,
      currency: v.currency,
      description: v.description.trim() || undefined,
    });
    if (!parsed.success) {
      const seen = new Set<string>();
      for (const i of parsed.error.issues) {
        const p = String(i.path[0] ?? '');
        if (p && !seen.has(p)) {
          seen.add(p);
          form.setError(p as never, { type: 'validate', message: i.message });
        }
      }
      return;
    }
    create.mutate(parsed.data);
  };

  const dividend = type === 'DIVIDEND';
  const options = (securities.data ?? []).filter((s) => s.assetClass !== 'CASH').map((s) => ({ value: s.id, label: `${s.ticker} · ${s.name}`, hint: s.exchange ?? undefined }));
  const year = new Date().getFullYear();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New corporate action" description="Record an announced action. A dividend works out what each portfolio is owed from its current holding of the security; other types are tracked for visibility only." size="lg">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            <FormSection columns={2}>
              <FullWidth>
                <SearchableSelectField<Values> name="securityId" label="Security" required placeholder="Select a security" searchPlaceholder="Search securities…" loading={securities.isLoading} options={options} />
              </FullWidth>
              <SelectField<Values> name="type" label="Type" required options={CORPORATE_ACTION_TYPES.map((t) => ({ value: t, label: CORPORATE_ACTION_TYPE_LABELS[t] }))} />
              <SelectField<Values> name="currency" label="Currency" required options={CURRENCIES.map((c) => ({ value: c, label: c }))} />
              {dividend && <NumberField<Values> name="ratePerShare" label="Dividend per share" required decimals={6} help="Cash per share, in the currency above." />}
              <DateField<Values> name="exDate" label="Ex-dividend date" optional fromYear={year - 1} toYear={year + 3} />
              <DateField<Values> name="recordDate" label="Record date" required={dividend} optional={!dividend} fromYear={year - 1} toYear={year + 3} />
              <DateField<Values> name="payDate" label="Payment date" required={dividend} optional={!dividend} fromYear={year - 1} toYear={year + 3} help={dividend ? 'A dividend can only be processed once this date has arrived.' : undefined} />
              <FullWidth>
                <TextareaField<Values> name="description" label="Notes" optional rows={2} placeholder="Source of the announcement, conditions, anything the team should know" />
              </FullWidth>
            </FormSection>
            {dividend && (
              <p className="mt-3 rounded-[10px] border border-[#ecd49a] bg-[#fff8e6] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#6b4a0a]">
                <b>Approximation:</b> entitlements use the holdings shown today, not the holdings on the record date (those are not stored). Check them against the register before you process.
              </p>
            )}
            {serverError && (
              <div className="mt-4">
                <ErrorBanner message={serverError} />
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={create.isPending}>
                Create action
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

/* ═══ Detail sheet ════════════════════════════════════════════════════════════ */
function DetailSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const can = useCan();
  const canManage = can(P.OPERATIONS_MANAGE);
  const qc = useQueryClient();
  const [confirm, setConfirm] = React.useState<'process' | 'cancel' | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ProcessResult | null>(null);
  const q = useQuery({ queryKey: [...OPS_KEYS.actions, 'detail', id], queryFn: () => api<CorporateActionDetail>(`/operations/corporate-actions/${id}`), enabled: !!id });
  React.useEffect(() => {
    setConfirm(null);
    setError(null);
    setResult(null);
  }, [id]);

  const act = useMutation<unknown, Error, 'process' | 'cancel'>({
    mutationFn: (kind) => api(`/operations/corporate-actions/${id}/${kind}`, { method: 'POST' }),
    onSuccess: (r, kind) => {
      if (kind === 'process') {
        const pr = r as ProcessResult;
        setResult(pr);
        toast.success(`${pr.action.ref} processed`, { description: pr.summary });
      } else {
        toast.success('Corporate action cancelled', { description: 'Its entitlements were cancelled with it. Nothing was paid.' });
      }
      setConfirm(null);
      setError(null);
      invalidateOps(qc);
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'The action could not be completed. Check your connection and try again.'),
  });

  const a = q.data;
  const pendingTotal = a ? a.entitlementRows.filter((e) => e.status === 'PENDING' && e.currencyMatch).reduce((s, e) => s + Number(e.amount), 0) : 0;
  const payingCount = a ? a.entitlementRows.filter((e) => e.status === 'PENDING' && e.currencyMatch).length : 0;
  const skipCount = a ? a.entitlementRows.filter((e) => e.status === 'PENDING' && !e.currencyMatch).length : 0;

  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="lg" eyebrow="Corporate action" title={a ? `${a.ref} · ${a.security.ticker} ${a.typeLabel.toLowerCase()}` : 'Corporate action'} description={a ? a.security.name : undefined}>
        {q.isLoading || !a ? (
          q.error ? (
            <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
          ) : (
            <PanelSkeleton rows={6} />
          )
        ) : (
          <div className="space-y-4 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip tone={STATUS_CHIP[a.status]}>{CORPORATE_ACTION_STATUS_LABELS[a.status]}</StatusChip>
              {a.payable && <StatusChip tone="amber">Payable now</StatusChip>}
              {!a.processable && <StatusChip tone="grey">Tracked only</StatusChip>}
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-[12px] border border-[#e1e7f0] p-4 text-[13px] sm:grid-cols-4">
              {[
                ['Ex-date', a.exDate ? formatDate(a.exDate) : '—'],
                ['Record date', a.recordDate ? formatDate(a.recordDate) : '—'],
                ['Payment date', a.payDate ? formatDate(a.payDate) : '—'],
                ['Rate per share', a.ratePerShare ? `${a.ratePerShare} ${a.currency}` : '—'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="os-label !text-[11px]">{k}</dt>
                  <dd className="num mt-1 font-bold">{v}</dd>
                </div>
              ))}
            </dl>
            {a.description && <p className="text-[13.5px] leading-relaxed text-[#2e3a4d]">{a.description}</p>}
            <p className="rounded-[10px] border border-[#d3e0ff] bg-[#f3f7ff] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#2b3f6b]">{a.basis}</p>

            {a.processable && (
              <section>
                <h3 className="mb-2 text-[13px] font-extrabold uppercase tracking-[0.06em] text-[#4a5568]">
                  Entitlements · {a.entitlements.count} portfolio{a.entitlements.count === 1 ? '' : 's'} · {formatMoney(a.entitlements.total, a.currency)}
                </h3>
                {a.entitlementRows.length === 0 ? (
                  <p className="rounded-[12px] border border-[#e1e7f0] px-4 py-6 text-center text-[13px] text-[#6d7a8f]">No portfolio held this security when the action was created, so nothing is owed.</p>
                ) : (
                  <div className="overflow-x-auto rounded-[12px] border border-[#e1e7f0]">
                    <table className="w-full min-w-[560px] border-collapse text-[13px]">
                      <thead>
                        <tr className="bg-[#fbfcfe]">
                          <Th>Portfolio</Th>
                          <Th className="text-right">Shares</Th>
                          <Th className="text-right">Amount</Th>
                          <Th>Status</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {a.entitlementRows.map((e) => (
                          <tr key={e.id} className="border-t border-[#eceff2] align-top">
                            <td className="px-3 py-3 pl-4">
                              <div className="font-bold">{e.portfolio.ref}</div>
                              <div className="text-[12px] text-[#6d7a8f]">{e.portfolio.name}</div>
                            </td>
                            <td className="num px-3 py-3 text-right">{Number(e.quantity).toLocaleString('en-US')}</td>
                            <td className="num px-3 py-3 text-right font-bold">{formatMoney(e.amount, e.currency)}</td>
                            <td className="px-3 py-3 pr-4">
                              <StatusChip tone={ENTITLEMENT_CHIP[e.status]} className="h-[24px] px-2.5 text-[12px]">
                                {e.status === 'PENDING' ? 'Pending' : e.status === 'PAID' ? 'Paid' : 'Not paid'}
                              </StatusChip>
                              {e.transactionRef && <div className="num mt-1 text-[11.5px] text-[#6d7a8f]">{e.transactionRef}</div>}
                              {e.note && <div className="mt-1 max-w-[220px] text-[11.5px] text-[#8c5a0b]">{e.note}</div>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {result && (
              <div className="rounded-[12px] border border-[#96d3c4] bg-[#f0faf7] px-4 py-3 text-[13px] text-[#075f4a]">
                <b>{result.summary}</b>
                {result.paid.length > 0 && <ul className="mt-1.5 grid gap-0.5">{result.paid.map((p) => <li key={p.transaction} className="num">{p.portfolio}: {formatMoney(p.amount, a.currency)} ({p.transaction})</li>)}</ul>}
                {result.skipped.length > 0 && <ul className="mt-1.5 grid gap-0.5 text-[#8c5a0b]">{result.skipped.map((s) => <li key={s.portfolio}>Skipped {s.portfolio}: {s.reason}</li>)}</ul>}
              </div>
            )}

            {a.status === 'PROCESSED' && !result && <p className="text-[12.5px] text-[#6d7a8f]">Processed {a.processedAt ? formatDate(a.processedAt) : ''}{a.processedBy ? ` by ${a.processedBy}` : ''}.</p>}
            {a.status === 'ANNOUNCED' && canManage && (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#eceff4] pt-4">
                {a.processable && !a.payable && <span className="mr-auto text-[12.5px] text-[#6d7a8f]">{a.daysToPay !== null && a.daysToPay > 0 ? `Can be processed from the payment date, in ${a.daysToPay} day${a.daysToPay === 1 ? '' : 's'}.` : 'Set a payment date to process this dividend.'}</span>}
                <Button variant="destructive" onClick={() => { setError(null); setConfirm('cancel'); }}>
                  Cancel action
                </Button>
                {a.processable && (
                  <Button variant="primary" disabled={!a.payable} onClick={() => { setError(null); setConfirm('process'); }} title={a.payable ? undefined : 'The payment date has not arrived'}>
                    Process dividend
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        <ConfirmDialog
          open={confirm === 'process'}
          onOpenChange={(o) => !o && setConfirm(null)}
          title={a ? `Process ${a.ref}` : 'Process dividend'}
          description="This posts a DIVIDEND cash transaction to every entitled portfolio in one step. It is recorded in the audit trail and cannot be undone."
          confirmLabel="Post dividends"
          loading={act.isPending}
          onConfirm={() => act.mutate('process')}
        >
          {a && (
            <div className="grid gap-2 text-[12.5px]">
              <div className="rounded-md border border-border-soft bg-surface-2 px-3 py-2.5">
                <b>{payingCount}</b> portfolio{payingCount === 1 ? '' : 's'} will receive <b className="num">{formatMoney(pendingTotal.toFixed(2), a.currency)}</b> in total.
                {skipCount > 0 && <span className="block text-[#8c5a0b]">{skipCount} portfolio{skipCount === 1 ? '' : 's'} held in another currency will be skipped.</span>}
              </div>
              <p className="text-muted-foreground">Amounts come from the holdings recorded when the action was created.</p>
              {error && <ErrorBanner message={error} />}
            </div>
          )}
        </ConfirmDialog>
        <ConfirmDialog
          open={confirm === 'cancel'}
          onOpenChange={(o) => !o && setConfirm(null)}
          title={a ? `Cancel ${a.ref}` : 'Cancel action'}
          description="The action and its entitlements are cancelled. Nothing is paid. This cannot be undone."
          confirmLabel="Cancel action"
          tone="destructive"
          loading={act.isPending}
          onConfirm={() => act.mutate('cancel')}
        >
          {error && <ErrorBanner message={error} />}
        </ConfirmDialog>
      </SheetContent>
    </Sheet>
  );
}

/* ═══ Tab ═════════════════════════════════════════════════════════════════════ */
export function CorporateActionsTab({ createOpen, onCreateOpenChange }: { createOpen: boolean; onCreateOpenChange: (o: boolean) => void }) {
  const can = useCan();
  const canManage = can(P.OPERATIONS_MANAGE);
  const [view, setView] = React.useState<View>('open');
  const [detail, setDetail] = React.useState<string | null>(null);
  const list = useQuery({ queryKey: [...OPS_KEYS.actions, 'list', view], queryFn: () => api<CorporateActionList>('/operations/corporate-actions', { query: { status: VIEW_STATUS[view] } }), staleTime: 15_000, refetchInterval: 60_000 });
  const s = list.data?.summary;
  const rows = list.data?.data ?? [];
  const tabs = [
    { key: 'open' as const, label: 'Announced', count: s?.announced },
    { key: 'processed' as const, label: 'Processed', count: s?.processed },
    { key: 'cancelled' as const, label: 'Cancelled', count: s?.cancelled },
    { key: 'all' as const, label: 'All' },
  ];
  const dateLine = (a: CorporateActionRow) => [a.exDate && `Ex ${formatDate(a.exDate)}`, a.recordDate && `Record ${formatDate(a.recordDate)}`, a.payDate && `Pay ${formatDate(a.payDate)}`].filter(Boolean) as string[];

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Announced" value={s?.announced ?? '–'} sub="Not yet processed or cancelled" loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Payable now" value={s?.payable ?? '–'} sub="Dividends past their payment date" loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Processed" value={s?.processed ?? '–'} sub="Dividends paid to portfolios" loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Cancelled" value={s?.cancelled ?? '–'} sub="Withdrawn before payment" loading={list.isLoading} />
      </div>

      <OsCard className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-[22px] pt-[20px]">
          <div>
            <div className="os-eyebrow">Corporate actions</div>
            <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Dividends and other events on securities you hold</h2>
            <p className="mt-1.5 max-w-[780px] text-[14px] text-[#5a677c]">
              Dividends can be processed from their payment date: each entitled portfolio receives a cash transaction. Splits, rights issues, mergers and other actions are tracked only. Entitlements are computed from current holdings, not record-date holdings.
            </p>
          </div>
          {canManage && (
            <OsButton tone="primary" onClick={() => onCreateOpenChange(true)}>
              New corporate action
            </OsButton>
          )}
        </div>
        <div className="mt-4 px-[22px] pb-1">
          <PillTabs tabs={tabs} value={view} onChange={setView} />
        </div>

        {list.isLoading ? (
          <PanelSkeleton rows={5} />
        ) : list.error ? (
          <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No corporate actions here" description={view === 'open' ? 'No announced action is waiting.' : 'Nothing matches this view.'} className="py-12" />
        ) : (
          <div className="mt-3 overflow-x-auto border-t border-[#eceff4]">
            <table className="w-full min-w-[900px] border-collapse text-[13px]">
              <thead>
                <tr className="bg-[#fbfcfe]">
                  <Th>Action</Th>
                  <Th>Dates</Th>
                  <Th className="text-right">Rate</Th>
                  <Th className="text-right">Entitlements</Th>
                  <Th>Status</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id} className="border-t border-[#eceff2] align-top transition-colors hover:bg-[#fafbfe]">
                    <td className="px-3 py-3.5 pl-4">
                      <button type="button" onClick={() => setDetail(a.id)} className="text-left font-extrabold hover:text-[#245cff] hover:underline">
                        {a.security.ticker} · {a.typeLabel}
                      </button>
                      <div className="num mt-0.5 text-[12px] text-[#6d7a8f]">{a.ref}</div>
                      <div className="text-[12px] text-[#5a677c]">{a.security.name}</div>
                    </td>
                    <td className="px-3 py-3.5 text-[12.5px]">
                      {dateLine(a).map((d) => (
                        <div key={d} className="num whitespace-nowrap">
                          {d}
                        </div>
                      ))}
                      {dateLine(a).length === 0 && <span className="text-[#9ba7b8]">No dates</span>}
                    </td>
                    <td className="num px-3 py-3.5 text-right">{a.ratePerShare ? `${a.ratePerShare} ${a.currency}` : <span className="text-[#9ba7b8]">–</span>}</td>
                    <td className="px-3 py-3.5 text-right">
                      {a.processable ? (
                        <>
                          <div className="num font-bold">{formatMoney(a.entitlements.total, a.currency)}</div>
                          <div className="text-[12px] text-[#6d7a8f]">
                            {a.entitlements.count} portfolio{a.entitlements.count === 1 ? '' : 's'}
                            {a.entitlements.paid ? ` · ${a.entitlements.paid} paid` : ''}
                          </div>
                        </>
                      ) : (
                        <span className="text-[12.5px] text-[#9ba7b8]">Tracked only</span>
                      )}
                    </td>
                    <td className="px-3 py-3.5">
                      <StatusChip tone={STATUS_CHIP[a.status]}>{CORPORATE_ACTION_STATUS_LABELS[a.status]}</StatusChip>
                      {a.payable && <div className="mt-1 text-[11px] font-extrabold uppercase tracking-wide text-[#8c5a0b]">Payable now</div>}
                    </td>
                    <td className="px-3 py-3.5 pr-4">
                      <div className={cn('flex justify-end gap-1.5')}>
                        <Button variant={a.payable && canManage ? 'primary' : 'secondary'} size="sm" onClick={() => setDetail(a.id)}>
                          {a.payable && canManage ? 'Review and process' : 'View'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </OsCard>

      <CreateActionDialog open={createOpen} onOpenChange={onCreateOpenChange} onCreated={(a) => setDetail(a.id)} />
      <DetailSheet id={detail} onClose={() => setDetail(null)} />
    </div>
  );
}
