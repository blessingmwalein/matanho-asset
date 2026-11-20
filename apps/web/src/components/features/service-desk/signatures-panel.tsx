'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { SIGNATURE_STATUS_LABELS, createSignatureRequestSchema, formatDate, formatDateTime } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, Textarea, inputBase } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { OsButton, OsCard, OsKpiCard, StatusChip, type ChipTone } from '@/components/os/os-ui';
import type { InvestorPick, SignatureList, SignatureRow } from './types';

const TONE: Record<SignatureRow['status'], ChipTone> = { PENDING: 'amber', SIGNED: 'green', DECLINED: 'red', EXPIRED: 'grey', CANCELLED: 'grey' };
const FILTERS: Array<{ key: 'all' | SignatureRow['status']; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'PENDING', label: 'Awaiting signature' },
  { key: 'SIGNED', label: 'Signed' },
  { key: 'DECLINED', label: 'Declined' },
  { key: 'EXPIRED', label: 'Expired' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'h-[38px] rounded-[10px] border px-4 text-[13.5px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
        active ? 'border-[#9db8ff] bg-[#eef3ff] text-[#2052dc]' : 'border-[#e1e7f0] bg-white text-[#2e3a4d] hover:border-[#c8d3e2]',
      )}
    >
      {children}
    </button>
  );
}

