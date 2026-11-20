'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { OPS_PRIORITIES, OPS_PRIORITY_LABELS, SETTING_DEFINITIONS, formatDateTime, type OpsPriority } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { Input, Label } from '@/components/ui/input';
import { OsButton, OsCard, OsCardBody, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { SETTINGS_KEY, type SettingRow } from './settings-forms';

type Sla = Record<OpsPriority, number>;
const def = SETTING_DEFINITIONS['servicedesk.sla'];

/** Service desk response targets: hours the team has to answer an investor request, by priority. Saved with PUT /settings/servicedesk.sla. */
export function SlaCard({ row }: { row: SettingRow<Sla> | undefined }) {
  const qc = useQueryClient();
  const current = (row?.value ?? def.defaults) as Sla;
  const [draft, setDraft] = React.useState<Record<OpsPriority, string>>(() => Object.fromEntries(OPS_PRIORITIES.map((p) => [p, String(current[p])])) as Record<OpsPriority, string>);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  // follow the saved value when it arrives or changes
  const signature = JSON.stringify(current);
  React.useEffect(() => {
    setDraft(Object.fromEntries(OPS_PRIORITIES.map((p) => [p, String(current[p])])) as Record<OpsPriority, string>);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const dirty = OPS_PRIORITIES.some((p) => draft[p] !== String(current[p]));

  const save = useMutation({
    mutationFn: (value: Sla) => api(`/settings/servicedesk.sla`, { method: 'PUT', body: { value } }),
    onSuccess: () => {
      toast.success('Response targets saved', { description: 'New requests use these targets. A request picks up a new target when its priority is changed.' });
      setError(null);
      setFieldErrors({});
      void qc.invalidateQueries({ queryKey: SETTINGS_KEY });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.errors) setFieldErrors(e.errors);
      setError(e instanceof ApiError ? e.message : 'The setting could not be saved. Check your connection and try again.');
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = def.schema.safeParse(Object.fromEntries(OPS_PRIORITIES.map((p) => [p, Number(draft[p])])));
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? '_')] ??= 'Enter whole hours between 1 and 720';
      setFieldErrors(next);
      return setError('Check the highlighted targets.');
    }
    setError(null);
    setFieldErrors({});
    save.mutate(parsed.data as Sla);
  };

  return (
    <OsCard>
      <OsCardHeader eyebrow="Service desk" title="Response targets (hours)" description="How long the team has to answer an investor request, by priority. The clock starts when the request is opened and stops at the first reply the investor can see." />
      <OsCardBody>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
            {OPS_PRIORITIES.map((p) => (
              <div key={p} className="grid gap-1.5">
                <Label htmlFor={`sla-${p}`}>{OPS_PRIORITY_LABELS[p]}</Label>
                <Input id={`sla-${p}`} inputMode="numeric" value={draft[p]} onChange={(e) => setDraft((d) => ({ ...d, [p]: e.target.value.replace(/[^\d]/g, '') }))} aria-invalid={!!fieldErrors[p]} />
                {fieldErrors[p] && <p className="text-[12px] text-danger">{fieldErrors[p]}</p>}
              </div>
            ))}
          </div>
          {error && <p className="text-[12.5px] font-medium text-danger">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-[12.5px] text-muted-foreground">
              {row?.isDefault ? <StatusChip tone="grey">Default values</StatusChip> : row?.updatedAt ? `Last changed ${formatDateTime(row.updatedAt)}${row.updatedBy ? ` by ${row.updatedBy}` : ''}` : null}
            </div>
            <div className="flex gap-2">
              <OsButton type="button" disabled={!dirty && !row} onClick={() => setDraft(Object.fromEntries(OPS_PRIORITIES.map((p) => [p, String(def.defaults[p])])) as Record<OpsPriority, string>)}>
                Restore defaults
              </OsButton>
              <OsButton type="submit" tone="primary" disabled={!dirty} loading={save.isPending}>
                Save targets
              </OsButton>
            </div>
          </div>
        </form>
      </OsCardBody>
    </OsCard>
  );
}
