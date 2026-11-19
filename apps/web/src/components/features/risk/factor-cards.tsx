'use client';

import * as React from 'react';
import { formatMoney, formatPercent } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { DetailSection } from '@/components/nx/blocks';
import { EmptyState } from '@/components/nx/layout';
import { IndicativeTag, OS_COLORS, OsCard, OsCardHeader, OsLink, StatusChip } from '@/components/os/os-ui';
import { SECTION_IDS } from './posture-section';
import type { RiskOverview } from './types';

const level = (n: number) => (n >= 70 ? 'High' : n >= 40 ? 'Medium' : 'Low');

/* ═══ Factor lens ═══════════════════════════════════════════════════════════════ */
export function FactorLensCard({ d }: { d: RiskOverview }) {
  const rows = d.factors.rows;
  const [sel, setSel] = React.useState(() => rows[0]?.key ?? '');
  const cur = rows.find((r) => r.key === sel) ?? rows[0];
  if (!cur) return null;
  const title = cur.current >= 80 ? 'Review before risk-taking' : cur.current >= 60 ? 'Monitor and size carefully' : 'No action needed now';

  return (
    <OsCard id={SECTION_IDS.drivers} className="scroll-mt-24 flex flex-col">
      <OsCardHeader eyebrow="Factor lens" title="Risk contribution by factor" description="Indicative contribution score; use drill-through for model and exposure evidence." indicative />
      <div className="mt-4 flex flex-wrap items-center gap-5 border-t border-[#eceff4] px-[22px] pt-4 text-[13px] text-[#4a5568]">
        <span className="flex items-center gap-2"><i className="h-[7px] w-5 rounded-full" style={{ background: OS_COLORS.blue }} /> Current contribution</span>
        <span className="flex items-center gap-2"><i className="h-[7px] w-5 rounded-full" style={{ background: OS_COLORS.violet }} /> Severe stress</span>
      </div>
      <div className="grid flex-1 gap-5 px-[22px] py-4 lg:grid-cols-[minmax(0,1fr)_minmax(250px,0.62fr)]">
        <ul className="space-y-2.5" role="listbox" aria-label="Risk factors">
          {rows.map((r) => (
            <li key={r.key}>
              <button
                type="button"
                role="option"
                aria-selected={r.key === sel}
                onClick={() => setSel(r.key)}
                className={cn('grid w-full grid-cols-[110px_minmax(0,1fr)_30px] items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', r.key === sel ? 'bg-[#f1f5fd]' : 'hover:bg-[#f7f9fc]')}
                title={`Current ${r.current} · severe stress ${r.severe}`}
              >
                <span className="text-[14px] font-bold">{r.label}</span>
                <span className="relative block h-[14px] overflow-hidden rounded-full bg-[#e9edf4]">
                  <span className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500" style={{ width: `${r.severe}%`, background: OS_COLORS.violet }} />
                  <span className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500" style={{ width: `${r.current}%`, background: 'linear-gradient(90deg,#2864ff,#08a8ba)' }} />
                </span>
                <span className="num text-right text-[14px] font-extrabold">{r.current}</span>
              </button>
            </li>
          ))}
        </ul>

        <aside className="rounded-[14px] border border-[#e1e7f0] bg-[#fbfcfe] p-5" aria-live="polite">
          <div className="os-label text-[11px]">Selected driver</div>
          <div className="mt-2 text-[22px] font-extrabold leading-tight tracking-[-0.02em]">{cur.label}</div>
          <p className="mt-1.5 text-[13.5px] leading-snug text-[#5a677c]">{cur.blurb}</p>
          <hr className="my-4 border-[#e8edf4]" />
          <div className="os-label text-[11px]">Current / severe</div>
          <div className="num mt-1.5 text-[23px] font-extrabold tracking-[-0.02em]">
            {cur.current} / {cur.severe}
          </div>
          <p className="mt-1 text-[13px] text-[#6d7a8f]">Contribution score out of 100.</p>
          <hr className="my-4 border-[#e8edf4]" />
          <div className="os-label text-[11px]">Suggested action</div>
          <div className="mt-1.5 text-[19px] font-extrabold leading-tight tracking-[-0.01em]">{title}</div>
          <p className="mt-1.5 text-[13px] leading-snug text-[#5a677c]">{cur.action}</p>
        </aside>
      </div>
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-[#e8edf4] bg-[#fbfcfe] px-[22px] py-3.5 text-[13px] text-[#4a5568] rounded-b-[14px]">
        <span>Click a factor to explain the driver and severe-stress change.</span>
        <span className="text-[#6d7a8f]">0 low · 100 high</span>
      </div>
    </OsCard>
  );
}

/* ═══ Factor / sleeve map (heatmap) ════════════════════════════════════════════ */
const cellBg = (n: number) => `rgba(40,100,255,${(0.16 + (n / 100) * 0.84).toFixed(2)})`;

export function SleeveMapCard({ d }: { d: RiskOverview }) {
  const h = d.heatmap;
  const [open, setOpen] = React.useState<{ r: number; c: number } | null>(null);
  const sleeve = open ? d.sleeves.find((s) => s.key === h.cols[open.c]!.key) : null;
  const score = open ? h.scores[open.r]![open.c]! : 0;

  return (
    <OsCard className="flex flex-col">
      <OsCardHeader eyebrow="Factor / sleeve map" title="Where risk is concentrated" description="Click a cell to open the associated exposure view." indicative />
      <div className="mt-4 flex-1 border-t border-[#eceff4] px-[22px] py-5">
        <div className="grid grid-cols-[72px_repeat(5,minmax(0,1fr))] items-end gap-2">
          <span />
          {h.cols.map((c) => (
            <span key={c.key} className="pb-1 text-center text-[12.5px] font-bold text-[#4a5568]">
              {c.label}
            </span>
          ))}
          {h.rows.map((row, r) => (
            <React.Fragment key={row}>
              <span className="self-center text-[12.5px] font-bold text-[#4a5568]">{row}</span>
              {h.cols.map((c, ci) => {
                const n = h.scores[r]![ci]!;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setOpen({ r, c: ci })}
                    aria-label={`${row} on ${c.label}: ${n}, ${level(n)}`}
                    className={cn('flex h-[76px] flex-col items-center justify-center rounded-[11px] outline-none ring-offset-1 transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary/60', n >= 55 ? 'text-white' : 'text-[#14213d]')}
                    style={{ background: cellBg(n) }}
                  >
                    <span className="num text-[17px] font-extrabold leading-none">{n}</span>
                    <span className={cn('mt-1.5 text-[12px] font-medium', n >= 55 ? 'text-white/80' : 'text-[#14213d]/55')}>{level(n)}</span>
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </div>
        <p className="mt-4 text-[12.5px] text-[#6d7a8f]">Scores are indicative (real sleeve weights x fixed factor loadings). Opening a cell shows the real exposure of that sleeve.</p>
      </div>

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        {open && sleeve && (
          <SheetContent eyebrow="Factor / sleeve exposure" title={`${h.rows[open.r]} · ${h.cols[open.c]!.label}`} description={sleeve.label}>
            <DetailSection title="Indicative score" description="Sample factor loading applied to the real sleeve weight.">
              <div className="flex items-center gap-3">
                <span className="num text-[28px] font-extrabold">{score}</span>
                <StatusChip tone={score >= 70 ? 'red' : score >= 40 ? 'amber' : 'green'}>{level(score)}</StatusChip>
                <IndicativeTag />
              </div>
            </DetailSection>
            <DetailSection title="Real exposure of this sleeve" description="Calculated from holdings and fund commitments in the book.">
              <dl className="grid grid-cols-3 gap-3 text-[13px]">
                <div>
                  <dt className="os-label text-[11px]">Market value</dt>
                  <dd className="num mt-1 text-[16px] font-extrabold">{formatMoney(sleeve.marketValue, 'USD', { decimals: 0 })}</dd>
                </div>
                <div>
                  <dt className="os-label text-[11px]">Weight of NAV</dt>
                  <dd className="num mt-1 text-[16px] font-extrabold">{formatPercent(sleeve.weightPct, 1)}</dd>
                </div>
                <div>
                  <dt className="os-label text-[11px]">Positions</dt>
                  <dd className="num mt-1 text-[16px] font-extrabold">{sleeve.positionCount}</dd>
                </div>
              </dl>
            </DetailSection>
            <DetailSection title="Largest positions" description={sleeve.key === 'private' ? 'Private holdings and fund NAV from commitments.' : undefined}>
              {sleeve.positions.length === 0 ? (
                <EmptyState title="No positions in this sleeve" description="Nothing is held in this sleeve, so there is no exposure to explain." className="py-8" />
              ) : (
                <ul className="divide-y divide-[#eceff4] rounded-[12px] border border-[#e1e7f0]">
                  {sleeve.positions.map((p, i) => (
                    <li key={`${p.label}-${i}`} className="flex items-center justify-between gap-4 px-4 py-3">
                      <div className="min-w-0">
                        <div className="text-[14px] font-bold">{p.label}</div>
                        <div className="truncate text-[12.5px] text-[#6d7a8f]">{p.sub}</div>
                      </div>
                      <div className="num text-right text-[13px]">
                        <div className="font-bold">{formatMoney(p.marketValue, 'USD', { decimals: 0 })}</div>
                        <div className="text-[#6d7a8f]">{formatPercent(p.weightPct, 1)} of NAV</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4">
                <OsLink href={sleeve.key === 'private' ? '/internal/private-markets' : '/internal/holdings'}>{sleeve.key === 'private' ? 'Open private markets' : 'Open holdings'}</OsLink>
              </div>
            </DetailSection>
          </SheetContent>
        )}
      </Sheet>
    </OsCard>
  );
}

