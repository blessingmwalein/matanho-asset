'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { OPS_CATEGORIES, OPS_CATEGORY_LABELS, OPS_PRIORITIES, OPS_PRIORITY_LABELS, OPS_TASK_STATUS_LABELS, createTaskSchema, updateTaskSchema, type OpsCategory, type OpsPriority } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { DateField, FormSection, FullWidth, SelectField, TextField, TextareaField } from '@/components/form/fields';
import { ErrorBanner, OPS_KEYS, invalidateOps, useStaff } from './ops-shared';
import type { OpsTask, TaskList } from './types';

const NONE = 'none';

interface Values {
  title: string;
  description: string;
  category: OpsCategory;
  priority: OpsPriority;
  dueAt: string;
  ownerId: string;
  dependsOnId: string;
}

const blank = (): Values => ({ title: '', description: '', category: 'OTHER', priority: 'NORMAL', dueAt: '', ownerId: NONE, dependsOnId: NONE });
const fromTask = (t: OpsTask): Values => ({ title: t.title, description: t.description ?? '', category: t.category, priority: t.priority, dueAt: t.dueAt ?? '', ownerId: t.ownerId ?? NONE, dependsOnId: t.dependsOn?.id ?? NONE });

/** Create a manual operations task, or edit an open one. Generated tasks can be re-assigned, re-prioritised and re-dated here too. */
export function TaskFormDialog({ open, onOpenChange, task }: { open: boolean; onOpenChange: (o: boolean) => void; task?: OpsTask | null }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const staff = useStaff('/operations/owners', open);
  // open tasks a new task could depend on
  const candidates = useQuery({ queryKey: [...OPS_KEYS.tasks, 'candidates'], queryFn: () => api<TaskList>('/operations/tasks', { query: { status: 'OPEN,IN_PROGRESS,BLOCKED' } }), enabled: open, staleTime: 30_000 }).data?.data ?? [];
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<Values>({ defaultValues: blank() });
  const editing = !!task;

  React.useEffect(() => {
    if (!open) return;
    form.reset(task ? fromTask(task) : blank());
    setServerError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);

  const save = useMutation({
    mutationFn: (body: unknown) => (task ? api<OpsTask>(`/operations/tasks/${task.id}`, { method: 'PATCH', body }) : api<OpsTask>('/operations/tasks', { method: 'POST', body, idempotencyKey: key.get() })),
    onSuccess: (t) => {
      toast.success(editing ? `${t.ref} updated` : `${t.ref} created`, { description: editing ? undefined : 'It is on the board now. Start it when you pick it up.' });
      key.reset();
      invalidateOps(qc);
      onOpenChange(false);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The task could not be saved. Try again.';
      const mapped = applyFieldErrors(err, ((name: string, e: { type: string; message: string }) => form.setError(name as never, e)) as never);
      setServerError(msg);
      if (!mapped) toast.error(msg);
    },
  });

  const onSubmit = (v: Values) => {
    setServerError(null);
    const common = { title: v.title, description: v.description.trim() || undefined, category: v.category, priority: v.priority };
    const parsed = editing
      ? updateTaskSchema.safeParse({ ...common, description: v.description.trim(), dueAt: v.dueAt || null, ownerId: v.ownerId === NONE ? null : v.ownerId, dependsOnId: v.dependsOnId === NONE ? null : v.dependsOnId })
      : createTaskSchema.safeParse({ ...common, dueAt: v.dueAt || undefined, ownerId: v.ownerId === NONE ? undefined : v.ownerId, dependsOnId: v.dependsOnId === NONE ? undefined : v.dependsOnId });
    if (!parsed.success) {
      const seen = new Set<string>();
      for (const i of parsed.error.issues) {
        const p = String(i.path[0] ?? '');
        if (p && !seen.has(p)) {
          seen.add(p);
          form.setError(p as never, { type: 'validate', message: i.message });
        }
      }
      return;
    }
    save.mutate(parsed.data);
  };

  const owners = [{ value: NONE, label: 'Unassigned' }, ...(staff.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.role ?? undefined }))];
  const deps = [
    { value: NONE, label: 'No dependency' },
    ...candidates.filter((c) => c.id !== task?.id && c.status !== 'DONE' && c.status !== 'CANCELLED').map((c) => ({ value: c.id, label: `${c.ref} · ${c.title.length > 56 ? `${c.title.slice(0, 55)}…` : c.title}` })),
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={editing ? `Edit ${task.ref}` : 'New operations task'}
        description={editing ? 'Changes are recorded in the audit trail. Status changes use the row actions (start, block, complete, cancel).' : 'A manual task for work that is not raised automatically. A task cannot be completed while the task it depends on is not done.'}
        size="lg"
      >
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            <FormSection columns={2}>
              <FullWidth>
                <TextField<Values> name="title" label="Task" required placeholder="e.g. Chase broker confirmation for DLTA.ZW trades" />
              </FullWidth>
              <SelectField<Values> name="category" label="Category" required options={OPS_CATEGORIES.map((c) => ({ value: c, label: OPS_CATEGORY_LABELS[c] }))} />
              <SelectField<Values> name="priority" label="Priority" required options={OPS_PRIORITIES.map((p) => ({ value: p, label: OPS_PRIORITY_LABELS[p] }))} />
              <DateField<Values> name="dueAt" label="Due date" optional fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 3} />
              <SelectField<Values> name="ownerId" label="Owner" optional options={owners} placeholder={staff.isLoading ? 'Loading staff…' : 'Unassigned'} />
              <FullWidth>
                <SelectField<Values> name="dependsOnId" label="Depends on" optional options={deps} help="This task cannot be completed until that task is done." />
              </FullWidth>
              <FullWidth>
                <TextareaField<Values> name="description" label="Notes" optional rows={3} placeholder="What needs doing, and any context the next person needs" />
              </FullWidth>
            </FormSection>
            {serverError && (
              <div className="mt-4">
                <ErrorBanner message={serverError} />
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={save.isPending}>
                {editing ? 'Save changes' : 'Create task'}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

/** Block a task with a reason (kept on the task and in the audit trail). */
export function BlockTaskDialog({ task, onClose }: { task: OpsTask | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = React.useState('');
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setReason('');
    setFieldError(null);
    setError(null);
  }, [task?.id]);
  const block = useMutation({
    mutationFn: () => api<OpsTask>(`/operations/tasks/${task!.id}/block`, { method: 'POST', body: { reason: reason.trim() } }),
    onSuccess: (t) => {
      toast.success(`${t.ref} is blocked`, { description: 'It stays on the board with the reason until someone resumes it.' });
      invalidateOps(qc);
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'The task could not be blocked. Try again.'),
  });
  if (!task) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Block ${task.ref}`} description={`Say what ${task.status === 'IN_PROGRESS' ? 'is stopping' : 'would stop'} this task. The reason is shown on the board.`} size="md">
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length < 3) return setFieldError('A reason is required');
            setFieldError(null);
            block.mutate();
          }}
          className="grid gap-3"
        >
          <div className="rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
            <div className="font-semibold">{task.title}</div>
            <div className="text-muted-foreground">{OPS_TASK_STATUS_LABELS[task.status]}</div>
          </div>
          <label className="grid gap-1.5 text-[11.5px] font-semibold text-ink-2">
            <span>
              Reason<span className="ml-0.5 text-danger">*</span>
            </span>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} aria-invalid={!!fieldError} />
            {fieldError && (
              <span role="alert" className="text-[11px] font-medium text-danger">
                {fieldError}
              </span>
            )}
          </label>
          {error && <ErrorBanner message={error} />}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={block.isPending}>
              Block task
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
