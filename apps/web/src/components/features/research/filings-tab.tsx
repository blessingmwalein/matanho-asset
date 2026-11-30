'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import { EmptyState } from '@/components/nx/layout';
import type { IssuerWorkspace } from './types';

export function FilingsTab({ issuer, canManage }: { issuer: IssuerWorkspace; canManage: boolean }) {
  const qc = useQueryClient();
  const [selected, setSelected] = React.useState<string | null>(issuer.filings[0]?.id ?? null);
  React.useEffect(() => {
    if (!issuer.filings.some((f) => f.id === selected)) setSelected(issuer.filings[0]?.id ?? null);
  }, [issuer.filings, selected]);
  const filing = issuer.filings.find((f) => f.id === selected) ?? null;
  const notes = filing ? issuer.notes.filter((n) => n.filingId === filing.id && n.kind === 'READTHROUGH') : [];

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['research', 'issuer', issuer.id] });
    toast.message('Checked for updates', { description: 'There is no external filing connector yet (see issue NX-013): refresh re-reads what has been imported here.' });
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(260px,1fr)]">
      <div className="rounded-[14px] border border-[#e5ebf3]">
        <div className="flex items-center justify-between border-b border-[#eceff4] px-4 py-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Document library</div>
            <div className="text-[16px] font-extrabold">Filings & announcements</div>
          </div>
          <button type="button" onClick={refresh} className="text-[13px] font-bold text-[#245cff] hover:underline">
            Refresh sources
          </button>
        </div>
        {issuer.filings.length === 0 ? (
          <EmptyState title="No filings imported yet" description={canManage ? 'Use “Import filing” above to record an issuer announcement or report.' : 'Nothing has been imported for this issuer yet.'} className="py-10" />
        ) : (
          <ul className="divide-y divide-[#f0f3f8]">
            {issuer.filings.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => setSelected(f.id)} className={cn('flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-[#f8fafe]', f.id === selected && 'bg-[#f5f8ff]')}>
                  <div className="min-w-0">
                    <div className="text-[14px] font-extrabold">{f.title}</div>
                    <div className="mt-0.5 truncate text-[12.5px] text-[#6d7a8f]">{f.source}</div>
                  </div>
                  <div className="shrink-0 text-[12.5px] text-[#8a98aa]">{f.period ?? (f.filedAt ?? '').slice(0, 10)}</div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Read in Matanho</div>
        {filing ? (
          <>
            <div className="text-[16px] font-extrabold">{filing.title}</div>
            <div className="mt-2 text-[13px] text-[#4a5568]">
              <b>Source:</b> {filing.source}
              <br />
              <b>Published / period:</b> {filing.period ?? (filing.filedAt ?? '—')}
            </div>
            {notes.length > 0 && (
              <ul className="mt-3 space-y-2 text-[13px] leading-snug text-[#4a5568]">
                {notes.map((n) => (
                  <li key={n.id}>{n.body}</li>
                ))}
              </ul>
            )}
            <p className="mt-4 border-t border-[#eceff4] pt-3 text-[11.5px] leading-snug text-[#8a98aa]">This in-product extract is an analyst reading aid. The controlled source document remains attached to the evidence record in production.</p>
          </>
        ) : (
          <p className="mt-3 text-[13px] text-[#6d7a8f]">Select a filing to read its extracted content.</p>
        )}
      </div>
    </div>
  );
}
