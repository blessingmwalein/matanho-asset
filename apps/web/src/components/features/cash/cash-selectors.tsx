'use client';

import * as React from 'react';
import { format, parse } from 'date-fns';
import { CalendarIcon } from 'lucide-react';
import type { CashAccountView, StatementImportView } from '@nexus/shared';
import { useCatClock } from '@/lib/cat-time';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/controls';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/menus';
import { OsCard } from '@/components/os/os-ui';
import { catDateTime, catTime, sameCatDay } from './cash-model';

const triggerCls = 'h-[46px] rounded-[10px] border-[#d5deea] bg-white px-[14px] text-[14.5px] font-normal text-black';

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('grid min-w-0 content-start gap-2', className)}>
      <div className="text-[14px] font-extrabold leading-none text-black">{label}</div>
      {children}
    </div>
  );
}

/** "26 AUG 2026" (CAT clock) → "26 Aug 2026" */
const titleMonth = (d: string) => d.replace(/^(\d{1,2}) ([A-Z]{3}) /, (_m, dd: string, mon: string) => `${dd} ${mon[0]}${mon.slice(1).toLowerCase()} `);

function AccountLabel({ a }: { a: CashAccountView }) {
  return (
    <>
      {a.ref} · {a.name}
      {a.maskedNumber ? ` ${a.maskedNumber}` : ''}
    </>
  );
}

/**
 * Selector card (reference): Client, Portfolio, Cash account, Currency, As of, and the "Ledger current" status of the latest external statement.
 * Choosing a client narrows the portfolios, then the accounts; the pick is kept in the URL by the caller.
 */
