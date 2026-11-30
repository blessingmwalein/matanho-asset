'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileUp, Search } from 'lucide-react';
import { STATEMENT_CSV_COLUMNS, formatDate, importStatementSchema, type CashAccountView, type LedgerPage, type StatementImportView, type StatementLineView } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { CurrencyField, DateField, FormSection, FullWidth, TextField, TextareaField } from '@/components/form/fields';
import { setZodErrors } from '@/components/features/portfolios/form-utils';
import { CASH_KEYS, catToday, codeAmount, invalidateCash, toCents } from './cash-model';
import { JournalChip, Notice, ServerError } from './cash-ui';

const EXAMPLE = ['date,description,reference,amount', '2026-08-26,Client deposit,DEP-49021,480.00', '26/08/2026,Custodian fee,FEE-8821,"-6,420.00"'].join('\n');

const COLUMN_HELP: Record<(typeof STATEMENT_CSV_COLUMNS)[number], string> = {
  date: 'Value date: 2026-08-26 or 26/08/2026',
  description: 'Narrative on the bank statement',
  reference: 'Bank or customer reference (used for duplicate detection)',
  amount: 'Signed: positive = money in, negative = money out; thousands separators allowed',
};

interface ImportValues {
  fileName: string;
  csv: string;
  asOf: string;
  openingBalance?: number;
  closingBalance?: number;
}
const blank = (): ImportValues => ({ fileName: '', csv: '', asOf: catToday(), openingBalance: undefined, closingBalance: undefined });

/**
 * Import a bank / custodian statement for the account from a CSV file or pasted text (columns date, description, reference, amount).
 * The API refuses the whole file on any error and names the offending line numbers; nothing is imported then.
 */
