'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { formatMoney, P } from '@nexus/shared';
import { api, type Paged } from '@/lib/api';
import { useCan } from '@/lib/session';
import { useListState } from '@/lib/use-list-state';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import { ExportMenu } from '@/components/os/export-menu';
import { OsButton, OsCard, OsCardHeader, OsKpiCard, OsPageHeader } from '@/components/os/os-ui';
import { ReconDetailPanel, fmtDelta } from './detail-panel';
import { SourceHealthDialog, useSourceHealth } from './source-health-dialog';
import { useRunMatching } from './use-run-matching';
import { ITEM_KIND_LABELS, type ReconRow, type ReconSummary } from './types';

const DOT = { red: '#d23d54', amber: '#d88c16', blue: '#315feb', grey: '#8a98aa', green: '#12875f' } as const;
type Dot = keyof typeof DOT;

const BUCKETS = [
  { value: 'open', label: 'Needs attention' },
  { value: 'action', label: 'Needs action' },
  { value: 'waiting', label: 'Waiting source' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'matched', label: 'Matched' },
  { value: 'all', label: 'All items' },
] as const;

const selectCls = 'h-[46px] w-full rounded-[10px] border border-[#d5deea] bg-white px-3 text-[14px] outline-none transition-colors hover:border-[#bccade] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12';

function rowState(r: ReconRow): { dot: Dot; label: string } {
  if (r.status === 'RESOLVED') return { dot: 'blue', label: 'Resolved' };
  if (r.status === 'MATCHED') return { dot: 'green', label: 'Matched' };
  if (r.kind === 'INTERNAL_ORPHAN') return { dot: 'grey', label: 'Waiting source' };
  if (r.status === 'PENDING_REVIEW') return { dot: 'amber', label: 'Pending review' };
  return { dot: 'red', label: 'Needs action' };
}

const ageOf = (iso: string) => {
  const h = (Date.now() - Date.parse(iso)) / 3600000;
  return h < 24 ? `${Math.max(1, Math.round(h))}h` : `${(h / 24).toFixed(1)}d`;
};

function QueueRow({ r, active, onSelect }: { r: ReconRow; active: boolean; onSelect: () => void }) {
  const st = rowState(r);
  const head = r.kind === 'DAY_END' ? `Day-end · ${r.accountNumber ?? r.portfolio?.ref ?? ''}` : [r.ticker, r.tradeReference].filter(Boolean).join(' · ') || ITEM_KIND_LABELS[r.kind];
  const right = r.kind === 'INTERNAL_ORPHAN' && !r.amount ? 'Pending source' : r.amount ? formatMoney(r.amount, r.currency ?? 'USD', { decimals: 0 }) : r.difference ? fmtDelta(r.difference.field, r.difference.delta, r.currency) : '—';
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={active || undefined}
        className={cn('flex w-full items-start gap-3 border-b border-[#eceff4] px-[18px] py-3.5 text-left outline-none transition-colors last:border-b-0 focus-visible:bg-[#f1f5ff]', active ? 'bg-[#f6f9ff]' : 'hover:bg-[#fafbfe]')}
      >
        <span className="mt-[7px] size-[9px] shrink-0 rounded-full" style={{ background: DOT[st.dot] }} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-extrabold">{head}</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-[#6d7a8f]">
            {ITEM_KIND_LABELS[r.kind]} · {st.label} · {r.custodian ?? 'Internal book'} · {ageOf(r.updatedAt)}
          </span>
        </span>
        <span className="num shrink-0 text-right text-[13.5px] font-extrabold">
          {right}
          {r.difference && r.amount && <span className="mt-0.5 block text-[11.5px] font-semibold text-[#b32b43]">{`Δ ${fmtDelta(r.difference.field, r.difference.delta, r.currency)}`}</span>}
        </span>
      </button>
    </li>
  );
}

