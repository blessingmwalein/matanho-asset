'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { ORDER_STATUS_LABELS, ORDER_TIF_LABELS, ORDER_TYPE_LABELS, P, formatDate, formatDateTime, formatMoney, formatPrice, formatQuantity, titleCase } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useCan, useSession } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { ActivityTimeline, DetailSection } from '@/components/nx/blocks';
import { ErrorState, InfoList, InfoRow, PanelSkeleton } from '@/components/nx/layout';
import { StatusChip } from '@/components/os/os-ui';
import { DecisionDialog, ErrorBanner, FillDialog, useOrderAction } from './order-actions';
import { OrderTicket } from './order-ticket';
import { AUDIT_LABEL, ORDER_KEYS, ORDER_STATUS_CHIP, OUTCOME_CHIP, isOwnOrder, type OrderDetail } from './order-types';
import { PreTradeChecks, assessKey, useAssessment, usePreTrade } from './pre-trade-panel';
import { CheckRow } from './ticket-parts';

type Dialogs = { kind: 'approve' | 'reject' | 'cancel' } | { kind: 'fill' } | { kind: 'edit' } | null;

/**
 * One order: status, who made / checked / filled it, the stored pre-trade limit check, fills and the audit timeline,
 * with the actions the signed-in user may take (hints only: the API enforces permissions and the maker-checker rule).
 */
