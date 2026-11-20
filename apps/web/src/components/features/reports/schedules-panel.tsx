'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { SCHEDULE_FREQUENCIES, SCHEDULE_FREQUENCY_LABELS, P, formatDate, formatDateTime, reportScheduleSchema, type ScheduleFrequency } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCan } from '@/lib/session';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, inputBase } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { StatusChip, type ChipTone } from '@/components/os/os-ui';

interface Schedule {
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  frequency: ScheduleFrequency;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  cadence: string;
  portfolioId: string | null;
  portfolioName: string | null;
  investorId: string | null;
  investorName: string | null;
  isActive: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdBy: string | null;
  lastRun: { id: string; runDate: string; status: 'SUCCEEDED' | 'FAILED' | 'SKIPPED'; message: string | null; documentId: string | null; documentRef: string | null } | null;
}
interface Kind {
  kind: string;
  title: string;
  description: string;
  needsPortfolio: boolean;
  params: string[];
}
interface Run {
  id: string;
  runDate: string;
  status: 'SUCCEEDED' | 'FAILED' | 'SKIPPED';
  message: string | null;
  documentId: string | null;
  documentRef: string | null;
  documentTitle: string | null;
  documentStatus: string | null;
}
interface Options {
  investors: Array<{ id: string; ref: string; name: string }>;
  portfolios: Array<{ id: string; ref: string; name: string; investorId: string; investorName: string }>;
}

const RUN_TONE: Record<Run['status'], ChipTone> = { SUCCEEDED: 'green', FAILED: 'red', SKIPPED: 'grey' };
const RUN_LABEL: Record<Run['status'], string> = { SUCCEEDED: 'Draft created', FAILED: 'Failed', SKIPPED: 'Skipped' };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const KEY = ['schedules'] as const;

