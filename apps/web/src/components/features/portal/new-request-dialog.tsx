'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { SERVICE_REQUEST_CATEGORIES, createServiceRequestSchema } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, Textarea, inputBase } from '@/components/ui/input';

/** "Contact Investor Relations": opens a request your relationship team answers inside the portal. */
export function NewRequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [subject, setSubject] = React.useState('');
  const [category, setCategory] = React.useState<(typeof SERVICE_REQUEST_CATEGORIES)[number]>('General');
  const [message, setMessage] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [sent, setSent] = React.useState<{ ref: string; id: string } | null>(null);

  React.useEffect(() => {
    if (open) setSent(null);
  }, [open]);

  const send = useMutation({
    mutationFn: (body: unknown) => api<{ ref: string; id: string }>('/investor-portal/service-requests', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (r) => {
      key.reset();
      toast.success(`Request ${r.ref} sent`, { description: 'Your relationship team will reply here in the portal.' });
      setSubject('');
      setMessage('');
      setCategory('General');
      setErrors({});
      setSent({ ref: r.ref, id: r.id });
      void qc.invalidateQueries({ queryKey: ['portal', 'requests'] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.errors) setErrors(e.errors);
      else setErrors({ _: (e as Error).message });
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = createServiceRequestSchema.safeParse({ subject, category, message });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? '_')] ??= i.message;
      return setErrors(next);
    }
    setErrors({});
    send.mutate(parsed.data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Contact Investor Relations" description="Send a question or request to your Matanho relationship team. You can follow the conversation under Requests." size="md">
        {sent ? (
          <div className="grid gap-3 text-[13px] leading-relaxed">
            <p>
              Thank you. Your request <b className="num">{sent.ref}</b> has been sent. The reply will appear under <b>Requests</b>, and you will see a notification here in the portal.
            </p>
            <DialogFooter>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button variant="primary" asChild>
                <Link href={`/portal/requests?request=${sent.id}`} onClick={() => onOpenChange(false)}>
                  View request
                </Link>
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="grid gap-3.5">
            <div className="grid gap-1.5">
              <Label htmlFor="ir-subject">Subject</Label>
              <Input id="ir-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Update bank instructions" maxLength={140} aria-invalid={!!errors.subject} />
              {errors.subject && <p className="text-[12px] text-danger">{errors.subject}</p>}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ir-category">Topic</Label>
              <select id="ir-category" value={category} onChange={(e) => setCategory(e.target.value as typeof category)} className={cn(inputBase, 'h-10')}>
                {SERVICE_REQUEST_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ir-message">Message</Label>
              <Textarea id="ir-message" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="How can we help?" maxLength={4000} aria-invalid={!!errors.message} />
              {errors.message && <p className="text-[12px] text-danger">{errors.message}</p>}
            </div>
            <p className="text-[11.5px] text-muted-foreground">Please do not include passwords or full account numbers. Replies appear in the portal; we do not send them by email.</p>
            {errors._ && <p className="text-[12px] font-medium text-danger">{errors._}</p>}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={send.isPending}>
                Send request
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
