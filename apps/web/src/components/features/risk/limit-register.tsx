'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, FilePlus2, X } from 'lucide-react';
import { ASSET_CLASS_LABELS, LIMIT_ACTION_LABELS, LIMIT_METRIC_LABELS, LIMIT_STATUSES, LIMIT_STATUS_LABELS, P, formatDate, limitDecisionSchema, retireLimitSchema, type AssetClass, type LimitMetric, type LimitStatus } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { useCan, useSession } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/input';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { PillTabs, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { LimitFormDialog, type LimitFormMode } from './limit-form-dialog';
import { LIMIT_INVALIDATE_KEYS, formatThreshold, formatValue, useLimitEvaluation, useLimits, type Limit } from './limits-data';

const STATUS_TONE: Record<LimitStatus, ChipTone> = { DRAFT: 'blue', PENDING_APPROVAL: 'amber', ACTIVE: 'green', RETIRED: 'grey' };
const STATUS_RANK: Record<LimitStatus, number> = { PENDING_APPROVAL: 0, DRAFT: 1, ACTIVE: 2, RETIRED: 3 };
const STATE_CHIP = { within: { tone: 'green', label: 'Within' }, amber: { tone: 'amber', label: 'Amber' }, breach: { tone: 'red', label: 'Breach' } } as const;

export interface LimitFocus {
  /** show the limits of one metric (and asset class) */
  metric?: LimitMetric;
  assetClass?: AssetClass | null;
  /** show one limit by reference together with every version of it (its revisions, drafts and retired versions) */
  ref?: string;
}

type DecisionKind = 'submit' | 'approve' | 'reject' | 'retire' | 'delete';
export interface Decision {
  kind: DecisionKind;
  limit: Limit;
}

const DONE: Record<DecisionKind, (l: Limit) => { title: string; description?: string }> = {
  submit: (l) => ({ title: `${l.ref} submitted for approval`, description: 'An independent approver can now approve or return it.' }),
  approve: (l) => ({ title: `${l.ref} approved and now in force`, description: l.supersedesId ? 'The version it replaces has been retired.' : undefined }),
  reject: (l) => ({ title: `${l.ref} rejected and returned to its author`, description: 'The reason is kept on the limit for the author.' }),
  retire: (l) => ({ title: `${l.ref} retired`, description: 'It is no longer evaluated or enforced.' }),
  delete: (l) => ({ title: `Draft ${l.ref} deleted` }),
};

/** All limit lifecycle calls (submit / approve / return / retire / delete). The API's own message is shown verbatim, including the maker-checker 403. */
export function useLimitAction(onDone: () => void) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [error, setError] = React.useState<string | null>(null);
  const m = useMutation<unknown, Error, { d: Decision; body?: unknown }>({
    mutationFn: ({ d, body }) => (d.kind === 'delete' ? api<{ ok: true }>(`/limits/${d.limit.id}`, { method: 'DELETE' }) : api<Limit>(`/limits/${d.limit.id}/${d.kind}`, { method: 'POST', body, idempotencyKey: key.get() })),
    onSuccess: (_r, { d }) => {
      const msg = DONE[d.kind](d.limit);
      toast.success(msg.title, { description: msg.description });
      key.reset();
      for (const k of LIMIT_INVALIDATE_KEYS) void qc.invalidateQueries({ queryKey: k });
      onDone();
    },
    onError: (e) => {
      const msg = e instanceof ApiError ? e.message : 'The change could not be saved. Check your connection and try again.';
      setError(msg);
      toast.error(msg);
    },
  });
  return { run: m.mutate, pending: m.isPending, error, clearError: () => setError(null) };
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
      <CircleAlert className="mt-px size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

