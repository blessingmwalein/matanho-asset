'use client';

import * as React from 'react';
import Link from 'next/link';
import { formatCompactMoney, formatMoney, formatPercent, PORTFOLIO_TYPE_LABELS, type PortfolioType } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { OsCard, OsCardBody, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { HeadroomBars, type BarTone } from '@/components/os/os-charts';
import { EmptyState } from '@/components/nx/layout';
import type { InsightsDashboard } from './types';

const signed = (v: number | null) => (v === null ? '—' : formatPercent(v, 2, { signed: true }));
const tone = (v: number | null) => (v === null ? '' : v >= 0 ? 'text-success' : 'text-danger');

/** Performance tab: per-portfolio year-to-date return against its own benchmark (real NAV series). */
export function PerformanceTab({ data }: { data: InsightsDashboard }) {
  const rows = data.portfolios;
  return (
    <OsCard>
      <OsCardHeader eyebrow="Performance" title="Portfolio return vs benchmark" description="Year-to-date return of each open portfolio from its stored NAV series, against its benchmark index." link={{ label: 'Open attribution', href: '/internal/performance' }} />
      <OsCardBody className="px-0 pb-2 pt-4">
        {rows.length === 0 ? (
          <EmptyState title="No portfolios yet" description="Create a portfolio to see its performance here." />
        ) : (
          <div className="nx-scroll overflow-x-auto">
            <table data-nx-table className="w-full min-w-[760px] border-collapse text-[13.5px]">
              <thead>
                <tr className="border-y border-[#eceff2] text-left">
                  <th className="px-[22px] text-left">Portfolio</th>
                  <th className="px-3 text-left">Type</th>
                  <th className="px-3 text-left">AUM</th>
                  <th className="px-3 text-left">YTD return</th>
                  <th className="px-3 text-left">Benchmark YTD</th>
                  <th className="px-3 text-left">Active</th>
                  <th className="px-3 text-left">Benchmark</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-[#eceff2] last:border-b-0 hover:bg-[#f9fbfd]">
                    <td className="px-[22px]">
                      <Link href={`/internal/portfolios/${r.id}`} className="font-bold hover:text-primary">
                        {r.name}
                      </Link>
                      <div className="num text-[12px] text-[#6d7a8f]">{r.ref}</div>
                    </td>
                    <td className="px-3 text-[#4a5568]">{PORTFOLIO_TYPE_LABELS[r.type as PortfolioType] ?? r.type}</td>
                    <td className="num px-3 font-bold">{formatCompactMoney(r.aum, data.currency)}</td>
                    <td className={cn('num px-3 font-bold', tone(r.ytd))}>{r.ytd === null ? '—' : formatPercent(r.ytd, 2)}</td>
                    <td className="num px-3">{r.benchmarkYtd === null ? '—' : formatPercent(r.benchmarkYtd, 2)}</td>
                    <td className={cn('num px-3 font-bold', tone(r.active))}>{signed(r.active)}</td>
                    <td className="px-3 text-[#6d7a8f]">{r.benchmark ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </OsCardBody>
    </OsCard>
  );
}

/** Risk & liquidity tab: real concentration and cash cover, with the indicative policy limits alongside. */
export function RiskLiquidityTab({ data }: { data: InsightsDashboard }) {
  const { concentration, liquidity } = data.risk;
  const maxPct = Math.max(...concentration.map((c) => c.pct), 1);
  const coverState = liquidity.cover30 >= data.liquidityHorizon.floor ? 'within' : 'breach';
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <OsCard>
        <OsCardHeader eyebrow="Concentration" title="Largest positions" description="Holdings aggregated across all open portfolios as a share of the whole book." link={{ label: 'Holdings', href: '/internal/holdings' }} />
        <OsCardBody className="pt-5">
          {concentration.length === 0 ? (
            <EmptyState title="No holdings yet" />
          ) : (
            <HeadroomBars
              rows={concentration.map((c, i) => ({
                key: c.ticker,
                label: (
                  <span>
                    <b className="font-bold">{c.ticker}</b> <span className="text-[#6d7a8f]">{c.name}</span>
                  </span>
                ),
                pct: (c.pct / maxPct) * 100,
                valueLabel: `${c.pct.toFixed(1)}%`,
                tone: (['indigo', 'blue', 'teal'] as BarTone[])[i % 3],
                note: formatMoney(c.value, data.currency, { decimals: 0 }),
              }))}
            />
          )}
          <p className="mt-4 text-[12px] text-[#6d7a8f]">Indicative single-issuer limit: {data.headroom.rows.find((r) => r.key === 'issuer')?.limit ?? 10}% of the whole book. Positions are real; the limit is a sample policy value.</p>
        </OsCardBody>
      </OsCard>

      <div className="grid gap-4">
        <OsCard>
          <OsCardHeader eyebrow="Liquidity" title="Cash cover" description="Portfolio cash, liquid fixed income and funding-plan sources against issued capital calls, forecast outflows and a baseline outflow assumption." link={{ label: 'Cash ledger', href: '/internal/activity' }} />
          <OsCardBody className="grid gap-4 pt-5 sm:grid-cols-2">
            <Fact label="Cash on book" value={formatMoney(liquidity.cash, data.currency, { decimals: 0 })} sub={`${liquidity.cashPct.toFixed(1)}% of the whole book`} />
            <Fact label="Fixed income" value={formatMoney(liquidity.fixedIncome, data.currency, { decimals: 0 })} sub="Liquid sovereign paper" />
            <Fact label="Capital calls due ≤ 30d" value={formatMoney(liquidity.callsDue.amount, data.currency, { decimals: 0 })} sub={`${liquidity.callsDue.count} call${liquidity.callsDue.count === 1 ? '' : 's'}`} />
            <div>
              <div className="os-label">30-day liquidity cover</div>
              <div className="num mt-2 flex items-center gap-3 text-[24px] font-extrabold">
                {liquidity.cover30.toFixed(2)}×
                <StatusChip tone={coverState === 'within' ? 'green' : 'red'}>{coverState === 'within' ? 'Above floor' : 'Below floor'}</StatusChip>
              </div>
              <div className="mt-1.5 text-[13px] text-[#6d7a8f]">Policy floor {data.liquidityHorizon.floor.toFixed(2)}×{data.liquidityHorizon.floorRef ? ` (${data.liquidityHorizon.floorRef})` : ''}</div>
            </div>
          </OsCardBody>
        </OsCard>
        <OsCard>
          <OsCardHeader eyebrow="Limits" title="Policy utilisation" indicative={!!data.headroom.indicative} description={data.headroom.note} link={{ label: 'Inspect risk', href: '/internal/risk' }} />
          <OsCardBody className="pt-5">
            <HeadroomBars
              rows={data.headroom.rows.map((r, i) => ({
                key: r.key,
                label: r.label,
                pct: r.used,
                valueLabel: `${r.current.toFixed(1)}% / ${r.limit}%`,
                tone: r.state === 'breach' ? 'red' : r.state === 'amber' ? 'amber' : (['indigo', 'amber', 'teal', 'teal'] as BarTone[])[i % 4],
              }))}
            />
          </OsCardBody>
        </OsCard>
      </div>
    </div>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <div className="os-label">{label}</div>
      <div className="num mt-2 text-[22px] font-extrabold tracking-[-0.02em]">{value}</div>
      {sub && <div className="mt-1.5 text-[13px] text-[#6d7a8f]">{sub}</div>}
    </div>
  );
}
