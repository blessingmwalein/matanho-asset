'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatDate, formatDateTime, replySchema, signSchema, declineSignatureSchema, type Tone } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useSession } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/input';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { EmptyState, ErrorState, Panel, PanelBody, PanelHeader, PanelSkeleton } from '@/components/nx/layout';
import { StatusIndicator, Tag } from '@/components/nx/status';
import { DocumentViewerDialog } from './document-viewer';
import { NewRequestDialog } from './new-request-dialog';

export interface PortalRequest {
  id: string;
  ref: string;
  subject: string;
  category: string | null;
  status: 'OPEN' | 'IN_PROGRESS' | 'WAITING_CLIENT' | 'RESOLVED' | 'CLOSED';
  statusLabel: string;
  awaitingYou: boolean;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  messageCount: number;
  lastMessage: { at: string; from: 'You' | 'Matanho'; preview: string } | null;
}
interface PortalRequestDetail extends PortalRequest {
  canReply: boolean;
  messages: Array<{ id: string; from: 'INVESTOR' | 'STAFF'; authorName: string; mine: boolean; body: string; createdAt: string }>;
}
export interface PortalSignature {
  id: string;
  ref: string;
  title: string;
  instructions: string | null;
  document: { id: string; title: string } | null;
  status: 'PENDING' | 'SIGNED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';
  statusLabel: string;
  dueAt: string | null;
  signedName: string | null;
  signedAt: string | null;
  declinedReason: string | null;
  createdAt: string;
}
interface SignatureList {
  data: PortalSignature[];
  pending: number;
  notice: string;
}

const STATUS_TONE: Record<PortalRequest['status'], Tone> = { OPEN: 'info', IN_PROGRESS: 'info', WAITING_CLIENT: 'warning', RESOLVED: 'success', CLOSED: 'neutral' };
const SIGNATURE_TONE: Record<PortalSignature['status'], Tone> = { PENDING: 'warning', SIGNED: 'success', DECLINED: 'danger', EXPIRED: 'neutral', CANCELLED: 'neutral' };

export const usePortalRequests = () => useQuery({ queryKey: ['portal', 'requests'], queryFn: () => api<{ data: PortalRequest[] }>('/investor-portal/service-requests') });
export const usePortalSignatures = () => useQuery({ queryKey: ['portal', 'signatures'], queryFn: () => api<SignatureList>('/investor-portal/signatures') });

