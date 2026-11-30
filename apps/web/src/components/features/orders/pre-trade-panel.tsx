'use client';

import * as React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import { LIMIT_ACTION_LABELS, LIMIT_METRIC_LABELS, type PreTradeAssessment, type PreTradeCheck, type PreTradeResult, type Side } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { PanelSkeleton } from '@/components/nx/layout';
import { StatusChip } from '@/components/os/os-ui';
import { ORDER_KEYS, OUTCOME_CHIP, TICKET_KEYS, type PreTradeView } from './order-types';

export interface PreTradeParams {
  portfolioId: string;
  securityId: string;
  side: Side;
  quantity: number;
  price: number;
}

/** Debounce a value so the pre-trade check runs once the user pauses typing. */
export function useDebounced<T>(value: T, ms = 450): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** `POST /limits/pre-trade`: which limits would this trade trigger? Runs only when every input is valid; the previous result stays visible while the next one loads. */
export function usePreTrade(p: Partial<PreTradeParams>, enabled = true) {
  const ready = enabled && !!p.portfolioId && !!p.securityId && !!p.side && typeof p.quantity === 'number' && p.quantity > 0 && typeof p.price === 'number' && p.price > 0;
  const key = React.useMemo(() => (ready ? { portfolioId: p.portfolioId, securityId: p.securityId, side: p.side, quantity: p.quantity, price: p.price } : null), [ready, p.portfolioId, p.securityId, p.side, p.quantity, p.price]);
  return useQuery({
    queryKey: ORDER_KEYS.preTrade(key),
    queryFn: () => api<PreTradeResult>('/limits/pre-trade', { method: 'POST', body: key }),
    enabled: ready,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: false,
  });
}

/** The instruction a pre-trade assessment is computed for. Its JSON is the cache key, and also what "a fresh check" means: any change to it makes an earlier check outdated. */
export interface AssessParams {
  portfolioId: string;
  securityId: string;
  side: Side;
  quantity: number;
  price: number;
}
export const assessKey = (p: Partial<AssessParams>): string | null =>
  p.portfolioId && p.securityId && p.side && typeof p.quantity === 'number' && p.quantity > 0 && typeof p.price === 'number' && p.price > 0
    ? JSON.stringify({ portfolioId: p.portfolioId, securityId: p.securityId, side: p.side, quantity: p.quantity, price: p.price })
    : null;
export const fetchAssessment = (key: string, signal?: AbortSignal) => api<PreTradeAssessment>('/orders/pre-trade', { method: 'POST', body: JSON.parse(key), signal });

/** `POST /orders/pre-trade`: the order ticket's live assessment (dealing account, fee, ADV, issuer, the four named checks). The previous result stays visible while the next loads. */
export function useAssessment(key: string | null) {
  return useQuery({ queryKey: TICKET_KEYS.assess(key), queryFn: ({ signal }) => fetchAssessment(key!, signal), enabled: !!key, placeholderData: keepPreviousData, staleTime: 15_000, retry: false });
}

const fmt = (n: number, unit: '%' | '×') => (unit === '%' ? `${n.toFixed(1)}%` : `${n.toFixed(2)}×`);
const STATE_TONE = { within: 'green', amber: 'amber', breach: 'red' } as const;
const STATE_LABEL = { within: 'Within', amber: 'Amber', breach: 'Breach' } as const;

