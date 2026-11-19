'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatPercent } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { OS_PERIODS } from '@/components/os/os-charts';
import { OsButton, OsCard, OsPageHeader, OsSegmented } from '@/components/os/os-ui';
import { downloadCsv } from '@/components/features/private-markets/format';
import { AttributionCard, BridgeCard, GovernanceCard } from './cards';
import { LockReturnDialog, MethodologyDialog } from './dialogs';
import { PerformanceViews } from './performance-chart';
import type { PerfData, PerfEmpty, PerfPeriod, PerfView } from './types';

const VIEWS: Array<{ key: PerfView; label: string }> = [
  { key: 'cumulative', label: 'Cumulative' },
  { key: 'active', label: 'Active return' },
  { key: 'drawdown', label: 'Drawdown' },
];
const PERIOD_OPTIONS = OS_PERIODS.map((p) => ({ value: p.value as PerfPeriod, label: p.label })).filter((p) => ['1M', '3M', 'YTD', '1Y'].includes(p.value));

const dm = (iso: string | null): string => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '');

export function PerformanceView() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [portfolioId, setPortfolioId] = React.useState<string | undefined>(sp.get('portfolioId') ?? undefined);
  const [period, setPeriod] = React.useState<PerfPeriod>('YTD');
  const [view, setView] = React.useState<PerfView>('cumulative');
  const [methodOpen, setMethodOpen] = React.useState(false);
  const [lockOpen, setLockOpen] = React.useState(false);
  const attrRef = React.useRef<HTMLDivElement>(null);

  const urlId = sp.get('portfolioId') ?? undefined;
  React.useEffect(() => setPortfolioId(urlId), [urlId]);

  const q = useQuery({
    queryKey: ['insights', 'performance', portfolioId ?? 'default', period],
    queryFn: () => api<PerfData | PerfEmpty>('/insights/performance', { query: { portfolioId, period } }),
    placeholderData: keepPreviousData,
  });
  const raw = q.data;
  const data = raw && !raw.empty ? raw : undefined;
  const loading = q.isLoading;

  const choose = (id: string) => {
    setPortfolioId(id);
    router.replace(`${pathname}?portfolioId=${encodeURIComponent(id)}`, { scroll: false });
  };
  const resetPortfolio = () => {
    setPortfolioId(undefined);
    router.replace(pathname, { scroll: false });
  };

  const exportAttribution = () => {
    const a = data?.attribution;
    if (!data || !a) {
      toast.info('Attribution is unavailable: this portfolio has no benchmark index.');
      return;
    }
    const rows: Array<Array<string | number | null>> = a.rows.map((r) => [r.label, r.avgWeight, r.benchmarkWeight, r.allocation, r.selection, r.interaction, r.totalActive, 'Avg weight real; other columns indicative']);
    rows.push([a.other.label, null, null, null, null, null, a.other.total, 'Indicative']);
    rows.push(['Total active return', null, null, null, null, null, a.total, 'Real active return']);
    downloadCsv(`attribution-${data.portfolio.ref}-${data.period}-${data.asOf}.csv`, ['Segment', 'Avg weight %', 'Benchmark weight % (indicative)', 'Allocation bps', 'Selection bps', 'Interaction bps', 'Total active bps', 'Basis'], rows);
  };

  return (
    <>
      <OsPageHeader
        eyebrow="Performance book of record · attribution · official returns"
        title="Performance"
        actions={
          <>
            <OsButton onClick={() => setMethodOpen(true)}>Methodology</OsButton>
            <OsButton onClick={exportAttribution} disabled={!data}>
              Export attribution
            </OsButton>
            <OsButton tone="primary" onClick={() => setLockOpen(true)}>
              Lock official return
            </OsButton>
          </>
        }
      />

      {raw?.empty ? (
        <OsCard>
          <EmptyState title="No active portfolios" description="Performance appears once a portfolio has valuation points." />
        </OsCard>
      ) : q.isError && !data ? (
        <OsCard>
          <ErrorState message={(q.error as Error)?.message} onRetry={() => q.refetch()} />
          {portfolioId && (
            <div className="pb-6 text-center">
              <Button variant="secondary" onClick={resetPortfolio}>
                Show the largest portfolio instead
              </Button>
            </div>
          )}
        </OsCard>
      ) : (
        <div className="space-y-4">
          <InfoStrip data={data} loading={loading} onChoose={choose} />
          <KpiRow data={data} loading={loading} />

          <div className="grid gap-4 xl:grid-cols-[minmax(0,2.27fr)_minmax(0,1fr)]">
            <OsCard className="p-[22px]">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="os-eyebrow">Cumulative performance</div>
                  <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Portfolio vs benchmark</h2>
                  <p className="mt-1.5 text-[13.5px] text-[#5a677c]">Valuation-point returns · simple return, not time-weighted.</p>
                </div>
                <OsSegmented value={period} onChange={setPeriod} options={PERIOD_OPTIONS} />
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div role="tablist" className="inline-flex items-center gap-0.5 rounded-[10px] border border-[#e1e7f0] bg-[#fbfcfe] p-1">
                    {VIEWS.map((v) => (
                      <button
                        key={v.key}
                        role="tab"
                        aria-selected={view === v.key}
                        onClick={() => setView(v.key)}
                        className={cn('h-[34px] rounded-[8px] px-3.5 text-[13.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', view === v.key ? 'bg-[#0f2340] font-extrabold text-white' : 'font-bold text-[#4b5870] hover:text-foreground')}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                  <Button variant="secondary" className="h-[36px] rounded-[10px] border-[#dde4ed] px-3.5 text-[13.5px] font-bold" onClick={() => attrRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                    Open attribution explorer
                  </Button>
                </div>
                <span className="flex items-center gap-2 text-[13px] text-[#5a677c]" title="Series read from PortfolioValuation, the MVP valuation record for this portfolio.">
                  <i className="size-2.5 rounded-full bg-[#2864ff] shadow-[0_0_0_3px_rgba(40,100,255,0.15)]" /> PBOR linked
                </span>
              </div>
              <div className="mt-4 overflow-hidden rounded-[14px] border border-[#e1e7f0] bg-white px-2 pt-3">
                <PerformanceViews points={data?.series} period={period} view={view} loading={loading && !data} />
              </div>
            </OsCard>

            <BridgeCard bridge={data?.bridge} hasBenchmark={data ? data.kpis.benchmarkReturn !== null : true} loading={loading} />
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.82fr)_minmax(0,1fr)]">
            <AttributionCard ref={attrRef} attribution={data?.attribution} loading={loading} onExport={exportAttribution} />
            <GovernanceCard data={data} loading={loading} />
          </div>
        </div>
      )}

      <MethodologyDialog open={methodOpen} onOpenChange={setMethodOpen} />
      <LockReturnDialog open={lockOpen} onOpenChange={setLockOpen} portfolioName={data ? `${data.portfolio.name} (${data.portfolio.ref})` : undefined} />
    </>
  );
}

/* ── Info strip: portfolio picker, period, basis, state ─────────────────────── */
function InfoStrip({ data, loading, onChoose }: { data: PerfData | undefined; loading: boolean; onChoose: (id: string) => void }) {
  const range = data?.range;
  return (
    <div className="os-card grid gap-px overflow-hidden bg-[#eceff4] md:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,0.8fr)]">
      <div className="bg-white px-[18px] py-3.5">
        <label htmlFor="perf-portfolio" className="text-[13px] text-[#6d7a8f]">
          Portfolio
        </label>
        {loading && !data ? (
          <Skeleton className="mt-1 h-5 w-40" />
        ) : (
          <select id="perf-portfolio" value={data?.portfolio.id ?? ''} onChange={(e) => onChoose(e.target.value)} className="-ml-1 mt-0.5 block w-full cursor-pointer truncate rounded-md bg-transparent py-0.5 pl-1 text-[15px] font-extrabold outline-none hover:bg-[#f4f7fc] focus-visible:ring-2 focus-visible:ring-primary/40">
            {data?.portfolios.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.ref})
              </option>
            ))}
          </select>
        )}
      </div>
      <Cell label="Period" value={range && range.from ? `${data!.period} · ${dm(range.from)}–${dm(range.to)}` : undefined} loading={loading && !data} />
      <Cell label="Return basis" value={data?.basis} loading={loading && !data} />
      <Cell label="State" value={data?.state} tone="amber" loading={loading && !data} />
      <div className="flex items-center bg-white px-[18px] py-3.5 xl:justify-end">
        <Link href="/internal/reports" className="whitespace-nowrap text-[14px] font-bold text-[#245cff] hover:underline">
          Open reporting →
        </Link>
      </div>
    </div>
  );
}

