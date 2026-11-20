'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { OPS_PRIORITIES, OPS_PRIORITY_LABELS, SERVICE_REQUEST_STATUS_LABELS, formatDateTime, replySchema } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Label, Textarea, inputBase } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/controls';
import { ErrorState } from '@/components/nx/layout';
import { StatusChip } from '@/components/os/os-ui';
import { PRIORITY_TONE, STATUS_TONE, SlaBadge } from './sla-badge';
import type { OwnerOption, RequestDetail } from './types';

/** Moves the staff can make by hand (mirrors the API: closed is final, resolved can be reopened or closed). */
const NEXT: Record<RequestDetail['status'], RequestDetail['status'][]> = {
  OPEN: ['IN_PROGRESS', 'WAITING_CLIENT', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['OPEN', 'WAITING_CLIENT', 'RESOLVED', 'CLOSED'],
  WAITING_CLIENT: ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'],
  RESOLVED: ['OPEN', 'IN_PROGRESS', 'CLOSED'],
  CLOSED: [],
};

const REFRESH_KEYS = [['service-desk-requests'], ['service-desk']] as const;

/** Thread view of one request: status / priority / owner controls, the conversation (internal notes marked) and a reply box. */
export function RequestSheet({ requestId, onClose }: { requestId: string | null; onClose: () => void }) {
  return (
    <Sheet open={!!requestId} onOpenChange={(o) => !o && onClose()}>
      {requestId && <SheetBody key={requestId} requestId={requestId} />}
    </Sheet>
  );
}

function SheetBody({ requestId }: { requestId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['service-desk-request', requestId], queryFn: () => api<RequestDetail>(`/service-desk/requests/${requestId}`) });
  const owners = useQuery({ queryKey: ['service-desk-owners'], queryFn: () => api<{ data: OwnerOption[] }>('/service-desk/owners'), staleTime: 5 * 60_000 });
  const r = q.data;

  const [body, setBody] = React.useState('');
  const [internal, setInternal] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const bottom = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => bottom.current?.scrollIntoView({ block: 'end' }), [r?.messages.length]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['service-desk-request', requestId] });
    for (const k of REFRESH_KEYS) void qc.invalidateQueries({ queryKey: [...k] });
  };

  const patch = useMutation({
    mutationFn: (changes: { status?: string; priority?: string; ownerId?: string | null }) => api<RequestDetail>(`/service-desk/requests/${requestId}`, { method: 'PATCH', body: changes }),
    onSuccess: (d) => {
      qc.setQueryData(['service-desk-request', requestId], d);
      toast.success('Request updated');
      refresh();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const reply = useMutation({
    mutationFn: () => api(`/service-desk/requests/${requestId}/reply`, { method: 'POST', body: { body, internal } }),
    onSuccess: () => {
      toast.success(internal ? 'Internal note added' : 'Reply sent to the investor');
      setBody('');
      setInternal(false);
      setError(null);
      refresh();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'The reply could not be sent.'),
  });

  const send = () => {
    const parsed = replySchema.safeParse({ body, internal });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Write a reply');
    setError(null);
    reply.mutate();
  };

  const closed = r?.status === 'CLOSED';

  return (
    <SheetContent eyebrow={r ? `${r.ref} · ${r.investor.name}` : 'Service request'} title={r?.subject ?? 'Loading…'} description={r ? `Opened ${formatDateTime(r.createdAt)}${r.createdBy ? ` by ${r.createdBy}` : ''}` : undefined} width="lg">
      {q.isLoading ? (
        <div className="grid gap-3 p-5">
          <Skeleton className="h-20 rounded-lg" />
          <Skeleton className="h-48 rounded-lg" />
        </div>
      ) : q.error || !r ? (
        <ErrorState message={(q.error as Error | null)?.message} onRetry={() => q.refetch()} />
      ) : (
        <div className="flex min-h-full flex-col">
          <div className="grid gap-3 border-b border-border-soft px-5 py-4 sm:grid-cols-3">
            <div className="grid gap-1.5">
              <Label htmlFor="rq-status">Status</Label>
              <select id="rq-status" className={cn(inputBase, 'h-10')} value={r.status} disabled={closed || patch.isPending} onChange={(e) => patch.mutate({ status: e.target.value })}>
                <option value={r.status}>{SERVICE_REQUEST_STATUS_LABELS[r.status]}</option>
                {NEXT[r.status].map((s) => (
                  <option key={s} value={s}>
                    {SERVICE_REQUEST_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="rq-priority">Priority</Label>
              <select id="rq-priority" className={cn(inputBase, 'h-10')} value={r.priority} disabled={closed || patch.isPending} onChange={(e) => patch.mutate({ priority: e.target.value })}>
                {OPS_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {OPS_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="rq-owner">Owner</Label>
              <select id="rq-owner" className={cn(inputBase, 'h-10')} value={r.ownerId ?? ''} disabled={closed || patch.isPending} onChange={(e) => patch.mutate({ ownerId: e.target.value || null })}>
                <option value="">Unassigned</option>
                {(owners.data?.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-border-soft px-5 py-3 text-[12.5px]">
            <StatusChip tone={STATUS_TONE[r.status]}>{r.statusLabel}</StatusChip>
            <StatusChip tone={PRIORITY_TONE[r.priority]}>{r.priorityLabel} priority</StatusChip>
            <SlaBadge request={r} />
            {r.slaDueAt && <span className="text-muted-foreground">Response due {formatDateTime(r.slaDueAt)}</span>}
            <Link href={`/internal/investors/${r.investor.id}`} className="ml-auto font-semibold text-primary hover:underline">
              Open investor record
            </Link>
          </div>

          <ol className="grid flex-1 content-start gap-3 px-5 py-4" aria-label="Conversation">
            {r.messages.map((m) => {
              const staff = m.authorType === 'STAFF';
              return (
                <li key={m.id} className={cn('max-w-[88%] rounded-lg border px-3.5 py-2.5', m.internal ? 'ml-auto border-[#e0c397] bg-[#fffaf0]' : staff ? 'ml-auto border-[#c9d9ff] bg-[#eef3ff]' : 'border-border bg-surface-2')}>
                  <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted-foreground">
                    <b className="font-semibold text-foreground">{m.authorName}</b>
                    <span>{staff ? 'Matanho staff' : 'Investor'}</span>
                    {m.internal && <span className="rounded border border-[#e0c397] bg-white px-1.5 py-px text-[11px] font-bold text-[#8c5a0b]">Internal note · not visible to the investor</span>}
                    <span className="num ml-auto">{formatDateTime(m.createdAt)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-[13.5px] leading-relaxed">{m.body}</p>
                </li>
              );
            })}
            <div ref={bottom} />
          </ol>

          <div className="sticky bottom-0 border-t border-border bg-surface px-5 py-4">
            {closed ? (
              <p className="text-[12.5px] text-muted-foreground">This request is closed. Log a new request for the investor if more work is needed.</p>
            ) : (
              <div className="grid gap-2.5">
                <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={internal ? 'Internal note for your colleagues' : 'Reply to the investor'} aria-label="Reply" maxLength={4000} aria-invalid={!!error} className={cn(internal && 'border-[#e0c397] bg-[#fffaf0]')} />
                {error && <p className="text-[12px] text-danger">{error}</p>}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-2">
                    <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} className="size-4 accent-[#245cff]" />
                    Internal note (the investor will not see it)
                  </label>
                  <Button variant="primary" onClick={send} loading={reply.isPending}>
                    {internal ? 'Add note' : 'Send reply'}
                  </Button>
                </div>
                {!internal && <p className="text-[11.5px] text-muted-foreground">A reply is visible to the investor in their portal and moves an open request to &ldquo;Waiting for client&rdquo;. No email is sent: delivery by email is not built.</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </SheetContent>
  );
}
