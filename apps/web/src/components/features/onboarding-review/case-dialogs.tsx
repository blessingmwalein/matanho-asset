'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ApproveDialog, ReasonDialog, invalidateApplication } from './decision-dialogs';
import type { ApplicationDetail } from './types';

/** Which decision dialog is open. `info` (Message applicant / Request evidence) can open prefilled. */
export type DialogState = { kind: 'start' | 'approve' | 'reject' | 'reopen' } | { kind: 'info'; text?: string; step?: number } | null;

/**
 * Every decision dialog of a case in one place, so the header ("Message applicant"), the Evidence tab ("Request")
 * and the Decision & audit tab open the very same dialogs and the same server-enforced actions
 * (start review, request information, approve, reject, reopen).
 */
export function CaseDialogs({ app, dialog, onClose }: { app: ApplicationDetail; dialog: DialogState; onClose: () => void }) {
  const qc = useQueryClient();
  const startKey = useIdempotencyKey();
  const legalName = app.payload.legalName ?? app.reference;
  const kind = dialog?.kind ?? null;
  const close = (o: boolean) => {
    if (!o) onClose();
  };

  const start = useMutation({
    mutationFn: () => api(`/applications/${app.id}/start-review`, { method: 'POST', idempotencyKey: startKey.get() }),
    onSuccess: () => {
      toast.success('Review started. You are now the assigned reviewer.');
      startKey.reset();
      invalidateApplication(qc, app.id);
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not start the review'),
  });

  return (
    <>
      <ConfirmDialog
        open={kind === 'start'}
        onOpenChange={close}
        title="Start review"
        description={`Assign yourself as reviewer of ${legalName}? The application moves to “Under review”.`}
        confirmLabel="Start review"
        loading={start.isPending}
        onConfirm={() => start.mutate()}
      />
      <ReasonDialog
        open={kind === 'info'}
        onOpenChange={close}
        applicationId={app.id}
        action="request-info"
        title="Request information"
        description="Tell the applicant exactly what is missing or unclear. They resume the same application to respond."
        label="Information required"
        placeholder="e.g. Please upload a certified copy of the board resolution authorising this investment."
        confirmLabel="Send request"
        successMessage="Information requested from the applicant"
        bodyKey="message"
        withStep
        defaultText={dialog?.kind === 'info' ? dialog.text : undefined}
        defaultStep={dialog?.kind === 'info' ? dialog.step : undefined}
      />
      <ApproveDialog open={kind === 'approve'} onOpenChange={close} applicationId={app.id} legalName={legalName} readiness={app.readiness} riskFlags={app.riskFlags} />
      <ReasonDialog
        open={kind === 'reject'}
        onOpenChange={close}
        applicationId={app.id}
        action="reject"
        title={`Reject ${legalName}`}
        description="A reason is required and is recorded permanently. A rejected application can be reopened later."
        label="Reason for rejection"
        placeholder="State the compliance or documentation basis for the decision."
        confirmLabel="Reject application"
        tone="destructive"
        successMessage="Application rejected"
        bodyKey="reason"
      />
      <ReasonDialog
        open={kind === 'reopen'}
        onOpenChange={close}
        applicationId={app.id}
        action="reopen"
        title="Reopen application"
        description="The application returns to “Under review” with you as reviewer. A reason is required."
        label="Reason for reopening"
        placeholder="e.g. Applicant supplied the missing evidence outside the portal."
        confirmLabel="Reopen application"
        successMessage="Application reopened for review"
        bodyKey="reason"
      />
    </>
  );
}
