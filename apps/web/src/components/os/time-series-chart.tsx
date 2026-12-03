'use client';

import * as React from 'react';
import type { IChartApi, ISeriesApi, ISeriesMarkersPluginApi, LineData, MouseEventParams, SeriesType, Time } from 'lightweight-charts';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/controls';

/**
 * TimeSeriesChart: the app's one reusable time-series chart, built on TradingView's lightweight-charts (v5).
 *
 *  - line and area series on a real calendar-date axis (daily values, dates shown as "14 Aug" / "Aug '26", crosshair as "14 Aug 2026");
 *    dates are plain calendar dates, so they read the same in Africa/Harare as anywhere else,
 *  - crosshair with a value readout (legend row and a floating card), wheel zoom, drag pan, double-click to reset,
 *  - optional range chips (1M, 3M, 6M, YTD, 1Y, All) anchored on the last date of the data,
 *  - the last value of every series is tagged on the price axis,
 *  - light theme tokens that match the app, resizes with its container,
 *  - SSR-safe: the library is ESM and browser-only, so it is imported inside an effect and nothing touches `window` on the server.
 *
 * Pass `series` memoised or not: the chart only redraws when the data or the look of a series actually changes.
 */
export type TimeSeriesRange = '1M' | '3M' | '6M' | 'YTD' | '1Y' | 'All';
export const DEFAULT_RANGES: readonly TimeSeriesRange[] = ['1M', '3M', '6M', 'YTD', '1Y', 'All'];

export interface TimeSeriesPoint {
  /** ISO calendar date, YYYY-MM-DD */
  time: string;
  value: number;
}

export interface TimeSeriesSeries {
  id: string;
  label: string;
  color: string;
  /** default 'line' */
  type?: 'line' | 'area';
  dashed?: boolean;
  lineWidth?: 1 | 2 | 3 | 4;
  /** draw a dot on every data point (useful for sparse series) */
  showPoints?: boolean;
  /** tag the last value on the price axis (default true) */
  endTag?: boolean;
  /** per-series number format (default: the chart's `valueFormat`) */
  format?: (v: number) => string;
  data: TimeSeriesPoint[];
}

export interface TimeSeriesTooltipContext {
  time: string;
  values: Array<{ id: string; label: string; color: string; value: number; text: string }>;
}

export interface TimeSeriesChartProps {
  series: TimeSeriesSeries[];
  /** chart height in px at the 14px root; scales with the density rule like the rest of the app */
  height?: number;
  /** range chips; false hides them (when the page already owns the range). Default: all six. */
  ranges?: readonly TimeSeriesRange[] | false;
  defaultRange?: TimeSeriesRange;
  valueFormat?: (v: number) => string;
  /** values that must stay inside the visible scale (e.g. 0 for a return chart) */
  includeValues?: number[];
  /** draw a faint line at these values (e.g. a limit or zero) */
  referenceLines?: Array<{ value: number; label?: string; color?: string; dashed?: boolean }>;
  /** mark the highest and lowest point of the first series */
  highLow?: boolean;
  /** replace the lines of the floating card below the date */
  renderTooltip?: (ctx: TimeSeriesTooltipContext) => React.ReactNode;
  legend?: boolean;
  emptyMessage?: string;
  ariaLabel?: string;
  className?: string;
}

/* ── dates ─────────────────────────────────────────────────────────────────── */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

