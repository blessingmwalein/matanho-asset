'use client';

import * as React from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { cn } from '@/lib/utils';
import { HeadroomBars } from '@/components/os/os-charts';
import { OS_COLORS, OsCard, OsCardHeader, OsSegmented } from '@/components/os/os-ui';
import { SECTION_IDS } from './posture-section';
import { fmtX, type RiskOverview } from './types';

const TEAL = '#0a9fa8';
const VIOLET = '#6a5cf6';
const FLOOR = '#d88c16';
const GRID = '#e8edf4';
const AXIS = '#4a5568';

type Horizon = '30' | '60' | '90';
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });

/* ═══ Forward liquidity risk ═══════════════════════════════════════════════════ */
export function ForwardLiquidityCard({ d }: { d: RiskOverview }) {
  const [h, setH] = React.useState<Horizon>('30');
  const f = d.forward;
  const pts = React.useMemo(() => f.points.filter((p) => p.day <= Number(h)), [f.points, h]);
  const chart = React.useMemo(() => pts.map((p) => ({ ...p, tick: shortDate(p.date) })), [pts]);
  const floor = f.floor;
  const minCur = Math.min(...pts.map((p) => p.current));
  const minStress = Math.min(...pts.map((p) => p.stress));
  const headroom = minStress - floor;
  const a = f.assumptions as Record<string, number>;

  const stats = [
    { label: 'Current', value: fmtX(pts[0]!.current), sub: 'Now' },
    { label: 'Minimum current', value: fmtX(minCur), sub: 'Forecast low' },
    { label: 'Minimum stress', value: fmtX(minStress), sub: 'Downside path' },
    { label: 'Headroom to floor', value: `${headroom < 0 ? '−' : ''}${Math.abs(headroom).toFixed(2)}×`, sub: 'Stress minimum', bad: headroom < 0 },
  ];

  return (
    <OsCard id={SECTION_IDS.liquidity} className="scroll-mt-24">
      <OsCardHeader
        eyebrow="Forward liquidity risk"
        title="30-day liquidity cover"
        description={`Rolling 30-day cover against the house floor over the next ${h} days, in the base case and in the downside scenario. Axis labels and legend remain visible at all screen sizes.`}
        actions={
          <OsSegmented
            value={h}
            onChange={setH}
            options={[
              { value: '30', label: '30D' },
              { value: '60', label: '60D' },
              { value: '90', label: '90D' },
            ]}
          />
        }
      />
      <div className="mt-4 border-t border-[#eceff4] px-3 pt-5">
        <div className="h-[330px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ top: 12, right: 28, bottom: 4, left: 4 }}>
              <defs>
                <linearGradient id="riskLiqFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={TEAL} stopOpacity={0.2} />
                  <stop offset="100%" stopColor={TEAL} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="tick" tickLine={false} axisLine={false} tick={{ fontSize: 12.5, fill: AXIS, fontWeight: 600 }} padding={{ left: 18, right: 18 }} interval={chart.length > 8 ? 1 : 0} />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={52}
                tick={{ fontSize: 12.5, fill: AXIS, fontWeight: 600 }}
                tickFormatter={(v: number) => `${v.toFixed(2)}×`}
                domain={[(min: number) => Math.max(0, Math.floor((Math.min(min, floor) - 0.15) * 4) / 4), (max: number) => Math.ceil((Math.max(max, floor) + 0.1) * 4) / 4]}
              />
              <Tooltip
                cursor={{ stroke: '#9fb0c8', strokeDasharray: '3 3' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const r = payload[0]!.payload as { date: string; day: number; current: number; stress: number };
                  return (
                    <div className="min-w-[200px] rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-3 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]">
                      <div className="mb-2 font-extrabold">{r.day === 0 ? `Now · ${shortDate(r.date)}` : `${shortDate(r.date)} · D+${r.day}`}</div>
                      <TipLine color={TEAL} label="Current forecast" value={fmtX(r.current)} />
                      <TipLine color={VIOLET} label="Downside scenario" value={fmtX(r.stress)} />
                      <TipLine color={FLOOR} label="House floor" value={fmtX(floor)} />
                      <div className={cn('mt-1.5 border-t border-[#eceff4] pt-1.5 font-bold', r.stress < floor ? 'text-danger' : 'text-success')}>
                        {r.stress < floor ? 'Stress below floor' : `Stress headroom ${(r.stress - floor).toFixed(2)}×`}
                      </div>
                    </div>
                  );
                }}
              />
              <ReferenceLine y={floor} stroke={FLOOR} strokeDasharray="5 4" strokeWidth={1.6} label={{ value: `House floor ${fmtX(floor)}`, position: 'insideBottomRight', fill: '#8c5a0b', fontSize: 12, fontWeight: 700 }} />
              <Area type="monotone" dataKey="current" stroke="none" fill="url(#riskLiqFill)" isAnimationActive={false} activeDot={false} />
              <Line type="monotone" dataKey="stress" stroke={VIOLET} strokeWidth={2.4} strokeDasharray="6 5" dot={false} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} />
              <Line type="monotone" dataKey="current" stroke={TEAL} strokeWidth={3} dot={{ r: 4, fill: '#fff', stroke: TEAL, strokeWidth: 2 }} activeDot={{ r: 5.5, strokeWidth: 0, fill: TEAL }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid gap-3 px-[22px] pt-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3">
            <div className="os-label text-[11px]">{s.label}</div>
            <div className={cn('num mt-2 text-[19px] font-extrabold tracking-[-0.02em]', s.bad && 'text-danger')}>{s.value}</div>
            <div className="mt-1 text-[12.5px] text-[#6d7a8f]">{s.sub}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[#e8edf4] bg-[#fbfcfe] px-[22px] py-3.5 text-[13.5px] text-[#4a5568]">
        <span className="flex items-center gap-2"><i className="h-[3px] w-6 rounded" style={{ background: TEAL }} /> Current forecast</span>
        <span className="flex items-center gap-2"><i className="h-0 w-6 border-t-[3px] border-dashed" style={{ borderColor: VIOLET }} /> Downside scenario</span>
        <span className="flex items-center gap-2"><i className="h-0 w-6 border-t-[3px] border-dashed" style={{ borderColor: FLOOR }} /> House floor · {fmtX(floor)}</span>
        <span className="ml-auto text-[#6d7a8f]">Hover / tap chart for point detail</span>
      </div>
      <div className="rounded-b-[14px] border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] leading-relaxed text-[#6d7a8f]">
        Calculated by the liquidity engine from portfolio cash, {Math.round((a.fixedIncomeLiquidityFactor ?? 0) * 100)}% of fixed income, the funding-plan sources, issued capital-call notices, forecast items and a {a.baselineOutflowPct}% of book value baseline outflow per 30 days. Distributions are not counted. The downside scenario flexes forecast calls by ×{a.callMultiplier ?? 1}; the same engine gives the limit book, dashboard and private-markets cover.
      </div>
    </OsCard>
  );
}

function TipLine({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-6 py-0.5">
      <span className="flex items-center gap-2 text-[#5a677c]">
        <i className="size-2 rounded-full" style={{ background: color }} />
        {label}
      </span>
      <b className="num font-extrabold">{value}</b>
    </div>
  );
}

/* ═══ Risk budget ═══════════════════════════════════════════════════════════════ */
function Ring({ pct, size = 188 }: { pct: number; size?: number }) {
  const r = size / 2 - 14;
  const c = 2 * Math.PI * r;
  const [hover, setHover] = React.useState(false);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${pct}% of risk budget used`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e8ecf3" strokeWidth={28} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={OS_COLORS.blue}
          strokeWidth={hover ? 32 : 28}
          strokeDasharray={`${(c * Math.min(100, pct)) / 100} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-width 0.15s ease, stroke-dasharray 0.6s ease' }}
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="num text-[30px] font-extrabold leading-none tracking-[-0.03em]">{pct}%</div>
          <div className="mt-1.5 text-[13px] text-[#5a677c]">risk budget</div>
        </div>
      </div>
    </div>
  );
}

