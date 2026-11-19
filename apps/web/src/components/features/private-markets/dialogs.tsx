'use client';

import * as React from 'react';
import { formatDate, formatMoney } from '@nexus/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { IndicativeTag, StatusChip } from '@/components/os/os-ui';
import { cn } from '@/lib/utils';
import { usdM } from './format';
import type { PmOverview } from './types';

export function NewInvestmentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New investment" description="How private vehicles are set up in the MVP" size="md">
        <div className="space-y-3 text-[13px] leading-relaxed text-ink-2">
          <p>
            New private-market vehicles (funds, co-investments and direct holdings) are set up by <b>fund administration</b> in the MVP. Once a fund and an investor commitment exist, the vehicle appears in the investment inventory with its NAV, unfunded commitment and capital-call history.
          </p>
          <p>Nothing can be created from this screen. Capital calls and distributions are issued by the administrator and acknowledged by the investor in the portal.</p>
        </div>
        <DialogFooter>
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            Got it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LineageDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (o: boolean) => void; data: PmOverview | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Inputs & lineage" description="Which numbers on this page come from your records and which are sample data" size="lg">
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
          The forecast is a deterministic pacing model, not a manager forecast: the same inputs always give the same chart. Scenario toggles change pacing multipliers and event timing only.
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

export function FundingPlanDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (o: boolean) => void; data: PmOverview | undefined }) {
  const f = data?.forecast;
  const wf = new Map((data?.waterfall ?? []).map((w) => [w.key, w]));
  const fees = f ? f.months.reduce((a, m) => a + m.fees, 0) : 0;
  const end = f?.months[f.months.length - 1];
  const trough = f ? [...f.months].sort((a, b) => a.closing - b.closing)[0] : undefined;
  const sources = [
    { label: wf.get('cash')?.label ?? 'Free cash', value: wf.get('cash')?.value ?? 0, ind: false },
    { label: wf.get('tbills')?.label ?? 'T-bills / MMF', value: wf.get('tbills')?.value ?? 0, ind: wf.get('tbills')?.source === 'indicative' },
    { label: wf.get('line')?.label ?? 'Committed line', value: wf.get('line')?.value ?? 0, ind: true },
    { label: 'Projected distributions', value: f?.projectedDistributions ?? 0, ind: true },
  ];
  const uses = [
    { label: 'Projected capital calls', value: f?.projectedCalls ?? 0, ind: (f?.projectedCalls ?? 0) > (f?.realCallsInWindow ?? 0) },
    { label: 'Fees and other', value: fees, ind: true },
    { label: wf.get('reserved')?.label ?? 'Reserved margin', value: wf.get('reserved')?.value ?? 0, ind: true },
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Funding plan" description={`${data?.scenarioLabel ?? ''} · ${data?.horizon ?? ''} horizon`} size="lg">
        <div className="grid gap-5 sm:grid-cols-2">
          <PlanList title="Sources" rows={sources} />
          <PlanList title="Uses" rows={uses} />
        </div>
        <dl className="mt-5 grid gap-px overflow-hidden rounded-lg border border-border-soft bg-border-soft text-[12.5px] sm:grid-cols-3">
          <Stat label="Liquidity cover" value={f?.cover == null ? '—' : `${f.cover.toFixed(2)}×`} hint={f ? `house floor ${f.minCover.toFixed(2)}×` : undefined} />
          <Stat label="Closing liquidity" value={end ? usdM(end.closing) : '—'} hint={end ? `end of ${end.fullLabel}` : undefined} />
          <Stat label="Lowest month" value={trough ? usdM(trough.closing) : '—'} hint={trough?.fullLabel} />
        </dl>
        <p className="mt-4 text-[12px] leading-relaxed text-muted-foreground">
          Informational only. Funding instructions and any draw on a liquidity line are executed by treasury outside the MVP, and nothing is recorded or changed by opening this plan. Cash and short-term paper come from confirmed holdings; rows tagged Indicative are sample values.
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

function PlanList({ title, rows }: { title: string; rows: Array<{ label: string; value: number; ind: boolean }> }) {
  const total = rows.reduce((a, r) => a + r.value, 0);
  return (
    <div>
      <div className="eyebrow mb-1.5">{title}</div>
      <ul className="rounded-lg border border-border-soft">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center justify-between gap-3 border-b border-border-soft px-3 py-2.5 text-[12.5px] last:border-b-0">
            <span className="flex min-w-0 items-center gap-1.5">
              {r.ind && <i className="size-1.5 shrink-0 rounded-full bg-[#e49719]" title="Indicative" />}
              <span className="truncate">{r.label}</span>
            </span>
            <b className="num shrink-0">{usdM(r.value)}</b>
          </li>
        ))}
        <li className="flex items-center justify-between bg-surface-2 px-3 py-2.5 text-[12.5px] font-semibold">
          <span>Total {title.toLowerCase()}</span>
          <span className="num">{usdM(total)}</span>
        </li>
      </ul>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-surface px-3.5 py-3">
      <dt className="eyebrow">{label}</dt>
      <dd className={cn('num mt-1 text-[16px] font-semibold')}>{value}</dd>
      {hint && <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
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
