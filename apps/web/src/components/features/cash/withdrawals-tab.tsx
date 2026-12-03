'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpFromLine, Check, X } from 'lucide-react';
import { P, WITHDRAWAL_STATUSES, WITHDRAWAL_STATUS_LABELS, formatDate, type CashAccountView, type WithdrawalView } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan, useSession } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { ExportMenu } from '@/components/os/export-menu';
import { OsCard, PillTabs } from '@/components/os/os-ui';
import { CASH_KEYS, catDateTime, money, rowsOf, shortName } from './cash-model';
import { DotTitle, Hint, SimpleTable, TableBox, Td, WithdrawalChip } from './cash-ui';
import { WithdrawalDialog } from './money-dialogs';
import { ReasonDialog, type ReasonAction } from './reason-dialog';

const FILTERS = [{ key: 'ALL', label: 'All' }, ...WITHDRAWAL_STATUSES.map((s) => ({ key: s as string, label: s === 'PENDING_APPROVAL' ? 'Pending' : s[0] + s.slice(1).toLowerCase() }))];

/** Why the caller cannot decide a pending withdrawal (the API computes `actions`; this words the reason). */
function whyNot(w: WithdrawalView, me: string | undefined, canApprove: boolean): string | null {
  if (w.status !== 'PENDING_APPROVAL' || w.actions.approve) return null;
  if (me && w.requestedBy.id === me) return 'You requested this withdrawal. A different approver must decide it (maker is not checker).';
  if (!canApprove) return 'Needs the cash.approve permission to decide.';
  return 'You cannot decide this withdrawal.';
}

/**
 * Withdrawals tab: requests with their status, the masked verified beneficiary, and the decision for approvers. The request and the approval are
 * made by different people; the cash leaves the ledger only when the approval posts the CLIENT_WITHDRAWAL journal. The row buttons follow the
 * `actions` the API computes for the caller.
 */
