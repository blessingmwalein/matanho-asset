'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { RESERVATION_STATUSES, type CashAccountView, type ReservationStatus, type ReservationView } from '@nexus/shared';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { ExportMenu } from '@/components/os/export-menu';
import { OsCard, PillTabs, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { CASH_KEYS, catDateTime, money, rowsOf } from './cash-model';
import { DotTitle, Hint, SimpleTable, TableBox, Td } from './cash-ui';
import { ReasonDialog, type ReasonAction } from './reason-dialog';

const STATUS_TONE: Record<ReservationStatus, ChipTone> = { ACTIVE: 'blue', RELEASED: 'grey', CONSUMED: 'green' };
const FILTERS = [{ key: 'ALL', label: 'All' }, ...RESERVATION_STATUSES.map((s) => ({ key: s as string, label: s[0] + s.slice(1).toLowerCase() }))];

/**
 * Reservations tab: the cash set aside for submitted BUY orders (one active reservation per order). A manager can release one by hand with a reason;
 * the system releases it on cancel or reject and consumes it as fills are booked.
 */
export function ReservationsTab({ account, canManage }: { account: CashAccountView; canManage: boolean }) {
  const [status, setStatus] = React.useState<string>('ALL');
  const [dialog, setDialog] = React.useState<ReasonAction | null>(null);
  const filter = status === 'ALL' ? undefined : status;
  const res = useQuery({ queryKey: CASH_KEYS.reservations(account.id, filter), queryFn: () => api<unknown>(`/cash/accounts/${account.id}/reservations`, { query: { status: filter, pageSize: 200 } }) });
  const rows = rowsOf<ReservationView>(res.data);

  const release = (r: ReservationView): ReasonAction => ({
    title: `Release ${r.ref}`,
    description: `${money(r.amount, r.currency)} returns to available trading cash. The order keeps its status; the pre-trade check will see the cash as free.`,
    label: 'Reason for releasing',
    placeholder: 'Why this reservation is being released',
    confirmLabel: 'Release reservation',
    minLength: 3,
    path: `reservations/${r.id}/release`,
    bodyKey: 'reason',
    successMessage: `Reservation ${r.ref} released`,
  });

  return (
    <OsCard className="p-[18px]">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4">
        <div className="min-w-0">
          <DotTitle>Cash reservations</DotTitle>
          <p className="mt-1.5 max-w-[760px] text-[13.5px] leading-snug text-[#5a677c]">A submitted BUY order reserves its consideration plus the estimated fee. The reservation is released when the order is cancelled or rejected, and consumed as fills are booked.</p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
          <ExportMenu dataset="cash-reservations" compact params={{ accountId: account.id, status: filter }} />
          <PillTabs tabs={FILTERS} value={status} onChange={setStatus} />
        </div>
      </div>
      <TableBox>
        {res.isLoading ? (
          <PanelSkeleton rows={4} />
        ) : res.error ? (
          <ErrorState message={(res.error as Error).message} onRetry={() => res.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No reservations" description={filter ? 'No reservation has this status on the account.' : 'Orders submitted for this portfolio will reserve their cash here.'} />
        ) : (
          <SimpleTable
            minWidth={820}
            head={[{ label: 'Reservation' }, { label: 'Order' }, { label: 'Amount', align: 'right' }, { label: 'Status' }, { label: 'Reason' }, { label: 'Created (CAT)' }, { label: '' }]}
          >
            {rows.map((r) => (
              <tr key={r.id}>
                <Td className="num font-extrabold">{r.ref}</Td>
                <Td>
                  {r.order ? (
                    <Link href="/internal/orders" className="num font-semibold text-[#245cff] hover:underline">
                      {r.order.ref}
                    </Link>
                  ) : (
                    '—'
                  )}
                  {r.order && <div className="text-[11.5px] text-[#6d7a8f]">{r.order.status}</div>}
                </Td>
                <Td align="right" className="font-bold">
                  {money(r.amount, r.currency)}
                </Td>
                <Td>
                  <StatusChip tone={STATUS_TONE[r.status]} className="h-[24px] px-2 text-[11.5px] font-extrabold">
                    {r.status}
                  </StatusChip>
                </Td>
                <Td className="max-w-[260px]">
                  <div className="line-clamp-2 [overflow-wrap:anywhere]">{r.reason}</div>
                  {r.releaseReason && <div className="text-[11.5px] text-[#6d7a8f]">Released: {r.releaseReason}</div>}
                </Td>
                <Td className="num whitespace-nowrap">{catDateTime(r.createdAt)}</Td>
                <Td align="right">
                  {r.status === 'ACTIVE' && (
                    <Hint text={canManage ? undefined : 'Needs the cash.manage permission'}>
                      <Button size="sm" variant="secondary" disabled={!canManage} onClick={() => setDialog(release(r))}>
                        Release
                      </Button>
                    </Hint>
                  )}
                </Td>
              </tr>
            ))}
          </SimpleTable>
        )}
      </TableBox>
      <ReasonDialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)} action={dialog} />
    </OsCard>
  );
}
