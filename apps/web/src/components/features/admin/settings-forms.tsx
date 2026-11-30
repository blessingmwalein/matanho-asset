'use client';

import * as React from 'react';
import { Controller, FormProvider, useFieldArray, useForm, useFormContext, type FieldValues, type UseFormReturn } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, Info, Plus, Trash2 } from 'lucide-react';
import { PRESENTATION_FX, SETTING_DEFINITIONS, formatDateTime, type LiquidityScenarios, type MakerCheckerPolicy, type MarketHours, type RiskParams, type SettingKey } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { WEEKDAY_SHORT, isValidTimezone, minutesToTime } from '@/lib/public-settings';
import { cn } from '@/lib/utils';
import { Button, IconButton } from '@/components/ui/button';
import { Switch } from '@/components/ui/controls';
import { ComboboxField, FormSection, FullWidth, NumberField, PercentField, TextField } from '@/components/form/fields';
import { OsButton, OsCard, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { setZodErrors } from '@/components/features/portfolios/form-utils';

/* ═══ Data ═══════════════════════════════════════════════════════════════════ */
export interface SettingRow<V = unknown> {
  key: SettingKey;
  label: string;
  description: string;
  value: V;
  defaults: V;
  isDefault: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** Prefix of every settings query (the shell's public settings share it, so one invalidation refreshes both). */
export const SETTINGS_KEY = ['settings'] as const;

/** GET /settings: every setting with its definition, current value and who last changed it. */
export function useSettingsList() {
  return useQuery({
    queryKey: [...SETTINGS_KEY, 'all'],
    queryFn: async () => {
      const r = await api<SettingRow[] | { data: SettingRow[] }>('/settings');
      return Array.isArray(r) ? r : r.data;
    },
    staleTime: 30_000,
  });
}

export type SetErr = (name: never, e: { type: string; message: string }) => void;

/** PUT /settings/:key with `{ value }`. Field errors from the API are mapped onto the form by the caller. */
export function useSaveSetting(key: SettingKey) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value: unknown) => api<{ key: string; value: unknown }>(`/settings/${key}`, { method: 'PUT', body: { value } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: SETTINGS_KEY }),
  });
}

export function applyServer(err: unknown, setError: SetErr, alias: (path: string) => string = (p) => p): string {
  if (err instanceof ApiError) {
    if (err.errors) for (const [path, message] of Object.entries(err.errors)) setError(alias(path) as never, { type: 'server', message });
    return err.message;
  }
  return 'The setting could not be saved. Check your connection and try again.';
}

