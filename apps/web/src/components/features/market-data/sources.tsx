'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { StatusChip, type ChipTone } from '@/components/os/os-ui';
import { MARKET_KEYS, type SourceChipStatus, type SourceRunRow, type SourcesRunResult, type SourcesStatus } from './types';

/** Chip text and colour for each source state. */
export const SOURCE_CHIP: Record<SourceChipStatus, { label: string; tone: ChipTone }> = {
  HEALTHY: { label: 'Healthy', tone: 'green' },
  PARTIAL: { label: 'Partial', tone: 'amber' },
  UNAVAILABLE: { label: 'Unavailable', tone: 'violet' },
  BLOCKED: { label: 'Blocked', tone: 'red' },
  FAILED: { label: 'Failed', tone: 'red' },
  PAUSED: { label: 'Paused', tone: 'grey' },
  NEVER_RUN: { label: 'Not run yet', tone: 'grey' },
};

export function SourceStatusChip({ status, className }: { status: SourceChipStatus; className?: string }) {
  const c = SOURCE_CHIP[status];
  return (
    <StatusChip tone={c.tone} className={className}>
      {c.label}
    </StatusChip>
  );
}

/** Per-source status, schedule, per-exchange counts and the latest discrepancies. Polls faster while a run is in progress. */
export function useSourcesStatus(enabled = true) {
  return useQuery({
    queryKey: MARKET_KEYS.sourcesStatus,
    queryFn: () => api<SourcesStatus>('/market-data/sources/status'),
    enabled,
    staleTime: 10_000,
    refetchInterval: (q) => (q.state.data?.running ? 4_000 : 30_000),
  });
}

export function useSourceRuns(limit: number, enabled = true) {
  return useQuery({
    queryKey: [...MARKET_KEYS.sourceRuns, limit],
    queryFn: () => api<{ data: SourceRunRow[] }>('/market-data/sources/runs', { query: { limit } }),
    enabled,
    staleTime: 10_000,
  });
}

/** Run one source (`key`) or every enabled source now. A refusal (429: the site may not be read again yet; 409: a run is in progress) is shown as a plain message. */
export function useRunSources() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string | null) => api<SourcesRunResult>(key ? `/market-data/sources/${key}/run` : '/market-data/sources/run', { method: 'POST', body: {} }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ['market-data'] });
      const read = r.sources.filter((s) => s.status !== 'SKIPPED');
      const rows = read.reduce((a, s) => a + s.rowsRead, 0);
      const written = read.reduce((a, s) => a + s.rowsWritten, 0);
      const problems = read.filter((s) => s.status !== 'SUCCESS').map((s) => `${s.label}: ${s.message ?? s.outcome.toLowerCase()}`);
      const skipped = r.sources.filter((s) => s.status === 'SKIPPED').map((s) => `${s.label}: ${s.message ?? 'skipped'}`);
      const head = `${rows} row${rows === 1 ? '' : 's'} read · ${written} price${written === 1 ? '' : 's'} written${r.conflicts.length ? ` · ${r.conflicts.length} currency conflict${r.conflicts.length === 1 ? '' : 's'}` : ''}${r.discrepancies.length ? ` · ${r.discrepancies.length} discrepanc${r.discrepancies.length === 1 ? 'y' : 'ies'}` : ''}`;
      const description = [head, ...problems, ...skipped].join('\n');
      if (r.status === 'SUCCESS') toast.success('Market data run complete', { description });
      else if (r.status === 'PARTIAL') toast.warning('Market data run finished with problems', { description });
      else if (r.status === 'SKIPPED') toast.info('Nothing was read', { description });
      else toast.error('Market data run failed', { description: r.error ?? description });
    },
    onError: (e) => {
      if (e instanceof ApiError && (e.status === 429 || e.status === 409)) toast.info(e.status === 429 ? 'Not read yet' : 'A run is already in progress', { description: e.message });
      else toast.error('The run could not be started', { description: e instanceof Error ? e.message : 'Please try again.' });
    },
  });
}
