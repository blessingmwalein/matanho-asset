'use client';

import * as React from 'react';
import { formatDate } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { OS_COLORS } from '@/components/os/os-ui';
import { fmtPx, pxDecimals, type Candle, type CandleRange } from './types';

export const UP = '#0aa37f';
export const DOWN = '#d23d54';
const GRID = '#e8edf4';
const AXIS = '#4a5568';
const CARRIED = '#a9b4c6';

export interface ChartOptions {
  type: 'candles' | 'line';
  ma: boolean;
  ema: boolean;
  volume: boolean;
  log: boolean;
  auto: boolean;
}

export interface AlertLine {
  id: string;
  price: number;
  direction: 'above' | 'below';
  triggered?: boolean;
}

export interface CompareLine {
  ticker: string;
  /** close per candle index (aligned by date), null when the other security has no bar that day */
  closes: Array<number | null>;
}

interface Props {
  candles: Candle[];
  /** number of candles revealed (Replay); defaults to all */
  visibleCount?: number;
  options: ChartOptions;
  currency: string;
  range: CandleRange;
  compare?: CompareLine | null;
  alerts?: AlertLine[];
  height?: number;
  onHover?: (index: number | null) => void;
  onToggleIndicator?: (key: 'ma' | 'ema' | 'volume') => void;
}

