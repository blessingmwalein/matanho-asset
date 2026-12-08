'use client';

import { cn } from '@/lib/utils';
import { EmptyState } from '@/components/nx/layout';
import type { IssuerWorkspace } from './types';

export function FinancialsTab({ issuer }: { issuer: IssuerWorkspace }) {
  const ftable = issuer.financialsTable;
  const latestFiling = issuer.filings.find((f) => Object.keys(f.facts).length > 0) ?? issuer.filings[0];
  const readThrough = issuer.notes.filter((n) => n.kind === 'READTHROUGH' && (!latestFiling || n.filingId === latestFiling.id));

  // Use the structured financials table if available, else fall back to filing facts
  const hasStructured = ftable && ftable.rows.length > 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">STANDARDISED FUNDAMENTALS</div>
          <h3 className="text-[18px] font-extrabold">Reported financials</h3>
          <p className="text-[13px] text-[#6d7a8f]">Source-traceable figures, with unit and period displayed.</p>
        </div>
        <div className="flex gap-2">
          {(['Income', 'Balance sheet', 'Cash flow'] as const).map((s) => (
            <button key={s} type="button" className={cn('h-[30px] rounded-[7px] border px-3 text-[12.5px] font-bold', s === 'Income' ? 'border-[#2052dc] bg-[#edf1ff] text-[#2052dc]' : 'border-[#dde4ed] bg-white text-[#4a5568]')}>
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Metadata band */}
      {hasStructured && (
        <div className="grid grid-cols-4 gap-4 rounded-[10px] border border-[#e3e9f4] bg-[#f7f9fc] px-4 py-3 text-[12.5px]">
          <div><div className="text-[11px] text-[#8a98aa]">Reporting basis</div><div className="font-bold mt-0.5">{ftable.reportingBasis}</div></div>
          <div><div className="text-[11px] text-[#8a98aa]">Display currency</div><div className="font-bold mt-0.5">{ftable.displayCurrency}</div></div>
          <div><div className="text-[11px] text-[#8a98aa]">Last ingested</div><div className="font-bold mt-0.5">{ftable.lastIngested}</div></div>
          <div><div className="text-[11px] text-[#8a98aa]">Normalisation</div><div className="font-bold mt-0.5">{ftable.normalisation}</div></div>
        </div>
      )}

      {/* Main table */}
      {hasStructured ? (
        <div className="rounded-[14px] border border-[#e5ebf3] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13.5px]">
              <thead>
                <tr className="border-b border-[#e8edf4] bg-[#f7f9fc] text-left text-[#6a7890]">
                  <th className="px-5 py-3 font-bold">METRIC</th>
                  <th className="px-4 py-3 text-right font-bold">FY2023</th>
                  <th className="px-4 py-3 text-right font-bold">FY2024</th>
                  <th className="px-4 py-3 text-right font-bold">FY2025</th>
                  <th className="px-4 py-3 text-right font-bold">3Y TREND</th>
                </tr>
              </thead>
              <tbody>
                {ftable.rows.map((row) => (
                  <tr key={row.metric} className="border-b border-[#f0f3f8] last:border-b-0 hover:bg-[#f8fafe]">
                    <td className="px-5 py-3 font-semibold">{row.metric}</td>
                    <td className="num px-4 py-3 text-right">{row.fy2023 !== null ? row.fy2023.toFixed(1) : '—'}</td>
                    <td className="num px-4 py-3 text-right">{row.fy2024 !== null ? row.fy2024.toFixed(1) : '—'}</td>
                    <td className="num px-4 py-3 text-right font-bold">{row.fy2025 !== null ? row.fy2025.toFixed(1) : '—'}</td>
                    <td className={cn('num px-4 py-3 text-right font-bold', row.trend3y !== null && row.trend3y >= 0 ? 'text-[#087a61]' : 'text-[#b32b43]')}>
                      {row.trend3y !== null ? `${row.trend3y >= 0 ? '+' : ''}${row.trend3y.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : latestFiling && Object.keys(latestFiling.facts).length > 0 ? (
        <div className="rounded-[14px] border border-[#e5ebf3] overflow-hidden">
          <div className="border-b border-[#eceff4] px-5 py-3 text-[13.5px] font-extrabold">
            {latestFiling.title} {latestFiling.period ? `· ${latestFiling.period}` : ''}
          </div>
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-[#edf1f7] bg-[#f7f9fc] text-left text-[#6a7890]">
                <th className="px-5 py-2 font-bold">Measure</th>
                <th className="px-4 py-2 text-right font-bold">Reported value</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(latestFiling.facts).map(([label, value]) => (
                <tr key={label} className="border-b border-[#f0f3f8] last:border-b-0 hover:bg-[#f8fafe]">
                  <td className="px-5 py-2.5">{label}</td>
                  <td className="num px-4 py-2.5 text-right font-bold">{value || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No reported numbers yet" description="Import a filing with public facts to populate this table." className="py-10" />
      )}

      {/* Data lineage notice */}
      <div className="flex items-start gap-3 rounded-[10px] border border-[#e3e9f4] bg-[#f7f9fc] px-4 py-3">
        <span className="mt-0.5 text-[16px]">ℹ</span>
        <div className="text-[12.5px] text-[#4a5568]">
          <span className="font-extrabold">Data lineage</span>
          <p className="mt-0.5">Every official number must retain its filing, reporting period, currency, original unit, adjustment history and the user who validated it. Sample figures are not reconciled to published accounts.</p>
        </div>
      </div>

      {/* Analyst read-through */}
      {readThrough.length > 0 && (
        <div className="rounded-[14px] border border-[#e5ebf3] p-4">
          <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Analyst read-through</div>
          <div className="text-[15px] font-extrabold">What changed</div>
          <ul className="mt-3 space-y-3">
            {readThrough.map((n) => (
              <li key={n.id}>
                <div className="text-[13px] font-extrabold">Analyst read-through</div>
                <p className="mt-0.5 text-[13px] leading-snug text-[#4a5568]">{n.body}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
