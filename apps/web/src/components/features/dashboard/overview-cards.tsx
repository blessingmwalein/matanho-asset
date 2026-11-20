'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@nexus/shared';
import { OS_COLORS, OsCard, OsCardBody, OsCardHeader } from '@/components/os/os-ui';
import { HeadroomBars, OsDonut, type BarTone } from '@/components/os/os-charts';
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

/** Liquidity horizon: rolling 30-day cover from now to T+30 against the policy floor (liquidity engine, distributions not counted). */
export function LiquidityHorizon({ data }: { data: InsightsDashboard['liquidityHorizon'] }) {
  const max = Math.max(...data.points.map((p) => p.cover), data.floor, 1);
  const top = Math.ceil(max + 0.4);
  return (
    <OsCard>
      <OsCardHeader eyebrow="Liquidity horizon" title="Near-term cash capacity" link={{ label: 'Cash ledger', href: '/internal/activity' }} />
      <OsCardBody className="pt-3">
        <div className="h-[230px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data.points} margin={{ top: 14, right: 18, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="liqFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={OS_COLORS.blue} stopOpacity={0.14} />
                  <stop offset="100%" stopColor={OS_COLORS.blue} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#e8edf4" vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12.5, fill: '#4a5568', fontWeight: 600 }} />
              <YAxis tickLine={false} axisLine={false} width={34} domain={[0, top]} allowDecimals={false} tick={{ fontSize: 12.5, fill: '#4a5568', fontWeight: 600 }} tickFormatter={(v: number) => `${v}×`} />
              <ReferenceLine y={data.floor} stroke={OS_COLORS.amber} strokeDasharray="5 4" label={{ value: `Floor ${data.floor.toFixed(2)}×`, position: 'insideBottomRight', fill: '#b4730a', fontSize: 12, fontWeight: 700 }} />
              <Tooltip
                cursor={{ stroke: '#9fb0c8', strokeDasharray: '3 3' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0]!.payload as { label: string; cover: number };
                  return (
                    <div className="rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-2.5 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]">
                      <div className="font-extrabold">{p.label === 'Now' ? 'Today' : p.label}</div>
                      <div className="mt-1 text-[#5a677c]">
                        30-day cover <b className="num text-foreground">{p.cover.toFixed(2)}×</b>
                      </div>
                      <div className="text-[#6d7a8f]">Floor {data.floor.toFixed(2)}×{data.floorRef ? ` (${data.floorRef})` : ''}</div>
                    </div>
                  );
                }}
              />
              <Area type="monotone" dataKey="cover" stroke="none" fill="url(#liqFill)" isAnimationActive={false} activeDot={false} />
              <Line type="monotone" dataKey="cover" stroke={OS_COLORS.blue} strokeWidth={2.5} dot={{ r: 3.5, fill: OS_COLORS.blue, strokeWidth: 0 }} activeDot={{ r: 5.5, strokeWidth: 0 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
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