/** Approve (optional note), return to draft (reason) and retire (reason). */
export function NoteDialog({ decision, onClose, act }: { decision: Decision | null; onClose: () => void; act: ReturnType<typeof useLimitAction> }) {
  const [text, setText] = React.useState('');
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const kind = decision?.kind;
  React.useEffect(() => {
    setText('');
    setFieldError(null);
    act.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decision?.limit.id, kind]);
  if (!decision || (kind !== 'approve' && kind !== 'reject' && kind !== 'retire')) return null;
  const l = decision.limit;

  const copy = {
    approve: { title: `Approve ${l.ref}`, description: `${l.name} will become the version in force${l.supersedesId ? ' and the version it replaces will be retired' : ''}.`, label: 'Approval note', optional: true, cta: 'Approve limit', tone: 'primary' as const },
    reject: { title: `Reject ${l.ref}`, description: `It goes back to its author as a draft with your reason; the author can change it and submit it again.${l.supersedesId ? ' The version in force keeps applying meanwhile.' : ''}`, label: 'Reason for rejecting', optional: false, cta: 'Reject and return to author', tone: 'primary' as const },
    retire: { title: `Retire ${l.ref}`, description: 'A retired limit is no longer evaluated or enforced. This cannot be undone; draft a new limit to bring it back.', label: 'Reason for retiring', optional: false, cta: 'Retire limit', tone: 'destructive' as const },
  }[kind];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    if (kind === 'approve') {
      const parsed = limitDecisionSchema.safeParse({ note: text.trim() || undefined });
      if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'Check the note');
      return act.run({ d: decision, body: parsed.data });
    }
    const parsed = retireLimitSchema.safeParse({ reason: text });
    if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'A reason is required');
    act.run({ d: decision, body: parsed.data });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={copy.title} description={copy.description} size="md">
        <form onSubmit={submit} noValidate className="grid gap-3">
          <div className="rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
            <div className="font-semibold">{l.name}</div>
            <div className="num text-muted-foreground">
              {LIMIT_METRIC_LABELS[l.metric]} · {formatThreshold(l.metric, l.threshold)} · {LIMIT_ACTION_LABELS[l.action]} · version {l.version}
            </div>
          </div>
          <label className="grid gap-1.5 text-[11.5px] font-semibold text-ink-2">
            <span className="flex items-baseline justify-between">
              <span>
                {copy.label}
                {!copy.optional && <span className="ml-0.5 text-danger">*</span>}
              </span>
              {copy.optional && <em className="text-[10.5px] font-normal not-italic text-ink-3">optional</em>}
            </span>
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!!fieldError} maxLength={500} />
            {fieldError && <span role="alert" className="text-[11px] font-medium text-danger">{fieldError}</span>}
          </label>
          {act.error && <ErrorBanner message={act.error} />}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={copy.tone === 'destructive' ? 'destructive' : 'primary'} loading={act.pending}>
              {copy.cta}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Why the current user cannot approve this limit (they authored or submitted it), or null when they can. The server enforces the same rule. */
export function authoredBy(l: Pick<Limit, 'createdById' | 'submittedById'>, me: string | undefined): string | null {
  if (!me) return null;
  if (l.createdById === me) return 'You authored this limit: an independent approver must approve it.';
  if (l.submittedById === me) return 'You submitted this limit: an independent approver must approve it.';
  return null;
}

function CellLine({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="leading-snug">
      <span className="text-[#8b97a9]">{label} </span>
      {children}
    </div>
  );
}

/**
 * The limit book as a working register: every limit with its status, version, scope, threshold, action and who authored / approved it,
 * plus the lifecycle actions. Authoring controls need `limits.manage`; approve / return / retire need `limits.approve` (UI hint only: the API enforces both).
 */