function CheckRow({ c }: { c: PreTradeCheck }) {
  const direction = c.metric === 'LIQUIDITY_COVER_MIN' ? 'minimum' : 'maximum';
  return (
    <li className={cn('rounded-[10px] border px-3 py-2.5', c.triggered ? (c.action === 'BLOCK' ? 'border-[#f2b8c2] bg-[#fff6f7]' : 'border-[#e0c397] bg-[#fffaf0]') : 'border-[#e8edf4] bg-white')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-bold leading-snug">
            {c.name}
            <span className="num ml-2 text-[11.5px] font-medium text-[#6d7a8f]">{c.ref}</span>
          </div>
          <div className="text-[12px] text-[#6d7a8f]">
            {LIMIT_METRIC_LABELS[c.metric]}
            {c.portfolioName ? ` · ${c.portfolioName}` : ' · firm-wide'}
            {c.driver ? ` · ${c.driver}` : ''}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {c.triggered && <StatusChip tone={c.action === 'BLOCK' ? 'red' : 'amber'} className="h-[22px] px-2 text-[11px]">{LIMIT_ACTION_LABELS[c.action]} triggered</StatusChip>}
          <StatusChip tone={STATE_TONE[c.state]} className="h-[22px] px-2 text-[11px]">
            {STATE_LABEL[c.state]}
          </StatusChip>
        </div>
      </div>
      <div className="num mt-1.5 text-[12.5px] text-[#2e3a4d]">
        {fmt(c.before, c.unit)} → <b>{fmt(c.after, c.unit)}</b> <span className="text-[#6d7a8f]">against a {fmt(c.threshold, c.unit)} {direction}</span>
        {!c.triggered && c.state === 'breach' && <span className="ml-1 text-[#6d7a8f]">(already breached; this order does not make it worse)</span>}
      </div>
    </li>
  );
}

/**
 * The pre-trade limit check: outcome banner, then every limit measured after the order (triggered ones first).
 * Used live in the order ticket and, with the stored result, in the order drawer.
 */
export function PreTradeChecks({
  result,
  loading,
  error,
  idle,
  fetching,
  className,
}: {
  result?: PreTradeView | null;
  loading?: boolean;
  error?: string | null;
  /** shown when the inputs are incomplete */
  idle?: React.ReactNode;
  /** a refresh is in flight behind the visible result */
  fetching?: boolean;
  className?: string;
}) {
  if (loading && !result) return <PanelSkeleton rows={3} />;
  if (error && !result)
    return (
      <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
        <CircleAlert className="mt-px size-4 shrink-0" />
        <span>The pre-trade check could not run: {error}</span>
      </div>
    );
  if (!result) return <div className="rounded-[10px] border border-dashed border-[#d6dde8] bg-[#fbfcfe] px-3.5 py-5 text-center text-[13px] text-[#6d7a8f]">{idle ?? 'Choose a portfolio and security and enter a quantity to check the order against the limit book.'}</div>;

  const o = OUTCOME_CHIP[result.outcome];
  const triggered = result.checks.filter((c) => c.triggered);
  const others = result.checks.filter((c) => !c.triggered).sort((a, b) => b.usedPct - a.usedPct);
  const Icon = result.outcome === 'OK' ? CircleCheck : result.outcome === 'BLOCK' ? CircleAlert : TriangleAlert;
  const tone = result.outcome === 'OK' ? 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]' : result.outcome === 'BLOCK' ? 'border-[#f2b8c2] bg-[#fff0f2] text-[#b32b43]' : 'border-[#e0c397] bg-[#fffaf0] text-[#8c5a0b]';

  return (
    <div className={cn('space-y-3', fetching && 'opacity-70 transition-opacity', className)} aria-live="polite">
      <div className={cn('flex items-start gap-2.5 rounded-[10px] border px-3.5 py-3', tone)}>
        <Icon className="mt-px size-[18px] shrink-0" />
        <div className="min-w-0 text-[13px] leading-snug">
          <div className="font-extrabold">{o.label}</div>
          <div className="mt-0.5">{o.blurb}</div>
          {result.messages.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
              {result.messages.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {result.checks.length === 0 ? (
        <p className="text-[12.5px] text-[#6d7a8f]">There are no active limits to measure this order against.</p>
      ) : (
        <>
          {triggered.length > 0 && (
            <div>
              <div className="os-label mb-1.5">Triggered by this order</div>
              <ul className="space-y-2">
                {triggered.map((c) => (
                  <CheckRow key={`${c.limitId}-${c.portfolioId ?? 'all'}`} c={c} />
                ))}
              </ul>
            </div>
          )}
          {others.length > 0 && (
            <div>
              <div className="os-label mb-1.5">Other limits after this order</div>
              <ul className="space-y-2">
                {others.map((c) => (
                  <CheckRow key={`${c.limitId}-${c.portfolioId ?? 'all'}`} c={c} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