/** A lightweight-charts time (ISO string, business-day object or UTC seconds) to a Date whose UTC parts are the calendar date. */
function toCalendarDate(t: unknown): Date | null {
  if (typeof t === 'string') {
    const d = new Date(`${t.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof t === 'number') {
    // UTC seconds: show the calendar date in Africa/Harare
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Harare', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t * 1000));
    return new Date(`${parts}T00:00:00Z`);
  }
  if (t && typeof t === 'object' && 'year' in t) {
    const b = t as { year: number; month: number; day: number };
    return new Date(Date.UTC(b.year, b.month - 1, b.day));
  }
  return null;
}
const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const fmtShort = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
const fmtLong = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

/** Start date of a range chip, counted back from the last date of the data. */
function rangeStart(key: Exclude<TimeSeriesRange, 'All'>, last: Date): string {
  if (key === 'YTD') return `${last.getUTCFullYear()}-01-01`;
  const months = key === '1M' ? 1 : key === '3M' ? 3 : key === '6M' ? 6 : 12;
  const d = new Date(last.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return isoOf(d);
}

function hexToRgba(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const clean = (data: TimeSeriesPoint[]): Array<{ time: string; value: number }> => {
  const byTime = new Map<string, number>();
  for (const p of data) if (Number.isFinite(p.value) && /^\d{4}-\d{2}-\d{2}/.test(p.time)) byTime.set(p.time.slice(0, 10), p.value);
  return [...byTime.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([time, value]) => ({ time, value }));
};

/** Everything that changes what is drawn, as a short string, so a parent that rebuilds `series` on every render does not reset the zoom. */
function signature(series: TimeSeriesSeries[]): string {
  return series
    .map((s) => {
      const d = s.data;
      let sum = 0;
      for (const p of d) sum += p.value;
      return `${s.id}|${s.type ?? 'line'}|${s.color}|${s.dashed ? 1 : 0}|${s.lineWidth ?? 2}|${s.showPoints ? 1 : 0}|${s.endTag === false ? 0 : 1}|${d.length}|${d[0]?.time ?? ''}|${d[d.length - 1]?.time ?? ''}|${sum.toFixed(6)}`;
    })
    .join('~');
}

interface Entry {
  api: ISeriesApi<SeriesType>;
  type: 'line' | 'area';
  markers?: ISeriesMarkersPluginApi<Time>;
  lines: Array<ReturnType<ISeriesApi<SeriesType>['createPriceLine']>>;
}
interface Hover {
  x: number;
  y: number;
  time: string;
  values: TimeSeriesTooltipContext['values'];
}

const defaultFormat = (v: number) => (Math.abs(v) >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : v.toFixed(2));

export function TimeSeriesChart({
  series,
  height = 330,
  ranges = DEFAULT_RANGES,
  defaultRange = 'All',
  valueFormat = defaultFormat,
  includeValues,
  referenceLines,
  highLow,
  renderTooltip,
  legend = true,
  emptyMessage = 'No data to chart yet.',
  ariaLabel,
  className,
}: TimeSeriesChartProps) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const apiRef = React.useRef<{ chart: IChartApi; lib: typeof import('lightweight-charts'); entries: Map<string, Entry> } | null>(null);
  const [ready, setReady] = React.useState(false);
  const [hover, setHover] = React.useState<Hover | null>(null);
  const [active, setActive] = React.useState<TimeSeriesRange | null>(ranges === false ? null : defaultRange);

  // the latest props, read from inside long-lived chart callbacks
  const latest = React.useRef({ series, valueFormat, includeValues, referenceLines, highLow, ranges, defaultRange });
  latest.current = { series, valueFormat, includeValues, referenceLines, highLow, ranges, defaultRange };
  const activeRef = React.useRef(active);
  activeRef.current = active;
  /** calendar span of the data in days, for the axis labels (month ticks carry the year on long spans) */
  const spanDaysRef = React.useRef(0);

  const sig = React.useMemo(() => signature(series), [series]);
  const cleaned = React.useMemo(() => series.map((s) => ({ s, data: clean(s.data) })), [series]);
  const hasData = cleaned.some((c) => c.data.length >= 2);

  const allDates = React.useCallback(() => {
    const set = new Set<string>();
    for (const c of cleaned) for (const p of c.data) set.add(p.time);
    return [...set].sort();
  }, [cleaned]);

  /** Show the whole series or one of the range chips. */
  const applyRange = React.useCallback(
    (key: TimeSeriesRange | null) => {
      const api = apiRef.current;
      if (!api) return;
      const dates = allDates();
      if (dates.length < 2) return;
      if (!key || key === 'All') {
        api.chart.timeScale().fitContent();
        return;
      }
      const last = dates[dates.length - 1]!;
      const from = rangeStart(key, toCalendarDate(last)!);
      api.chart.timeScale().setVisibleRange({ from: (from < dates[0]! ? dates[0]! : from) as Time, to: last as Time });
    },
    [allDates],
  );

  /* create the chart once, on the client */
  React.useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let disposed = false;
    let chart: IChartApi | null = null;
    import('lightweight-charts').then((lib) => {
      if (disposed || !hostRef.current) return;
      const cs = getComputedStyle(el);
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 14;
      chart = lib.createChart(el, {
        autoSize: true,
        layout: { background: { type: lib.ColorType.Solid, color: 'transparent' }, textColor: '#4a5568', fontFamily: cs.fontFamily, fontSize: Math.round(((12.5 * rootPx) / 14) * 10) / 10 },
        grid: { vertLines: { visible: false }, horzLines: { color: '#e8edf4' } },
        rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.12 } },
        timeScale: {
          borderVisible: false,
          timeVisible: false,
          fixLeftEdge: true,
          fixRightEdge: true,
          tickMarkFormatter: (t: Time, type: number) => {
            const d = toCalendarDate(t);
            if (!d) return null;
            const yy = String(d.getUTCFullYear()).slice(2);
            // short spans label every tick with its day ("3 Dec"); long ones with the month and year
            if (spanDaysRef.current <= 120) return type === 0 ? `${fmtShort(d)} '${yy}` : fmtShort(d);
            if (type === 0) return String(d.getUTCFullYear());
            if (type === 1) return spanDaysRef.current > 200 ? `${MONTHS[d.getUTCMonth()]} '${yy}` : MONTHS[d.getUTCMonth()]!;
            return fmtShort(d);
          },
        },
        crosshair: {
          mode: lib.CrosshairMode.Normal,
          vertLine: { color: '#9fb0c8', style: lib.LineStyle.Dashed, width: 1, labelBackgroundColor: '#0f2340' },
          horzLine: { color: '#9fb0c8', style: lib.LineStyle.Dashed, width: 1, labelBackgroundColor: '#0f2340' },
        },
        handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
        handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: false }, axisDoubleClickReset: { time: true, price: true } },
        localization: {
          timeFormatter: (t: Time) => {
            const d = toCalendarDate(t);
            return d ? fmtLong(d) : '';
          },
          priceFormatter: (p: number) => latest.current.valueFormat(p),
        },
      });
      apiRef.current = { chart, lib, entries: new Map() };
      chart.subscribeCrosshairMove((param: MouseEventParams<Time>) => {
        const api = apiRef.current;
        if (!api || !param.point || param.time === undefined || param.point.x < 0 || param.point.y < 0) return setHover(null);
        const d = toCalendarDate(param.time);
        if (!d) return setHover(null);
        const values: Hover['values'] = [];
        for (const s of latest.current.series) {
          const entry = api.entries.get(s.id);
          const row = entry ? (param.seriesData.get(entry.api) as LineData<Time> | undefined) : undefined;
          if (row && typeof row.value === 'number') values.push({ id: s.id, label: s.label, color: s.color, value: row.value, text: (s.format ?? latest.current.valueFormat)(row.value) });
        }
        if (!values.length) return setHover(null);
        setHover({ x: param.point.x, y: param.point.y, time: isoOf(d), values });
      });
      setReady(true);
    });
    return () => {
      disposed = true;
      apiRef.current = null;
      setReady(false);
      chart?.remove();
    };
  }, []);

  /* reconcile series with the chart whenever the data or the look changes */
  React.useEffect(() => {
    const api = apiRef.current;
    if (!ready || !api) return;
    const { chart, lib, entries } = api;
    const wanted = new Set(cleaned.map((c) => c.s.id));
    for (const [id, e] of entries) {
      if (!wanted.has(id)) {
        chart.removeSeries(e.api);
        entries.delete(id);
      }
    }
    cleaned.forEach(({ s, data }, index) => {
      const type = s.type ?? 'line';
      let entry = entries.get(s.id);
      if (entry && entry.type !== type) {
        chart.removeSeries(entry.api);
        entries.delete(s.id);
        entry = undefined;
      }
      const base = {
        lineWidth: (s.lineWidth ?? 2) as 1 | 2 | 3 | 4,
        lineStyle: s.dashed ? lib.LineStyle.Dashed : lib.LineStyle.Solid,
        lastValueVisible: s.endTag !== false,
        priceLineVisible: false,
        crosshairMarkerVisible: true,
        crosshairMarkerRadius: 4,
        crosshairMarkerBorderColor: '#ffffff',
        crosshairMarkerBackgroundColor: s.color,
        pointMarkersVisible: !!s.showPoints,
        pointMarkersRadius: 3,
        // keep the scale able to show the values that must stay in view
        autoscaleInfoProvider:
          index === 0
            ? (orig: () => { priceRange: { minValue: number; maxValue: number } | null; margins?: unknown } | null) => {
                const r = orig();
                const extra = [...(latest.current.includeValues ?? []), ...(latest.current.referenceLines ?? []).map((l) => l.value)];
                if (!r || !r.priceRange || !extra.length) return r as never;
                return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...extra), maxValue: Math.max(r.priceRange.maxValue, ...extra) } } as never;
              }
            : undefined,
      };
      const opts =
        type === 'area'
          ? { ...base, lineColor: s.color, topColor: hexToRgba(s.color, 0.2), bottomColor: hexToRgba(s.color, 0.02) }
          : { ...base, color: s.color };
      if (!entry) {
        const created = chart.addSeries(type === 'area' ? lib.AreaSeries : lib.LineSeries, opts as never);
        entry = { api: created as ISeriesApi<SeriesType>, type, lines: [] };
        entries.set(s.id, entry);
      } else {
        entry.api.applyOptions(opts as never);
      }
      entry.api.setData(data as never);

      // reference lines and high/low markers live on the first series
      if (index === 0) {
        for (const l of entry.lines) entry.api.removePriceLine(l);
        entry.lines = (latest.current.referenceLines ?? []).map((l) =>
          entry!.api.createPriceLine({ price: l.value, color: l.color ?? '#c3cddb', lineWidth: 1, lineStyle: l.dashed ? lib.LineStyle.Dashed : lib.LineStyle.Solid, axisLabelVisible: !!l.label, title: l.label ?? '' }),
        );
        if (latest.current.highLow && data.length >= 2) {
          let hi = data[0]!;
          let lo = data[0]!;
          for (const p of data) {
            if (p.value > hi.value) hi = p;
            if (p.value <= lo.value) lo = p;
          }
          const fmt = s.format ?? latest.current.valueFormat;
          const markers = [
            { time: hi.time as Time, position: 'aboveBar' as const, shape: 'circle' as const, color: '#8a98aa', text: `H ${fmt(hi.value)}`, size: 1 },
            { time: lo.time as Time, position: 'belowBar' as const, shape: 'circle' as const, color: '#8a98aa', text: `L ${fmt(lo.value)}`, size: 1 },
          ].sort((a, b) => (a.time < b.time ? -1 : 1));
          if (entry.markers) entry.markers.setMarkers(markers);
          else entry.markers = lib.createSeriesMarkers(entry.api, markers);
        } else if (entry.markers) {
          entry.markers.setMarkers([]);
        }
      }
    });
    const dates = allDates();
    spanDaysRef.current = dates.length > 1 ? (Date.parse(dates[dates.length - 1]!) - Date.parse(dates[0]!)) / DAY_MS : 0;
    applyRange(latest.current.ranges === false ? null : (activeRef.current ?? latest.current.defaultRange));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, sig, highLow, JSON.stringify(referenceLines ?? []), JSON.stringify(includeValues ?? [])]);

  const pick = (key: TimeSeriesRange) => {
    setActive(key);
    applyRange(key);
  };
  // a manual zoom or pan leaves no chip selected
  const touched = () => setActive((a) => (a === null ? a : null));

  const last = (s: TimeSeriesSeries) => {
    const d = clean(s.data);
    return d.length ? d[d.length - 1]!.value : null;
  };
  const showRanges = ranges !== false && ranges.length > 0 && hasData;
  const heightRem = `${height / 14}rem`;
  const hostW = hostRef.current?.clientWidth ?? 600;
  const flip = hover ? hover.x > hostW * 0.55 : false;

  return (
    <div className={cn('w-full', className)} role="img" aria-label={ariaLabel ?? 'Time-series chart'}>
      {(legend || showRanges) && hasData && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-1">
          {legend ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-[#4a5568]">
              {series.map((s) => {
                const hv = hover?.values.find((v) => v.id === s.id);
                const lastV = last(s);
                const text = hv ? hv.text : lastV === null ? '—' : (s.format ?? valueFormat)(lastV);
                return (
                  <span key={s.id} className="flex items-center gap-2">
                    <i className="h-[3px] w-5 rounded" style={s.dashed ? { background: `repeating-linear-gradient(90deg, ${s.color} 0 5px, transparent 5px 8px)` } : { background: s.color }} />
                    {s.label}
                    <b className="num font-extrabold text-foreground">{text}</b>
                  </span>
                );
              })}
              <span className="num min-w-[5.5rem] text-[12.5px] text-[#6d7a8f]">{hover ? fmtLong(toCalendarDate(hover.time)!) : 'Latest'}</span>
            </div>
          ) : (
            <span />
          )}
          {showRanges && (
            <div role="group" aria-label="Chart range" className="inline-flex items-center gap-0.5 rounded-[10px] border border-[#e1e7f0] bg-[#f4f6fa] p-[3px]">
              {(ranges as readonly TimeSeriesRange[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={active === r}
                  onClick={() => pick(r)}
                  className={cn('h-[28px] min-w-[38px] rounded-[8px] px-2.5 text-[12.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', active === r ? 'bg-white font-extrabold text-foreground shadow-[0_1px_3px_rgba(16,32,64,0.12)]' : 'font-semibold text-[#5a677c] hover:text-foreground')}
                >
                  {r}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="relative" style={{ height: heightRem }}>
        <div ref={hostRef} className={cn('absolute inset-0 select-none', !hasData && 'invisible')} onWheel={touched} onPointerDown={touched} onDoubleClick={() => pick(ranges === false ? 'All' : (defaultRange ?? 'All'))} onPointerLeave={() => setHover(null)} />
        {!ready && hasData && <Skeleton className="absolute inset-0 rounded-[10px]" />}
        {!hasData && <div className="absolute inset-0 grid place-items-center px-6 text-center text-[13.5px] text-[#6d7a8f]">{emptyMessage}</div>}
        {hover && (
          <div
            role="status"
            className="pointer-events-none absolute z-10 min-w-[11rem] rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-2.5 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]"
            style={{ left: hover.x + (flip ? -16 : 16), top: Math.max(4, Math.min(hover.y - 24, height - 90)), transform: flip ? 'translateX(-100%)' : undefined }}
          >
            <div className="mb-1.5 font-extrabold">{fmtLong(toCalendarDate(hover.time)!)}</div>
            {renderTooltip ? (
              renderTooltip({ time: hover.time, values: hover.values })
            ) : (
              hover.values.map((v) => (
                <div key={v.id} className="flex items-center justify-between gap-6 py-0.5">
                  <span className="flex items-center gap-2 text-[#5a677c]">
                    <i className="size-2 rounded-full" style={{ background: v.color }} />
                    {v.label}
                  </span>
                  <b className="num font-extrabold">{v.text}</b>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
