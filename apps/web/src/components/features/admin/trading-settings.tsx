'use client';

import * as React from 'react';
import { Controller, FormProvider, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { CURRENCIES, SETTING_DEFINITIONS, formatMoney, type DisplaySettings, type TradingDefaults, type TradingFees } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { FormSection, NumberField, PercentField, SelectField, TextField, TextareaField } from '@/components/form/fields';
import { StatusChip } from '@/components/os/os-ui';
import { setZodErrors } from '@/components/features/portfolios/form-utils';
import { Callout, SettingCard, applyServer, useSaveSetting, useSyncForm, type SetErr, type SettingRow } from './settings-forms';

/**
 * Trading and display settings (Settings page):
 *  - Dealing fees   `trading.fees`      dealer fee % and minimum fee: a setting, not a constant (default 0.65 %)
 *  - Order ticket   `trading.defaults`  settlement cycle, brokers, execution routes, quantity chips, ADV guides
 *  - Display currency `app.display`     default display currency and the currencies the top-bar switch offers
 * Each card saves with PUT /settings/:key through the shared `useSaveSetting` (validated again by the API, audited
 * with before and after values) and re-initialises from the stored value, exactly like the other settings cards.
 */

/* ═══ Dealing fees ═══════════════════════════════════════════════════════════ */
interface FeesValues {
  dealerFeePct: number | undefined;
  minimumFee: number | undefined;
}
const feesToForm = (v: TradingFees): FeesValues => ({ dealerFeePct: v.dealerFeePct, minimumFee: v.minimumFee });

export function DealingFeesCard({ row }: { row: SettingRow<TradingFees> | undefined }) {
  const def = SETTING_DEFINITIONS['trading.fees'];
  const defaults = def.defaults as TradingFees;
  const form = useForm<FeesValues>({ defaultValues: feesToForm(defaults) });
  useSyncForm(form, row, feesToForm as (v: never) => FeesValues);
  const save = useSaveSetting('trading.fees');
  const [error, setError] = React.useState<string | null>(null);
  const pct = form.watch('dealerFeePct');
  const min = form.watch('minimumFee');
  // worked example in US$ (a fixed illustration: shown natively, never converted by the display currency)
  const example = 100_000;
  const exampleFee = typeof pct === 'number' && pct >= 0 ? Math.max(typeof min === 'number' && min > 0 ? min : 0, (example * pct) / 100) : null;

  const submit = form.handleSubmit((v) => {
    setError(null);
    let bad = false;
    if (typeof v.dealerFeePct !== 'number' || !Number.isFinite(v.dealerFeePct) || v.dealerFeePct < 0 || v.dealerFeePct > 10) {
      form.setError('dealerFeePct', { type: 'validate', message: 'Enter a fee between 0 and 10 percent' });
      bad = true;
    }
    if (typeof v.minimumFee !== 'number' || !Number.isFinite(v.minimumFee) || v.minimumFee < 0) {
      form.setError('minimumFee', { type: 'validate', message: 'Enter the minimum fee, or 0 for none' });
      bad = true;
    }
    if (bad) return;
    const parsed = def.schema.safeParse(v);
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as unknown as SetErr);
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Dealing fees saved', { description: 'New order estimates use this fee. Orders already submitted keep the fee they were stored with.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr);
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard
      eyebrow="Trading"
      title="Dealing fees"
      description="The dealer fee the order ticket adds to the estimate and stores on each order when it is submitted."
      row={row}
      dirty={form.formState.isDirty}
      saving={save.isPending}
      error={error}
      onSubmit={submit}
      onReset={() => form.reset(feesToForm(defaults))}
    >
      <FormProvider {...form}>
        <FormSection columns={2}>
          <PercentField<FeesValues> name="dealerFeePct" label="Dealer fee" required decimals={2} help="Percent of the order consideration. 0.65 is the standard on the order ticket. Between 0 and 10." />
          <NumberField<FeesValues> name="minimumFee" label="Minimum fee per order" required decimals={2} help="Floor when the percentage comes to less, in the portfolio currency. 0 means no minimum." />
        </FormSection>
        <div className="mt-1 rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3 text-[13px] leading-relaxed text-[#4b5870]">
          {exampleFee === null ? (
            'Enter a fee to see a worked example.'
          ) : (
            <>
              Worked example: an order of <span className="num font-semibold text-foreground">{formatMoney(example, 'USD', { decimals: 0, native: true })}</span> pays a dealer fee of{' '}
              <span className="num font-semibold text-foreground">{formatMoney(exampleFee, 'USD', { native: true })}</span>.
            </>
          )}
        </div>
        <div className="mt-4">
          <Callout>Changing the fee does not alter orders that were already submitted: each order keeps the fee estimate it was stored with, so the audit trail stays reproducible.</Callout>
        </div>
      </FormProvider>
    </SettingCard>
  );
}

