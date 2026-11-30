'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Info, Search } from 'lucide-react';
import {
  JOURNAL_SOURCE_LABELS,
  LEDGER_ACCOUNT_LABELS,
  MANUAL_JOURNAL_SOURCES,
  createManualJournalSchema,
  type CashAccountView,
  type LedgerJournalView,
  type LedgerPage,
  type JournalSource,
} from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { CurrencyField, DateField, FormSection, FullWidth, RadioGroupField, SelectField, TextField, TextareaField } from '@/components/form/fields';
import { setZodErrors, todayIso } from '@/components/features/portfolios/form-utils';
import { CASH_KEYS, catToday, codeAmount, invalidateCash, manualCounterAccount, shortName, sourceEvent } from './cash-model';
import { JournalChip, Notice, ServerError } from './cash-ui';

interface JournalValues {
  source: JournalSource;
  direction: 'IN' | 'OUT';
  amount?: number;
  valueDate: string;
  description: string;
  evidenceRef: string;
}
const blank = (): JournalValues => ({ source: 'CLIENT_DEPOSIT', direction: 'IN', amount: undefined, valueDate: catToday() || todayIso(), description: '', evidenceRef: '' });

/** Direction each manual source implies (a deposit and a dividend bring cash in, an external fee takes it out). Adjustments are free. */
const FIXED_DIRECTION: Partial<Record<JournalSource, 'IN' | 'OUT'>> = { CLIENT_DEPOSIT: 'IN', DIVIDEND: 'IN', EXTERNAL_FEE: 'OUT' };

/**
 * New controlled journal (maker). Created PENDING_APPROVAL: it posts only when a different person with cash approval authority approves.
 * The two balanced lines are previewed from the posting rules before submission.
 */
