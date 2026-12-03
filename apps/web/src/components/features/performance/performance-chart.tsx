'use client';

import * as React from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatPercent } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { sliceForPeriod, type PerformancePoint } from '@/components/nx/charts';
import { OS_COLORS } from '@/components/os/os-ui';
import { TimeSeriesChart, type TimeSeriesSeries } from '@/components/os/time-series-chart';
import { Skeleton } from '@/components/ui/controls';
import type { PerfPeriod, PerfView } from './types';

const GRID = '#e8edf4';
const AXIS = '#4a5568';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface PerfRow {
  date: string;
  /** cumulative portfolio return since window start (%) */
  p: number;
  /** cumulative benchmark return (%) */
  b: number | null;
  /** cumulative active return (percentage points) */
  active: number | null;
  activePos: number | null;
  activeNeg: number | null;
  /** drawdown from running peak (%) */
  ddP: number;
  ddB: number | null;
}

export function buildPerfRows(points: PerformancePoint[] | undefined, period: PerfPeriod): PerfRow[] {
  const w = sliceForPeriod(points ?? [], period);
  if (w.length < 2) return [];
  const v0 = w[0]!.value || 1;
  const b0 = w[0]!.benchmark || 0;
  let peakP = 1;
  let peakB = 1;
  return w.map((pt) => {
    const idxP = pt.value / v0;
    const idxB = pt.benchmark != null && b0 ? pt.benchmark / b0 : null;
    peakP = Math.max(peakP, idxP);
    if (idxB != null) peakB = Math.max(peakB, idxB);
    const p = (idxP - 1) * 100;
    const b = idxB == null ? null : (idxB - 1) * 100;
    const active = b == null ? null : p - b;
    return {
      date: pt.date,
      p,
      b,
      active,
      activePos: active == null ? null : Math.max(active, 0),
      activeNeg: active == null ? null : Math.min(active, 0),
      ddP: (idxP / peakP - 1) * 100,
      ddB: idxB == null ? null : (idxB / peakB - 1) * 100,
    };
  });
}

const fmtTick = (d: string, long: boolean): string => {
  const dt = new Date(`${d}T00:00:00Z`);
  return long ? `${MONTHS[dt.getUTCMonth()]} '${String(dt.getUTCFullYear()).slice(2)}` : `${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]}`;
};
const fmtLong = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Three interactive views over the real valuation series: cumulative return vs benchmark (the shared TradingView-style
 * TimeSeriesChart: date axis, crosshair, zoom and pan; the period chips on the page choose the window), cumulative active return,
 * and drawdown from the running peak (recharts). Hover shows exact values. The legend row reports the end values.
 */
