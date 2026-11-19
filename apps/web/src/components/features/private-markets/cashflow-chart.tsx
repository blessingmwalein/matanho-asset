'use client';

import * as React from 'react';
import { Area, Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { OS_COLORS } from '@/components/os/os-ui';
import { tickM, usdM } from './format';
import type { FlowMode, PmMonth } from './types';

const GRID = '#e8edf4';
const AXIS = '#6d7a8f';
export const CF_COLORS = { calls: '#4272f0', dist: '#22a7b6', fees: '#9ba7b8', liquidity: OS_COLORS.violet, floor: '#8a98aa' } as const;

function niceTop(x: number): number {
  if (x <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const f = x / p;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nf * p;
}

const tickLabel = (m: PmMonth | undefined): string => (m ? `${m.label}${m.key.endsWith('-01') ? ` '${m.key.slice(2, 4)}` : ''}` : '');

/**
 * Composed monthly chart: stacked calls + fees (outflows), distributions beside them, closing-liquidity line with a
 * soft fill and a dashed house-floor line on a hidden secondary axis. Hover or click a month to select it.
 */
export function CashflowChart({
  months,
  houseFloor,
  mode,
  selected,
  onSelect,
  height = 320,
}: {
  months: PmMonth[];
  houseFloor: number;
  mode: FlowMode;
  selected: number;
  onSelect: (index: number) => void;
  height?: number;
}) {
  const byKey = React.useMemo(() => new Map(months.map((m) => [m.key, m])), [months]);
  const sel = months[selected] ?? months[0];
  const maxFlow = Math.max(1, ...months.map((m) => Math.max(m.calls + m.fees, m.dist, Math.abs(m.net))));
  const top = niceTop(maxFlow * 1.12);
  const flowDomain: [number, number] = mode === 'net' ? [-top, top] : [0, top];
  const liqTop = niceTop(Math.max(1, ...months.map((m) => m.closing), houseFloor) * 1.1);
  const pick = (s: { activeTooltipIndex?: unknown } | undefined) => {
    const i = Number(s?.activeTooltipIndex);
    if (Number.isInteger(i) && i >= 0 && i < months.length) onSelect(i);
  };

  return (
    <div className="relative" style={{ height }}>
      <div className="pointer-events-none absolute left-[46px] top-1 z-10 text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#6d7a8f]">Monthly flow · US$m</div>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={months} margin={{ top: 22, right: 14, bottom: 4, left: 0 }} barGap={4} barCategoryGap="22%" onMouseMove={pick} onClick={pick} style={{ cursor: 'pointer' }}>
          <defs>
            <linearGradient id="pmLiqFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CF_COLORS.liquidity} stopOpacity={0.18} />
              <stop offset="100%" stopColor={CF_COLORS.liquidity} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="key"
            tickLine={false}
            axisLine={false}
            tick={(p: { x: number | string; y: number | string; payload: { value: unknown } }) => {
              const m = byKey.get(String(p.payload.value));
              const on = sel && m && sel.key === m.key;
              return (
                <text x={Number(p.x)} y={Number(p.y) + 14} textAnchor="middle" fontSize={12} fontWeight={on ? 800 : 600} fill={on ? '#111827' : AXIS}>
                  {tickLabel(m)}
                </text>
              );
            }}
          />
          <YAxis yAxisId="flow" tickLine={false} axisLine={false} width={42} domain={flowDomain} tickCount={5} tick={{ fontSize: 11.5, fill: AXIS, fontWeight: 600 }} tickFormatter={tickM} />
          <YAxis yAxisId="liq" orientation="right" hide domain={[0, liqTop]} />
          <Tooltip
            cursor={{ fill: '#2864ff', fillOpacity: 0.05 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const m = payload[0]!.payload as PmMonth;
              return (
                <div className="min-w-[230px] rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-3 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]">
                  <div className="mb-2 font-extrabold">{m.fullLabel}</div>
                  <Row color={CF_COLORS.calls} label="Calls / outflows" value={usdM(m.calls)} />
                  {m.callsReal > 0 && <Row sub label="issued notices (real)" value={usdM(m.callsReal)} />}
                  {m.callsIndicative > 0 && <Row sub label="projected (indicative)" value={usdM(m.callsIndicative)} />}
                  <Row color={CF_COLORS.fees} label="Fees / other" value={usdM(m.fees)} />
                  <Row color={CF_COLORS.dist} label="Distributions" value={usdM(m.dist)} />
                  <Row label="Net flow" value={usdM(m.net, 'USD', { signed: true })} strong />
                  <Row color={CF_COLORS.liquidity} label="Closing liquidity" value={usdM(m.closing)} strong />
                </div>
              );
            }}
          />
          {sel && <ReferenceLine yAxisId="flow" x={sel.key} stroke={OS_COLORS.blue} strokeOpacity={0.35} strokeDasharray="3 3" />}
          <Area yAxisId="liq" type="monotone" dataKey="closing" stroke="none" fill="url(#pmLiqFill)" isAnimationActive={false} activeDot={false} tooltipType="none" />
          {mode === 'gross' ? (
            <>
              <Bar yAxisId="flow" dataKey="fees" stackId="out" fill={CF_COLORS.fees} maxBarSize={28} isAnimationActive={false} />
              <Bar yAxisId="flow" dataKey="calls" stackId="out" fill={CF_COLORS.calls} maxBarSize={28} radius={[5, 5, 0, 0]} isAnimationActive={false} />
              <Bar yAxisId="flow" dataKey="dist" stackId="in" fill={CF_COLORS.dist} maxBarSize={28} radius={[5, 5, 0, 0]} isAnimationActive={false} />
            </>
          ) : (
            <Bar yAxisId="flow" dataKey="net" maxBarSize={34} radius={[5, 5, 5, 5]} isAnimationActive={false}>
              {months.map((m) => (
                <Cell key={m.key} fill={m.net >= 0 ? CF_COLORS.dist : CF_COLORS.calls} />
              ))}
            </Bar>
          )}
          <ReferenceLine yAxisId="liq" y={houseFloor} stroke={CF_COLORS.floor} strokeDasharray="5 4" strokeWidth={1.5} label={{ value: 'House liquidity floor', position: 'insideBottomLeft', fontSize: 11, fill: '#6d7a8f' }} />
          <Line yAxisId="liq" type="monotone" dataKey="closing" stroke={CF_COLORS.liquidity} strokeWidth={2.5} dot={{ r: 3.5, fill: '#fff', stroke: CF_COLORS.liquidity, strokeWidth: 2 }} activeDot={{ r: 5, strokeWidth: 0, fill: CF_COLORS.liquidity }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function Row({ label, value, color, strong, sub }: { label: string; value: string; color?: string; strong?: boolean; sub?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-6 py-0.5 ${sub ? 'pl-4 text-[11.5px]' : ''}`}>
      <span className="flex items-center gap-2 text-[#5a677c]">
        {color && <i className="size-2 rounded-[2px]" style={{ background: color }} />}
        {label}
      </span>
      <b className={`num ${strong ? 'font-extrabold' : 'font-bold'}`}>{value}</b>
    </div>
  );
}
