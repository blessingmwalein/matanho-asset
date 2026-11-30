'use client';

import * as React from 'react';
import { formatDate, type TicketPoint, type TicketRange } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { OS_COLORS } from '@/components/os/os-ui';
import { fmtPx } from './types';

/** SVG text is not rescaled by the px-to-rem plugin, so sizes are given in rem on the same 14px base (docs/UI_CLONE.md section 6). */
const rem = (px: number) => `${px / 14}rem`;

const INK = '#111827';
const MUTED = '#6d7a8f';

/** Smooth path through the points (Catmull-Rom converted to cubic Béziers, clamped so it never overshoots the data's own range). */
function smooth(pts: Array<readonly [number, number]>): string {
  if (pts.length < 2) return '';
  const ys = pts.map((p) => p[1]);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  let d = `M ${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1y = Math.min(hi, Math.max(lo, p1[1] + (p2[1] - p0[1]) / 6));
    const c2y = Math.min(hi, Math.max(lo, p2[1] - (p3[1] - p1[1]) / 6));
    d += ` C ${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${c1y.toFixed(1)}, ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

const dayMs = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / dayMs);

/** "3M ago", "10W", "6W", "2W", "Today": the age of the point at each fifth of the plotted span. */
function ageLabels(points: TicketPoint[], range: TicketRange): Array<{ at: number; text: string }> {
  const n = points.length;
  if (n < 2) return [];
  const last = points[n - 1]!.t;
  if (range === '1D') return [{ at: 0, text: formatDate(points[0]!.t).slice(0, 6) }, { at: n - 1, text: 'Latest' }];
  const startText = range === '1Y' ? '1Y ago' : range === '3M' ? '3M ago' : '1M ago';
  return [0, 0.25, 0.5, 0.75, 1].map((f, k) => {
    const idx = Math.round(f * (n - 1));
    if (k === 0) return { at: idx, text: startText };
    if (k === 4) return { at: idx, text: 'Today' };
    const age = daysBetween(points[idx]!.t, last);
    return { at: idx, text: range === '1Y' ? `${Math.max(1, Math.round(age / 30))}M` : `${Math.max(1, Math.round(age / 7))}W` };
  });
}

/**
 * Price & valuation line chart for the order ticket, drawn from the stored daily closes (SecurityPrice): smooth line with a soft area,
 * high and low markers, a pill on the last close and a hover / touch readout. Pure SVG, no dependency. The chart never draws a series
 * of its own: with fewer than two stored closes it says so.
 */
export function TicketPriceChart({ points, currency, range, height = 430 }: { points: TicketPoint[]; currency: string; range: TicketRange; height?: number }) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 880, h: height });
  const [hover, setHover] = React.useState<number | null>(null);
  const gid = React.useId().replace(/:/g, '');

  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(280, Math.floor(r.width)), h: Math.max(220, Math.floor(r.height)) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  React.useEffect(() => setHover(null), [points]);

  const n = points.length;
  const { w: W, h: H } = size;
  const padL = 16;
  const padR = Math.min(112, Math.round(W * 0.14));
  const padT = 34;
  const padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const geo = React.useMemo(() => {
    if (n < 2) return null;
    const closes = points.map((p) => p.c);
    let lo = Math.min(...closes);
    let hi = Math.max(...closes);
    const pad = (hi - lo || hi * 0.02 || 1) * 0.14;
    const yLo = lo - pad;
    const yHi = hi + pad;
    const x = (i: number) => padL + (i * plotW) / (n - 1);
    const y = (v: number) => padT + (1 - (v - yLo) / (yHi - yLo)) * plotH;
    const pts = points.map((p, i) => [x(i), y(p.c)] as const);
    const iHi = closes.indexOf(hi);
    const iLo = closes.lastIndexOf(lo);
    return { pts, x, y, iHi, iLo, hi, lo, yLo, yHi, line: smooth(pts) };
  }, [points, n, plotW, plotH]);

  if (!geo) {
    return (
      <div ref={wrapRef} style={{ height: rem(height) }} className="grid place-items-center px-6 text-center text-[13.5px] text-[#6d7a8f]">
        {n === 0 ? 'No price history is stored for this security yet, so no chart can be drawn.' : 'Only one stored close in this range: a line needs at least two.'}
      </div>
    );
  }

  const { pts, x, y, line } = geo;
  const lastPt = pts[n - 1]!;
  const area = `${line} L ${lastPt[0].toFixed(1)} ${padT + plotH} L ${pts[0]![0].toFixed(1)} ${padT + plotH} Z`;
  const ticks = [geo.yHi - (geo.yHi - geo.yLo) * 0.1, (geo.yHi + geo.yLo) / 2, geo.yLo + (geo.yHi - geo.yLo) * 0.1];
  const labels = ageLabels(points, range);
  const hp = hover !== null ? pts[hover]! : null;
  const hv = hover !== null ? points[hover]! : null;
  const dp = Math.abs(geo.hi) >= 10 ? 2 : 3;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const i = Math.round(((px - padL) / plotW) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div ref={wrapRef} style={{ height: rem(height) }} className="relative w-full select-none">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        className="block touch-none"
        role="img"
        aria-label={`Price chart, ${n} daily closes, from ${fmtPx(points[0]!.c)} to ${fmtPx(points[n - 1]!.c)} ${currency}`}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={`${gid}-line`} gradientUnits="userSpaceOnUse" x1={padL} y1="0" x2={padL + plotW} y2="0">
            <stop offset="0%" stopColor={OS_COLORS.blue} />
            <stop offset="55%" stopColor={OS_COLORS.violet} />
            <stop offset="100%" stopColor={OS_COLORS.teal} />
          </linearGradient>
          <linearGradient id={`${gid}-area`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={OS_COLORS.blue} stopOpacity="0.16" />
            <stop offset="100%" stopColor={OS_COLORS.blue} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {ticks.map((t) => (
          <text key={t} x={W - 8} y={y(t) + 4} textAnchor="end" fill={MUTED} style={{ fontSize: rem(11.5) }}>
            {currency} {fmtPx(t, dp)}
          </text>
        ))}

        <path d={area} fill={`url(#${gid}-area)`} />
        <path d={line} fill="none" stroke={`url(#${gid}-line)`} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

        {/* high / low markers */}
        {([['H', geo.iHi, -12], ['L', geo.iLo, 20]] as const).map(([k, i, dy]) => (
          <g key={k}>
            <circle cx={pts[i]![0]} cy={pts[i]![1]} r="3.5" fill="#fff" stroke="#8a98aa" strokeWidth="1.5" />
            <text x={pts[i]![0]} y={pts[i]![1] + dy} textAnchor="middle" fill="#4a5568" style={{ fontSize: rem(11.5) }}>
              {k} {fmtPx(points[i]!.c, dp)}
            </text>
          </g>
        ))}

        {/* last close */}
        <circle cx={lastPt[0]} cy={lastPt[1]} r="5" fill="#fff" stroke={OS_COLORS.violet} strokeWidth="2" />
        <g transform={`translate(${Math.min(lastPt[0] + 9, W - 74)}, ${lastPt[1] - 12})`}>
          <rect width="68" height="24" rx="7" fill="#fff" stroke={INK} strokeWidth="1.5" />
          <text x="34" y="16" textAnchor="middle" fill={INK} style={{ fontSize: rem(11.5), fontWeight: 600 }}>
            {fmtPx(points[n - 1]!.c, dp)}
          </text>
        </g>

        {labels.map((l, i) => (
          <text key={`${l.text}-${i}`} x={x(l.at)} y={H - 12} textAnchor={i === 0 ? 'start' : l.at === n - 1 ? 'end' : 'middle'} fill={MUTED} style={{ fontSize: rem(11.5) }}>
            {l.text}
          </text>
        ))}

        {hp && hv && (
          <g pointerEvents="none">
            <line x1={hp[0]} x2={hp[0]} y1={padT - 6} y2={padT + plotH} stroke="#c7d1e0" strokeDasharray="3 3" />
            <circle cx={hp[0]} cy={hp[1]} r="5" fill={OS_COLORS.violet} stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>
      {hp && hv && (
        <div
          role="status"
          className={cn('pointer-events-none absolute z-10 whitespace-nowrap rounded-[10px] border border-[#dde4ed] bg-white px-3 py-2 text-[12.5px] shadow-[0_8px_20px_-8px_rgba(16,32,64,0.3)]')}
          style={{ left: Math.min(Math.max(hp[0] - 60, 4), W - 150), top: Math.max(hp[1] - 62, 0) }}
        >
          <div className="text-[11.5px] text-[#6d7a8f]">{formatDate(hv.t)}</div>
          <div className="num font-extrabold">
            {currency} {fmtPx(hv.c, dp + 1)}
          </div>
        </div>
      )}
    </div>
  );
}
