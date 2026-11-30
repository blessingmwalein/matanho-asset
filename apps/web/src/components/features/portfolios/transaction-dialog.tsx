'use client';

import * as React from 'react';
import Link from 'next/link';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, Info } from 'lucide-react';
import { TRANSACTION_TYPE_LABELS, formatPrice, recordTransactionSchema, type TransactionType } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { CurrencyField, DateField, FormSection, FullWidth, SearchableSelectField, SelectField, TextField, TextareaField } from '@/components/form/fields';
import { setZodErrors, todayIso } from './form-utils';
import { PORTFOLIO_QUERY_KEYS, type PortfolioOption, type SecurityOption } from './types';

/** Cash events only. A trade is never booked by hand: it comes from an approved order's fill (Orders & Execution), which runs the pre-trade limits and maker-checker. */
// CASH_OUT is not offered: a withdrawal needs an approved withdrawal workflow (beneficiary check, maker and checker), which does not exist yet, so the API refuses it on this route
const CASH_TYPES: TransactionType[] = ['CASH_IN', 'DIVIDEND', 'FEE'];

interface Values {
  portfolioId: string;
  type: TransactionType;
  securityId: string;
  amount?: number;
  tradeDate: string;
  tradeReference: string;
  notes: string;
}

const blank = (portfolioId: string): Values => ({ portfolioId, type: 'CASH_IN', securityId: '', amount: undefined, tradeDate: todayIso(), tradeReference: '', notes: '' });

/**
 * Record a cash event: contribution, dividend or fee (withdrawals are requested in Cash & ledgers and need an independent approver). It updates the portfolio cash immediately. The API rejects negative
 * cash with a clear message, shown inline. Trades are not offered here (the API refuses `TRADE` on this route as well): place an order instead.
 */
export function TransactionDialog({
  open,
  onOpenChange,
  portfolioId,
  notice,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** lock the dialog to one portfolio (portfolio detail page) */
  portfolioId?: string;
  /** short note shown above the form */
  notice?: React.ReactNode;
}) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [serverError, setServerError] = React.useState<string | null>(null);

  const portfolios = useQuery({ queryKey: ['portfolio-options'], queryFn: () => api<PortfolioOption[]>('/portfolios/options'), staleTime: 60_000, enabled: open });
  const securities = useQuery({ queryKey: ['securities', ''], queryFn: () => api<SecurityOption[]>('/securities'), staleTime: 60_000, enabled: open });

  const form = useForm<Values>({ defaultValues: blank(portfolioId ?? '') });
  React.useEffect(() => {
    if (open) {
      form.reset(blank(portfolioId ?? ''));
      setServerError(null);
    }
  }, [open, portfolioId, form]);

  const pid = form.watch('portfolioId');
  const type = form.watch('type');
  const portfolio = (portfolios.data ?? []).find((p) => p.id === pid);
  const currency = portfolio?.baseCurrency ?? 'USD';

  const record = useMutation({
    mutationFn: (body: unknown) => api<{ ref: string; holdingChanges?: Array<{ ticker: string; before: string; after: string }> }>('/transactions', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (t) => {
      toast.success(`Transaction ${t.ref} recorded`, { description: t.holdingChanges?.length ? t.holdingChanges.map((c) => `${c.ticker}: ${formatPrice(c.before)} → ${formatPrice(c.after)}`).join(' · ') : undefined });
      key.reset();
      for (const k of PORTFOLIO_QUERY_KEYS) void qc.invalidateQueries({ queryKey: k });
      onOpenChange(false);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'Could not record the transaction';
      const mapped = applyFieldErrors(err, form.setError as never);
      // negative cash / duplicate reference: show prominently, keep the form open
      setServerError(msg);
      if (!mapped) toast.error(msg);
    },
  });

  const onSubmit = (v: Values) => {
    setServerError(null);
    const parsed = recordTransactionSchema.safeParse({
      portfolioId: v.portfolioId,
      currency,
      tradeDate: v.tradeDate,
      tradeReference: v.tradeReference || undefined,
      notes: v.notes || undefined,
      type: v.type,
      amount: v.amount,
      securityId: v.type === 'DIVIDEND' && v.securityId ? v.securityId : undefined,
    });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as never);
    record.mutate(parsed.data);
  };

  const securityOptions = (securities.data ?? []).filter((s) => s.assetClass !== 'CASH').map((s) => ({ value: s.id, label: `${s.ticker} · ${s.name}`, hint: formatPrice(s.lastPrice) }));
  const portfolioOptions = (portfolios.data ?? []).filter((p) => p.status === 'ACTIVE').map((p) => ({ value: p.id, label: `${p.ref} · ${p.name}`, hint: p.investorName }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Record cash event" description="Contributions, dividends and fees update the portfolio cash immediately (simplified valuation: no accruals or FX). Withdrawals need an approved withdrawal and are not available here." size="lg">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            {notice && <div className="mb-4 rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground">{notice}</div>}
            <div className="mb-4 flex items-start gap-2 rounded-md border border-[#d3e0ff] bg-[#f3f7ff] px-3 py-2.5 text-[12.5px] leading-relaxed text-[#2b3f6b]">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              <span>
                Trades are booked through approved orders, so they run the pre-trade limits and maker-checker. To buy or sell, <Link href="/internal/orders" className="font-semibold text-primary hover:underline">place an order in Orders &amp; Execution</Link>.
              </span>
            </div>
            <FormSection columns={2}>
              <FullWidth>
                <SearchableSelectField<Values>
                  name="portfolioId"
                  label="Portfolio"
                  required
                  disabled={!!portfolioId}
                  placeholder="Select a portfolio"
                  searchPlaceholder="Search portfolios…"
                  loading={portfolios.isLoading}
                  options={portfolioOptions.length || !portfolioId ? portfolioOptions : [{ value: portfolioId, label: 'Current portfolio' }]}
                />
              </FullWidth>
              <SelectField<Values> name="type" label="Event type" required options={CASH_TYPES.map((t) => ({ value: t, label: TRANSACTION_TYPE_LABELS[t] }))} />
              <CurrencyField<Values> name="amount" label="Amount" required currency={currency} />
              {type === 'DIVIDEND' && (
                <FullWidth>
                  <SearchableSelectField<Values> name="securityId" label="Paying security" optional placeholder="Select a security" options={securityOptions} loading={securities.isLoading} />
                </FullWidth>
              )}
              <DateField<Values> name="tradeDate" label="Date" required fromYear={2015} />
              <TextField<Values> name="tradeReference" label="Reference" optional />
              <FullWidth>
                <TextareaField<Values> name="notes" label="Notes" optional rows={2} />
              </FullWidth>
            </FormSection>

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
              <Button type="submit" variant="primary" loading={record.isPending}>
                Record cash event
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
