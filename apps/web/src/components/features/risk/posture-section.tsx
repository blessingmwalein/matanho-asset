'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { GlanceStrip, IndicativeTag, OS_COLORS } from '@/components/os/os-ui';
import { Skeleton } from '@/components/ui/controls';
import { formatCompactMoney, formatDate } from '@nexus/shared';
import { fmtSignedPct, fmtX, type RiskMeasures, type RiskOverview } from './types';

export const SECTION_IDS = { liquidity: 'risk-liquidity', drivers: 'risk-drivers', stress: 'risk-stress', limits: 'risk-limits' } as const;

export function jumpTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ── Current risk posture: navy lead card + four cells ─────────────────────── */
export function PostureStrip({ d }: { d: RiskOverview }) {
  const p = d.posture;
  const closest = p.closest;
  const fmtUnit = (n: number, unit: '%' | 'x') => (unit === 'x' ? fmtX(n) : `${n.toFixed(2)}%`);
  return (
    <GlanceStrip
      lead={{ eyebrow: 'Current risk posture', title: p.headline, body: p.body }}
      cells={[
        { label: 'Closest limit', value: `${closest.label} · ${closest.utilisationPct}%`, sub: `${fmtUnit(Math.abs(closest.headroom), closest.unit)} ${closest.headroom < 0 ? 'over' : 'headroom'}`, href: `#${SECTION_IDS.limits}` },
        { label: 'Severe stress', value: fmtSignedPct(p.severeStressPct), sub: 'Cross-asset scenario', href: `#${SECTION_IDS.stress}` },
        { label: '30D liquidity', value: fmtX(d.liquidity.cover), sub: `Floor ${fmtX(d.scenario.model.policy.minLiquidityCover)}`, href: `#${SECTION_IDS.liquidity}` },
        { label: 'Open compliance', value: String(d.compliance.total), sub: [d.compliance.enhancedReviews ? `${d.compliance.enhancedReviews} enhanced review${d.compliance.enhancedReviews === 1 ? '' : 's'}` : 'No enhanced reviews', d.compliance.openCases ? `${d.compliance.openCases} open case${d.compliance.openCases === 1 ? '' : 's'}` : null].filter(Boolean).join(' · '), href: `#${SECTION_IDS.limits}` },
      ]}
    />
  );
}

