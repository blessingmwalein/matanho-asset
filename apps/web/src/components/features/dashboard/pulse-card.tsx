'use client';

import * as React from 'react';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { formatPercent, type PerformancePeriod } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { OsCard, OsCardHeader, OsSegmented } from '@/components/os/os-ui';
import { OS_PERIODS, PerformanceCompare, performanceStats } from '@/components/os/os-charts';
import type { InsightsDashboard } from './types';

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'up' | 'down' }) {
  return (
    <div className="min-w-[116px] flex-1 border-l border-[#e6ebf2] px-[18px] py-[14px] first:border-l-0">
      <div className="text-[13.5px] text-[#5a677c]">{label}</div>
      <div className={cn('num mt-1.5 text-[19px] font-extrabold tracking-[-0.02em]', tone === 'up' && 'text-success', tone === 'down' && 'text-danger')}>{value}</div>
    </div>
  );
}

/** Whole-portfolio pulse: composite vs benchmark with period toggle and the four headline stats. */
export function PulseCard({ data, loading }: { data: InsightsDashboard; loading?: boolean }) {
  const [period, setPeriod] = React.useState<PerformancePeriod>('YTD');
  const points = data.performance.points;
  const stats = React.useMemo(() => performanceStats(points, period), [points, period]);
  const flagged = !!data.performance.indicative;

  return (
    <OsCard className="flex flex-col">
      <OsCardHeader
        eyebrow={`${data.scopeLabel} pulse`}
        title="Performance vs benchmark"
        description={`Composite net return across the governed ${data.scopeLabel.toLowerCase()}.${flagged ? ' Sleeve series is indicative.' : ''}`}
        indicative={flagged}
        actions={<OsSegmented value={period as (typeof OS_PERIODS)[number]['value']} onChange={setPeriod} options={OS_PERIODS} />}
      />
      <div className="px-[22px] pb-[22px] pt-4">
        <div className="mb-3 flex w-fit max-w-full flex-wrap overflow-hidden rounded-[12px] border border-[#e6ebf2] bg-[#fcfdff]">
          <Stat label="Composite" value={stats ? formatPercent(stats.composite, 2) : '—'} />
          <Stat label="Benchmark" value={stats ? formatPercent(stats.benchmark, 2) : '—'} />
          <Stat label="Active" value={stats ? formatPercent(stats.active, 2, { signed: true }) : '—'} tone={stats ? (stats.active >= 0 ? 'up' : 'down') : undefined} />
          <Stat label="Volatility" value={stats ? formatPercent(stats.volatility, 1) : '—'} />
        </div>
        <div className="relative">
          <PerformanceCompare points={points} period={period} height={370} loading={loading} />
          <Link href="/internal/performance" className="absolute bottom-[2px] right-0 inline-flex items-center gap-1.5 text-[14px] font-bold text-[#245cff] hover:underline">
            Open attribution <ArrowRight className="size-4" />
          </Link>
        </div>
      </div>
    </OsCard>
  );
}
