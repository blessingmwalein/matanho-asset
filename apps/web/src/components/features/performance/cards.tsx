'use client';

import * as React from 'react';
import { Check } from 'lucide-react';
import { formatPercent } from '@nexus/shared';
import { Skeleton } from '@/components/ui/controls';
import { IndicativeTag, OsCard, OsCardBody, OsCardHeader } from '@/components/os/os-ui';
import { cn } from '@/lib/utils';
import type { PerfAttribution, PerfBridge, PerfData } from './types';

const bps = (v: number | null | undefined): string => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))} bps`);
const MiniTag = ({ className }: { className?: string }) => <IndicativeTag className={cn('h-[18px] gap-0.5 rounded-[6px] px-1.5 text-[9px] [&_svg]:size-2.5', className)} />;

/* ═══ ACTIVE RETURN BRIDGE ═══════════════════════════════════════════════════ */
export function BridgeCard({ bridge, hasBenchmark, loading, className }: { bridge: PerfBridge | null | undefined; hasBenchmark: boolean; loading: boolean; className?: string }) {
  const max = Math.max(0.01, ...(bridge?.components ?? []).map((c) => Math.abs(c.value)));
  return (
    <OsCard className={cn('flex flex-col', className)}>
      <div className="border-b border-[#eef1f6] pb-4">
        <OsCardHeader eyebrow="Active return bridge" title="What added value" indicative />
      </div>
      <OsCardBody className="flex-1 space-y-[22px] pt-5">
        {loading && !bridge && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}
        {bridge?.components.map((c) => (
          <div key={c.key}>
            <div className="flex items-baseline justify-between gap-3 text-[14px]">
              <span className="text-[#2e3a4d]">{c.label}</span>
              <b className={cn('num text-[14px] font-extrabold', c.value < 0 && 'text-[#b32b43]')}>{formatPercent(c.value, 2, { signed: true })}</b>
            </div>
            <div className="mt-2 h-[6px] rounded-full bg-[#eef2f7]">
              <div className={cn('h-full rounded-full transition-[width] duration-700 ease-out', c.value < 0 ? 'bg-[linear-gradient(90deg,#e24c63,#c63a5c)]' : 'bg-[linear-gradient(90deg,#2864ff,#08a8ba)]')} style={{ width: `${Math.max(3, (Math.abs(c.value) / max) * 100)}%` }} />
            </div>
          </div>
        ))}
        {!loading && !bridge && <p className="py-8 text-center text-[13px] text-muted-foreground">{hasBenchmark ? 'Not enough history to attribute.' : 'This portfolio has no benchmark index, so there is no active return to attribute.'}</p>}
        {bridge && (
          <div className="flex items-center justify-between gap-3 border-t border-[#eef1f6] pt-4 text-[13.5px]">
            <span className="font-bold text-[#2e3a4d]">Active return</span>
            <b className="num font-extrabold">{formatPercent(bridge.total, 2, { signed: true })}</b>
          </div>
        )}
        {bridge?.largest && (
          <div className="border-l-[3px] border-[#2864ff] bg-[#f4f7fc] px-4 py-3.5">
            <div className="text-[13px] text-[#6d7a8f]">Largest decision contribution</div>
            <div className="mt-1 text-[14.5px] font-extrabold">{bridge.largest.text}</div>
            <div className="mt-1 text-[12.5px] leading-snug text-[#6d7a8f]">{bridge.largest.note}</div>
          </div>
        )}
        {bridge && <p className="text-[12px] leading-snug text-[#8a98aa]">The four effects are an indicative split that sums exactly to the real active return above.</p>}
      </OsCardBody>
    </OsCard>
  );
}

/* ═══ BRINSON ATTRIBUTION ════════════════════════════════════════════════════ */
export const AttributionCard = React.forwardRef<HTMLDivElement, { attribution: PerfAttribution | null | undefined; loading: boolean; onExport: () => void; className?: string }>(function AttributionCard({ attribution, loading, onExport, className }, ref) {
  const th = 'whitespace-nowrap border-b border-[#e3e9f1] bg-[#f9fbfd] px-4 py-3 text-left text-[13px] font-bold text-[#111827]';
  const td = 'num border-b border-[#eef1f6] px-4 py-[13px] text-[13.5px]';
  return (
    <div ref={ref} className={cn('scroll-mt-24', className)}>
      <OsCard className="flex h-full flex-col overflow-hidden">
        <OsCardHeader eyebrow="Brinson attribution" title="Allocation & selection" indicative link={attribution ? { label: 'Export', onClick: onExport } : undefined} />
        <div className="nx-scroll mt-4 overflow-x-auto border-t border-[#eef1f6]">
          {loading && !attribution ? (
            <Skeleton className="m-4 h-40" />
          ) : attribution ? (
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr>
                  <th className={th}>Segment</th>
                  <th className={th} title="Current confirmed-holdings weight (real). The MVP keeps no historical position snapshots.">
                    Avg wt.
                  </th>
                  <th className={th} title="Indicative benchmark weight">
                    BM wt.
                  </th>
                  <th className={th}>Allocation</th>
                  <th className={th}>Selection</th>
                  <th className={th}>Interaction</th>
                  <th className={th}>Total active</th>
                </tr>
              </thead>
              <tbody>
                {attribution.rows.map((r) => (
                  <tr key={r.key}>
                    <td className={cn(td, 'font-extrabold')}>{r.label}</td>
                    <td className={td}>{r.avgWeight.toFixed(1)}%</td>
                    <td className={td}>{r.benchmarkWeight.toFixed(1)}%</td>
                    <td className={td}>{bps(r.allocation)}</td>
                    <td className={td}>{bps(r.selection)}</td>
                    <td className={td}>{bps(r.interaction)}</td>
                    <td className={cn(td, r.totalActive > 0.5 && 'text-[#087f5b]')}>{bps(r.totalActive)}</td>
                  </tr>
                ))}
                <tr>
                  <td className={cn(td, 'text-[#5a677c]')} colSpan={6}>
                    {attribution.other.label}
                  </td>
                  <td className={td}>{bps(attribution.other.total)}</td>
                </tr>
                <tr className="bg-[#f9fbfd]">
                  <td className={cn(td, 'border-b-0 font-extrabold')} colSpan={6}>
                    Total active return
                  </td>
                  <td className={cn(td, 'border-b-0 font-extrabold', attribution.total > 0 && 'text-[#087f5b]')}>{bps(attribution.total)}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <p className="px-[22px] py-10 text-center text-[13px] text-muted-foreground">Attribution needs a benchmark index for this portfolio.</p>
          )}
        </div>
        <p className="mt-auto px-[22px] py-3.5 text-[12px] leading-snug text-[#8a98aa]">Average weight is the real current weight by asset class. Benchmark weights and effects are indicative and reconcile to the active return.</p>
      </OsCard>
    </div>
  );
});

/* ═══ RETURN GOVERNANCE ══════════════════════════════════════════════════════ */
export function GovernanceCard({ data, loading, className }: { data: PerfData | undefined; loading: boolean; className?: string }) {
  const pending = data?.governance.pending ?? 0;
  return (
    <OsCard className={cn('flex flex-col overflow-hidden', className)}>
      <div className="flex items-start justify-between gap-3 border-b border-[#eef1f6] px-[22px] pb-4 pt-[20px]">
        <div>
          <div className="os-eyebrow">Return governance</div>
          <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Official-return controls</h2>
        </div>
        {data && (
          <span className={cn('inline-flex h-[30px] shrink-0 items-center rounded-full border px-3.5 text-[13px] font-bold', pending ? 'border-[#e0c397] bg-[#fffaf0] text-[#8c5a0b]' : 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]')}>
            {pending ? `${pending} pending` : 'All clear'}
          </span>
        )}
      </div>
      <ul className="px-[22px] py-1.5">
        {loading && !data && Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="my-4 h-10 w-full" />)}
        {data?.governance.items.map((g) => (
          <li key={g.key} className="flex items-start gap-3.5 border-b border-[#eef1f6] py-[14px] last:border-b-0">
            <span className={cn('mt-0.5 grid size-[28px] shrink-0 place-items-center rounded-full border-[1.5px] text-[13px] font-extrabold', g.state === 'ok' ? 'border-[#5cc4a4] bg-[#f0faf7] text-[#087f5b]' : 'border-[#e3b25a] bg-[#fffaf0] text-[#b4730d]')}>
              {g.state === 'ok' ? <Check className="size-4" strokeWidth={2.5} /> : '!'}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-extrabold">
                {g.label}
                {g.indicative && <MiniTag />}
              </div>
              <div className="mt-0.5 text-[13px] leading-snug text-[#5a677c]">{g.detail}</div>
            </div>
          </li>
        ))}
      </ul>
    </OsCard>
  );
}