export function SelectorCard({
  accounts,
  loading,
  account,
  asOf,
  onAccount,
  onAsOf,
  latestStatement,
  statementsLoading,
  ledgerOk,
}: {
  accounts: CashAccountView[];
  loading: boolean;
  account?: CashAccountView;
  /** YYYY-MM-DD when the viewer picked a past date; undefined = live */
  asOf?: string;
  onAccount: (id: string) => void;
  onAsOf: (d: string | undefined) => void;
  latestStatement?: StatementImportView | null;
  statementsLoading: boolean;
  /** false when the ledger does not balance or disagrees with the portfolio cash holding */
  ledgerOk: boolean;
}) {
  const clock = useCatClock();

  const clients = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const a of accounts) m.set(a.investor.id, a.investor.legalName);
    return [...m].map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name));
  }, [accounts]);
  const clientId = account?.investor.id;
  const portfolios = React.useMemo(() => {
    const m = new Map<string, { id: string; label: string }>();
    for (const a of accounts) if (a.investor.id === clientId) m.set(a.portfolio.id, { id: a.portfolio.id, label: a.portfolio.name });
    return [...m.values()];
  }, [accounts, clientId]);
  const portfolioId = account?.portfolio.id;
  const ofPortfolio = React.useMemo(() => accounts.filter((a) => a.portfolio.id === portfolioId), [accounts, portfolioId]);

  const pickClient = (id: string) => {
    const mine = accounts.filter((a) => a.investor.id === id);
    const next = mine.find((a) => a.currency === account?.currency) ?? mine[0];
    if (next) onAccount(next.id);
  };
  const pickPortfolio = (id: string) => {
    const mine = accounts.filter((a) => a.portfolio.id === id);
    const next = mine.find((a) => a.currency === account?.currency) ?? mine[0];
    if (next) onAccount(next.id);
  };
  const pickCurrency = (ccy: string) => {
    const next = ofPortfolio.find((a) => a.currency === ccy);
    if (next) onAccount(next.id);
  };

  const [open, setOpen] = React.useState(false);
  const picked = asOf ? parse(asOf, 'yyyy-MM-dd', new Date()) : undefined;
  const asOfText = asOf ? `${format(picked!, 'dd MMM yyyy')} · end of day CAT` : clock ? `${titleMonth(clock.date)} · ${clock.time} CAT` : 'Now';

  const when = latestStatement ? (sameCatDay(latestStatement.createdAt) ? `${catTime(latestStatement.createdAt)} CAT` : catDateTime(latestStatement.createdAt)) : null;
  const dot = !ledgerOk ? 'bg-[#e24c63]' : latestStatement ? 'bg-[#0f9d6c]' : 'bg-[#9ba7b8]';

  return (
    <OsCard className="px-[18px] py-4">
      <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1.1fr)_minmax(0,1.35fr)_minmax(0,.7fr)_minmax(0,1fr)_minmax(14.5rem,1.15fr)] xl:items-end">
        <Field label="Client">
          <Select value={clientId ?? ''} onValueChange={pickClient} disabled={loading || clients.length === 0}>
            <SelectTrigger aria-label="Client" className={triggerCls}>
              <SelectValue placeholder={loading ? 'Loading…' : 'No clients'} />
            </SelectTrigger>
            <SelectContent>
              {clients.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Portfolio">
          <Select value={portfolioId ?? ''} onValueChange={pickPortfolio} disabled={loading || portfolios.length === 0}>
            <SelectTrigger aria-label="Portfolio" className={triggerCls}>
              <SelectValue placeholder="No portfolios" />
            </SelectTrigger>
            <SelectContent>
              {portfolios.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Cash account">
          <Select value={account?.id ?? ''} onValueChange={onAccount} disabled={loading || ofPortfolio.length === 0}>
            <SelectTrigger aria-label="Cash account" className={triggerCls}>
              <SelectValue placeholder="No cash accounts" />
            </SelectTrigger>
            <SelectContent>
              {ofPortfolio.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  <AccountLabel a={a} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Currency">
          <Select value={account?.currency ?? ''} onValueChange={pickCurrency} disabled={loading || ofPortfolio.length === 0}>
            <SelectTrigger aria-label="Currency" className={triggerCls}>
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {ofPortfolio.map((a) => (
                <SelectItem key={a.id} value={a.currency}>
                  {a.currency}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="As of">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button type="button" aria-label="As of" className={cn('flex w-full items-center justify-between gap-2 rounded-[10px] border bg-white px-[14px] text-left text-[14.5px] outline-none transition-colors hover:border-[#c0cbdb] focus-visible:ring-[3px] focus-visible:ring-primary/12', 'h-[46px] border-[#d5deea]')}>
                <span className="num min-w-0 truncate" suppressHydrationWarning>
                  {asOfText}
                </span>
                <CalendarIcon className="size-4 shrink-0 text-ink-3" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-2" align="start">
              <Calendar
                mode="single"
                captionLayout="dropdown"
                startMonth={new Date(2015, 0)}
                endMonth={new Date(new Date().getFullYear() + 1, 11)}
                selected={picked}
                defaultMonth={picked}
                onSelect={(d) => {
                  onAsOf(d ? format(d, 'yyyy-MM-dd') : undefined);
                  setOpen(false);
                }}
              />
              <div className="mt-1 flex items-center justify-between gap-2 border-t border-[#eceff4] px-1 pt-2">
                <span className="text-[11.5px] text-[#6d7a8f]">Balances count journals with a value date up to the end of the chosen day (CAT).</span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!asOf}
                  onClick={() => {
                    onAsOf(undefined);
                    setOpen(false);
                  }}
                >
                  Now
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </Field>
        <div className="flex min-w-0 items-center gap-3 sm:col-span-2 md:col-span-3 xl:col-span-1 xl:border-l xl:border-[#e3e9f1] xl:pl-5 xl:pt-0">
          <span className={cn('mt-0.5 size-[7px] shrink-0 self-start rounded-full xl:mt-1.5', dot)} aria-hidden />
          <div className="min-w-0 leading-snug">
            <div className="text-[14px] font-extrabold text-black">{ledgerOk ? 'Ledger current' : 'Ledger needs attention'}</div>
            <div className="text-[13.5px] text-[#27324a]">{statementsLoading ? 'Checking the latest statement…' : when ? `External statement received ${when}` : 'No statement imported yet'}</div>
          </div>
        </div>
      </div>
    </OsCard>
  );
}
