'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, ChevronRight } from 'lucide-react';
import { HOLD_KIND_LABELS, JOURNAL_SOURCE_LABELS, formatDate, type CashAccountView, type CashPosition, type ExpectedMovementView, type HoldView, type LedgerPage, type ReservationView } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/controls';
import type { ExplainTopic } from './balance-tiles';
import { CASH_KEYS, EXPECTED_KIND_LABEL, catToday, fromCents, isNeg, money, rowsOf, signedMoney, sourceEvent, toCents, type CashTab } from './cash-model';
import { ListFoot, Signed } from './cash-ui';
import { diagnosticOf, proofTag } from './proof-card';

const TITLES: Record<ExplainTopic, { eyebrow: string; title: string; formula: string }> = {
  BALANCE: { eyebrow: 'Explain balance', title: 'How the balances are built', formula: 'Every figure on this screen is computed from the immutable ledger, reservations, holds and withdrawals, never typed in.' },
  POSTED: { eyebrow: 'Posted / settled', title: 'Posted journals behind the number', formula: 'Signed sum of the cash lines of POSTED journals whose value date is on or before the as-of date. A debit to the cash line is cash in; a credit is cash out.' },
  RESERVED: { eyebrow: 'Reserved', title: 'Active reservations', formula: 'A BUY order reserves its consideration plus the estimated fee when it is submitted. The reservation is released on cancel or reject and consumed as fills are booked.' },
  HOLDS: { eyebrow: 'Blocked / holds', title: 'Holds in force', formula: 'Compliance, legal and operational holds that have not been released. They leave both available trading and withdrawable cash.' },
  EXPECTED: { eyebrow: 'Expected net', title: 'Expected movements', formula: 'Informational projection: posted journals with a value date after the as-of date. Pending journals, pending withdrawals and unsettled trades are listed for visibility but are not part of this number.' },
  AVAILABLE: { eyebrow: 'Available trading cash', title: 'Reproduce the number', formula: 'available = max(0, posted settled − committed outflows − reservations − holds − pending withdrawals − minimum buffer)' },
  WITHDRAWABLE: { eyebrow: 'Withdrawable cash', title: 'What can be withdrawn', formula: 'Same inputs as available trading cash: settled cash less committed outflows, reservations, holds, pending withdrawals and the minimum buffer. Unsettled sale proceeds are never counted.' },
};

/**
 * The Explain drawer: lists the journals, reservations, holds or movements behind a balance, or reproduces the available-cash arithmetic
 * line by line from the proof the API returns (exact cents, no floats).
 */
export function ExplainDrawer({
  topic,
  onTopic,
  onClose,
  account,
  position,
  asOf,
  onOpenJournal,
  onOpenTab,
}: {
  topic: ExplainTopic | null;
  onTopic: (t: ExplainTopic) => void;
  onClose: () => void;
  account: CashAccountView;
  position?: CashPosition;
  asOf?: string;
  onOpenJournal: (id: string) => void;
  onOpenTab: (t: CashTab) => void;
}) {
  const t = topic ? TITLES[topic] : null;
  return (
    <Sheet open={!!topic} onOpenChange={(o) => !o && onClose()}>
      {topic && t && (
        <SheetContent eyebrow={`${t.eyebrow} · ${account.ref}`} title={t.title} description={t.formula} width="lg">
          <div className="px-5 py-4">
            {!position ? (
              <div className="space-y-3">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-5 w-1/2" />
              </div>
            ) : (
              <>
                {topic === 'BALANCE' && <BalanceOverview position={position} onTopic={onTopic} />}
                {topic === 'POSTED' && <PostedList account={account} position={position} asOf={asOf} onOpenJournal={onOpenJournal} onOpenTab={onOpenTab} />}
                {topic === 'RESERVED' && <ReservedList account={account} position={position} onOpenTab={onOpenTab} />}
                {topic === 'HOLDS' && <HoldsList account={account} position={position} onOpenTab={onOpenTab} />}
                {topic === 'EXPECTED' && <ExpectedList account={account} position={position} onOpenJournal={onOpenJournal} onOpenTab={onOpenTab} />}
                {(topic === 'AVAILABLE' || topic === 'WITHDRAWABLE') && <ProofSteps position={position} withdrawable={topic === 'WITHDRAWABLE'} onOpenTab={onOpenTab} />}
              </>
            )}
          </div>
        </SheetContent>
      )}
    </Sheet>
  );
}

