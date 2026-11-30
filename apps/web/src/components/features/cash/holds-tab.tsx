'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { HOLD_KIND_LABELS, type CashAccountView, type HoldView } from '@nexus/shared';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { OsCard, PillTabs, StatusChip } from '@/components/os/os-ui';
import { CASH_KEYS, catDateTime, money, rowsOf } from './cash-model';
import { DotTitle, Hint, SimpleTable, TableBox, Td } from './cash-ui';
import { HoldDialog } from './money-dialogs';
import { ReasonDialog, type ReasonAction } from './reason-dialog';

type HoldFilter = 'ACTIVE' | 'RELEASED' | 'ALL';
const FILTERS: Array<{ key: HoldFilter; label: string }> = [
  { key: 'ACTIVE', label: 'Active' },
  { key: 'RELEASED', label: 'Released' },
  { key: 'ALL', label: 'All' },
];

/**
 * Holds tab: compliance, legal and operational holds. A hold leaves available trading and withdrawable cash until it is released with a reason.
 * Both placing and releasing need `cash.manage`.
 */
export function HoldsTab({ account, canManage }: { account: CashAccountView; canManage: boolean }) {
  const [filter, setFilter] = React.useState<HoldFilter>('ACTIVE');
  const [place, setPlace] = React.useState(false);
  const [dialog, setDialog] = React.useState<ReasonAction | null>(null);
  const res = useQuery({ queryKey: CASH_KEYS.holds(account.id), queryFn: () => api<unknown>(`/cash/accounts/${account.id}/holds`, { query: { pageSize: 200 } }) });
  const all = rowsOf<HoldView>(res.data);
  const rows = all.filter((h) => (filter === 'ALL' ? true : filter === 'ACTIVE' ? !h.releasedAt : !!h.releasedAt));
  const tabs = FILTERS.map((f) => ({ ...f, count: f.key === 'ALL' ? all.length : all.filter((h) => (f.key === 'ACTIVE' ? !h.releasedAt : !!h.releasedAt)).length }));

  const release = (h: HoldView): ReasonAction => ({
    title: `Release ${HOLD_KIND_LABELS[h.kind].toLowerCase()}`,
    description: `${money(h.amount, account.currency)} returns to available and withdrawable cash.`,
    label: 'Reason for releasing',
    placeholder: 'Why this hold can be lifted',
    confirmLabel: 'Release hold',
    minLength: 3,
    path: `holds/${h.id}/release`,
    bodyKey: 'reason',
    successMessage: 'Hold released',
  });

  return (
    <OsCard className="p-[18px]">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4">
        <div className="min-w-0">
          <DotTitle>Holds on cash</DotTitle>
          <p className="mt-1.5 max-w-[760px] text-[13.5px] leading-snug text-[#5a677c]">Compliance, legal and operational holds block cash from trading and from withdrawal. Each one is placed and released with a reason, and both are audited.</p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2.5">
          <div className="min-w-0 max-w-full">
            <PillTabs tabs={tabs} value={filter} onChange={setFilter} />
          </div>
          <Hint text={canManage ? undefined : 'Needs the cash.manage permission'}>
            <Button variant="primary" disabled={!canManage} onClick={() => setPlace(true)}>
              <Lock /> Place hold
            </Button>
          </Hint>
        </div>
      </div>
      <TableBox>
        {res.isLoading ? (
          <PanelSkeleton rows={3} />
        ) : res.error ? (
          <ErrorState message={(res.error as Error).message} onRetry={() => res.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title={filter === 'ACTIVE' ? 'No holds in force' : 'No holds'} description={filter === 'ACTIVE' ? 'All of the account balance is free of holds.' : 'Nothing matches this filter.'} />
        ) : (
          <SimpleTable minWidth={800} head={[{ label: 'Type' }, { label: 'Amount', align: 'right' }, { label: 'Reason' }, { label: 'Placed by' }, { label: 'Placed (CAT)' }, { label: 'Status' }, { label: '' }]}>
            {rows.map((h) => (
              <tr key={h.id}>
                <Td className="font-extrabold">{HOLD_KIND_LABELS[h.kind]}</Td>
                <Td align="right" className="font-bold">
                  {money(h.amount, account.currency)}
                </Td>
                <Td className="max-w-[280px] [overflow-wrap:anywhere]">{h.reason}</Td>
                <Td>{h.placedBy.name ?? '—'}</Td>
                <Td className="num whitespace-nowrap">{catDateTime(h.placedAt)}</Td>
                <Td>
                  {h.releasedAt ? (
                    <div>
                      <StatusChip tone="grey" className="h-[24px] px-2 text-[11.5px] font-extrabold">
                        RELEASED
                      </StatusChip>
                      <div className="mt-1 text-[11.5px] text-[#6d7a8f]">
                        {catDateTime(h.releasedAt)}
                        {h.releaseReason ? ` · ${h.releaseReason}` : ''}
                      </div>
                    </div>
                  ) : (
                    <StatusChip tone="amber" className="h-[24px] px-2 text-[11.5px] font-extrabold">
                      ACTIVE
                    </StatusChip>
                  )}
                </Td>
                <Td align="right">
                  {!h.releasedAt && (
                    <Hint text={canManage ? undefined : 'Needs the cash.manage permission'}>
                      <Button size="sm" variant="secondary" disabled={!canManage} onClick={() => setDialog(release(h))}>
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
      <HoldDialog open={place} onOpenChange={setPlace} account={account} />
      <ReasonDialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)} action={dialog} />
    </OsCard>
  );
}
