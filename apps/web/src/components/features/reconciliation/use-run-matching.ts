'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';

export interface RunResult {
  batch: { id: string; ref: string; businessDate: string };
  processed: number;
  matched: number;
  differences: number;
  unmatched: number;
  pendingReview: number;
  internalOrphans: number;
  openExceptions: number;
}

/** Invalidates everything the reconciliation workspace and the operations pages derive from matching. */
export function useReconRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['recon'] });
    void qc.invalidateQueries({ queryKey: ['custodian'] });
    void qc.invalidateQueries({ queryKey: ['nav-counts'] });
    void qc.invalidateQueries({ queryKey: ['insights'] });
  };
}

/** The existing idempotent matching run. A fresh key per click: running again is deliberate (the engine itself is idempotent). */
export function useRunMatching(onDone?: (r: RunResult) => void) {
  const refresh = useReconRefresh();
  return useMutation({
    mutationFn: (businessDate: string | undefined) => api<RunResult>('/reconciliation/run', { method: 'POST', body: { businessDate }, idempotencyKey: crypto.randomUUID() }),
    onSuccess: (r) => {
      toast.success(`Reconciliation ${r.batch.ref} complete`, {
        description: `${r.processed} record${r.processed === 1 ? '' : 's'} processed · ${r.matched} matched · ${r.differences} difference · ${r.unmatched} unmatched · ${r.pendingReview} pending review · ${r.internalOrphans} internal-only`,
      });
      refresh();
      onDone?.(r);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Reconciliation failed'),
  });
}
