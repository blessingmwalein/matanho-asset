'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, Info } from 'lucide-react';
import { useCatClock } from '@/lib/cat-time';
import { cn } from '@/lib/utils';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';

/** Palette sampled from the reference screenshots (see globals.css :root:has(.os-root)). */
export const OS_COLORS = {
  blue: '#2864ff',
  violet: '#7357f6',
  teal: '#08a8ba',
  amber: '#e49719',
  red: '#e24c63',
  grey: '#9ba7b8',
  benchmark: '#7c899b',
  navy: '#113258',
  green: '#087f5b',
} as const;
export const OS_SERIES = [OS_COLORS.blue, OS_COLORS.violet, OS_COLORS.teal, OS_COLORS.amber, OS_COLORS.grey];

/* ── Buttons ───────────────────────────────────────────────────────────────── */
export function OsButton({ tone = 'secondary', ...props }: Omit<ButtonProps, 'variant' | 'size'> & { tone?: 'primary' | 'secondary' }) {
  return <Button {...props} size="os" variant={tone === 'primary' ? 'osPrimary' : 'osSecondary'} />;
}

/* ── Page header: blue accent bar, blue tracked eyebrow, big title, actions ── */
export function OsPageHeader({
  eyebrow,
  title,
  description,
  actions,
  live,
  className,
}: {
  eyebrow: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** append the live "DD MMM YYYY · HH:MM CAT" to the eyebrow (dashboard) */
  live?: boolean;
  className?: string;
}) {
  const clock = useCatClock();
  return (
    <div className={cn('mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-4', className)}>
      <div className="flex min-w-0 gap-4">
        <span className="w-[4px] shrink-0 self-stretch rounded-full bg-[#245cff]" aria-hidden />
        <div className="min-w-0">
          <div className="os-eyebrow">
            {eyebrow}
            {live && clock ? ` · ${clock.date} · ${clock.time} CAT` : ''}
          </div>
          <h1 className="mt-1.5 text-[30px] font-extrabold leading-[1.1] tracking-[-0.03em] text-black">{title}</h1>
          {description && <p className="mt-2 max-w-[900px] text-[14.5px] leading-relaxed text-[#5a677c]">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </div>
  );
}

/* ── Cards ─────────────────────────────────────────────────────────────────── */
export function OsCard({ className, children, ...props }: React.ComponentProps<'section'>) {
  return (
    <section className={cn('os-card min-w-0', className)} {...props}>
      {children}
    </section>
  );
}

export function OsCardHeader({
  eyebrow,
  title,
  description,
  actions,
  link,
  indicative,
  className,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  link?: { label: string; href?: string; onClick?: () => void };
  indicative?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex items-start justify-between gap-4 px-[22px] pt-[20px]', className)}>
      <div className="min-w-0">
        {eyebrow && <div className="os-eyebrow">{eyebrow}</div>}
        <h2 className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">
          {title}
          {indicative && <IndicativeTag />}
        </h2>
        {description && <p className="mt-1.5 text-[14px] leading-snug text-[#5a677c]">{description}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {actions}
        {link &&
          (link.href ? (
            <Link href={link.href} className="whitespace-nowrap text-[14px] font-bold text-[#245cff] hover:underline">
              {link.label} →
            </Link>
          ) : (
            <button onClick={link.onClick} className="whitespace-nowrap text-[14px] font-bold text-[#245cff] hover:underline">
              {link.label} →
            </button>
          ))}
      </div>
    </div>
  );
}

export function OsCardBody({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('px-[22px] pb-[22px] pt-4', className)} {...props} />;
}

/* ── Indicative tag: marks every block backed by sample data ───────────────── */
export function IndicativeTag({ className, label = 'Indicative' }: { className?: string; label?: string }) {
  return (
    <span
      title="Sample data for demonstration. This block is not calculated from your records."
      className={cn('inline-flex h-[22px] items-center gap-1 rounded-[7px] border border-[#ecd49a] bg-[#fff8e6] px-2 text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#8a5a0b]', className)}
    >
      <Info className="size-3" /> {label}
    </span>
  );
}

/* ── Sparkline (pure SVG, smooth) ──────────────────────────────────────────── */
export function Sparkline({ values, color = OS_COLORS.blue, width = 104, height = 36, className }: { values: number[]; color?: string; width?: number; height?: number; className?: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 3;
  const pts = values.map((v, i) => [pad + (i * (width - pad * 2)) / (values.length - 1), pad + (1 - (v - min) / span) * (height - pad * 2)] as const);
  let d = `M ${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    const cx = (x0 + x1) / 2;
    d += ` C ${cx.toFixed(1)} ${y0.toFixed(1)}, ${cx.toFixed(1)} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className={className} aria-hidden>
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Deterministic wave used when a KPI has no stored history (decorative only; the card says what it is). */
export function waveFrom(seed: number, n = 12, drift = 0.4): number[] {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const out: number[] = [];
  let v = 50;
  for (let i = 0; i < n; i++) {
    v += (rnd() - 0.5) * 14 + drift * 3;
    out.push(v);
  }
  return out;
}

/* ── KPI card: label, big value, sub-line, coloured sparkline ────────────────
 * The value never truncates (no ellipsis): it scales with the tile width (container query units) and wraps as a last
 * resort. The sparkline is decorative, so it only appears when the tile is wide enough to give the value its room
 * (otherwise it would squeeze "US$ 84.62M" down to "U…"); the sub-line wraps too.
 */
export function OsKpiCard({
  label,
  value,
  sub,
  spark,
  sparkColor = OS_COLORS.blue,
  tint,
  loading,
  href,
  indicative,
  className,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  spark?: number[];
  sparkColor?: string;
  tint?: 'pink';
  loading?: boolean;
  href?: string;
  indicative?: boolean;
  className?: string;
}) {
  const inner = (
    <div className="@container relative flex h-full min-h-[122px] flex-col justify-between px-5 pb-4 pt-[18px]">
      <div className="flex items-start justify-between gap-2">
        <div className="os-label leading-snug">{label}</div>
        {indicative && <IndicativeTag />}
      </div>
      <div className="mt-2 flex items-end justify-between gap-x-3">
        <div className="min-w-0 flex-1">
          {loading ? (
            <Skeleton className="h-8 w-28" />
          ) : (
            <div className="num text-[length:clamp(1.2rem,13cqw,2.143rem)] font-extrabold leading-[1.08] tracking-[-0.03em] [overflow-wrap:anywhere] @[16rem]:text-[length:clamp(1.2rem,11cqw,2.143rem)]">{value}</div>
          )}
          <div className="mt-2 text-[13px] leading-snug text-[#6d7a8f]">{sub}</div>
        </div>
        {spark && !loading && <Sparkline values={spark} color={sparkColor} className="mb-0.5 hidden h-auto w-[5rem] shrink-0 @[16rem]:block" />}
      </div>
    </div>
  );
  const cls = cn('os-card block overflow-hidden transition-shadow', tint === 'pink' && 'bg-[linear-gradient(135deg,#ffffff_55%,#fff1f4)]', href && 'hover:shadow-[0_10px_28px_-12px_rgba(16,32,64,0.22)]', className);
  return href ? (
    <Link href={href} className={cls}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/* ── Scope chips row (Whole portfolio / Listed equity / …) ─────────────────── */
export function ScopeChips<T extends string>({ label = 'Portfolio scope', items, value, onChange, right }: { label?: string; items: ReadonlyArray<{ key: T; label: string }>; value: T; onChange: (v: T) => void; right?: React.ReactNode }) {
  return (
    <div className="os-card flex flex-wrap items-center gap-x-3 gap-y-2.5 px-[18px] py-3.5">
      <span className="os-label mr-1">{label}</span>
      {items.map((i) => (
        <button
          key={i.key}
          onClick={() => onChange(i.key)}
          aria-pressed={value === i.key}
          className={cn(
            'h-[38px] rounded-[12px] border px-4 text-[14px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
            value === i.key ? 'border-[#245cff] bg-[#2864ff] text-white shadow-[0_6px_14px_-6px_rgba(35,88,238,0.6)]' : 'border-[#e1e7f0] bg-[#f9fbfe] text-[#1f2937] hover:border-[#c8d3e2] hover:bg-white',
          )}
        >
          {i.label}
        </button>
      ))}
      {right && <div className="ml-auto text-[13px] text-[#6d7a8f]">{right}</div>}
    </div>
  );
}

/* ── Tabs ──────────────────────────────────────────────────────────────────── */
export interface TabItem<T extends string> {
  key: T;
  label: string;
  count?: number;
}

/** White pill tabs (dashboard sub-tabs). */
export function PillTabs<T extends string>({ tabs, value, onChange, className }: { tabs: ReadonlyArray<TabItem<T>>; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cn('nx-scroll inline-flex max-w-full gap-1 overflow-x-auto rounded-[14px] border border-[#e1e7f0] bg-[#fbfcfe] p-1.5', className)}>
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={cn('shrink-0 rounded-[10px] px-[18px] py-[9px] text-[14px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', value === t.key ? 'bg-white font-bold text-foreground shadow-[0_1px_3px_rgba(16,32,64,0.1)]' : 'font-semibold text-[#4b5870] hover:text-foreground')}
        >
          {t.label}
          {t.count !== undefined && <span className="num ml-2 font-bold text-[#4b5870]">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Underline tabs (Private markets / Orders style). */
export function UnderlineTabs<T extends string>({ tabs, value, onChange, className }: { tabs: ReadonlyArray<TabItem<T>>; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cn('nx-scroll flex gap-1 overflow-x-auto border-b border-[#e3e9f1]', className)}>
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={cn('-mb-px shrink-0 border-b-[2.5px] px-[14px] py-[13px] text-[14.5px] outline-none transition-colors focus-visible:text-foreground', value === t.key ? 'border-[#245cff] font-extrabold text-foreground' : 'border-transparent font-semibold text-[#4b5870] hover:text-foreground')}
        >
          {t.label}
          {t.count !== undefined && <span className="num ml-2 text-[#4b5870]">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Small segmented toggle used for chart periods and scenarios (1M 3M YTD 1Y / Base Downside Upside). */
export function OsSegmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: ReadonlyArray<{ value: T; label: string }>; className?: string }) {
  return (
    <div role="tablist" className={cn('inline-flex items-center gap-0.5 rounded-[12px] border border-[#e1e7f0] bg-[#f4f6fa] p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn('h-[34px] min-w-[44px] rounded-[9px] px-3.5 text-[13.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', value === o.value ? 'bg-white font-extrabold text-foreground shadow-[0_1px_3px_rgba(16,32,64,0.12)]' : 'font-semibold text-[#5a677c] hover:text-foreground')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── Status chips ──────────────────────────────────────────────────────────── */
const CHIP = {
  amber: 'border-[#e0c397] bg-[#fffaf0] text-[#8c5a0b]',
  green: 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]',
  red: 'border-[#f2b8c2] bg-[#fff0f2] text-[#b32b43]',
  blue: 'border-[#c9d9ff] bg-[#eef3ff] text-[#2052dc]',
  violet: 'border-[#d5cbfb] bg-[#f4f1ff] text-[#5b3fd6]',
  grey: 'border-[#dbe2ec] bg-[#f4f6f9] text-[#475569]',
} as const;
export type ChipTone = keyof typeof CHIP;

export function StatusChip({ tone = 'grey', children, className }: { tone?: ChipTone; children: React.ReactNode; className?: string }) {
  return <span className={cn('inline-flex h-[28px] items-center whitespace-nowrap rounded-[8px] border px-3 text-[12.5px] font-bold', CHIP[tone], className)}>{children}</span>;
}

/* ── "Today at a glance" strip: navy lead cell + metric cells ──────────────── */
export function GlanceStrip({
  lead,
  cells,
}: {
  lead: { eyebrow: string; title: string; body: string };
  cells: Array<{ label: string; value: React.ReactNode; sub?: React.ReactNode; href?: string }>;
}) {
  return (
    <div className="os-card grid overflow-hidden lg:grid-cols-[minmax(0,1.15fr)_repeat(4,minmax(0,1fr))]">
      <div className="bg-[#0f2c52] bg-[linear-gradient(135deg,#0f2c52,#123a66)] px-[22px] py-5 text-white">
        <div className="text-[11.5px] font-extrabold uppercase tracking-[0.1em] text-[#a9c2ea]">{lead.eyebrow}</div>
        <div className="mt-2 text-[21px] font-extrabold leading-tight tracking-[-0.02em]">{lead.title}</div>
        <div className="mt-2 text-[13px] leading-snug text-[#c3d4ef]">{lead.body}</div>
      </div>
      {cells.map((c) => {
        const body = (
          <div className="h-full border-t border-[#eceff4] px-[22px] py-5 lg:border-l lg:border-t-0">
            <div className="os-label">{c.label}</div>
            <div className="num mt-2.5 text-[19px] font-extrabold tracking-[-0.02em]">{c.value}</div>
            <div className="mt-1.5 text-[13px] text-[#6d7a8f]">{c.sub}</div>
          </div>
        );
        return c.href ? (
          <Link key={c.label} href={c.href} className="transition-colors hover:bg-[#fafbfe]">
            {body}
          </Link>
        ) : (
          <div key={c.label}>{body}</div>
        );
      })}
    </div>
  );
}

/** Blue arrow link used in card footers. */
export function OsLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1.5 text-[14px] font-bold text-[#245cff] hover:underline">
      {children} <ArrowRight className="size-4" />
    </Link>
  );
}
