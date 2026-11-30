'use client';

import * as React from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileText, SlidersHorizontal, BriefcaseBusiness } from 'lucide-react';
import {
  formatCompactMoney,
  formatDate,
  formatPercent,
} from '@nexus/shared';
import { api } from '@/lib/api';
import { Money } from '@/lib/display-currency';
import { Skeleton } from '@/components/ui/controls';
import { OS_COLORS, GlanceStrip, OsButton, OsCard, OsKpiCard, OsPageHeader, PillTabs, ScopeChips, waveFrom } from '@/components/os/os-ui';
import { ErrorState } from '@/components/nx/layout';
import { DecisionPulse } from './decision-pulse';
import { CapitalTopology, LiquidityHorizon, RiskCapacity } from './overview-cards';
import { PulseCard } from './pulse-card';
import { DecisionsControlsTab, PerformanceTab, RiskLiquidityTab } from './dashboard-tabs';
import type { DashboardOverview, DashboardScope, InsightsDashboard } from './types';

const SCOPES: ReadonlyArray<{ key: DashboardScope; label: string }> = [
  { key: 'whole', label: 'Whole portfolio' },
  { key: 'listed', label: 'Listed equity' },
  { key: 'fixed', label: 'Fixed income' },
  { key: 'private', label: 'Private markets' },
  { key: 'liquidity', label: 'Liquidity' },
];

type TabKey = 'overview' | 'performance' | 'risk' | 'decisions';

const catTime = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Harare', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)} CAT`;
};

function DashboardSkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[122px] rounded-[14px]" />
        ))}
      </div>
      <Skeleton className="h-[92px] rounded-[14px]" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2.6fr)_minmax(0,1fr)]">
        <Skeleton className="h-[560px] rounded-[14px]" />
        <Skeleton className="h-[560px] rounded-[14px]" />
      </div>
    </div>
  );
}

function KpiRow({ d }: { d: InsightsDashboard }) {
  const k = d.kpis;
  const ret = k.activeReturn;
  return (
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">
      <OsKpiCard
        label="Assets under management"
        value={<Money compact value={k.aum.value} currency={d.currency} />}
        sub={k.aum.sub}
        spark={k.aum.spark}
        sparkColor={OS_COLORS.blue}
      />
      <OsKpiCard
        label="Active return"
        value={ret.active === null ? '—' : formatPercent(ret.active, 2, { signed: true })}
        sub={ret.composite === null ? 'No YTD history yet' : `${formatPercent(ret.composite, 2)} composite vs ${ret.benchmark === null ? 'n/a' : formatPercent(ret.benchmark, 2)}`}
        spark={ret.spark}
        sparkColor={OS_COLORS.blue}
        indicative={!!ret.indicative}
      />
      <OsKpiCard
        label="One-day risk"
        value={k.oneDayRisk.varPct === null ? '—' : `${k.oneDayRisk.varPct.toFixed(2)}%`}
        sub={k.oneDayRisk.varPct === null ? 'Not enough price history' : `${k.oneDayRisk.confidence}% VaR${k.oneDayRisk.observations ? ` · ${k.oneDayRisk.observations} obs` : ''}`}
        indicative={!!k.oneDayRisk.indicative}
      />
      <OsKpiCard label="Liquidity cover" value={`${k.liquidityCover.cover.toFixed(2)}×`} sub={k.liquidityCover.sub} spark={d.liquidityHorizon.points.map((p) => p.cover)} sparkColor={OS_COLORS.teal} />
      <OsKpiCard label="Private NAV" value={`${k.privateNav.pct.toFixed(1)}%`} sub={k.privateNav.sub} spark={waveFrom(31 + Math.round(k.privateNav.pct), 14, 0.2)} sparkColor={OS_COLORS.amber} href="/internal/private-markets" />
      <OsKpiCard
        label="Approval queue"
        value={k.approvals.total}
        sub={`${k.approvals.applications} applications · ${k.approvals.statements} statements · ${k.approvals.exceptions} exceptions`}
        spark={waveFrom(53 + k.approvals.total, 14, -0.1)}
        sparkColor={OS_COLORS.red}
        tint="pink"
      />
    </div>
  );
}

