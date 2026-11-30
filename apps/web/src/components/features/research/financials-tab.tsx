'use client';

import { EmptyState } from '@/components/nx/layout';
import type { IssuerWorkspace } from './types';

export function FinancialsTab({ issuer }: { issuer: IssuerWorkspace }) {
  const latestFiling = issuer.filings.find((f) => Object.keys(f.facts).length > 0) ?? issuer.filings[0];
  const facts = latestFiling ? Object.entries(latestFiling.facts) : [];
  const readThrough = issuer.notes.filter((n) => n.kind === 'READTHROUGH' && (!latestFiling || n.filingId === latestFiling.id));

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(260px,1fr)]">
      <div className="rounded-[14px] border border-[#e5ebf3]">
        <div className="flex items-center justify-between border-b border-[#eceff4] px-4 py-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Public financials</div>
            <div className="text-[16px] font-extrabold">Key reported numbers</div>
          </div>
          {latestFiling && <span className="text-[12px] text-[#8a98aa]">{latestFiling.period ? `${latestFiling.period} update` : 'Latest filing'}</span>}
        </div>
        {facts.length === 0 ? (
          <EmptyState title="No reported numbers yet" description="Import a filing with public facts to populate this table." className="py-10" />
        ) : (
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-[#edf1f7] text-left text-[#6a7890]">
                <th className="px-4 py-2 font-bold">Measure</th>
                <th className="px-4 py-2 text-right font-bold">Reported value</th>
              </tr>
            </thead>
            <tbody>
              {facts.map(([label, value]) => (
                <tr key={label} className="border-b border-[#f0f3f8] last:border-b-0">
                  <td className="px-4 py-2.5">{label}</td>
                  <td className="num px-4 py-2.5 text-right font-bold">{value || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Analyst read-through</div>
        <div className="text-[16px] font-extrabold">What changed</div>
        {readThrough.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#6d7a8f]">No analyst read-through recorded for this filing yet. Add it from Analyst notes (kind: Read-through) or when importing a filing.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {readThrough.map((n) => (
              <li key={n.id}>
                <div className="text-[13px] font-extrabold">Analyst read-through</div>
                <p className="mt-0.5 text-[13px] leading-snug text-[#4a5568]">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