/* ═══ Card + form chrome ═════════════════════════════════════════════════════ */
export function SettingCard({
  eyebrow,
  title,
  description,
  row,
  dirty,
  saving,
  error,
  onSubmit,
  onReset,
  children,
}: {
  eyebrow: string;
  title: string;
  description: React.ReactNode;
  row: SettingRow | undefined;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
  onReset: () => void;
  children: React.ReactNode;
}) {
  const meta = !row ? 'Loading…' : row.isDefault || !row.updatedAt ? 'Using the standard values. Not changed yet.' : `Last changed by ${row.updatedBy ?? 'a user'} on ${formatDateTime(row.updatedAt)}`;
  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader eyebrow={eyebrow} title={title} description={description} actions={row && <StatusChip tone={row.isDefault ? 'grey' : 'blue'}>{row.isDefault ? 'Standard values' : 'Customised'}</StatusChip>} />
      <form onSubmit={onSubmit} noValidate>
        <div className="px-[22px] pb-5 pt-5">
          {children}
          {error && (
            <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
              <CircleAlert className="mt-px size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#eceff4] bg-[#fbfcfe] px-[22px] py-3.5">
          <span className="text-[12.5px] text-[#6d7a8f]">{meta}</span>
          <div className="flex items-center gap-2.5">
            <OsButton type="button" onClick={onReset} disabled={!row || saving}>
              Reset to standard
            </OsButton>
            <OsButton type="submit" tone="primary" loading={saving} disabled={!row || !dirty}>
              Save changes
            </OsButton>
          </div>
        </div>
      </form>
    </OsCard>
  );
}

/** Re-initialise a form when the stored value changes (after a save, or when another admin changes it). */
export function useSyncForm<V extends FieldValues>(form: UseFormReturn<V>, row: SettingRow | undefined, toForm: (value: never) => V) {
  const sig = row ? JSON.stringify(row.value) : '';
  const toFormRef = React.useRef(toForm);
  toFormRef.current = toForm;
  React.useEffect(() => {
    if (row) form.reset(toFormRef.current(row.value as never));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
}

export function Callout({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'warn' }) {
  return (
    <div className={cn('flex items-start gap-2.5 rounded-[10px] border px-3.5 py-3 text-[13px] leading-relaxed', tone === 'warn' ? 'border-[#ecd49a] bg-[#fff8e6] text-[#6f4a0a]' : 'border-[#d3e0ff] bg-[#f3f7ff] text-[#2b3f6b]')}>
      <Info className="mt-0.5 size-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

/* ═══ Maker-checker policy ═══════════════════════════════════════════════════ */
const POLICY_ROWS: Array<{ key: keyof MakerCheckerPolicy; title: string; body: string; enforced: boolean }> = [
  { key: 'reports', title: 'Statements and reports', body: 'The person who approves a document for publication must be different from the person who generated it.', enforced: true },
  { key: 'onboarding', title: 'Onboarding review', body: 'The reviewer who started an onboarding review cannot also give the final approval. Off by default so a single compliance officer can do both.', enforced: true },
  { key: 'limits', title: 'Limit book', body: 'A limit cannot be approved by the person who authored or submitted it.', enforced: true },
  { key: 'orders', title: 'Order approval', body: 'Every order must be approved by someone other than the person who entered it. When off, orders inside all limits are approved automatically; an order that triggers a limit with an approval action still needs an independent approver.', enforced: true },
  { key: 'performanceLock', title: 'Performance period lock', body: 'Locking a performance period must be approved by someone other than the person who prepared it. A failed governance check always blocks the lock.', enforced: true },
];

export function MakerCheckerCard({ row }: { row: SettingRow<MakerCheckerPolicy> | undefined }) {
  const def = SETTING_DEFINITIONS['policy.makerChecker'];
  const form = useForm<MakerCheckerPolicy>({ defaultValues: def.defaults });
  useSyncForm(form, row, (v: MakerCheckerPolicy) => ({ ...def.defaults, ...v }));
  const save = useSaveSetting('policy.makerChecker');
  const [error, setError] = React.useState<string | null>(null);

  const submit = form.handleSubmit((v) => {
    setError(null);
    const parsed = def.schema.safeParse(v);
    if (!parsed.success) return setError('The policy values are not valid.');
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Maker-checker policy saved', { description: 'Enforced areas apply to the next action; the change is recorded in the audit trail.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr);
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard
      eyebrow="Controls"
      title="Maker-checker policy"
      description="Where an independent approver, different from the author, is required."
      row={row}
      dirty={form.formState.isDirty}
      saving={save.isPending}
      error={error}
      onSubmit={submit}
      onReset={() => form.reset(def.defaults)}
    >
      <Callout>
        <b>Enforced by the API today:</b> statement and report approval, onboarding review, limit approval, order approval and the performance period lock (an official return is locked by someone other than the person who prepared it).
      </Callout>
      <div className="mt-4 divide-y divide-[#eceff4] rounded-[12px] border border-[#e1e7f0]">
        {POLICY_ROWS.map((r) => (
          <Controller
            key={r.key}
            control={form.control}
            name={r.key}
            render={({ field }) => (
              <div className="flex items-start justify-between gap-4 px-4 py-3.5">
                <label htmlFor={`mc-${r.key}`} className="min-w-0 cursor-pointer">
                  <span className="flex flex-wrap items-center gap-2 text-[14px] font-extrabold">
                    {r.title}
                    <StatusChip tone={r.enforced ? 'green' : 'grey'} className="h-[22px] px-2 text-[11px]">
                      {r.enforced ? 'Enforced today' : 'Not enforced yet'}
                    </StatusChip>
                  </span>
                  <span className="mt-1 block text-[13px] leading-snug text-[#5a677c]">{r.body}</span>
                  {!r.enforced && <span className="mt-1 block text-[12.5px] text-[#8a5a0b]">Takes effect when this module ships.</span>}
                </label>
                <Switch id={`mc-${r.key}`} checked={!!field.value} onCheckedChange={field.onChange} className="mt-1" aria-label={`${r.title}: ${field.value ? 'on' : 'off'}`} />
              </div>
            )}
          />
        ))}
      </div>
    </SettingCard>
  );
}

/* ═══ Session length ═════════════════════════════════════════════════════════ */
interface SessionValues {
  minutes: number | undefined;
}

export function SessionCard({ row }: { row: SettingRow<number> | undefined }) {
  const def = SETTING_DEFINITIONS['security.sessionMinutes'];
  const form = useForm<SessionValues>({ defaultValues: { minutes: def.defaults } });
  useSyncForm(form, row, (v: number) => ({ minutes: v }));
  const save = useSaveSetting('security.sessionMinutes');
  const [error, setError] = React.useState<string | null>(null);
  const minutes = form.watch('minutes');
  const human = typeof minutes === 'number' && minutes > 0 ? (minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : minutes > 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} minutes`) : null;

  const submit = form.handleSubmit((v) => {
    setError(null);
    const parsed = def.schema.safeParse(v.minutes);
    if (!parsed.success) return form.setError('minutes', { type: 'validate', message: 'Enter whole minutes between 5 and 1440' });
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Session length saved', { description: 'Applies to new sign-ins. People who are already signed in keep their current expiry.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr, (p) => (p === '_' ? 'minutes' : p));
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard eyebrow="Security" title="Session length" description="How long a sign-in stays valid before the person has to sign in again." row={row} dirty={form.formState.isDirty} saving={save.isPending} error={error} onSubmit={submit} onReset={() => form.reset({ minutes: def.defaults })}>
      <FormProvider {...form}>
        <FormSection columns={1}>
          <NumberField<SessionValues> name="minutes" label="Minutes" required decimals={0} placeholder="480" help={human ? `About ${human}. Applies to new sign-ins only.` : 'Between 5 and 1440 minutes. Applies to new sign-ins only.'} />
        </FormSection>
      </FormProvider>
    </SettingCard>
  );
}

/* ═══ Market hours ═══════════════════════════════════════════════════════════ */
interface HoursValues {
  label: string;
  timezone: string;
  open: string;
  close: string;
  weekdays: number[];
}
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hoursToForm = (h: MarketHours): HoursValues => ({ label: h.label, timezone: h.timezone, open: minutesToTime(h.openMinutes), close: minutesToTime(h.closeMinutes), weekdays: h.weekdays });

function timezoneOptions(): string[] {
  const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone');
  return list && list.length ? list : ['Africa/Harare', 'Africa/Johannesburg', 'Africa/Lusaka', 'Africa/Nairobi', 'Europe/London', 'UTC'];
}

function WeekdayPicker() {
  const { control } = useFormContext<HoursValues>();
  return (
    <Controller
      control={control}
      name="weekdays"
      render={({ field, fieldState }) => {
        const value: number[] = field.value ?? [];
        const toggle = (d: number) => field.onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort((a, b) => a - b));
        return (
          <div className="grid gap-1.5">
            <span className="text-[11.5px] font-semibold text-ink-2">
              Trading days<span className="ml-0.5 text-danger">*</span>
            </span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Trading days">
              {DAY_ORDER.map((d) => {
                const on = value.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(d)}
                    className={cn('h-9 min-w-[52px] rounded-md border px-3 text-[12.5px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', on ? 'border-[#245cff] bg-[#2864ff] text-white' : 'border-input bg-surface text-ink-2 hover:bg-surface-2')}
                  >
                    {WEEKDAY_SHORT[d]}
                  </button>
                );
              })}
            </div>
            {fieldState.error && <p role="alert" className="text-[11px] font-medium text-danger">{fieldState.error.message}</p>}
          </div>
        );
      }}
    />
  );
}

export function MarketHoursCard({ row }: { row: SettingRow<MarketHours> | undefined }) {
  const def = SETTING_DEFINITIONS['market.hours'];
  const defaults = def.defaults as MarketHours;
  const form = useForm<HoursValues>({ defaultValues: hoursToForm(defaults) });
  useSyncForm(form, row, hoursToForm as (v: never) => HoursValues);
  const save = useSaveSetting('market.hours');
  const [error, setError] = React.useState<string | null>(null);
  const zones = React.useMemo(timezoneOptions, []);

  const submit = form.handleSubmit((v) => {
    setError(null);
    let bad = false;
    const fail = (name: keyof HoursValues, message: string) => {
      form.setError(name, { type: 'validate', message });
      bad = true;
    };
    if (!v.label.trim()) fail('label', 'Enter a short market name, e.g. ZSE');
    if (!isValidTimezone(v.timezone.trim())) fail('timezone', 'Use a valid timezone name, e.g. Africa/Harare');
    if (!TIME_RE.test(v.open)) fail('open', 'Enter a time');
    if (!TIME_RE.test(v.close)) fail('close', 'Enter a time');
    if (!bad && toMinutes(v.close) <= toMinutes(v.open)) fail('close', 'Closing time must be after opening time');
    if (v.weekdays.length === 0) fail('weekdays', 'Select at least one trading day');
    if (bad) return;
    const value = { label: v.label.trim(), timezone: v.timezone.trim(), openMinutes: toMinutes(v.open), closeMinutes: toMinutes(v.close), weekdays: [...v.weekdays].sort((a, b) => a - b) };
    const parsed = def.schema.safeParse(value);
    if (!parsed.success) {
      const fieldOf: Record<string, keyof HoursValues> = { openMinutes: 'open', closeMinutes: 'close' };
      const first = parsed.error.issues[0];
      const path = String(first?.path[0] ?? 'label');
      return fail(fieldOf[path] ?? (path as keyof HoursValues), first?.message ?? 'Check the market hours');
    }
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Market hours saved', { description: 'The market status in the top bar follows the new trading window.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr, (p) => (p === 'openMinutes' ? 'open' : p === 'closeMinutes' ? 'close' : p));
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard eyebrow="Market" title="Market hours" description="The trading window behind the market status in the top bar." row={row} dirty={form.formState.isDirty} saving={save.isPending} error={error} onSubmit={submit} onReset={() => form.reset(hoursToForm(defaults))}>
      <FormProvider {...form}>
        <FormSection columns={2}>
          <TextField<HoursValues> name="label" label="Market name" required placeholder="ZSE" help="Shown as “ZSE market open” in the top bar." />
          <ComboboxField<HoursValues> name="timezone" label="Timezone" options={zones} placeholder="Africa/Harare" />
          <TextField<HoursValues> name="open" label="Opens" type="time" required />
          <TextField<HoursValues> name="close" label="Closes" type="time" required />
          <FullWidth>
            <WeekdayPicker />
          </FullWidth>
        </FormSection>
      </FormProvider>
    </SettingCard>
  );
}

/* ═══ Presentation FX ════════════════════════════════════════════════════════ */
interface FxValues {
  rows: Array<{ code: string; rate: number | undefined }>;
}
const fxToForm = (fx: Record<string, number>): FxValues => ({
  rows: Object.entries(fx)
    .sort(([a], [b]) => (a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)))
    .map(([code, rate]) => ({ code, rate })),
});

export function FxCard({ row }: { row: SettingRow<Record<string, number>> | undefined }) {
  const def = SETTING_DEFINITIONS['fx.presentation'];
  const defaults = PRESENTATION_FX as Record<string, number>;
  const form = useForm<FxValues>({ defaultValues: fxToForm(defaults) });
  useSyncForm(form, row, fxToForm as (v: never) => FxValues);
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'rows' });
  const save = useSaveSetting('fx.presentation');
  const [error, setError] = React.useState<string | null>(null);

  const submit = form.handleSubmit((v) => {
    setError(null);
    let bad = false;
    const seen = new Set<string>();
    v.rows.forEach((r, i) => {
      const code = r.code.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code)) {
        form.setError(`rows.${i}.code`, { type: 'validate', message: 'Use a 3-letter code' });
        bad = true;
      } else if (seen.has(code)) {
        form.setError(`rows.${i}.code`, { type: 'validate', message: 'Already listed' });
        bad = true;
      }
      seen.add(code);
      if (typeof r.rate !== 'number' || !(r.rate > 0)) {
        form.setError(`rows.${i}.rate`, { type: 'validate', message: 'Enter a rate above zero' });
        bad = true;
      } else if (code === 'USD' && r.rate !== 1) {
        form.setError(`rows.${i}.rate`, { type: 'validate', message: 'USD is the base and stays at 1' });
        bad = true;
      }
    });
    if (!seen.has('USD')) {
      setError('USD must stay in the table as the base currency (rate 1).');
      bad = true;
    }
    if (bad) return;
    const value: Record<string, number> = {};
    for (const r of v.rows) value[r.code.trim().toUpperCase()] = r.rate as number;
    const parsed = def.schema.safeParse(value);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'The rates are not valid.');
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Presentation FX saved', { description: 'Investors and the top-bar display currency switch use the new rates. Valuations are unchanged.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr, (p) => {
          const idx = v.rows.findIndex((r) => r.code.trim().toUpperCase() === p);
          return idx >= 0 ? `rows.${idx}.rate` : p;
        });
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard
      eyebrow="Display"
      title="Presentation FX rates"
      description="Indicative US$ rates used only to show values in another currency: the investor portal selector and the display currency switch in the internal top bar. They are never used in a valuation."
      row={row}
      dirty={form.formState.isDirty}
      saving={save.isPending}
      error={error}
      onSubmit={submit}
      onReset={() => form.reset(fxToForm(defaults))}
    >
      <FormProvider {...form}>
        <div className="overflow-hidden rounded-[12px] border border-[#e1e7f0]">
          <div className="grid grid-cols-[110px_minmax(0,1fr)_40px] gap-3 border-b border-[#eceff4] bg-[#fbfcfe] px-4 py-2.5">
            <span className="os-label text-[11px]">Currency</span>
            <span className="os-label text-[11px]">Units per US$ 1</span>
            <span />
          </div>
          <div className="divide-y divide-[#eceff4]">
            {fields.map((f, i) => {
              const isBase = form.getValues(`rows.${i}.code`) === 'USD' && i === 0;
              return (
                <div key={f.id} className="grid grid-cols-[110px_minmax(0,1fr)_40px] items-start gap-3 px-4 py-3">
                  <TextField<FxValues> name={`rows.${i}.code`} aria-label="Currency code" maxLength={3} disabled={isBase} placeholder="ZWG" className="[&_input]:uppercase" />
                  <NumberField<FxValues> name={`rows.${i}.rate`} decimals={4} disabled={isBase} placeholder="1.0000" />
                  <div className="pt-0.5">{!isBase && <IconButton label={`Remove row ${i + 1}`} onClick={() => remove(i)}><Trash2 /></IconButton>}</div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="mt-3">
          <Button type="button" variant="secondary" size="sm" onClick={() => append({ code: '', rate: undefined })}>
            <Plus /> Add currency
          </Button>
        </div>
      </FormProvider>
    </SettingCard>
  );
}

/* ═══ Risk parameters ════════════════════════════════════════════════════════ */
interface RiskValues {
  varConfidence?: number;
  varWindowDays?: number;
  liquidityFixedIncomeFactor?: number;
  baselineOutflowPct?: number;
  durationYears?: number;
  stressDefaults: { equityShockPct?: number; fxShockPct?: number; ratesShockBps?: number; redemptionPct?: number };
  sensitivities: { equityBeta?: number; fxPassThrough?: number; privateEquityBeta?: number };
  modelVersion: string;
}

const NUM_FIELDS: Array<{ path: string; label: string; min?: number; max?: number; int?: boolean }> = [
  { path: 'varConfidence', label: 'VaR confidence', min: 90, max: 99.9 },
  { path: 'varWindowDays', label: 'VaR window', min: 20, max: 1000, int: true },
  { path: 'liquidityFixedIncomeFactor', label: 'Liquid share of fixed income', min: 0, max: 1 },
  { path: 'baselineOutflowPct', label: 'Baseline outflow', min: 0, max: 50 },
  { path: 'durationYears', label: 'Fixed-income duration', min: 0, max: 30 },
  { path: 'stressDefaults.equityShockPct', label: 'Equity shock' },
  { path: 'stressDefaults.fxShockPct', label: 'FX shock' },
  { path: 'stressDefaults.ratesShockBps', label: 'Rates shock' },
  { path: 'stressDefaults.redemptionPct', label: 'Redemption' },
  { path: 'sensitivities.equityBeta', label: 'Equity beta' },
  { path: 'sensitivities.fxPassThrough', label: 'FX pass-through' },
  { path: 'sensitivities.privateEquityBeta', label: 'Private equity beta' },
];
const getPath = (o: unknown, path: string) => path.split('.').reduce<unknown>((a, k) => (a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined), o);
const riskToForm = (r: RiskParams): RiskValues => ({ ...r });

export function RiskParamsCard({ row }: { row: SettingRow<RiskParams> | undefined }) {
  const def = SETTING_DEFINITIONS['risk.params'];
  const defaults = def.defaults as RiskParams;
  const form = useForm<RiskValues>({ defaultValues: riskToForm(defaults) });
  useSyncForm(form, row, riskToForm as (v: never) => RiskValues);
  const save = useSaveSetting('risk.params');
  const [error, setError] = React.useState<string | null>(null);

  const submit = form.handleSubmit((v) => {
    setError(null);
    let bad = false;
    for (const f of NUM_FIELDS) {
      const n = getPath(v, f.path);
      let msg: string | null = null;
      if (typeof n !== 'number' || !Number.isFinite(n)) msg = 'Enter a number';
      else if (f.int && !Number.isInteger(n)) msg = 'Enter a whole number';
      else if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) msg = `Enter a value between ${f.min} and ${f.max}`;
      if (msg) {
        form.setError(f.path as never, { type: 'validate', message: msg });
        bad = true;
      }
    }
    if (!v.modelVersion.trim()) {
      form.setError('modelVersion', { type: 'validate', message: 'Enter a model version label' });
      bad = true;
    }
    if (bad) return;
    const parsed = def.schema.safeParse({ ...v, modelVersion: v.modelVersion.trim() });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as unknown as SetErr);
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Risk parameters saved', { description: 'The liquidity assumptions apply to the next limit evaluation. The change is recorded in the audit trail.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr);
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard
      eyebrow="Risk"
      title="Risk model parameters"
      description="Assumptions behind the liquidity, VaR and stress figures."
      row={row}
      dirty={form.formState.isDirty}
      saving={save.isPending}
      error={error}
      onSubmit={submit}
      onReset={() => form.reset(riskToForm(defaults))}
    >
      <FormProvider {...form}>
        <Callout>
          <b>Used today:</b> the two liquidity assumptions below feed the one liquidity cover shown on the limit book, dashboard, risk page and private markets. The other parameters are saved and audited; the blocks marked Indicative in Risk &amp; Compliance are sample-based and do not read them yet.
        </Callout>

        <FormSection title="Liquidity assumptions" description="Used by the liquidity-cover limit." className="mt-5" columns={2}>
          <NumberField<RiskValues> name="liquidityFixedIncomeFactor" label="Liquid share of fixed income" required decimals={2} help="Counted as same-day liquid. Between 0 and 1." />
          <PercentField<RiskValues> name="baselineOutflowPct" label="Baseline 30-day outflow" required decimals={2} help="Assumed outflow as a share of NAV. Between 0 and 50." />
        </FormSection>

        <FormSection title="Value at risk" description="Saved and audited. Not yet read by the sample-based blocks." columns={3}>
          <PercentField<RiskValues> name="varConfidence" label="Confidence level" required decimals={1} help="Between 90 and 99.9." />
          <NumberField<RiskValues> name="varWindowDays" label="History window (trading days)" required decimals={0} help="Between 20 and 1000." />
          <NumberField<RiskValues> name="durationYears" label="Fixed-income duration (years)" required decimals={2} help="Applied to rate shocks. Between 0 and 30." />
        </FormSection>

        <FormSection title="Scenario lab defaults" description="Starting inputs of the stress scenario." columns={2}>
          <PercentField<RiskValues> name="stressDefaults.equityShockPct" label="Equity shock" required decimals={1} />
          <PercentField<RiskValues> name="stressDefaults.fxShockPct" label="FX shock" required decimals={1} />
          <NumberField<RiskValues> name="stressDefaults.ratesShockBps" label="Rates shock (bps)" required decimals={0} />
          <PercentField<RiskValues> name="stressDefaults.redemptionPct" label="Client redemption" required decimals={1} />
        </FormSection>

        <FormSection title="Sensitivities" description="How much of each shock passes into the result (1 means in full)." columns={3}>
          <NumberField<RiskValues> name="sensitivities.equityBeta" label="Equity beta" required decimals={2} />
          <NumberField<RiskValues> name="sensitivities.fxPassThrough" label="FX pass-through" required decimals={2} />
          <NumberField<RiskValues> name="sensitivities.privateEquityBeta" label="Private equity beta" required decimals={2} />
        </FormSection>

        <FormSection columns={2}>
          <TextField<RiskValues> name="modelVersion" label="Model version label" required placeholder="RM-1" help="Shown wherever the risk model version is quoted." />
        </FormSection>
      </FormProvider>
    </SettingCard>
  );
}

/* ═══ Liquidity scenarios ════════════════════════════════════════════════════ */
type ScenarioKey = 'BASE' | 'DOWNSIDE' | 'UPSIDE';
interface LiqScenarioValues {
  BASE: { callMultiplier?: number; distributionMultiplier?: number; distributionDelayDays?: number };
  DOWNSIDE: { callMultiplier?: number; distributionMultiplier?: number; distributionDelayDays?: number };
  UPSIDE: { callMultiplier?: number; distributionMultiplier?: number; distributionDelayDays?: number };
}
const SCENARIO_COPY: Array<{ key: ScenarioKey; title: string; body: string }> = [
  { key: 'BASE', title: 'Base case', body: 'Forecast items as entered unless you flex them here. Also the scenario the limit book, dashboard and risk page measure.' },
  { key: 'DOWNSIDE', title: 'Downside', body: 'Calls arrive larger and distributions smaller and later. The risk page uses this scenario for the stress cover.' },
  { key: 'UPSIDE', title: 'Upside', body: 'Calls arrive smaller and distributions larger.' },
];
const liqToForm = (v: LiquidityScenarios): LiqScenarioValues => ({ BASE: { ...v.BASE }, DOWNSIDE: { ...v.DOWNSIDE }, UPSIDE: { ...v.UPSIDE } });

export function LiquidityScenariosCard({ row }: { row: SettingRow<LiquidityScenarios> | undefined }) {
  const def = SETTING_DEFINITIONS['liquidity.scenarios'];
  const defaults = def.defaults as LiquidityScenarios;
  const form = useForm<LiqScenarioValues>({ defaultValues: liqToForm(defaults) });
  useSyncForm(form, row, liqToForm as (v: never) => LiqScenarioValues);
  const save = useSaveSetting('liquidity.scenarios');
  const [error, setError] = React.useState<string | null>(null);

  const submit = form.handleSubmit((v) => {
    setError(null);
    const parsed = def.schema.safeParse(v);
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as unknown as SetErr);
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Liquidity scenarios saved', { description: 'The Private Markets, Risk and Dashboard liquidity figures use them straight away. The change is recorded in the audit trail.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr);
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard
      eyebrow="Liquidity"
      title="Liquidity scenarios"
      description="How the forecast of capital calls and distributions is flexed in each scenario of the liquidity horizon."
      row={row}
      dirty={form.formState.isDirty}
      saving={save.isPending}
      error={error}
      onSubmit={submit}
      onReset={() => form.reset(liqToForm(defaults))}
    >
      <FormProvider {...form}>
        <Callout>
          <b>Used today:</b> the multipliers apply to the forecast items tagged Base (calls and fees by the call multiplier, distributions by the distribution multiplier and delayed by the delay). Issued capital-call notices are real and are never flexed. Distributions are shown on the curve but never counted in the 30-day cover.
        </Callout>
        {SCENARIO_COPY.map((s) => (
          <FormSection key={s.key} title={s.title} description={s.body} className="mt-5" columns={3}>
            <NumberField<LiqScenarioValues> name={`${s.key}.callMultiplier`} label="Call and fee multiplier" required decimals={2} help="1 = as forecast. Between 0 and 5." />
            <NumberField<LiqScenarioValues> name={`${s.key}.distributionMultiplier`} label="Distribution multiplier" required decimals={2} help="0.5 = half as much comes in." />
            <NumberField<LiqScenarioValues> name={`${s.key}.distributionDelayDays`} label="Distribution delay (days)" required decimals={0} help="Whole days, 0 to 365." />
          </FormSection>
        ))}
      </FormProvider>
    </SettingCard>
  );
}
