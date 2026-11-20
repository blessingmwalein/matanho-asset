'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, Textarea, inputBase } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { InvestorPick } from './types';

/** Shared form for the two desk dialogs: pick an investor, add a subject and a message. */
function MessageForm({
  open,
  onOpenChange,
  title,
  description,
  endpoint,
  submitLabel,
  success,
  messageLabel,
  presetInvestorId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: string;
  endpoint: string;
  submitLabel: string;
  success: string;
  messageLabel: string;
  presetInvestorId?: string;
}) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [investorId, setInvestorId] = React.useState(presetInvestorId ?? '');
  const [subject, setSubject] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const investors = useQuery({ queryKey: ['investor-options'], queryFn: () => api<InvestorPick[]>('/investors/options'), staleTime: 60_000, enabled: open });

  const send = useMutation({
    mutationFn: () => api(endpoint, { method: 'POST', body: { investorId, subject, message }, idempotencyKey: key.get() }),
    onSuccess: () => {
      toast.success(success);
      key.reset();
      setSubject('');
      setMessage('');
      setErrors({});
      void qc.invalidateQueries({ queryKey: ['service-desk'] });
      void qc.invalidateQueries({ queryKey: ['service-desk-requests'] });
      onOpenChange(false);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.errors) setErrors(e.errors);
      toast.error((e as Error).message);
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!investorId) next.investorId = 'Choose an investor';
    if (subject.trim().length < 3) next.subject = 'Add a subject';
    if (message.trim().length < 5) next.message = 'Write your message';
    setErrors(next);
    if (!Object.keys(next).length) send.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description} size="md">
        <form onSubmit={submit} className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label htmlFor="sd-investor">Investor</Label>
            <select id="sd-investor" value={investorId} onChange={(e) => setInvestorId(e.target.value)} aria-invalid={!!errors.investorId} className={cn(inputBase, 'h-10')}>
              <option value="">Select investor</option>
              {(investors.data ?? []).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.ref})
                </option>
              ))}
            </select>
            {errors.investorId && <p className="text-[12px] text-danger">{errors.investorId}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sd-subject">Subject</Label>
            <Input id="sd-subject" value={subject} onChange={(e) => setSubject(e.target.value)} aria-invalid={!!errors.subject} maxLength={160} />
            {errors.subject && <p className="text-[12px] text-danger">{errors.subject}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sd-message">{messageLabel}</Label>
            <Textarea id="sd-message" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} aria-invalid={!!errors.message} maxLength={2000} />
            {errors.message && <p className="text-[12px] text-danger">{errors.message}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={send.isPending}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Records a secure message in the investor portal notifications of the chosen investor. */
export function SecureMessageDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <MessageForm
      open={open}
      onOpenChange={onOpenChange}
      title="New secure message"
      description="The message appears in the investor's portal notifications and is recorded in the audit trail. Do not include passwords or full account numbers."
      endpoint="/insights/service-desk/messages"
      submitLabel="Send message"
      success="Secure message sent to the investor portal"
      messageLabel="Message"
    />
  );
}

/** Logs a service request on behalf of an investor into the open-requests queue. */
export function ServiceRequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <MessageForm
      open={open}
      onOpenChange={onOpenChange}
      title="New service request"
      description="Log a request raised by phone or email on behalf of an investor. It joins the request queue with a response clock, and the investor can see and reply to it in their portal."
      endpoint="/service-desk/requests"
      submitLabel="Log request"
      success="Service request logged: the investor can see it in their portal"
      messageLabel="What does the investor need?"
    />
  );
}

/** Capital calls and distributions are loaded from the fund administrator in the MVP; explain and route. */
export function CapitalEventDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Create capital call / distribution" description="How capital events work in this release." size="md">
        <div className="space-y-3 text-[13.5px] leading-relaxed text-[#4a5568]">
          <p>
            In the MVP, capital calls and distributions are issued by the fund administrator and loaded onto each investor&apos;s commitment. They are not authored in this workspace yet, so the notice, LP allocation and cash-matching steps stay with the administrator.
          </p>
          <p>
            Issued calls appear here as <b>Money due in</b> and pending distributions as <b>Money due out</b>. Use the investor record to review a commitment, then send a secure message to coordinate funding.
          </p>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button variant="primary" asChild>
            <Link href="/internal/investors" onClick={() => onOpenChange(false)}>
              Open investor register
            </Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
