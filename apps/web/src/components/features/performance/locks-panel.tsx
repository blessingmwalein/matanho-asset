'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChevronDown, CircleAlert } from 'lucide-react';
import { LOCK_STATUS_LABELS, P, formatPercent, lockDecisionSchema, rejectLockSchema, type LockStatus } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { OsCard, OsCardHeader, PillTabs, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { ChecksList } from './checks-list';
import type { PerfLock } from './types';

const TONE: Record<LockStatus, ChipTone> = { PENDING_APPROVAL: 'amber', LOCKED: 'green', REJECTED: 'red', SUPERSEDED: 'grey' };
const fmtDate = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmtStamp = (iso: string | null): string => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const pc = (v: number | null, signed = false): string => (v == null ? '—' : formatPercent(v, 2, signed ? { signed: true } : undefined));

type Decision = { kind: 'approve' | 'reject'; lock: PerfLock };

/** Approve (optional note) or return (reason). The API's own message is shown verbatim, including the "Independent approval required" 403. */
function DecisionDialog({ decision, onClose }: { decision: Decision | null; onClose: () => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [text, setText] = React.useState('');
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setText('');
    setFieldError(null);
    setError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decision?.lock.id, decision?.kind]);

  const m = useMutation({
    mutationFn: (body: unknown) => api<PerfLock>(`/performance/locks/${decision!.lock.id}/${decision!.kind}`, { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (l) => {
      toast.success(decision!.kind === 'approve' ? `${l.ref} locked: this is now the official return for the period` : `${l.ref} returned to the preparer`, { description: decision!.kind === 'approve' ? 'An earlier locked return for the same period, if any, is now superseded.' : 'The reason is kept on the record.' });
      key.reset();
      void qc.invalidateQueries({ queryKey: ['performance'] });
      void qc.invalidateQueries({ queryKey: ['insights', 'performance'] });
      onClose();
    },
    onError: (e) => {
      setError(e instanceof ApiError ? e.message : 'The decision could not be saved. Check your connection and try again.');
    },
  });

  if (!decision) return null;
  const l = decision.lock;
  const approve = decision.kind === 'approve';
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    setError(null);
    if (approve) {
      const parsed = lockDecisionSchema.safeParse({ note: text.trim() || undefined });
      if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'Check the note');
      return m.mutate(parsed.data);
    }
    const parsed = rejectLockSchema.safeParse({ reason: text });
    if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'A reason is required');
    m.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        size="lg"
        title={approve ? `Lock ${l.ref}` : `Return ${l.ref}`}
        description={approve ? 'Approving makes this the official return for the portfolio and period. The figures are recomputed from today\'s records first, and a blocking check stops the lock.' : 'The preparer sees your reason and can prepare the return again.'}
      >
        <form onSubmit={submit} noValidate className="grid gap-3">
          <div className="rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
            <div className="font-semibold">
              {l.portfolioName} ({l.portfolioRef}) · {fmtDate(l.periodStart)} to {fmtDate(l.periodEnd)}
            </div>
            <div className="num text-muted-foreground">
              Time-weighted {pc(l.twr)} · benchmark {pc(l.benchmarkReturn)} · active {pc(l.activeReturn, true)} · prepared by {l.preparedBy ?? 'unknown'}
            </div>
          </div>
          <label className="grid gap-1.5 text-[11.5px] font-semibold text-ink-2">
            <span className="flex items-baseline justify-between">
              <span>
                {approve ? 'Approval note' : 'Reason for returning'}
                {!approve && <span className="ml-0.5 text-danger">*</span>}
              </span>
              {approve && <em className="text-[10.5px] font-normal not-italic text-ink-3">optional</em>}
            </span>
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!!fieldError} maxLength={500} />
            {fieldError && <span role="alert" className="text-[11px] font-medium text-danger">{fieldError}</span>}
          </label>
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
              <CircleAlert className="mt-px size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={m.isPending}>
              {approve ? 'Lock return' : 'Return to preparer'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The official-return register: every prepared, locked, returned and superseded return, with Approve / Return for an independent checker. */
export function LocksPanel({ portfolioId, portfolioLabel }: { portfolioId: string | undefined; portfolioLabel: string | undefined }) {
  const can = useCan();
  const canDecide = can(P.PERFORMANCE_APPROVE);
  const [scope, setScope] = React.useState<'portfolio' | 'all'>('portfolio');
  const [open, setOpen] = React.useState<string | null>(null);
  const [decision, setDecision] = React.useState<Decision | null>(null);
  const q = useQuery({
    queryKey: ['performance', 'locks', scope === 'portfolio' ? portfolioId ?? 'none' : 'all'],
    queryFn: () => api<{ data: PerfLock[] }>('/performance/locks', { query: scope === 'portfolio' ? { portfolioId } : {} }),
    enabled: scope === 'all' || !!portfolioId,
  });
  const rows = q.data?.data ?? [];
  const th = 'whitespace-nowrap border-b border-[#e3e9f1] bg-[#f9fbfd] px-3 py-3 text-left text-[13px] font-bold text-[#111827]';
  const td = 'num border-b border-[#eef1f6] px-3 py-[13px] text-[13.5px] align-top';

  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader
        eyebrow="Official returns"
        title="Lock register"
        description="A return is official only once it is locked. The preparer cannot lock their own return while the maker-checker switch is on."
        actions={
          <PillTabs
            tabs={[
              { key: 'portfolio' as const, label: portfolioLabel ?? 'This portfolio' },
              { key: 'all' as const, label: 'All portfolios' },
            ]}
            value={scope}
            onChange={setScope}
          />
        }
      />
      <div className="nx-scroll mt-4 overflow-x-auto border-t border-[#eef1f6]">
        {q.isLoading ? (
          <Skeleton className="m-4 h-32" />
        ) : q.isError ? (
          <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No returns prepared yet" description="Use “Lock official return” to prepare one. It waits here for an independent approver." />
        ) : (
          <table className="w-full min-w-[920px] border-collapse">
            <thead>
              <tr>
                <th className={th} />
                <th className={th}>Ref</th>
                {scope === 'all' && <th className={th}>Portfolio</th>}
                <th className={th}>Period</th>
                <th className={th}>Time-weighted</th>
                <th className={th}>Benchmark</th>
                <th className={th}>Active</th>
                <th className={th}>Status</th>
                <th className={th}>Prepared</th>
                <th className={th}>Decided</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => {
                const isOpen = open === l.id;
                return (
                  <React.Fragment key={l.id}>
                    <tr>
                      <td className={cn(td, 'w-8 pr-0')}>
                        <button type="button" aria-label={isOpen ? 'Hide checks' : 'Show checks'} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : l.id)} className="grid size-6 place-items-center rounded-md hover:bg-[#eef2f7]">
                          <ChevronDown className={cn('size-4 transition-transform', isOpen && 'rotate-180')} />
                        </button>
                      </td>
                      <td className={cn(td, 'font-extrabold')}>{l.ref}</td>
                      {scope === 'all' && (
                        <td className={td}>
                          <span className="font-bold">{l.portfolioRef}</span>
                        </td>
                      )}
                      <td className={td}>
                        {fmtDate(l.periodStart)} to {fmtDate(l.periodEnd)}
                      </td>
                      <td className={td}>{pc(l.twr)}</td>
                      <td className={td}>{pc(l.benchmarkReturn)}</td>
                      <td className={cn(td, l.activeReturn != null && (l.activeReturn >= 0 ? 'text-[#087f5b]' : 'text-[#b32b43]'))}>{pc(l.activeReturn, true)}</td>
                      <td className={td}>
                        <StatusChip tone={TONE[l.status]}>{LOCK_STATUS_LABELS[l.status]}</StatusChip>
                        {l.status === 'PENDING_APPROVAL' && l.failing > 0 && <div className="mt-1 text-[11.5px] font-bold text-[#b32b43]">{l.failing} blocking check{l.failing === 1 ? '' : 's'}</div>}
                      </td>
                      <td className={td}>
                        {l.preparedBy ?? '—'}
                        <div className="text-[12px] text-[#6d7a8f]">{fmtStamp(l.preparedAt)}</div>
                      </td>
                      <td className={td}>
                        {l.decidedBy ?? '—'}
                        <div className="text-[12px] text-[#6d7a8f]">{fmtStamp(l.decidedAt)}</div>
                      </td>
                      <td className={cn(td, 'whitespace-nowrap text-right')}>
                        {l.status === 'PENDING_APPROVAL' && canDecide && (
                          <div className="flex justify-end gap-2">
                            <Button variant="secondary" size="sm" onClick={() => setDecision({ kind: 'reject', lock: l })}>
                              Return
                            </Button>
                            <Button variant="primary" size="sm" onClick={() => setDecision({ kind: 'approve', lock: l })}>
                              Approve
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={scope === 'all' ? 11 : 10} className="border-b border-[#eef1f6] bg-[#fbfcfe] px-6 py-4">
                          <div className="mb-2 text-[12px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">Checks as computed when it was prepared</div>
                          <ChecksList checks={l.checks} compact />
                          {l.decisionNote && <p className="mt-3 whitespace-pre-line text-[12.5px] text-[#5a677c]">{l.decisionNote}</p>}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <DecisionDialog decision={decision} onClose={() => setDecision(null)} />
    </OsCard>
  );
}
