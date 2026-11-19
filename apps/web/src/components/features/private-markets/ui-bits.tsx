'use client';

import * as React from 'react';
import { IndicativeTag, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { cn } from '@/lib/utils';

/** Compact Indicative tag for rows, list items and small cards. */
export function MiniTag({ className }: { className?: string }) {
  return <IndicativeTag className={cn('h-[18px] gap-0.5 rounded-[6px] px-1.5 text-[9px] [&_svg]:size-2.5', className)} />;
}

const EVENT_TONE: Record<string, ChipTone> = { ISSUED: 'blue', FUNDED: 'green', PAID: 'green', OVERDUE: 'red', CANCELLED: 'grey' };
const EVENT_LABEL: Record<string, string> = { ISSUED: 'Issued', FUNDED: 'Funded', PAID: 'Paid', OVERDUE: 'Overdue', CANCELLED: 'Cancelled' };

export function EventStatusChip({ status }: { status: string }) {
  return (
    <StatusChip tone={EVENT_TONE[status] ?? 'grey'} className="h-[24px] text-[12px]">
      {EVENT_LABEL[status] ?? status}
    </StatusChip>
  );
}

/** Small uppercase blue-grey label used inside cards (mini cards, footer strips). */
export function CardLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-[#4a5568]', className)}>{children}</div>;
}
