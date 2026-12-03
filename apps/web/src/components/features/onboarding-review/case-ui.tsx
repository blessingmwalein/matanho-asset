'use client';

import * as React from 'react';
import { CircleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';

/* Small building blocks for the Onboarding & KYC workspace (reference: onboarding-kyc-1/2 screenshots).
 * Colours are the Investment OS tokens (see globals.css :root:has(.os-root) and components/os/os-ui.tsx). */

export const INK = '#0b1220';
export const MUTED = '#6d7a8f';
export const LINE = '#e1e7f0';

/** Card with a blue tracked eyebrow, bold title, optional sub-line and right-hand actions. */
export function CardHead({ eyebrow, title, sub, right, className }: { eyebrow: string; title: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-x-4 gap-y-3', className)}>
      <div className="min-w-0 flex-1 basis-[220px]">
        <div className="os-eyebrow">{eyebrow}</div>
        <h3 className="mt-1.5 text-[18px] font-extrabold leading-tight tracking-[-0.015em] text-black">{title}</h3>
        {sub && <p className="mt-1.5 text-[13px] leading-snug text-[#6d7a8f]">{sub}</p>}
      </div>
      {right && <div className="flex shrink-0 flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

/** Inner white card (radius 14, hairline border). */
export function InnerCard({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('min-w-0 rounded-[14px] border border-[#e1e7f0] bg-white p-[18px]', className)} {...props} />;
}

/** Soft rounded tag, e.g. "Digital", "Missing", "Risk · Medium". */
const PILL = {
  blue: 'bg-[#eaf0ff] text-[#2052dc]',
  green: 'bg-[#e6f6ef] text-[#087a61]',
  red: 'bg-[#fdebee] text-[#c0233f]',
  amber: 'bg-[#fdf1d7] text-[#9a6200]',
  grey: 'bg-[#eef1f6] text-[#4b5870]',
} as const;
export type PillTone = keyof typeof PILL;
export function Pill({ tone = 'blue', className, children, title }: { tone?: PillTone; className?: string; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex h-[28px] items-center whitespace-nowrap rounded-full px-3 text-[13px] font-extrabold', PILL[tone], className)}>
      {children}
    </span>
  );
}

/** Bordered tile: small uppercase label, bold value, muted sub-line (Decision brief). */
export function Tile({ label, value, sub, action, className }: { label: string; value: React.ReactNode; sub?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-w-0 flex-col rounded-[12px] border border-[#e1e7f0] bg-white px-[14px] py-3', className)}>
      <div className="text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#6d7a8f]">{label}</div>
      <div className="mt-1.5 text-[14px] font-extrabold leading-snug text-black [overflow-wrap:anywhere]">{value}</div>
      {sub && <div className="mt-1.5 text-[13px] leading-snug text-[#6d7a8f] [overflow-wrap:anywhere]">{sub}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Label (bold) with optional sub-line on the left, bold value on the right (Applicant-supplied data). */
export function DataRow({ label, sub, children }: { label: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[#e8edf4] py-3.5 first:pt-1 last:border-b-0 last:pb-1">
      <div className="min-w-0">
        <div className="text-[14px] font-extrabold leading-snug text-black">{label}</div>
        {sub && <div className="mt-1 text-[13px] leading-snug text-[#6d7a8f] [overflow-wrap:anywhere]">{sub}</div>}
      </div>
      {children !== undefined && <div className="max-w-[55%] shrink-0 pt-px text-right text-[14px] font-extrabold leading-snug text-[#1f2a3d] [overflow-wrap:anywhere]">{children}</div>}
    </div>
  );
}

/* ── Ring gauge ─────────────────────────────────────────────────────────────── */
const RING = { green: '#087f5b', blue: '#245cff', amber: '#b8730a', grey: '#cfd8e6' } as const;
export type RingTone = keyof typeof RING;

export function Ring({ percent, tone, className }: { percent: number; tone: RingTone; className?: string }) {
  const p = Math.max(0, Math.min(100, percent));
  return (
    <div className={cn('relative size-[68px] shrink-0', className)} role="img" aria-label={`${Math.round(p)} percent`}>
      <svg viewBox="0 0 36 36" className="size-full -rotate-90">
        <circle cx="18" cy="18" r="15.2" fill="none" stroke="#e9eef6" strokeWidth="3.4" />
        {p > 0 && <circle cx="18" cy="18" r="15.2" fill="none" stroke={RING[tone]} strokeWidth="3.4" strokeLinecap="round" pathLength={100} strokeDasharray={`${p} 100`} />}
      </svg>
      <span className="num absolute inset-0 grid place-items-center text-[14px] font-extrabold text-black">{Math.round(p)}%</span>
    </div>
  );
}

export function Gauge({ label, percent, tone, lines, title }: { label: string; percent: number; tone: RingTone; lines: React.ReactNode; title?: string }) {
  return (
    <div title={title} className="flex min-w-0 items-center gap-3 rounded-[14px] border border-[#e1e7f0] bg-white px-3.5 py-3.5">
      <Ring percent={percent} tone={tone} />
      <div className="min-w-0">
        <div className="text-[10.5px] font-extrabold uppercase tracking-[0.05em] text-[#6d7a8f]">{label}</div>
        <div className="mt-1 text-[13px] font-extrabold leading-snug text-[#0b1220]">{lines}</div>
      </div>
    </div>
  );
}

/** Collapsible strip: bold title, "+" / "−" at the right (Controls & workflow). */
export function Disclosure({ title, children, defaultOpen = false, className }: { title: string; children: React.ReactNode; defaultOpen?: boolean; className?: string }) {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  return (
    <div className={cn('rounded-[12px] border border-[#e1e7f0] bg-[#f9fbfe]', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 rounded-[12px] px-4 py-3 text-left text-[13.5px] font-bold text-[#1f2a3d] outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        {title}
        <span aria-hidden className="grid size-5 place-items-center text-[16px] font-semibold leading-none text-[#6d7a8f]">
          {open ? '−' : '+'}
        </span>
      </button>
      {open && (
        <div id={id} className="border-t border-[#e8edf4] px-4 pb-4 pt-3">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * The reasons an action is unavailable, written out beside its disabled button (a tooltip alone is never enough).
 * Pass the id to the button's aria-describedby so assistive technology reads the reason with the button.
 */
export function BlockedReasons({ items, id, className }: { items: readonly string[]; id?: string; className?: string }) {
  if (items.length === 0) return null;
  return (
    <ul id={id} data-testid="blocked-reasons" className={cn('mt-1.5 grid gap-1 text-[12.5px] leading-snug text-[#8c5a0b]', className)}>
      {items.map((r) => (
        <li key={r} className="flex items-start gap-1.5">
          <CircleAlert className="mt-[2px] size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">{r}</span>
        </li>
      ))}
    </ul>
  );
}

/** Quiet secondary button used inside the case cards (white, rounded, bold text). */
export const softButton =
  'inline-flex h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-[11px] border border-[#dde4ed] bg-white px-4 text-[13.5px] font-bold text-black shadow-[0_1px_2px_rgba(16,32,64,0.05)] outline-none transition-colors hover:border-[#c8d3e2] hover:bg-[#f9fbfd] focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-45';
