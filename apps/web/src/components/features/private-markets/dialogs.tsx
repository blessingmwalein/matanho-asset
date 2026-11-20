'use client';

import * as React from 'react';
import { formatDate, formatMoney } from '@nexus/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { IndicativeTag, StatusChip } from '@/components/os/os-ui';
import { cn } from '@/lib/utils';
import type { PmOverview } from './types';

export function LineageDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (o: boolean) => void; data: PmOverview | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Inputs & lineage" description="Where each number on this page comes from" size="lg">
        <ul className="divide-y divide-border-soft">
          {(data?.lineage ?? []).map((l) => (
            <li key={l.item} className="grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-1 py-3">
              <div className="min-w-0">
                <div className="text-[13px] font-semibold">{l.item}</div>
                <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{l.basis}</div>
              </div>
              {l.source === 'real' ? <StatusChip tone="green">Real</StatusChip> : <IndicativeTag />}
            </li>
          ))}
        </ul>
        <p className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-[12px] leading-snug text-muted-foreground">
          The forecast is built from the items you maintain, not from a manager feed. Scenario toggles apply the multipliers and distribution delay saved under Administration, Settings, Liquidity scenarios.
        </p>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── More popover content (real lists) ───────────────────────────────────────── */
export function MoreLists({ data }: { data: PmOverview | undefined }) {
  const [tab, setTab] = React.useState<'valuations' | 'calls'>('valuations');
  return (
    <div>
      <div className="flex gap-1 border-b border-[#e3e9f1] px-3 pt-2">
        {(['valuations', 'calls'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn('-mb-px border-b-2 px-3 py-2 text-[13px] outline-none', tab === t ? 'border-[#245cff] font-extrabold' : 'border-transparent font-semibold text-[#5a677c] hover:text-foreground')}>
            {t === 'valuations' ? 'Valuations' : 'Capital calls'}
          </button>
        ))}
      </div>
      <div className="nx-scroll max-h-[340px] overflow-y-auto">
        {!data && <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Loading…</p>}
        {data && tab === 'valuations' && (
          <ul>
            {data.valuations.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 border-b border-[#eef1f6] px-4 py-3 last:border-b-0">
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-bold">{v.fund}</div>
                  <div className="text-[12px] text-[#6d7a8f]">
                    {v.investor} · as of {formatDate(v.asOf)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="num text-[13.5px] font-extrabold">{formatMoney(v.nav, 'USD', { decimals: 0 })}</div>
                  <div className={cn('text-[11.5px] font-semibold', v.stale ? 'text-[#b32b43]' : 'text-[#6d7a8f]')}>{v.ageDays} days{v.stale ? ' · stale' : ''}</div>
                </div>
              </li>
            ))}
            {!data.valuations.length && <li className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No commitments recorded.</li>}
          </ul>
        )}
        {data && tab === 'calls' && (
          <ul>
            {data.capitalCalls.map((c) => (
              <li key={c.ref} className="flex items-center justify-between gap-3 border-b border-[#eef1f6] px-4 py-3 last:border-b-0">
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-bold">
                    {c.ref} · {c.kind === 'CALL' ? 'Call' : 'Distribution'}
                  </div>
                  <div className="truncate text-[12px] text-[#6d7a8f]">
                    {c.fund} · {c.dueDate ? `due ${formatDate(c.dueDate)}` : `issued ${formatDate(c.issueDate)}`}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="num text-[13.5px] font-extrabold">{formatMoney(c.amount, 'USD', { decimals: 0 })}</div>
                  <div className="text-[11.5px] font-semibold text-[#6d7a8f]">{c.status.charAt(0) + c.status.slice(1).toLowerCase()}</div>
                </div>
              </li>
            ))}
            {!data.capitalCalls.length && <li className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No capital events recorded.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