function FlowStrip({ s, onSources }: { s: ReconSummary | undefined; onSources: () => void }) {
  const feeds = useSourceHealth();
  const f = feeds.data;
  const total = s?.totalItems ?? 0;
  const unrec = s?.unreconciledSubmissions.total ?? 0;
  const open = s?.openExceptions ?? 0;

  const steps: Array<{ label: string; dot: Dot }> = [
    { label: 'Sources', dot: !f || f.total === 0 ? 'grey' : f.live === f.total ? 'green' : 'amber' },
    { label: 'Validate', dot: total + unrec > 0 ? 'green' : 'grey' },
    { label: 'Match', dot: unrec > 0 ? 'blue' : s?.lastRun ? 'green' : 'grey' },
    { label: 'Resolve', dot: open > 0 ? ((s?.needsAction ?? 0) > 0 ? 'red' : 'amber') : total > 0 ? 'green' : 'grey' },
    { label: 'Close', dot: s?.closeReadiness.ready ? 'green' : 'grey' },
  ];
  const activeIdx = steps.findIndex((x) => x.dot !== 'green');

  return (
    <OsCard className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-[18px] py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13.5px]">
        <span className="font-extrabold">Reconciliation flow</span>
        {steps.map((st, i) => (
          <span key={st.label} className={cn('flex items-center gap-1.5', i === activeIdx ? 'font-extrabold text-[#2358ee]' : 'text-[#6d7a8f]')}>
            <i className="size-[7px] rounded-full" style={{ background: DOT[st.dot] }} aria-hidden />
            {st.label}
          </span>
        ))}
      </div>
      <div className="flex items-center gap-3 text-[13.5px] text-[#6d7a8f]">
        <span className="flex items-center gap-1.5">
          <i className="size-[7px] rounded-full" style={{ background: f ? (f.total > 0 && f.live === f.total ? DOT.green : DOT.amber) : DOT.grey }} aria-hidden />
          {f ? `${f.live} of ${f.total} counterparty feeds connected` : 'Counterparty feeds'}
        </span>
        <button type="button" onClick={onSources} className="font-bold text-[#245cff] hover:underline">
          View sources
        </button>
      </div>
    </OsCard>
  );
}

function RunDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [date, setDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const run = useRunMatching(() => onOpenChange(false));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Run matching" description="Compares every current custodian record that is not yet reconciled or is still unresolved with the internal book. Re-running is safe: items update in place and internal data is never changed." size="sm">
        <label htmlFor="recon-date" className="mb-1.5 block text-[11.5px] font-semibold text-ink-2">
          Business date
        </label>
        <input id="recon-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-10 w-full rounded-[10px] border border-input bg-white px-3 text-[13.5px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={run.isPending} disabled={!date} onClick={() => run.mutate(date)}>
            Run matching
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReconWorkspace() {
  const can = useCan();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const deepLink = params.get('item');
  const deepSearch = params.get('tradeReference')?.trim() || params.get('q')?.trim() || '';
  const deepKind = params.get('kind')?.trim() || '';
  // Post-trade view of one order (NX-006): every item linked to a fill of the order, orphans and matched items included.
  const [scope, setScope] = React.useState<{ orderId?: string; orderRef?: string } | null>(() => {
    const orderId = params.get('orderId')?.trim();
    const orderRef = params.get('orderRef')?.trim();
    return orderId || orderRef ? { orderId: orderId || undefined, orderRef: orderRef || undefined } : null;
  });
  const list = useListState({ pageSize: 30, sort: 'updatedAt', order: 'desc', filters: { bucket: scope ? 'all' : 'open' } });
  const [selected, setSelected] = React.useState<string | null>(deepLink);
  const [sourcesOpen, setSourcesOpen] = React.useState(false);
  const [runOpen, setRunOpen] = React.useState(false);

  const summary = useQuery({ queryKey: ['recon', 'summary'], queryFn: () => api<ReconSummary>('/reconciliation/summary'), refetchInterval: 30_000 });
  const bucket = list.state.filters.bucket ?? 'open';
  const items = useQuery({
    queryKey: ['recon', 'items', list.params, scope],
    queryFn: () => api<Paged<ReconRow>>('/reconciliation/items', { query: { ...list.params, bucket: bucket === 'all' ? undefined : bucket, orderId: scope?.orderId, orderRef: scope?.orderId ? undefined : scope?.orderRef } }),
    placeholderData: keepPreviousData,
  });
  const s = summary.data;
  const rows = items.data?.data ?? [];

  React.useEffect(() => {
    if (deepSearch) list.setQ(deepSearch);
    if (deepKind) list.setFilter('kind', deepKind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A deep-linked case stays open until the user changes the filters or picks another row.
  const pinned = React.useRef<string | null>(deepLink);
  const filterKey = `${list.state.q}|${bucket}|${list.state.filters.kind ?? ''}|${list.state.filters.date ?? ''}|${scope?.orderId ?? scope?.orderRef ?? ''}`;
  const lastFilterKey = React.useRef(filterKey);
  React.useEffect(() => {
    if (lastFilterKey.current !== filterKey) {
      lastFilterKey.current = filterKey;
      pinned.current = null;
    }
  }, [filterKey]);

  // Revalidate the selection against the loaded queue (D21): when a filter, a search or an action (resolve, confirm, re-run) removes the chosen row,
  // the detail must not keep showing a case that is no longer in the list. Select the first remaining row, or nothing when the list is empty.
  React.useEffect(() => {
    if (!items.data || items.isPlaceholderData) return;
    if (selected && rows.some((r) => r.id === selected)) return;
    if (selected && selected === pinned.current) return;
    setSelected(rows[0]?.id ?? null);
  }, [items.data, items.isPlaceholderData, rows, selected]);

  // Ready only when the server says so: a run exists, it reconciled something, every expected source arrived and no break or pending confirmation is open
  const close = s ? (s.closeReadiness.ready ? { value: 'Ready', sub: 'Run complete, no open break' } : { value: 'Not ready', sub: `${s.closeReadiness.reasons[0] ?? 'Conditions not met'}${s.closeReadiness.reasons.length > 1 ? ` (+${s.closeReadiness.reasons.length - 1} more)` : ''}` }) : null;
  const filtered = !!scope || !!list.state.q || list.state.filters.kind || list.state.filters.date || bucket !== 'open';
  const leaveOrder = () => {
    setScope(null);
    list.setFilter('bucket', 'open');
    router.replace(pathname, { scroll: false });
  };

  return (
    <div>
      <OsPageHeader
        eyebrow="Match what matters"
        title="Reconciliations"
        description="Internal books are compared with independently received broker, custodian, bank and administrator records. Work only the exceptions that need a person."
        actions={
          <>
            <ExportMenu dataset="reconciliation-exceptions" params={{ ...list.params, bucket: bucket === 'all' ? undefined : bucket, orderId: scope?.orderId, orderRef: scope?.orderId ? undefined : scope?.orderRef }} />
            <OsButton onClick={() => setSourcesOpen(true)}>Source health</OsButton>
            {can(P.RECON_RUN) && (
              <OsButton tone="primary" onClick={() => setRunOpen(true)}>
                Run matching
              </OsButton>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <OsKpiCard label="Needs action" value={s?.needsAction ?? '–'} sub="True breaks requiring work" loading={summary.isLoading} className="[&>div]:min-h-[104px]" />
        <OsKpiCard label="Waiting source" value={s?.waitingSource ?? '–'} sub="Not yet a break" loading={summary.isLoading} className="[&>div]:min-h-[104px]" />
        <OsKpiCard label="Awaiting checker" value={s?.pendingConfirmation ?? '–'} sub="Proposed, not yet confirmed" loading={summary.isLoading} className="[&>div]:min-h-[104px]" />
        <OsKpiCard label="Close readiness" value={close?.value ?? '–'} sub={close?.sub ?? 'Depends on material exceptions'} loading={summary.isLoading} className="[&>div]:min-h-[104px]" />
      </div>

      <div className="mt-4">
        <FlowStrip s={s} onSources={() => setSourcesOpen(true)} />
      </div>

      <div className="mt-4 grid items-start gap-4 xl:grid-cols-[375px_minmax(0,1fr)]">
        <OsCard className="overflow-hidden">
          <OsCardHeader eyebrow="Exception work queue" title="Needs attention" className="pb-3" />
          <div className="grid gap-2.5 px-[18px] pb-3">
            {scope && (
              <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#cfdcff] bg-[#f1f5ff] py-1.5 pl-3 pr-1.5 text-[13px] font-semibold text-[#1c3fa8]" data-testid="order-scope-chip">
                <span className="min-w-0 truncate">
                  Filtered to order {scope.orderRef ?? 'selected'}
                  {items.data ? ` · ${items.data.meta.total} item${items.data.meta.total === 1 ? '' : 's'}` : ''}
                </span>
                <button type="button" onClick={leaveOrder} aria-label="Clear the order filter" className="grid size-7 shrink-0 place-items-center rounded-md hover:bg-[#dfe8ff] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/20">
                  <X className="size-4" />
                </button>
              </div>
            )}
            <div className="grid grid-cols-[minmax(0,1fr)_132px] gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#8794a8]" />
                <input value={list.state.q} onChange={(e) => list.setQ(e.target.value)} placeholder="Search case, order, security…" aria-label="Search the work queue" className="h-[46px] w-full rounded-[10px] border border-[#d5deea] bg-white pl-9 pr-3 text-[14px] outline-none placeholder:text-[#8794a8] hover:border-[#bccade] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
              </div>
              <select value={bucket} onChange={(e) => list.setFilter('bucket', e.target.value)} aria-label="Queue status" className={selectCls}>
                {BUCKETS.map((b) => (
                  <option key={b.value} value={b.value}>
                    {b.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <select value={list.state.filters.kind ?? ''} onChange={(e) => list.setFilter('kind', e.target.value || undefined)} aria-label="Item type" className={cn(selectCls, '!h-[38px] !text-[13px]')}>
                <option value="">All types</option>
                <option value="EXECUTION">Execution</option>
                <option value="DAY_END">Day-end</option>
                <option value="INTERNAL_ORPHAN">Internal only</option>
              </select>
              <input type="date" value={list.state.filters.date ?? ''} onChange={(e) => list.setFilter('date', e.target.value || undefined)} aria-label="Filter by business date" className={cn(selectCls, '!h-[38px] !text-[13px]')} />
            </div>
            {filtered && (
              <button
                type="button"
                onClick={() => {
                  if (scope) leaveOrder();
                  list.reset();
                  if (scope) list.setFilter('bucket', 'open');
                }}
                className="justify-self-start text-[12.5px] font-bold text-[#245cff] hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>

          <div className="nx-scroll max-h-[640px] overflow-y-auto border-t border-[#eceff4]">
            {items.isLoading ? (
              <div className="grid gap-3 p-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : items.error ? (
              <div className="px-5 py-8 text-center text-[13px] text-danger">
                {(items.error as Error).message}{' '}
                <button type="button" className="font-bold underline" onClick={() => void items.refetch()}>
                  Retry
                </button>
              </div>
            ) : rows.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <div className="text-[14px] font-extrabold">{scope ? 'No reconciliation items for this order yet' : filtered ? 'Nothing matches these filters' : 'Nothing needs attention'}</div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-[#6d7a8f]">
                  {scope
                    ? 'Items appear after the custodian submits its record of the fill and a matching run compares it, or after a run finds the trade missing at the custodian.'
                    : filtered
                      ? 'Adjust the filters, or show all items.'
                      : 'Run matching to compare newly received custodian records with the internal book.'}
                </p>
              </div>
            ) : (
              <ul>
                {rows.map((r) => (
                  <QueueRow key={r.id} r={r} active={r.id === selected} onSelect={() => { pinned.current = null; setSelected(r.id); }} />
                ))}
              </ul>
            )}
            {items.data && items.data.meta.total > rows.length && (
              <div className="border-t border-[#eceff4] p-3 text-center">
                <button type="button" onClick={() => list.setPageSize(list.state.pageSize + 30)} className="text-[13px] font-bold text-[#245cff] hover:underline">
                  Show more ({items.data.meta.total - rows.length} remaining)
                </button>
              </div>
            )}
          </div>
          {s && (
            <div className="border-t border-[#eceff4] px-[18px] py-3 text-[12.5px] text-[#6d7a8f]">
              {s.totalItems} items reconciled · {s.unreconciledSubmissions.total} submission{s.unreconciledSubmissions.total === 1 ? '' : 's'} awaiting matching
              {s.lastRun ? ` · last run ${s.lastRun.batchRef ?? ''}` : ' · never run'}
            </div>
          )}
        </OsCard>

        <OsCard className="min-h-[420px] overflow-hidden">
          <ReconDetailPanel id={selected} />
        </OsCard>
      </div>

      <SourceHealthDialog open={sourcesOpen} onOpenChange={setSourcesOpen} />
      <RunDialog open={runOpen} onOpenChange={setRunOpen} />
    </div>
  );
}