/* ═══ Order ticket defaults ══════════════════════════════════════════════════ */
interface TicketValues {
  settlementCycle: string;
  brokers: string;
  executionRoutes: string;
  quantityChips: string;
  advGuidePct: number | undefined;
  advApprovalPct: number | undefined;
}
const CYCLES = ['T+0', 'T+1', 'T+2', 'T+3'] as const;
const ticketToForm = (v: TradingDefaults): TicketValues => ({
  settlementCycle: v.settlementCycle,
  brokers: v.brokers.join('\n'),
  executionRoutes: v.executionRoutes.join('\n'),
  quantityChips: v.quantityChips.map((n) => n.toLocaleString('en-US')).join(', '),
  advGuidePct: v.advGuidePct,
  advApprovalPct: v.advApprovalPct,
});
const lines = (text: string): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
};

export function OrderTicketDefaultsCard({ row }: { row: SettingRow<TradingDefaults> | undefined }) {
  const def = SETTING_DEFINITIONS['trading.defaults'];
  const defaults = def.defaults as TradingDefaults;
  const form = useForm<TicketValues>({ defaultValues: ticketToForm(defaults) });
  useSyncForm(form, row, ticketToForm as (v: never) => TicketValues);
  const save = useSaveSetting('trading.defaults');
  const [error, setError] = React.useState<string | null>(null);

  const submit = form.handleSubmit((v) => {
    setError(null);
    let bad = false;
    const fail = (name: keyof TicketValues, message: string) => {
      form.setError(name, { type: 'validate', message });
      bad = true;
    };
    const brokers = lines(v.brokers);
    const routes = lines(v.executionRoutes);
    if (brokers.length === 0) fail('brokers', 'List at least one broker, one per line');
    if (routes.length === 0) fail('executionRoutes', 'List at least one execution route, one per line');
    const chips = v.quantityChips
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((t) => Number(t.replace(/,/g, '')));
    if (chips.length === 0 || chips.some((n) => !Number.isInteger(n) || n <= 0)) fail('quantityChips', 'Enter whole quantities above zero, separated by commas');
    else if (chips.length > 6) fail('quantityChips', 'At most 6 quantity shortcuts');
    for (const f of ['advGuidePct', 'advApprovalPct'] as const) {
      const n = v[f];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100) fail(f, 'Enter a percentage between 0 and 100');
    }
    if (!bad && (v.advGuidePct as number) > (v.advApprovalPct as number)) fail('advGuidePct', 'The guide must not be above the approval threshold');
    if (bad) return;
    const parsed = def.schema.safeParse({ settlementCycle: v.settlementCycle, brokers, executionRoutes: routes, quantityChips: chips, advGuidePct: v.advGuidePct, advApprovalPct: v.advApprovalPct });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as unknown as SetErr);
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Order ticket defaults saved', { description: 'The order ticket uses the new lists and guides the next time it opens.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr);
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard
      eyebrow="Trading"
      title="Order ticket defaults"
      description="Pick lists and liquidity guides on the order ticket and its pre-trade check."
      row={row}
      dirty={form.formState.isDirty}
      saving={save.isPending}
      error={error}
      onSubmit={submit}
      onReset={() => form.reset(ticketToForm(defaults))}
    >
      <FormProvider {...form}>
        <FormSection title="Settlement and quantity" columns={2}>
          <SelectField<TicketValues> name="settlementCycle" label="Settlement cycle" options={CYCLES} help="Pre-selected on a new order." />
          <TextField<TicketValues> name="quantityChips" label="Quantity shortcuts" required placeholder="5,000, 10,000, 25,000" help="Up to 6 whole quantities, separated by commas. Shown as one-click chips." />
        </FormSection>
        <FormSection title="Dealing" columns={2}>
          <TextareaField<TicketValues> name="brokers" label="Brokers" required rows={4} help="One per line. The first is pre-selected." />
          <TextareaField<TicketValues> name="executionRoutes" label="Execution routes" required rows={4} help="One per line. The first is pre-selected." />
        </FormSection>
        <FormSection title="Liquidity guides (share of average daily volume)" description="An order above the guide is flagged; above the approval threshold the pre-trade check needs approval." columns={2}>
          <PercentField<TicketValues> name="advGuidePct" label="Guide" required decimals={1} help="Flagged as above guide. Default 12." />
          <PercentField<TicketValues> name="advApprovalPct" label="Approval threshold" required decimals={1} help="Needs approval above this share. Default 25." />
        </FormSection>
      </FormProvider>
    </SettingCard>
  );
}

/* ═══ Display currency ═══════════════════════════════════════════════════════ */
interface DisplayValues {
  defaultCurrency: string;
  currencies: string[];
}
const CURRENCY_NAMES: Record<string, string> = { USD: 'US dollar', ZWG: 'Zimbabwe Gold', ZAR: 'South African rand', GBP: 'Pound sterling', EUR: 'Euro' };
const displayToForm = (v: DisplaySettings): DisplayValues => ({ defaultCurrency: v.defaultCurrency, currencies: [...v.currencies] });

