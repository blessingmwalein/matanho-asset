'use client';

import * as React from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftRight, Download, FileSpreadsheet, FileText } from 'lucide-react';
import { toast } from 'sonner';
import {
  P,
  SIDES,
  SIMPLIFIED_VALUATION_NOTICE,
  TRANSACTION_STATUSES,
  TRANSACTION_TYPES,
  TRANSACTION_TYPE_LABELS,
  formatDate,
  formatDateTime,
  formatMoney,
  formatPrice,
  formatQuantity,
  titleCase,
} from '@nexus/shared';
import { api, type Paged } from '@/lib/api';
import { useCan } from '@/lib/session';
import { useListState } from '@/lib/use-list-state';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { inputBase } from '@/components/ui/input';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { ActivityTimeline, DetailSection } from '@/components/nx/blocks';
import { DataTable } from '@/components/nx/data-table';
import { FilterBar, FilterSelect, SearchInput } from '@/components/nx/filters';
import { InfoList, InfoRow, Panel, PanelSkeleton } from '@/components/nx/layout';
import { OsButton, OsPageHeader } from '@/components/os/os-ui';
import { StatusIndicator, TransactionStatus } from '@/components/nx/status';
import { downloadCsv } from '@/components/features/operations/csv';
import { TransactionDialog } from './transaction-dialog';
import { portfolioOptionLabel, type PortfolioOption, type TxnRow } from './types';

interface TxnDetail extends TxnRow {
  audit: Array<{ id: string; action: string; actor: string | null; at: string }>;
}

function DateFilter({ label, value, onChange }: { label: string; value: string | undefined; onChange: (v: string | undefined) => void }) {
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
      {label}:
      <input type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} aria-label={label} className={cn(inputBase, 'num h-9 w-[150px] px-2.5 text-[12.5px] text-foreground')} />
    </label>
  );
}

