'use client';

import * as React from 'react';
import { Area, CartesianGrid, ComposedChart, Line, Cell, Pie, PieChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatPercent, type PerformancePeriod } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { sliceForPeriod, type PerformancePoint } from '@/components/nx/charts';
import { Skeleton } from '@/components/ui/controls';
import { OS_COLORS, OS_SERIES, OsSegmented } from './os-ui';

const GRID = '#e8edf4';
const AXIS = '#4a5568';

/* ═══ Performance: composite vs benchmark ═════════════════════════════════════ */
export interface PerfStats {
  composite: number;
  benchmark: number;
  active: number;
  volatility: number;
}

/** Cumulative returns for the window + annualised volatility of the composite (percent values). */
export function performanceStats(points: PerformancePoint[] | undefined, period: PerformancePeriod): PerfStats | null {
  const w = sliceForPeriod(points ?? [], period);
  if (w.length < 2) return null;
  const first = w[0]!;
  const last = w[w.length - 1]!;
  const composite = (last.value / first.value - 1) * 100;
  const benchmark = first.benchmark && last.benchmark ? (last.benchmark / first.benchmark - 1) * 100 : 0;
  const rets: number[] = [];
  for (let i = 1; i < w.length; i++) rets.push(w[i]!.value / w[i - 1]!.value - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const gaps = w.slice(1).map((p, i) => (Date.parse(p.date) - Date.parse(w[i]!.date)) / 86400000).sort((a, b) => a - b);
  const medianGap = gaps[Math.floor(gaps.length / 2)] ?? 30;
  const ppy = medianGap <= 3 ? 252 : medianGap <= 10 ? 52 : 12;
  return { composite, benchmark, active: composite - benchmark, volatility: sd * Math.sqrt(ppy) * 100 };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtTick = (d: string, longSpan: boolean) => {
  const dt = new Date(`${d}T00:00:00Z`);
  return longSpan ? `${MONTHS[dt.getUTCMonth()]} '${String(dt.getUTCFullYear()).slice(2)}` : `${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]}`;
};

interface PerfRow {
  date: string;
  portfolio: number;
  benchmark: number | null;
}

/** Peak-to-trough drawdown of the composite inside the window (as dates), if deeper than `minPct`. */
function worstDrawdown(rows: PerfRow[], minPct = 2.5): { from: string; to: string; depth: number } | null {
  let peak = rows[0]!;
  let worst: { from: string; to: string; depth: number } | null = null;
  for (const r of rows) {
    if (r.portfolio > peak.portfolio) peak = r;
    const depth = ((1 + r.portfolio / 100) / (1 + peak.portfolio / 100) - 1) * 100;
    if (depth < -minPct && (!worst || depth < worst.depth)) worst = { from: peak.date, to: r.date, depth };
  }
  return worst;
}

export const OS_PERIODS = [
  { value: '1M', label: '1M' },
  { value: '3M', label: '3M' },
  { value: 'YTD', label: 'YTD' },
  { value: '1Y', label: '1Y' },
] as const satisfies ReadonlyArray<{ value: PerformancePeriod; label: string }>;

/**
 * Interactive composite-vs-benchmark chart (Global Investment Office / Performance): cumulative return since the
 * start of the window, shaded worst drawdown, end-value pills, crosshair tooltip. The period toggle is rendered
 * by the caller (pass `periodControl={...}` for placement) or via `<OsSegmented options={OS_PERIODS} />`.
 */
export function PerformanceCompare({
  points,
  period,
  height = 380,
  labels = { portfolio: 'Composite', benchmark: 'Benchmark' },
  loading,
  showDrawdown = true,
}: {
  points: PerformancePoint[] | undefined;
  period: PerformancePeriod;
  height?: number;
  labels?: { portfolio: string; benchmark: string };
  loading?: boolean;
  showDrawdown?: boolean;
}) {
  const rows = React.useMemo<PerfRow[]>(() => {
    const w = sliceForPeriod(points ?? [], period);
    if (w.length < 2) return [];
    const v0 = w[0]!.value || 1;
    const b0 = w[0]!.benchmark || 0;
    return w.map((p) => ({ date: p.date, portfolio: (p.value / v0 - 1) * 100, benchmark: p.benchmark != null && b0 ? (p.benchmark / b0 - 1) * 100 : null }));
  }, [points, period]);

  if (loading) return <Skeleton className="w-full" style={{ height }} />;
  if (rows.length < 2) return <div className="grid place-items-center text-[13px] text-muted-foreground" style={{ height }}>No performance history in this window yet.</div>;

  const dd = showDrawdown ? worstDrawdown(rows) : null;
  const all = rows.flatMap((r) => [r.portfolio, r.benchmark ?? r.portfolio]);
  const lo = Math.min(...all, 0);
  const hi = Math.max(...all, 0);
  const pad = Math.max(1, (hi - lo) * 0.12);
  const domain: [number, number] = [Math.floor(lo - pad), Math.ceil(hi + pad)];
  const span = (Date.parse(rows[rows.length - 1]!.date) - Date.parse(rows[0]!.date)) / 86400000;
  const last = rows[rows.length - 1]!;
  const sepFrac = Math.abs(last.portfolio - (last.benchmark ?? last.portfolio)) / (domain[1] - domain[0]);
  const lastIdx = rows.length - 1;

  const endDot = (kind: 'portfolio' | 'benchmark') =>
    function Dot(p: { cx?: number; cy?: number; index?: number }) {
      if (p.index !== lastIdx || p.cx == null || p.cy == null) return <g key={`${kind}-${p.index}`} />;
      const val = kind === 'portfolio' ? last.portfolio : (last.benchmark ?? 0);
      const colour = kind === 'portfolio' ? OS_COLORS.blue : OS_COLORS.benchmark;
      const bumpDown = kind === 'benchmark' && sepFrac < 0.1 ? 15 : 0;
      const bumpUp = kind === 'portfolio' && sepFrac < 0.1 ? -15 : 0;
      return (
        <g key={`${kind}-end`}>
          <circle cx={p.cx} cy={p.cy} r={5} fill={colour} stroke="#fff" strokeWidth={2} />
          <rect x={p.cx + 12} y={p.cy - 13 + bumpDown + bumpUp} width={64} height={24} rx={7} fill={colour} />
          <text x={p.cx + 44} y={p.cy + 5 + bumpDown + bumpUp} textAnchor="middle" fontSize={11.5} fontWeight={800} fill="#fff">
            {formatPercent(val, 2)}
          </text>
        </g>
      );
    };

  return (
    <div>
      <div style={{ height }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 12, right: 92, bottom: 4, left: 0 }}>
            <defs>
              <linearGradient id="osPerfFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={OS_COLORS.blue} stopOpacity={0.16} />
                <stop offset="100%" stopColor={OS_COLORS.blue} stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={GRID} vertical={false} />
            {dd && (
              <ReferenceArea
                x1={dd.from}
                x2={dd.to}
                fill="#e24c63"
                fillOpacity={0.07}
                ifOverflow="extendDomain"
                label={{ value: `${MONTHS[new Date(`${dd.to}T00:00:00Z`).getUTCMonth()]!.toUpperCase()} DRAWDOWN`, position: 'insideTopLeft', fill: '#4a5568', fontSize: 11, fontWeight: 700 }}
              />
            )}
            <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: AXIS, fontWeight: 600 }} tickFormatter={(d: string) => fmtTick(d, span > 75)} minTickGap={40} padding={{ left: 8 }} />
            <YAxis tickLine={false} axisLine={false} width={44} domain={domain} tick={{ fontSize: 11, fill: AXIS, fontWeight: 600 }} tickFormatter={(v: number) => `${Math.round(v)}%`} />
            <Tooltip
              cursor={{ stroke: '#9fb0c8', strokeDasharray: '3 3' }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0]!.payload as PerfRow;
                const act = r.benchmark == null ? null : r.portfolio - r.benchmark;
                return (
                  <div className="min-w-[190px] rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-3 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]">
                    <div className="mb-2 font-extrabold">{new Date(`${label}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })}</div>
                    <TipRow color={OS_COLORS.blue} label={labels.portfolio} value={formatPercent(r.portfolio, 2)} />
                    {r.benchmark != null && <TipRow color={OS_COLORS.benchmark} label={labels.benchmark} value={formatPercent(r.benchmark, 2)} />}
                    {act != null && <TipRow label="Active" value={formatPercent(act, 2, { signed: true })} tone={act >= 0 ? 'up' : 'down'} />}
                  </div>
                );
              }}
            />
            <Area type="monotone" dataKey="portfolio" stroke="none" fill="url(#osPerfFill)" isAnimationActive={false} activeDot={false} />
            <Line type="monotone" dataKey="benchmark" stroke={OS_COLORS.benchmark} strokeWidth={2} dot={endDot('benchmark')} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} connectNulls />
            <Line type="monotone" dataKey="portfolio" stroke={OS_COLORS.blue} strokeWidth={3} dot={endDot('portfolio')} activeDot={{ r: 5, strokeWidth: 0 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 flex items-center gap-6 border-t border-[#e8edf4] pt-3.5 text-[14px] text-[#4a5568]">
        <span className="flex items-center gap-2"><i className="h-[3px] w-6 rounded bg-[#2864ff]" /> {labels.portfolio}</span>
        <span className="flex items-center gap-2"><i className="h-[3px] w-6 rounded bg-[#7c899b]" /> {labels.benchmark}</span>
      </div>
    </div>
  );
}

function TipRow({ label, value, color, tone }: { label: string; value: string; color?: string; tone?: 'up' | 'down' }) {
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

/* ═══ Donut with legend (hover-linked) ═══════════════════════════════════════ */
export interface OsSlice {
  key: string;
  label: string;
  value: number;
  color?: string;
}

export function OsDonut({
  slices,
  centerValue,
  centerLabel,
  size = 172,
  loading,
  onSelect,
}: {
  slices: OsSlice[] | undefined;
  centerValue?: string;
  centerLabel?: string;
  size?: number;
  loading?: boolean;
  onSelect?: (key: string) => void;
}) {
  const [active, setActive] = React.useState<string | null>(null);
  const data = React.useMemo(() => {
    const live = (slices ?? []).filter((s) => s.value > 0);
    const total = live.reduce((a, s) => a + s.value, 0) || 1;
    return live.map((s, i) => ({ ...s, color: s.color ?? OS_SERIES[i % OS_SERIES.length]!, pct: (s.value / total) * 100 }));
  }, [slices]);

  if (loading) return <Skeleton className="h-[172px] w-full" />;
  if (!data.length) return <div className="py-10 text-center text-[13px] text-muted-foreground">No allocation yet.</div>;
  const act = data.find((d) => d.key === active);

  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-5">
      <div className="relative mx-auto shrink-0" style={{ width: size, height: size }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="label" innerRadius="68%" outerRadius="100%" startAngle={90} endAngle={-270} paddingAngle={1} stroke="none" isAnimationActive={false} onMouseLeave={() => setActive(null)}>
              {data.map((s) => (
                <Cell key={s.key} fill={s.color} fillOpacity={active && active !== s.key ? 0.35 : 1} style={{ cursor: onSelect ? 'pointer' : 'default', outline: 'none' }} onMouseEnter={() => setActive(s.key)} onClick={() => onSelect?.(s.key)} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <div className="num text-[28px] font-extrabold leading-none tracking-[-0.03em]">{act ? formatPercent(act.pct, 1) : centerValue}</div>
            <div className="mt-1.5 max-w-[96px] text-[13px] leading-tight text-[#5a677c]">{act ? act.label : centerLabel}</div>
          </div>
        </div>
      </div>
      <ul className="min-w-[220px] flex-1 space-y-[13px]" onMouseLeave={() => setActive(null)}>
        {data.map((s) => (
          <li key={s.key} onMouseEnter={() => setActive(s.key)} onClick={() => onSelect?.(s.key)} className={cn('grid grid-cols-[12px_1fr_auto] items-center gap-3 text-[14px] transition-opacity', active && active !== s.key && 'opacity-50', onSelect && 'cursor-pointer')}>
            <i className="size-3 rounded-[3px]" style={{ background: s.color }} />
            <span className="truncate text-[#2e3a4d]">{s.label}</span>
            <b className="num font-extrabold">{formatPercent(s.pct, 1)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ═══ Headroom bars (mandate / risk capacity) ════════════════════════════════ */
const BAR = { indigo: 'bg-[linear-gradient(90deg,#3e60fc,#6a5cf6)]', amber: 'bg-[#eda931]', teal: 'bg-[#0eb0c0]', red: 'bg-[#e24c63]', blue: 'bg-[#2864ff]' } as const;
export type BarTone = keyof typeof BAR;

export function HeadroomBars({ rows, onSelect }: { rows: Array<{ key?: string; label: React.ReactNode; pct: number; note?: React.ReactNode; tone?: BarTone; valueLabel?: string }>; onSelect?: (key: string) => void }) {
  return (
    <ul className="space-y-[22px]">
      {rows.map((r, i) => (
        <li key={r.key ?? i} onClick={() => r.key && onSelect?.(r.key)} className={cn(r.key && onSelect && 'cursor-pointer')}>
          <div className="mb-2 flex items-baseline justify-between gap-3 text-[14px]">
            <span className="text-[#2e3a4d]">{r.label}</span>
            <b className="num text-[15px] font-extrabold">{r.valueLabel ?? `${Math.round(r.pct)}%`}</b>
          </div>
          <div className="h-[10px] overflow-hidden rounded-full bg-[#eaeef5]">
            <div className={cn('h-full rounded-full transition-[width] duration-700 ease-out', BAR[r.tone ?? 'indigo'])} style={{ width: `${Math.max(2, Math.min(100, r.pct))}%` }} />
          </div>
          {r.note && <div className="mt-2 text-[13px] text-[#6d7a8f]">{r.note}</div>}
        </li>
      ))}
    </ul>
  );
}

export { OsSegmented };
