'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { initials, type TicketCheck } from '@nexus/shared';
import { cn } from '@/lib/utils';

/** Shared look of every input in the order ticket (49px high, 10px radius, as in the reference screens). */
export const FIELD_CLS =
  'h-[49px] w-full rounded-[10px] border border-[#dfe5ee] bg-white px-[14px] text-[15px] text-[#111827] outline-none transition-colors placeholder:text-[#9aa5b5] hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15 disabled:cursor-not-allowed disabled:bg-[#f4f6f9] disabled:text-[#8a98aa] aria-[invalid=true]:border-[#d23d54] aria-[invalid=true]:ring-[3px] aria-[invalid=true]:ring-[#d23d54]/10';

/** Label above a control, with the required asterisk, a help line and the validation error. */
export function TField({ label, required, error, help, htmlFor, className, children }: { label: string; required?: boolean; error?: string; help?: React.ReactNode; htmlFor?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('grid min-w-0 content-start gap-[7px]', className)}>
      <label htmlFor={htmlFor} className="text-[13px] font-medium leading-none text-[#4a5568]">
        {label}
        {required && <span className="ml-0.5 text-[#4a5568]">*</span>}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-[12px] font-medium leading-snug text-[#d23d54]">
          {error}
        </p>
      ) : help ? (
        <p className="text-[12px] leading-snug text-[#6d7a8f]">{help}</p>
      ) : null}
    </div>
  );
}

/** Native select (the reference uses the browser control) with a quiet caret. */
export function TSelect({ id, value, onChange, options, disabled, invalid, placeholder }: { id?: string; value: string; onChange: (v: string) => void; options: ReadonlyArray<{ value: string; label: string }>; disabled?: boolean; invalid?: boolean; placeholder?: string }) {
  return (
    <div className="relative">
      <select id={id} value={value} disabled={disabled} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)} className={cn(FIELD_CLS, 'cursor-pointer appearance-none pr-10')}>
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-[14px] top-1/2 size-4 -translate-y-1/2 text-[#6d7a8f]" aria-hidden />
    </div>
  );
}

/** Labelled statistic of the price & valuation grid. `value === null` renders "Not available" with the reason, never an invented number. */
export function StatCell({ label, value, sub, className }: { label: string; value: React.ReactNode | null; sub?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 border-[#e8edf4] px-[14px] py-[15px]', className)}>
      <div className="text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-[#5a677c]">{label}</div>
      {value === null ? <div className="mt-[7px] text-[15px] font-semibold text-[#8a98aa]">Not available</div> : <div className="num mt-[7px] text-[17px] font-extrabold leading-tight tracking-[-0.01em]">{value}</div>}
      <div className="mt-[5px] text-[12px] leading-snug text-[#6d7a8f]">{sub}</div>
    </div>
  );
}

/** One of the three tiles under the dealing account (Consideration, ADV participation, Post-trade issuer). */
export function MiniTile({ label, value, sub, title }: { label: string; value: React.ReactNode; sub?: React.ReactNode; title?: string }) {
  return (
    <div title={title} className="@container min-w-0 rounded-[12px] border border-[#e1e7f0] bg-white px-[14px] py-[13px]">
      <div className="text-[11.5px] font-extrabold uppercase tracking-[0.06em] leading-snug text-[#5a677c]">{label}</div>
      <div className="num mt-2 text-[length:clamp(0.95rem,9cqw,1.25rem)] font-extrabold leading-tight tracking-[-0.01em] [overflow-wrap:anywhere]">{value}</div>
      <div className="mt-[5px] text-[11.5px] leading-snug text-[#6d7a8f]">{sub}</div>
    </div>
  );
}

const DOT = { PASS: 'bg-[#0aa37f]', WARN: 'bg-[#e49719]', BLOCK: 'bg-[#d23d54]' } as const;
const OUTCOME_TEXT = { PASS: 'Pass', WARN: 'Warn', BLOCK: 'Block' } as const;
const OUTCOME_COLOR = { PASS: 'text-[#111827]', WARN: 'text-[#8c5a0b]', BLOCK: 'text-[#b32b43]' } as const;

/** One named pre-trade check: dot, label, Pass / Warn / Block. A Warn or Block explains itself on a second line; a Pass keeps its reason in the tooltip. */
export function CheckRow({ check }: { check: TicketCheck }) {
  const loud = check.outcome !== 'PASS';
  return (
    <li title={check.message} className={cn('rounded-[10px] border bg-white px-[15px] py-[10px]', check.outcome === 'BLOCK' ? 'border-[#f2b8c2] bg-[#fff6f7]' : check.outcome === 'WARN' ? 'border-[#e0c397] bg-[#fffaf0]' : 'border-[#e1e7f0]')}>
      <div className="flex min-h-[18px] items-center gap-3">
        <span className={cn('size-[9px] shrink-0 rounded-full', DOT[check.outcome])} aria-hidden />
        <span className="min-w-0 flex-1 text-[13.5px] font-bold leading-snug">{check.label}</span>
        {check.needsApproval && <span className="shrink-0 rounded-md border border-[#e0c397] bg-white px-1.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-[0.05em] text-[#8c5a0b]">Needs approval</span>}
        <span className={cn('shrink-0 text-[12.5px] font-extrabold', OUTCOME_COLOR[check.outcome])}>{OUTCOME_TEXT[check.outcome]}</span>
      </div>
      {loud && <p className="mt-1.5 pl-[21px] text-[12.5px] leading-snug text-[#4a5568]">{check.message}</p>}
    </li>
  );
}

/** Issuer tile: the stored logo when the security has one, otherwise its initials. */
export function IssuerTile({ name, logoUrl, className }: { name: string; logoUrl?: string | null; className?: string }) {
  return (
    <span aria-hidden className={cn('grid size-[52px] shrink-0 place-items-center overflow-hidden rounded-[12px] border border-[#e1e7f0] bg-white text-[17px] font-extrabold tracking-[0.02em] text-[#245cff]', className)}>
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoUrl} alt="" className="size-full object-contain p-1.5" />
      ) : (
        initials(name)
      )}
    </span>
  );
}