function Cell({ label, value, tone, loading }: { label: string; value?: string; tone?: 'amber'; loading?: boolean }) {
  return (
    <div className="bg-white px-[18px] py-3.5">
      <div className="text-[13px] text-[#6d7a8f]">{label}</div>
      {loading ? <Skeleton className="mt-1 h-5 w-32" /> : <div className={cn('mt-0.5 text-[15px] font-extrabold', tone === 'amber' && 'text-[#a66a0a]')}>{value ?? '—'}</div>}
    </div>
  );
}

/* ── KPI strip ───────────────────────────────────────────────────────────────── */
function KpiRow({ data, loading }: { data: PerfData | undefined; loading: boolean }) {
  const k = data?.kpis;
  const cells: Array<{ label: string; value?: string; sub?: string; tone?: 'up' | 'down' }> = [
    { label: 'Portfolio', value: k?.portfolioReturn == null ? '—' : formatPercent(k.portfolioReturn, 2), sub: 'Simple return, not TWR' },
    { label: 'Benchmark', value: k?.benchmarkReturn == null ? '—' : formatPercent(k.benchmarkReturn, 2), sub: data?.portfolio.benchmark ?? 'No benchmark index' },
    { label: 'Active return', value: k?.activeReturn == null ? '—' : formatPercent(k.activeReturn, 2, { signed: true }), sub: data?.period, tone: k?.activeReturn == null ? undefined : k.activeReturn >= 0 ? 'up' : 'down' },
    { label: 'Tracking error', value: k?.trackingError == null ? '—' : formatPercent(k.trackingError, 2), sub: k?.trackingError == null ? 'Needs 4+ periods' : 'Rolling 12m, ex-post' },
    { label: 'Information ratio', value: k?.informationRatio == null ? '—' : k.informationRatio.toFixed(2), sub: 'Rolling 12m' },
    { label: 'Official state', value: data?.state, sub: k ? `${k.pending} validation${k.pending === 1 ? '' : 's'} pending` : undefined },
  ];
  return (
    <div className="os-card grid gap-px overflow-hidden bg-[#eceff4] sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
      {cells.map((c) => (
        <div key={c.label} className="bg-white px-[18px] py-4">
          <div className="text-[13px] text-[#6d7a8f]">{c.label}</div>
          {loading && !data ? <Skeleton className="mt-1.5 h-6 w-20" /> : <div className={cn('num mt-1 text-[22px] font-extrabold leading-tight tracking-[-0.02em]', c.tone === 'up' && 'text-[#087f5b]', c.tone === 'down' && 'text-[#b32b43]')}>{c.value ?? '—'}</div>}
          <div className="mt-0.5 truncate text-[13px] text-[#6d7a8f]">{c.sub ?? ' '}</div>
        </div>
      ))}
    </div>
  );
}