const Card = ({ className, ...p }: React.ComponentProps<'div'>) => <div className={cn('overflow-hidden rounded-[12px] border border-[#e3e9f1] bg-white', className)} {...p} />;

function Loading() {
  return (
    <div className="space-y-2.5 p-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className="h-4" style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="p-5 text-center text-[13.5px] text-[#6d7a8f]">{children}</div>;
}

function Summary({ label, value, tone }: { label: string; value: string; tone?: 'neg' }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3 rounded-[10px] bg-[#f4f7fc] px-3.5 py-2.5">
      <span className="text-[13px] font-semibold text-[#27324a]">{label}</span>
      <span className={cn('num text-[18px] font-extrabold', tone === 'neg' && 'text-[#b32b43]')}>{value}</span>
    </div>
  );
}

/* ── Explain balance: the six figures and where each comes from ─────────────────────────────────────── */
function BalanceOverview({ position: p, onTopic }: { position: CashPosition; onTopic: (t: ExplainTopic) => void }) {
  const rows: Array<{ topic: ExplainTopic; label: string; value: string; note: string }> = [
    { topic: 'POSTED', label: 'Posted / settled', value: money(p.postedSettled, p.currency), note: 'Ledger, value date on or before the as-of date' },
    { topic: 'RESERVED', label: 'Reserved', value: money(p.reserved, p.currency), note: `${p.reservationCount} active reservation${p.reservationCount === 1 ? '' : 's'}` },
    { topic: 'HOLDS', label: 'Blocked / holds', value: money(p.holds, p.currency), note: `${p.holdCount} hold${p.holdCount === 1 ? '' : 's'} in force` },
    { topic: 'EXPECTED', label: 'Expected net', value: signedMoney(p.expectedNet, p.currency), note: `${p.expectedMovements} movement${p.expectedMovements === 1 ? '' : 's'}, projection only` },
    { topic: 'AVAILABLE', label: 'Available trading cash', value: money(p.availableTrading, p.currency), note: `Rule ${p.ruleVersion}: what an order is checked against` },
    { topic: 'WITHDRAWABLE', label: 'Withdrawable cash', value: money(p.withdrawable, p.currency), note: 'What can leave the account' },
  ];
  return (
    <div className="space-y-3">
      <Card>
        <ul className="divide-y divide-[#eceff4]">
          {rows.map((r) => (
            <li key={r.topic}>
              <button type="button" onClick={() => onTopic(r.topic)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left outline-none hover:bg-[#f9fbfd] focus-visible:bg-primary-soft">
                <span className="min-w-0">
                  <span className="block text-[14px] font-extrabold">{r.label}</span>
                  <span className="block text-[12.5px] text-[#6d7a8f]">{r.note}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="num text-[15px] font-extrabold">{r.value}</span>
                  <ChevronRight className="size-4 text-ink-3" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="px-4 py-3 text-[13px] leading-relaxed text-[#27324a]">
        <div className="font-extrabold">Book cash {money(p.bookCash, p.currency)}</div>
        <div className="mt-1 text-[#6d7a8f]">Book cash is the signed sum of every POSTED journal, including future-dated ones. Posted / settled counts only those whose value date has arrived; the difference is the expected net.</div>
      </Card>
    </div>
  );
}

/* ── Journals behind posted / settled ───────────────────────────────────────────────────────────────── */
function PostedList({ account, position, asOf, onOpenJournal, onOpenTab }: { account: CashAccountView; position: CashPosition; asOf?: string; onOpenJournal: (id: string) => void; onOpenTab: (t: CashTab) => void }) {
  const to = asOf ?? catToday();
  const params = { status: 'POSTED', to, page: 1, pageSize: 50 };
  const res = useQuery({ queryKey: CASH_KEYS.ledger(account.id, { explain: params }), queryFn: () => api<LedgerPage>(`/cash/accounts/${account.id}/ledger`, { query: params }) });
  const rows = res.data?.data ?? [];
  const total = res.data?.meta.total ?? rows.length;
  return (
    <>
      <Summary label={`Posted / settled as of ${formatDate(to)}`} value={money(position.postedSettled, position.currency)} />
      <Card>
        {res.isLoading ? (
          <Loading />
        ) : res.error ? (
          <Empty>{(res.error as Error).message}</Empty>
        ) : rows.length === 0 ? (
          <Empty>No posted journal with a value date on or before {formatDate(to)}.</Empty>
        ) : (
          <ul className="divide-y divide-[#eceff4]">
            {rows.map((j) => {
              const [a] = sourceEvent(j);
              return (
                <li key={j.id}>
                  <button type="button" onClick={() => onOpenJournal(j.id)} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left outline-none hover:bg-[#f9fbfd] focus-visible:bg-primary-soft">
                    <span className="min-w-0">
                      <span className="num block text-[13.5px] font-extrabold">{j.ref}</span>
                      <span className="block truncate text-[12.5px] text-[#6d7a8f]">
                        {JOURNAL_SOURCE_LABELS[j.source]} · {a} · {formatDate(j.valueDate)}
                      </span>
                    </span>
                    {j.cashLine ? <Signed value={j.cashLine.signed} currency={j.cashLine.currency} /> : <span>—</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {!res.isLoading && rows.length > 0 && (
          <ListFoot>
            Showing {rows.length} of {total} posted journals.{' '}
            <button type="button" className="font-bold text-[#245cff] hover:underline" onClick={() => onOpenTab('ledger')}>
              Open the cash ledger
            </button>
          </ListFoot>
        )}
      </Card>
    </>
  );
}

/* ── Reservations ───────────────────────────────────────────────────────────────────────────────────── */
function ReservedList({ account, position, onOpenTab }: { account: CashAccountView; position: CashPosition; onOpenTab: (t: CashTab) => void }) {
  const res = useQuery({ queryKey: CASH_KEYS.reservations(account.id, 'ACTIVE'), queryFn: () => api<unknown>(`/cash/accounts/${account.id}/reservations`, { query: { status: 'ACTIVE', pageSize: 200 } }) });
  const rows = rowsOf<ReservationView>(res.data);
  return (
    <>
      <Summary label="Reserved" value={money(position.reserved, position.currency)} />
      <Card>
        {res.isLoading ? (
          <Loading />
        ) : res.error ? (
          <Empty>{(res.error as Error).message}</Empty>
        ) : rows.length === 0 ? (
          <Empty>No active reservations. Submitted BUY orders reserve their cash here.</Empty>
        ) : (
          <ul className="divide-y divide-[#eceff4]">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="num block text-[13.5px] font-extrabold">{r.ref}</span>
                  <span className="block truncate text-[12.5px] text-[#6d7a8f]">
                    {r.order ? `Order ${r.order.ref}` : 'No order'} · {r.reason}
                  </span>
                </span>
                <span className="num shrink-0 text-[13.5px] font-bold text-[#b32b43]">{money(r.amount, r.currency)}</span>
              </li>
            ))}
          </ul>
        )}
        <ListFoot>
          <button type="button" className="font-bold text-[#245cff] hover:underline" onClick={() => onOpenTab('reservations')}>
            Open the Reservations tab
          </button>
        </ListFoot>
      </Card>
    </>
  );
}

/* ── Holds ──────────────────────────────────────────────────────────────────────────────────────────── */
function HoldsList({ account, position, onOpenTab }: { account: CashAccountView; position: CashPosition; onOpenTab: (t: CashTab) => void }) {
  const res = useQuery({ queryKey: CASH_KEYS.holds(account.id), queryFn: () => api<unknown>(`/cash/accounts/${account.id}/holds`, { query: { status: 'ACTIVE', pageSize: 200 } }) });
  const rows = rowsOf<HoldView>(res.data).filter((h) => !h.releasedAt);
  return (
    <>
      <Summary label="Blocked / holds" value={money(position.holds, position.currency)} />
      <Card>
        {res.isLoading ? (
          <Loading />
        ) : res.error ? (
          <Empty>{(res.error as Error).message}</Empty>
        ) : rows.length === 0 ? (
          <Empty>No holds in force on this account.</Empty>
        ) : (
          <ul className="divide-y divide-[#eceff4]">
            {rows.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-extrabold">{HOLD_KIND_LABELS[h.kind]}</span>
                  <span className="block truncate text-[12.5px] text-[#6d7a8f]">
                    {h.reason} · {h.placedBy.name ?? 'Unknown'}
                  </span>
                </span>
                <span className="num shrink-0 text-[13.5px] font-bold text-[#b32b43]">{money(h.amount, position.currency)}</span>
              </li>
            ))}
          </ul>
        )}
        <ListFoot>
          <button type="button" className="font-bold text-[#245cff] hover:underline" onClick={() => onOpenTab('holds')}>
            Open the Holds tab
          </button>
        </ListFoot>
      </Card>
    </>
  );
}

/* ── Expected movements ─────────────────────────────────────────────────────────────────────────────── */
function ExpectedList({ account, position, onOpenJournal, onOpenTab }: { account: CashAccountView; position: CashPosition; onOpenJournal: (id: string) => void; onOpenTab: (t: CashTab) => void }) {
  const res = useQuery({ queryKey: CASH_KEYS.expected(account.id), queryFn: () => api<unknown>(`/cash/accounts/${account.id}/expected`) });
  const rows = rowsOf<ExpectedMovementView>(res.data);
  return (
    <>
      <Summary label="Expected net" value={signedMoney(position.expectedNet, position.currency)} />
      <Card>
        {res.isLoading ? (
          <Loading />
        ) : res.error ? (
          <Empty>{(res.error as Error).message}</Empty>
        ) : rows.length === 0 ? (
          <Empty>Nothing is expected: no future-dated journal, unsettled trade or pending request.</Empty>
        ) : (
          <ul className="divide-y divide-[#eceff4]">
            {rows.map((m, i) => {
              const body = (
                <>
                  <span className="min-w-0">
                    <span className="num block text-[13.5px] font-extrabold">{m.ref}</span>
                    <span className="block truncate text-[12.5px] text-[#6d7a8f]">
                      {EXPECTED_KIND_LABEL[m.kind]} · {formatDate(m.expectedDate)} · {m.description}
                    </span>
                  </span>
                  <Signed value={m.amount} currency={m.currency} />
                </>
              );
              return (
                <li key={`${m.ref}-${i}`}>
                  {m.link?.kind === 'JOURNAL' ? (
                    <button type="button" onClick={() => onOpenJournal(m.link!.id)} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left outline-none hover:bg-[#f9fbfd] focus-visible:bg-primary-soft">
                      {body}
                    </button>
                  ) : (
                    <div className="flex items-center justify-between gap-3 px-4 py-2.5">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <ListFoot>
          <button type="button" className="font-bold text-[#245cff] hover:underline" onClick={() => onOpenTab('expected')}>
            Open the Expected Cash tab
          </button>
        </ListFoot>
      </Card>
    </>
  );
}

/* ── Reproduce number: the proof added up in the browser, in exact cents ────────────────────────────── */
function ProofSteps({ position: p, withdrawable, onOpenTab }: { position: CashPosition; withdrawable: boolean; onOpenTab: (t: CashTab) => void }) {
  let running = 0n;
  const steps = p.proof.map((l) => {
    running += toCents(l.amount);
    return { l, running: fromCents(running) };
  });
  const diagnostic = diagnosticOf(p);
  const floored = toCents(diagnostic) < 0n ? '0.00' : diagnostic;
  const server = withdrawable ? p.withdrawable : p.availableTrading;
  const ok = toCents(floored) === toCents(server);
  return (
    <div className="space-y-3">
      <Card>
        <table className="w-full text-[13px]">
          <thead>
            <tr className="bg-[#f9fbfd] text-left text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#4a5568]">
              <th className="px-3.5 py-2">Step</th>
              <th className="px-3 py-2 text-right">Amount</th>
              <th className="px-3 py-2 text-right">Running</th>
              <th className="px-3.5 py-2 text-right">Source</th>
            </tr>
          </thead>
          <tbody>
            {steps.map(({ l, running: r }, i) => (
              <tr key={l.key} className="border-t border-[#eceff4]">
                <td className="px-3.5 py-2.5">{l.label}</td>
                <td className={cn('num px-3 py-2.5 text-right font-bold', i > 0 && (isNeg(l.amount) ? 'text-[#b32b43]' : ''))}>{i === 0 ? money(l.amount, p.currency) : signedMoney(l.amount, p.currency)}</td>
                <td className="num px-3 py-2.5 text-right text-[#4b5870]">{money(r, p.currency)}</td>
                <td className="num px-3.5 py-2.5 text-right font-extrabold">{proofTag(l)}</td>
              </tr>
            ))}
            <tr className="border-t border-[#dde4ed] bg-[#f4f7fc]">
              <td className="px-3.5 py-2.5 font-semibold" colSpan={2}>
                Diagnostic available
              </td>
              <td className={cn('num px-3 py-2.5 text-right font-extrabold', isNeg(diagnostic) && 'text-[#b32b43]')} colSpan={2}>
                {signedMoney(diagnostic, p.currency, false)}
              </td>
            </tr>
            <tr className="bg-[#f4f7fc]">
              <td className="px-3.5 pb-3 font-semibold" colSpan={2}>
                {withdrawable ? 'Withdrawable' : 'Order eligible'} = max(0, diagnostic available)
              </td>
              <td className="num px-3 pb-3 text-right text-[18px] font-extrabold" colSpan={2}>
                {money(floored, p.currency)}
              </td>
            </tr>
          </tbody>
        </table>
      </Card>

      <div className={cn('flex items-start gap-2 rounded-[10px] border px-3.5 py-2.5 text-[13px]', ok ? 'border-[#a9dcca] bg-[#f0faf7] text-[#0b6b52]' : 'border-[#f2b8c2] bg-[#fff0f2] font-bold text-[#9a2238]')}>
        {ok ? <CircleCheck className="mt-0.5 size-4 shrink-0" /> : <CircleAlert className="mt-0.5 size-4 shrink-0" />}
        <span>
          {ok
            ? `Reproduced: the lines above add up to ${money(server, p.currency)}, the figure the server reports (rule ${p.ruleVersion}).`
            : `The lines above give ${money(floored, p.currency)} but the server reports ${money(server, p.currency)}. Report this difference to Operations.`}
        </span>
      </div>

      <div className="text-[12.5px] leading-relaxed text-[#6d7a8f]">
        As of {formatDate(p.asOf)} · rule {p.ruleVersion}. Committed outflows are buys booked today that settle later; the minimum buffer is a policy floor kept in the account.
        {withdrawable && (
          <>
            {' '}
            Pending withdrawals ({money(p.pendingWithdrawals, p.currency)}) are already deducted.{' '}
            <Button variant="link" className="text-[12.5px] font-bold" onClick={() => onOpenTab('withdrawals')}>
              Open the Withdrawals tab
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
