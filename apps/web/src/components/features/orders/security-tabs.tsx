'use client';

import * as React from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftRight } from 'lucide-react';
import { ORDER_OPEN_STATUSES, formatDate, formatMoney, formatPercent, formatPrice, formatQuantity, titleCase } from '@nexus/shared';
import { api, type Paged } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/nx/data-table';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { StatusIndicator } from '@/components/nx/status';
import { IndicativeTag, StatusChip } from '@/components/os/os-ui';
import { OrderSheet } from './order-sheet';
import { OrderStatusChip } from './orders-register';
import { ORDER_KEYS, type OrderRow } from './order-types';
import { ORDERS_KEYS, fmtPx, type CandlesResponse, type MarketSecurity, type PositionResponse, type PositionRow } from './types';

const pnlTone = (v: string | number) => (Number(v) > 0 ? 'text-success' : Number(v) < 0 ? 'text-danger' : '');

/* ── Position: REAL holdings across portfolios ─────────────────────────────── */
export function PositionPanel({ security, canCreate, onNewOrder }: { security: MarketSecurity; canCreate: boolean; onNewOrder: () => void }) {
  const q = useQuery({ queryKey: ORDERS_KEYS.position(security.ticker), queryFn: () => api<PositionResponse>(`/insights/orders/${encodeURIComponent(security.ticker)}/position`), staleTime: 30_000 });

  const columns = React.useMemo<ColumnDef<PositionRow>[]>(
    () => [
      {
        id: 'portfolio',
        header: 'Portfolio',
        cell: ({ row }) => (
          <div className="min-w-0">
            <Link href={`/internal/portfolios/${row.original.portfolio.id}`} className="font-bold hover:text-primary hover:underline">
              {row.original.portfolio.ref}
            </Link>
            <div className="truncate text-[12px] text-muted-foreground">
              {row.original.portfolio.name} · {row.original.portfolio.investorName}
            </div>
          </div>
        ),
      },
      { id: 'qty', header: 'Quantity', meta: { align: 'right' }, cell: ({ row }) => <span className="num">{formatQuantity(row.original.quantity)}</span> },
      { id: 'cost', header: 'Avg cost', meta: { align: 'right' }, cell: ({ row }) => <span className="num">{formatPrice(row.original.averageCost)}</span> },
      { id: 'mv', header: 'Market value', meta: { align: 'right' }, cell: ({ row }) => <span className="num font-semibold">{formatMoney(row.original.marketValue, row.original.currency)}</span> },
      { id: 'w', header: 'Weight', meta: { align: 'right' }, cell: ({ row }) => <span className="num">{formatPercent(row.original.weightPct, 1)}</span> },
      {
        id: 'pnl',
        header: 'Unrealised P&L',
        meta: { align: 'right' },
        cell: ({ row }) => (
          <span className={cn('num font-semibold', pnlTone(row.original.unrealisedPnl))}>
            {formatMoney(row.original.unrealisedPnl, row.original.currency)}
            <span className="ml-1.5 text-[12px] font-medium">({formatPercent(row.original.unrealisedPct, 1, { signed: true })})</span>
          </span>
        ),
      },
    ],
    [],
  );

  if (q.isLoading) return <PanelSkeleton rows={5} />;
  if (q.error) return <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div>
      <div className="grid gap-px border-b border-[#e8edf4] bg-[#e8edf4] sm:grid-cols-4">
        {[
          ['Held in', `${d.totals.portfolios} portfolio${d.totals.portfolios === 1 ? '' : 's'}`],
          ['Total quantity', formatQuantity(d.totals.quantity)],
          ['Market value', formatMoney(d.totals.marketValue, security.currency)],
          ['Unrealised P&L', `${formatMoney(d.totals.unrealisedPnl, security.currency)} (${formatPercent(d.totals.unrealisedPct, 1, { signed: true })})`],
        ].map(([label, value], i) => (
          <div key={label} className="bg-white px-5 py-3.5">
            <div className="os-label">{label}</div>
            <div className={cn('num mt-1.5 text-[17px] font-extrabold tracking-[-0.01em]', i === 3 && pnlTone(d.totals.unrealisedPnl))}>{value}</div>
          </div>
        ))}
      </div>
      <DataTable
        columns={columns}
        data={d.holdings}
        emptyTitle={`${security.ticker} is not held in any portfolio`}
        emptyDescription="Place an order to open a position. Holdings update when a fill is recorded."
        emptyAction={canCreate ? <Button variant="secondary" size="sm" onClick={onNewOrder}>New order</Button> : undefined}
        footer={<div className="border-t border-border bg-surface-2 px-4 py-2.5 text-[12px] text-muted-foreground">Real holdings from the book. Value is quantity × current price (simplified MVP valuation). Weight is the share of the portfolio.</div>}
      />
    </div>
  );
}

