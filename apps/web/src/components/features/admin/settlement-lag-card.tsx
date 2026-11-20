'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ASSET_CLASSES, ASSET_CLASS_LABELS, SETTING_DEFINITIONS, formatDateTime, type AssetClass } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { Input, Label } from '@/components/ui/input';
import { OsButton, OsCard, OsCardBody, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { SETTINGS_KEY, type SettingRow } from './settings-forms';

type Lag = Record<AssetClass, number>;
const def = SETTING_DEFINITIONS['operations.settlementLag'];
const toDraft = (v: Lag) => Object.fromEntries(ASSET_CLASSES.map((a) => [a, String(v[a])])) as Record<AssetClass, string>;

/**
 * Settlement lag: business days between trade date and settlement date, by asset class. It is applied when a completed trade is
 * recorded (weekends skipped, public holidays are not modelled); trades already recorded keep the date they were given.
 * Saved with PUT /settings/operations.settlementLag.
 */
export function SettlementLagCard({ row }: { row: SettingRow<Lag> | undefined }) {
  const qc = useQueryClient();
  const current = (row?.value ?? def.defaults) as Lag;
  const [draft, setDraft] = React.useState<Record<AssetClass, string>>(() => toDraft(current));
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  // follow the saved value when it arrives or changes
  const signature = JSON.stringify(current);
  React.useEffect(() => {
    setDraft(toDraft(current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const dirty = ASSET_CLASSES.some((a) => draft[a] !== String(current[a]));

  const save = useMutation({
    mutationFn: (value: Lag) => api(`/settings/operations.settlementLag`, { method: 'PUT', body: { value } }),
    onSuccess: () => {
      toast.success('Settlement lag saved', { description: 'New trades use these lags. Settlements that already exist keep their date.' });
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
    const parsed = def.schema.safeParse(Object.fromEntries(ASSET_CLASSES.map((a) => [a, draft[a] === '' ? Number.NaN : Number(draft[a])])));
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? '_')] ??= i.message.includes('Too big') || i.message.toLowerCase().includes('<=') ? 'Too many days for this asset class' : 'Enter whole business days';
      setFieldErrors(next);
      return setError('Check the highlighted asset classes.');
    }
    setError(null);
    setFieldErrors({});
    save.mutate(parsed.data as Lag);
  };

  return (
    <OsCard>
      <OsCardHeader eyebrow="Operations" title="Settlement lag (business days)" description="Days between trade date and settlement date for each asset class. Applied when a completed trade is recorded; weekends are skipped and public holidays are not modelled." />
      <OsCardBody>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
            {ASSET_CLASSES.map((a) => (
              <div key={a} className="grid gap-1.5">
                <Label htmlFor={`lag-${a}`}>{ASSET_CLASS_LABELS[a]}</Label>
                <Input id={`lag-${a}`} inputMode="numeric" value={draft[a]} onChange={(e) => setDraft((d) => ({ ...d, [a]: e.target.value.replace(/[^\d]/g, '') }))} aria-invalid={!!fieldErrors[a]} />
                {fieldErrors[a] && <p className="text-[12px] text-danger">{fieldErrors[a]}</p>}
              </div>
            ))}
          </div>
          {error && <p className="text-[12.5px] font-medium text-danger">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-[12.5px] text-muted-foreground">
              {row?.isDefault ? <StatusChip tone="grey">Default values</StatusChip> : row?.updatedAt ? `Last changed ${formatDateTime(row.updatedAt)}${row.updatedBy ? ` by ${row.updatedBy}` : ''}` : null}
            </div>
            <div className="flex gap-2">
              <OsButton type="button" disabled={!dirty && !row} onClick={() => setDraft(toDraft(def.defaults as Lag))}>
                Restore defaults
              </OsButton>
              <OsButton type="submit" tone="primary" disabled={!dirty} loading={save.isPending}>
                Save lag
              </OsButton>
            </div>
          </div>
        </form>
      </OsCardBody>
    </OsCard>
  );
}