/* ── Jump chips ─────────────────────────────────────────────────────────────── */
export function JumpChips({ asOf }: { asOf: string }) {
  const items: Array<[string, string]> = [
    ['Liquidity', SECTION_IDS.liquidity],
    ['Risk drivers', SECTION_IDS.drivers],
    ['Stress', SECTION_IDS.stress],
    ['Limits & cases', SECTION_IDS.limits],
  ];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-[14px] border border-[#e1e7f0] bg-[#fbfcfe] p-1.5 pl-4">
        <span className="os-label mr-2 text-[#6d7a8f]">Jump to</span>
        {items.map(([label, id]) => (
          <button key={id} type="button" onClick={() => jumpTo(id)} className="rounded-[10px] px-3.5 py-2 text-[14px] font-semibold text-[#2e3a4d] outline-none transition-colors hover:bg-white hover:shadow-[0_1px_3px_rgba(16,32,64,0.1)] focus-visible:ring-2 focus-visible:ring-primary/40">
            {label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2 text-[12.5px] text-[#6d7a8f]">
        <IndicativeTag label="Indicative thresholds" />
        As of {new Date(asOf).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Harare' })} CAT
      </div>
    </div>
  );
}

/* ── KPI cards ──────────────────────────────────────────────────────────────── */
function RiskKpi({ label, value, sub, indicative, tint, href }: { label: string; value: React.ReactNode; sub: React.ReactNode; indicative?: boolean; tint?: boolean; href?: string }) {
  const body = (
    <div className="flex h-full min-h-[108px] flex-col justify-between px-5 pb-3 pt-4">
      <div className="flex items-start justify-between gap-2">
        <div className="os-label leading-snug">{label}</div>
        {indicative && <IndicativeTag />}
      </div>
      <div>
        <div className="num mt-2 text-[28px] font-extrabold leading-none tracking-[-0.03em]">{value}</div>
        <div className="mt-2 text-[13px] text-[#6d7a8f]">{sub}</div>
      </div>
      <i className="mt-2.5 block h-[3px] rounded-full opacity-60" style={{ background: `linear-gradient(90deg, ${OS_COLORS.blue}, ${OS_COLORS.teal}33)` }} />
    </div>
  );
  const cls = cn('os-card block overflow-hidden', tint && 'border-[#f2c9d2] bg-[linear-gradient(135deg,#ffffff_55%,#fff1f4)]', href && 'transition-shadow hover:shadow-[0_10px_28px_-12px_rgba(16,32,64,0.22)]');
  return href ? (
    <a href={href} className={cls}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function KpiRow({ d }: { d: RiskOverview }) {
  const m = d.riskMeasures;
  const e = d.exposure;
  const limit = d.limitBook.rows.find((r) => r.key === 'illiquid');
  const noVar = m.var1dPct === null || m.esPct === null;
  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <RiskKpi
          label={`${m.confidence}% 1D VaR`}
          value={m.var1dPct === null ? '—' : `${m.var1dPct.toFixed(2)}%`}
          sub={
            m.var1dPct === null ? (
              <span title={m.reason ?? undefined}>Not enough price history</span>
            ) : m.varDeltaBps === null ? (
              `${m.observations} observations`
            ) : (
              `${m.varDeltaBps >= 0 ? '+' : '−'}${Math.abs(m.varDeltaBps)} bps vs prior close`
            )
          }
        />
        <RiskKpi label="Expected shortfall" value={m.esPct === null ? '—' : `${m.esPct.toFixed(2)}%`} sub={noVar ? 'Needs price history' : `${m.confidence}% tail mean`} />
        <RiskKpi label="Liquidity cover" value={fmtX(d.liquidity.cover)} sub="30-day base case" />
        <RiskKpi label="FX unhedged" value={`${e.fxLinkedPct.toFixed(1)}%`} sub="Non-USD and ZSE/VFEX-listed NAV" />
        <RiskKpi label="Illiquid NAV" value={`${e.illiquidPct.toFixed(1)}%`} sub={limit ? `Limit ${limit.threshold.toFixed(1)}%` : 'Private and real assets'} />
        <RiskKpi label="Human action" value={String(d.humanAction.total)} sub={`${d.humanAction.limits} limit${d.humanAction.limits === 1 ? '' : 's'} · ${d.humanAction.compliance} compliance`} tint />
      </div>
      <VarNote m={m} />
    </>
  );
}

/** What the VaR figure is made of: method, window, price source, and the share it cannot see (no price series). */
function VarNote({ m }: { m: RiskMeasures }) {
  return (
    <div className="os-card px-[22px] py-3.5 text-[12.5px] leading-relaxed text-[#5a677c]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="os-label">Value at risk</span>
        <span className="font-bold text-foreground">{m.model}</span>
        {m.available && m.from && m.to && m.observations > 0 && (
          <span className="num">
            {formatDate(m.from)} to {formatDate(m.to)}
          </span>
        )}
        {m.priceSources.length > 0 && <span>Prices: {m.priceSources.join(', ')}</span>}
        {m.available && m.var1dUsd !== null && m.esUsd !== null && m.observations > 0 && (
          <span className="num">
            1-day VaR {formatCompactMoney(m.var1dUsd)} · ES {formatCompactMoney(m.esUsd)}
          </span>
        )}
      </div>
      {m.available ? (
        <p className="mt-1.5">
          Stored daily closes applied to today&apos;s holdings.{' '}
          {m.unpricedPct > 0
            ? `${m.unpricedPct.toFixed(1)}% of value has no price series (${m.unpriced.join(', ')}) and counts as zero variance, so the figure understates risk by that share.`
            : 'Every non-cash holding has a price series.'}{' '}
          {m.cashPct > 0 && `Cash (${m.cashPct.toFixed(1)}%) carries no market risk.`}
        </p>
      ) : (
        <p className="mt-1.5 text-[#8c5a0b]">{m.reason ?? 'Not available.'} Value at risk is left blank rather than estimated.</p>
      )}
      {m.available && m.byPortfolio.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold">By portfolio</span>
          {m.byPortfolio.map((p) => (
            <span key={p.id} title={p.reason ?? `${p.observations} observations · ${p.pricedPct.toFixed(0)}% priced`} className="num inline-flex h-[26px] items-center gap-1.5 rounded-[8px] border border-[#dbe2ec] bg-[#f4f6f9] px-2.5 text-[12px] font-semibold text-[#475569]">
              {p.ref}
              <span className="text-foreground">{p.var1dPct === null ? 'n/a' : `${p.var1dPct.toFixed(2)}%`}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function PostureSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-[122px] w-full" />
      <Skeleton className="h-[56px] w-[480px] max-w-full" />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[108px]" />
        ))}
      </div>
      <Skeleton className="h-[420px] w-full" />
    </div>
  );
}