/** Staff view of typed-name signature requests: create, track and cancel. This is an acknowledgement, not a certified e-signature. */
export function SignaturesPanel({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const [filter, setFilter] = React.useState<'all' | SignatureRow['status']>('all');
  const [creating, setCreating] = React.useState(false);
  const query = useQuery({ queryKey: ['service-desk-signatures'], queryFn: () => api<SignatureList>('/service-desk/signatures'), refetchInterval: 60_000 });
  const d = query.data;
  const rows = (d?.data ?? []).filter((r) => filter === 'all' || r.status === filter);

  const cancel = useMutation({
    mutationFn: (id: string) => api(`/service-desk/signatures/${id}/cancel`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Signature request cancelled');
      void qc.invalidateQueries({ queryKey: ['service-desk-signatures'] });
      void qc.invalidateQueries({ queryKey: ['service-desk'] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="grid gap-4">
      {query.isLoading ? (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-[108px] rounded-[14px]" />
            ))}
          </div>
          <Skeleton className="h-[320px] rounded-[14px]" />
        </>
      ) : query.error || !d ? (
        <OsCard>
          <ErrorState message={(query.error as Error | null)?.message} onRetry={() => query.refetch()} />
        </OsCard>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <OsKpiCard label="Awaiting signature" value={d.counts.PENDING ?? 0} sub="With the investor" />
            <OsKpiCard label="Signed" value={d.counts.SIGNED ?? 0} sub="Typed-name acknowledgements" />
            <OsKpiCard label="Declined" value={d.counts.DECLINED ?? 0} sub="Investor gave a reason" tint="pink" />
            <OsKpiCard label="Expired" value={d.counts.EXPIRED ?? 0} sub="Not signed by the due date" />
          </div>

          <OsCard className="flex flex-col">
            <div className="flex flex-wrap items-start justify-between gap-4 px-[22px] pt-[20px]">
              <div className="min-w-0 max-w-[720px]">
                <div className="os-eyebrow">Signatures</div>
                <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Signature requests</h2>
                <p className="mt-1.5 text-[14px] text-[#5a677c]">{d.notice} Email delivery is not built: the investor sees the request in the portal and in their notifications.</p>
              </div>
              {canManage && (
                <OsButton tone="primary" onClick={() => setCreating(true)}>
                  + Signature request
                </OsButton>
              )}
            </div>
            <div className="flex flex-wrap gap-2 px-[22px] pt-4" role="group" aria-label="Filter signature requests">
              {FILTERS.map((f) => (
                <Chip key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)}>
                  {f.label}
                  <span className="num ml-1.5 text-[12px] opacity-60">{f.key === 'all' ? d.data.length : (d.counts[f.key] ?? 0)}</span>
                </Chip>
              ))}
            </div>
            {rows.length === 0 ? (
              <EmptyState title="No signature requests" description={d.data.length ? 'None match this filter.' : 'Ask an investor to acknowledge a document or a declaration and track it here.'} className="py-12" />
            ) : (
              <ul className="nx-scroll mt-3 max-h-[560px] divide-y divide-[#eceff4] overflow-y-auto border-t border-[#eceff4]">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-[22px] py-[15px]">
                    <div className="min-w-0 flex-1 basis-[300px]">
                      <div className="truncate text-[14.5px] font-bold">{r.title}</div>
                      <div className="mt-0.5 truncate text-[13px] text-[#6d7a8f]">
                        {r.investor.name} · {r.ref}
                        {r.document ? ` · ${r.document.ref}` : ''} · requested {formatDate(r.createdAt)}
                        {r.requestedBy ? ` by ${r.requestedBy}` : ''}
                      </div>
                      {r.status === 'SIGNED' && r.signedAt && (
                        <div className="mt-1 text-[12.5px] text-[#4b5870]">
                          Acknowledged by <b>{r.signedName}</b> on {formatDateTime(r.signedAt)} (typed name)
                        </div>
                      )}
                      {r.status === 'DECLINED' && r.declinedReason && <div className="mt-1 text-[12.5px] text-[#4b5870]">Reason: {r.declinedReason}</div>}
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {r.dueAt && r.status === 'PENDING' && <span className="num text-[12.5px] text-[#6d7a8f]">Due {formatDate(r.dueAt)}</span>}
                      <StatusChip tone={TONE[r.status]}>{SIGNATURE_STATUS_LABELS[r.status]}</StatusChip>
                      {canManage && r.status === 'PENDING' && (
                        <button onClick={() => cancel.mutate(r.id)} disabled={cancel.isPending} className="text-[12.5px] font-bold text-[#245cff] hover:underline disabled:opacity-50">
                          Cancel
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </OsCard>
        </>
      )}
      <NewSignatureDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

interface DocPick {
  id: string;
  ref: string;
  title: string;
}

function NewSignatureDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [investorId, setInvestorId] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [instructions, setInstructions] = React.useState('');
  const [documentId, setDocumentId] = React.useState('');
  const [dueAt, setDueAt] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const investors = useQuery({ queryKey: ['investor-options'], queryFn: () => api<InvestorPick[]>('/investors/options'), staleTime: 60_000, enabled: open });
  // only documents already published to this investor can be attached (the API enforces the same rule)
  const docs = useQuery({
    queryKey: ['sig-docs', investorId],
    queryFn: () => api<{ data: DocPick[] }>('/documents', { query: { investorId, status: 'PUBLISHED', pageSize: 50 } }),
    enabled: open && !!investorId,
    staleTime: 60_000,
  });

  React.useEffect(() => setDocumentId(''), [investorId]);

  const create = useMutation({
    mutationFn: (body: unknown) => api<{ ref: string }>('/service-desk/signatures', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (r) => {
      toast.success(`Signature request ${r.ref} sent to the investor portal`);
      key.reset();
      setInvestorId('');
      setTitle('');
      setInstructions('');
      setDocumentId('');
      setDueAt('');
      setErrors({});
      void qc.invalidateQueries({ queryKey: ['service-desk-signatures'] });
      void qc.invalidateQueries({ queryKey: ['service-desk'] });
      onOpenChange(false);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.errors) setErrors(e.errors);
      toast.error((e as Error).message);
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = createSignatureRequestSchema.safeParse({ investorId, title, instructions: instructions || undefined, documentId: documentId || undefined, dueAt: dueAt || undefined });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? '_')] ??= i.message;
      return setErrors(next);
    }
    setErrors({});
    create.mutate(parsed.data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New signature request" description="The investor's users see this in their portal. They confirm by typing their full name. It is a recorded acknowledgement, not a certified e-signature, and no email is sent." size="md">
        <form onSubmit={submit} className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label htmlFor="sg-investor">Investor</Label>
            <select id="sg-investor" value={investorId} onChange={(e) => setInvestorId(e.target.value)} aria-invalid={!!errors.investorId} className={cn(inputBase, 'h-10')}>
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
            <Label htmlFor="sg-title">Title</Label>
            <Input id="sg-title" value={title} onChange={(e) => setTitle(e.target.value)} aria-invalid={!!errors.title} maxLength={140} placeholder="e.g. Acknowledge the updated fee notice" />
            {errors.title && <p className="text-[12px] text-danger">{errors.title}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sg-instructions">What the investor should confirm (optional)</Label>
            <Textarea id="sg-instructions" rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={1000} />
            {errors.instructions && <p className="text-[12px] text-danger">{errors.instructions}</p>}
          </div>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="sg-doc">Document to read (optional)</Label>
              <select id="sg-doc" value={documentId} onChange={(e) => setDocumentId(e.target.value)} disabled={!investorId} className={cn(inputBase, 'h-10')}>
                <option value="">{investorId ? 'No document' : 'Select an investor first'}</option>
                {(docs.data?.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.ref} · {d.title}
                  </option>
                ))}
              </select>
              {errors.documentId && <p className="text-[12px] text-danger">{errors.documentId}</p>}
              <p className="text-[11.5px] text-muted-foreground">Only documents already published to this investor can be attached.</p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sg-due">Due date (optional)</Label>
              <Input id="sg-due" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} aria-invalid={!!errors.dueAt} />
              {errors.dueAt && <p className="text-[12px] text-danger">{errors.dueAt}</p>}
              <p className="text-[11.5px] text-muted-foreground">After this day the request expires.</p>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={create.isPending}>
              Send request
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
