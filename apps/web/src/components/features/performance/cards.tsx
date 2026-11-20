'use client';

import * as React from 'react';
import { Check, X } from 'lucide-react';
import { formatPercent } from '@nexus/shared';
import { Skeleton } from '@/components/ui/controls';
import { OsCard, OsCardBody, OsCardHeader } from '@/components/os/os-ui';
import { cn } from '@/lib/utils';
import type { PerfAttribution, PerfBridge, PerfData } from './types';

const bps = (v: number | null | undefined): string => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))} bps`);
const pc = (v: number | null | undefined): string => (v == null ? '—' : formatPercent(v, 2));

/* ═══ ACTIVE RETURN BRIDGE ═══════════════════════════════════════════════════ */
export function BridgeCard({ bridge, reason, loading, className }: { bridge: PerfBridge | null | undefined; reason: string | null | undefined; loading: boolean; className?: string }) {
  const max = Math.max(0.01, ...(bridge?.components ?? []).map((c) => Math.abs(c.value)));
  return (
    <OsCard className={cn('flex flex-col', className)}>
      <div className="border-b border-[#eef1f6] pb-4">
        <OsCardHeader eyebrow="Active return bridge" title="What added value" />
      </div>
      <OsCardBody className="flex-1 space-y-[22px] pt-5">
        {loading && !bridge && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}
        {bridge?.components.map((c) => (
          <div key={c.key} title={c.note}>
            <div className="flex items-baseline justify-between gap-3 text-[14px]">
              <span className="text-[#2e3a4d]">{c.label}</span>
              <b className={cn('num text-[14px] font-extrabold', c.value < 0 && 'text-[#b32b43]')}>{formatPercent(c.value, 2, { signed: true })}</b>
            </div>
            <div className="mt-2 h-[6px] rounded-full bg-[#eef2f7]">
              <div className={cn('h-full rounded-full transition-[width] duration-700 ease-out', c.value < 0 ? 'bg-[linear-gradient(90deg,#e24c63,#c63a5c)]' : 'bg-[linear-gradient(90deg,#2864ff,#08a8ba)]')} style={{ width: `${Math.max(3, (Math.abs(c.value) / max) * 100)}%` }} />
            </div>
          </div>
        ))}
        {!loading && !bridge && <p className="py-8 text-center text-[13px] leading-relaxed text-muted-foreground">{reason ?? 'The active return cannot be attributed for this period.'}</p>}
        {bridge && (
          <div className="flex items-center justify-between gap-3 border-t border-[#eef1f6] pt-4 text-[13.5px]">
            <span className="font-bold text-[#2e3a4d]">Active return</span>
            <b className="num font-extrabold">{formatPercent(bridge.total, 2, { signed: true })}</b>
          </div>
        )}
        {bridge?.largest && (
          <div className="border-l-[3px] border-[#2864ff] bg-[#f4f7fc] px-4 py-3.5">
            <div className="text-[13px] text-[#6d7a8f]">Largest position contribution</div>
            <div className="mt-1 text-[14.5px] font-extrabold">{bridge.largest.text}</div>
            <div className="mt-1 text-[12.5px] leading-snug text-[#6d7a8f]">{bridge.largest.note}</div>
          </div>
        )}
        {bridge && (
          <p className="text-[12px] leading-snug text-[#8a98aa]">
            The effects come from the Brinson-Fachler table. What it cannot explain is shown as &ldquo;Trading / implementation and flows&rdquo;, so the components add up to the active return (time-weighted return less benchmark return).
          </p>
        )}
      </OsCardBody>
    </OsCard>
  );
}

/* ═══ BRINSON ATTRIBUTION ════════════════════════════════════════════════════ */
export const AttributionCard = React.forwardRef<HTMLDivElement, { attribution: PerfAttribution | null | undefined; reason: string | null | undefined; loading: boolean; onExport: () => void; className?: string }>(function AttributionCard({ attribution, reason, loading, onExport, className }, ref) {
  const th = 'whitespace-nowrap border-b border-[#e3e9f1] bg-[#f9fbfd] px-3 py-3 text-left text-[13px] font-bold text-[#111827]';
  const td = 'num border-b border-[#eef1f6] px-3 py-[13px] text-[13.5px]';
  const d = attribution?.details;
  return (
    <div ref={ref} className={cn('scroll-mt-24', className)}>
      <OsCard className="flex h-full flex-col overflow-hidden">
        <OsCardHeader eyebrow="Brinson-Fachler attribution" title="Allocation & selection" link={attribution ? { label: 'Export', onClick: onExport } : undefined} />
        <div className="nx-scroll mt-4 overflow-x-auto border-t border-[#eef1f6]">
          {loading && !attribution ? (
            <Skeleton className="m-4 h-40" />
          ) : attribution ? (
            <table className="w-full min-w-[760px] border-collapse">
              <thead>
                <tr>
                  <th className={th}>Segment</th>
                  <th className={th} title="Portfolio weight at the start of the period, rebuilt from the transaction history">
                    Start wt.
                  </th>
                  <th className={th} title="Benchmark weight in force at the start of the period">
                    BM wt.
                  </th>
                  <th className={th} title="Buy-and-hold price return of the start-of-period holdings in this class">
                    Port. return
                  </th>
                  <th className={th} title="Benchmark index return of the class over the period">
                    BM return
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
                    <td className={td}>{pc(r.portfolioReturn)}</td>
                    <td className={td}>{pc(r.benchmarkReturn)}</td>
                    <td className={td}>{bps(r.allocation)}</td>
                    <td className={td}>{bps(r.selection)}</td>
                    <td className={td}>{bps(r.interaction)}</td>
                    <td className={cn(td, r.totalActive > 0.5 && 'text-[#087f5b]', r.totalActive < -0.5 && 'text-[#b32b43]')}>{bps(r.totalActive)}</td>
                  </tr>
                ))}
                <tr>
                  <td className={cn(td, 'text-[#5a677c]')} colSpan={8}>
                    {attribution.other.label}
                  </td>
                  <td className={td}>{bps(attribution.other.total)}</td>
                </tr>
                <tr className="bg-[#f9fbfd]">
                  <td className={cn(td, 'border-b-0 font-extrabold')} colSpan={8}>
                    Active return (time-weighted return less benchmark)
                  </td>
                  <td className={cn(td, 'border-b-0 font-extrabold', attribution.total > 0 && 'text-[#087f5b]', attribution.total < 0 && 'text-[#b32b43]')}>{bps(attribution.total)}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <p className="px-[22px] py-10 text-center text-[13px] leading-relaxed text-muted-foreground">{reason ?? 'Attribution is not available for this period.'}</p>
          )}
        </div>
        <div className="mt-auto space-y-1 px-[22px] py-3.5 text-[12px] leading-snug text-[#8a98aa]">
          <p>Single-period Brinson-Fachler by asset class on start-of-period holdings (price return, buy-and-hold). Income, cash yield, trading and flows land in &ldquo;Trading / implementation and flows&rdquo;.</p>
          {d?.reconstruction && (
            <p>
              Holdings rebuilt from transactions are worth {Number(d.reconstruction.startValue).toLocaleString('en-US', { maximumFractionDigits: 0 })} at the start against a valuation point of {Number(d.reconstruction.navAtStart).toLocaleString('en-US', { maximumFractionDigits: 0 })}
              {d.reconstruction.differencePct != null ? ` (${d.reconstruction.differencePct > 0 ? '+' : ''}${d.reconstruction.differencePct}%)` : ''}.
              {d.pricing ? ` ${d.pricing.coveragePct}% of non-cash value priced from stored closes.` : ''}
              {d.pricing && d.pricing.fallbacks.length ? ` Valued at cost: ${d.pricing.fallbacks.join('; ')}.` : ''}
            </p>
          )}
          {d?.currencyNote && <p>{d.currencyNote}</p>}
        </div>
      </OsCard>
    </div>
  );
});

/* ═══ RETURN GOVERNANCE ══════════════════════════════════════════════════════ */
export function GovernanceCard({ data, loading, className }: { data: PerfData | undefined; loading: boolean; className?: string }) {
  const pending = data?.governance.pending ?? 0;
  const failing = data?.governance.items.filter((i) => i.state === 'fail').length ?? 0;
  return (
    <OsCard className={cn('flex flex-col overflow-hidden', className)}>
      <div className="flex items-start justify-between gap-3 border-b border-[#eef1f6] px-[22px] pb-4 pt-[20px]">
        <div>
          <div className="os-eyebrow">Return governance</div>
          <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Official-return controls</h2>
        </div>
        {data && (
          <span className={cn('inline-flex h-[30px] shrink-0 items-center rounded-full border px-3.5 text-[13px] font-bold', failing ? 'border-[#f2b8c2] bg-[#fff0f2] text-[#b32b43]' : pending ? 'border-[#e0c397] bg-[#fffaf0] text-[#8c5a0b]' : 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]')}>
            {failing ? `${failing} blocking` : pending ? `${pending} to review` : 'All clear'}
          </span>
        )}
      </div>
      <ul className="px-[22px] py-1.5">
        {loading && !data && Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="my-4 h-10 w-full" />)}
        {data?.governance.items.map((g) => (
          <li key={g.key} className="flex items-start gap-3.5 border-b border-[#eef1f6] py-[14px] last:border-b-0">
            <span className={cn('mt-0.5 grid size-[28px] shrink-0 place-items-center rounded-full border-[1.5px] text-[13px] font-extrabold', g.state === 'ok' ? 'border-[#5cc4a4] bg-[#f0faf7] text-[#087f5b]' : g.state === 'fail' ? 'border-[#e58a99] bg-[#fff0f2] text-[#b32b43]' : 'border-[#e3b25a] bg-[#fffaf0] text-[#b4730d]')}>
              {g.state === 'ok' ? <Check className="size-4" strokeWidth={2.5} /> : g.state === 'fail' ? <X className="size-4" strokeWidth={2.5} /> : '!'}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-extrabold">
                {g.label}
                {g.state === 'fail' && <span className="rounded-[6px] border border-[#f2b8c2] bg-[#fff0f2] px-1.5 py-px text-[10px] font-extrabold uppercase tracking-[0.06em] text-[#b32b43]">Blocks locking</span>}
              </div>
              <div className="mt-0.5 text-[13px] leading-snug text-[#5a677c]">{g.detail}</div>
            </div>
          </li>
        ))}
      </ul>
    </OsCard>
  );
}
