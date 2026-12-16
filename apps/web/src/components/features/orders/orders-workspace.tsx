'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Info } from 'lucide-react';
import { P, formatPercent } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/menus';
import { ErrorState } from '@/components/nx/layout';
import { OsCard, OsPageHeader, PillTabs } from '@/components/os/os-ui';
import { DOWN, UP } from './candle-chart';
import { OrderTicket } from './order-ticket';
import { ORDER_KEYS, type OrderSummary } from './order-types';
import { ApprovalsPanel, OrdersRegister } from './orders-register';
import { usePriceAlerts } from './price-alerts';
import { PricePanel } from './price-panel';
import { SecurityList } from './security-list';
import { MoreMetrics, PositionPanel, ResearchPanel, WorkingOrdersPanel } from './security-tabs';
import { ORDERS_KEYS, fmtPx, type MarketSecurity, type SecuritiesResponse } from './types';

type PageTab = 'trade' | 'orders' | 'approvals';
type SecTab = 'price' | 'position' | 'working' | 'research';

const PAGE_TABS = [
  { key: 'trade', label: 'Analyse & trade' },
  { key: 'orders', label: 'Orders' },
  { key: 'approvals', label: 'Approvals' },
] as const satisfies ReadonlyArray<{ key: PageTab; label: string }>;

const SEC_TABS = [
  { key: 'price', label: 'Price' },
  { key: 'position', label: 'Position' },
  { key: 'working', label: 'Working orders' },
  { key: 'research', label: 'Research' },
] as const satisfies ReadonlyArray<{ key: SecTab; label: string }>;

const NOTICE = 'Orders are approved in Nexus and executed with your broker. There is no broker or exchange connection: the order desk enters each fill by hand (Record fill), which posts the trade to the portfolio.';

