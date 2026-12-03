'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Printer } from 'lucide-react';
import { formatCompactMoney, formatDateTime, formatPercent, P } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { StatusChip, type ChipTone } from '@/components/os/os-ui';
import type { IcPack, IcPackDetail } from './types';

const CLASSIFICATION_LABELS: Record<string, string> = { INTERNAL: 'Internal', CLIENT_CONFIDENTIAL: 'Client confidential', BOARD_CONFIDENTIAL: 'Board confidential' };
const STATUS_META: Record<string, { label: string; tone: ChipTone }> = {
  DRAFT: { label: 'Draft', tone: 'grey' },
  SUBMITTED: { label: 'Submitted', tone: 'amber' },
  APPROVED: { label: 'Approved', tone: 'blue' },
  PUBLISHED: { label: 'Published', tone: 'green' },
  REJECTED: { label: 'Rejected', tone: 'red' },
};
const ROUTE: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'DRAFT', label: 'Prepared' },
  { key: 'SUBMITTED', label: 'Review' },
  { key: 'APPROVED', label: 'Approve' },
  { key: 'PUBLISHED', label: 'Publish' },
];

function todayPeriod() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function IcPackWorkspace({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open) setSelectedId(null);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={selectedId ? 'Investment Committee pack' : 'IC packs'}
        description={selectedId ? 'Controlled report workspace: document sections, live data bindings and the approval route.' : 'Build, submit and publish Investment Committee reporting packs.'}
        size="xl"
      >
        {selectedId ? <PackEditor id={selectedId} onBack={() => setSelectedId(null)} /> : <PackList onOpen={setSelectedId} />}
      </DialogContent>
    </Dialog>
  );
}

