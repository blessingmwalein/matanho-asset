'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { P, formatPercent } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { OS_PERIODS } from '@/components/os/os-charts';
import { OsButton, OsCard, OsPageHeader, OsSegmented, UnderlineTabs } from '@/components/os/os-ui';
import { downloadCsv } from '@/components/features/private-markets/format';
import { BenchmarksPanel } from './benchmarks-panel';
import { AttributionCard, BridgeCard, GovernanceCard } from './cards';
import { LockReturnDialog, MethodologyDialog } from './dialogs';
import { LocksPanel } from './locks-panel';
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
  const can = useCan();
  const [portfolioId, setPortfolioId] = React.useState<string | undefined>(sp.get('portfolioId') ?? undefined);
  const [period, setPeriod] = React.useState<PerfPeriod>('YTD');
  const [view, setView] = React.useState<PerfView>('cumulative');
  const [methodOpen, setMethodOpen] = React.useState(false);
  const [lockOpen, setLockOpen] = React.useState(false);
  const [tab, setTab] = React.useState<'locks' | 'benchmarks'>('locks');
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

  // the chart plots the time-weighted index (flows neutralised) against the benchmark index; points where the chain breaks are dropped
  const chartPoints = React.useMemo(() => (data?.series ?? []).filter((p) => p.twr != null).map((p) => ({ date: p.date, value: p.twr as number, benchmark: p.benchmark })), [data?.series]);
  const valuationDates = React.useMemo(() => (data?.series ?? []).map((p) => p.date), [data?.series]);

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
      toast.info(data?.reasons.attribution ?? 'Attribution is unavailable for this period.');
      return;
    }
    const basis = 'Brinson-Fachler, single period, buy-and-hold price return on reconstructed start holdings';
    const rows: Array<Array<string | number | null>> = a.rows.map((r) => [r.label, r.avgWeight, r.benchmarkWeight, r.portfolioReturn, r.benchmarkReturn, r.allocation, r.selection, r.interaction, r.totalActive, basis]);
    rows.push([a.other.label, null, null, null, null, null, null, null, a.other.total, 'Residual']);
    rows.push(['Active return (time-weighted less benchmark)', null, null, null, null, null, null, null, a.total, data.official ? `Locked ${data.official.ref}` : 'Provisional: not locked']);
    downloadCsv(`attribution-${data.portfolio.ref}-${data.period}-${data.asOf}.csv`, ['Segment', 'Start weight %', 'Benchmark weight %', 'Portfolio return %', 'Benchmark return %', 'Allocation bps', 'Selection bps', 'Interaction bps', 'Total active bps', 'Basis'], rows);
  };

  return (
    <>
      <OsPageHeader
        eyebrow="Performance book of record · attribution · official returns"
        title="Performance"
        actions={
          <>
            <OsButton onClick={() => setMethodOpen(true)}>Methodology</OsButton>
            <OsButton onClick={exportAttribution} disabled={!data?.attribution}>
              Export attribution
            </OsButton>
            <OsButton tone="primary" onClick={() => setLockOpen(true)} disabled={!data}>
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
                  <p className="mt-1.5 text-[13.5px] text-[#5a677c]">Time-weighted · cash flows neutralised · benchmark from stored index levels.</p>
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
                <span className="flex items-center gap-2 text-[13px] text-[#5a677c]" title="Computed from the stored valuation points and recorded external cash flows of this portfolio.">
                  <i className="size-2.5 rounded-full bg-[#2864ff] shadow-[0_0_0_3px_rgba(40,100,255,0.15)]" /> Valuation points + flows
                </span>
              </div>
              <div className="mt-4 overflow-hidden rounded-[14px] border border-[#e1e7f0] bg-white px-2 pt-3">
                <PerformanceViews points={chartPoints} period={period} view={view} loading={loading && !data} />
              </div>
              {data && data.kpis.portfolioReturn == null && data.reasons.portfolioReturn && <p className="mt-3 text-[12.5px] text-[#b32b43]">{data.reasons.portfolioReturn}</p>}
              {data && data.kpis.portfolioReturn != null && data.kpis.benchmarkReturn == null && data.reasons.benchmarkReturn && <p className="mt-3 text-[12.5px] text-[#8c5a0b]">Benchmark: {data.reasons.benchmarkReturn}</p>}
            </OsCard>

            <BridgeCard bridge={data?.bridge} reason={data?.reasons.attribution} loading={loading} />
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.82fr)_minmax(0,1fr)]">
            <AttributionCard ref={attrRef} attribution={data?.attribution} reason={data?.reasons.attribution} loading={loading} onExport={exportAttribution} />
            <GovernanceCard data={data} loading={loading} />
          </div>

          <div className="space-y-4">
            <UnderlineTabs
              tabs={[
                { key: 'locks' as const, label: 'Official returns', count: data?.pendingLocks ? data.pendingLocks : undefined },
                { key: 'benchmarks' as const, label: 'Benchmarks' },
              ]}
              value={tab}
              onChange={setTab}
            />
            {tab === 'locks' ? <LocksPanel portfolioId={data?.portfolio.id} portfolioLabel={data ? data.portfolio.ref : undefined} /> : <BenchmarksPanel portfolio={data?.portfolio} />}
          </div>
        </div>
      )}

      <MethodologyDialog open={methodOpen} onOpenChange={setMethodOpen} method={data?.method} />
      <LockReturnDialog
        open={lockOpen}
        onOpenChange={setLockOpen}
        portfolio={data ? { id: data.portfolio.id, ref: data.portfolio.ref, name: data.portfolio.name } : undefined}
        dates={valuationDates}
        defaultStart={data?.range.from ?? null}
        defaultEnd={data?.range.to ?? null}
        canPrepare={can(P.PERFORMANCE_LOCK)}
      />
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
      <Cell label="State" value={data?.state} detail={data?.stateDetail} tone={data?.official ? 'green' : 'amber'} loading={loading && !data} />
      <div className="flex items-center bg-white px-[18px] py-3.5 xl:justify-end">
        <Link href="/internal/reports" className="whitespace-nowrap text-[14px] font-bold text-[#245cff] hover:underline">
          Open reporting →
        </Link>
      </div>
    </div>
  );
}