export function ActivityRegister({ initialPortfolioId }: { initialPortfolioId?: string }) {
  const can = useCan();
  const [recording, setRecording] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [exporting, setExporting] = React.useState<null | 'csv' | 'excel' | 'pdf'>(null);
  const list = useListState({ sort: 'tradeDate', filters: { portfolioId: initialPortfolioId } });
  const query = useQuery({
    queryKey: ['transactions', list.params],
    queryFn: () => api<Paged<TxnRow>>('/transactions', { query: list.params }),
    placeholderData: keepPreviousData,
  });
  const portfolios = useQuery({ queryKey: ['portfolio-options'], queryFn: () => api<PortfolioOption[]>('/portfolios/options'), staleTime: 60_000 });

  const columns = React.useMemo<ColumnDef<TxnRow>[]>(
    () => [
      {
        id: 'ref',
        header: 'Reference',
        meta: { sortKey: 'tradeReference' },
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="num font-semibold">{row.original.tradeReference ?? row.original.ref}</div>
            {row.original.tradeReference && <div className="num text-[11px] text-muted-foreground">{row.original.ref}</div>}
          </div>
        ),
      },
      {
        id: 'portfolio',
        header: 'Portfolio',
        meta: { sortKey: 'portfolio' },
        cell: ({ row }) => (
          <Link href={`/internal/portfolios/${row.original.portfolio.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-primary hover:underline">
            {row.original.portfolio.ref}
          </Link>
        ),
      },
      {
        id: 'security',
        header: 'Security',
        meta: { sortKey: 'security' },
        cell: ({ row }) => (row.original.security ? <span className="font-semibold">{row.original.security.ticker}</span> : <span className="text-ink-3">Cash</span>),
      },
      { id: 'type', header: 'Type', meta: { sortKey: 'type' }, cell: ({ row }) => <span className="text-ink-2">{TRANSACTION_TYPE_LABELS[row.original.type]}</span> },
      {
        id: 'side',
        header: 'Side',
        meta: { sortKey: 'side' },
        cell: ({ row }) => (row.original.side ? <StatusIndicator tone={row.original.side === 'BUY' ? 'info' : 'warning'}>{titleCase(row.original.side)}</StatusIndicator> : <span className="text-ink-3">—</span>),
      },
      { id: 'qty', header: 'Quantity', meta: { sortKey: 'quantity', align: 'right' }, cell: ({ row }) => (row.original.type === 'TRADE' ? formatQuantity(row.original.quantity) : '—') },
      { id: 'price', header: 'Price', meta: { sortKey: 'price', align: 'right' }, cell: ({ row }) => (row.original.type === 'TRADE' ? formatPrice(row.original.price) : '—') },
      { id: 'amount', header: 'Amount', meta: { sortKey: 'amount', align: 'right' }, cell: ({ row }) => <span className="font-semibold">{formatMoney(row.original.amount, row.original.currency)}</span> },
      { id: 'date', header: 'Trade date', meta: { sortKey: 'tradeDate' }, cell: ({ row }) => <span className="num">{formatDate(row.original.tradeDate)}</span> },
      { id: 'notes', header: 'Notes', cell: ({ row }) => <span className="block max-w-[200px] truncate text-muted-foreground" title={row.original.notes ?? undefined}>{row.original.notes ?? '—'}</span> },
      { id: 'status', header: 'Status', meta: { sortKey: 'status' }, cell: ({ row }) => <TransactionStatus status={row.original.status} /> },
    ],
    [],
  );

  const f = list.state.filters;
  const hasFilters = !!(list.state.q || f.portfolioId || f.type || f.side || f.status || f.from || f.to);
  const exportedAt = new Date();
  const ymd = exportedAt.toISOString().slice(0, 10);

  const fetchExportRows = React.useCallback(async () => {
    const pageSize = 250;
    let page = 1;
    let totalPages = 1;
    const out: TxnRow[] = [];
    while (page <= totalPages) {
      const res = await api<Paged<TxnRow>>('/transactions', { query: { ...list.params, page, pageSize } });
      out.push(...res.data);
      totalPages = Math.max(1, Math.ceil(res.meta.total / pageSize));
      page += 1;
    }
    return out;
  }, [list.params]);

  const exportRows = (rows: TxnRow[]) =>
    rows.map((r) => [
      r.tradeReference ?? r.ref,
      r.ref,
      r.portfolio.ref,
      r.portfolio.name,
      r.security?.ticker ?? 'Cash',
      TRANSACTION_TYPE_LABELS[r.type],
      r.side ? titleCase(r.side) : '',
      r.type === 'TRADE' ? Number(r.quantity) : '',
      r.type === 'TRADE' ? Number(r.price) : '',
      Number(r.amount),
      r.currency,
      formatDate(r.tradeDate),
      formatDate(r.settlementDate),
      titleCase(r.status),
      r.broker ?? '',
      r.notes ?? '',
    ]);

  const exportHtmlTable = (rows: TxnRow[]) => {
    const head = ['Reference', 'Record', 'Portfolio ref', 'Portfolio name', 'Security', 'Type', 'Side', 'Quantity', 'Price', 'Amount', 'Currency', 'Trade date', 'Settlement date', 'Status', 'Broker', 'Notes'];
    const body = exportRows(rows)
      .map((r) => `<tr>${r.map((v) => `<td>${String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</td>`).join('')}</tr>`)
      .join('');
    return `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
  };

  const runExport = async (fmt: 'csv' | 'excel' | 'pdf') => {
    try {
      setExporting(fmt);
      const rows = await fetchExportRows();
      if (rows.length === 0) {
        toast.info('No activity rows match the current filters.');
        return;
      }
      if (fmt === 'csv') {
        downloadCsv(`investment-activity-${ymd}.csv`, [['Reference', 'Record', 'Portfolio ref', 'Portfolio name', 'Security', 'Type', 'Side', 'Quantity', 'Price', 'Amount', 'Currency', 'Trade date', 'Settlement date', 'Status', 'Broker', 'Notes'], ...exportRows(rows)]);
        toast.success(`Exported ${rows.length} row${rows.length === 1 ? '' : 's'} to CSV.`);
        return;
      }
      if (fmt === 'excel') {
        const html = `<html><head><meta charset="utf-8"/><style>body{font-family:Segoe UI,Arial,sans-serif;font-size:12px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d5deea;padding:6px 8px;text-align:left}th{background:#f5f8fc;font-weight:700}</style></head><body><h3>Investment Activity (${ymd})</h3>${exportHtmlTable(rows)}</body></html>`;
        const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `investment-activity-${ymd}.xls`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.success(`Exported ${rows.length} row${rows.length === 1 ? '' : 's'} to Excel.`);
        return;
      }
      const w = window.open('', '_blank', 'noopener,noreferrer,width=1200,height=900');
      if (!w) {
        toast.error('The PDF preview was blocked by the browser. Allow popups and try again.');
        return;
      }
      w.document.write(`<html><head><meta charset="utf-8"/><title>Investment Activity ${ymd}</title><style>body{font-family:Segoe UI,Arial,sans-serif;margin:20px;font-size:11px}h2{margin:0 0 12px 0}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d5deea;padding:5px 6px;text-align:left}th{background:#f5f8fc;font-weight:700}</style></head><body><h2>Investment Activity (${ymd})</h2>${exportHtmlTable(rows)}</body></html>`);
      w.document.close();
      w.focus();
      w.print();
      toast.success(`Prepared ${rows.length} row${rows.length === 1 ? '' : 's'} for PDF print/download.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export failed. Try again.');
    } finally {
      setExporting(null);
    }
  };

  return (
    <>
      <OsPageHeader
        eyebrow="Portfolios · Investment activity"
        title="Investment Activity"
        description="Trades and cash events across all portfolios. Completed transactions update holdings and the portfolio valuation."
        actions={
          <>
            <OsButton onClick={() => void runExport('csv')} loading={exporting === 'csv'}>
              <Download /> Export CSV
            </OsButton>
            <OsButton onClick={() => void runExport('excel')} loading={exporting === 'excel'}>
              <FileSpreadsheet /> Export Excel
            </OsButton>
            <OsButton onClick={() => void runExport('pdf')} loading={exporting === 'pdf'}>
              <FileText /> Print / PDF
            </OsButton>
            {can(P.TRANSACTIONS_RECORD) && (
              <OsButton tone="primary" onClick={() => setRecording(true)}>
                <ArrowLeftRight /> Record cash event
              </OsButton>
            )}
          </>
        }
      />
      <Panel>
        <FilterBar right={hasFilters ? <Button variant="tertiary" size="sm" onClick={list.reset}>Clear filters</Button> : undefined}>
          <SearchInput value={list.state.q} onChange={list.setQ} placeholder="Search reference, security, portfolio, broker…" />
          <FilterSelect label="Portfolio" value={f.portfolioId} onChange={(v) => list.setFilter('portfolioId', v)} options={(portfolios.data ?? []).map((p) => ({ value: p.id, label: portfolioOptionLabel(p) }))} />
          <FilterSelect label="Type" value={f.type} onChange={(v) => list.setFilter('type', v)} options={TRANSACTION_TYPES.map((t) => ({ value: t, label: TRANSACTION_TYPE_LABELS[t] }))} />
          <FilterSelect label="Side" value={f.side} onChange={(v) => list.setFilter('side', v)} options={SIDES.map((s) => ({ value: s, label: titleCase(s) }))} />
          <FilterSelect label="Status" value={f.status} onChange={(v) => list.setFilter('status', v)} options={TRANSACTION_STATUSES.map((s) => ({ value: s, label: titleCase(s) }))} />
          <DateFilter label="From" value={f.from} onChange={(v) => list.setFilter('from', v)} />
          <DateFilter label="To" value={f.to} onChange={(v) => list.setFilter('to', v)} />
        </FilterBar>
        <DataTable
          columns={columns}
          data={query.data?.data}
          loading={query.isFetching}
          error={query.error ? (query.error as Error).message : null}
          onRetry={() => query.refetch()}
          meta={query.data?.meta}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          sort={list.state.sort}
          order={list.state.order}
          onSort={list.onSort}
          onRowClick={(r) => setOpenId(r.id)}
          activeId={openId ?? undefined}
          emptyTitle="No transactions"
          emptyDescription="No transactions match the current search or filters."
          emptyAction={can(P.TRANSACTIONS_RECORD) ? <Button variant="secondary" size="sm" onClick={() => setRecording(true)}>Record cash event</Button> : undefined}
          footer={<div className="border-t border-border bg-surface-2 px-3 py-2.5 text-[11.5px] text-muted-foreground">{SIMPLIFIED_VALUATION_NOTICE}</div>}
        />
      </Panel>
      <TransactionDialog open={recording} onOpenChange={setRecording} />
      <TransactionSheet id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}

function TransactionSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['transaction', id], queryFn: () => api<TxnDetail>(`/transactions/${id}`), enabled: !!id });
  const t = q.data;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      {id && (
        <SheetContent eyebrow="Investment transaction" title={t ? t.tradeReference ?? t.ref : 'Transaction'} description={t ? `${t.ref} · ${TRANSACTION_TYPE_LABELS[t.type]}` : undefined}>
          {!t ? (
            <PanelSkeleton rows={6} />
          ) : (
            <>
              <DetailSection title="Details">
                <InfoList>
                  <InfoRow label="Portfolio">
                    <Link href={`/internal/portfolios/${t.portfolio.id}`} className="text-primary hover:underline">
                      {t.portfolio.ref} · {t.portfolio.name}
                    </Link>
                  </InfoRow>
                  <InfoRow label="Security">{t.security ? `${t.security.ticker} · ${t.security.name}` : 'Cash'}</InfoRow>
                  <InfoRow label="Type">{TRANSACTION_TYPE_LABELS[t.type]}{t.side ? ` · ${titleCase(t.side)}` : ''}</InfoRow>
                  {t.type === 'TRADE' && <InfoRow label="Quantity" mono>{formatQuantity(t.quantity)}</InfoRow>}
                  {t.type === 'TRADE' && <InfoRow label="Price" mono>{formatPrice(t.price)}</InfoRow>}
                  <InfoRow label="Amount" mono>{formatMoney(t.amount, t.currency)}</InfoRow>
                  <InfoRow label="Trade date" mono>{formatDate(t.tradeDate)}</InfoRow>
                  <InfoRow label="Settlement" mono>{formatDate(t.settlementDate)}</InfoRow>
                  <InfoRow label="Broker">{t.broker}</InfoRow>
                  <InfoRow label="Status"><TransactionStatus status={t.status} /></InfoRow>
                  <InfoRow label="Notes">{t.notes}</InfoRow>
                </InfoList>
              </DetailSection>
              <DetailSection title="Audit trail" description="Recorded changes for this transaction.">
                <ActivityTimeline items={t.audit.map((a) => ({ id: a.id, title: titleCase(a.action), at: a.at, actor: a.actor }))} empty="No audit events." />
              </DetailSection>
            </>
          )}
        </SheetContent>
      )}
    </Sheet>
  );
}