/* ── list ──────────────────────────────────────────────────────────────────── */
function PackList({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [creating, setCreating] = React.useState(false);
  const [period, setPeriod] = React.useState(todayPeriod());
  const list = useQuery({ queryKey: ['research', 'ic-packs'], queryFn: () => api<{ data: IcPack[]; meta: { total: number } }>('/research/ic-packs') });

  const create = useMutation({
    mutationFn: () => api<IcPackDetail>('/research/ic-packs', { method: 'POST', body: { reportingPeriod: period } }),
    onSuccess: (pack) => {
      toast.success('IC pack created');
      void qc.invalidateQueries({ queryKey: ['research', 'ic-packs'] });
      setCreating(false);
      onOpen(pack.id);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not create the pack'),
  });

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <div className="text-[13px] text-[#6d7a8f]">{list.data ? `${list.data.meta.total} pack${list.data.meta.total === 1 ? '' : 's'}` : ' '}</div>
        {!creating && (
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            + New IC pack
          </Button>
        )}
      </div>

      {creating && (
        <div className="mt-3 flex flex-wrap items-end gap-3 rounded-[10px] border border-[#e8edf5] bg-[#fbfdff] p-3">
          <label className="block">
            <span className="mb-1 block text-[12px] font-bold text-[#4a5568]">Reporting period</span>
            <input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="YYYY-MM" className="h-[38px] w-[140px] rounded-[8px] border border-[#dde4ed] bg-white px-2.5 text-[13.5px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
          </label>
          <Button variant="secondary" size="sm" onClick={() => setCreating(false)}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={!/^\d{4}-\d{2}$/.test(period)} loading={create.isPending} onClick={() => create.mutate()}>
            Create
          </Button>
        </div>
      )}

      <div className="mt-4 rounded-[12px] border border-[#e5ebf3]">
        {list.isLoading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-[52px] w-full" />
            ))}
          </div>
        ) : list.error ? (
          <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
        ) : !list.data?.data.length ? (
          <EmptyState title="No IC packs yet" description="Create one to start assembling the next Investment Committee report." className="py-10" />
        ) : (
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-[#edf1f7] text-left text-[#6a7890]">
                <th className="px-4 py-2 font-bold">Ref</th>
                <th className="px-4 py-2 font-bold">Title</th>
                <th className="px-4 py-2 font-bold">Period</th>
                <th className="px-4 py-2 font-bold">Status</th>
                <th className="px-4 py-2 font-bold">Updated</th>
              </tr>
            </thead>
            <tbody>
              {list.data.data.map((p) => {
                const meta = STATUS_META[p.status] ?? STATUS_META.DRAFT!;
                return (
                  <tr key={p.id} onClick={() => onOpen(p.id)} className="cursor-pointer border-b border-[#f0f3f8] last:border-b-0 hover:bg-[#f8fafe]">
                    <td className="num px-4 py-2.5 font-bold">{p.ref}</td>
                    <td className="px-4 py-2.5">{p.title}</td>
                    <td className="num px-4 py-2.5">{p.reportingPeriod}</td>
                    <td className="px-4 py-2.5">
                      <StatusChip tone={meta.tone}>{meta.label}</StatusChip>
                    </td>
                    <td className="px-4 py-2.5 text-[#6d7a8f]">{formatDateTime(p.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/* ── editor ────────────────────────────────────────────────────────────────── */
function PackEditor({ id, onBack }: { id: string; onBack: () => void }) {
  const can = useCan();
  const canManage = can(P.RESEARCH_MANAGE);
  const canApprove = can(P.RESEARCH_APPROVE);
  const qc = useQueryClient();
  const pack = useQuery({ queryKey: ['research', 'ic-packs', id], queryFn: () => api<IcPackDetail>(`/research/ic-packs/${id}`) });
  const [sectionId, setSectionId] = React.useState<string>('cover');
  const [sections, setSections] = React.useState<Record<string, string>>({});
  const [decisionNote, setDecisionNote] = React.useState('');

  React.useEffect(() => {
    if (pack.data) {
      setSections(pack.data.sections);
      setSectionId((cur) => (pack.data!.outline.some((o) => o.id === cur) ? cur : (pack.data!.outline[0]?.id ?? 'cover')));
    }
  }, [pack.data]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['research', 'ic-packs'] });
    void qc.invalidateQueries({ queryKey: ['research', 'ic-packs', id] });
  };
  const err = (e: unknown, fallback: string) => toast.error(e instanceof ApiError ? e.message : fallback);

  const saveDraft = useMutation({
    mutationFn: () => api(`/research/ic-packs/${id}`, { method: 'PUT', body: { sections } }),
    onSuccess: () => {
      toast.success('Draft saved');
      invalidate();
    },
    onError: (e) => err(e, 'Could not save the draft'),
  });
  const submit = useMutation({
    mutationFn: () => api(`/research/ic-packs/${id}/submit`, { method: 'POST' }),
    onSuccess: () => {
      toast.success(pack.data && pack.data.status === 'REJECTED' ? `Resubmitted for approval as version ${pack.data.version + 1}` : 'Submitted for approval');
      invalidate();
    },
    onError: (e) => err(e, 'Could not submit the pack'),
  });
  const decide = useMutation({
    mutationFn: (approve: boolean) => api(`/research/ic-packs/${id}/${approve ? 'approve' : 'reject'}`, { method: 'POST', body: { note: decisionNote.trim() || undefined } }),
    onSuccess: (_d, approve) => {
      toast.success(approve ? 'Pack approved' : 'Pack rejected');
      setDecisionNote('');
      invalidate();
    },
    onError: (e) => err(e, 'Could not record the decision'),
  });
  const publish = useMutation({
    mutationFn: () => api(`/research/ic-packs/${id}/publish`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Pack published to Client Services');
      invalidate();
    },
    onError: (e) => err(e, 'Could not publish the pack'),
  });

  if (pack.isLoading) return <Skeleton className="h-[420px] w-full" />;
  if (pack.error || !pack.data) return <ErrorState message={pack.error ? (pack.error as Error).message : 'Pack not found'} onRetry={() => pack.refetch()} />;
  const data = pack.data;
  const meta = STATUS_META[data.status] ?? STATUS_META.DRAFT!;
  // a rejected pack is revised in place and resubmitted as the next version (the API bumps the version on every re-submission)
  const rejected = data.status === 'REJECTED';
  const editable = (data.status === 'DRAFT' || rejected) && canManage;
  const dirty = Object.keys(sections).some((k) => sections[k] !== data.sections[k]);
  const routeIdx = ROUTE.findIndex((r) => r.key === data.status);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-[13px] font-bold text-[#245cff] hover:underline">
          <ArrowLeft className="size-4" /> All IC packs
        </button>
        <div className="flex items-center gap-2">
          <StatusChip tone={meta.tone}>{meta.label}</StatusChip>
          <span className="text-[12.5px] text-[#8a98aa]">v{data.version}</span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[10px] border border-[#e8edf5] bg-[#fbfdff] px-4 py-3 text-[13px]">
        <div>
          <span className="font-bold">{data.ref}</span> · {data.title}
        </div>
        <div className="text-[#6d7a8f]">
          Period <b className="text-foreground">{data.reportingPeriod}</b>
        </div>
        <div className="text-[#6d7a8f]">
          Currency <b className="text-foreground">{data.currency}</b>
        </div>
        <div className="text-[#6d7a8f]">
          Classification <b className="text-foreground">{CLASSIFICATION_LABELS[data.classification] ?? data.classification}</b>
        </div>
      </div>

      {rejected && (
        <p className="mt-3 rounded-[10px] border border-[#f2cad0] bg-[#fff8f8] px-4 py-2.5 text-[12.5px] text-[#4a5568]">
          This pack was rejected{data.decisionNote ? `: "${data.decisionNote}"` : '.'} {canManage ? `Revise the sections and resubmit: it goes back to the approver as version ${data.version + 1}.` : 'The pack owner revises it and resubmits it as the next version.'}
        </p>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-[180px_minmax(0,1fr)_260px]">
        <nav className="space-y-1">
          {data.outline.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => setSectionId(o.id)}
              className={cn('block w-full rounded-[8px] px-3 py-2 text-left text-[13px] font-semibold transition-colors', o.id === sectionId ? 'bg-[#eef3ff] text-[#2052dc]' : 'text-[#4a5568] hover:bg-[#f4f6fa]')}
            >
              {o.label}
              {(sections[o.id] ?? '').trim().length > 0 && <span className="ml-1.5 inline-block size-1.5 rounded-full bg-success align-middle" aria-hidden />}
            </button>
          ))}
        </nav>

        <div className="rounded-[10px] border border-[#e8edf5]">
          <div className="border-b border-[#eceff4] px-3.5 py-2.5 text-[13px] font-extrabold">{data.outline.find((o) => o.id === sectionId)?.label}</div>
          <textarea
            value={sections[sectionId] ?? ''}
            disabled={!editable}
            onChange={(e) => setSections((s) => ({ ...s, [sectionId]: e.target.value }))}
            placeholder="Write this section's narrative…"
            rows={14}
            className="w-full resize-none rounded-b-[10px] border-0 p-3.5 text-[13.5px] leading-relaxed outline-none disabled:bg-[#f7f9fc]"
          />
        </div>

        <div className="space-y-3.5">
          <div className="rounded-[10px] border border-[#e8edf5] p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">Live data bindings</div>
            <dl className="mt-2 space-y-1.5 text-[12.5px]">
              <Binding label="AUM" value={formatCompactMoney(data.liveData.aum, data.currency)} />
              <Binding label="YTD return" value={data.liveData.ytdReturnPct !== null ? formatPercent(data.liveData.ytdReturnPct, 1, { signed: true }) : '—'} />
              <Binding label="Benchmark" value={data.liveData.benchmarkPct !== null ? formatPercent(data.liveData.benchmarkPct, 1, { signed: true }) : '—'} />
              <Binding label="Cash" value={`${formatCompactMoney(data.liveData.cash, data.currency)} (${data.liveData.cashPct.toFixed(1)}%)`} />
              <Binding label="Active breaches" value={String(data.liveData.activeBreaches)} alert={data.liveData.activeBreaches > 0} />
            </dl>
          </div>

          <div className="rounded-[10px] border border-[#e8edf5] p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">Decision agenda</div>
            {data.agenda.length === 0 ? (
              <p className="mt-2 text-[12px] text-[#8a98aa]">No pending orders captured at draft time.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {data.agenda.map((a, i) => (
                  <li key={i} className="text-[12.5px]">
                    <div className="font-bold">{a.proposal}</div>
                    <div className="text-[#6d7a8f]">
                      {a.amount} · {a.portfolioImpact}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-[10px] border border-[#e8edf5] p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">Approval route</div>
            <ol className="mt-2.5 space-y-2.5">
              {ROUTE.map((r, i) => (
                <li key={r.key} className="flex items-center gap-2 text-[12.5px]">
                  <span className={cn('grid size-5 shrink-0 place-items-center rounded-full border text-[10px] font-extrabold', data.status === 'REJECTED' && i === routeIdx + 1 ? 'border-[#f2b8c2] bg-[#fff0f2] text-[#b32b43]' : i <= routeIdx ? 'border-[#2052dc] bg-[#2052dc] text-white' : 'border-[#dbe2ec] text-[#8a98aa]')}>
                    {i <= routeIdx ? '✓' : i + 1}
                  </span>
                  <span className={i <= routeIdx ? 'font-semibold' : 'text-[#8a98aa]'}>{r.label}</span>
                </li>
              ))}
            </ol>
            {data.submittedAt && <p className="mt-2 text-[11.5px] text-[#8a98aa]">Submitted {formatDateTime(data.submittedAt)}</p>}
            {data.decidedAt && <p className="text-[11.5px] text-[#8a98aa]">{data.status === 'REJECTED' ? 'Rejected' : 'Decided'} {formatDateTime(data.decidedAt)}</p>}
            {data.decisionNote && <p className="mt-1 rounded-[8px] bg-[#f7f9fc] p-2 text-[12px] italic text-[#4a5568]">&ldquo;{data.decisionNote}&rdquo;</p>}
          </div>
        </div>
      </div>

      {data.status === 'SUBMITTED' && canApprove && (
        <label className="mt-4 block">
          <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Decision note (optional)</span>
          <textarea value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} rows={2} className="w-full resize-none rounded-[10px] border border-[#dde4ed] bg-white p-2.5 text-[13px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
        </label>
      )}

      <DialogFooter>
        <Button variant="secondary" onClick={() => window.print()}>
          <Printer /> Print / PDF
        </Button>
        {editable && (
          <Button variant="secondary" disabled={!dirty} loading={saveDraft.isPending} onClick={() => saveDraft.mutate()}>
            {rejected ? 'Save revision' : 'Save draft'}
          </Button>
        )}
        {(data.status === 'DRAFT' || rejected) && canManage && (
          <Button variant="primary" disabled={dirty} loading={submit.isPending} onClick={() => submit.mutate()} title={dirty ? 'Save your changes first' : undefined}>
            {rejected ? `Resubmit as version ${data.version + 1}` : 'Submit for approval'}
          </Button>
        )}
        {data.status === 'SUBMITTED' && canApprove && (
          <>
            <Button variant="destructive" loading={decide.isPending} onClick={() => decide.mutate(false)}>
              Reject
            </Button>
            <Button variant="primary" loading={decide.isPending} onClick={() => decide.mutate(true)}>
              Approve
            </Button>
          </>
        )}
        {data.status === 'APPROVED' && canManage && (
          <Button variant="primary" loading={publish.isPending} onClick={() => publish.mutate()}>
            Publish
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}

function Binding({ label, value, alert }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-[#6d7a8f]">{label}</dt>
      <dd className={cn('num font-bold', alert && 'text-danger')}>{value}</dd>
    </div>
  );
}