export function LimitRegisterSheet({ open, onOpenChange, focus, onClearFocus }: { open: boolean; onOpenChange: (o: boolean) => void; focus?: LimitFocus | null; onClearFocus?: () => void }) {
  const can = useCan();
  const canManage = can(P.LIMITS_MANAGE);
  const canApprove = can(P.LIMITS_APPROVE);
  const canSettings = can(P.ADMIN_SETTINGS);
  const me = useSession().data?.id;
  const list = useLimits(open);
  const evalQ = useLimitEvaluation(open);
  const [tab, setTab] = React.useState<'all' | LimitStatus>('all');
  const [form, setForm] = React.useState<{ mode: LimitFormMode; limit: Limit | null } | null>(null);
  const [decision, setDecision] = React.useState<Decision | null>(null);
  const act = useLimitAction(() => setDecision(null));

  const all = React.useMemo(() => list.data ?? [], [list.data]);
  const scoped = React.useMemo(() => {
    if (!focus) return all;
    if (focus.ref) {
      // one limit and every version of it: same scope, portfolio, metric and asset class
      const target = all.find((l) => l.ref === focus.ref);
      return target ? all.filter((l) => l.scope === target.scope && l.portfolioId === target.portfolioId && l.metric === target.metric && l.assetClass === target.assetClass) : all.filter((l) => l.ref === focus.ref);
    }
    return all.filter((l) => l.metric === focus.metric && (!focus.assetClass || l.assetClass === focus.assetClass));
  }, [all, focus]);
  const counts = React.useMemo(() => {
    const c: Record<string, number> = { all: scoped.length };
    for (const s of LIMIT_STATUSES) c[s] = scoped.filter((l) => l.status === s).length;
    return c;
  }, [scoped]);
  const rows = React.useMemo(
    () => scoped.filter((l) => tab === 'all' || l.status === tab).sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.ref.localeCompare(b.ref)),
    [scoped, tab],
  );
  const byId = React.useMemo(() => new Map(all.map((l) => [l.id, l])), [all]);
  // an active limit can have only one revision in progress at a time
  const revisionOf = React.useMemo(() => new Map(all.filter((x) => x.supersedesId && (x.status === 'DRAFT' || x.status === 'PENDING_APPROVAL')).map((x) => [x.supersedesId as string, x])), [all]);
  const evalById = React.useMemo(() => new Map((evalQ.data?.byLimit ?? []).map((e) => [e.limitId, e])), [evalQ.data]);

  const tabs = [
    { key: 'all' as const, label: 'All', count: counts.all },
    ...(['PENDING_APPROVAL', 'DRAFT', 'ACTIVE', 'RETIRED'] as const).map((s) => ({ key: s, label: LIMIT_STATUS_LABELS[s], count: counts[s] })),
  ];

  const pendingCount = counts.PENDING_APPROVAL ?? 0;

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          width="xl"
          eyebrow="Risk & Compliance"
          title="Limit register"
          description="Every limit and its approval history. A new or revised limit is a draft until an independent approver makes it active."
          actions={
            canManage ? (
              <Button variant="primary" onClick={() => setForm({ mode: 'create', limit: null })}>
                <FilePlus2 /> Draft limit
              </Button>
            ) : undefined
          }
        >
          <div className="space-y-4 p-5">
            <div className="rounded-[10px] border border-[#d3e0ff] bg-[#f3f7ff] px-3.5 py-3 text-[13px] leading-relaxed text-[#2b3f6b]">
              <b>Draft → Pending approval → Active.</b> A limit in force is never edited in place: <b>Propose change</b> saves a revision, an independent approver approves or rejects it, and only then does it replace the version in force. A draft can be edited directly until it is submitted. When the limit maker-checker policy is on, the approver must be different from both the author and the person who submitted the limit; the server refuses a self-approval.
              {canSettings && (
                <>
                  {' '}
                  <Link href="/internal/admin/settings" className="font-bold text-[#245cff] hover:underline" onClick={() => onOpenChange(false)}>
                    Review the policy in Settings
                  </Link>
                  .
                </>
              )}
              {!canManage && !canApprove && <span className="mt-1 block">Your role can view the register but not change it.</span>}
              {canManage && !canApprove && <span className="mt-1 block">Your role can draft and submit limits. Approving or retiring needs a different role.</span>}
              {!canManage && canApprove && <span className="mt-1 block">Your role can approve, return and retire limits. Drafting needs a different role.</span>}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <PillTabs tabs={tabs} value={tab} onChange={setTab} />
              {focus && (
                <button type="button" onClick={onClearFocus} className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#eef3ff] px-2.5 py-1.5 text-[12.5px] font-bold text-[#2052dc] hover:bg-[#e3ebff]">
                  {focus.ref ? `Showing ${focus.ref} and its versions` : `Showing ${focus.metric ? LIMIT_METRIC_LABELS[focus.metric] : 'limits'}${focus.assetClass ? ` · ${ASSET_CLASS_LABELS[focus.assetClass]}` : ''}`} <X className="size-3.5" /> Show all
                </button>
              )}
            </div>
            {pendingCount > 0 && tab !== 'PENDING_APPROVAL' && <p className="-mt-2 text-[12.5px] font-semibold text-[#8c5a0b]">{pendingCount} limit{pendingCount === 1 ? '' : 's'} waiting for an approver.</p>}

            <div className="overflow-hidden rounded-[12px] border border-[#e1e7f0]">
              {list.isLoading ? (
                <PanelSkeleton rows={6} />
              ) : list.error ? (
                <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
              ) : rows.length === 0 ? (
                <EmptyState title="No limits here" description={tab === 'all' ? 'No limits have been drafted yet.' : `There are no ${LIMIT_STATUS_LABELS[tab as LimitStatus].toLowerCase()} limits${focus ? ' for this metric' : ''}.`} action={canManage && tab === 'all' ? <Button variant="primary" onClick={() => setForm({ mode: 'create', limit: null })}>Draft limit</Button> : undefined} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1000px] border-collapse text-[13px]">
                    <thead>
                      <tr className="bg-[#fbfcfe] text-left">
                        {['Limit', 'Scope', 'Threshold', 'Current', 'Action', 'Status', 'Author and approval', ''].map((h, i) => (
                          <th key={i} className="h-[42px] whitespace-nowrap px-3 text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#4a5568] first:pl-4 last:pr-4">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((l) => {
                        const ev = l.status === 'ACTIVE' ? evalById.get(l.id) : undefined;
                        const revises = l.supersedesId ? byId.get(l.supersedesId) : undefined;
                        return (
                          <tr key={l.id} className="border-t border-[#eceff2] align-top transition-colors hover:bg-[#fafbfe]">
                            <td className="min-w-[200px] px-3 py-3.5 pl-4">
                              <div className="font-extrabold">{l.name}</div>
                              <div className="num mt-0.5 text-[12px] text-[#6d7a8f]">
                                {l.ref} · v{l.version}
                                {revises ? ` · revises ${revises.ref}` : ''}
                              </div>
                              <div className="mt-0.5 text-[12px] text-[#5a677c]">
                                {LIMIT_METRIC_LABELS[l.metric]}
                                {l.assetClass ? ` · ${ASSET_CLASS_LABELS[l.assetClass]}` : ''}
                              </div>
                              {l.note && (
                                <div className="mt-1 line-clamp-2 whitespace-pre-line text-[12px] italic text-[#6d7a8f]" title={l.note}>
                                  {l.note}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3.5">
                              <div className="font-semibold">{l.scope === 'HOUSE' ? 'House' : 'Portfolio'}</div>
                              {l.scope === 'PORTFOLIO' && <div className="text-[12px] text-[#6d7a8f]">{l.portfolioName ?? l.portfolioRef}</div>}
                              <div className="num mt-0.5 text-[12px] text-[#6d7a8f]">From {formatDate(l.effectiveFrom)}</div>
                            </td>
                            <td className="num whitespace-nowrap px-3 py-3.5 font-bold">
                              {formatThreshold(l.metric, l.threshold)}
                              <div className="mt-0.5 text-[12px] font-normal text-[#6d7a8f]">Amber {Math.round(l.warnFraction * 100)}%</div>
                            </td>
                            <td className="px-3 py-3.5">
                              {ev ? (
                                <>
                                  <div className="num font-semibold">{formatValue(l.unit, ev.current)}</div>
                                  <StatusChip tone={STATE_CHIP[ev.state].tone} className="mt-1 h-[22px] px-2 text-[11.5px]">
                                    {STATE_CHIP[ev.state].label}
                                  </StatusChip>
                                </>
                              ) : (
                                <span className="text-[#9ba7b8]">{l.status === 'ACTIVE' ? '—' : 'Not in force'}</span>
                              )}
                            </td>
                            <td className="px-3 py-3.5">{LIMIT_ACTION_LABELS[l.action]}</td>
                            <td className="px-3 py-3.5">
                              <StatusChip tone={STATUS_TONE[l.status]}>{LIMIT_STATUS_LABELS[l.status]}</StatusChip>
                            </td>
                            <td className="min-w-[190px] px-3 py-3.5 text-[12.5px]">
                              <CellLine label="Author">{l.createdBy ?? '—'}</CellLine>
                              {l.submittedBy && <CellLine label="Submitted">{l.submittedBy}</CellLine>}
                              {l.approvedBy && (
                                <CellLine label="Approved">
                                  {l.approvedBy}
                                  {l.approvedAt ? ` · ${formatDate(l.approvedAt)}` : ''}
                                </CellLine>
                              )}
                              {l.retiredAt && <CellLine label="Retired">{formatDate(l.retiredAt)}</CellLine>}
                            </td>
                            <td className="px-3 py-3.5 pr-4">
                              <div className="flex flex-wrap justify-end gap-1.5">
                                {l.status === 'DRAFT' && canManage && (
                                  <>
                                    <Button variant="primary" size="sm" onClick={() => { act.clearError(); setDecision({ kind: 'submit', limit: l }); }}>
                                      Submit
                                    </Button>
                                    <Button variant="secondary" size="sm" onClick={() => setForm({ mode: 'edit', limit: l })}>
                                      Edit
                                    </Button>
                                    <Button variant="destructive" size="sm" onClick={() => { act.clearError(); setDecision({ kind: 'delete', limit: l }); }}>
                                      Delete
                                    </Button>
                                  </>
                                )}
                                {l.status === 'PENDING_APPROVAL' &&
                                  (canApprove ? (
                                    <>
                                      <Button variant="primary" size="sm" disabled={!!authoredBy(l, me)} title={authoredBy(l, me) ?? undefined} onClick={() => setDecision({ kind: 'approve', limit: l })}>
                                        Approve
                                      </Button>
                                      <Button variant="secondary" size="sm" onClick={() => setDecision({ kind: 'reject', limit: l })}>
                                        Reject
                                      </Button>
                                      {authoredBy(l, me) && <span className="basis-full text-right text-[11.5px] leading-snug text-[#8c5a0b]">{authoredBy(l, me)}</span>}
                                    </>
                                  ) : (
                                    <span className="basis-full text-right text-[11.5px] leading-snug text-[#8c5a0b]">Waiting for an approver: approving needs the limits.approve permission.</span>
                                  ))}
                                {l.status === 'ACTIVE' && (
                                  <>
                                    {canManage ? (
                                      <Button variant="secondary" size="sm" disabled={revisionOf.has(l.id)} title={revisionOf.has(l.id) ? `Revision ${revisionOf.get(l.id)?.ref} is already open` : 'Propose a change: saved as a revision that an independent approver must approve'} onClick={() => setForm({ mode: 'revise', limit: l })}>
                                        Propose change
                                      </Button>
                                    ) : (
                                      <span className="basis-full text-right text-[11.5px] leading-snug text-[#8c5a0b]">Proposing a change needs the limits.manage permission.</span>
                                    )}
                                    {canManage && revisionOf.has(l.id) && <span className="basis-full text-right text-[11.5px] leading-snug text-[#8c5a0b]">Revision {revisionOf.get(l.id)?.ref} is already open.</span>}
                                    {canApprove && (
                                      <Button variant="destructive" size="sm" onClick={() => setDecision({ kind: 'retire', limit: l })}>
                                        Retire
                                      </Button>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {evalQ.data && <p className="text-[12.5px] text-[#6d7a8f]">Current values are measured from holdings as of {formatDate(evalQ.data.asOf)}. House limits show the portfolio closest to its threshold.</p>}
          </div>
        </SheetContent>
      </Sheet>

      <LimitFormDialog open={!!form} onOpenChange={(o) => !o && setForm(null)} mode={form?.mode ?? 'create'} limit={form?.limit} />
      <NoteDialog decision={decision} onClose={() => setDecision(null)} act={act} />
      <ConfirmDialog
        open={decision?.kind === 'submit'}
        onOpenChange={(o) => !o && setDecision(null)}
        title={decision ? `Submit ${decision.limit.ref} for approval` : 'Submit for approval'}
        description="Once submitted the draft can no longer be edited. An independent approver must approve it before it comes into force, or return it to you with a reason."
        confirmLabel="Submit for approval"
        loading={act.pending}
        onConfirm={() => { if (decision) act.run({ d: decision }); }}
      >
        {act.error && decision?.kind === 'submit' && <ErrorBanner message={act.error} />}
      </ConfirmDialog>
      <ConfirmDialog
        open={decision?.kind === 'delete'}
        onOpenChange={(o) => !o && setDecision(null)}
        title={decision ? `Delete draft ${decision.limit.ref}` : 'Delete draft'}
        description="The draft is removed. This is recorded in the audit trail and cannot be undone."
        confirmLabel="Delete draft"
        tone="destructive"
        loading={act.pending}
        onConfirm={() => { if (decision) act.run({ d: decision }); }}
      >
        {act.error && decision?.kind === 'delete' && <ErrorBanner message={act.error} />}
      </ConfirmDialog>
    </>
  );
}
