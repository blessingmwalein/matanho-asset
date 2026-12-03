'use client';

import * as React from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftRight, ShieldCheck } from 'lucide-react';
import { ORDER_STATUSES, ORDER_STATUS_LABELS, ORDER_TYPE_LABELS, P, SIDES, formatDate, formatMoney, formatPrice, formatQuantity, titleCase, type OrderStatus } from '@nexus/shared';
import { api, type Paged } from '@/lib/api';
import { useCan, useSession } from '@/lib/session';
import { useListState } from '@/lib/use-list-state';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/nx/data-table';
import { FilterBar, FilterSelect, SearchInput } from '@/components/nx/filters';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { StatusIndicator } from '@/components/nx/status';
import { ExportMenu } from '@/components/os/export-menu';
import { OsCard, OsCardHeader, PillTabs, StatusChip } from '@/components/os/os-ui';
import type { PortfolioOption } from '@/components/features/portfolios/types';
import { DecisionDialog } from './order-actions';
import { OrderSheet } from './order-sheet';
import { ORDER_KEYS, ORDER_STATUS_CHIP, OUTCOME_CHIP, isOwnOrder, type OrderRow, type OrderSummary } from './order-types';

export function OrderStatusChip({ status }: { status: OrderStatus }) {
  return <StatusChip tone={ORDER_STATUS_CHIP[status]}>{ORDER_STATUS_LABELS[status]}</StatusChip>;
}

function useOrderColumns(extra?: ColumnDef<OrderRow>[]): ColumnDef<OrderRow>[] {
  return React.useMemo<ColumnDef<OrderRow>[]>(
    () => [
      {
        id: 'ref',
        header: 'Order',
        meta: { sortKey: 'ref' },
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="num font-semibold">{row.original.ref}</div>
            <div className="num text-[11px] text-muted-foreground">{formatDate(row.original.createdAt)}</div>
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
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="font-bold">{row.original.security.ticker}</div>
            <div className="max-w-[180px] truncate text-[11px] text-muted-foreground">{row.original.security.name}</div>
          </div>
        ),
      },
      { id: 'side', header: 'Side', meta: { sortKey: 'side' }, cell: ({ row }) => <StatusIndicator tone={row.original.side === 'BUY' ? 'info' : 'warning'}>{titleCase(row.original.side)}</StatusIndicator> },
      {
        id: 'type',
        header: 'Type',
        meta: { sortKey: 'orderType' },
        cell: ({ row }) => (
          <div className="leading-snug">
            <div>{ORDER_TYPE_LABELS[row.original.orderType]}</div>
            {row.original.limitPrice && <div className="num text-[11px] text-muted-foreground">@ {formatPrice(row.original.limitPrice)}</div>}
          </div>
        ),
      },
      {
        id: 'qty',
        header: 'Filled / quantity',
        meta: { sortKey: 'quantity', align: 'right' },
        cell: ({ row }) => (
          <div className="num leading-snug">
            <div>
              <span className="font-semibold">{formatQuantity(row.original.filledQuantity)}</span> / {formatQuantity(row.original.quantity)}
            </div>
            {row.original.avgFillPrice && <div className="text-[11px] text-muted-foreground">avg {formatPrice(row.original.avgFillPrice)}</div>}
          </div>
        ),
      },
      { id: 'value', header: 'Est. value', meta: { sortKey: 'estPrice', align: 'right' }, cell: ({ row }) => <span className="num font-semibold">{row.original.estValue ? formatMoney(row.original.estValue, row.original.currency, { native: true }) : '—'}</span> },
      {
        id: 'pretrade',
        header: 'Limits',
        cell: ({ row }) => (row.original.limitOutcome ? <StatusChip tone={OUTCOME_CHIP[row.original.limitOutcome].tone} className="h-[24px] px-2 text-[11.5px]">{OUTCOME_CHIP[row.original.limitOutcome].label}</StatusChip> : <span className="text-ink-3">Not checked</span>),
      },
      { id: 'maker', header: 'Maker', cell: ({ row }) => <span className="text-ink-2">{row.original.createdBy ?? '—'}</span> },
      { id: 'status', header: 'Status', meta: { sortKey: 'status' }, cell: ({ row }) => <OrderStatusChip status={row.original.status} /> },
      ...(extra ?? []),
    ],
    [extra],
  );
}