export function PerformanceViews({ points, period, view, loading, height = 380 }: { points: PerformancePoint[] | undefined; period: PerfPeriod; view: PerfView; loading?: boolean; height?: number }) {
  const rows = React.useMemo(() => buildPerfRows(points, period), [points, period]);
  if (loading) return <Skeleton className="w-full" style={{ height: height + 52 }} />;
  if (rows.length < 2) return <div className="grid place-items-center text-[13px] text-muted-foreground" style={{ height: height + 52 }}>No valuation history in this window yet.</div>;

  const last = rows[rows.length - 1]!;
  const span = (Date.parse(last.date) - Date.parse(rows[0]!.date)) / 86400000;
  const long = span > 75;
  const hasBench = rows.some((r) => r.b != null);

  const vals =
    view === 'cumulative' ? rows.flatMap((r) => [r.p, r.b ?? r.p, 0]) : view === 'active' ? rows.map((r) => r.active ?? 0).concat(0) : rows.flatMap((r) => [r.ddP, r.ddB ?? 0, 0]);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = Math.max(0.5, (hi - lo) * 0.14);
  const domain: [number, number] = view === 'drawdown' ? [Math.floor((lo - pad) * 2) / 2, 0] : [Math.floor((lo - pad) * 2) / 2, Math.ceil((hi + pad) * 2) / 2];
  const maxDdP = Math.min(...rows.map((r) => r.ddP));
  const maxDdB = hasBench ? Math.min(...rows.map((r) => r.ddB ?? 0)) : null;

  return (
    <div>
      {view === 'cumulative' ? (
        <CumulativeChart rows={rows} height={height} hasBench={hasBench} />
      ) : (
      <div style={{ height }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 14, right: 18, bottom: 4, left: 0 }}>
            <defs>
              <linearGradient id="perfDdFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={OS_COLORS.red} stopOpacity={0.02} />
                <stop offset="100%" stopColor={OS_COLORS.red} stopOpacity={0.22} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fontSize: 12.5, fill: AXIS, fontWeight: 600 }} tickFormatter={(d: string) => fmtTick(d, long)} minTickGap={44} padding={{ left: 8 }} />
            <YAxis tickLine={false} axisLine={false} width={48} domain={domain} tickCount={6} tick={{ fontSize: 12.5, fill: AXIS, fontWeight: 600 }} tickFormatter={(v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`} />
            <ReferenceLine y={0} stroke="#c3cddb" />
            <Tooltip
              cursor={{ stroke: '#9fb0c8', strokeDasharray: '3 3' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0]!.payload as PerfRow;
                return (
                  <div className="min-w-[200px] rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-3 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]">
                    <div className="mb-2 font-extrabold">{fmtLong(r.date)}</div>
                    {view === 'active' && (r.active == null ? <div className="text-[#6d7a8f]">No benchmark index on this date.</div> : <Tip label="Cumulative active" value={`${formatPercent(r.active, 2, { signed: true })}`} tone={r.active >= 0 ? 'up' : 'down'} />)}
                    {view === 'drawdown' && (
                      <>
                        <Tip color={OS_COLORS.red} label="Portfolio drawdown" value={formatPercent(r.ddP, 2)} />
                        {r.ddB != null && <Tip color={OS_COLORS.benchmark} label="Benchmark drawdown" value={formatPercent(r.ddB, 2)} />}
                      </>
                    )}
                  </div>
                );
              }}
            />
            {view === 'active' && (
              <>
                <Area type="monotone" dataKey="activePos" stroke="none" fill={OS_COLORS.green} fillOpacity={0.14} isAnimationActive={false} activeDot={false} baseValue={0} connectNulls tooltipType="none" />
                <Area type="monotone" dataKey="activeNeg" stroke="none" fill={OS_COLORS.red} fillOpacity={0.16} isAnimationActive={false} activeDot={false} baseValue={0} connectNulls tooltipType="none" />
                <Line type="monotone" dataKey="active" stroke={OS_COLORS.blue} strokeWidth={3} dot={false} activeDot={{ r: 5, strokeWidth: 0 }} isAnimationActive={false} connectNulls />
              </>
            )}
            {view === 'drawdown' && (
              <>
                <Area type="monotone" dataKey="ddP" stroke="none" fill="url(#perfDdFill)" isAnimationActive={false} activeDot={false} tooltipType="none" />
                {hasBench && <Line type="monotone" dataKey="ddB" stroke={OS_COLORS.benchmark} strokeWidth={2} strokeDasharray="6 5" dot={false} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} connectNulls />}
                <Line type="monotone" dataKey="ddP" stroke={OS_COLORS.red} strokeWidth={3} dot={false} activeDot={{ r: 5, strokeWidth: 0 }} isAnimationActive={false} />
              </>
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-[#e8edf4] pt-3.5 text-[14px] text-[#4a5568]">
        {view === 'cumulative' && (
          <span className="flex flex-wrap items-center gap-x-6 gap-y-1.5">
            <Key color={OS_COLORS.blue} label="Portfolio" value={formatPercent(last.p, 2)} />
            {hasBench && last.b != null && <Key color={OS_COLORS.benchmark} label="Benchmark" value={formatPercent(last.b, 2)} dashed />}
          </span>
        )}
        {view === 'active' && <Key color={OS_COLORS.blue} label="Cumulative active return (portfolio less benchmark)" value={last.active == null ? '—' : formatPercent(last.active, 2, { signed: true })} />}
        {view === 'drawdown' && (
          <span className="flex flex-wrap items-center gap-x-6 gap-y-1.5">
            <Key color={OS_COLORS.red} label="Portfolio max drawdown" value={formatPercent(maxDdP, 2)} />
            {maxDdB != null && <Key color={OS_COLORS.benchmark} label="Benchmark max drawdown" value={formatPercent(maxDdB, 2)} dashed />}
          </span>
        )}
        <span className={cn('num font-bold', (last.active ?? 0) >= 0 ? 'text-[#245cff]' : 'text-[#b32b43]')}>
          {view === 'drawdown' ? `Current drawdown ${formatPercent(last.ddP, 2)}` : last.active == null ? 'No benchmark' : `Active ${formatPercent(last.active, 2, { signed: true })}`}
        </span>
      </div>
    </div>
  );
}

/** Cumulative return vs benchmark on the shared TimeSeriesChart: real dates on the axis, crosshair readout, zoom and pan. */
function CumulativeChart({ rows, height, hasBench }: { rows: PerfRow[]; height: number; hasBench: boolean }) {
  const byDate = React.useMemo(() => new Map(rows.map((r) => [r.date, r])), [rows]);
  const series = React.useMemo<TimeSeriesSeries[]>(
    () => [
      { id: 'portfolio', label: 'Portfolio', color: OS_COLORS.blue, type: 'area', lineWidth: 3, data: rows.map((r) => ({ time: r.date, value: r.p })) },
      ...(hasBench ? [{ id: 'benchmark', label: 'Benchmark', color: OS_COLORS.benchmark, dashed: true, lineWidth: 2 as const, data: rows.filter((r) => r.b != null).map((r) => ({ time: r.date, value: r.b as number })) }] : []),
    ],
    [rows, hasBench],
  );
  return (
    <TimeSeriesChart
      series={series}
      height={height}
      ranges={false}
      legend={false}
      includeValues={[0]}
      referenceLines={[{ value: 0, color: '#c3cddb' }]}
      valueFormat={(v) => formatPercent(v, 2)}
      ariaLabel="Cumulative portfolio return against the benchmark by calendar date"
      emptyMessage="No valuation history in this window yet."
      renderTooltip={({ time }) => {
        const r = byDate.get(time);
        if (!r) return null;
        return (
          <>
            <Tip color={OS_COLORS.blue} label="Portfolio" value={formatPercent(r.p, 2)} />
            {r.b != null && <Tip color={OS_COLORS.benchmark} label="Benchmark" value={formatPercent(r.b, 2)} />}
            {r.active != null && <Tip label="Active" value={formatPercent(r.active, 2, { signed: true })} tone={r.active >= 0 ? 'up' : 'down'} />}
          </>
        );
      }}
    />
  );
}

function Key({ color, label, value, dashed }: { color: string; label: string; value: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <i className="h-[3px] w-6 rounded" style={dashed ? { background: `repeating-linear-gradient(90deg, ${color} 0 6px, transparent 6px 10px)` } : { background: color }} />
      {label} <b className="num font-extrabold text-foreground">{value}</b>
    </span>
  );
}

function Tip({ label, value, color, tone }: { label: string; value: string; color?: string; tone?: 'up' | 'down' }) {
  return (
    <div className="flex items-center justify-between gap-6 py-0.5">
      <span className="flex items-center gap-2 text-[#5a677c]">
        {color && <i className="size-2 rounded-full" style={{ background: color }} />}
        {label}
      </span>
      <b className={cn('num font-extrabold', tone === 'up' && 'text-success', tone === 'down' && 'text-danger')}>{value}</b>
    </div>
  );
}
