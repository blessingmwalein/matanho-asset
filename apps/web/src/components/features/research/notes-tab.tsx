'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatDateTime } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { StatusChip, type ChipTone } from '@/components/os/os-ui';
import { EmptyState } from '@/components/nx/layout';
import type { IssuerWorkspace } from './types';

const KIND_META: Record<string, { label: string; tone: ChipTone }> = {
  JOURNAL: { label: 'Journal', tone: 'grey' },
  CATALYST: { label: 'Catalyst', tone: 'blue' },
  RISK: { label: 'Risk', tone: 'red' },
  READTHROUGH: { label: 'Read-through', tone: 'violet' },
};

export function NotesTab({ issuer, canManage }: { issuer: IssuerWorkspace; canManage: boolean }) {
  const qc = useQueryClient();
  const [body, setBody] = React.useState('');
  const [kind, setKind] = React.useState<'JOURNAL' | 'CATALYST' | 'RISK'>('JOURNAL');

  const add = useMutation({
    mutationFn: () => api(`/research/issuers/${issuer.id}/notes`, { method: 'POST', body: { kind, body: body.trim() } }),
    onSuccess: () => {
      setBody('');
      setKind('JOURNAL');
      toast.success('Analyst note saved');
      void qc.invalidateQueries({ queryKey: ['research'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save the note'),
  });

  const memory = [...issuer.notes].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(260px,1fr)]">
      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Analyst journal</div>
        <div className="text-[16px] font-extrabold">{KIND_META[kind]!.label} note</div>
        <textarea
          value={body}
          disabled={!canManage}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Record a thesis update, catalyst, or risk for this issuer…"
          rows={5}
          className="mt-3 w-full resize-none rounded-[10px] border border-[#dde4ed] bg-white p-3 text-[13.5px] leading-relaxed outline-none disabled:bg-[#f7f9fc] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <Button variant={kind === 'CATALYST' ? 'primary' : 'secondary'} size="sm" disabled={!canManage} onClick={() => setKind('CATALYST')}>
              + Catalyst
            </Button>
            <Button variant={kind === 'RISK' ? 'primary' : 'secondary'} size="sm" disabled={!canManage} onClick={() => setKind('RISK')}>
              + Risk
            </Button>
            {kind !== 'JOURNAL' && (
              <Button variant="tertiary" size="sm" onClick={() => setKind('JOURNAL')}>
                Journal
              </Button>
            )}
          </div>
          {canManage && (
            <Button variant="primary" disabled={body.trim().length < 2} loading={add.isPending} onClick={() => add.mutate()}>
              Save analyst note
            </Button>
          )}
        </div>
      </div>

      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Decision memory</div>
        <div className="text-[16px] font-extrabold">What the desk has recorded</div>
        {memory.length === 0 ? (
          <EmptyState title="No notes yet" description="Journal entries, catalysts and risks recorded for this issuer will build up here." className="py-8" />
        ) : (
          <ul className="mt-3 max-h-[420px] space-y-3 overflow-y-auto pr-1">
            {memory.map((n) => {
              const meta = KIND_META[n.kind] ?? KIND_META.JOURNAL!;
              return (
                <li key={n.id} className="rounded-[10px] border border-[#eceff4] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <StatusChip tone={meta.tone}>{meta.label}</StatusChip>
                    <span className="text-[11.5px] text-[#8a98aa]">{formatDateTime(n.createdAt)}</span>
                  </div>
                  <p className={cn('mt-1.5 text-[13px] leading-snug text-[#4a5568]')}>{n.body}</p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
