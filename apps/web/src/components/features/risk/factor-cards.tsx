'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { OS_COLORS, OsCard, OsCardHeader } from '@/components/os/os-ui';
import { RiskCellDetailDialog, type RiskCellPicked } from './risk-cell-dialog';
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
  const picked: RiskCellPicked | null = open ? { factor: h.rows[open.r]!, sleeveKey: h.cols[open.c]!.key, sleeveLabel: h.cols[open.c]!.label } : null;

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
                const indicativeLoading = h.basis ? h.basis[r]![ci] === 'indicative' : true;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setOpen({ r, c: ci })}
                    aria-label={`${row} on ${c.label}: ${n}, ${level(n)}${indicativeLoading ? ', indicative loading' : ', computed loading'}`}
                    title={indicativeLoading ? 'Indicative factor loading (no stored data to measure it from)' : 'Factor loading computed from holdings and stored prices'}
                    className={cn('relative flex h-[76px] flex-col items-center justify-center rounded-[11px] outline-none ring-offset-1 transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary/60', n >= 55 ? 'text-white' : 'text-[#14213d]')}
                    style={{ background: cellBg(n) }}
                  >
                    {indicativeLoading && <i aria-hidden className="absolute right-2 top-2 size-[7px] rounded-full bg-[#e49719] ring-2 ring-white/70" />}
                    <span className="num text-[17px] font-extrabold leading-none">{n}</span>
                    <span className={cn('mt-1.5 text-[12px] font-medium', n >= 55 ? 'text-white/80' : 'text-[#14213d]/55')}>{level(n)}</span>
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </div>
        <p className="mt-4 text-[12.5px] leading-snug text-[#6d7a8f]">
          {h.computedCells != null && h.totalCells ? (
            <>
              Scores combine real sleeve weights with factor loadings. In {h.computedCells} of {h.totalCells} cells the loading is computed from holdings and stored prices; cells with an <i aria-hidden className="mx-0.5 inline-block size-[7px] rounded-full bg-[#e49719] align-middle" /> dot still use an indicative constant (credit and liquidity, or too little price history).
            </>
          ) : (
            'Scores are indicative (real sleeve weights x fixed factor loadings).'
          )}{' '}
          Click a cell to open its drill-through: the contributing positions (click one to open its book), the matched limit and data lineage.
        </p>
      </div>

      <RiskCellDetailDialog picked={picked} onClose={() => setOpen(null)} breadcrumb={[{ label: 'Risk & Compliance', href: '/internal/risk' }]} />
    </OsCard>
  );
}