/* ── Working orders: REAL open orders for the security ─────────────────────── */
export function WorkingOrdersPanel({ security, canCreate, onNewOrder }: { security: MarketSecurity; canCreate: boolean; onNewOrder: () => void }) {
  const [openId, setOpenId] = React.useState<string | null>(null);
  const q = useQuery({
    queryKey: ORDER_KEYS.working(security.id),
    queryFn: () => api<Paged<OrderRow>>('/orders', { query: { securityId: security.id, status: ORDER_OPEN_STATUSES.join(','), pageSize: 50, sort: 'createdAt', order: 'desc' } }),
    placeholderData: keepPreviousData,
  });
  const columns = React.useMemo<ColumnDef<OrderRow>[]>(
    () => [
      { id: 'ref', header: 'Order', cell: ({ row }) => <span className="num font-semibold">{row.original.ref}</span> },
      {
        id: 'portfolio',
        header: 'Portfolio',
        cell: ({ row }) => (
          <Link href={`/internal/portfolios/${row.original.portfolio.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-primary hover:underline">
            {row.original.portfolio.ref}
          </Link>
        ),
      },
      { id: 'side', header: 'Side', cell: ({ row }) => <StatusIndicator tone={row.original.side === 'BUY' ? 'info' : 'warning'}>{titleCase(row.original.side)}</StatusIndicator> },
      {
        id: 'qty',
        header: 'Filled / quantity',
        meta: { align: 'right' },
        cell: ({ row }) => (
          <span className="num">
            <span className="font-semibold">{formatQuantity(row.original.filledQuantity)}</span> / {formatQuantity(row.original.quantity)}
          </span>
        ),
      },
      { id: 'price', header: 'Limit / est. price', meta: { align: 'right' }, cell: ({ row }) => <span className="num">{row.original.limitPrice ? formatPrice(row.original.limitPrice) : row.original.estPrice ? `~${formatPrice(row.original.estPrice)}` : 'Market'}</span> },
      { id: 'amount', header: 'Est. value', meta: { align: 'right' }, cell: ({ row }) => <span className="num font-semibold">{row.original.estValue ? formatMoney(row.original.estValue, row.original.currency, { native: true }) : '—'}</span> },
      { id: 'maker', header: 'Maker', cell: ({ row }) => <span className="text-ink-2">{row.original.createdBy ?? '—'}</span> },
      { id: 'status', header: 'Status', cell: ({ row }) => <OrderStatusChip status={row.original.status} /> },
    ],
    [],
  );
  if (q.isLoading) return <PanelSkeleton rows={4} />;
  if (q.error) return <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />;
  const rows = q.data?.data ?? [];
  if (!rows.length)
    return (
      <EmptyState
        icon={<ArrowLeftRight />}
        title={`No working orders for ${security.ticker}`}
        description="Drafts, orders waiting for approval, and approved or partly filled orders for this security are listed here."
        action={canCreate ? <Button variant="secondary" size="sm" onClick={onNewOrder}>New order</Button> : undefined}
        className="py-16"
      />
    );
  return (
    <>
      <DataTable columns={columns} data={rows} onRowClick={(r) => setOpenId(r.id)} activeId={openId ?? undefined} />
      <OrderSheet id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}

/* ── Research: INDICATIVE note ──────────────────────────────────────────────── */
export function ResearchPanel({ security }: { security: MarketSecurity }) {
  const q = useQuery({ queryKey: ORDERS_KEYS.candles(security.ticker, '3M'), queryFn: () => api<CandlesResponse>(`/insights/orders/${encodeURIComponent(security.ticker)}/candles`, { query: { range: '3M' } }), staleTime: 5 * 60_000 });
  if (q.isLoading) return <PanelSkeleton rows={5} />;
  if (q.error || !q.data) return <ErrorState message={(q.error as Error | null)?.message} onRetry={() => q.refetch()} />;
  const r = q.data.research;
  const tone = r.rating === 'Overweight' ? 'green' : r.rating === 'Underweight' ? 'red' : 'grey';
  return (
    <div className="space-y-5 px-6 py-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-[17px] font-extrabold">Analyst view · {security.ticker}</h3>
        <StatusChip tone={tone}>{r.rating}</StatusChip>
        <IndicativeTag />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ['Reference price (12m)', `${security.currency} ${fmtPx(r.targetPrice)}`],
          ['52-week low', `${security.currency} ${fmtPx(r.range52w.low)}`],
          ['52-week high', `${security.currency} ${fmtPx(r.range52w.high)}`],
        ].map(([label, value]) => (
          <div key={label} className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3">
            <div className="os-label">{label}</div>
            <div className="num mt-1.5 text-[18px] font-extrabold">{value}</div>
          </div>
        ))}
      </div>
      <p className="max-w-[760px] text-[14.5px] leading-relaxed text-[#2e3a4d]">{r.summary}</p>
      <ul className="list-disc space-y-1.5 pl-5 text-[14px] leading-relaxed text-[#2e3a4d]">
        {r.bullets.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
      <p className="text-[12.5px] text-[#6d7a8f]">{r.disclaimer}</p>
    </div>
  );
}

/* ── More metrics popover body ──────────────────────────────────────────────── */
export function MoreMetrics({ security }: { security: MarketSecurity }) {
  const q = useQuery({ queryKey: ORDERS_KEYS.position(security.ticker), queryFn: () => api<PositionResponse>(`/insights/orders/${encodeURIComponent(security.ticker)}/position`), staleTime: 30_000 });
  const t = q.data?.totals;
  const rows: Array<[string, React.ReactNode]> = [
    ['Last price', `${security.currency} ${formatPrice(security.lastPrice)}`],
    ['Price date', formatDate(security.priceDate)],
    ['Price source', security.priceSource],
    ['Held across portfolios', q.isLoading ? '…' : t ? `${formatQuantity(t.quantity)} (${t.portfolios} portfolio${t.portfolios === 1 ? '' : 's'})` : '—'],
    ['Market value', q.isLoading ? '…' : t ? formatMoney(t.marketValue, security.currency) : '—'],
    ['Weight of total AUM', q.isLoading ? '…' : t ? formatPercent(t.weightOfAumPct, 2) : '—'],
  ];
  return (
    <div>
      <div className="os-eyebrow pb-2">Real metrics · {security.ticker}</div>
      <dl className="divide-y divide-[#eceff4]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 py-2 text-[13px]">
            <dt className="text-[#6d7a8f]">{k}</dt>
            <dd className="num text-right font-bold">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[12px] leading-snug text-[#6d7a8f]">From the securities master and the holdings table. Volume, spread and depth need a market-data feed, which the MVP does not have.</p>
    </div>
  );
}