export function NewJournalDialog({ open, onOpenChange, account, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; account: CashAccountView; onCreated?: (id: string) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const form = useForm<JournalValues>({ defaultValues: blank() });
  const [serverError, setServerError] = React.useState<unknown>(null);
  React.useEffect(() => {
    if (open) {
      form.reset(blank());
      setServerError(null);
      key.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, account.id]);

  const source = form.watch('source');
  const direction = form.watch('direction');
  const amount = form.watch('amount');
  const fixed = FIXED_DIRECTION[source];
  React.useEffect(() => {
    if (fixed) form.setValue('direction', fixed);
  }, [fixed, form]);

  const preview = React.useMemo(() => {
    const counter = manualCounterAccount(source);
    const a = typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount.toFixed(2) : '0.00';
    return direction === 'IN'
      ? [
          { account: 'CLIENT_CASH', debit: a, credit: '0.00' },
          { account: counter, debit: '0.00', credit: a },
        ]
      : [
          { account: counter, debit: a, credit: '0.00' },
          { account: 'CLIENT_CASH', debit: '0.00', credit: a },
        ];
  }, [source, direction, amount]);

  const create = useMutation({
    mutationFn: (body: unknown) => api<LedgerJournalView>('/cash/journals', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (j) => {
      toast.success(`Journal ${j?.ref ?? ''} created`, { description: 'Pending approval by an independent approver.' });
      key.reset();
      invalidateCash(qc);
      onOpenChange(false);
      if (j?.id) onCreated?.(j.id);
    },
    onError: (err) => {
      setServerError(err);
      applyFieldErrors(err, form.setError as never);
      if (!(err instanceof ApiError)) toast.error('Could not create the journal');
    },
  });

  const submit = (v: JournalValues) => {
    setServerError(null);
    const parsed = createManualJournalSchema.safeParse({ cashAccountId: account.id, source: v.source, direction: v.direction, amount: v.amount, valueDate: v.valueDate, description: v.description, evidenceRef: v.evidenceRef });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as never);
    create.mutate(parsed.data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New controlled journal" description={`${account.ref} · ${account.name} · ${account.currency}. Created as a draft for approval; it posts to the immutable ledger only after an independent approver signs it off.`} size="lg">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(submit)} noValidate>
            <Notice tone="blue" className="mb-4 flex items-start gap-2">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              <span>Maker is not checker: you cannot approve a journal you created. Every manual journal needs supporting evidence (bank advice, statement line or document reference).</span>
            </Notice>
            <FormSection columns={2}>
              <SelectField<JournalValues> name="source" label="Source" required options={MANUAL_JOURNAL_SOURCES.map((s) => ({ value: s, label: JOURNAL_SOURCE_LABELS[s] }))} />
              <RadioGroupField<JournalValues>
                name="direction"
                label="Direction"
                required
                disabled={!!fixed}
                inline
                help={fixed ? 'Fixed by the source.' : undefined}
                options={[
                  { value: 'IN', label: 'Cash in' },
                  { value: 'OUT', label: 'Cash out' },
                ]}
              />
              <CurrencyField<JournalValues> name="amount" label="Amount" required currency={account.currency} />
              <DateField<JournalValues> name="valueDate" label="Value date" required fromYear={2015} />
              <FullWidth>
                <TextField<JournalValues> name="description" label="Description" required placeholder="What this movement is" />
              </FullWidth>
              <FullWidth>
                <TextareaField<JournalValues> name="evidenceRef" label="Evidence reference" required rows={2} placeholder="Bank advice no., statement line or document reference" />
              </FullWidth>
            </FormSection>

            <div className="mt-4 overflow-hidden rounded-[10px] border border-[#e3e9f1]">
              <div className="border-b border-[#e3e9f1] bg-[#f9fbfd] px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#4a5568]">Posting preview · balanced lines</div>
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="text-left text-[11px] font-bold text-ink-3">
                    <th className="px-3 py-1.5">Account</th>
                    <th className="px-3 py-1.5 text-right">Debit</th>
                    <th className="px-3 py-1.5 text-right">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.map((l, i) => (
                    <tr key={i} className="border-t border-[#eceff4]">
                      <td className="px-3 py-1.5 font-medium">{LEDGER_ACCOUNT_LABELS[l.account as keyof typeof LEDGER_ACCOUNT_LABELS] ?? l.account}</td>
                      <td className="num px-3 py-1.5 text-right">{codeAmount(l.debit, account.currency)}</td>
                      <td className="num px-3 py-1.5 text-right">{codeAmount(l.credit, account.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {serverError ? <ServerError error={serverError} className="mt-4" /> : null}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={create.isPending}>
                Submit for approval
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Trace source: find a journal from the business event behind it (order, deposit, withdrawal, transaction reference) or from its own reference,
 * then open it to see its lines and the link back to the source.
 */
export function TraceDialog({ open, onOpenChange, account, onOpenJournal }: { open: boolean; onOpenChange: (o: boolean) => void; account: CashAccountView; onOpenJournal: (id: string) => void }) {
  const [q, setQ] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  React.useEffect(() => {
    if (open) setQ('');
  }, [open]);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const params = { q: debounced || undefined, page: 1, pageSize: 10 };
  const res = useQuery({ queryKey: CASH_KEYS.ledger(account.id, { trace: params }), queryFn: () => api<LedgerPage>(`/cash/accounts/${account.id}/ledger`, { query: params }), enabled: open, placeholderData: keepPreviousData });
  const rows = res.data?.data ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Trace source" description="Search by journal reference or by the source event (order, deposit, withdrawal or transaction reference)." size="lg">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. JRN-260826-031, ORD-000022, WD-000001"
            aria-label="Journal or source reference"
            className="h-10 w-full rounded-md border border-input bg-surface pl-9 pr-3 text-[13px] outline-none placeholder:text-ink-3 focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
          />
        </div>
        <div className="mt-3 overflow-hidden rounded-[10px] border border-[#e3e9f1]">
          {res.isLoading ? (
            <div className="p-4 text-[13px] text-muted-foreground">Searching the ledger…</div>
          ) : res.error ? (
            <div className="p-4 text-[13px] text-danger">{(res.error as Error).message}</div>
          ) : rows.length === 0 ? (
            <div className="p-4 text-[13px] text-muted-foreground">{debounced ? 'No journal on this account matches that reference.' : 'No journals on this account yet.'}</div>
          ) : (
            <ul className="divide-y divide-[#eceff4]">
              {rows.map((j) => {
                const [a, b] = sourceEvent(j);
                return (
                  <li key={j.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenJournal(j.id);
                      }}
                      className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left outline-none hover:bg-[#f9fbfd] focus-visible:bg-primary-soft"
                    >
                      <span className="min-w-0">
                        <span className="num block text-[13px] font-extrabold">{j.ref}</span>
                        <span className="block truncate text-[12px] text-[#6d7a8f]">
                          {a} · {b} · {shortName(j.maker.name)}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-3">
                        <span className="num text-[13px] font-bold">{j.cashLine ? codeAmount(j.cashLine.signed, j.cashLine.currency) : '—'}</span>
                        <JournalChip status={j.status} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