export function WithdrawalsTab({ account, canManage, withdrawable, onOpenJournal }: { account: CashAccountView; canManage: boolean; withdrawable?: string; onOpenJournal: (id: string) => void }) {
  const can = useCan();
  const me = useSession().data?.id;
  const [status, setStatus] = React.useState<string>('ALL');
  const [request, setRequest] = React.useState(false);
  const [dialog, setDialog] = React.useState<ReasonAction | null>(null);
  const filter = status === 'ALL' ? undefined : status;
  const res = useQuery({ queryKey: CASH_KEYS.withdrawals(account.id, filter), queryFn: () => api<unknown>('/cash/withdrawals', { query: { cashAccountId: account.id, status: filter, pageSize: 200 } }) });
  const rows = rowsOf<WithdrawalView>(res.data);

  const approve = (w: WithdrawalView): ReasonAction => ({
    title: `Approve ${w.ref}`,
    description: `Books ${money(w.amount, w.currency)} out of the account to ${w.beneficiaryName} (${w.beneficiaryBank} ${w.beneficiaryAccountMasked}) and posts the withdrawal journal. Eligibility and the available amount are re-checked.`,
    label: 'Approval note',
    placeholder: 'Optional note for the audit trail',
    confirmLabel: 'Approve and post',
    minLength: 0,
    path: `withdrawals/${w.id}/approve`,
    bodyKey: 'note',
    successMessage: `Withdrawal ${w.ref} approved and posted`,
    booked: true,
  });
  const reject = (w: WithdrawalView): ReasonAction => ({
    title: `Reject ${w.ref}`,
    description: 'The cash stays in the account. The requester sees your reason.',
    label: 'Reason',
    placeholder: 'Why this withdrawal is rejected',
    confirmLabel: 'Reject withdrawal',
    tone: 'destructive',
    minLength: 3,
    path: `withdrawals/${w.id}/reject`,
    bodyKey: 'note',
    successMessage: `Withdrawal ${w.ref} rejected`,
  });
  const cancel = (w: WithdrawalView): ReasonAction => ({
    title: `Cancel ${w.ref}`,
    description: 'You requested this withdrawal and can cancel it while it is pending. The amount stops counting against available cash.',
    label: 'Reason',
    placeholder: 'Optional',
    confirmLabel: 'Cancel withdrawal',
    tone: 'destructive',
    minLength: 0,
    path: `withdrawals/${w.id}/cancel`,
    bodyKey: 'note',
    successMessage: `Withdrawal ${w.ref} cancelled`,
  });

  return (
    <OsCard className="p-[18px]">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4">
        <div className="min-w-0">
          <DotTitle>Withdrawals</DotTitle>
          <p className="mt-1.5 max-w-[760px] text-[13.5px] leading-snug text-[#5a677c]">A withdrawal is requested for at most the withdrawable amount, paid only to the investor&apos;s verified bank details, and approved by a different person before any cash leaves.</p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2.5">
          <ExportMenu dataset="cash-withdrawals" compact params={{ cashAccountId: account.id, status: filter }} />
          <div className="min-w-0 max-w-full">
            <PillTabs tabs={FILTERS} value={status} onChange={setStatus} />
          </div>
          <Hint text={canManage ? undefined : 'Needs the cash.manage permission'}>
            <Button variant="primary" disabled={!canManage} onClick={() => setRequest(true)}>
              <ArrowUpFromLine /> Request withdrawal
            </Button>
          </Hint>
        </div>
      </div>
      <TableBox>
        {res.isLoading ? (
          <PanelSkeleton rows={4} />
        ) : res.error ? (
          <ErrorState message={(res.error as Error).message} onRetry={() => res.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No withdrawals" description={filter ? 'No withdrawal has this status.' : 'Client withdrawals requested on this account appear here with their approval trail.'} />
        ) : (
          <SimpleTable minWidth={980} head={[{ label: 'Withdrawal' }, { label: 'Amount', align: 'right' }, { label: 'Beneficiary' }, { label: 'Reason' }, { label: 'Value date' }, { label: 'Requested / decided by' }, { label: 'Status' }, { label: '' }]}>
            {rows.map((w) => {
              const hint = whyNot(w, me, can(P.CASH_APPROVE));
              return (
                <tr key={w.id}>
                  <Td>
                    <div className="num font-extrabold">{w.ref}</div>
                    <div className="num text-[11.5px] text-[#6d7a8f]">{catDateTime(w.createdAt)}</div>
                  </Td>
                  <Td align="right" className="font-bold">
                    {money(w.amount, w.currency)}
                  </Td>
                  <Td>
                    <div className="font-semibold">{w.beneficiaryName}</div>
                    <div className="num text-[11.5px] text-[#6d7a8f]">
                      {w.beneficiaryBank} · {w.beneficiaryAccountMasked}
                    </div>
                  </Td>
                  <Td className="max-w-[220px]">
                    <div className="line-clamp-2 [overflow-wrap:anywhere]">{w.reason}</div>
                    {w.decisionNote && <div className="text-[11.5px] text-[#6d7a8f]">Note: {w.decisionNote}</div>}
                  </Td>
                  <Td className="num whitespace-nowrap">{formatDate(w.valueDate)}</Td>
                  <Td className="whitespace-nowrap">
                    {shortName(w.requestedBy.name)} / {w.approvedBy ? shortName(w.approvedBy.name) : '—'}
                    {w.decidedAt && <div className="num text-[11.5px] text-[#6d7a8f]">{catDateTime(w.decidedAt)}</div>}
                  </Td>
                  <Td>
                    <span title={WITHDRAWAL_STATUS_LABELS[w.status]}>
                      <WithdrawalChip status={w.status} />
                    </span>
                    {w.journal && (
                      <button type="button" onClick={() => onOpenJournal(w.journal!.id)} className="num mt-1 block text-[11.5px] font-bold text-[#245cff] hover:underline">
                        {w.journal.ref} →
                      </button>
                    )}
                  </Td>
                  <Td align="right">
                    {w.status === 'PENDING_APPROVAL' && (
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {w.actions.cancel && (
                            <Button size="sm" variant="secondary" onClick={() => setDialog(cancel(w))}>
                              Cancel
                            </Button>
                          )}
                          <Hint text={hint ?? undefined}>
                            <Button size="sm" variant="destructive" disabled={!w.actions.reject} onClick={() => setDialog(reject(w))}>
                              <X /> Reject
                            </Button>
                          </Hint>
                          <Hint text={hint ?? undefined}>
                            <Button size="sm" variant="primary" disabled={!w.actions.approve} onClick={() => setDialog(approve(w))}>
                              <Check /> Approve
                            </Button>
                          </Hint>
                        </div>
                        {hint && <div className="max-w-[260px] text-right text-[11.5px] leading-snug text-[#8c5a0b]">{hint}</div>}
                      </div>
                    )}
                  </Td>
                </tr>
              );
            })}
          </SimpleTable>
        )}
      </TableBox>
      <p className="mt-3 text-[12.5px] text-[#6d7a8f]">
        Investor bank details are managed on the investor record. <Link href={`/internal/investors/${account.investor.id}`} className="font-bold text-[#245cff] hover:underline">Open {account.investor.legalName}</Link>
      </p>
      <WithdrawalDialog open={request} onOpenChange={setRequest} account={account} withdrawable={withdrawable} />
      <ReasonDialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)} action={dialog} />
    </OsCard>
  );
}
