'use client';

import * as React from 'react';
import { AVAILABLE_CASH_RULE, type CashPosition } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/controls';
import { money, signedMoney } from './cash-model';

export type ExplainTopic = 'BALANCE' | 'POSTED' | 'RESERVED' | 'HOLDS' | 'EXPECTED' | 'AVAILABLE' | 'WITHDRAWABLE';

interface TileSpec {
  topic: ExplainTopic;
  label: string;
  value: (p: CashPosition) => string;
  caption: string;
  link: (p: CashPosition) => string;
  top: string;
  dark?: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function tiles(rule: string): TileSpec[] {
  return [
    { topic: 'POSTED', label: 'Posted / settled', value: (p) => money(p.postedSettled, p.currency), caption: 'Approved internal cash · externally settled', link: () => 'Explain', top: 'border-t-[#2864ff]' },
    { topic: 'RESERVED', label: 'Reserved', value: (p) => money(p.reserved, p.currency), caption: 'Approved buy commitment · off-ledger', link: (p) => plural(p.reservationCount, 'reservation', 'reservations'), top: 'border-t-[#c3d3fa]' },
    { topic: 'HOLDS', label: 'Blocked / holds', value: (p) => money(p.holds, p.currency), caption: 'Compliance, legal and operational holds', link: () => 'Explain', top: 'border-t-[#c3d3fa]' },
    { topic: 'EXPECTED', label: 'Expected net', value: (p) => signedMoney(p.expectedNet, p.currency), caption: 'Inflows less expected outflows · projection only', link: (p) => plural(p.expectedMovements, 'movement', 'movements'), top: 'border-t-[#c3d3fa]' },
    { topic: 'AVAILABLE', label: 'Available trading cash', value: (p) => money(p.availableTrading, p.currency), caption: `Order eligible · rule ${rule}`, link: () => 'Reproduce number', top: 'border-t-[#0b3aa8]', dark: true },
    { topic: 'WITHDRAWABLE', label: 'Withdrawable cash', value: (p) => money(p.withdrawable, p.currency), caption: 'Settled less reservations, holds and buffer', link: () => 'Explain', top: 'border-t-[#c3d3fa]' },
  ];
}

/**
 * The six balance tiles (reference: Posted / settled · Reserved · Blocked / holds · Expected net · Available trading cash · Withdrawable cash).
 * Every tile opens the Explain drawer for its number; the dark tile is the one an order is checked against.
 */
export function BalanceTiles({ position, loading, onExplain }: { position?: CashPosition; loading: boolean; onExplain: (t: ExplainTopic) => void }) {
  const specs = tiles(position?.ruleVersion ?? AVAILABLE_CASH_RULE);
  return (
    <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      {specs.map((t) => (
        <div
          key={t.topic}
          className={cn(
            'os-card flex min-w-0 flex-col justify-between overflow-hidden border-t-[3px] px-[15px] pb-[13px] pt-[14px]',
            t.top,
            t.dark && 'border-[#0f45c2] bg-[#1250d6] text-white shadow-[0_14px_28px_-14px_rgba(18,80,214,0.75)]',
          )}
        >
          <div>
            <div className={cn('text-[11.5px] font-extrabold uppercase leading-snug tracking-[0.04em]', t.dark ? 'text-white' : 'text-black')}>{t.label}</div>
            {loading || !position ? (
              <Skeleton className={cn('mt-2 h-6 w-32', t.dark && 'bg-white/25')} />
            ) : (
              <div className="num mt-[9px] text-[20px] font-extrabold leading-tight tracking-[-0.02em] [overflow-wrap:anywhere]">{t.value(position)}</div>
            )}
            <div className={cn('mt-[7px] text-[13px] leading-snug', t.dark ? 'text-[#dbe6ff]' : 'text-[#27324a]')}>{t.caption}</div>
          </div>
          <button
            type="button"
            onClick={() => onExplain(t.topic)}
            disabled={loading || !position}
            className={cn('mt-3 self-start text-[13px] font-extrabold outline-none hover:underline focus-visible:underline disabled:opacity-60', t.dark ? 'text-white' : 'text-[#245cff]')}
          >
            {position ? t.link(position) : 'Explain'}
          </button>
        </div>
      ))}
    </div>
  );
}