export function OrderSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const can = useCan();
  const me = useSession().data?.id;
  const q = useQuery({ queryKey: ORDER_KEYS.detail(id ?? ''), queryFn: () => api<OrderDetail>(`/orders/${id}`), enabled: !!id });
  const o = q.data;
  const [dialog, setDialog] = React.useState<Dialogs>(null);
  const submit = useOrderAction();
  React.useEffect(() => {
    setDialog(null);
    submit.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // a draft has no stored result yet: show the live check so its author sees what submitting will do
  const live = usePreTrade(
    o && o.status === 'DRAFT' ? { portfolioId: o.portfolio.id, securityId: o.security.id, side: o.side, quantity: Number(o.quantity), price: Number(o.limitPrice ?? o.security.lastPrice) } : {},
    !!o && o.status === 'DRAFT',
  );

  // the four named checks (mandate, cash / position, liquidity, issuer) for a draft, from the same assessment the ticket and the server use
  const assess = useAssessment(o && o.status === 'DRAFT' ? assessKey({ portfolioId: o.portfolio.id, securityId: o.security.id, side: o.side, quantity: Number(o.quantity), price: Number(o.limitPrice ?? o.security.lastPrice) }) : null);

  const own = o ? isOwnOrder(o, me) : false;
  const mine = !!o && o.createdById === me;
  const canCreate = can(P.ORDERS_CREATE);
  const canApprove = can(P.ORDERS_APPROVE);
  const canExecute = can(P.ORDERS_EXECUTE);
  const blockedFromApproving = !!o && o.independentApproval && own;

  return (
    <>
    <Sheet open={!!id} onOpenChange={(v) => !v && onClose()}>
      {id && (
        <SheetContent
          width="lg"
          eyebrow="Order"
          title={o ? o.ref : 'Order'}
          description={o ? `${o.side === 'BUY' ? 'Buy' : 'Sell'} ${formatQuantity(o.quantity)} ${o.security.ticker} · ${o.portfolio.ref} · ${ORDER_STATUS_LABELS[o.status]}` : undefined}
          actions={o ? <StatusChip tone={ORDER_STATUS_CHIP[o.status]}>{ORDER_STATUS_LABELS[o.status]}</StatusChip> : undefined}
        >
          {q.error ? (
            <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
          ) : !o ? (
            <PanelSkeleton rows={8} />
          ) : (
            <>
              <DetailSection title="Actions" description={actionBlurb(o.status)}>
                <div className="flex flex-wrap items-center gap-2">
                  {o.status === 'DRAFT' && mine && canCreate && (
                    <>
                      <Button variant="primary" loading={submit.pending} onClick={() => submit.run({ kind: 'submit', order: o })}>
                        Submit for approval
                      </Button>
                      <Button variant="secondary" onClick={() => setDialog({ kind: 'edit' })}>
                        <Pencil /> Edit draft
                      </Button>
                    </>
                  )}
                  {o.status === 'PENDING_APPROVAL' && canApprove && (
                    <>
                      <Button variant="primary" title={blockedFromApproving ? 'You created or submitted this order: the server will refuse a self-approval' : undefined} onClick={() => setDialog({ kind: 'approve' })}>
                        Approve
                      </Button>
                      <Button variant="secondary" onClick={() => setDialog({ kind: 'reject' })}>
                        Reject
                      </Button>
                    </>
                  )}
                  {(o.status === 'APPROVED' || o.status === 'PARTIALLY_FILLED') && canExecute && (
                    <Button variant="primary" onClick={() => setDialog({ kind: 'fill' })}>
                      Record fill
                    </Button>
                  )}
                  {(o.status === 'APPROVED' || o.status === 'PARTIALLY_FILLED' || o.status === 'FILLED') && (
                    <Button asChild variant="secondary">
                      <Link href={`/internal/operations/reconciliation?tradeReference=${encodeURIComponent(o.ref)}&kind=EXECUTION`}>Post-trade reconciliation</Link>
                    </Button>
                  )}
                  {(o.status === 'DRAFT' ? canExecute || (mine && canCreate) : o.status === 'PENDING_APPROVAL' || o.status === 'APPROVED' || o.status === 'PARTIALLY_FILLED' ? canExecute : false) && (
                    <Button variant="destructive" onClick={() => setDialog({ kind: 'cancel' })}>
                      {o.status === 'PARTIALLY_FILLED' ? 'Cancel remainder' : 'Cancel order'}
                    </Button>
                  )}
                </div>
                {o.status === 'PENDING_APPROVAL' && blockedFromApproving && (
                  <p className="mt-2.5 text-[12.5px] leading-relaxed text-[#8c5a0b]">
                    You {o.createdById === me ? 'created' : 'submitted'} this order, so an independent approver must decide it. {o.independentApproval ? 'The server refuses a self-approval.' : ''}
                  </p>
                )}
                {o.status === 'PENDING_APPROVAL' && !canApprove && <p className="mt-2.5 text-[12.5px] text-muted-foreground">Your role cannot approve orders.</p>}
                {(o.status === 'APPROVED' || o.status === 'PARTIALLY_FILLED') && !canExecute && <p className="mt-2.5 text-[12.5px] text-muted-foreground">Your role cannot record fills.</p>}
                {(o.status === 'APPROVED' || o.status === 'PARTIALLY_FILLED') && canExecute && <p className="mt-2.5 text-[12.5px] text-muted-foreground">Nexus has no broker connection: execute with your broker, then record each fill here. A fill posts the trade to the portfolio.</p>}
                {submit.error && (
                  <div className="mt-3">
                    <ErrorBanner message={submit.error} />
                  </div>
                )}
              </DetailSection>

              <DetailSection title="Order">
                <InfoList>
                  <InfoRow label="Portfolio">
                    <Link href={`/internal/portfolios/${o.portfolio.id}`} className="text-primary hover:underline">
                      {o.portfolio.ref} · {o.portfolio.name}
                    </Link>
                  </InfoRow>
                  <InfoRow label="Security">
                    {o.security.ticker} · {o.security.name}
                  </InfoRow>
                  <InfoRow label="Instruction">
                    {o.side === 'BUY' ? 'Buy' : 'Sell'} · {ORDER_TYPE_LABELS[o.orderType]} · {ORDER_TIF_LABELS[o.tif]}
                  </InfoRow>
                  <InfoRow label="Broker / counterparty">{o.broker ?? 'Not set'}</InfoRow>
                  <InfoRow label="Execution route">{o.executionRoute ?? 'Not set'}</InfoRow>
                  <InfoRow label="Settlement">{o.settlementCycle ?? 'Not set'}</InfoRow>
                  <InfoRow label="Quantity" mono>
                    {formatQuantity(o.quantity)}
                  </InfoRow>
                  {o.limitPrice && (
                    <InfoRow label="Limit price" mono>
                      {o.currency} {formatPrice(o.limitPrice)}
                    </InfoRow>
                  )}
                  <InfoRow label="Estimated price" mono>
                    {o.estPrice ? `${o.currency} ${formatPrice(o.estPrice)}` : `Not yet set (last price ${o.currency} ${formatPrice(o.security.lastPrice)})`}
                  </InfoRow>
                  <InfoRow label="Estimated value" mono>
                    {o.estValue ? formatMoney(o.estValue, o.currency, { native: true }) : '—'}
                  </InfoRow>
                  <InfoRow label="Estimated dealing costs" mono>
                    {o.estFee ? `${o.feePct}% · ${formatMoney(o.estFee, o.currency, { native: true })}` : 'Calculated when the order is submitted'}
                  </InfoRow>
                  <InfoRow label="Filled" mono>
                    {formatQuantity(o.filledQuantity)} of {formatQuantity(o.quantity)}
                    {o.avgFillPrice ? ` · average ${formatPrice(o.avgFillPrice)}` : ''}
                  </InfoRow>
                  {o.filledValue && (
                    <InfoRow label="Filled value" mono>
                      {formatMoney(o.filledValue, o.currency, { native: true })}
                    </InfoRow>
                  )}
                  <InfoRow label="Pre-trade result">
                    {o.limitOutcome ? <StatusChip tone={OUTCOME_CHIP[o.limitOutcome].tone}>{OUTCOME_CHIP[o.limitOutcome].label}</StatusChip> : 'Checked when submitted'}
                  </InfoRow>
                  <InfoRow label="Rationale">{o.rationale}</InfoRow>
                  <InfoRow label="Note">{o.note}</InfoRow>
                </InfoList>
              </DetailSection>

              <DetailSection title="People" description="Who made, checked and executed this order.">
                <InfoList>
                  <InfoRow label="Created by">
                    {o.createdBy ?? '—'} <span className="num text-muted-foreground">· {formatDateTime(o.createdAt)}</span>
                  </InfoRow>
                  <InfoRow label="Submitted by">
                    {o.submittedBy ? (
                      <>
                        {o.submittedBy} <span className="num text-muted-foreground">· {formatDateTime(o.submittedAt)}</span>
                      </>
                    ) : (
                      'Not submitted'
                    )}
                  </InfoRow>
                  <InfoRow label={o.status === 'REJECTED' ? 'Rejected by' : 'Approved by'}>
                    {o.decidedAt ? (
                      <>
                        {o.decidedBy ?? 'System (automatic)'} <span className="num text-muted-foreground">· {formatDateTime(o.decidedAt)}</span>
                      </>
                    ) : (
                      'Awaiting a decision'
                    )}
                  </InfoRow>
                  {o.decisionNote && <InfoRow label={o.status === 'REJECTED' ? 'Reason' : 'Decision note'}>{o.decisionNote}</InfoRow>}
                  {o.cancelledAt && <InfoRow label="Cancelled">{formatDateTime(o.cancelledAt)}</InfoRow>}
                </InfoList>
              </DetailSection>

              <DetailSection
                title="Pre-trade limit check"
                description={o.status === 'DRAFT' ? 'Live result against the limit book. It is recorded on the order when it is submitted.' : 'The result recorded when the order was submitted.'}
              >
                {o.status === 'DRAFT' ? (
                  <>
                    {assess.data && (
                      <ul className="mb-3 space-y-2" aria-label="Pre-trade checks">
                        {assess.data.checks.map((c) => (
                          <CheckRow key={c.key} check={c} />
                        ))}
                      </ul>
                    )}
                  <PreTradeChecks result={live.data} loading={live.isLoading} error={live.error instanceof ApiError ? live.error.message : live.error ? (live.error as Error).message : null} fetching={live.isFetching} />
                  </>
                ) : o.limitOutcome ? (
                  <PreTradeChecks result={{ outcome: o.limitOutcome, checks: o.limitChecks, messages: o.limitChecks.filter((c) => c.triggered).map((c) => `${c.name}${c.portfolioName ? ` · ${c.portfolioName}` : ''}: ${c.after}${c.unit} against ${c.threshold}${c.unit} (${c.action.toLowerCase()}).`) }} />
                ) : (
                  <p className="text-[12.5px] text-muted-foreground">No limit result was recorded for this order.</p>
                )}
              </DetailSection>

              <DetailSection title="Fills" description="Executions entered by the order desk. Each one is a trade in the portfolio's transaction register.">
                {o.fills.length === 0 ? (
                  <p className="py-2 text-[12.5px] text-muted-foreground">No fills yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-[10px] border border-[#e1e7f0]">
                    <table className="w-full min-w-[520px] border-collapse text-[12.5px]">
                      <thead>
                        <tr className="bg-[#fbfcfe] text-left text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">
                          {['#', 'Executed', 'Quantity', 'Price', 'Amount', 'Trade', 'Entered by'].map((h, i) => (
                            <th key={h} className={`h-9 px-3 ${i >= 2 && i <= 4 ? 'text-right' : ''}`}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {o.fills.map((f) => (
                          <tr key={f.id} className="border-t border-[#eceff2]">
                            <td className="num px-3 py-2">{f.seq}</td>
                            <td className="num whitespace-nowrap px-3 py-2">{formatDate(f.executedAt)}</td>
                            <td className="num px-3 py-2 text-right">{formatQuantity(f.quantity)}</td>
                            <td className="num px-3 py-2 text-right">{formatPrice(f.price)}</td>
                            <td className="num px-3 py-2 text-right font-semibold">{formatMoney(f.amount, o.currency, { native: true })}</td>
                            <td className="num whitespace-nowrap px-3 py-2">{f.transaction?.tradeReference ?? f.transaction?.ref ?? '—'}</td>
                            <td className="px-3 py-2">{f.recordedBy ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </DetailSection>

              <DetailSection title="Timeline" description="Every change to this order, from the audit trail.">
                <ActivityTimeline
                  empty="No audit events."
                  items={o.audit.map((a) => {
                    const meta = AUDIT_LABEL[a.action] ?? { title: titleCase(a.action.replace(/^ORDER_/, '')), tone: 'neutral' as const };
                    return { id: a.id, title: meta.title, tone: meta.tone, at: a.at, actor: a.actor, body: a.note ?? (a.messages?.length ? a.messages.join(' ') : undefined) };
                  })}
                />
              </DetailSection>
            </>
          )}
        </SheetContent>
      )}
    </Sheet>
      <DecisionDialog order={o ?? null} kind={dialog && (dialog.kind === 'approve' || dialog.kind === 'reject' || dialog.kind === 'cancel') ? dialog.kind : null} onClose={() => setDialog(null)} />
      <FillDialog order={o && dialog?.kind === 'fill' ? o : null} onClose={() => setDialog(null)} />
      <OrderTicket open={!!o && dialog?.kind === 'edit'} onOpenChange={(v) => !v && setDialog(null)} order={o ?? null} />
    </>
  );
}

function actionBlurb(status: OrderDetail['status']) {
  switch (status) {
    case 'DRAFT':
      return 'A draft is private to its author until it is submitted. Submitting runs the pre-trade limit check.';
    case 'PENDING_APPROVAL':
      return 'Waiting for an approver. An order cannot be approved by the person who created or submitted it when independent approval applies.';
    case 'APPROVED':
      return 'Approved and ready to execute. Record each fill the broker reports.';
    case 'PARTIALLY_FILLED':
      return 'Part of the order has been executed. Record further fills, or cancel the remainder.';
    default:
      return 'This order is closed.';
  }
}
