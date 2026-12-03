'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { P, formatPrice, formatQuantity } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { DetailSection } from '@/components/nx/blocks';
import { StatusChip, type ChipTone } from '@/components/os/os-ui';
import type { OrderDetail } from './order-types';

/** Per-fill custodian match state, read from the reconciliation items by `GET /reconciliation/orders/:id/post-trade`. */
export type PostTradeState = 'MATCHED' | 'RESOLVED' | 'BREAK' | 'MISSING_AT_CUSTODIAN' | 'RECEIVED' | 'NOT_YET_RECEIVED';

export interface PostTradeFill {
  fillId: string;
  seq: number;
  quantity: string;
  price: string;
  executedAt: string;
  transactionId: string | null;
  transactionRef: string | null;
  tradeReference: string | null;
  state: PostTradeState;
  detail: string;
  itemId: string | null;
  itemStatus: string | null;
  openExceptions: number;
  custodian: string | null;
  custodianRef: string | null;
  accountNumber: string | null;
}

export interface PostTradeSummary {
  total: number;
  matched: number;
  resolved: number;
  breaks: number;
  missing: number;
  received: number;
  notReceived: number;
  state: 'NO_FILLS' | 'BREAK' | 'MISSING' | 'WAITING' | 'MATCHED';
  label: string;
}

export interface PostTrade {
  order: { id: string; ref: string; status: string; ticker: string };
  fills: PostTradeFill[];
  summary: PostTradeSummary;
}

const STATE_CHIP: Record<PostTradeState, { label: string; tone: ChipTone }> = {
  MATCHED: { label: 'Matched', tone: 'green' },
  RESOLVED: { label: 'Resolved', tone: 'blue' },
  BREAK: { label: 'Break', tone: 'red' },
  MISSING_AT_CUSTODIAN: { label: 'Missing at custodian', tone: 'amber' },
  RECEIVED: { label: 'Received, not matched yet', tone: 'violet' },
  NOT_YET_RECEIVED: { label: 'Not yet received', tone: 'grey' },
};

const SUMMARY_TONE: Record<PostTradeSummary['state'], ChipTone> = { NO_FILLS: 'grey', MATCHED: 'green', BREAK: 'red', MISSING: 'amber', WAITING: 'grey' };

/** The queue of one order: every reconciliation item linked to a fill of the order (matched items, breaks and internal-only orphans). */
export function postTradeHref(order: { id: string; ref: string }, itemId?: string | null) {
  return `/internal/operations/reconciliation?orderId=${encodeURIComponent(order.id)}&orderRef=${encodeURIComponent(order.ref)}${itemId ? `&item=${encodeURIComponent(itemId)}` : ''}`;
}

/**
 * Post-trade reconciliation of one order for the order sheet: per fill the broker reference and the custodian match state (matched, break,
 * missing at the custodian, not yet received), an order-level summary chip, and the button that opens the reconciliation queue filtered to the order.
 * The visual design of this control awaits the client's inspiration image (NX-006); it is built to match the rest of the sheet.
 */
export function PostTradeCard({ order }: { order: OrderDetail }) {
  const can = useCan();
  const canOpen = can(P.RECON_READ);
  const fillCount = order.fills.length;
  const q = useQuery({
    queryKey: ['order-book', 'post-trade', order.id, fillCount],
    queryFn: () => api<PostTrade>(`/reconciliation/orders/${order.id}/post-trade`),
    enabled: fillCount > 0,
    refetchInterval: fillCount > 0 ? 60_000 : false,
  });
  const s = q.data?.summary;

  return (
    <DetailSection
      title="Post-trade reconciliation"
      description="Each fill is compared with the custodian's own record of the trade, using the broker reference entered with the fill."
      actions={
        fillCount > 0 && s ? <StatusChip tone={SUMMARY_TONE[s.state]}>{s.label}</StatusChip> : undefined
      }
    >
      {fillCount === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12.5px] text-muted-foreground">No fills yet. Once a fill is recorded it is compared with the custodian's record.</p>
          <div className="text-right">
            <Button variant="secondary" disabled>
              Open post-trade reconciliation
            </Button>
            <p className="mt-1 text-[11.5px] text-muted-foreground">Available once a fill is recorded.</p>
          </div>
        </div>
      ) : q.error ? (
        <p className="text-[12.5px] text-danger">
          Could not read the reconciliation state: {(q.error as Error).message}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void q.refetch()}>
            Retry
          </button>
        </p>
      ) : !q.data ? (
        <p className="text-[12.5px] text-muted-foreground">Reading the custodian match state…</p>
      ) : (
        <>
          <ul className="divide-y divide-[#eceff2] overflow-hidden rounded-[10px] border border-[#e1e7f0]" aria-label="Fills and their custodian match state">
            {q.data.fills.map((f) => {
              const chip = STATE_CHIP[f.state];
              return (
                <li key={f.fillId} className="px-3 py-2.5" data-fill-state={f.state}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 text-[12.5px]">
                      <span className="num font-semibold">
                        Fill {f.seq} · {f.tradeReference ?? 'no broker reference'}
                      </span>
                      <span className="num ml-2 text-muted-foreground">
                        {formatQuantity(f.quantity)} @ {formatPrice(f.price)}
                      </span>
                    </div>
                    <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                    {f.detail}
                    {f.custodian ? ` ${f.custodian}${f.custodianRef ? ` · ${f.custodianRef}` : ''}.` : ''}
                    {f.itemId && canOpen && (
                      <>
                        {' '}
                        <Link href={postTradeHref(q.data.order, f.itemId)} className="font-semibold text-primary hover:underline">
                          Open case
                        </Link>
                      </>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {canOpen ? (
              <Button asChild variant="secondary">
                <Link href={postTradeHref(q.data.order)}>Open post-trade reconciliation</Link>
              </Button>
            ) : (
              <>
                <Button variant="secondary" disabled>
                  Open post-trade reconciliation
                </Button>
                <span className="text-[12px] text-muted-foreground">Your role cannot open the reconciliation workspace.</span>
              </>
            )}
            {s && s.state !== 'MATCHED' && <span className="text-[12px] text-muted-foreground">The queue is filtered to this order and also lists internal-only items.</span>}
          </div>
        </>
      )}
    </DetailSection>
  );
}
