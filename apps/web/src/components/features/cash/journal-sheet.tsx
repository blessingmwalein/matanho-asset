'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Check, CircleAlert, CircleCheck, Undo2, X } from 'lucide-react';
import { JOURNAL_SOURCE_LABELS, LEDGER_ACCOUNT_LABELS, P, formatDate, type CashAccountView, type LedgerJournalView } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/controls';
import { ErrorState } from '@/components/nx/layout';
import { CASH_KEYS, RECON_LABEL, catDateTime, codeAmount, fromCents, shortName, sourceEvent, sumCents, type CashTab } from './cash-model';
import { Hint, JournalChip, Notice, Signed } from './cash-ui';
import { ReasonDialog, type ReasonAction } from './reason-dialog';

function Fact({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <div className="text-[11px] font-extrabold uppercase tracking-[0.05em] text-[#6d7a8f]">{label}</div>
      <div className="mt-1 text-[13.5px] font-semibold leading-snug text-black [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

/**
 * Journal drawer: the full double-entry lines, the source it came from, the reversal chain, and the actions the caller may take
 * (approve or reject a pending journal, reverse a posted one). Posted journals are never edited. Hints only: the API enforces every rule.
 */
export function JournalSheet({ journalId, account, onClose, onOpenJournal, onOpenTab }: { journalId: string | null; account: CashAccountView; onClose: () => void; onOpenJournal: (id: string) => void; onOpenTab: (t: CashTab) => void }) {
  const can = useCan();
  const me = useSession().data?.id;
  const res = useQuery({ queryKey: CASH_KEYS.journal(journalId ?? ''), queryFn: () => api<LedgerJournalView>(`/cash/journals/${journalId}`), enabled: !!journalId });
  const j = res.data;
  const [dialog, setDialog] = React.useState<ReasonAction | null>(null);

  const canApprove = can(P.CASH_APPROVE);
  const canManage = can(P.CASH_MANAGE);
  const isMaker = !!j && !!me && j.maker.id === me;

  const lines = j?.lines ?? [];
  const debits = sumCents(lines.map((l) => l.debit));
  const credits = sumCents(lines.map((l) => l.credit));
  const balanced = debits === credits;
  const ccy = j?.cashLine?.currency ?? lines[0]?.currency ?? account.currency;

  const approve = (): ReasonAction => ({
    title: `Approve ${j!.ref}`,
    description: 'Approving posts the journal to the immutable ledger. A posted journal can never be edited or deleted, only reversed.',
    label: 'Approval note',
    placeholder: 'Optional note for the audit trail',
    confirmLabel: 'Approve and post',
    minLength: 0,
    path: `journals/${j!.id}/approve`,
    bodyKey: 'note',
    successMessage: `Journal ${j!.ref} posted`,
    booked: true,
    notice: j!.reversalOf ? (
      <>Approving this reversal marks {j!.reversalOf.ref} as Reversed and restores the balance it changed.</>
    ) : undefined,
  });
  const reject = (): ReasonAction => ({
    title: `Reject ${j!.ref}`,
    description: 'The journal will not be posted. The maker sees your reason.',
    label: 'Reason',
    placeholder: 'Why this journal is rejected',
    confirmLabel: 'Reject journal',
    tone: 'destructive',
    minLength: 3,
    path: `journals/${j!.id}/reject`,
    bodyKey: 'note',
    successMessage: `Journal ${j!.ref} rejected`,
  });
  const reverse = (): ReasonAction => ({
    title: `Reverse ${j!.ref}`,
    description: 'Creates a reversing journal that mirrors every line of this one and points back at it. It needs the same independent approval before it posts.',
    label: 'Reason for the reversal',
    placeholder: 'Why this journal is being reversed',
    confirmLabel: 'Create reversal',
    minLength: 5,
    path: `journals/${j!.id}/reverse`,
    bodyKey: 'reason',
    successMessage: 'Reversal created, pending approval',
    notice: 'The original stays POSTED until the reversal is approved by someone other than you.',
  });

  const pending = j?.status === 'PENDING_APPROVAL';
  const reversible = j?.status === 'POSTED' && !j.reversedBy && j.source !== 'REVERSAL';

  return (
    <>
      <Sheet open={!!journalId} onOpenChange={(o) => !o && onClose()}>
        {journalId && (
          <SheetContent eyebrow={j ? `${JOURNAL_SOURCE_LABELS[j.source]} · ${account.ref}` : 'Journal'} title={j?.ref ?? 'Journal'} description={j ? <JournalChip status={j.status} /> : undefined} width="lg">
            {res.isLoading ? (
              <div className="space-y-3 p-5">
                <Skeleton className="h-6 w-1/2" />
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-32 w-full" />
              </div>
            ) : res.error || !j ? (
              <ErrorState message={(res.error as Error | null)?.message ?? 'The journal could not be loaded.'} onRetry={() => res.refetch()} />
            ) : (
              <div className="space-y-4 px-5 py-4">
                <div className="rounded-[12px] border border-[#e3e9f1] bg-[#f9fbfd] p-4">
                  <div className="text-[14px] font-semibold leading-snug">{j.description}</div>
                  <div className="mt-3 flex items-baseline justify-between gap-3">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.05em] text-[#6d7a8f]">Signed cash on {account.ref}</span>
                    {j.cashLine ? <Signed value={j.cashLine.signed} currency={j.cashLine.currency} className="text-[22px] font-extrabold" /> : <span>—</span>}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 sm:grid-cols-3">
                  <Fact label="Source event">
                    {sourceEvent(j)[0]}
                    <div className="num text-[12.5px] font-normal text-[#4b5870]">{sourceEvent(j)[1]}</div>
                  </Fact>
                  <Fact label="Value date">{formatDate(j.valueDate)}</Fact>
                  <Fact label="Posted at (CAT)">{j.postedAt ? catDateTime(j.postedAt) : 'Not posted'}</Fact>
                  <Fact label="Maker">{j.maker.name ?? '—'}</Fact>
                  <Fact label="Checker">{j.checker?.name ?? (pending ? 'Waiting for an approver' : '—')}</Fact>
                  <Fact label="Recon">{RECON_LABEL[j.reconStatus]}</Fact>
                  <Fact label="Evidence reference" className="col-span-2 sm:col-span-3">
                    {j.evidenceRef ?? 'None (system journal)'}
                  </Fact>
                  {j.decisionNote && (
                    <Fact label="Decision note" className="col-span-2 sm:col-span-3">
                      {j.decisionNote}
                    </Fact>
                  )}
                </div>

                <div className="overflow-hidden rounded-[12px] border border-[#e3e9f1]">
                  <div className="flex items-center justify-between gap-3 border-b border-[#e3e9f1] bg-[#f9fbfd] px-3.5 py-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#4a5568]">Double-entry lines</span>
                    <span className={cn('inline-flex items-center gap-1.5 text-[12.5px] font-bold', balanced ? 'text-[#0b7a52]' : 'text-[#b32b43]')}>
                      {balanced ? <CircleCheck className="size-4" /> : <CircleAlert className="size-4" />}
                      {balanced ? 'Balanced' : 'Out of balance'}
                    </span>
                  </div>
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="text-left text-[11px] font-bold text-ink-3">
                        <th className="px-3.5 py-2">Account</th>
                        <th className="px-3 py-2 text-right">Debit</th>
                        <th className="px-3.5 py-2 text-right">Credit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l) => (
                        <tr key={l.id} className={cn('border-t border-[#eceff4]', l.isCashLine && 'bg-[#f4f8ff]')}>
                          <td className="px-3.5 py-2.5 font-medium">
                            {LEDGER_ACCOUNT_LABELS[l.account as keyof typeof LEDGER_ACCOUNT_LABELS] ?? l.account}
                            {l.isCashLine && <span className="ml-2 rounded bg-[#dfe9ff] px-1.5 py-0.5 text-[10.5px] font-extrabold uppercase text-[#2052dc]">Cash line</span>}
                          </td>
                          <td className="num px-3 py-2.5 text-right">{codeAmount(l.debit, l.currency)}</td>
                          <td className="num px-3.5 py-2.5 text-right">{codeAmount(l.credit, l.currency)}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-[#dde4ed] bg-[#f9fbfd] font-extrabold">
                        <td className="px-3.5 py-2.5">Total</td>
                        <td className="num px-3 py-2.5 text-right">{codeAmount(fromCents(debits), ccy)}</td>
                        <td className="num px-3.5 py-2.5 text-right">{codeAmount(fromCents(credits), ccy)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="rounded-[12px] border border-[#e3e9f1] p-4">
                  <div className="mb-2.5 text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#4a5568]">Trace</div>
                  <ul className="space-y-2 text-[13.5px]">
                    <li className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[#4b5870]">Source</span>
                      {j.sourceLink ? (
                        j.sourceLink.kind === 'WITHDRAWAL' ? (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenTab('withdrawals');
                            }}
                            className="inline-flex items-center gap-1 font-bold text-[#245cff] hover:underline"
                          >
                            Withdrawal {j.sourceLink.label} <ArrowUpRight className="size-3.5" />
                          </button>
                        ) : (
                          <Link href={j.sourceLink.kind === 'ORDER' ? '/internal/orders' : '/internal/activity'} className="inline-flex items-center gap-1 font-bold text-[#245cff] hover:underline">
                            {j.sourceLink.kind === 'ORDER' ? 'Order' : 'Transaction'} {j.sourceLink.label} <ArrowUpRight className="size-3.5" />
                          </Link>
                        )
                      ) : (
                        <span className="num font-semibold">{j.sourceRef ?? JOURNAL_SOURCE_LABELS[j.source]}</span>
                      )}
                    </li>
                    {j.reversalOf && (
                      <li className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#4b5870]">Reverses</span>
                        <button type="button" onClick={() => onOpenJournal(j.reversalOf!.id)} className="num font-bold text-[#245cff] hover:underline">
                          {j.reversalOf.ref}
                        </button>
                      </li>
                    )}
                    {j.reversedBy && (
                      <li className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#4b5870]">Reversed by</span>
                        <button type="button" onClick={() => onOpenJournal(j.reversedBy!.id)} className="num font-bold text-[#245cff] hover:underline">
                          {j.reversedBy.ref}
                        </button>
                      </li>
                    )}
                    <li className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[#4b5870]">Prepared / approved by</span>
                      <span className="font-semibold">
                        {shortName(j.maker.name)} / {j.checker ? shortName(j.checker.name) : '—'}
                      </span>
                    </li>
                  </ul>
                </div>

                {pending && isMaker && <Notice tone="amber">You created this journal. A different person with cash approval authority must approve it (maker is not checker).</Notice>}
                {j.status === 'POSTED' && <Notice tone="blue">Posted journals are immutable. To correct this entry, reverse it: the reversal needs the same independent approval.</Notice>}

                <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#eceff4] pt-4">
                  {pending && (
                    <>
                      <Hint text={!canApprove ? 'Needs the cash.approve permission' : undefined}>
                        <Button variant="destructive" disabled={!canApprove} onClick={() => setDialog(reject())}>
                          <X /> Reject
                        </Button>
                      </Hint>
                      <Hint text={!canApprove ? 'Needs the cash.approve permission' : isMaker ? 'You created this journal: an independent approver must post it' : undefined}>
                        <Button variant="primary" disabled={!canApprove || isMaker} onClick={() => setDialog(approve())}>
                          <Check /> Approve and post
                        </Button>
                      </Hint>
                    </>
                  )}
                  {reversible && (
                    <Hint text={!canManage ? 'Needs the cash.manage permission' : undefined}>
                      <Button variant="secondary" disabled={!canManage} onClick={() => setDialog(reverse())}>
                        <Undo2 /> Reverse journal
                      </Button>
                    </Hint>
                  )}
                </div>
              </div>
            )}
          </SheetContent>
        )}
      </Sheet>
      <ReasonDialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)} action={dialog} />
    </>
  );
}
