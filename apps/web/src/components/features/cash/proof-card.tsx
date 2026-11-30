'use client';

import * as React from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import type { CashPosition, CashProofLine } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/controls';
import { OsCard } from '@/components/os/os-ui';
import { fromCents, isNeg, isZero, money, signedMoney, sumCents, toCents } from './cash-model';
import { DotTitle } from './cash-ui';

/** Diagnostic available = the proof lines added up before the floor at zero (they sum to availableTrading when the balance is not negative). */
export const diagnosticOf = (p: CashPosition) => fromCents(sumCents(p.proof.map((l) => l.amount)));

function lineTone(l: CashProofLine) {
  const c = toCents(l.amount);
  if (l.source === 'LEDGER') return 'text-black';
  if (c === 0n) return 'text-[#6d7a8f]';
  return c < 0n ? 'text-[#b32b43]' : 'text-[#087a61]';
}

/** Tag on the right of a proof row: the reservation reference, or the source of the line (LEDGER, POLICY, CONTROL). */
export const proofTag = (l: CashProofLine) => (l.source === 'RESERVATION' ? (l.ref ?? 'RESERVATIONS') : l.source);

/**
 * Available cash proof (reference: "● Available cash proof" with the Reproducible tag): every line of the formula with its source tag, then the
 * diagnostic and the order-eligible number, and the ledger integrity line.
 */
export function ProofCard({ position, loading, error }: { position?: CashPosition; loading: boolean; error?: string }) {
  const diagnostic = position ? diagnosticOf(position) : '0.00';
  const ccy = position?.currency ?? 'USD';
  return (
    <OsCard>
      <div className="flex items-center justify-between gap-3 border-b border-[#e8edf4] px-[22px] py-[18px]">
        <DotTitle>Available cash proof</DotTitle>
        <span title="Every line below is read from the ledger, reservations, holds, withdrawals or policy, and they add up to the number orders are checked against." className="inline-flex h-[28px] items-center rounded-[7px] border border-[#9ed3c1] bg-[#f4fbf8] px-3 text-[13px] font-bold text-[#0b7a52]">
          Reproducible
        </span>
      </div>

      <div className="px-[22px] pb-[18px] pt-1.5">
        {error ? (
          <div className="py-6 text-[13.5px] text-danger">{error}</div>
        ) : loading || !position ? (
          <div className="space-y-3 py-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-4" style={{ width: `${88 - i * 12}%` }} />
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center text-[14px]">
              {position.proof.map((l, i) => (
                <React.Fragment key={l.key}>
                  <div className={cn('min-w-0 border-b border-[#eceff4] py-[9px] pr-3 text-[#1f2a3d]', i === 0 && 'font-medium')}>
                    {l.label}
                    {l.ref && l.source !== 'RESERVATION' && <span className="ml-2 text-[12.5px] text-[#6d7a8f]">{l.ref}</span>}
                  </div>
                  <div className={cn('num border-b border-[#eceff4] py-[9px] pl-3 text-right font-extrabold', lineTone(l))}>{i === 0 ? money(l.amount, ccy) : signedMoney(l.amount, ccy, true)}</div>
                  <div className="num min-w-[5.5rem] border-b border-[#eceff4] py-[9px] pl-6 text-right text-[13.5px] font-extrabold text-black">{proofTag(l)}</div>
                </React.Fragment>
              ))}
            </div>

            <div className="mt-0 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 bg-[#f4f7fc] px-3.5 py-3 text-[14px] text-[#1f2a3d]">
              <div>Diagnostic available</div>
              <div className={cn('num text-right text-[14px] font-extrabold', isNeg(diagnostic) ? 'text-[#b32b43]' : 'text-black')}>{signedMoney(diagnostic, ccy, false)}</div>
              <div className="min-w-0 py-0.5">Order eligible = max(0, diagnostic available)</div>
              <div className="num text-right text-[22px] font-extrabold leading-tight tracking-[-0.02em] text-black">{money(position.availableTrading, ccy)}</div>
            </div>

            <IntegrityLine position={position} />
          </>
        )}
      </div>
    </OsCard>
  );
}

/** Ledger integrity: debits equal credits, and the ledger's book cash agrees with the portfolio's CASH holding (a clear red warning when not). */
export function IntegrityLine({ position }: { position: CashPosition }) {
  const i = position.integrity;
  const ccy = position.currency;
  const holding = i.holdingCash;
  const diff = holding !== null ? fromCents(toCents(position.bookCash) - toCents(holding)) : null;
  const ok = i.balanced && i.matchesHolding;
  return (
    <div className="mt-3 space-y-1.5">
      <div className={cn('flex items-start gap-2 text-[13px]', i.balanced ? 'text-[#0b6b52]' : 'font-bold text-[#b32b43]')}>
        {i.balanced ? <CircleCheck className="mt-px size-4 shrink-0" /> : <CircleAlert className="mt-px size-4 shrink-0" />}
        <span className="num">
          {i.balanced ? 'Ledger balanced: ' : 'Ledger out of balance: '}
          posted debits {money(i.debits, ccy)} {i.balanced ? '=' : '≠'} credits {money(i.credits, ccy)}
        </span>
      </div>
      <div className={cn('flex items-start gap-2 text-[13px]', i.matchesHolding ? 'text-[#0b6b52]' : 'rounded-[8px] border border-[#f2b8c2] bg-[#fff0f2] px-3 py-2 font-bold text-[#b32b43]')}>
        {i.matchesHolding ? <CircleCheck className="mt-px size-4 shrink-0" /> : <CircleAlert className="mt-px size-4 shrink-0" />}
        <span className="num">
          {i.matchesHolding
            ? holding === null
              ? `Book cash ${money(position.bookCash, ccy)}; the portfolio holds no cash line to compare.`
              : `Book cash ${money(position.bookCash, ccy)} agrees with the portfolio cash holding ${money(holding, ccy)}.`
            : `Book cash ${money(position.bookCash, ccy)} does not agree with the portfolio cash holding ${money(holding, ccy)}${diff !== null && !isZero(diff) ? ` (difference ${signedMoney(diff, ccy)})` : ''}. Do not rely on this balance until the difference is explained.`}
        </span>
      </div>
      {!ok && <span className="sr-only">Integrity warning</span>}
    </div>
  );
}
