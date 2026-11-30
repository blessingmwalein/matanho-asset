'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, CircleAlert, CircleDot, MessageSquarePlus, Play, Send, ShieldCheck, ThumbsDown, Undo2 } from 'lucide-react';
import { P, formatDateTime } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { ApplicationStatus } from '@/components/nx/status';
import { buildTimeline } from './case-model';
import { CaseTimeline } from './case-timeline';
import { CardHead, InnerCard } from './case-ui';
import type { DialogState } from './case-dialogs';
import { InvestorLink, invalidateApplication } from './decision-dialogs';
import type { ApplicationDetail } from './types';

/**
 * Decision & audit: start review, request information, approve, reject and reopen (all server-enforced, each with
 * its decision dialog), the readiness checklist, internal notes and the full history.
 */
export function DecisionTab({ app, openDialog }: { app: ApplicationDetail; openDialog: (d: DialogState) => void }) {
  const qc = useQueryClient();
  const can = useCan();
  const [note, setNote] = React.useState('');
  const canReview = can(P.ONBOARDING_REVIEW);
  const canDecide = can(P.ONBOARDING_APPROVE);
  const a = app.actions;
  const r = app.readiness;

  const addNote = useMutation({
    mutationFn: () => api(`/applications/${app.id}/notes`, { method: 'POST', body: { body: note.trim() } }),
    onSuccess: () => {
      toast.success('Note added');
      setNote('');
      invalidateApplication(qc, app.id);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not add the note'),
  });

  const approveBlocked = a.approve && !r.canSubmit ? `Resolve ${r.missing.length} open readiness item(s) before approving.` : null;
  const primary: 'start' | 'approve' | null = a.startReview && canReview ? 'start' : a.approve && canDecide && r.canSubmit ? 'approve' : null;
  const history = React.useMemo(() => buildTimeline(app), [app]);

  return (
    <div className="grid items-start gap-4 @[900px]:grid-cols-2">
      <div className="grid gap-4">
        <InnerCard>
          <CardHead eyebrow="Decision" title="Actions" sub="Each action is recorded with before and after in the audit trail." right={<ApplicationStatus status={app.status} />} />
          <div className="mt-4 grid gap-2">
            <Button variant={primary === 'start' ? 'primary' : 'secondary'} size="lg" disabled={!a.startReview || !canReview} onClick={() => openDialog({ kind: 'start' })}>
              <Play /> Start review
            </Button>
            <Button variant="secondary" size="lg" disabled={!a.requestInfo || !canReview} onClick={() => openDialog({ kind: 'info' })}>
              <Send /> Request information
            </Button>
            <Button variant={primary === 'approve' ? 'primary' : 'secondary'} size="lg" disabled={!a.approve || !canDecide || !r.canSubmit} onClick={() => openDialog({ kind: 'approve' })}>
              <ShieldCheck /> Approve
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="destructive" size="lg" disabled={!a.reject || !canDecide} onClick={() => openDialog({ kind: 'reject' })}>
                <ThumbsDown /> Reject
              </Button>
              <Button variant="secondary" size="lg" disabled={!a.reopen || !canDecide} onClick={() => openDialog({ kind: 'reopen' })}>
                <Undo2 /> Reopen
              </Button>
            </div>
          </div>
          <div className="mt-3 text-[13px] leading-snug text-[#6d7a8f]">
            {app.status === 'APPROVED' && app.investor ? (
              <div className="grid gap-1">
                <span>
                  Approved {app.decidedAt ? formatDateTime(app.decidedAt) : ''}
                  {app.decidedBy ? ` by ${app.decidedBy}` : ''}.
                </span>
                <InvestorLink investor={app.investor} />
              </div>
            ) : app.status === 'REJECTED' ? (
              <span>Rejected{app.decisionReason ? `: ${app.decisionReason}` : ''}. Reopen to continue the review.</span>
            ) : app.status === 'INFORMATION_REQUESTED' ? (
              <span>Waiting for the applicant to respond. The application returns to the queue when they resubmit.</span>
            ) : app.status === 'DRAFT' ? (
              <span>The applicant has not submitted this application yet.</span>
            ) : approveBlocked ? (
              <span>{approveBlocked}</span>
            ) : a.startReview ? (
              <span>Start the review to assign yourself and unlock approval.</span>
            ) : !canReview && !canDecide ? (
              <span>You have read-only access to onboarding.</span>
            ) : null}
          </div>
        </InnerCard>

        <InnerCard>
          <CardHead eyebrow="Readiness" title="Readiness checklist" sub="Deterministic completeness check. It does not replace reviewer judgement." right={<span className={cn('num text-[15px] font-extrabold', r.canSubmit ? 'text-success' : 'text-warning')}>{r.score}%</span>} />
          <ul className="mt-4 grid gap-3">
            {r.checks.map((c) => (
              <li key={c.key} className="flex items-start gap-2.5">
                {c.state === 'bad' ? <CircleAlert className="mt-px size-[18px] shrink-0 text-danger" /> : c.state === 'warn' ? <CircleDot className="mt-px size-[18px] shrink-0 text-warning" /> : <CheckCircle2 className="mt-px size-[18px] shrink-0 text-success" />}
                <span className="min-w-0">
                  <span className="block text-[14px] font-extrabold leading-snug text-black">{c.label}</span>
                  <span className="block text-[13px] leading-snug text-[#6d7a8f] [overflow-wrap:anywhere]">{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </InnerCard>
      </div>

      <div className="grid gap-4">
        <InnerCard>
          <CardHead eyebrow="Internal notes" title="Add a review note" sub="Visible to staff only." />
          <div className="mt-4">
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a review note…" disabled={!canReview} aria-label="Internal note" />
            <div className="mt-2 flex justify-end">
              <Button variant="secondary" size="sm" disabled={!canReview || note.trim().length < 2} loading={addNote.isPending} onClick={() => addNote.mutate()}>
                <MessageSquarePlus /> Add note
              </Button>
            </div>
          </div>
        </InnerCard>

        <InnerCard>
          <CardHead eyebrow="Audit" title="Case history" sub="Notes, requests, decisions and system events, newest first (CAT)." />
          <div className="mt-5">
            <CaseTimeline entries={history} empty="No history recorded for this application yet." />
          </div>
        </InnerCard>
      </div>
    </div>
  );
}