function useWidth(ref: React.RefObject<HTMLDivElement | null>) {
  const [w, setW] = React.useState(900);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(320, Math.floor(e.contentRect.width))));
    ro.observe(el);
    setW(Math.max(320, Math.floor(el.getBoundingClientRect().width)));
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function niceTicks(lo: number, hi: number, count = 6): { ticks: number[]; dp: number } {
  const raw = (hi - lo) / Math.max(1, count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) ticks.push(Number(v.toFixed(8)));
  const dp = Math.max(2, Math.ceil(-Math.log10(step) - 1e-9));
  return { ticks, dp: Math.min(dp, 6) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function xLabels(candles: Candle[], range: CandleRange): Array<{ i: number; text: string }> {
  const n = candles.length;
  if (n < 2) return [];
  const slots = 4;
  const out: Array<{ i: number; text: string }> = [];
  const seen = new Set<number>();
  // newest first, so "Today" is kept and a short history (2-4 bars) never repeats an index
  for (let k = slots; k >= 1; k--) {
    const i = Math.round((k * (n - 1)) / slots);
    if (seen.has(i)) continue;
    seen.add(i);
    const back = n - 1 - i;
    // a short history is labelled by its real date, since "1W ago" would overstate a day or two
    const [, mm, dd] = (candles[i]?.t ?? '').split('-');
    const dated = n < 20 && mm && dd ? `${Number(dd.slice(0, 2))} ${MONTHS[Number(mm) - 1] ?? ''}` : null;
    const text = k === slots ? 'Today' : dated ?? (range === '1Y' ? `${Math.max(1, Math.round(back / 21))}M` : range === '3M' ? `${Math.max(1, Math.round(back / 5))}W` : `${Math.max(1, Math.round(back / 5))}W`);
    out.push({ i, text });
  }
  return out.reverse();
}

const NO_ALERTS: AlertLine[] = [];

export function CandleChart({ candles, visibleCount, options, currency, range, compare, alerts = NO_ALERTS, height = 520, onHover, onToggleIndicator }: Props) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const svgRef = React.useRef<SVGSVGElement>(null);
  const W = useWidth(wrapRef);
  const [hover, setHover] = React.useState<{ i: number; y: number } | null>(null);

  const n = candles.length;
  const shown = Math.max(0, Math.min(n, visibleCount ?? n));
  const vis = React.useMemo(() => candles.slice(0, shown), [candles, shown]);

  const padL = 10;
  const padR = 96;
  const padT = 16;
  const padB = 34;
  const plotW = Math.max(100, W - padL - padR);
  const plotH = height - padT - padB;
  const volH = options.volume ? Math.round(plotH * 0.2) : 0;
  const gap = options.volume ? 14 : 0;
  const priceH = plotH - volH - gap;
  const step = plotW / Math.max(1, n);
  const cx = (i: number) => padL + step * (i + 0.5);
  const bodyW = Math.max(2, Math.min(18, step * 0.62));

  const lastClose = vis.length ? vis[vis.length - 1]!.c : 0;

  // compare line rebased to the first aligned bar (both start from the primary's first close)
  const cmp = React.useMemo(() => {
    if (!compare || !candles.length) return null;
    const first = compare.closes.findIndex((c) => c != null);
    if (first < 0) return null;
    const base = compare.closes[first]!;
    const anchor = candles[first]!.c;
    return compare.closes.map((c) => (c == null ? null : (c / base) * anchor));
  }, [compare, candles]);

  const { lo, hi } = React.useMemo(() => {
    const pick = (list: Candle[], withCmp: boolean) => {
      let a = Infinity;
      let b = -Infinity;
      list.forEach((c, i) => {
        a = Math.min(a, c.l);
        b = Math.max(b, c.h);
        if (options.ma && c.ma20 != null) {
          a = Math.min(a, c.ma20);
          b = Math.max(b, c.ma20);
        }
        if (options.ema) {
          a = Math.min(a, c.ema9);
          b = Math.max(b, c.ema9);
        }
        const k = withCmp ? cmp?.[i] : null;
        if (k != null) {
          a = Math.min(a, k);
          b = Math.max(b, k);
        }
      });
      return { a, b };
    };
    const base = options.auto ? pick(vis.length ? vis : candles, true) : pick(candles, true);
    let a = base.a;
    let b = base.b;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return { lo: 0, hi: 1 };
    for (const al of alerts) {
      if (lastClose > 0 && Math.abs(al.price / lastClose - 1) <= 0.35) {
        a = Math.min(a, al.price);
        b = Math.max(b, al.price);
      }
    }
    // a flat price (one stored day, or no movement) gets a readable axis instead of a hair-thin one
    if (b - a <= b * 0.002) {
      const half = b * 0.02 || 0.5;
      a -= half;
      b += half;
    }
    const span = b - a;
    const pad = options.auto ? span * 0.08 : span * 0.35;
    return { lo: Math.max(a - pad, b * 0.02), hi: b + pad };
  }, [candles, vis, options.auto, options.ma, options.ema, cmp, alerts, lastClose]);

  const tf = React.useCallback((v: number) => (options.log ? Math.log(Math.max(v, 1e-9)) : v), [options.log]);
  const y = React.useCallback((v: number) => padT + (1 - (tf(v) - tf(lo)) / (tf(hi) - tf(lo) || 1)) * priceH, [tf, lo, hi, priceH]);

  const axis = React.useMemo(() => {
    if (options.log) {
      const out: number[] = [];
      for (let k = 0; k < 6; k++) out.push(Number(Math.exp(Math.log(lo) + ((Math.log(hi) - Math.log(lo)) * k) / 5).toPrecision(3)));
      return { ticks: out, dp: pxDecimals(lastClose || hi) };
    }
    return niceTicks(lo, hi, 6);
  }, [lo, hi, options.log, lastClose]);

  const maxVol = Math.max(1, ...vis.map((c) => c.v));
  const volBase = padT + priceH + gap + volH;
  const vy = (v: number) => volBase - (v / maxVol) * volH * 0.94;

  const line = (get: (c: Candle, i: number) => number | null | undefined) => {
    let d = '';
    vis.forEach((c, i) => {
      const v = get(c, i);
      if (v == null) return;
      d += `${d ? ' L' : 'M'} ${cx(i).toFixed(1)} ${y(v).toFixed(1)}`;
    });
    return d;
  };

  const onMove = (e: React.MouseEvent) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || !vis.length) return;
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const i = Math.max(0, Math.min(vis.length - 1, Math.floor((mx - padL) / step)));
    setHover({ i, y: Math.max(padT, Math.min(padT + priceH, my)) });
    onHover?.(i);
  };
  const onLeave = () => {
    setHover(null);
    onHover?.(null);
  };

  const hc = hover ? vis[hover.i] : null;
  const hoverPx = hover ? (() => {
    const frac = 1 - (hover.y - padT) / (priceH || 1);
    return options.log ? Math.exp(Math.log(lo) + frac * (Math.log(hi) - Math.log(lo))) : lo + frac * (hi - lo);
  })() : 0;
  const ccy = currency;
  const xl = xLabels(candles, range);
  const flipTip = hover ? cx(hover.i) > W * 0.6 : false;

  // the 20-day average has no value before 20 stored days: do not list a line that cannot be drawn
  const hasMa = candles.some((c) => c.ma20 != null);
  const legend: Array<{ key: 'ma' | 'ema' | 'volume'; label: string; color: string; on: boolean }> = [
    ...(hasMa ? [{ key: 'ma' as const, label: 'MA 20', color: OS_COLORS.blue, on: options.ma }] : []),
    { key: 'ema', label: 'EMA 9', color: OS_COLORS.violet, on: options.ema },
    { key: 'volume', label: 'Volume', color: OS_COLORS.grey, on: options.volume },
  ];

  return (
    <div ref={wrapRef} className="relative w-full select-none" style={{ height }}>
      <svg ref={svgRef} width={W} height={height} viewBox={`0 0 ${W} ${height}`} className="block" role="img" aria-label="Price chart" onMouseMove={onMove} onMouseLeave={onLeave}>
        {/* grid + right axis */}
        {axis.ticks.map((t) => {
          const yy = y(t);
          if (yy < padT - 1 || yy > padT + priceH + 1) return null;
          return (
            <g key={t}>
              <line x1={padL} x2={padL + plotW} y1={yy} y2={yy} stroke={GRID} />
              <text x={padL + plotW + 14} y={yy + 4} fontSize={12.5} fontWeight={600} fill={AXIS}>
                {ccy} {fmtPx(t, axis.dp)}
              </text>
            </g>
          );
        })}
        {options.volume && (
          <g>
            <line x1={padL} x2={padL + plotW} y1={padT + priceH + gap / 2} y2={padT + priceH + gap / 2} stroke={GRID} />
            <text x={padL + 6} y={padT + priceH + gap + 14} fontSize={11} fontWeight={800} fill="#6d7a8f" letterSpacing="0.06em">
              VOLUME
            </text>
            {vis.map((c, i) => (
              <rect key={c.t} x={cx(i) - bodyW / 2} y={vy(c.v)} width={bodyW} height={Math.max(1, volBase - vy(c.v))} fill={c.c >= c.o ? UP : DOWN} opacity={hover?.i === i ? 0.5 : 0.22} />
            ))}
          </g>
        )}

        {/* x labels */}
        {xl.map((l) => (
          <text key={l.i} x={cx(l.i)} y={height - 10} fontSize={12.5} fontWeight={600} fill={AXIS} textAnchor={l.text === 'Today' ? 'end' : 'middle'}>
            {l.text}
          </text>
        ))}

        {/* price series */}
        {options.type === 'candles' ? (
          <g>
            {vis.map((c, i) => {
              const up = c.c >= c.o;
              // a carried day (no new price) is drawn muted so it is not read as a trade
              const col = c.carried ? CARRIED : up ? UP : DOWN;
              const top = y(Math.max(c.o, c.c));
              const bot = y(Math.min(c.o, c.c));
              return (
                <g key={c.t}>
                  <line x1={cx(i)} x2={cx(i)} y1={y(c.h)} y2={y(c.l)} stroke={col} strokeWidth={1.4} />
                  <rect x={cx(i) - bodyW / 2} y={top} width={bodyW} height={Math.max(1.5, bot - top)} rx={1} fill={col} />
                </g>
              );
            })}
          </g>
        ) : (
          <g>
            <path d={`${line((c) => c.c)} L ${cx(vis.length - 1).toFixed(1)} ${padT + priceH} L ${cx(0).toFixed(1)} ${padT + priceH} Z`} fill={OS_COLORS.blue} opacity={0.07} />
            <path d={line((c) => c.c)} fill="none" stroke="#113258" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
          </g>
        )}
        {options.ma && <path d={line((c) => c.ma20)} fill="none" stroke={OS_COLORS.blue} strokeWidth={2.2} strokeLinejoin="round" />}
        {options.ema && <path d={line((c) => c.ema9)} fill="none" stroke={OS_COLORS.violet} strokeWidth={2.2} strokeLinejoin="round" />}
        {cmp && <path d={line((_, i) => cmp[i])} fill="none" stroke={OS_COLORS.teal} strokeWidth={2.2} strokeLinejoin="round" strokeDasharray="1 0" />}

        {/* alert lines */}
        {alerts.map((a) => {
          const yy = y(a.price);
          if (yy < padT || yy > padT + priceH) return null;
          const col = a.triggered ? '#9ba7b8' : OS_COLORS.amber;
          return (
            <g key={a.id}>
              <line x1={padL} x2={padL + plotW} y1={yy} y2={yy} stroke={col} strokeWidth={1.5} strokeDasharray="6 4" />
              <rect x={padL + plotW + 6} y={yy - 11} width={84} height={22} rx={6} fill={col} />
              <text x={padL + plotW + 48} y={yy + 4} fontSize={11.5} fontWeight={800} fill="#fff" textAnchor="middle">
                {a.direction === 'above' ? '▲' : '▼'} {fmtPx(a.price, axis.dp)}
              </text>
            </g>
          );
        })}

        {/* last price line + label */}
        {vis.length > 0 && (
          <g>
            <line x1={padL} x2={padL + plotW} y1={y(lastClose)} y2={y(lastClose)} stroke={OS_COLORS.blue} strokeWidth={1.3} strokeDasharray="4 3" />
            <rect x={padL + plotW + 6} y={y(lastClose) - 12} width={84} height={24} rx={7} fill={OS_COLORS.blue} stroke="#fff" strokeWidth={1.5} />
            <text x={padL + plotW + 48} y={y(lastClose) + 5} fontSize={12.5} fontWeight={800} fill="#fff" textAnchor="middle">
              {ccy} {fmtPx(lastClose, axis.dp)}
            </text>
          </g>
        )}

        {/* crosshair */}
        {hover && hc && (
          <g pointerEvents="none">
            <line x1={cx(hover.i)} x2={cx(hover.i)} y1={padT} y2={volBase} stroke="#7c899b" strokeDasharray="3 3" />
            <line x1={padL} x2={padL + plotW} y1={hover.y} y2={hover.y} stroke="#7c899b" strokeDasharray="3 3" />
            <rect x={padL + plotW + 6} y={hover.y - 11} width={84} height={22} rx={6} fill="#0f1b2d" />
            <text x={padL + plotW + 48} y={hover.y + 4} fontSize={11.5} fontWeight={800} fill="#fff" textAnchor="middle">
              {fmtPx(hoverPx, axis.dp)}
            </text>
          </g>
        )}
      </svg>

      {/* legend (top-left, click to toggle) */}
      <div className="absolute left-3 top-1.5 flex items-center gap-4 rounded-[10px] border border-[#e1e7f0] bg-white/95 px-3 py-1.5 text-[12.5px] font-semibold text-[#2e3a4d] shadow-[0_1px_3px_rgba(16,32,64,0.06)]">
        {legend.map((l) => (
          <button key={l.key} type="button" onClick={() => onToggleIndicator?.(l.key)} aria-pressed={l.on} className={cn('flex items-center gap-1.5 outline-none transition-opacity focus-visible:underline', !l.on && 'opacity-40')}>
            <i className="h-[3px] w-5 rounded" style={{ background: l.color }} />
            {l.label}
          </button>
        ))}
        {compare && (
          <span className="flex items-center gap-1.5">
            <i className="h-[3px] w-5 rounded" style={{ background: OS_COLORS.teal }} />
            {compare.ticker} <span className="font-medium text-[#6d7a8f]">rebased 100</span>
          </span>
        )}
      </div>

      {/* tooltip */}
      {hover && hc && (
        <div
          className="pointer-events-none absolute z-10 min-w-[190px] rounded-[10px] bg-[#0f1b2d] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white shadow-[0_12px_32px_-12px_rgba(16,32,64,0.5)]"
          style={{ top: 52, left: flipTip ? undefined : Math.min(W - 220, cx(hover.i) + 16), right: flipTip ? Math.max(8, W - cx(hover.i) + 16) : undefined }}
        >
          <div className="mb-1 font-extrabold">{formatDate(hc.t)}</div>
          <div className="num">
            O {fmtPx(hc.o, axis.dp)} · H {fmtPx(hc.h, axis.dp)} · L {fmtPx(hc.l, axis.dp)} · C {fmtPx(hc.c, axis.dp)}
          </div>
          <div className="num text-[#c3d4ef]">Volume {hc.v.toLocaleString('en-US')}</div>
          {cmp?.[hover.i] != null && compare && <div className="num mt-1 text-[#7fe0ea]">{compare.ticker} (rebased 100): {((cmp[hover.i]! / candles[compare.closes.findIndex((c) => c != null)]!.c) * 100).toFixed(1)}</div>}
        </div>
      )}
    </div>
  );
}

