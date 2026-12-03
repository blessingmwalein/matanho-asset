'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { SETTLEMENT_STATUS_LABELS, SETTLEMENT_STATUS_TONES, P, failSettlementSchema, formatDate, formatMoney, instructSettlementSchema } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { FilterBar, SearchInput } from '@/components/nx/filters';
import { ExportMenu } from '@/components/os/export-menu';
import { OsCard, OsKpiCard, PillTabs, StatusChip } from '@/components/os/os-ui';
import { ErrorBanner, OPS_KEYS, TONE_CHIP, Th, invalidateOps } from './ops-shared';
import type { SettlementList, SettlementRow } from './types';

type View = 'unsettled' | 'failed' | 'settled' | 'all';
const VIEW_STATUS: Record<View, string | undefined> = { unsettled: 'PENDING,INSTRUCTED,FAILED', failed: 'FAILED', settled: 'SETTLED', all: undefined };
type Kind = 'instruct' | 'settle' | 'fail';

interface Pending {
  kind: Kind;
  row: SettlementRow;
}

const DONE: Record<Kind, string> = { instruct: 'instructed', settle: 'settled', fail: 'marked as failed' };

function SettlementActionDialog({ pending, onClose }: { pending: Pending | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = React.useState('');
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const kind = pending?.kind;
  React.useEffect(() => {
    setText(pending?.kind === 'instruct' ? (pending.row.counterparty ?? '') : '');
    setFieldError(null);
    setError(null);
  }, [pending?.row.id, pending?.kind, pending?.row.counterparty]);

  const run = useMutation({
    mutationFn: (body: unknown) => api<SettlementRow>(`/operations/settlements/${pending!.row.id}/${pending!.kind}`, { method: 'POST', body }),
    onSuccess: (s) => {
      toast.success(`${s.transactionRef} ${DONE[pending!.kind]}`, { description: pending!.kind === 'fail' ? 'An operations task was raised for the failure.' : pending!.kind === 'settle' ? 'Holdings and cash were already booked on the trade date, so no balance changes.' : undefined });
      invalidateOps(qc);
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'The settlement could not be changed. Check your connection and try again.'),
  });
  if (!pending || !kind) return null;
  const r = pending.row;

  const copy = {
    instruct: { title: `Instruct ${r.transactionRef}`, description: 'Record that the settlement instruction has been sent to the counterparty or custodian.', cta: 'Mark as instructed', tone: 'primary' as const },
    settle: { title: `Settle ${r.transactionRef}`, description: 'Confirm that cash and securities moved at the custodian. This is final.', cta: 'Confirm settled', tone: 'primary' as const },
    fail: { title: `Fail ${r.transactionRef}`, description: 'Record why the settlement did not complete. An urgent operations task is raised and staff are notified. A failed settlement can be instructed again.', cta: 'Mark as failed', tone: 'destructive' as const },
  }[kind];

  const summary = (
    <div className="rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
      <div className="font-semibold">
        {r.security?.ticker ?? 'Trade'} · {r.side === 'SELL' ? 'Sell' : 'Buy'} · {r.portfolio.ref}
      </div>
      <div className="num text-muted-foreground">
        {formatMoney(r.amount, r.currency)} · settles {formatDate(r.settlementDate)}
        {r.overdue ? ' · overdue' : ''}
      </div>
    </div>
  );

  if (kind === 'settle') {
    return (
      <ConfirmDialog open onOpenChange={(o) => !o && onClose()} title={copy.title} description={copy.description} confirmLabel={copy.cta} loading={run.isPending} onConfirm={() => run.mutate(undefined)}>
        <div className="grid gap-3">
          {summary}
          {error && <ErrorBanner message={error} />}
        </div>
      </ConfirmDialog>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    if (kind === 'instruct') {
      const parsed = instructSettlementSchema.safeParse({ counterparty: text.trim() || undefined });
      if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'Check the counterparty');
      return run.mutate(parsed.data);
    }
    const parsed = failSettlementSchema.safeParse({ reason: text });
    if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'A reason is required');
    run.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={copy.title} description={copy.description} size="md">
        <form onSubmit={submit} noValidate className="grid gap-3">
          {summary}
          <label className="grid gap-1.5 text-[11.5px] font-semibold text-ink-2">
            <span className="flex items-baseline justify-between">
              <span>
                {kind === 'instruct' ? 'Counterparty or broker' : 'Reason for the failure'}
                {kind === 'fail' && <span className="ml-0.5 text-danger">*</span>}
              </span>
              {kind === 'instruct' && <em className="text-[10.5px] font-normal not-italic text-ink-3">optional</em>}
            </span>
            {kind === 'instruct' ? <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={120} aria-invalid={!!fieldError} /> : <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={300} aria-invalid={!!fieldError} />}
            {fieldError && (
              <span role="alert" className="text-[11px] font-medium text-danger">
                {fieldError}
              </span>
            )}
          </label>
          {error && <ErrorBanner message={error} />}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={copy.tone === 'destructive' ? 'destructive' : 'primary'} loading={run.isPending}>
              {copy.cta}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SettlementsTab() {
  const can = useCan();
  const canManage = can(P.OPERATIONS_MANAGE);
  const [view, setView] = React.useState<View>('unsettled');
  const [search, setSearch] = React.useState('');
  const [q, setQ] = React.useState('');
  const [pending, setPending] = React.useState<Pending | null>(null);
  React.useEffect(() => {
    const t = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const list = useQuery({
    queryKey: [...OPS_KEYS.settlements, view, q],
    queryFn: () => api<SettlementList>('/operations/settlements', { query: { status: VIEW_STATUS[view], q: q || undefined } }),
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  const s = list.data?.summary;
  const rows = React.useMemo(() => {
    // unsettled first, soonest settlement date first; settled newest first
    const data = list.data?.data ?? [];
    return view === 'settled' || view === 'all' ? data : [...data].sort((a, b) => a.settlementDate.localeCompare(b.settlementDate));
  }, [list.data, view]);

  const tabs = [
    { key: 'unsettled' as const, label: 'Unsettled', count: s?.unsettledCount },
    { key: 'failed' as const, label: 'Failed', count: s?.failed },
    { key: 'settled' as const, label: 'Settled', count: s?.settled },
    { key: 'all' as const, label: 'All' },
  ];

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Unsettled exposure" value={s ? formatMoney(s.exposureAmount, s.exposureCurrency, { decimals: 0 }) : '–'} sub={s ? `${s.unsettledCount} trade${s.unsettledCount === 1 ? '' : 's'} booked, not settled${s.otherCurrencies.length ? ` · ${s.otherCurrencies.join(', ')} not included` : ''}` : ''} loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Pending / instructed" value={s ? `${s.pending} / ${s.instructed}` : '–'} sub="Waiting to be instructed / sent" loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Overdue" value={s?.overdue ?? '–'} sub="Past the settlement date" loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Failed" value={s?.failed ?? '–'} sub="Each one has an urgent task" loading={list.isLoading} />
      </div>

      <OsCard className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-[22px] pt-[20px]">
          <div>
            <div className="os-eyebrow">Settlements</div>
            <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Trades waiting for the custodian</h2>
            <p className="mt-1.5 max-w-[780px] text-[14px] text-[#5a677c]">
              Every completed trade creates a settlement with its settlement date taken from the settlement lag setting (business days, weekends skipped). Settling here records that cash and securities moved at the custodian; holdings and cash were already booked on the trade date, so no balance changes.
            </p>
          </div>
          <ExportMenu dataset="operations-settlements" compact params={{ status: VIEW_STATUS[view], q: q || undefined }} />
        </div>
        <div className="mt-4 px-[22px]">
          <PillTabs tabs={tabs} value={view} onChange={setView} />
        </div>
        <FilterBar className="mt-3 border-t px-[22px]">
          <SearchInput value={search} onChange={setSearch} placeholder="Search ticker, portfolio, reference" />
        </FilterBar>

        {list.isLoading ? (
          <PanelSkeleton rows={6} />
        ) : list.error ? (
          <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No settlements here" description={view === 'unsettled' ? 'Every trade has settled.' : 'No settlement matches this view.'} className="py-12" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-[13px]">
              <thead>
                <tr className="bg-[#fbfcfe]">
                  <Th>Trade</Th>
                  <Th>Portfolio</Th>
                  <Th>Trade date</Th>
                  <Th>Settles</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Counterparty</Th>
                  <Th>Status</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-[#eceff2] align-top transition-colors hover:bg-[#fafbfe]">
                    <td className="px-3 py-3.5 pl-4">
                      <div className="font-extrabold">
                        {r.security?.ticker ?? 'Trade'} <span className={cn('text-[12px] font-bold', r.side === 'SELL' ? 'text-[#b32b43]' : 'text-[#087a61]')}>{r.side === 'SELL' ? 'Sell' : 'Buy'}</span>
                      </div>
                      <div className="num mt-0.5 text-[12px] text-[#6d7a8f]">
                        {r.transactionRef}
                        {r.tradeReference ? ` · ${r.tradeReference}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3.5">
                      <div className="font-semibold">{r.portfolio.ref}</div>
                      <div className="text-[12px] text-[#6d7a8f]">{r.portfolio.name}</div>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-3.5">{formatDate(r.tradeDate)}</td>
                    <td className="px-3 py-3.5">
                      <div className={cn('num whitespace-nowrap', r.overdue && 'font-bold text-[#b32b43]')}>{formatDate(r.settlementDate)}</div>
                      {r.overdue && <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#b32b43]">Overdue</div>}
                      {!r.overdue && (r.status === 'PENDING' || r.status === 'INSTRUCTED') && <div className="text-[12px] text-[#6d7a8f]">{r.daysToSettle === 0 ? 'Today' : `in ${r.daysToSettle} day${r.daysToSettle === 1 ? '' : 's'}`}</div>}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-3.5 text-right font-bold">{formatMoney(r.amount, r.currency)}</td>
                    <td className="px-3 py-3.5">{r.counterparty ?? <span className="text-[#9ba7b8]">Not recorded</span>}</td>
                    <td className="px-3 py-3.5">
                      <StatusChip tone={TONE_CHIP[SETTLEMENT_STATUS_TONES[r.status]]}>{SETTLEMENT_STATUS_LABELS[r.status]}</StatusChip>
                      {r.failReason && <div className="mt-1 max-w-[220px] text-[12px] font-semibold text-[#b32b43]">{r.failReason}</div>}
                    </td>
                    <td className="px-3 py-3.5 pr-4">
                      {canManage && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {(r.status === 'PENDING' || r.status === 'FAILED') && (
                            <Button variant="primary" size="sm" onClick={() => setPending({ kind: 'instruct', row: r })}>
                              {r.status === 'FAILED' ? 'Instruct again' : 'Instruct'}
                            </Button>
                          )}
                          {r.status === 'INSTRUCTED' && (
                            <Button variant="primary" size="sm" onClick={() => setPending({ kind: 'settle', row: r })}>
                              Settle
                            </Button>
                          )}
                          {(r.status === 'PENDING' || r.status === 'INSTRUCTED') && (
                            <Button variant="destructive" size="sm" onClick={() => setPending({ kind: 'fail', row: r })}>
                              Fail
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && !canManage && <p className="border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] text-[#6d7a8f]">Your role can view settlements. Instructing, settling or failing needs the operations manager permission.</p>}
      </OsCard>
      <SettlementActionDialog pending={pending} onClose={() => setPending(null)} />
    </div>
  );
}
