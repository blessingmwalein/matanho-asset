'use client';

import * as React from 'react';
import { CircleAlert } from 'lucide-react';
import { JOURNAL_STATUS_TONES, type JournalStatus, type WithdrawalStatus } from '@nexus/shared';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { StatusChip, type ChipTone } from '@/components/os/os-ui';
import { isNeg, isZero, money } from './cash-model';

/** Section title with the small blue dot used on the reference screen ("● Immutable double-entry cash ledger"). */
export function DotTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <h2 className={cn('flex items-center gap-2.5 text-[17px] font-extrabold leading-tight tracking-[-0.015em] text-black', className)}>
      <span className="size-[7px] shrink-0 rounded-full bg-[#2864ff]" aria-hidden />
      {children}
    </h2>
  );
}

/**
 * A disabled action keeps a visible reason (permission or maker-checker hint). The API enforces; this is a hint only.
 * The title is applied after mount: the session (and so the permission) is not known on the server pass, so rendering it earlier would
 * mismatch the server HTML when the session is already cached on the client.
 */
export function Hint({ text, children, className }: { text?: string; children: React.ReactNode; className?: string }) {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  return (
    <span title={mounted ? text : undefined} className={cn('inline-flex', className)}>
      {children}
    </span>
  );
}

const JOURNAL_TONE_TO_CHIP: Record<(typeof JOURNAL_STATUS_TONES)[JournalStatus], ChipTone> = { neutral: 'grey', amber: 'amber', green: 'green', red: 'red' };

/** Status chip as on the reference screen: the status code in capitals (POSTED, PENDING_APPROVAL). */
export function JournalChip({ status, className }: { status: JournalStatus; className?: string }) {
  return (
    <StatusChip tone={JOURNAL_TONE_TO_CHIP[JOURNAL_STATUS_TONES[status]]} className={cn('h-[26px] px-2.5 text-[12px] font-extrabold tracking-[0.01em]', className)}>
      {status}
    </StatusChip>
  );
}

export function WithdrawalChip({ status }: { status: WithdrawalStatus }) {
  const tone: ChipTone = status === 'APPROVED' ? 'green' : status === 'PENDING_APPROVAL' ? 'amber' : status === 'REJECTED' ? 'red' : 'grey';
  return (
    <StatusChip tone={tone} className="h-[26px] px-2.5 text-[12px] font-extrabold">
      {status}
    </StatusChip>
  );
}

/** Signed amount: outflows red, inflows green, zero muted. */
export function Signed({ value, currency, className, plain }: { value: string; currency: string; className?: string; plain?: boolean }) {
  const neg = isNeg(value);
  const zero = isZero(value);
  return (
    <span className={cn('num whitespace-nowrap font-bold', !plain && (zero ? 'text-[#6d7a8f]' : neg ? 'text-[#b32b43]' : 'text-[#087a61]'), className)}>
      {zero ? money(0, currency) : `${neg || plain ? '' : '+'}${money(value, currency)}`}
    </span>
  );
}

/** A server error rendered as the app does: red alert, with any field-level lines listed under it. */
export function ServerError({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  const message = error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
  // an import error lists every offending line under `csv` and again one by one as `line.N`: show the list once
  const all = error instanceof ApiError && error.errors ? Object.entries(error.errors).filter(([k]) => k !== '_') : [];
  const lines = all.some(([k]) => k === 'csv') ? all.filter(([k]) => !k.startsWith('line.')) : all;
  return (
    <div role="alert" className={cn('flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger', className)}>
      <CircleAlert className="mt-px size-4 shrink-0" />
      <div className="min-w-0">
        <div className="[overflow-wrap:anywhere]">{message}</div>
        {lines.length > 0 && (
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px]">
            {lines.map(([k, v]) => (
              <li key={k} className="whitespace-pre-line [overflow-wrap:anywhere]">
                <span className="font-semibold">{k}</span>: {v}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Soft information strip used inside dialogs and tabs. */
export function Notice({ tone = 'blue', children, className }: { tone?: 'blue' | 'amber' | 'red' | 'green'; children: React.ReactNode; className?: string }) {
  const t = { blue: 'border-[#d3e0ff] bg-[#f3f7ff] text-[#2b3f6b]', amber: 'border-[#ecd49a] bg-[#fff8e6] text-[#7a5410]', red: 'border-[#f2b8c2] bg-[#fff0f2] text-[#9a2238]', green: 'border-[#a9dcca] bg-[#f0faf7] text-[#0b6b52]' }[tone];
  return <div className={cn('rounded-[10px] border px-3.5 py-2.5 text-[13px] leading-relaxed', t, className)}>{children}</div>;
}

/** Footer line under a list ("Showing 20 of 134"). */
export function ListFoot({ children }: { children: React.ReactNode }) {
  return <div className="border-t border-[#eceff4] px-4 py-2.5 text-[12.5px] text-[#6d7a8f]">{children}</div>;
}

/** Bordered scroll container for a table inside a card (tables scroll inside their card, never the page). */
export function TableBox({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('nx-scroll min-w-0 overflow-hidden rounded-[12px] border border-[#e3e9f1] bg-white', className)}>{children}</div>;
}

/** Plain table matching the DataTable look in the Investment OS theme, for small lists with row actions. */
export function SimpleTable({ head, children, minWidth = 640 }: { head: Array<{ label: React.ReactNode; align?: 'left' | 'right' | 'center'; className?: string }>; children: React.ReactNode; minWidth?: number }) {
  return (
    <div className="nx-scroll min-w-0 overflow-auto">
      <table data-nx-table className="w-full border-collapse text-[13.5px]" style={{ minWidth }}>
        <thead className="bg-surface-2">
          <tr>
            {head.map((h, i) => (
              <th key={i} className={cn('h-[40px] whitespace-nowrap border-b border-border px-3 text-left text-[13px] font-extrabold normal-case tracking-normal text-black', h.align === 'right' && 'text-right', h.align === 'center' && 'text-center', h.className)}>
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export const Td = ({ className, align, ...props }: React.ComponentProps<'td'> & { align?: 'right' | 'center' }) => (
  <td className={cn('border-b border-border-soft px-3 py-[11px] align-middle', align === 'right' && 'num text-right', align === 'center' && 'text-center', className)} {...props} />
);
