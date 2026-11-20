'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { CircleAlert } from 'lucide-react';
import { FUND_TYPES, FUND_TYPE_LABELS, PACING_PROFILES, PACING_PROFILE_LABELS, createInvestmentSchema, formatDate, formatMoney } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';
import { CurrencyField, DateField, FormSection, FullWidth, NumberField, SelectField, SwitchField, TextField, TextareaField } from '@/components/form/fields';
import { todayIso } from '@/components/features/portfolios/form-utils';
import { PM_INVALIDATE, type PmInvestmentPreview } from './types';

type FormIn = z.input<typeof createInvestmentSchema>;
type FormOut = z.output<typeof createInvestmentSchema>;

const blank = (): FormIn => ({
  name: '',
  type: 'INFRASTRUCTURE',
  currency: 'USD',
  pacingProfile: 'LINEAR',
  commitmentAmount: undefined as unknown as number,
  calledAmount: 0,
  nav: 0,
  asOf: todayIso(),
  generateForecast: true,
  drawdownMonths: 36,
});

function useDebounced<T>(value: T, ms = 450): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * New investment: a fund plus the firm's (house account) commitment, with the uncalled amount spread into BASE capital-call forecast
 * items by the pacing profile. The schedule shown below the form is computed by the server with the function that saves it.
 */
export function NewInvestmentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(createInvestmentSchema), defaultValues: blank() });

  React.useEffect(() => {
    if (!open) return;
    form.reset(blank());
    setServerError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const watched = form.watch();
  const parsed = createInvestmentSchema.safeParse(watched);
  const probe = useDebounced(parsed.success ? JSON.stringify(parsed.data) : null);
  const preview = useQuery({
    queryKey: ['private-markets', 'investment-preview', probe],
    queryFn: () => api<PmInvestmentPreview>('/private-markets/investments/preview', { method: 'POST', body: JSON.parse(probe!) }),
    enabled: open && probe !== null,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });

  const save = useMutation({
    mutationFn: (body: FormOut) => api<{ fund: { ref: string; name: string }; forecastItems: number }>('/private-markets/investments', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (r) => {
      toast.success(`${r.fund.name} created (${r.fund.ref})`, { description: r.forecastItems ? `${r.forecastItems} forecast call${r.forecastItems === 1 ? '' : 's'} generated in the base scenario.` : 'No forecast calls were generated.' });
      key.reset();
      for (const k of PM_INVALIDATE) void qc.invalidateQueries({ queryKey: k });
      onOpenChange(false);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The investment could not be created. Try again.';
      const mapped = applyFieldErrors(err, form.setError as never);
      setServerError(msg);
      if (!mapped) toast.error(msg);
    },
  });

  const generate = watched.generateForecast !== false;
  const stale = probe === null || preview.isFetching;
  const p = parsed.success ? preview.data : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New investment" description="Creates the fund and the firm's own commitment, and forecasts the calls still to come. It counts in private NAV, the illiquid limit and the liquidity forecast straight away." size="xl">
        <FormProvider {...form}>
          <form
            onSubmit={form.handleSubmit((v) => {
              setServerError(null);
              save.mutate(v);
            })}
            noValidate
          >
            <FormSection columns={2}>
              <FullWidth>
                <TextField<FormIn> name="name" label="Investment name" required placeholder="e.g. Infrastructure Fund III" />
              </FullWidth>
              <SelectField<FormIn> name="type" label="Type" required options={FUND_TYPES.map((t) => ({ value: t, label: FUND_TYPE_LABELS[t] }))} />
              <NumberField<FormIn> name="vintage" label="Vintage year" optional decimals={0} placeholder={String(new Date().getFullYear())} />
              <CurrencyField<FormIn> name="commitmentAmount" label="Commitment" required help="USD. The firm's own commitment." />
              <CurrencyField<FormIn> name="calledAmount" label="Already called" help="The uncalled amount is the commitment less this." />
              <CurrencyField<FormIn> name="nav" label="Current NAV" help="Administrator-reported value of the firm's interest." />
              <DateField<FormIn> name="asOf" label="Valuation date" required fromYear={new Date().getFullYear() - 10} toYear={new Date().getFullYear() + 1} />
              <FullWidth>
                <TextareaField<FormIn> name="description" label="Description" optional rows={2} />
              </FullWidth>
            </FormSection>

            <FormSection title="Capital-call forecast" description="Quarterly calls for the uncalled amount, shaped by the pacing profile. Edit or cancel any of them afterwards in the forecast editor." columns={2}>
              <FullWidth>
                <SwitchField<FormIn> name="generateForecast" label="Generate forecast calls" description="Adds base-scenario call items for the uncalled amount." />
              </FullWidth>
              {generate && (
                <>
                  <SelectField<FormIn> name="pacingProfile" label="Pacing" options={PACING_PROFILES.map((x) => ({ value: x, label: PACING_PROFILE_LABELS[x] }))} help="Front-loaded: larger calls first. Back-loaded: larger calls last." />
                  <NumberField<FormIn> name="drawdownMonths" label="Drawdown period (months)" decimals={0} help="Between 3 and 120." />
                </>
              )}
            </FormSection>

            {generate && (
              <div className="rounded-lg border border-border-soft">
                <div className="flex items-center justify-between gap-3 border-b border-border-soft bg-surface-2 px-3 py-2 text-[12px]">
                  <span className="font-semibold">Generated schedule{p ? ` · reference ${p.fundRef}` : ''}</span>
                  <span className="text-muted-foreground">{p ? `${p.items.length} call${p.items.length === 1 ? '' : 's'} · ${formatMoney(p.total, 'USD', { decimals: 0 })} of ${formatMoney(p.uncalled, 'USD', { decimals: 0 })} uncalled` : ''}</span>
                </div>
                {!parsed.success ? (
                  <p className="px-3 py-5 text-center text-[12.5px] text-muted-foreground">Complete the form to see the schedule.</p>
                ) : !p ? (
                  <Skeleton className="m-3 h-20" />
                ) : p.items.length === 0 ? (
                  <p className="px-3 py-5 text-center text-[12.5px] text-muted-foreground">Nothing is uncalled, so no calls are generated.</p>
                ) : (
                  <ul className={stale ? 'opacity-60' : undefined}>
                    {p.items.map((i) => (
                      <li key={i.date} className="flex items-center justify-between gap-3 border-b border-border-soft px-3 py-2 text-[12.5px] last:border-b-0">
                        <span className="min-w-0 truncate">
                          <b>{formatDate(i.date)}</b> <span className="text-muted-foreground">· {i.label}</span>
                        </span>
                        <b className="num shrink-0">{formatMoney(i.amount, 'USD', { decimals: 0 })}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {serverError && (
              <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
                <CircleAlert className="mt-px size-4 shrink-0" />
                <span>{serverError}</span>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={save.isPending}>
                Create investment
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
