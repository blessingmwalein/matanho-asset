'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CASE_SEVERITIES, CASE_SEVERITY_LABELS, CASE_STATUS_LABELS, CASE_TYPES, CASE_TYPE_LABELS, closeCaseSchema, createCaseSchema, updateCaseSchema, type CaseSeverity, type CaseType } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { DateField, FormSection, FullWidth, SelectField, TextField, TextareaField } from '@/components/form/fields';
import { ErrorBanner, useStaff } from '@/components/features/operations/ops-shared';
import { RISK_KEY } from './types';
import { CASES_KEY, type ComplianceCaseRow } from './cases-types';

const NONE = 'none';

/** After any change to a case: refresh the case list, the risk page (queue and counts) and the dashboard. */
function useRefresh() {
  const qc = useQueryClient();
  return () => {
    for (const k of [CASES_KEY, RISK_KEY, ['insights', 'dashboard'], ['dashboard']]) void qc.invalidateQueries({ queryKey: k });
  };
}

/* ═══ Open a case ═════════════════════════════════════════════════════════════ */
interface CreateValues {
  type: CaseType;
  severity: CaseSeverity;
  subject: string;
  detail: string;
  ownerId: string;
  dueAt: string;
}
const blank = (): CreateValues => ({ type: 'OTHER', severity: 'MEDIUM', subject: '', detail: '', ownerId: NONE, dueAt: '' });

