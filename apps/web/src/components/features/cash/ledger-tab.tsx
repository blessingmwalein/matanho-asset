'use client';

import * as React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CircleAlert, CircleCheck, Plus, Route } from 'lucide-react';
import { JOURNAL_SOURCES, JOURNAL_SOURCE_LABELS, JOURNAL_STATUSES, JOURNAL_STATUS_LABELS, formatDate, type CashAccountView, type LedgerJournalView, type LedgerPage } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { inputBase } from '@/components/ui/input';
import { DataTable } from '@/components/nx/data-table';
import { FilterSelect, SearchInput } from '@/components/nx/filters';
import { ExportMenu } from '@/components/os/export-menu';
import { OsButton, OsCard } from '@/components/os/os-ui';
import { CASH_KEYS, RECON_LABEL, addDaysIso, catTime, catToday, codeAmount, money, shortName, sourceEvent } from './cash-model';
import { DotTitle, Hint, JournalChip, TableBox } from './cash-ui';

type Period = 'all' | 'today' | '7d' | '30d' | 'month' | 'custom';
const PERIODS: Array<{ value: Period; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'custom', label: 'Custom range' },
];

function rangeOf(p: Period, from: string, to: string): { from?: string; to?: string } {
  const today = catToday();
  if (p === 'today') return { from: today, to: today };
  if (p === '7d') return { from: addDaysIso(today, -6), to: today };
  if (p === '30d') return { from: addDaysIso(today, -29), to: today };
  if (p === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (p === 'custom') return { from: from || undefined, to: to || undefined };
  return {};
}

/** One cell of the summary strip. */
function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 px-[14px] py-[10px]">
      <div className="text-[13.5px] text-[#27324a]">{label}</div>
      <div className="num mt-1 text-[14px] font-extrabold text-black">{children}</div>
    </div>
  );
}

/**
 * Cash Ledger tab (reference: "Immutable double-entry cash ledger"): summary strip, period / status / source filters and the journal table.
 * Journals are never edited here: a row opens the journal drawer, where approval, rejection and reversal happen.
 */
