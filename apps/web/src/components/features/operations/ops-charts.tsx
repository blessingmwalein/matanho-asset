'use client';

import * as React from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCompactMoney } from '@nexus/shared';
import { cn } from '@/lib/utils';
import type { OperationsInsight } from './types';

const GRID = '#e8edf4';
const AXIS = '#4a5568';

function LegendToggle({ items, hidden, onToggle }: { items: Array<{ key: string; label: string; swatch: React.ReactNode }>; hidden: Set<string>; onToggle: (k: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[#e8edf4] px-[22px] py-3.5 text-[13.5px] text-[#4a5568]">
      {items.map((i) => (
        <button key={i.key} type="button" onClick={() => onToggle(i.key)} aria-pressed={!hidden.has(i.key)} title={hidden.has(i.key) ? 'Show series' : 'Hide series'} className={cn('flex items-center gap-2 outline-none transition-opacity focus-visible:underline', hidden.has(i.key) && 'opacity-40')}>
          {i.swatch}
          {i.label}
        </button>
      ))}
    </div>
  );
}

/* ═══ Workload by hour (real: task timestamps and audit events, Africa/Harare) ═ */
const WORKLOAD = [
  { key: 'active', label: 'Due / active tasks', color: '#2864ff', dash: undefined },
  { key: 'completed', label: 'Completed cumulative', color: '#12875f', dash: undefined },
  { key: 'blocked', label: 'Blocked tasks', color: '#d23d54', dash: '5 4' },
  { key: 'events', label: 'Staff actions in the hour', color: '#7357f6', dash: '2 3' },
] as const;

export function WorkloadChart({ hours }: { hours: OperationsInsight['workload']['hours'] }) {
  const [hidden, setHidden] = React.useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const values = hours.flatMap((h) => [h.active, h.completed, h.blocked, h.events]).filter((n): n is number => n !== null);
  const max = Math.max(10, ...values);
  const step = max <= 10 ? 2 : max <= 25 ? 5 : max <= 50 ? 10 : 20;
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  if (values.length === 0) {
    return <p className="px-[22px] py-16 text-center text-[14px] text-[#6d7a8f]">The operating day (09:00 to 18:00 CAT) has not started yet. Counts appear here hour by hour.</p>;
  }
  return (
    <div>
      <div className="h-[320px] px-3 pt-2">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={hours} margin={{ top: 12, right: 24, bottom: 22, left: 8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="hour" tickLine={false} axisLine={{ stroke: GRID }} tick={{ fontSize: 12, fill: AXIS, fontWeight: 600 }} label={{ value: 'OPERATING HOUR', position: 'insideBottom', offset: -14, fontSize: 11, fontWeight: 700, fill: AXIS }} />
            <YAxis tickLine={false} axisLine={false} width={44} domain={[0, top]} ticks={ticks} tick={{ fontSize: 12, fill: AXIS, fontWeight: 600 }} label={{ value: 'TASK COUNT', angle: -90, position: 'insideLeft', offset: 4, fontSize: 11, fontWeight: 700, fill: AXIS }} />
            <Tooltip
              cursor={{ stroke: '#9fb0c8', strokeDasharray: '3 3' }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                return (
                  <div className="min-w-[190px] rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-3 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]">
                    <div className="mb-2 font-extrabold">{label} CAT</div>
                    {WORKLOAD.filter((s) => !hidden.has(s.key)).map((s) => (
                      <div key={s.key} className="flex items-center justify-between gap-6 py-0.5">
                        <span className="flex items-center gap-2 text-[#5a677c]">
                          <i className="size-2 rounded-full" style={{ background: s.color }} />
                          {s.label}
                        </span>
                        <b className="num font-extrabold">{String(payload.find((p) => p.dataKey === s.key)?.value ?? '–')}</b>
                      </div>
                    ))}
                  </div>
                );
              }}
            />
            {WORKLOAD.map((s) =>
              hidden.has(s.key) ? null : <Line key={s.key} type="linear" dataKey={s.key} stroke={s.color} strokeWidth={2} strokeDasharray={s.dash} dot={{ r: 3.5, fill: '#fff', stroke: s.color, strokeWidth: 2 }} activeDot={{ r: 5, strokeWidth: 0, fill: s.color }} isAnimationActive={false} />,
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <LegendToggle
        hidden={hidden}
        onToggle={toggle}
        items={WORKLOAD.map((s) => ({ key: s.key, label: s.label, swatch: <i className="inline-block h-0 w-6 border-t-2" style={{ borderColor: s.color, borderStyle: s.dash ? 'dashed' : 'solid' }} /> }))}
      />
    </div>
  );
}

/* ═══ Cash movement by event (real calls / distributions + indicative extras) ═ */
const CASH = [
  { key: 'inflow', label: 'Inflows', color: '#43b39b', stroke: '#14624f' },
  { key: 'outflow', label: 'Outflows', color: '#6f86ee', stroke: '#2a3f9e' },
] as const;

export function CashChart({ events, currency }: { events: OperationsInsight['cashChart']['events']; currency: string }) {
  const [hidden, setHidden] = React.useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  // chart geometry only: the exact amounts stay as strings in the API payload and in the tooltip
  const data = events.map((e) => ({ ...e, inflowN: Number(e.inflow), outflowN: Number(e.outflow) }));
  const max = Math.max(1, ...data.flatMap((d) => [d.inflowN, d.outflowN]));
  const step = max <= 400_000 ? 100_000 : max <= 1_200_000 ? 300_000 : 500_000;
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);

  return (
    <div>
      <div className="h-[320px] px-3 pt-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 12, right: 20, bottom: 24, left: 8 }} barGap={4} barCategoryGap="22%">
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: GRID }} tick={{ fontSize: 13, fill: AXIS, fontWeight: 600 }} label={{ value: 'DEADLINE / EVENT', position: 'insideBottom', offset: -16, fontSize: 11, fontWeight: 700, fill: AXIS }} />
            <YAxis tickLine={false} axisLine={false} width={58} domain={[0, top]} ticks={ticks} tickFormatter={(v: number) => `${(v / 1e6).toFixed(1)}m`} tick={{ fontSize: 12, fill: AXIS, fontWeight: 600 }} label={{ value: `CASH MOVEMENT · ${currency} m`, angle: -90, position: 'insideLeft', offset: -2, fontSize: 11, fontWeight: 700, fill: AXIS }} />
            <Tooltip
              cursor={{ fill: 'rgba(36,92,255,0.05)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const e = payload[0]!.payload as (typeof data)[number];
                return (
                  <div className="min-w-[210px] rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-3 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]">
                    <div className="mb-2 flex items-center justify-between gap-3 font-extrabold">
                      {e.label}
                      <span className={cn('rounded-[6px] px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide', e.indicative ? 'bg-[#fff8e6] text-[#8a5a0b]' : 'bg-[#eaf7f2] text-[#087a61]')}>{e.indicative ? 'Indicative' : 'From records'}</span>
                    </div>
                    {CASH.filter((c) => !hidden.has(c.key)).map((c) => (
                      <div key={c.key} className="flex items-center justify-between gap-6 py-0.5">
                        <span className="flex items-center gap-2 text-[#5a677c]">
                          <i className="size-2 rounded-[2px]" style={{ background: c.color }} />
                          {c.label}
                        </span>
                        <b className="num font-extrabold">{formatCompactMoney(c.key === 'inflow' ? e.inflow : e.outflow, currency)}</b>
                      </div>
                    ))}
                  </div>
                );
              }}
            />
            {!hidden.has('inflow') && (
              <Bar dataKey="inflowN" radius={[3, 3, 0, 0]} isAnimationActive={false} maxBarSize={44}>
                {data.map((d) => (
                  <Cell key={d.key} fill={CASH[0].color} fillOpacity={d.indicative ? 0.55 : 1} stroke={CASH[0].stroke} strokeWidth={1.5} strokeDasharray={d.indicative ? '4 3' : undefined} />
                ))}
              </Bar>
            )}
            {!hidden.has('outflow') && (
              <Bar dataKey="outflowN" radius={[3, 3, 0, 0]} isAnimationActive={false} maxBarSize={44}>
                {data.map((d) => (
                  <Cell key={d.key} fill={CASH[1].color} fillOpacity={d.indicative ? 0.55 : 1} stroke={CASH[1].stroke} strokeWidth={1.5} strokeDasharray={d.indicative ? '4 3' : undefined} />
                ))}
              </Bar>
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <LegendToggle hidden={hidden} onToggle={toggle} items={CASH.map((c) => ({ key: c.key, label: c.label, swatch: <i className="inline-block size-3 rounded-[3px] border" style={{ background: c.color, borderColor: c.stroke }} /> }))} />
    </div>
  );
}