export function CaseFormDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const key = useIdempotencyKey();
  const staff = useStaff('/cases/owners', open);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<CreateValues>({ defaultValues: blank() });
  React.useEffect(() => {
    if (!open) return;
    form.reset(blank());
    setServerError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const save = useMutation({
    mutationFn: (body: unknown) => api<ComplianceCaseRow>('/cases', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (c) => {
      toast.success(`${c.ref} opened`, { description: c.severity === 'HIGH' || c.severity === 'CRITICAL' ? 'Staff were notified.' : 'It is in the case list now.' });
      key.reset();
      refresh();
      onOpenChange(false);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The case could not be saved. Try again.';
      const mapped = applyFieldErrors(err, ((name: string, e: { type: string; message: string }) => form.setError(name as never, e)) as never);
      setServerError(msg);
      if (!mapped) toast.error(msg);
    },
  });

  const onSubmit = (v: CreateValues) => {
    setServerError(null);
    const parsed = createCaseSchema.safeParse({ type: v.type, severity: v.severity, subject: v.subject, detail: v.detail.trim() || undefined, ownerId: v.ownerId === NONE ? undefined : v.ownerId, dueAt: v.dueAt || undefined });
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Open a compliance case" description="Record something that needs a compliance decision. Limit breaches and overdue KYC reviews open their own cases automatically." size="lg">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            <FormSection columns={2}>
              <FullWidth>
                <TextField<CreateValues> name="subject" label="Subject" required placeholder="e.g. Source-of-funds review for a large cash-in" />
              </FullWidth>
              <SelectField<CreateValues> name="type" label="Type" required options={CASE_TYPES.map((t) => ({ value: t, label: CASE_TYPE_LABELS[t] }))} />
              <SelectField<CreateValues> name="severity" label="Severity" required options={CASE_SEVERITIES.map((s) => ({ value: s, label: CASE_SEVERITY_LABELS[s] }))} help="High and critical cases notify staff." />
              <SelectField<CreateValues> name="ownerId" label="Owner" optional options={owners} placeholder={staff.isLoading ? 'Loading staff…' : 'Unassigned'} />
              <DateField<CreateValues> name="dueAt" label="Due date" optional fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 3} />
              <FullWidth>
                <TextareaField<CreateValues> name="detail" label="Detail" optional rows={3} placeholder="What happened, what evidence exists, what is needed to close it" />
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
                Open case
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

/* ═══ Update a case ═══════════════════════════════════════════════════════════ */
interface UpdateValues {
  status: 'OPEN' | 'IN_REVIEW' | 'ESCALATED';
  severity: CaseSeverity;
  ownerId: string;
  dueAt: string;
  note: string;
}

export function CaseUpdateDialog({ row, onClose }: { row: ComplianceCaseRow | null; onClose: () => void }) {
  const refresh = useRefresh();
  const staff = useStaff('/cases/owners', !!row);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<UpdateValues>({ defaultValues: { status: 'OPEN', severity: 'MEDIUM', ownerId: NONE, dueAt: '', note: '' } });
  React.useEffect(() => {
    if (!row) return;
    form.reset({ status: row.status === 'CLOSED' ? 'OPEN' : row.status, severity: row.severity, ownerId: row.ownerId ?? NONE, dueAt: row.dueAt ?? '', note: '' });
    setServerError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.id]);

  const save = useMutation({
    mutationFn: (body: unknown) => api<ComplianceCaseRow>(`/cases/${row!.id}`, { method: 'PATCH', body }),
    onSuccess: (c) => {
      toast.success(`${c.ref} updated`, { description: c.status === 'ESCALATED' && row?.status !== 'ESCALATED' ? 'Staff were notified of the escalation.' : undefined });
      refresh();
      onClose();
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The case could not be updated. Try again.';
      const mapped = applyFieldErrors(err, ((name: string, e: { type: string; message: string }) => form.setError(name as never, e)) as never);
      setServerError(msg);
      if (!mapped) toast.error(msg);
    },
  });

  const onSubmit = (v: UpdateValues) => {
    setServerError(null);
    const parsed = updateCaseSchema.safeParse({ status: v.status, severity: v.severity, ownerId: v.ownerId === NONE ? null : v.ownerId, dueAt: v.dueAt || null, note: v.note.trim() || undefined });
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

  if (!row) return null;
  const owners = [{ value: NONE, label: 'Unassigned' }, ...(staff.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.role ?? undefined }))];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Update ${row.ref}`} description="Move the case along, change who owns it, or add a note. Notes are added to the case detail with your name and the date. To finish the case, close it with a resolution." size="lg">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            <div className="mb-4 rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
              <div className="font-semibold">{row.subject}</div>
              <div className="text-muted-foreground">
                {row.typeLabel} · currently {CASE_STATUS_LABELS[row.status].toLowerCase()}
              </div>
            </div>
            <FormSection columns={2}>
              <SelectField<UpdateValues> name="status" label="Status" required options={(['OPEN', 'IN_REVIEW', 'ESCALATED'] as const).map((s) => ({ value: s, label: CASE_STATUS_LABELS[s] }))} help="Escalating notifies staff." />
              <SelectField<UpdateValues> name="severity" label="Severity" required options={CASE_SEVERITIES.map((s) => ({ value: s, label: CASE_SEVERITY_LABELS[s] }))} />
              <SelectField<UpdateValues> name="ownerId" label="Owner" optional options={owners} placeholder={staff.isLoading ? 'Loading staff…' : 'Unassigned'} />
              <DateField<UpdateValues> name="dueAt" label="Due date" optional fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 3} />
              <FullWidth>
                <TextareaField<UpdateValues> name="note" label="Note" optional rows={3} placeholder="What you found or decided" />
              </FullWidth>
            </FormSection>
            {serverError && (
              <div className="mt-4">
                <ErrorBanner message={serverError} />
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={save.isPending}>
                Save changes
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

/* ═══ Close a case ════════════════════════════════════════════════════════════ */
export function CloseCaseDialog({ row, onClose }: { row: ComplianceCaseRow | null; onClose: () => void }) {
  const refresh = useRefresh();
  const [text, setText] = React.useState('');
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setText('');
    setFieldError(null);
    setError(null);
  }, [row?.id]);
  const close = useMutation({
    mutationFn: (body: unknown) => api<ComplianceCaseRow>(`/cases/${row!.id}/close`, { method: 'POST', body }),
    onSuccess: (c) => {
      toast.success(`${c.ref} closed`, { description: 'The resolution is kept on the case and in the audit trail.' });
      refresh();
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'The case could not be closed. Try again.'),
  });
  if (!row) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Close ${row.ref}`} description="Closing is final: a closed case cannot be changed. Say how it was resolved." size="md">
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setFieldError(null);
            const parsed = closeCaseSchema.safeParse({ resolution: text });
            if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'A resolution is required');
            close.mutate(parsed.data);
          }}
          className="grid gap-3"
        >
          <div className="rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
            <div className="font-semibold">{row.subject}</div>
            <div className="text-muted-foreground">
              {row.typeLabel} · {CASE_SEVERITY_LABELS[row.severity]}
            </div>
          </div>
          {row.auto && <p className="text-[12.5px] text-[#8c5a0b]">The platform opened this case from a live condition. If the condition is still there, closing it records your decision; the case will not be opened again for the same condition.</p>}
          <label className="grid gap-1.5 text-[11.5px] font-semibold text-ink-2">
            <span>
              Resolution<span className="ml-0.5 text-danger">*</span>
            </span>
            <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} aria-invalid={!!fieldError} />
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
            <Button type="submit" variant="primary" loading={close.isPending}>
              Close case
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
