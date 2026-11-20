'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert } from 'lucide-react';
import { formatPercent, prepareLockSchema } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';
import { inputBase, Label, Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { StatusChip } from '@/components/os/os-ui';
import { ChecksList } from './checks-list';
import type { LockPreview, PerfData, PerfLock } from './types';

const fmtDate = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const pc = (v: number | null | undefined, signed = false): string => (v == null ? '—' : formatPercent(v, 2, signed ? { signed: true } : undefined));

export function MethodologyDialog({ open, onOpenChange, method }: { open: boolean; onOpenChange: (o: boolean) => void; method: PerfData['method'] | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Methodology" description="How returns, benchmarks and attribution are calculated, and what they cannot do" size="lg">
        <div className="space-y-4 text-[13px] leading-relaxed text-ink-2">
          <div className="rounded-md border border-[#e0c397] bg-[#fffaf0] px-3.5 py-3 text-[#6e4709]">
            <b>Only a locked return is official.</b> Figures on this page are computed from stored records and are provisional until a return for the exact period has been prepared and locked by an independent approver.
          </div>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Portfolio return (time-weighted)</h3>
            <p>{method?.returnMethod ?? 'Loading…'}</p>
          </section>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Benchmark and active return</h3>
            <p>{method?.benchmarkMethod ?? 'Loading…'}</p>
          </section>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Attribution</h3>
            <p>{method?.attributionMethod ?? 'Loading…'}</p>
          </section>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Where the valuation points come from</h3>
            <p>{method?.valuation ?? 'Loading…'}</p>
          </section>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Limits of the method</h3>
            <ul className="list-disc space-y-1 pl-5">{method?.limits.map((l) => <li key={l}>{l}</li>)}</ul>
          </section>
          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">Tracking error and information ratio</h3>
            <p>Annualised standard deviation of the monthly active returns (time-weighted return less benchmark, one observation per roughly monthly valuation sub-period, trailing 12), and the mean active return over that deviation. Both are ex-post and need at least three observations.</p>
          </section>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Fig({ label, value, tone }: { label: string; value: string; tone?: 'up' | 'down' }) {
  return (
    <div className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-3.5 py-3">
      <div className="os-label text-[11px]">{label}</div>
      <div className={cn('num mt-1 text-[19px] font-extrabold tracking-[-0.02em]', tone === 'up' && 'text-[#087f5b]', tone === 'down' && 'text-[#b32b43]')}>{value}</div>
    </div>
  );
}

/**
 * Prepare an official return: choose the period from the stored valuation dates, review the computed figures and the governance
 * checks, then submit for independent approval. Nothing is official until another person locks it (Locks register).
 */
export function LockReturnDialog({
  open,
  onOpenChange,
  portfolio,
  dates,
  defaultStart,
  defaultEnd,
  canPrepare,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  portfolio: { id: string; ref: string; name: string } | undefined;
  dates: string[];
  defaultStart: string | null;
  defaultEnd: string | null;
  canPrepare: boolean;
}) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [start, setStart] = React.useState('');
  const [end, setEnd] = React.useState('');
  const [note, setNote] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!open) return;
    setStart(defaultStart ?? dates[Math.max(0, dates.length - 2)] ?? '');
    setEnd(defaultEnd ?? dates[dates.length - 1] ?? '');
    setNote('');
    setError(null);
    setFieldErrors({});
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, portfolio?.id]);

  const ready = open && !!portfolio && !!start && !!end && end > start;
  const preview = useQuery({
    queryKey: ['performance', 'lock-preview', portfolio?.id, start, end],
    queryFn: () => api<LockPreview>('/performance/locks/preview', { query: { portfolioId: portfolio!.id, periodStart: start, periodEnd: end } }),
    enabled: ready && canPrepare,
    staleTime: 0,
  });

  const submit = useMutation({
    mutationFn: () => api<PerfLock>('/performance/locks', { method: 'POST', body: { portfolioId: portfolio!.id, periodStart: start, periodEnd: end, note: note.trim() || undefined }, idempotencyKey: key.get() }),
    onSuccess: (l) => {
      toast.success(`${l.ref} prepared`, { description: 'It is now waiting for an independent approver. It is not an official return until it is locked.' });
      key.reset();
      void qc.invalidateQueries({ queryKey: ['performance'] });
      void qc.invalidateQueries({ queryKey: ['insights', 'performance'] });
      onOpenChange(false);
    },
    onError: (e) => {
      setError(e instanceof ApiError ? e.message : 'The return could not be prepared. Check your connection and try again.');
      if (e instanceof ApiError && e.errors) setFieldErrors(e.errors);
    },
  });

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    const parsed = prepareLockSchema.safeParse({ portfolioId: portfolio?.id ?? '', periodStart: start, periodEnd: end, note: note.trim() || undefined });
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0] ?? '_')] ??= i.message;
      setFieldErrors(fe);
      return;
    }
    submit.mutate();
  };

  const p = preview.data;
  const selectCls = cn(inputBase, 'h-9 cursor-pointer');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Lock official return" description={portfolio ? `${portfolio.name} (${portfolio.ref}). Prepared here, locked by someone else.` : undefined} size="xl">
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {!canPrepare && (
            <div className="rounded-md border border-[#e0c397] bg-[#fffaf0] px-3.5 py-3 text-[13px] text-[#6e4709]">Preparing an official return needs the performance lock permission. Your role can review returns but not prepare them.</div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="lock-start">Period start (valuation date)</Label>
              <select id="lock-start" className={selectCls} value={start} onChange={(e) => setStart(e.target.value)} aria-invalid={!!fieldErrors.periodStart}>
                {dates.map((d) => (
                  <option key={d} value={d}>
                    {fmtDate(d)}
                  </option>
                ))}
              </select>
              {fieldErrors.periodStart && <span role="alert" className="text-[11px] font-medium text-danger">{fieldErrors.periodStart}</span>}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lock-end">Period end (valuation date)</Label>
              <select id="lock-end" className={selectCls} value={end} onChange={(e) => setEnd(e.target.value)} aria-invalid={!!fieldErrors.periodEnd}>
                {dates.map((d) => (
                  <option key={d} value={d}>
                    {fmtDate(d)}
                  </option>
                ))}
              </select>
              {fieldErrors.periodEnd && <span role="alert" className="text-[11px] font-medium text-danger">{fieldErrors.periodEnd}</span>}
            </div>
          </div>
          <p className="-mt-2 text-[12px] text-[#6d7a8f]">A return can only be struck between two stored valuation points, so the pickers list those dates.</p>

          {canPrepare && ready && (
            <>
              {preview.isLoading ? (
                <Skeleton className="h-28 w-full" />
              ) : preview.isError ? (
                <div role="alert" className="flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
                  <CircleAlert className="mt-px size-4 shrink-0" />
                  <span>{(preview.error as Error).message}</span>
                </div>
              ) : p ? (
                <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <Fig label="Time-weighted return" value={pc(p.twr.pct)} />
                    <Fig label={p.benchmark.assigned ? `Benchmark · ${p.benchmark.assigned.key}` : 'Benchmark'} value={pc(p.benchmark.pct)} />
                    <Fig label="Active return" value={pc(p.activeReturn, true)} tone={p.activeReturn == null ? undefined : p.activeReturn >= 0 ? 'up' : 'down'} />
                    <Fig label="Simple return (for reference)" value={pc(p.twr.simplePct)} />
                  </div>
                  {p.twr.reason && <p className="text-[12.5px] text-[#b32b43]">{p.twr.reason}</p>}
                  {!p.benchmark.pct && p.benchmark.reason && <p className="text-[12.5px] text-[#8c5a0b]">Benchmark: {p.benchmark.reason}</p>}
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <h3 className="text-[13px] font-extrabold">Governance checks</h3>
                      <span className="text-[12px] text-[#6d7a8f]">
                        {p.failing ? `${p.failing} blocking` : 'None blocking'} · {p.warnings} to review
                      </span>
                    </div>
                    <ChecksList checks={p.checks} compact />
                  </div>
                  {p.existing.locked && <p className="text-[12.5px] text-[#6d7a8f]">{p.existing.locked} is already locked for this period. Locking this one supersedes it.</p>}
                  {p.blockedReason && <p className="text-[12.5px] text-[#b32b43]">{p.blockedReason}</p>}
                  {p.failing > 0 && !p.blockedReason && <p className="text-[12.5px] text-[#8c5a0b]">You can still prepare this return, but the approver cannot lock it while a check is blocking. Resolve the blocking checks first.</p>}
                </>
              ) : null}
              <label className="grid gap-1.5 text-[11.5px] font-semibold text-ink-2">
                <span className="flex items-baseline justify-between">
                  <span>Note for the approver</span>
                  <em className="text-[10.5px] font-normal not-italic text-ink-3">optional</em>
                </span>
                <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </label>
            </>
          )}
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
              <CircleAlert className="mt-px size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <DialogFooter>
            <StatusChip tone="amber" className="mr-auto">Provisional until locked</StatusChip>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submit.isPending} disabled={!canPrepare || !ready || !p || !!p.blockedReason}>
              Prepare for approval
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