/** Real schedules: create, pause / resume, run now, delete and see each run. Reports are produced as DRAFTS and nothing is emailed. */
export function SchedulesDialog({ open, onOpenChange, onOpenDocument }: { open: boolean; onOpenChange: (o: boolean) => void; onOpenDocument?: (id: string) => void }) {
  const can = useCan();
  const qc = useQueryClient();
  const allowed = can(P.SCHEDULES_MANAGE);
  const [form, setForm] = React.useState<{ mode: 'create' } | { mode: 'edit'; schedule: Schedule } | null>(null);
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<Schedule | null>(null);

  const list = useQuery({ queryKey: KEY, queryFn: () => api<{ data: Schedule[] }>('/schedules'), enabled: open && allowed });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: KEY });
    void qc.invalidateQueries({ queryKey: ['schedule-runs'] });
    void qc.invalidateQueries({ queryKey: ['reports-bi'] });
  };

  const toggle = useMutation({
    mutationFn: (s: Schedule) => api(`/schedules/${s.id}`, { method: 'PATCH', body: { isActive: !s.isActive } }),
    onSuccess: (_d, s) => {
      toast.success(s.isActive ? 'Schedule paused' : 'Schedule resumed');
      refresh();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const runNow = useMutation({
    mutationFn: (s: Schedule) => api<{ status: Run['status']; message: string | null; documentRef: string | null }>(`/schedules/${s.id}/run-now`, { method: 'POST', body: {} }),
    onSuccess: (r) => {
      if (r.status === 'SUCCEEDED') toast.success(`Draft ${r.documentRef} created`, { description: 'It needs independent approval before it can be published.' });
      else if (r.status === 'FAILED') toast.error('The run failed', { description: r.message ?? undefined });
      else toast.info(r.message ?? 'Nothing was produced');
      refresh();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const remove = useMutation({
    mutationFn: (s: Schedule) => api(`/schedules/${s.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Schedule deleted. Documents it already produced are kept.');
      setDeleting(null);
      refresh();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const rows = list.data?.data ?? [];

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent title="Report schedules" description="Recurring reports, produced at 06:00 UTC on the chosen day. Each run creates a DRAFT document: statements and reports still need an independent approver before anything is published. Nothing is emailed: email delivery is not built." size="xl">
          {!allowed ? (
            <p className="py-6 text-[13px] text-muted-foreground">You do not have permission to manage report schedules.</p>
          ) : (
            <div className="grid gap-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[12.5px] text-muted-foreground">
                  {rows.length} schedule{rows.length === 1 ? '' : 's'} · {rows.filter((r) => r.isActive).length} active
                </p>
                <Button variant="primary" size="sm" onClick={() => setForm({ mode: 'create' })}>
                  New schedule
                </Button>
              </div>
              {list.isLoading ? (
                <Skeleton className="h-40 rounded-lg" />
              ) : list.error ? (
                <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
              ) : rows.length === 0 ? (
                <EmptyState title="No schedules yet" description="Create a schedule to have a statement or report drafted automatically." />
              ) : (
                <ul className="divide-y divide-border-soft rounded-lg border border-border">
                  {rows.map((s) => (
                    <li key={s.id} className="px-4 py-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 basis-[280px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[14px] font-bold">{s.name}</span>
                            <StatusChip tone={s.isActive ? 'green' : 'grey'}>{s.isActive ? 'Active' : 'Paused'}</StatusChip>
                          </div>
                          <div className="mt-0.5 text-[12.5px] text-muted-foreground">
                            {s.kindLabel} · {s.cadence}
                            {s.portfolioName ? ` · ${s.portfolioName}` : s.investorName ? ` · ${s.investorName}` : ''}
                          </div>
                          <div className="mt-1 text-[12.5px] text-ink-2">
                            Next run: <b className="num">{s.isActive && s.nextRunAt ? formatDateTime(s.nextRunAt) : 'None (paused)'}</b>
                            {s.lastRun && (
                              <>
                                {' · '}Last run <span className="num">{formatDate(s.lastRun.runDate)}</span>{' '}
                                <StatusChip tone={RUN_TONE[s.lastRun.status]} className="ml-1 h-[22px] px-2 text-[11.5px]">
                                  {RUN_LABEL[s.lastRun.status]}
                                </StatusChip>
                              </>
                            )}
                          </div>
                          {s.lastRun?.status === 'FAILED' && s.lastRun.message && <div className="mt-1 text-[12px] text-danger">{s.lastRun.message}</div>}
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <Button variant="secondary" size="sm" onClick={() => runNow.mutate(s)} loading={runNow.isPending && runNow.variables?.id === s.id}>
                            Run now
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => toggle.mutate(s)} disabled={toggle.isPending}>
                            {s.isActive ? 'Pause' : 'Resume'}
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => setForm({ mode: 'edit', schedule: s })}>
                            Edit
                          </Button>
                          <Button variant="tertiary" size="sm" onClick={() => setExpanded((e) => (e === s.id ? null : s.id))} aria-expanded={expanded === s.id}>
                            {expanded === s.id ? 'Hide runs' : 'Runs'}
                          </Button>
                          <Button variant="tertiary" size="sm" onClick={() => setDeleting(s)} className="text-danger">
                            Delete
                          </Button>
                        </div>
                      </div>
                      {expanded === s.id && <RunHistory scheduleId={s.id} onOpenDocument={onOpenDocument} />}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                Statements cover the period that just ended (previous week, month or calendar quarter). Quarterly schedules run in January, April, July and October. &ldquo;Run now&rdquo; works once per schedule and day, and again only if the earlier run failed.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ScheduleForm state={form} onClose={() => setForm(null)} onSaved={refresh} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this schedule?"
        description={deleting ? `${deleting.name} and its run history will be removed. Documents it already produced stay in the library.` : ''}
        confirmLabel="Delete schedule"
        tone="destructive"
        loading={remove.isPending}
        onConfirm={() => { if (deleting) remove.mutate(deleting); }}
      />
    </>
  );
}

function RunHistory({ scheduleId, onOpenDocument }: { scheduleId: string; onOpenDocument?: (id: string) => void }) {
  const q = useQuery({ queryKey: ['schedule-runs', scheduleId], queryFn: () => api<{ data: Run[] }>(`/schedules/${scheduleId}/runs`) });
  if (q.isLoading) return <Skeleton className="mt-3 h-16 rounded-md" />;
  if (q.error) return <p className="mt-3 text-[12px] text-danger">{(q.error as Error).message}</p>;
  const runs = q.data?.data ?? [];
  if (!runs.length) return <p className="mt-3 rounded-md bg-surface-2 px-3 py-2.5 text-[12.5px] text-muted-foreground">This schedule has not run yet.</p>;
  return (
    <ul className="mt-3 divide-y divide-border-soft rounded-md border border-border-soft bg-surface-2">
      {runs.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-[12.5px]">
          <span className="num w-[96px] font-semibold">{formatDate(r.runDate)}</span>
          <StatusChip tone={RUN_TONE[r.status]} className="h-[22px] px-2 text-[11.5px]">
            {RUN_LABEL[r.status]}
          </StatusChip>
          {r.documentId && (
            <button onClick={() => onOpenDocument?.(r.documentId!)} className="font-semibold text-primary hover:underline">
              {r.documentRef}
              {r.documentStatus ? ` · ${r.documentStatus.toLowerCase()}` : ''}
            </button>
          )}
          <span className="min-w-0 flex-1 basis-[240px] text-muted-foreground">{r.message}</span>
        </li>
      ))}
    </ul>
  );
}

interface FormValues {
  name: string;
  kind: string;
  frequency: ScheduleFrequency;
  dayOfWeek: string;
  dayOfMonth: string;
  portfolioId: string;
  investorId: string;
  isActive: boolean;
}
const blank = (): FormValues => ({ name: '', kind: '', frequency: 'MONTHLY', dayOfWeek: '1', dayOfMonth: '5', portfolioId: '', investorId: '', isActive: true });

function ScheduleForm({ state, onClose, onSaved }: { state: { mode: 'create' } | { mode: 'edit'; schedule: Schedule } | null; onClose: () => void; onSaved: () => void }) {
  const key = useIdempotencyKey();
  const editing = state?.mode === 'edit' ? state.schedule : null;
  const [v, setV] = React.useState<FormValues>(blank());
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const set = <K extends keyof FormValues>(k: K, val: FormValues[K]) => setV((x) => ({ ...x, [k]: val }));

  React.useEffect(() => {
    if (!state) return;
    key.reset();
    setErrors({});
    setV(
      editing
        ? { name: editing.name, kind: editing.kind, frequency: editing.frequency, dayOfWeek: String(editing.dayOfWeek ?? 1), dayOfMonth: String(editing.dayOfMonth ?? 5), portfolioId: editing.portfolioId ?? '', investorId: editing.investorId ?? '', isActive: editing.isActive }
        : blank(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, editing?.id]);

  const kinds = useQuery({ queryKey: ['schedule-kinds'], queryFn: () => api<{ data: Kind[] }>('/schedules/kinds'), enabled: !!state, staleTime: 5 * 60_000 });
  const options = useQuery({ queryKey: ['report-options'], queryFn: () => api<Options>('/reports/options'), enabled: !!state, staleTime: 60_000 });
  const kind = kinds.data?.data.find((k) => k.kind === v.kind);
  const wantsPortfolio = !!kind && (kind.needsPortfolio || kind.params.includes('portfolioId'));
  const wantsInvestor = !!kind && kind.params.includes('investorId');

  const save = useMutation({
    mutationFn: (body: unknown) => (editing ? api(`/schedules/${editing.id}`, { method: 'PATCH', body }) : api('/schedules', { method: 'POST', body, idempotencyKey: key.get() })),
    onSuccess: () => {
      toast.success(editing ? 'Schedule updated' : 'Schedule created');
      key.reset();
      onSaved();
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.errors) setErrors(e.errors);
      else setErrors({ _: (e as Error).message });
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const input = {
      name: v.name,
      kind: v.kind,
      frequency: v.frequency,
      dayOfWeek: v.frequency === 'WEEKLY' ? Number(v.dayOfWeek) : undefined,
      dayOfMonth: v.frequency === 'WEEKLY' ? undefined : Number(v.dayOfMonth),
      portfolioId: wantsPortfolio && v.portfolioId ? v.portfolioId : undefined,
      investorId: wantsInvestor && !v.portfolioId && v.investorId ? v.investorId : undefined,
      isActive: v.isActive,
    };
    const parsed = reportScheduleSchema.safeParse(input);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? '_')] ??= i.message;
      return setErrors(next);
    }
    if (kind?.needsPortfolio && !v.portfolioId) return setErrors({ portfolioId: 'Choose the portfolio this statement is for' });
    setErrors({});
    // an edit sends explicit nulls for the filters it clears (the update schema has no defaults)
    save.mutate(editing ? { ...parsed.data, portfolioId: parsed.data.portfolioId ?? null, investorId: parsed.data.investorId ?? null } : parsed.data);
  };

  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={editing ? 'Edit schedule' : 'New schedule'} description="Choose the report and when it should be drafted. The result is a draft document that someone must approve." size="md">
        <form onSubmit={submit} className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label htmlFor="sc-name">Name</Label>
            <Input id="sc-name" value={v.name} onChange={(e) => set('name', e.target.value)} maxLength={100} aria-invalid={!!errors.name} placeholder="e.g. Monthly statement: Balanced Growth Fund" />
            {errors.name && <p className="text-[12px] text-danger">{errors.name}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sc-kind">Report</Label>
            <select id="sc-kind" value={v.kind} onChange={(e) => setV((x) => ({ ...x, kind: e.target.value, portfolioId: '', investorId: '' }))} disabled={!!editing} aria-invalid={!!errors.kind} className={cn(inputBase, 'h-10')}>
              <option value="">Select a report</option>
              {(kinds.data?.data ?? []).map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.title}
                </option>
              ))}
            </select>
            {kind && <p className="text-[11.5px] leading-relaxed text-muted-foreground">{kind.description}</p>}
            {errors.kind && <p className="text-[12px] text-danger">{errors.kind}</p>}
          </div>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="sc-freq">Frequency</Label>
              <select id="sc-freq" value={v.frequency} onChange={(e) => set('frequency', e.target.value as ScheduleFrequency)} className={cn(inputBase, 'h-10')}>
                {SCHEDULE_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {SCHEDULE_FREQUENCY_LABELS[f]}
                  </option>
                ))}
              </select>
            </div>
            {v.frequency === 'WEEKLY' ? (
              <div className="grid gap-1.5">
                <Label htmlFor="sc-dow">Day of the week</Label>
                <select id="sc-dow" value={v.dayOfWeek} onChange={(e) => set('dayOfWeek', e.target.value)} className={cn(inputBase, 'h-10')}>
                  {WEEKDAYS.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
                {errors.dayOfWeek && <p className="text-[12px] text-danger">{errors.dayOfWeek}</p>}
              </div>
            ) : (
              <div className="grid gap-1.5">
                <Label htmlFor="sc-dom">Day of the month (1-28)</Label>
                <select id="sc-dom" value={v.dayOfMonth} onChange={(e) => set('dayOfMonth', e.target.value)} className={cn(inputBase, 'h-10')}>
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                {errors.dayOfMonth && <p className="text-[12px] text-danger">{errors.dayOfMonth}</p>}
              </div>
            )}
          </div>
          {v.frequency === 'QUARTERLY' && <p className="-mt-1.5 text-[11.5px] text-muted-foreground">Quarterly runs on that day in January, April, July and October.</p>}
          {wantsPortfolio && (
            <div className="grid gap-1.5">
              <Label htmlFor="sc-pf">Portfolio{kind?.needsPortfolio ? '' : ' (optional)'}</Label>
              <select id="sc-pf" value={v.portfolioId} onChange={(e) => set('portfolioId', e.target.value)} aria-invalid={!!errors.portfolioId} className={cn(inputBase, 'h-10')}>
                <option value="">{kind?.needsPortfolio ? 'Select a portfolio' : 'All portfolios'}</option>
                {(options.data?.portfolios ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.ref}) · {p.investorName}
                  </option>
                ))}
              </select>
              {errors.portfolioId && <p className="text-[12px] text-danger">{errors.portfolioId}</p>}
            </div>
          )}
          {wantsInvestor && !v.portfolioId && (
            <div className="grid gap-1.5">
              <Label htmlFor="sc-inv">Investor (optional)</Label>
              <select id="sc-inv" value={v.investorId} onChange={(e) => set('investorId', e.target.value)} className={cn(inputBase, 'h-10')}>
                <option value="">All investors</option>
                {(options.data?.investors ?? []).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.ref})
                  </option>
                ))}
              </select>
            </div>
          )}
          <label className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-2">
            <input type="checkbox" checked={v.isActive} onChange={(e) => set('isActive', e.target.checked)} className="size-4 accent-[#245cff]" />
            Active (a paused schedule never runs by itself)
          </label>
          {errors._ && <p className="text-[12px] font-medium text-danger">{errors._}</p>}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {editing ? 'Save changes' : 'Create schedule'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
