'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { formatMoney } from '@nexus/shared';
import { OS_COLORS, OsCard, OsCardBody, OsCardHeader } from '@/components/os/os-ui';
import { HeadroomBars, OsDonut, type BarTone } from '@/components/os/os-charts';
import { TimeSeriesChart, type TimeSeriesSeries } from '@/components/os/time-series-chart';
import type { InsightsDashboard } from './types';

const GROUP_COLOR: Record<string, string> = {
  'zw-equity': OS_COLORS.blue,
  fixed: OS_COLORS.violet,
  'usd-equity': OS_COLORS.teal,
  private: OS_COLORS.amber,
  cash: OS_COLORS.grey,
  other: '#c7d0dd',
};
/** Where each allocation group drills into. */
const GROUP_HREF: Record<string, string> = {
  'zw-equity': '/internal/holdings',
  'usd-equity': '/internal/holdings',
  fixed: '/internal/holdings',
  private: '/internal/private-markets',
  cash: '/internal/holdings',
  other: '/internal/holdings',
};

/** Capital topology: allocation donut for the selected scope (real holdings + fund NAV). */
export function CapitalTopology({ data, currency }: { data: InsightsDashboard['topology']; currency: string }) {
  const router = useRouter();
  return (
    <OsCard>
      <OsCardHeader eyebrow="Capital topology" title="Allocation & liquidity" link={{ label: 'Whole portfolio', href: '/internal/portfolios' }} />
      <OsCardBody className="pt-5">
        <OsDonut
          size={172}
          slices={data.slices.map((s) => ({ key: s.key, label: s.label, value: s.value, color: GROUP_COLOR[s.key] }))}
          centerValue={`${data.investedPct.toFixed(1)}%`}
          centerLabel="invested"
          onSelect={(k) => router.push(GROUP_HREF[k] ?? '/internal/holdings')}
        />
        <p className="mt-5 text-[12.5px] text-[#6d7a8f]">Scope value {formatMoney(data.total, currency, { decimals: 0 })}. Click a slice to open the underlying register.</p>
      </OsCardBody>
    </OsCard>
  );
}

/** Mandate headroom: real exposure used against the limit book (flagged indicative only while the block is sample-based). */
export function RiskCapacity({ data }: { data: InsightsDashboard['headroom'] }) {
  const router = useRouter();
  const tones: BarTone[] = ['indigo', 'amber', 'teal', 'teal'];
  return (
    <OsCard>
      <OsCardHeader eyebrow="Risk capacity" title="Mandate headroom" indicative={!!data.indicative} link={{ label: 'Inspect risk', href: '/internal/risk' }} />
      <OsCardBody className="pt-5">
        <HeadroomBars
          rows={data.rows.map((r, i) => ({
            key: r.key,
            label: r.label,
            pct: r.used,
            valueLabel: `${Math.round(r.used)}%`,
            tone: r.state === 'breach' ? 'red' : r.state === 'amber' ? 'amber' : (tones[i] ?? 'teal'),
            note: r.headroom >= 0 ? `${r.headroom.toFixed(2)}% absolute headroom · limit ${r.limit}%${data.indicative ? ' (indicative)' : ''}${r.driver ? ` · ${r.driver}` : ''}` : `${Math.abs(r.headroom).toFixed(2)}% over the ${data.indicative ? 'indicative ' : ''}${r.limit}% limit${r.driver ? ` · ${r.driver}` : ''}`,
          }))}
          onSelect={() => router.push('/internal/risk')}
        />
        <p className="mt-4 text-[12px] leading-snug text-[#6d7a8f]">{data.note}</p>
      </OsCardBody>
    </OsCard>
  );
}

/** Liquidity horizon: rolling 30-day cover from today to D+30 against the policy floor (liquidity engine, distributions not counted). The axis shows calendar dates; the D+n offset is in the tooltip. */
export function LiquidityHorizon({ data }: { data: InsightsDashboard['liquidityHorizon'] }) {
  const byDate = React.useMemo(() => new Map(data.points.filter((p) => p.date).map((p) => [p.date, p])), [data.points]);
  const series = React.useMemo<TimeSeriesSeries[]>(
    () => [
      { id: 'cover', label: '30-day cover', color: OS_COLORS.blue, type: 'area', lineWidth: 3, showPoints: true, data: data.points.filter((p) => p.date).map((p) => ({ time: p.date, value: p.cover })) },
      { id: 'floor', label: 'House floor', color: OS_COLORS.amber, dashed: true, lineWidth: 2, data: data.points.filter((p) => p.date).map((p) => ({ time: p.date, value: data.floor })) },
    ],
    [data.points, data.floor],
  );
  return (
    <OsCard>
      <OsCardHeader eyebrow="Liquidity horizon" title="Near-term cash capacity" link={{ label: 'Cash ledger', href: '/internal/activity' }} />
      <OsCardBody className="pt-3">
        <TimeSeriesChart
          series={series}
          height={230}
          ranges={false}
          legend={false}
          valueFormat={(v) => `${v.toFixed(2)}×`}
          ariaLabel="Rolling 30-day liquidity cover by calendar date against the house floor"
          emptyMessage="No liquidity horizon points yet."
          renderTooltip={({ time }) => {
            const p = byDate.get(time);
            if (!p) return null;
            return (
              <>
                <div className="-mt-1 mb-1 text-[12px] text-[#6d7a8f]">{p.day === 0 ? 'Today (D+0)' : `D+${p.day}`}</div>
                <div className="text-[#5a677c]">
                  30-day cover <b className="num text-foreground">{p.cover.toFixed(2)}×</b>
                </div>
                <div className="text-[#6d7a8f]">
                  Floor {data.floor.toFixed(2)}×{data.floorRef ? ` (${data.floorRef})` : ''}
                </div>
              </>
            );
          }}
        />
        <div className="mt-3 flex items-end justify-between border-t border-[#e8edf4] pt-3.5">
          <div>
            <div className="text-[13.5px] text-[#5a677c]">Minimum cover (house floor)</div>
            <div className="num mt-1 text-[16px] font-extrabold text-[#c4820f]">{data.floor.toFixed(2)}×</div>
          </div>
          <div className="num text-[15px] font-extrabold text-[#0a97a8]">Current {data.current.toFixed(2)}×</div>
        </div>
      </OsCardBody>
    </OsCard>
  );
}