// ── requests ────────────────────────────────────────────────────────────────
export function RequestsTab({ initialId }: { initialId?: string | null }) {
  const q = usePortalRequests();
  const [openId, setOpenId] = React.useState<string | null>(initialId ?? null);
  const [creating, setCreating] = React.useState(false);
  React.useEffect(() => {
    if (initialId) setOpenId(initialId);
  }, [initialId]);
  const rows = q.data?.data ?? [];

  return (
    <>
      <Panel>
        <PanelHeader
          title="My requests"
          description="Questions and requests you have sent to your Matanho relationship team, and their replies."
          actions={
            <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
              New request
            </Button>
          }
        />
        {q.isError ? (
          <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <PanelBody>
            <PanelSkeleton rows={4} />
          </PanelBody>
        ) : rows.length === 0 ? (
          <EmptyState title="No requests yet" description="Use New request to ask your relationship team a question. Their replies appear here." action={<Button variant="primary" size="sm" onClick={() => setCreating(true)}>New request</Button>} />
        ) : (
          <ul>
            {rows.map((r) => (
              <li key={r.id} className="border-t border-border-soft first:border-t-0">
                <button onClick={() => setOpenId(r.id)} className="flex w-full flex-wrap items-start gap-x-4 gap-y-1.5 px-5 py-3.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none">
                  <span className="min-w-0 flex-1 basis-[260px]">
                    <span className="block truncate text-[13.5px] font-semibold">{r.subject}</span>
                    <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
                      <span className="num">{r.ref}</span>
                      {r.category ? ` · ${r.category}` : ''} · opened {formatDate(r.createdAt)}
                    </span>
                    {r.lastMessage && (
                      <span className="mt-1 block truncate text-[12px] text-ink-2">
                        <b className="font-semibold">{r.lastMessage.from}:</b> {r.lastMessage.preview}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <StatusIndicator tone={STATUS_TONE[r.status]}>{r.statusLabel}</StatusIndicator>
                    {r.awaitingYou && <Tag tone="warning">Reply needed</Tag>}
                    <span className="num text-[11px] text-muted-foreground">Updated {formatDateTime(r.updatedAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <RequestThread requestId={openId} onClose={() => setOpenId(null)} />
      <NewRequestDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

function RequestThread({ requestId, onClose }: { requestId: string | null; onClose: () => void }) {
  return (
    <Sheet open={!!requestId} onOpenChange={(o) => !o && onClose()}>
      {requestId && <ThreadBody key={requestId} requestId={requestId} />}
    </Sheet>
  );
}

function ThreadBody({ requestId }: { requestId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'request', requestId], queryFn: () => api<PortalRequestDetail>(`/investor-portal/service-requests/${requestId}`) });
  const r = q.data;
  const [body, setBody] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const bottom = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => bottom.current?.scrollIntoView({ block: 'end' }), [r?.messages.length]);

  const reply = useMutation({
    mutationFn: () => api(`/investor-portal/service-requests/${requestId}/messages`, { method: 'POST', body: { body } }),
    onSuccess: () => {
      toast.success('Reply sent');
      setBody('');
      setError(null);
      void qc.invalidateQueries({ queryKey: ['portal', 'request', requestId] });
      void qc.invalidateQueries({ queryKey: ['portal', 'requests'] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Your reply could not be sent.'),
  });

  const send = () => {
    const parsed = replySchema.shape.body.safeParse(body);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Write a reply');
    setError(null);
    reply.mutate();
  };

  return (
    <SheetContent eyebrow={r ? r.ref : 'Request'} title={r?.subject ?? 'Loading…'} description={r ? `${r.statusLabel} · opened ${formatDate(r.createdAt)}` : undefined} width="md">
      {q.isError ? (
        <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />
      ) : !r ? (
        <PanelSkeleton rows={5} />
      ) : (
        <div className="flex min-h-full flex-col">
          <ol className="grid flex-1 content-start gap-3 px-5 py-4" aria-label="Conversation">
            {r.messages.map((m) => (
              <li key={m.id} className={cn('max-w-[90%] rounded-lg border px-3.5 py-2.5', m.from === 'INVESTOR' ? 'ml-auto border-[#c9d9ff] bg-primary-soft' : 'border-border bg-surface-2')}>
                <div className="flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted-foreground">
                  <b className="font-semibold text-foreground">{m.mine ? 'You' : m.authorName}</b>
                  {m.from === 'STAFF' && <span>Matanho</span>}
                  <span className="num ml-auto">{formatDateTime(m.createdAt)}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed">{m.body}</p>
              </li>
            ))}
            <div ref={bottom} />
          </ol>
          <div className="sticky bottom-0 border-t border-border bg-surface px-5 py-4">
            {!r.canReply ? (
              <p className="text-[12.5px] text-muted-foreground">This request is closed. Please open a new request if you need anything else.</p>
            ) : (
              <div className="grid gap-2.5">
                {r.awaitingYou && <p className="text-[12px] font-medium text-warning">Your relationship team is waiting for your reply.</p>}
                <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply" aria-label="Reply" maxLength={4000} aria-invalid={!!error} />
                {error && <p className="text-[12px] text-danger">{error}</p>}
                <div className="flex justify-end">
                  <Button variant="primary" onClick={send} loading={reply.isPending}>
                    Send reply
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </SheetContent>
  );
}

// ── signatures ──────────────────────────────────────────────────────────────
export function SignaturesTab({ highlightId }: { highlightId?: string | null }) {
  const q = usePortalSignatures();
  const [signing, setSigning] = React.useState<PortalSignature | null>(null);
  const [declining, setDeclining] = React.useState<PortalSignature | null>(null);
  const [doc, setDoc] = React.useState<string | null>(null);
  const rows = q.data?.data ?? [];

  return (
    <>
      <Panel>
        <PanelHeader title="Signatures" description="Documents and declarations your Matanho team has asked you to acknowledge." />
        <div className="border-y border-border-soft bg-surface-2 px-5 py-2.5 text-[12px] leading-relaxed text-ink-2">{q.data?.notice ?? 'Typing your name records your acknowledgement with the date and time. It is not a certified or qualified electronic signature.'}</div>
        {q.isError ? (
          <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />
        ) : !q.data ? (
          <PanelBody>
            <PanelSkeleton rows={3} />
          </PanelBody>
        ) : rows.length === 0 ? (
          <EmptyState title="Nothing to sign" description="When your relationship team asks you to acknowledge a document, it appears here." />
        ) : (
          <ul>
            {rows.map((s) => (
              <li key={s.id} className={cn('border-t border-border-soft px-5 py-4 first:border-t-0', highlightId === s.id && 'bg-primary-soft/50')}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-[280px]">
                    <div className="text-[13.5px] font-semibold">{s.title}</div>
                    <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                      <span className="num">{s.ref}</span> · requested {formatDate(s.createdAt)}
                      {s.status === 'PENDING' && s.dueAt ? ` · due ${formatDate(s.dueAt)}` : ''}
                    </div>
                    {s.instructions && <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">{s.instructions}</p>}
                    {s.document && (
                      <button onClick={() => setDoc(s.document!.id)} className="mt-1.5 text-[12.5px] font-semibold text-primary hover:underline">
                        Read: {s.document.title}
                      </button>
                    )}
                    {s.status === 'SIGNED' && s.signedAt && (
                      <p className="mt-1.5 text-[12px] text-ink-2">
                        Acknowledged by <b>{s.signedName}</b> on {formatDateTime(s.signedAt)}.
                      </p>
                    )}
                    {s.status === 'DECLINED' && s.declinedReason && <p className="mt-1.5 text-[12px] text-ink-2">Your reason: {s.declinedReason}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <StatusIndicator tone={SIGNATURE_TONE[s.status]}>{s.statusLabel}</StatusIndicator>
                    {s.status === 'PENDING' && (
                      <div className="flex gap-2">
                        <Button variant="secondary" size="sm" onClick={() => setDeclining(s)}>
                          Decline
                        </Button>
                        <Button variant="primary" size="sm" onClick={() => setSigning(s)}>
                          Review &amp; sign
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <SignDialog item={signing} notice={q.data?.notice} onClose={() => setSigning(null)} onOpenDoc={setDoc} />
      <DeclineDialog item={declining} onClose={() => setDeclining(null)} />
      <DocumentViewerDialog docId={doc} onClose={() => setDoc(null)} />
    </>
  );
}

function refreshSignatures(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ['portal', 'signatures'] });
}

function SignDialog({ item, notice, onClose, onOpenDoc }: { item: PortalSignature | null; notice?: string; onClose: () => void; onOpenDoc: (id: string) => void }) {
  const qc = useQueryClient();
  const me = useSession().data;
  const [typedName, setTypedName] = React.useState('');
  const [confirm, setConfirm] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setTypedName('');
    setConfirm(false);
    setError(null);
  }, [item?.id]);

  const sign = useMutation({
    mutationFn: () => api(`/investor-portal/signatures/${item!.id}/sign`, { method: 'POST', body: { typedName, confirm: true } }),
    onSuccess: () => {
      toast.success('Acknowledgement recorded');
      refreshSignatures(qc);
      onClose();
    },
    onError: (e) => {
      setError(e instanceof ApiError ? e.message : 'Your acknowledgement could not be recorded.');
      refreshSignatures(qc);
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = signSchema.safeParse({ typedName, confirm });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check your details');
    setError(null);
    sign.mutate();
  };

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={item?.title ?? 'Sign'} description={item ? `${item.ref}${item.dueAt ? ` · due ${formatDate(item.dueAt)}` : ''}` : undefined} size="md">
        {item && (
          <form onSubmit={submit} className="grid gap-3.5">
            {item.instructions && <p className="text-[13px] leading-relaxed text-ink-2">{item.instructions}</p>}
            {item.document && (
              <button type="button" onClick={() => onOpenDoc(item.document!.id)} className="text-left text-[12.5px] font-semibold text-primary hover:underline">
                Read the document: {item.document.title}
              </button>
            )}
            <div className="rounded-md border border-border bg-surface-2 px-3 py-2.5 text-[12px] leading-relaxed text-ink-2">{notice ?? 'Typing your name records your acknowledgement with the date and time. It is not a certified or qualified electronic signature.'}</div>
            <div className="grid gap-1.5">
              <Label htmlFor="sig-name">Type your full name{me ? ` (${me.name})` : ''}</Label>
              <Input id="sig-name" value={typedName} onChange={(e) => setTypedName(e.target.value)} autoComplete="off" aria-invalid={!!error} />
              <p className="text-[11.5px] text-muted-foreground">It must match the name on your portal account.</p>
            </div>
            <label className="flex items-start gap-2 text-[12.5px] leading-relaxed">
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="mt-0.5 size-4 accent-[#245cff]" />I have read this and I agree to acknowledge it on behalf of my organisation.
            </label>
            {error && <p className="text-[12px] font-medium text-danger">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={sign.isPending}>
                Sign
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DeclineDialog({ item, onClose }: { item: PortalSignature | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setReason('');
    setError(null);
  }, [item?.id]);
  const decline = useMutation({
    mutationFn: () => api(`/investor-portal/signatures/${item!.id}/decline`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      toast.success('Request declined');
      refreshSignatures(qc);
      onClose();
    },
    onError: (e) => {
      setError(e instanceof ApiError ? e.message : 'The request could not be declined.');
      refreshSignatures(qc);
    },
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = declineSignatureSchema.safeParse({ reason });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'A reason is required');
    setError(null);
    decline.mutate();
  };
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Decline this request" description={item ? `${item.title} (${item.ref})` : undefined} size="sm">
        <form onSubmit={submit} className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label htmlFor="dec-reason">Reason</Label>
            <Textarea id="dec-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} aria-invalid={!!error} />
            {error && <p className="text-[12px] text-danger">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={decline.isPending}>
              Decline
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