const NOTICE = 'Orders are approved here and executed with your broker. Nexus has no broker or exchange connection: fills are entered manually by the order desk, and each fill posts a real trade to the portfolio.';

/** Orders tab: the real order register (`/orders`), filterable by status, side, portfolio and search, with the order drawer. */
export function OrdersRegister({
  onNewOrder,
  initialFilters,
}: {
  onNewOrder: () => void;
  initialFilters?: { status?: string; side?: string; portfolioId?: string };
}) {
  const can = useCan();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const list = useListState({ sort: 'createdAt', pageSize: 15, filters: { status: initialFilters?.status && initialFilters.status !== 'ALL' ? initialFilters.status : undefined, side: initialFilters?.side, portfolioId: initialFilters?.portfolioId } });
  const query = useQuery({ queryKey: ORDER_KEYS.list(list.params), queryFn: () => api<Paged<OrderRow>>('/orders', { query: list.params }), placeholderData: keepPreviousData });
  const summary = useQuery({ queryKey: ORDER_KEYS.summary, queryFn: () => api<OrderSummary>('/orders/summary'), staleTime: 15_000 });
  const portfolios = useQuery({ queryKey: ['portfolio-options'], queryFn: () => api<PortfolioOption[]>('/portfolios/options'), staleTime: 60_000 });
  const columns = useOrderColumns();
  const f = list.state.filters;
  const hasFilters = !!(list.state.q || f.side || f.portfolioId);
  const counts = summary.data?.counts;

  const tabs = [
    { key: 'ALL', label: 'All', count: summary.data?.total },
    ...ORDER_STATUSES.map((s) => ({ key: s as string, label: ORDER_STATUS_LABELS[s], count: counts?.[s] })),
  ];

  return (
    <OsCard>
      <OsCardHeader
        eyebrow="Orders"
        title="Order register"
        description={NOTICE}
        actions={
          <>
            <ExportMenu dataset="orders" compact params={list.params} />
            {can(P.ORDERS_CREATE) && (
              <Button variant="primary" onClick={onNewOrder}>
                <ArrowLeftRight /> New order
              </Button>
            )}
          </>
        }
      />
      <div className="px-[22px] pt-4">
        <PillTabs tabs={tabs} value={f.status ?? 'ALL'} onChange={(v) => list.setFilter('status', v === 'ALL' ? undefined : v)} />
      </div>
      <div className="mt-4 border-t border-[#e8edf4]">
        <FilterBar
          right={
            hasFilters ? (
              <Button variant="tertiary" size="sm" onClick={() => { list.setQ(''); list.setFilter('side', undefined); list.setFilter('portfolioId', undefined); }}>
                Clear filters
              </Button>
            ) : undefined
          }
        >
          <SearchInput value={list.state.q} onChange={list.setQ} placeholder="Search order, ticker, portfolio, note…" />
          <FilterSelect label="Side" value={f.side} onChange={(v) => list.setFilter('side', v)} options={SIDES.map((s) => ({ value: s, label: titleCase(s) }))} />
          <FilterSelect label="Portfolio" value={f.portfolioId} onChange={(v) => list.setFilter('portfolioId', v)} options={(portfolios.data ?? []).map((p) => ({ value: p.id, label: p.ref }))} />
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
          emptyTitle="No orders"
          emptyDescription={hasFilters || f.status ? 'No orders match the current search or filters.' : 'No orders have been created yet.'}
          emptyAction={
            can(P.ORDERS_CREATE) ? (
              <Button variant="secondary" size="sm" onClick={onNewOrder}>
                New order
              </Button>
            ) : undefined
          }
        />
      </div>
      <OrderSheet id={openId} onClose={() => setOpenId(null)} />
    </OsCard>
  );
}