export function ImportStatementDialog({ open, onOpenChange, account, onImported }: { open: boolean; onOpenChange: (o: boolean) => void; account: CashAccountView; onImported?: (id: string) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const form = useForm<ImportValues>({ defaultValues: blank() });
  const [serverError, setServerError] = React.useState<unknown>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (open) {
      form.reset(blank());
      setServerError(null);
      key.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, account.id]);

  const csv = form.watch('csv');
  const rows = React.useMemo(() => Math.max(0, csv.split(/\r?\n/).filter((l) => l.trim()).length - 1), [csv]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2_000_000) return form.setError('csv', { type: 'validate', message: 'The file is larger than 2 MB' });
    const text = await file.text();
    form.setValue('csv', text, { shouldDirty: true });
    form.setValue('fileName', file.name);
    form.clearErrors('csv');
  };

  const imp = useMutation({
    mutationFn: (body: unknown) => api<StatementImportView & { skippedDuplicates?: number }>('/cash/statements', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (s) => {
      const skipped = s?.skippedDuplicates ? ` · ${s.skippedDuplicates} duplicate${s.skippedDuplicates === 1 ? '' : 's'} skipped` : '';
      toast.success(`Statement ${s?.ref ?? ''} imported`, { description: s ? `${s.lineCount} lines · ${s.matchedCount} matched or suggested · ${s.unmatchedCount} unmatched${skipped}` : undefined });
      key.reset();
      invalidateCash(qc);
      onOpenChange(false);
      if (s?.id) onImported?.(s.id);
    },
    onError: (err) => {
      // the server names the offending lines (shown under the form); nothing was imported
      setServerError(err);
      if (!(err instanceof ApiError)) toast.error('Could not import the statement');
    },
  });

  const submit = (v: ImportValues) => {
    setServerError(null);
    const parsed = importStatementSchema.safeParse({
      cashAccountId: account.id,
      fileName: v.fileName.trim() || 'pasted-statement.csv',
      csv: v.csv,
      asOf: v.asOf || undefined,
      openingBalance: v.openingBalance,
      closingBalance: v.closingBalance,
    });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as never);
    imp.mutate(parsed.data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Import statement" description={`${account.ref} · ${account.name} · ${account.currency}. Choose a CSV file or paste its text. Suggested matches are made against posted journals; nothing is changed in the ledger.`} size="lg">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(submit)} noValidate>
            <div className="mb-4 overflow-hidden rounded-[10px] border border-[#e3e9f1]">
              <div className="border-b border-[#e3e9f1] bg-[#f9fbfd] px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#4a5568]">CSV columns (first row is the header)</div>
              <dl className="divide-y divide-[#eceff4] text-[12.5px]">
                {STATEMENT_CSV_COLUMNS.map((c) => (
                  <div key={c} className="grid grid-cols-[88px_minmax(0,1fr)] gap-3 px-3 py-1.5">
                    <dt className="num font-extrabold">{c}</dt>
                    <dd className="text-[#4b5870]">{COLUMN_HELP[c]}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
              <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" className="sr-only" aria-label="Choose a CSV file" onChange={(e) => void pick(e.target.files?.[0])} />
              <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
                <FileUp /> Choose CSV file
              </Button>
              <Button type="button" variant="tertiary" onClick={() => form.setValue('csv', EXAMPLE, { shouldDirty: true })}>
                Insert example
              </Button>
              <span className="num text-[12px] text-muted-foreground">{rows > 0 ? `${rows} data row${rows === 1 ? '' : 's'} detected` : 'No rows yet'}</span>
            </div>

            <FormSection columns={2}>
              <FullWidth>
                <TextareaField<ImportValues> name="csv" label="Statement CSV" required rows={7} placeholder={EXAMPLE} />
              </FullWidth>
              <TextField<ImportValues> name="fileName" label="File name" optional placeholder="pasted-statement.csv" />
              <DateField<ImportValues> name="asOf" label="Statement date" optional fromYear={2015} />
              <CurrencyField<ImportValues> name="openingBalance" label="Opening balance" optional currency={account.currency} help="As printed on the statement." />
              <CurrencyField<ImportValues> name="closingBalance" label="Closing balance" optional currency={account.currency} help="Compared with the ledger after import." />
            </FormSection>

            {serverError ? <ServerError error={serverError} className="mt-4" /> : null}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={imp.isPending}>
                Import statement
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Match a statement line to a posted journal by hand: lists posted journals of the account (those with the same signed amount first)
 * and confirms the pick.
 */
export function MatchDialog({ open, onOpenChange, account, line, statementId }: { open: boolean; onOpenChange: (o: boolean) => void; account: CashAccountView; line: StatementLineView | null; statementId: string }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [q, setQ] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  React.useEffect(() => {
    if (open) {
      setQ('');
      key.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, line?.id]);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const params = { status: 'POSTED', q: debounced || undefined, page: 1, pageSize: 25 };
  const res = useQuery({ queryKey: CASH_KEYS.ledger(account.id, { match: params }), queryFn: () => api<LedgerPage>(`/cash/accounts/${account.id}/ledger`, { query: params }), enabled: open, placeholderData: keepPreviousData });
  const target = line ? toCents(line.amount) : 0n;
  const rows = React.useMemo(() => {
    const list = [...(res.data?.data ?? [])];
    return list.sort((a, b) => Number(toCents(b.cashLine?.signed) === target) - Number(toCents(a.cashLine?.signed) === target));
  }, [res.data, target]);

  const match = useMutation({
    mutationFn: (journalId: string) => api(`/cash/statement-lines/${line!.id}/match`, { method: 'POST', body: { journalId }, idempotencyKey: key.get() }),
    onSuccess: () => {
      toast.success('Statement line matched');
      key.reset();
      invalidateCash(qc);
      void qc.invalidateQueries({ queryKey: CASH_KEYS.statement(statementId) });
      onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not match the line'),
  });

  if (!line) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Match statement line" description={`${formatDate(line.valueDate)} · ${line.description} · ${codeAmount(line.amount, account.currency, true)}`} size="lg">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search posted journals by reference"
            aria-label="Search journals"
            className="h-10 w-full rounded-md border border-input bg-surface pl-9 pr-3 text-[13px] outline-none placeholder:text-ink-3 focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
          />
        </div>
        <Notice tone="blue" className="mt-3">
          Journals with the same signed amount to the cent are listed first. A match records that the bank statement evidences the journal; it does not change the ledger.
        </Notice>
        <div className="mt-3 overflow-hidden rounded-[10px] border border-[#e3e9f1]">
          {res.isLoading ? (
            <div className="p-4 text-[13px] text-muted-foreground">Loading posted journals…</div>
          ) : rows.length === 0 ? (
            <div className="p-4 text-[13px] text-muted-foreground">No posted journal found.</div>
          ) : (
            <ul className="divide-y divide-[#eceff4]">
              {rows.map((j) => {
                const same = toCents(j.cashLine?.signed) === target;
                return (
                  <li key={j.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="num text-[13px] font-extrabold">
                        {j.ref} {same && <span className="ml-1 rounded bg-[#e6f6ef] px-1.5 py-0.5 text-[11px] font-bold text-[#087a61]">Same amount</span>}
                      </div>
                      <div className="truncate text-[12px] text-[#6d7a8f]">
                        {formatDate(j.valueDate)} · {j.description}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="num text-[13px] font-bold">{j.cashLine ? codeAmount(j.cashLine.signed, j.cashLine.currency) : '—'}</span>
                      <JournalChip status={j.status} />
                      <Button size="sm" variant="secondary" loading={match.isPending && match.variables === j.id} onClick={() => match.mutate(j.id)}>
                        Match
                      </Button>
                    </div>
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