function Cell({ label, value, detail, tone, loading }: { label: string; value?: string; detail?: string; tone?: 'amber' | 'green'; loading?: boolean }) {
  return (
    <div className="bg-white px-[18px] py-3.5" title={detail}>
      <div className="text-[13px] text-[#6d7a8f]">{label}</div>
      {loading ? <Skeleton className="mt-1 h-5 w-32" /> : <div className={cn('mt-0.5 text-[15px] font-extrabold', tone === 'amber' && 'text-[#a66a0a]', tone === 'green' && 'text-[#087f5b]')}>{value ?? '—'}</div>}
    </div>
  );
}

/* ── KPI strip ───────────────────────────────────────────────────────────────── */
function KpiRow({ data, loading }: { data: PerfData | undefined; loading: boolean }) {
  const k = data?.kpis;
  const cells: Array<{ label: string; value?: string; sub?: string; tone?: 'up' | 'down'; title?: string }> = [
    { label: 'Portfolio', value: k?.portfolioReturn == null ? '—' : formatPercent(k.portfolioReturn, 2), sub: k?.portfolioReturn == null ? (data?.reasons.portfolioReturn ?? undefined) : k.simpleReturn == null ? 'Time-weighted' : `Time-weighted · simple ${formatPercent(k.simpleReturn, 2)}`, title: data?.reasons.portfolioReturn ?? undefined },
    { label: 'Benchmark', value: k?.benchmarkReturn == null ? '—' : formatPercent(k.benchmarkReturn, 2), sub: k?.benchmarkReturn == null ? (data?.reasons.benchmarkReturn ?? 'No benchmark index') : (data?.portfolio.benchmarkName ?? undefined), title: data?.reasons.benchmarkReturn ?? undefined },
    { label: 'Active return', value: k?.activeReturn == null ? '—' : formatPercent(k.activeReturn, 2, { signed: true }), sub: k?.activeReturn == null ? 'Needs return and benchmark' : data?.period, tone: k?.activeReturn == null ? undefined : k.activeReturn >= 0 ? 'up' : 'down' },
    { label: 'Tracking error', value: k?.trackingError == null ? '—' : formatPercent(k.trackingError, 2), sub: k?.trackingError == null ? 'Needs 3+ monthly periods' : `Rolling ${k.rollingObservations} months, ex-post` },
    { label: 'Information ratio', value: k?.informationRatio == null ? '—' : k.informationRatio.toFixed(2), sub: 'Rolling 12m' },
    { label: 'Official return', value: k?.officialReturn == null ? 'Not locked' : formatPercent(k.officialReturn, 2), sub: data?.official ? `${data.official.ref} · locked` : data?.pendingLocks ? `${data.pendingLocks} awaiting approval` : k ? `${k.pending} check${k.pending === 1 ? '' : 's'} to review` : undefined },
  ];
  return (
    <div className="os-card grid gap-px overflow-hidden bg-[#eceff4] sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
      {cells.map((c) => (
        <div key={c.label} className="bg-white px-[18px] py-4" title={c.title}>
          <div className="text-[13px] text-[#6d7a8f]">{c.label}</div>
          {loading && !data ? <Skeleton className="mt-1.5 h-6 w-20" /> : <div className={cn('num mt-1 text-[22px] font-extrabold leading-tight tracking-[-0.02em]', c.tone === 'up' && 'text-[#087f5b]', c.tone === 'down' && 'text-[#b32b43]')}>{c.value ?? '—'}</div>}
          <div className="mt-0.5 truncate text-[13px] text-[#6d7a8f]">{c.sub ?? ' '}</div>
        </div>
      ))}
    </div>
  );
}