/** `fx` is the stored Presentation FX table (units per US$ 1); it decides which currencies can actually be offered. */
export function DisplayCurrencyCard({ row, fx }: { row: SettingRow<DisplaySettings> | undefined; fx: Record<string, number> | undefined }) {
  const def = SETTING_DEFINITIONS['app.display'];
  const defaults = def.defaults as DisplaySettings;
  const form = useForm<DisplayValues>({ defaultValues: displayToForm(defaults) });
  useSyncForm(form, row, displayToForm as (v: never) => DisplayValues);
  const save = useSaveSetting('app.display');
  const [error, setError] = React.useState<string | null>(null);
  const rateOf = (code: string): number | undefined => (code === 'USD' ? (fx?.USD ?? 1) : fx?.[code]);

  const submit = form.handleSubmit((v) => {
    setError(null);
    if (v.currencies.length === 0) return form.setError('currencies', { type: 'validate', message: 'Offer at least one currency' });
    if (!v.currencies.includes(v.defaultCurrency)) return form.setError('currencies', { type: 'validate', message: `The default currency (${v.defaultCurrency}) must be one of the offered currencies` });
    const ordered = CURRENCIES.filter((c) => v.currencies.includes(c));
    const parsed = def.schema.safeParse({ defaultCurrency: v.defaultCurrency, currencies: ordered });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as unknown as SetErr);
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Display currency saved', { description: 'People who have not chosen a currency see the new default. Valuations and records are unchanged.' }),
      onError: (e) => {
        const m = applyServer(e, form.setError as unknown as SetErr);
        setError(m);
        toast.error(m);
      },
    });
  });

  return (
    <SettingCard
      eyebrow="Display"
      title="Display currency"
      description="The currency amounts are shown in across the internal app, and the currencies a person can switch to from the top bar."
      row={row}
      dirty={form.formState.isDirty}
      saving={save.isPending}
      error={error}
      onSubmit={submit}
      onReset={() => form.reset(displayToForm(defaults))}
    >
      <FormProvider {...form}>
        <FormSection columns={2}>
          <SelectField<DisplayValues> name="defaultCurrency" label="Default display currency" options={CURRENCIES.map((c) => ({ value: c, label: `${c} · ${CURRENCY_NAMES[c] ?? c}` }))} help="Shown to everyone who has not picked another one. US dollar unless there is a reason." />
        </FormSection>
        <Controller
          control={form.control}
          name="currencies"
          render={({ field, fieldState }) => {
            const value: string[] = field.value ?? [];
            const toggle = (c: string) => field.onChange(value.includes(c) ? value.filter((x) => x !== c) : [...value, c]);
            return (
              <div className="grid gap-1.5">
                <span className="text-[11.5px] font-semibold text-ink-2">
                  Currencies offered in the switch<span className="ml-0.5 text-danger">*</span>
                </span>
                <div className="divide-y divide-[#eceff4] rounded-[12px] border border-[#e1e7f0]" role="group" aria-label="Currencies offered in the switch">
                  {CURRENCIES.map((c) => {
                    const on = value.includes(c);
                    const rate = rateOf(c);
                    return (
                      <div key={c} className="flex items-center justify-between gap-3 px-4 py-2.5">
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggle(c)}
                          className={cn('h-9 min-w-[64px] rounded-md border px-3 text-[12.5px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', on ? 'border-[#245cff] bg-[#2864ff] text-white' : 'border-input bg-surface text-ink-2 hover:bg-surface-2')}
                        >
                          {c}
                        </button>
                        <span className="min-w-0 flex-1 text-[13px] text-[#4b5870]">{CURRENCY_NAMES[c] ?? c}</span>
                        {rate !== undefined && rate > 0 ? (
                          <span className="num text-[12.5px] text-[#6d7a8f]">{c === 'USD' ? 'base currency' : `1 US$ = ${Number(rate.toPrecision(5))} ${c}`}</span>
                        ) : (
                          <StatusChip tone="amber" className="h-[24px] px-2 text-[11.5px]">
                            No presentation rate
                          </StatusChip>
                        )}
                      </div>
                    );
                  })}
                </div>
                {fieldState.error ? <p role="alert" className="text-[11px] font-medium text-danger">{fieldState.error.message}</p> : <p className="text-[11px] leading-snug text-muted-foreground">A currency without a presentation rate is not shown in the switch until a rate is added under Presentation FX rates.</p>}
              </div>
            );
          }}
        />
        <div className="mt-4">
          <Callout>
            Conversion is for display only. Amounts are converted from each record&apos;s own currency through US$ using the Presentation FX rates; valuations, stored data and exports never change. Orders, reconciliation, custodian and company submissions, investment activity and report outputs always show their own currency.
          </Callout>
        </div>
      </FormProvider>
    </SettingCard>
  );
}