function Glance({ d }: { d: InsightsDashboard }) {
  const g = d.glance;
  const next = g.capitalCalls.next;
  return (
    <GlanceStrip
      lead={{ eyebrow: 'Today at a glance', title: 'Decisions, liquidity and client obligations', body: 'Independent matching work stays in its dedicated control workspace.' }}
      cells={[
        { label: 'Applications to review', value: g.applications.count, sub: `${g.applications.underReview} under review · ${g.applications.infoRequested} awaiting information`, href: '/internal/onboarding' },
        { label: 'Statements awaiting approval', value: g.statements.count, sub: `${g.statements.approvedUnpublished} approved · awaiting publication`, href: '/internal/reports/investor' },
        {
          label: 'Capital calls due',
          value: g.capitalCalls.count ? formatCompactMoney(g.capitalCalls.amount, d.currency) : 'None',
          sub: g.capitalCalls.count ? `${g.capitalCalls.count} call${g.capitalCalls.count === 1 ? '' : 's'}${next?.dueDate ? ` · next due ${formatDate(next.dueDate)}` : ''}` : 'No calls outstanding',
          href: '/internal/service',
        },
        { label: 'Client activation', value: `${g.activation.ready} ready`, sub: `${g.activation.outstanding} evidence item${g.activation.outstanding === 1 ? '' : 's'} outstanding`, href: '/internal/investors' },
      ]}
    />
  );
}

export function DashboardView() {
  const [scope, setScope] = React.useState<DashboardScope>('whole');
  const [tab, setTab] = React.useState<TabKey>('overview');

  const insights = useQuery({
    queryKey: ['dashboard', 'insights', scope],
    queryFn: () => api<InsightsDashboard>('/insights/dashboard', { query: { scope } }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const overview = useQuery({ queryKey: ['dashboard', 'overview'], queryFn: () => api<DashboardOverview>('/dashboard/overview'), refetchInterval: 60_000 });
  const d = insights.data;
  const decisionsCount = overview.data?.queue.total ?? d?.kpis.approvals.total;

  const openWork = React.useCallback(() => {
    setTab('decisions');
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return (
    <>
      <OsPageHeader
        live
        eyebrow="Global investment office"
        title="Global Investment Office"
        actions={
          <>
            <OsButton asChild>
              <Link href="/internal/risk">
                <SlidersHorizontal /> Run scenario
              </Link>
            </OsButton>
            <OsButton onClick={openWork}>
              <BriefcaseBusiness /> My work
            </OsButton>
            <OsButton tone="primary" asChild>
              <Link href="/internal/reports/investor">
                <FileText /> Investment pack
              </Link>
            </OsButton>
          </>
        }
      />

      <div className="grid gap-4">
        <ScopeChips
          items={SCOPES}
          value={scope}
          onChange={setScope}
          right={
            <span className="inline-flex items-center gap-2">
              <i className="size-2 rounded-full bg-success" aria-hidden /> Books synchronized <b className="num font-extrabold text-foreground">{catTime(d?.syncedAt ?? null)}</b>
            </span>
          }
        />

        {insights.isLoading ? (
          <DashboardSkeleton />
        ) : insights.error || !d ? (
          <OsCard>
            <ErrorState message={(insights.error as Error | null)?.message} onRetry={() => insights.refetch()} />
          </OsCard>
        ) : (
          <div className={insights.isPlaceholderData ? 'grid gap-4 opacity-70 transition-opacity' : 'grid gap-4 transition-opacity'}>
            <KpiRow d={d} />
            <PillTabs
              tabs={[
                { key: 'overview', label: 'Overview' },
                { key: 'performance', label: 'Performance' },
                { key: 'risk', label: 'Risk & liquidity' },
                { key: 'decisions', label: 'Decisions & controls', count: decisionsCount },
              ]}
              value={tab}
              onChange={setTab}
            />

            {tab === 'overview' && (
              <>
                <Glance d={d} />
                <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,2.62fr)_minmax(0,1fr)]">
                  <PulseCard data={d} />
                  <DecisionPulse data={d.decisions} currency={d.currency} onAllWork={openWork} />
                </div>
                <div className="grid items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,1fr)]">
                  <CapitalTopology data={d.topology} currency={d.currency} />
                  <RiskCapacity data={d.headroom} />
                  <div className="lg:col-span-2 xl:col-span-1">
                    <LiquidityHorizon data={d.liquidityHorizon} />
                  </div>
                </div>
              </>
            )}
            {tab === 'performance' && <PerformanceTab data={d} />}
            {tab === 'risk' && <RiskLiquidityTab data={d} />}
            {tab === 'decisions' &&
              (overview.isLoading ? (
                <Skeleton className="h-[420px] rounded-[14px]" />
              ) : overview.error ? (
                <OsCard>
                  <ErrorState message="Could not load the work queue." onRetry={() => overview.refetch()} />
                </OsCard>
              ) : (
                <DecisionsControlsTab data={d} overview={overview.data} onAllWork={openWork} />
              ))}
          </div>
        )}
      </div>
    </>
  );
}