export function LedgerTab({
  account,
  canManage,
  onNewJournal,
  onTrace,
  onOpenJournal,
}: {
  account: CashAccountView;
  canManage: boolean;
  onNewJournal: () => void;
  onTrace: () => void;
  onOpenJournal: (id: string) => void;
}) {
  const [period, setPeriod] = React.useState<Period>('all');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [status, setStatus] = React.useState<string | undefined>();
  const [source, setSource] = React.useState<string | undefined>();
  const [q, setQ] = React.useState('');
  const [qd, setQd] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQd(q.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  // a different account starts again from page 1
  React.useEffect(() => setPage(1), [account.id]);

  const range = rangeOf(period, from, to);
  const params = { from: range.from, to: range.to, status, source, q: qd || undefined, page, pageSize };
  const query = useQuery({ queryKey: CASH_KEYS.ledger(account.id, params), queryFn: () => api<LedgerPage>(`/cash/accounts/${account.id}/ledger`, { query: params }), placeholderData: keepPreviousData });
  const totals = query.data?.totals;
  const ccy = account.currency;
  const filtered = !!(period !== 'all' || status || source || qd);

  const columns = React.useMemo<ColumnDef<LedgerJournalView>[]>(
    () => [
      { id: 'ref', header: 'Journal', cell: ({ row }) => <span className="num whitespace-nowrap font-extrabold text-black">{row.original.ref}</span> },
      {
        id: 'source',
        header: 'Source event',
        cell: ({ row }) => {
          const [a, b] = sourceEvent(row.original);
          return (
            <div className="min-w-0 leading-snug">
              <div className="num">{a}</div>
              <div className="num text-[13px] text-[#27324a]">{b}</div>
            </div>
          );
        },
      },
      { id: 'valueDate', header: 'Value date', cell: ({ row }) => <span className="num whitespace-nowrap">{formatDate(row.original.valueDate)}</span> },
      {
        id: 'posted',
        header: 'Posting time',
        cell: ({ row }) => {
          const j = row.original;
          return <span className="num whitespace-nowrap">{j.postedAt ? catTime(j.postedAt, true) : j.status === 'PENDING_APPROVAL' || j.status === 'DRAFT' ? 'Draft' : '—'}</span>;
        },
      },
      { id: 'cashLine', header: 'Cash line', cell: () => <span className="num whitespace-nowrap">{account.ref} · {ccy}</span> },
      { id: 'debit', header: 'Debit', cell: ({ row }) => <span className="num whitespace-nowrap">{row.original.cashLine ? codeAmount(row.original.cashLine.debit, row.original.cashLine.currency) : '—'}</span> },
      { id: 'credit', header: 'Credit', cell: ({ row }) => <span className="num whitespace-nowrap">{row.original.cashLine ? codeAmount(row.original.cashLine.credit, row.original.cashLine.currency) : '—'}</span> },
      { id: 'signed', header: 'Signed cash', cell: ({ row }) => <span className="num whitespace-nowrap font-extrabold text-black">{row.original.cashLine ? codeAmount(row.original.cashLine.signed, row.original.cashLine.currency) : '—'}</span> },
      { id: 'status', header: 'Status', cell: ({ row }) => <span title={JOURNAL_STATUS_LABELS[row.original.status]}><JournalChip status={row.original.status} /></span> },
      { id: 'recon', header: 'Recon', cell: ({ row }) => <span className="whitespace-nowrap">{RECON_LABEL[row.original.reconStatus]}</span> },
      {
        id: 'maker',
        header: 'Maker / checker',
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {shortName(row.original.maker.name)} / {row.original.checker ? shortName(row.original.checker.name) : '—'}
          </span>
        ),
      },
      {
        id: 'trace',
        header: '',
        cell: ({ row }) => (
          <button type="button" onClick={(e) => { e.stopPropagation(); onOpenJournal(row.original.id); }} className="whitespace-nowrap text-[13px] font-extrabold text-[#245cff] outline-none hover:underline focus-visible:underline">
            Trace →
          </button>
        ),
      },
    ],
    [account.ref, ccy, onOpenJournal],
  );

  return (
    <OsCard className="p-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <DotTitle>Immutable double-entry cash ledger</DotTitle>
        <div className="flex flex-wrap items-center gap-2.5">
          <ExportMenu dataset="cash-ledger" compact params={{ ...params, accountId: account.id }} />
          <OsButton onClick={onTrace}>
            <Route /> Trace source
          </OsButton>
          <Hint text={canManage ? undefined : 'Needs the cash.manage permission'}>
            <OsButton tone="primary" disabled={!canManage} onClick={onNewJournal}>
              <Plus /> New controlled journal
            </OsButton>
          </Hint>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 divide-x divide-y divide-[#e3e9f1] overflow-hidden rounded-[10px] border border-[#e3e9f1] bg-[#fbfcfe] sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0 [&>*]:border-[#e3e9f1]">
        <Stat label="Opening posted cash">{totals ? money(totals.opening, ccy) : '—'}</Stat>
        <Stat label="Posted inflows">{totals ? money(totals.inflows, ccy) : '—'}</Stat>
        <Stat label="Posted outflows">{totals ? money(totals.outflows, ccy) : '—'}</Stat>
        <Stat label="Closing posted cash">{totals ? money(totals.closing, ccy) : '—'}</Stat>
        <Stat label="Journal integrity">
          {!totals ? (
            '—'
          ) : totals.balanced ? (
            <span className="inline-flex items-center gap-1.5 text-[#0b7a52]">
              <CircleCheck className="size-4" /> Debits = Credits
            </span>
          ) : (
            <span title={`Debits ${money(totals.debits, ccy)} · Credits ${money(totals.credits, ccy)}`} className="inline-flex items-center gap-1.5 text-[#b32b43]">
              <CircleAlert className="size-4" /> Debits ≠ Credits
            </span>
          )}
        </Stat>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FilterSelect label="Period" value={period === 'all' ? undefined : period} onChange={(v) => { setPeriod((v as Period | undefined) ?? 'all'); setPage(1); }} options={PERIODS} />
        {period === 'custom' && (
          <>
            <input type="date" aria-label="From date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className={cn(inputBase, 'num h-9 w-[150px] text-[12.5px]')} />
            <span className="text-[12px] text-[#6d7a8f]">to</span>
            <input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} className={cn(inputBase, 'num h-9 w-[150px] text-[12.5px]')} />
          </>
        )}
        <FilterSelect label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={JOURNAL_STATUSES.map((s) => ({ value: s, label: JOURNAL_STATUS_LABELS[s] }))} />
        <FilterSelect label="Source" value={source} onChange={(v) => { setSource(v); setPage(1); }} options={JOURNAL_SOURCES.map((s) => ({ value: s, label: JOURNAL_SOURCE_LABELS[s] }))} />
        <SearchInput value={q} onChange={setQ} placeholder="Search journal or source reference" className="sm:max-w-[300px]" />
      </div>

      <TableBox>
        <DataTable
          columns={columns}
          data={query.data?.data}
          loading={query.isFetching}
          error={query.error ? (query.error as Error).message : null}
          onRetry={() => query.refetch()}
          meta={query.data?.meta}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
          onRowClick={(j) => onOpenJournal(j.id)}
          emptyTitle={filtered ? 'No journals match these filters' : 'No journals yet'}
          emptyDescription={filtered ? 'Widen the period or clear the status and source filters.' : 'Deposits, trades settled, fees and manual journals post here as soon as they happen.'}
          className="[&_table]:min-w-[1080px] [&_th]:h-[44px] [&_th]:text-[13.5px] [&_th]:font-extrabold [&_th]:normal-case [&_th]:tracking-normal [&_th]:text-black [&_td]:text-[13.5px]"
        />
      </TableBox>
    </OsCard>
  );
}
