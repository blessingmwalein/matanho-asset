'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { CircleAlert, Trash2 } from 'lucide-react';
import { saveStressScenarioSchema, type StressParams } from '@nexus/shared';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/input';
import { StatusChip } from '@/components/os/os-ui';
import { paramsSummary, useDeleteSharedScenario, useSaveSharedScenario, useSharedScenarios, useStressRuns, type SharedScenario } from './stress-data';
import { fmtSignedPct, fmtX } from './types';

const failMessage = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server. Try again.');
const STATE_CHIP = { Within: 'green', Review: 'amber', Breach: 'red' } as const;
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Harare' });

/** Scenarios saved for everyone on the desk. Load into the lab, run and store, or (risk.manage) delete. */
export function SharedScenarios({ canManage, onLoad, onRun, runningId }: { canManage: boolean; onLoad: (p: StressParams) => void; onRun: (s: SharedScenario) => void; runningId: string | null }) {
  const q = useSharedScenarios();
  const del = useDeleteSharedScenario();
  const [confirm, setConfirm] = React.useState<SharedScenario | null>(null);
  const rows = q.data ?? [];
  if (q.isError) return <p className="mt-4 text-[12.5px] text-[#6d7a8f]">Shared scenarios could not be loaded. Try reloading the page.</p>;
  if (!rows.length && !canManage) return null;

  return (
    <div className="mt-4 rounded-[12px] border border-[#e1e7f0]">
      <div className="flex items-center justify-between border-b border-[#eceff4] px-4 py-2.5">
        <span className="os-label">Shared scenarios</span>
        <span className="text-[12px] text-[#6d7a8f]">Saved for everyone{canManage ? '' : ' · saving and running need the risk management permission'}</span>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-[#6d7a8f]">{q.isLoading ? 'Loading shared scenarios…' : 'No shared scenarios yet. Set the shocks above and choose "Save as shared" to create the first one.'}</p>
      ) : (
        <ul className="divide-y divide-[#eceff4]">
          {rows.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
              <div className="min-w-0">
                <div className="truncate font-bold">{s.name}</div>
                <div className="num text-[12px] text-[#6d7a8f]">
                  {paramsSummary(s.params)}
                  {s.createdBy ? ` · ${s.createdBy}` : ''} · {s.runCount} run{s.runCount === 1 ? '' : 's'}
                </div>
                {s.description && <div className="mt-0.5 text-[12px] text-[#5a677c]">{s.description}</div>}
              </div>
              <div className="flex items-center gap-1">
                <Button variant="secondary" size="sm" onClick={() => onLoad(s.params)}>
                  Load
                </Button>
                {canManage && (
                  <Button variant="secondary" size="sm" onClick={() => onRun(s)} loading={runningId === s.id}>
                    Run &amp; store
                  </Button>
                )}
                {canManage && (
                  <button type="button" aria-label={`Delete ${s.name}`} onClick={() => setConfirm(s)} className="grid size-8 place-items-center rounded-md text-[#6d7a8f] hover:bg-[#f4f6fa] hover:text-danger">
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete shared scenario"
        description={confirm ? `"${confirm.name}" is removed for everyone. Runs already stored from it are kept in the history.` : undefined}
        confirmLabel="Delete scenario"
        tone="destructive"
        loading={del.isPending}
        onConfirm={() => {
          if (!confirm) return;
          del.mutate(confirm.id, {
            onSuccess: () => {
              toast.success(`Deleted "${confirm.name}"`);
              setConfirm(null);
            },
            onError: (e) => toast.error(failMessage(e)),
          });
        }}
      />
    </div>
  );
}

/** Name and describe the current shocks, then save them for everyone (409 when the name is taken, shown verbatim). */
export function SaveSharedDialog({ open, onOpenChange, params }: { open: boolean; onOpenChange: (o: boolean) => void; params: StressParams }) {
  const save = useSaveSharedScenario();
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [fields, setFields] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!open) return;
    setName('');
    setDescription('');
    setError(null);
    setFields({});
  }, [open]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = saveStressScenarioSchema.safeParse({ name, description: description.trim() || undefined, params });
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0] ?? 'name')] ??= i.message;
      setFields(fe);
      return;
    }
    setFields({});
    save.mutate(parsed.data, {
      onSuccess: (s) => {
        toast.success(`"${s.name}" saved for everyone`, { description: 'It now appears under Shared scenarios on the Risk page for every user.' });
        onOpenChange(false);
      },
      onError: (err) => {
        setError(failMessage(err));
        if (err instanceof ApiError && err.errors) setFields(err.errors);
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Save as shared scenario" description="Shared scenarios are visible to everyone with risk access. Your own saved scenarios stay private to you." size="md">
        <form onSubmit={submit} noValidate className="grid gap-3">
          <div className="rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
            <div className="font-semibold">Shocks to save</div>
            <div className="num text-muted-foreground">{paramsSummary(params)}</div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="shared-name">
              Name<span className="ml-0.5 text-danger">*</span>
            </Label>
            <Input id="shared-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-invalid={!!fields.name} placeholder="e.g. Local equity and FX shock" autoFocus />
            {fields.name && (
              <span role="alert" className="text-[11px] font-medium text-danger">
                {fields.name}
              </span>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="shared-desc">
              Description <em className="text-[10.5px] font-normal not-italic text-ink-3">optional</em>
            </Label>
            <Textarea id="shared-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} aria-invalid={!!fields.description} />
            {fields.description && (
              <span role="alert" className="text-[11px] font-medium text-danger">
                {fields.description}
              </span>
            )}
          </div>
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
              <CircleAlert className="mt-px size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              Save for everyone
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The latest stored runs (inputs and the results computed on the server at the time). */
export function StressRunHistory() {
  const q = useStressRuns(8);
  const rows = q.data ?? [];
  if (q.isError) return <p className="mt-4 text-[12.5px] text-[#6d7a8f]">Stress run history could not be loaded. Try reloading the page.</p>;
  return (
    <div className="mt-4 rounded-[12px] border border-[#e1e7f0]">
      <div className="flex items-center justify-between border-b border-[#eceff4] px-4 py-2.5">
        <span className="os-label">Stress run history</span>
        <span className="text-[12px] text-[#6d7a8f]">Stored on the server with their inputs · latest {rows.length || 8}</span>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-[#6d7a8f]">{q.isLoading ? 'Loading history…' : 'No runs stored yet. "Run & store" records the shocks, the exposures used and the result.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#fbfcfe] text-left">
                {['When', 'Run', 'Scope', 'Impact', 'Cover after', 'State', 'By'].map((h, i) => (
                  <th key={h} className={cn('h-9 px-4 text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#4a5568]', (i === 3 || i === 4) && 'text-right')}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-[#eceff2] align-top">
                  <td className="num whitespace-nowrap px-4 py-2.5 text-[12.5px]">{when(r.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    <div className="max-w-[240px] truncate font-bold" title={r.label}>
                      {r.label}
                    </div>
                    <div className="num text-[12px] text-[#6d7a8f]">{paramsSummary(r.params)}</div>
                  </td>
                  <td className="px-4 py-2.5">{r.portfolioRef ?? 'Whole book'}</td>
                  <td className="num px-4 py-2.5 text-right font-semibold">{fmtSignedPct(r.results.impactPct)}</td>
                  <td className="num px-4 py-2.5 text-right">{r.results.coverAfter >= 99 ? 'n/a' : fmtX(r.results.coverAfter)}</td>
                  <td className="px-4 py-2.5">
                    <StatusChip tone={STATE_CHIP[r.results.state] ?? 'grey'} className="h-[24px] px-2.5 text-[12px]">
                      {r.results.state}
                    </StatusChip>
                  </td>
                  <td className="px-4 py-2.5 text-[12.5px]">{r.runBy ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