export function RiskBudgetCard({ d }: { d: RiskOverview }) {
  const b = d.budget;
  const closest = d.posture.closest;
  const buffer = d.forward.points.length ? Math.min(...d.forward.points.map((p) => p.stress)) - d.forward.floor : 0;
  return (
    <OsCard className="flex flex-col">
      <OsCardHeader eyebrow="Risk budget" title="Budget utilisation" description="Portfolio contribution against approved risk capacity." indicative />
      <div className="mt-4 flex flex-1 flex-wrap items-center gap-x-6 gap-y-6 border-t border-[#eceff4] px-[22px] py-6">
        <div className="mx-auto">
          <Ring pct={b.utilisationPct} />
        </div>
        <div className="min-w-[220px] flex-1">
          <HeadroomBars
            rows={b.rows.map((r) => ({
              key: r.key,
              label: <span className="font-bold text-foreground">{r.label}</span>,
              pct: r.pct,
              tone: r.pct >= 85 ? 'amber' : 'indigo',
              valueLabel: `${r.pct}%`,
              note: r.derived ? 'Derived from real exposure' : 'Sample value',
            }))}
          />
        </div>
      </div>
      <div className="grid gap-3 border-t border-[#eceff4] px-[22px] py-4 sm:grid-cols-3">
        {[
          { label: 'Available budget', value: `${b.availablePct}%`, sub: 'Portfolio capacity remaining' },
          { label: 'Nearest hard limit', value: closest.unit === 'x' ? fmtX(Math.abs(closest.headroom)) : `${Math.abs(closest.headroom).toFixed(2)}%`, sub: `${closest.label} headroom` },
          { label: 'Stress buffer', value: `${buffer < 0 ? '−' : ''}${Math.abs(buffer).toFixed(2)}×`, sub: 'Above liquidity floor' },
        ].map((c) => (
          <div key={c.label} className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3">
            <div className="os-label text-[11px] leading-snug">{c.label}</div>
            <div className="num mt-2 text-[19px] font-extrabold tracking-[-0.02em]">{c.value}</div>
            <div className="mt-1 text-[12.5px] leading-snug text-[#6d7a8f]">{c.sub}</div>
          </div>
        ))}
      </div>
      <p className="border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] leading-relaxed text-[#6d7a8f]">{b.note}</p>
    </OsCard>
  );
}
