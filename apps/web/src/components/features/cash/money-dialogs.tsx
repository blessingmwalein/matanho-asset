'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Landmark, TriangleAlert } from 'lucide-react';
import { HOLD_KINDS, HOLD_KIND_LABELS, createHoldSchema, createWithdrawalSchema, type CashAccountView, type CashHoldKind, type HoldView, type WithdrawalView } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { CurrencyField, DateField, FormSection, FullWidth, SelectField, TextareaField } from '@/components/form/fields';
import { setZodErrors } from '@/components/features/portfolios/form-utils';
import { CASH_KEYS, catToday, invalidateCash, isZero, money } from './cash-model';
import { Notice, ServerError } from './cash-ui';

/* ── Place a hold ─────────────────────────────────────────────────────────────────────────────────── */
interface HoldValues {
  kind: CashHoldKind;
  amount?: number;
  reason: string;
}

/** Place a compliance, legal or operational hold: the amount leaves available trading and withdrawable cash until it is released. */
export function HoldDialog({ open, onOpenChange, account }: { open: boolean; onOpenChange: (o: boolean) => void; account: CashAccountView }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const form = useForm<HoldValues>({ defaultValues: { kind: 'COMPLIANCE', amount: undefined, reason: '' } });
  const [serverError, setServerError] = React.useState<unknown>(null);
  React.useEffect(() => {
    if (open) {
      form.reset({ kind: 'COMPLIANCE', amount: undefined, reason: '' });
      setServerError(null);
      key.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, account.id]);

  const place = useMutation({
    mutationFn: (body: unknown) => api<HoldView>(`/cash/accounts/${account.id}/holds`, { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: () => {
      toast.success('Hold placed', { description: 'The amount no longer counts as available or withdrawable cash.' });
      key.reset();
      invalidateCash(qc);
      onOpenChange(false);
    },
    onError: (err) => {
      setServerError(err);
      applyFieldErrors(err, form.setError as never);
      if (!(err instanceof ApiError)) toast.error('Could not place the hold');
    },
  });

  const submit = (v: HoldValues) => {
    setServerError(null);
    const parsed = createHoldSchema.safeParse({ kind: v.kind, amount: v.amount, reason: v.reason });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as never);
    place.mutate(parsed.data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Place a hold" description={`${account.ref} · ${account.currency}. A hold blocks cash for a compliance, legal or operational reason until someone releases it.`} size="md">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(submit)} noValidate>
            <FormSection columns={2}>
              <SelectField<HoldValues> name="kind" label="Hold type" required options={HOLD_KINDS.map((k) => ({ value: k, label: HOLD_KIND_LABELS[k] }))} />
              <CurrencyField<HoldValues> name="amount" label="Amount" required currency={account.currency} />
              <FullWidth>
                <TextareaField<HoldValues> name="reason" label="Reason" required rows={3} placeholder="Why this cash is blocked" />
              </FullWidth>
            </FormSection>
            {serverError ? <ServerError error={serverError} className="mt-4" /> : null}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={place.isPending}>
                Place hold
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

/* ── Request a withdrawal ─────────────────────────────────────────────────────────────────────────── */
interface WithdrawalValues {
  amount?: number;
  valueDate: string;
  reason: string;
}

interface InvestorBank {
  bank?: { bankName: string | null; accountHolder: string | null; accountMasked: string | null; currency: string | null } | null;
}

/**
 * Request a withdrawal (maker). The beneficiary is never typed: it is taken from the investor's approved bank details and shown masked.
 * A different cash approver approves it; the cash leaves the ledger only then.
 */
export function WithdrawalDialog({ open, onOpenChange, account, withdrawable }: { open: boolean; onOpenChange: (o: boolean) => void; account: CashAccountView; withdrawable?: string }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const form = useForm<WithdrawalValues>({ defaultValues: { amount: undefined, valueDate: catToday(), reason: '' } });
  const [serverError, setServerError] = React.useState<unknown>(null);
  React.useEffect(() => {
    if (open) {
      form.reset({ amount: undefined, valueDate: catToday(), reason: '' });
      setServerError(null);
      key.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, account.id]);

  // The masked beneficiary the API will use (investor's approved bank details). Read-only; a read failure only hides the preview.
  const bank = useQuery({ queryKey: CASH_KEYS.investorBank(account.investor.id), queryFn: () => api<InvestorBank>(`/investors/${account.investor.id}`), enabled: open, staleTime: 60_000, retry: false });
  const b = bank.data?.bank;
  const hasBank = !!(b && (b.bankName || b.accountMasked));
  const blocked = bank.isSuccess && !hasBank;

  const request = useMutation({
    mutationFn: (body: unknown) => api<WithdrawalView>('/cash/withdrawals', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (w) => {
      toast.success(`Withdrawal ${w?.ref ?? ''} requested`, { description: w ? `To ${w.beneficiaryName} · ${w.beneficiaryBank} · ${w.beneficiaryAccountMasked}. Waiting for an independent approver.` : 'Waiting for an independent approver.' });
      key.reset();
      invalidateCash(qc);
      onOpenChange(false);
    },
    onError: (err) => {
      setServerError(err);
      applyFieldErrors(err, form.setError as never);
      if (!(err instanceof ApiError)) toast.error('Could not request the withdrawal');
    },
  });

  const submit = (v: WithdrawalValues) => {
    setServerError(null);
    const parsed = createWithdrawalSchema.safeParse({ cashAccountId: account.id, amount: v.amount, reason: v.reason, valueDate: v.valueDate });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as never);
    request.mutate(parsed.data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Request a withdrawal" description={`${account.ref} · ${account.name} · ${account.currency}. The cash leaves the ledger only when an independent approver approves.`} size="md">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(submit)} noValidate>
            <div className="mb-4 rounded-[10px] border border-[#e3e9f1] bg-[#f9fbfd] px-3.5 py-3">
              <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#4a5568]">
                <Landmark className="size-3.5" /> Beneficiary · verified, masked
              </div>
              {bank.isLoading ? (
                <div className="mt-1.5 text-[13px] text-muted-foreground">Reading the approved bank details…</div>
              ) : hasBank ? (
                <div className="mt-1.5 text-[13.5px] leading-snug">
                  <div className="font-extrabold">{b?.accountHolder ?? account.investor.legalName}</div>
                  <div className="num text-[#4b5870]">
                    {b?.bankName ?? 'Bank'} · {b?.accountMasked ?? '••••'}
                    {b?.currency ? ` · ${b.currency}` : ''}
                  </div>
                </div>
              ) : blocked ? (
                <div className="mt-1.5 flex items-start gap-2 text-[13px] text-danger">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                  <span>{account.investor.legalName} has no approved bank details on file, so a withdrawal cannot be requested. Add and verify them on the investor record first.</span>
                </div>
              ) : (
                <div className="mt-1.5 text-[13px] text-[#4b5870]">Taken from {account.investor.legalName}&apos;s approved bank details and shown masked once requested. It cannot be typed here.</div>
              )}
            </div>
            <FormSection columns={2}>
              <CurrencyField<WithdrawalValues>
                name="amount"
                label="Amount"
                required
                currency={account.currency}
                help={withdrawable !== undefined ? `Withdrawable now ${money(withdrawable, account.currency)}${isZero(withdrawable) ? ': nothing can be withdrawn at the moment.' : '.'}` : undefined}
              />
              <DateField<WithdrawalValues> name="valueDate" label="Value date" required fromYear={2015} />
              <FullWidth>
                <TextareaField<WithdrawalValues> name="reason" label="Reason" required rows={3} placeholder="Why the client is withdrawing" />
              </FullWidth>
            </FormSection>
            <Notice tone="blue" className="mt-4">
              Maker is not checker: a different user with cash approval authority approves this request. Approval re-checks the investor&apos;s eligibility and the available amount.
            </Notice>
            {serverError ? <ServerError error={serverError} className="mt-4" /> : null}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={request.isPending} disabled={blocked}>
                Request withdrawal
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
