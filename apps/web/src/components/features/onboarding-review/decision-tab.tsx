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
import { BlockedReasons, CardHead, InnerCard } from './case-ui';
import type { DialogState } from './case-dialogs';
import { InvestorLink, invalidateApplication } from './decision-dialogs';
import type { ActionBlockers, ApplicationDetail } from './types';

/**
 * Decision & audit: start review, request information, approve, reject and reopen (all server-enforced, each with
 * its decision dialog), the readiness checklist, internal notes and the full history.
 */
export function DecisionTab({ app, openDialog }: { app: ApplicationDetail; openDialog: (d: DialogState) => void }) {
  const qc = useQueryClient();
  const can = useCan();
  const [note, setNote] = React.useState('');
  const canReview = can(P.ONBOARDING_REVIEW);
  const r = app.readiness;
  // The API says, in plain words, why each action is unavailable (status, permission, readiness, independent approver); a button is enabled exactly when its list is empty.
  const b: ActionBlockers = app.blockers ?? { startReview: [], requestInfo: [], approve: [], reject: [], reopen: [] };
  const confirmations = app.approvalConfirmations ?? [];

  const addNote = useMutation({
    mutationFn: () => api(`/applications/${app.id}/notes`, { method: 'POST', body: { body: note.trim() } }),
    onSuccess: () => {
      toast.success('Note added');
      setNote('');
      invalidateApplication(qc, app.id);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not add the note'),
  });

  const primary: 'start' | 'approve' | null = b.startReview.length === 0 ? 'start' : b.approve.length === 0 ? 'approve' : null;
  const history = React.useMemo(() => buildTimeline(app), [app]);

  return (
    <div className="grid items-start gap-4 @[900px]:grid-cols-2">
      <div className="grid gap-4">
        <InnerCard>
          <CardHead eyebrow="Decision" title="Actions" sub="Each action is recorded with before and after in the audit trail." right={<ApplicationStatus status={app.status} />} />
          <div className="mt-4 rounded-[12px] border border-[#cfdcff] bg-[#f5f8ff] px-3.5 py-3" data-testid="next-step">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.05em] text-[#2052dc]">Next step</div>
            <p className="mt-1 text-[13.5px] font-semibold leading-snug text-[#0b1220]">{app.nextStep || 'Nothing is waiting on you for this case.'}</p>
          </div>
          <div className="mt-4 grid gap-3">
            <div>
              <Button className="w-full" variant={primary === 'start' ? 'primary' : 'secondary'} size="lg" disabled={b.startReview.length > 0} aria-describedby={b.startReview.length ? 'why-start' : undefined} onClick={() => openDialog({ kind: 'start' })}>
                <Play /> Start review
              </Button>
              <BlockedReasons id="why-start" items={b.startReview} />
            </div>
            <div>
              <Button className="w-full" variant="secondary" size="lg" disabled={b.requestInfo.length > 0} aria-describedby={b.requestInfo.length ? 'why-info' : undefined} onClick={() => openDialog({ kind: 'info' })}>
                <Send /> Request information
              </Button>
              <BlockedReasons id="why-info" items={b.requestInfo} />
            </div>
            <div>
              <Button className="w-full" variant={primary === 'approve' ? 'primary' : 'secondary'} size="lg" disabled={b.approve.length > 0} aria-describedby={b.approve.length ? 'why-approve' : undefined} onClick={() => openDialog({ kind: 'approve' })}>
                <ShieldCheck /> Approve
              </Button>
              <BlockedReasons id="why-approve" items={b.approve} />
              {b.approve.length === 0 && confirmations.length > 0 && <p className="mt-1.5 text-[12.5px] leading-snug text-[#6d7a8f]">{confirmations.join(' ')} You confirm this inside the approval.</p>}
            </div>
            <div className="grid gap-3">
              <div>
                <Button className="w-full" variant="destructive" size="lg" disabled={b.reject.length > 0} aria-describedby={b.reject.length ? 'why-reject' : undefined} onClick={() => openDialog({ kind: 'reject' })}>
                  <ThumbsDown /> Reject
                </Button>
                <BlockedReasons id="why-reject" items={b.reject} />
              </div>
              <div>
                <Button className="w-full" variant="secondary" size="lg" disabled={b.reopen.length > 0} aria-describedby={b.reopen.length ? 'why-reopen' : undefined} onClick={() => openDialog({ kind: 'reopen' })}>
                  <Undo2 /> Reopen
                </Button>
                <BlockedReasons id="why-reopen" items={b.reopen} />
              </div>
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
              <span>Waiting for the applicant to respond; the application returns to the queue when they resubmit. If the file is already complete an approver can still approve now: the open information request is withdrawn and recorded in the audit trail.</span>
            ) : app.status === 'DRAFT' ? (
              <span>The applicant has not submitted this application yet.</span>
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
            {!canReview && <BlockedReasons items={['You do not hold the review permission (onboarding.review), so you cannot add notes.']} />}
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