export function OrdersWorkspace() {
  const can = useCan();
  const params = useSearchParams();
  const [pageTab, setPageTab] = React.useState<PageTab>(() => {
    const raw = params.get('tab');
    return raw === 'orders' || raw === 'approvals' || raw === 'trade' ? raw : 'trade';
  });
  const [secTab, setSecTab] = React.useState<SecTab>('price');
  const [selected, setSelected] = React.useState<string | null>(params.get('ticker'));
  const [ticket, setTicket] = React.useState<{ open: boolean; securityId?: string }>({ open: false });
  const alertsApi = usePriceAlerts();
  const summary = useQuery({ queryKey: ORDER_KEYS.summary, queryFn: () => api<OrderSummary>('/orders/summary'), staleTime: 30_000 });
  const pageTabs = React.useMemo(() => PAGE_TABS.map((t) => ({ ...t, count: t.key === 'orders' ? summary.data?.open : t.key === 'approvals' ? summary.data?.pendingApprovals : undefined })), [summary.data]);

  const sec = useQuery({ queryKey: ORDERS_KEYS.securities, queryFn: () => api<SecuritiesResponse>('/insights/orders/securities'), staleTime: 60_000 });
  const securities = React.useMemo(() => sec.data?.securities ?? [], [sec.data]);

  // default selection: ?ticker=, else the security whose stored history is freshest and longest (so the chart opens on a drawn chart, not on
  // a security that only has one daily price), else the first one
  React.useEffect(() => {
    if (!securities.length) return;
    if (selected && securities.some((s) => s.ticker === selected)) return;
    const by = sec.data?.market.bySecurity ?? {};
    const newest = securities.reduce((m, s) => { const d = by[s.ticker]?.lastBar ?? ''; return d > m ? d : m; }, '');
    const cutoff = newest ? new Date(Date.parse(`${newest}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10) : '';
    let best = securities[0]!;
    let bestBars = -1;
    for (const s of securities) {
      const m = by[s.ticker];
      const bars = m && (m.lastBar ?? '') >= cutoff ? m.spark.length : -1;
      if (bars > bestBars) {
        best = s;
        bestBars = bars;
      }
    }
    setSelected(best.ticker);
  }, [securities, selected, sec.data]);

  const security: MarketSecurity | undefined = securities.find((s) => s.ticker === selected);

  // The API fires an alert when its level is reached (it is evaluated whenever the alerts are loaded, and the list refreshes every minute).
  // Toast the ones that fired just now; the bell holds the permanent notification.
  const notified = React.useRef(new Set<string>());
  const alertList = alertsApi.alerts;
  React.useEffect(() => {
    const fresh = alertList.filter((a) => a.triggeredAt && !notified.current.has(a.id) && Date.now() - new Date(a.triggeredAt).getTime() < 2 * 60_000);
    for (const a of fresh) {
      notified.current.add(a.id);
      toast.warning(`${a.ticker} reached your alert level`, { description: `Price is ${a.direction === 'above' ? 'at or above' : 'at or below'} ${fmtPx(a.price)}${a.triggeredPrice ? ` (last ${fmtPx(a.triggeredPrice)})` : ''}. A notification was added to your bell.` });
    }
  }, [alertList]);

  const market = security ? sec.data?.market.bySecurity[security.ticker] : undefined;
  const chg = market?.dayChangePct ?? null;
  const canCreate = can(P.ORDERS_CREATE);
  const openTicket = (securityId?: string) => setTicket({ open: true, securityId });

  return (
    <>
      <OsPageHeader eyebrow="Analyse · decide · execute" title="Orders & Execution" description="Select a security, analyse price, position, liquidity and research, then execute from one controlled order ticket." />
      <PillTabs tabs={pageTabs} value={pageTab} onChange={setPageTab} className="mb-4" />

      {pageTab === 'orders' && <OrdersRegister onNewOrder={() => openTicket()} initialFilters={{ status: params.get('status') ?? undefined, side: params.get('side') ?? undefined, portfolioId: params.get('portfolioId') ?? undefined }} />}
      {pageTab === 'approvals' && <ApprovalsPanel />}

      {pageTab === 'trade' && (
        <div className="grid gap-4 xl:grid-cols-[minmax(320px,0.215fr)_minmax(0,1fr)] xl:items-stretch">
          <OsCard className="relative min-h-[420px] xl:min-h-[640px]">
            <div className="xl:absolute xl:inset-0">
              <SecurityList data={sec.data} loading={sec.isLoading} error={sec.error ? (sec.error as Error).message : null} onRetry={() => sec.refetch()} selected={selected} onSelect={(t) => setSelected(t)} />
            </div>
          </OsCard>

          <OsCard className="overflow-hidden">
            {sec.error ? (
              <ErrorState message={(sec.error as Error).message} onRetry={() => sec.refetch()} />
            ) : !security ? (
              <div className="grid h-[420px] place-items-center text-[14px] text-muted-foreground">{sec.isLoading ? 'Loading securities…' : 'No tradeable securities in the book yet.'}</div>
            ) : (
              <>
                {/* security header */}
                <div className="flex flex-wrap items-start justify-between gap-4 px-6 pb-4 pt-5">
                  <div className="min-w-0">
                    <div className="os-eyebrow">
                      {security.exchange ?? 'OTC'} · {market?.sector ?? security.assetClass}
                    </div>
                    <h2 className="mt-1.5 text-[21px] font-extrabold leading-tight tracking-[-0.02em]">
                      {security.ticker} · {security.name}
                    </h2>
                    <div className="mt-0.5 text-[14px] text-[#6d7a8f]">{security.exchangeName ?? security.exchange ?? 'Unlisted'}</div>
                  </div>
                  <div className="text-right">
                    <div className="num text-[26px] font-extrabold leading-none tracking-[-0.02em]">
                      {security.currency} {fmtPx(Number(security.lastPrice))}
                    </div>
                    <div className="num mt-1.5 text-[13.5px] font-semibold" style={{ color: chg === null ? '#8b97a9' : chg >= 0 ? UP : DOWN }}>
                      {chg === null ? 'Change builds from the second daily price' : `${formatPercent(chg, 2, { signed: true })} today`}
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#e8edf4] px-5 py-4">
                  <PillTabs tabs={SEC_TABS} value={secTab} onChange={setSecTab} />
                </div>

                {/* toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[#e8edf4] bg-[#fbfcfe] px-5 py-3">
                  <div className="min-w-0 text-[14px]">
                    <b className="font-extrabold">Analyse &amp; execute</b>
                    <span className="ml-3 text-[13px] text-[#6d7a8f]">
                      {security.ticker} · {security.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="osSecondary" className="h-[42px] rounded-[11px] px-4 text-[14px] font-bold">
                          More metrics
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-[340px] p-4">
                        <MoreMetrics security={security} />
                      </PopoverContent>
                    </Popover>
                    <Button variant="osPrimary" className="h-[42px] rounded-[11px] px-5 text-[14px] font-bold" disabled={!canCreate} title={canCreate ? 'Open the order ticket for this security' : 'You do not have permission to create orders'} onClick={() => openTicket(security.id)}>
                      New order
                    </Button>
                  </div>
                </div>
                <div className="flex items-start gap-2 border-b border-[#e8edf4] px-5 py-2 text-[12.5px] leading-snug text-[#6d7a8f]">
                  <Info className="mt-px size-3.5 shrink-0" />
                  <span>{NOTICE}</span>
                </div>

                <div className={cn(secTab === 'price' && 'pb-0')}>
                  {secTab === 'price' && <PricePanel security={security} securities={securities} alertsApi={alertsApi} />}
                  {secTab === 'position' && <PositionPanel security={security} canCreate={canCreate} onNewOrder={() => openTicket(security.id)} />}
                  {secTab === 'working' && <WorkingOrdersPanel security={security} canCreate={canCreate} onNewOrder={() => openTicket(security.id)} />}
                  {secTab === 'research' && <ResearchPanel security={security} />}
                </div>
              </>
            )}
          </OsCard>
        </div>
      )}

      <OrderTicket open={ticket.open} onOpenChange={(o) => setTicket((t) => ({ ...t, open: o }))} securityId={ticket.securityId} />
    </>
  );
}
