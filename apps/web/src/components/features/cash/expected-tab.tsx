'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDate, type CashAccountView, type ExpectedMovementView } from '@nexus/shared';
import { api } from '@/lib/api';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { OsCard, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { CASH_KEYS, EXPECTED_KIND_LABEL, fromCents, money, rowsOf, signedMoney, toCents, type CashTab } from './cash-model';
import { DotTitle, Notice, Signed, SimpleTable, TableBox, Td } from './cash-ui';

const KIND_TONE: Record<ExpectedMovementView['kind'], ChipTone> = { FUTURE_JOURNAL: 'blue', UNSETTLED_TRADE: 'violet', PENDING_WITHDRAWAL: 'amber', PENDING_JOURNAL: 'amber' };

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 px-[14px] py-[10px]">
      <div className="text-[13.5px] text-[#27324a]">{label}</div>
      <div className="num mt-1 text-[14px] font-extrabold text-black">{children}</div>
    </div>
  );
}

/**
 * Expected Cash tab: money that is booked or known but not yet settled (future-dated posted journals, unsettled trades of the portfolio,
 * pending withdrawals and pending journals). It is a projection: nothing here has changed the ledger yet.
 */
export function ExpectedTab({ account, onOpenJournal, onOpenTab }: { account: CashAccountView; onOpenJournal: (id: string) => void; onOpenTab: (t: CashTab) => void }) {
  const res = useQuery({ queryKey: CASH_KEYS.expected(account.id), queryFn: () => api<unknown>(`/cash/accounts/${account.id}/expected`) });
  const rows = rowsOf<ExpectedMovementView>(res.data);
  const ccy = account.currency;
  const inflows = rows.reduce((a, r) => (toCents(r.amount) > 0n ? a + toCents(r.amount) : a), 0n);
  const outflows = rows.reduce((a, r) => (toCents(r.amount) < 0n ? a + toCents(r.amount) : a), 0n);

  return (
    <OsCard className="p-[18px]">
      <div className="pb-4">
        <DotTitle>Expected cash</DotTitle>
        <p className="mt-1.5 max-w-[760px] text-[13.5px] leading-snug text-[#5a677c]">Future-dated journals, unsettled trades and requests waiting for approval. A projection only: none of these amounts has settled, and only future-dated posted journals count in the Expected net tile.</p>
      </div>
      <div className="mb-4 grid grid-cols-1 divide-y divide-[#e3e9f1] overflow-hidden rounded-[10px] border border-[#e3e9f1] bg-[#fbfcfe] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Stat label="Expected inflows">{money(fromCents(inflows), ccy)}</Stat>
        <Stat label="Expected outflows">{money(fromCents(-outflows), ccy)}</Stat>
        <Stat label="Net of everything listed">{signedMoney(fromCents(inflows + outflows), ccy)}</Stat>
      </div>
      <TableBox>
        {res.isLoading ? (
          <PanelSkeleton rows={4} />
        ) : res.error ? (
          <ErrorState message={(res.error as Error).message} onRetry={() => res.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="Nothing expected" description="No future-dated journal, unsettled trade, pending withdrawal or pending journal on this account." />
        ) : (
          <SimpleTable minWidth={820} head={[{ label: 'Kind' }, { label: 'Reference' }, { label: 'Description' }, { label: 'Expected date' }, { label: 'Amount', align: 'right' }, { label: 'Status' }, { label: '' }]}>
            {rows.map((m, i) => (
              <tr key={`${m.kind}-${m.ref}-${i}`}>
                <Td>
                  <StatusChip tone={KIND_TONE[m.kind]} className="h-[24px] px-2 text-[11.5px]">
                    {EXPECTED_KIND_LABEL[m.kind]}
                  </StatusChip>
                </Td>
                <Td className="num font-extrabold">{m.ref}</Td>
                <Td className="max-w-[280px] [overflow-wrap:anywhere]">{m.description}</Td>
                <Td className="num whitespace-nowrap">{formatDate(m.expectedDate)}</Td>
                <Td align="right">
                  <Signed value={m.amount} currency={m.currency} />
                </Td>
                <Td className="whitespace-nowrap">{m.status}</Td>
                <Td align="right">
                  {m.link?.kind === 'JOURNAL' ? (
                    <button type="button" onClick={() => onOpenJournal(m.link!.id)} className="text-[13px] font-extrabold text-[#245cff] hover:underline">
                      Open →
                    </button>
                  ) : m.link?.kind === 'WITHDRAWAL' ? (
                    <button type="button" onClick={() => onOpenTab('withdrawals')} className="text-[13px] font-extrabold text-[#245cff] hover:underline">
                      Withdrawals →
                    </button>
                  ) : m.link ? (
                    <Link href={m.link.kind === 'ORDER' ? '/internal/orders' : '/internal/activity'} className="text-[13px] font-extrabold text-[#245cff] hover:underline">
                      {m.link.kind === 'ORDER' ? 'Order' : 'Transaction'} →
                    </Link>
                  ) : null}
                </Td>
              </tr>
            ))}
          </SimpleTable>
        )}
      </TableBox>
      {rows.some((r) => r.kind === 'PENDING_JOURNAL' || r.kind === 'PENDING_WITHDRAWAL') && <Notice tone="amber" className="mt-3">Pending journals and withdrawals are not yet in the ledger. They post, and move the balances, only when an independent approver approves them.</Notice>}
    </OsCard>
  );
}
