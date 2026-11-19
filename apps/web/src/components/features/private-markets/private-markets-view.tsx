'use client';

import * as React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, Plus } from 'lucide-react';
import { formatCompactMoney } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/menus';
import { Skeleton } from '@/components/ui/controls';
import { ErrorState } from '@/components/nx/layout';
import { IndicativeTag, OsButton, OsCard, OsCardHeader, OsPageHeader } from '@/components/os/os-ui';
import { CashflowForecastCard } from './cashflow-forecast';
import { FundingPlanDialog, LineageDialog, MoreLists, NewInvestmentDialog } from './dialogs';
import { ExceptionsCard } from './exceptions-card';
import { InventoryCard, VehicleSheet, inventoryRows } from './inventory';
import { usdM } from './format';
import { MiniTag } from './ui-bits';
import type { Horizon, PmException, PmOverview, Scenario } from './types';

type Tab = 'overview' | 'investments' | 'cash';
const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'investments', label: 'Investments' },
  { key: 'cash', label: 'Cash planning' },
];

export function PrivateMarketsView() {
  const [scenario, setScenario] = React.useState<Scenario>('base');
  const [horizon, setHorizon] = React.useState<Horizon>('6M');
  const [tab, setTab] = React.useState<Tab>('overview');
  const [newOpen, setNewOpen] = React.useState(false);
  const [lineageOpen, setLineageOpen] = React.useState(false);
  const [planOpen, setPlanOpen] = React.useState(false);
  const [vehicleKey, setVehicleKey] = React.useState<string | null>(null);
  const [info, setInfo] = React.useState<PmException | null>(null);

  const q = useQuery({
    queryKey: ['insights', 'private-markets', scenario, horizon],
    queryFn: () => api<PmOverview>('/insights/private-markets', { query: { scenario, horizon } }),
    placeholderData: keepPreviousData,
  });
  const data = q.data;
  const loading = q.isLoading;
  const vehicle = React.useMemo(() => inventoryRows(data).find((r) => r.key === vehicleKey) ?? null, [data, vehicleKey]);

  const act = (e: PmException) => {
    if (e.target.kind === 'vehicle' && e.target.ref) {
      setTab('investments');
      setVehicleKey(e.target.ref);
    } else if (e.target.kind === 'model') {
      setTab('cash');
    } else setInfo(e);
  };

  const forecastProps = {
    data,
    loading,
    scenario,
    horizon,
    onScenario: setScenario,
    onHorizon: setHorizon,
    onLineage: () => setLineageOpen(true),
    onFundingPlan: () => setPlanOpen(true),
  };

  return (
    <>
      <OsPageHeader
        eyebrow="Private investments · cash · valuations"
        title="Private Markets"
        actions={
          <OsButton tone="primary" onClick={() => setNewOpen(true)}>
            <Plus /> New investment
          </OsButton>
        }
      />

      {q.isError && !data ? (
        <OsCard>
          <ErrorState message={(q.error as Error)?.message} onRetry={() => q.refetch()} />
        </OsCard>
      ) : (
        <>
          <KpiStrip data={data} loading={loading} />

          <TabBar tab={tab} onTab={setTab} data={data} />

          <div className="mt-5">
            {tab === 'overview' && (
              <div className="grid gap-4 xl:grid-cols-[minmax(0,2.03fr)_minmax(0,1fr)]">
                <CashflowForecastCard {...forecastProps} />
                <ExceptionsCard items={data?.exceptions} loading={loading} onAct={act} />
              </div>
            )}
            {tab === 'cash' && (
              <div className="space-y-4">
                <CashflowForecastCard {...forecastProps} />
                <MonthTable data={data} loading={loading} />
              </div>
            )}
            {(tab === 'overview' || tab === 'investments') && (
              <div className={cn(tab === 'overview' && 'mt-4')}>
                <InventoryCard data={data} loading={loading} onOpen={setVehicleKey} />
              </div>
            )}
          </div>
        </>
      )}

      <NewInvestmentDialog open={newOpen} onOpenChange={setNewOpen} />
      <LineageDialog open={lineageOpen} onOpenChange={setLineageOpen} data={data} />
      <FundingPlanDialog open={planOpen} onOpenChange={setPlanOpen} data={data} />
      <VehicleSheet row={vehicle} onClose={() => setVehicleKey(null)} />
      <Dialog open={!!info} onOpenChange={(o) => !o && setInfo(null)}>
        <DialogContent title={info?.title ?? ''} description="Indicative item" size="sm">
          <div className="space-y-3 text-[13px] leading-relaxed text-ink-2">
            <IndicativeTag />
            <p>{info?.detail}.</p>
            <p className="text-muted-foreground">This item belongs to a demonstration vehicle. It is sample data and is not calculated from your records, so there is no underlying record to open.</p>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setInfo(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ── KPI strip (3 cells) ─────────────────────────────────────────────────────── */
function KpiStrip({ data, loading }: { data: PmOverview | undefined; loading: boolean }) {
  const k = data?.kpis;
  const net = k?.netCashflow90d;
  const cells = [
    { label: 'Private NAV', value: k ? formatCompactMoney(k.privateNav, 'USD') : undefined, sub: k ? `${k.pctOfWhole.toFixed(1)}% of whole portfolio` : undefined },
    { label: 'Unfunded commitments', value: k ? formatCompactMoney(k.unfunded, 'USD') : undefined, sub: k ? `${k.vehicles} vehicle${k.vehicles === 1 ? '' : 's'}` : undefined },
    { label: '90-day net cashflow', value: net ? formatCompactMoney(net.value, 'USD') : undefined, sub: net?.scenarioLabel, indicative: true },
  ];
  return (
    <div className="os-card grid overflow-hidden md:grid-cols-3">
      {cells.map((c, i) => (
        <div key={c.label} className={cn('px-[22px] py-[18px]', i > 0 && 'border-t border-[#eceff4] md:border-l md:border-t-0')}>
          <div className="flex items-center justify-between gap-2">
            <div className="text-[14.5px] font-extrabold">{c.label}</div>
            {c.indicative && <MiniTag />}
          </div>
          {loading && !data ? <Skeleton className="mt-2 h-7 w-28" /> : <div className="num mt-2.5 text-[24px] font-extrabold leading-none tracking-[-0.02em]">{c.value ?? '—'}</div>}
          <div className="mt-1.5 text-[13.5px] text-[#4a5568]">{c.sub ?? ' '}</div>
        </div>
      ))}
    </div>
  );
}

/* ── Tabs (Overview / Investments / Cash planning / More popover) ────────────── */
function TabBar({ tab, onTab, data }: { tab: Tab; onTab: (t: Tab) => void; data: PmOverview | undefined }) {
  return (
    <div role="tablist" className="nx-scroll mt-5 flex gap-1 overflow-x-auto border-b border-[#e3e9f1]">
      {TABS.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={tab === t.key}
          onClick={() => onTab(t.key)}
          className={cn('-mb-px shrink-0 border-b-[2.5px] px-[14px] py-[13px] text-[14.5px] outline-none transition-colors focus-visible:text-foreground', tab === t.key ? 'border-[#245cff] font-extrabold text-[#245cff]' : 'border-transparent font-bold text-[#111827] hover:text-[#245cff]')}
        >
          {t.label}
        </button>
      ))}
      <Popover>
        <PopoverTrigger asChild>
          <button className="-mb-px inline-flex shrink-0 items-center gap-1 border-b-[2.5px] border-transparent px-[14px] py-[13px] text-[14.5px] font-bold text-[#4b5870] outline-none transition-colors hover:text-foreground data-[state=open]:text-foreground">
            More <ChevronDown className="size-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(480px,calc(100vw-32px))] p-0">
          <MoreLists data={data} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/* ── Cash planning: month-by-month table ─────────────────────────────────────── */
function MonthTable({ data, loading }: { data: PmOverview | undefined; loading: boolean }) {
  const f = data?.forecast;
  const th = 'whitespace-nowrap border-b border-[#e3e9f1] bg-[#f9fbfd] px-4 py-3 text-left text-[12px] font-bold uppercase tracking-[0.06em] text-[#2e3a4d]';
  const td = 'num border-b border-[#eef1f6] px-4 py-3 text-[13.5px]';
  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader eyebrow="Month by month" title="Cash plan" indicative description="Issued capital-call notices are real. Every other flow comes from the indicative pacing model for the selected scenario." />
      <div className="nx-scroll mt-4 overflow-x-auto border-t border-[#eef1f6]">
        {loading && !f ? (
          <Skeleton className="m-4 h-40" />
        ) : (
          <table className="w-full min-w-[720px] border-collapse">
            <thead>
              <tr>
                <th className={th}>Month</th>
                <th className={cn(th, 'text-right')}>Calls</th>
                <th className={cn(th, 'text-right')}>Fees / other</th>
                <th className={cn(th, 'text-right')}>Distributions</th>
                <th className={cn(th, 'text-right')}>Net flow</th>
                <th className={cn(th, 'text-right')}>Closing liquidity</th>
              </tr>
            </thead>
            <tbody>
              {f?.months.map((m) => (
                <tr key={m.key}>
                  <td className={cn(td, 'font-bold')}>{m.fullLabel}</td>
                  <td className={cn(td, 'text-right')}>
                    {usdM(m.calls)}
                    {m.callsReal > 0 && <div className="text-[11.5px] text-[#6d7a8f]">{usdM(m.callsReal)} issued</div>}
                  </td>
                  <td className={cn(td, 'text-right')}>{usdM(m.fees)}</td>
                  <td className={cn(td, 'text-right')}>{usdM(m.dist)}</td>
                  <td className={cn(td, 'text-right font-bold', m.net < 0 ? 'text-[#b32b43]' : 'text-[#087f5b]')}>{usdM(m.net, 'USD', { signed: true })}</td>
                  <td className={cn(td, 'text-right font-extrabold')}>{usdM(m.closing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </OsCard>
  );
}
