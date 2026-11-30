'use client';

import * as React from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { rejectResolutionSchema } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { formatDateTime } from '@nexus/shared';
import type { ReconException } from './types';

/**
 * The checker's side of a proposed resolution: shows what was proposed, by whom, and lets a DIFFERENT user with the resolve permission
 * confirm it (which closes the exception) or reject it with a reason. The proposer sees the proposal but cannot confirm their own.
 */
export function ProposalBox({ x, canResolve, userId, onDone }: { x: ReconException; canResolve: boolean; userId: string | undefined; onDone: () => void }) {
  const p = x.proposal;
  const [rejecting, setRejecting] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const own = !!p && !!userId && p.proposedById === userId;

  const confirm = useMutation({
    mutationFn: () => api(`/reconciliation/exceptions/${x.id}/confirm-resolution`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Resolution confirmed', { description: 'The exception is closed. Your name and the time have been recorded as the checker.' });
      onDone();
    },
    onError: (e) => {
      toast.error(e instanceof ApiError ? e.message : 'Could not confirm the resolution');
      onDone();
    },
  });
  const reject = useMutation({
    mutationFn: () => api(`/reconciliation/exceptions/${x.id}/reject-resolution`, { method: 'POST', body: { reason: reason.trim() } }),
    onSuccess: () => {
      toast.success('Proposal rejected', { description: 'The exception stays open and a new resolution can be proposed.' });
      setRejecting(false);
      setReason('');
      onDone();
    },
    onError: (e) => setError(e instanceof ApiError ? (e.errors?.reason ?? e.message) : 'Could not reject the proposal'),
  });

  if (!p) return null;
  return (
    <div className="mt-2.5 rounded-md border border-[#e8d9b0] bg-[#fffaf0] px-3 py-2.5 text-[12px]">
      <div className="text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#8c5a0b]">Proposed resolution · waiting for an independent checker</div>
      <div className="mt-1 text-ink-2">
        <b className="font-semibold">{p.codeLabel ?? p.code}</b>
        {p.note ? `: ${p.note}` : ''}
      </div>
      {p.evidenceRef && (
        <div className="num mt-0.5 text-[11.5px] text-muted-foreground">
          Evidence: <b className="font-semibold text-foreground">{p.evidenceRef}</b>
        </div>
      )}
      <div className="num mt-1 text-[11px] text-muted-foreground">
        Proposed by <b className="font-semibold text-foreground">{p.proposedByName ?? 'unknown'}</b> · {formatDateTime(p.proposedAt)}
      </div>
      {canResolve && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" loading={confirm.isPending} disabled={own} title={own ? 'You proposed this resolution: a different person must confirm it' : undefined} onClick={() => confirm.mutate()}>
            Confirm resolution
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setRejecting(true)}>
            Reject…
          </Button>
          {own && <span className="text-[11.5px] text-muted-foreground">You proposed this. A different person must confirm it.</span>}
        </div>
      )}
      <Dialog open={rejecting} onOpenChange={(o) => !o && setRejecting(false)}>
        {rejecting && (
          <DialogContent title="Reject proposed resolution" description="The exception stays open. Say why the proposal does not close it, so the maker can propose again.">
            <label htmlFor={`reject-${x.id}`} className="mb-1.5 block text-[11.5px] font-semibold text-ink-2">
              Reason <span className="text-danger">*</span>
            </label>
            <Textarea id={`reject-${x.id}`} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!error} />
            {error && (
              <p role="alert" className="mt-1 text-[11.5px] font-medium text-danger">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="secondary" onClick={() => setRejecting(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={reject.isPending}
                onClick={() => {
                  const parsed = rejectResolutionSchema.safeParse({ reason });
                  if (!parsed.success) {
                    setError(parsed.error.issues[0]?.message ?? 'A reason is required');
                    return;
                  }
                  setError(null);
                  reject.mutate();
                }}
              >
                Reject proposal
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