/** Approvals tab: orders waiting for a decision, with Approve / Reject. The API's message (including the maker-checker 403) is shown in the dialog. */
export function ApprovalsPanel() {
  const can = useCan();
  const me = useSession().data?.id;
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [decision, setDecision] = React.useState<{ order: OrderRow; kind: 'approve' | 'reject' } | null>(null);
  const q = useQuery({ queryKey: ORDER_KEYS.approvals, queryFn: () => api<Paged<OrderRow>>('/orders', { query: { status: 'PENDING_APPROVAL', sort: 'createdAt', order: 'asc', pageSize: 50 } }), refetchInterval: 60_000 });
  const summary = useQuery({ queryKey: ORDER_KEYS.summary, queryFn: () => api<OrderSummary>('/orders/summary'), staleTime: 15_000 });
  const canApprove = can(P.ORDERS_APPROVE);

  const actionCol = React.useMemo<ColumnDef<OrderRow>[]>(
    () => [
      {
        id: 'submitted',
        header: 'Submitted',
        cell: ({ row }) => (
          <div className="leading-snug">
            <div>{row.original.submittedBy ?? row.original.createdBy ?? '—'}</div>
            <div className="num text-[11px] text-muted-foreground">{formatDate(row.original.submittedAt)}</div>
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        meta: { align: 'right' },
        cell: ({ row }) => {
          const o = row.original;
          const own = isOwnOrder(o, me);
          if (!canApprove) return <span className="text-[12px] text-muted-foreground">View only</span>;
          return (
            <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
              <Button size="sm" variant="primary" title={own ? 'You created or submitted this order: an independent approver must decide it.' : undefined} onClick={() => setDecision({ order: o, kind: 'approve' })}>
                Approve
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setDecision({ order: o, kind: 'reject' })}>
                Reject
              </Button>
            </div>
          );
        },
      },
    ],
    [canApprove, me],
  );
  const columns = useOrderColumns(actionCol);
  const rows = q.data?.data ?? [];
  const s = summary.data;

  return (
    <OsCard>
      <OsCardHeader
        eyebrow="Approvals"
        title="Orders awaiting approval"
        description={
          s?.makerChecker
            ? 'Maker-checker is on for orders: you cannot approve an order you created or submitted. The server refuses a self-approval and shows you why.'
            : 'Maker-checker is off for orders, but an order that triggers an approval-level limit still needs an approver other than its author.'
        }
        actions={<ExportMenu dataset="orders" compact params={{ status: 'PENDING_APPROVAL', sort: 'createdAt', order: 'asc' }} />}
      />
      <div className="mt-4 border-t border-[#e8edf4]">
        {q.isLoading ? (
          <PanelSkeleton rows={4} />
        ) : q.error ? (
          <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<ShieldCheck />} title="Nothing waiting for approval" description="Submitted orders that need a decision appear here, oldest first. Approved orders move to the order desk for execution." className="py-16" />
        ) : (
          <DataTable columns={columns} data={rows} onRowClick={(r) => setOpenId(r.id)} activeId={openId ?? undefined} footer={s ? <div className="border-t border-border bg-surface-2 px-4 py-2.5 text-[12px] text-muted-foreground">{s.pendingApprovals} pending · {s.awaitingMyDecision} you can decide yourself{s.ownPending ? ` · ${s.ownPending} of your own` : ''}</div> : undefined} />
        )}
      </div>
      <DecisionDialog order={decision?.order ?? null} kind={decision?.kind ?? null} onClose={() => setDecision(null)} />
      <OrderSheet id={openId} onClose={() => setOpenId(null)} />
    </OsCard>
  );
}
