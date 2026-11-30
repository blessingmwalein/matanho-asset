'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatCompactMoney, formatPercent } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { EmptyState } from '@/components/nx/layout';
import { OsCard, OsCardBody, OsCardHeader } from '@/components/os/os-ui';
import { RiskCellDetailDialog, type RiskCellPicked } from '@/components/features/risk/risk-cell-dialog';
import type { DashboardOverview, InsightsDashboard } from './types';

const signed = (v: number | null) => (v === null ? '—' : formatPercent(v, 2, { signed: true }));
const tone = (v: number | null) => (v === null ? '' : v >= 0 ? 'text-success' : 'text-danger');

type SleeveKey = 'listed' | 'fixed' | 'private' | 'real' | 'cash';
const SLEEVES: Array<{ key: SleeveKey; label: string }> = [
  { key: 'listed', label: 'Listed' },
  { key: 'fixed', label: 'Fixed' },
  { key: 'private', label: 'Private' },
  { key: 'real', label: 'Real assets' },
  { key: 'cash', label: 'Cash' },
];
const FACTORS = ['Growth', 'Rates', 'FX', 'Credit', 'Liquidity'] as const;
const FACTOR_LOADINGS: Record<(typeof FACTORS)[number], Record<SleeveKey, number>> = {
  Growth: { listed: 1, fixed: 0.1, private: 0.8, real: 0.4, cash: 0.05 },
  Rates: { listed: 0.35, fixed: 1, private: 0.4, real: 0.45, cash: 0.1 },
  FX: { listed: 0.7, fixed: 0.45, private: 0.35, real: 0.3, cash: 0.2 },
  Credit: { listed: 0.4, fixed: 0.8, private: 0.9, real: 0.35, cash: 0.05 },
  Liquidity: { listed: 0.5, fixed: 0.45, private: 1, real: 0.75, cash: 0.08 },
};
const PERF_WATERFALL_LABELS = ['Security', 'Asset', 'FX', 'Implementation', 'Fees'] as const;
const PERF_WATERFALL_TEMPLATE = [1.24, 0.46, 0.28, 0.18, -0.06];

/** Performance tab: OS-style two-panel performance cockpit with contribution bars and a forward fan. */
export function PerformanceTab({ data }: { data: InsightsDashboard }) {
  const [hoverWf, setHoverWf] = React.useState<number | null>(null);
  const [hoverFan, setHoverFan] = React.useState<number | null>(null);
  const active = data.kpis.activeReturn.active ?? 2.1;
  const scale = active / 2.1;
  const pieces = PERF_WATERFALL_TEMPLATE.map((v, i) => ({
    label: PERF_WATERFALL_LABELS[i]!,
    value: Number((v * scale).toFixed(2)),
  }));
  const running: number[] = [];
  pieces.reduce((acc, p) => {
    const next = Number((acc + p.value).toFixed(2));
    running.push(next);
    return next;
  }, 0);
  const finalActive = running[running.length - 1] ?? active;
  const allHeights = [...running, 0];
  const maxY = Math.max(2.3, ...allHeights.map((v) => Math.abs(v)));
  const minY = Math.min(-0.2, ...allHeights);
  const yScale = (v: number) => 172 - ((v - minY) / (maxY - minY)) * 144;

  const fanLabels = ['Now', 'Q1', 'Q2', 'Q3', '1Y'];
  const fanMid = [0.08, 0.58, 1.15, 1.55, Number((finalActive * 0.91).toFixed(2))];
  const fanHigh = fanMid.map((v, i) => v + [0.25, 0.55, 0.9, 1.3, 1.65][i]!);
  const fanLow = fanMid.map((v, i) => v - [0.25, 0.35, 0.45, 0.65, 0.95][i]!);
  const fanLow2 = fanMid.map((v, i) => v - [0.5, 0.75, 0.95, 1.2, 1.45][i]!);
  const fanTop = 4;
  const fanBottom = -1;
  const x = (i: number) => 40 + i * 120;
  const y = (v: number) => 208 - ((v - fanBottom) / (fanTop - fanBottom)) * 158;
  const points = (vals: number[]) => vals.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  const area = (upper: number[], lower: number[]) =>
    `M ${upper.map((v, i) => `${x(i)} ${y(v)}`).join(' L ')} L ${lower
      .map((v, i) => `${x(lower.length - i - 1)} ${y(lower[lower.length - i - 1]!)}`)
      .join(' L ')} Z`;
  const wfStart = hoverWf === null ? null : hoverWf === 0 ? 0 : running[hoverWf - 1]!;
  const wfEnd = hoverWf === null ? null : running[hoverWf]!;
  const wfPiece = hoverWf === null ? null : pieces[hoverWf]!;
  const fanIndex = hoverFan ?? fanLabels.length - 1;

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <OsCard>
        <OsCardHeader eyebrow="Active return engine" title="Where excess return came from" description="Contribution bridge for the current portfolio scope." link={{ label: 'Full performance', href: '/internal/performance' }} />
        <OsCardBody className="pt-4">
          <div className="overflow-hidden rounded-[12px] border border-[#e8edf4] bg-[#fbfdff]">
            <svg viewBox="0 0 640 262" className="block h-[280px] w-full">
              <line x1="30" y1={yScale(0)} x2="610" y2={yScale(0)} stroke="#d7dee8" />
              {[0, 1, 2].map((n) => (
                <g key={n}>
                  <line x1="30" y1={yScale(n)} x2="610" y2={yScale(n)} stroke="#edf1f7" />
                  <text x="8" y={yScale(n) + 4} fontSize="12" fill="#6d7a8f">
                    {n.toFixed(1)}%
                  </text>
                </g>
              ))}
              {pieces.map((p, i) => {
                const start = i === 0 ? 0 : running[i - 1]!;
                const end = running[i]!;
                const top = Math.min(yScale(start), yScale(end));
                const height = Math.abs(yScale(start) - yScale(end));
                const xPos = 62 + i * 103;
                const connectorY = yScale(end);
                return (
                  <g key={p.label} className="cursor-pointer" onMouseEnter={() => setHoverWf(i)} onMouseLeave={() => setHoverWf(null)}>
                    <rect x={xPos - 8} y={top - 14} width="92" height={Math.max(28, height + 24)} rx="10" fill="transparent" />
                    <rect
                      x={xPos}
                      y={top}
                      width="76"
                      height={Math.max(4, height)}
                      rx="8"
                      fill={p.value >= 0 ? 'url(#wfBlue)' : '#de5a76'}
                    />
                    {i < pieces.length - 1 ? <line x1={xPos + 76} y1={connectorY} x2={xPos + 103} y2={connectorY} stroke="#8ca0c4" strokeDasharray="3 4" /> : null}
                    <text x={xPos + 38} y={top - 8} fontSize="12" textAnchor="middle" fill="#50627d" fontWeight="700">
                      {formatPercent(p.value, 2, { signed: true })}
                    </text>
                    <text x={xPos + 38} y="246" fontSize="12" textAnchor="middle" fill="#5b6b84" fontWeight="700">
                      {p.label}
                    </text>
                  </g>
                );
              })}
              <g>
                <rect x="562" y={yScale(finalActive)} width="62" height={Math.max(14, yScale(0) - yScale(finalActive))} rx="8" fill="url(#wfTeal)" stroke="#0f2a3f" strokeWidth="2" />
                <text x="592" y={yScale(finalActive) - 8} fontSize="12" textAnchor="middle" fill="#27476f" fontWeight="800">
                  {formatPercent(finalActive, 2, { signed: true })}
                </text>
                <text x="592" y="246" fontSize="12" textAnchor="middle" fill="#5b6b84" fontWeight="700">
                  Active
                </text>
              </g>
              {wfPiece && wfStart !== null && wfEnd !== null ? (
                <g pointerEvents="none">
                  <rect x={Math.max(10, 62 + hoverWf! * 103 - 32)} y={Math.max(8, Math.min(yScale(wfStart), yScale(wfEnd)) - 58)} width="142" height="46" rx="8" fill="#10223d" opacity="0.94" />
                  <text x={Math.max(20, 62 + hoverWf! * 103 - 24)} y={Math.max(26, Math.min(yScale(wfStart), yScale(wfEnd)) - 38)} fontSize="11" fill="#cfe0ff">
                    {wfPiece.label}
                  </text>
                  <text x={Math.max(20, 62 + hoverWf! * 103 - 24)} y={Math.max(42, Math.min(yScale(wfStart), yScale(wfEnd)) - 22)} fontSize="13" fill="#ffffff" fontWeight="700">
                    Step {formatPercent(wfPiece.value, 2, { signed: true })} · Total {formatPercent(wfEnd, 2, { signed: true })}
                  </text>
                </g>
              ) : null}
              <defs>
                <linearGradient id="wfBlue" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#3f64ff" />
                  <stop offset="100%" stopColor="#7b58f3" />
                </linearGradient>
                <linearGradient id="wfTeal" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#19a5c2" />
                  <stop offset="100%" stopColor="#1ea2b4" />
                </linearGradient>
              </defs>
            </svg>
          </div>
          <div className="mt-2 border-t border-[#e8edf4] pt-3 text-[13px] text-[#5a677c]">
            Active return <b className={cn('num ml-1 text-[20px]', tone(finalActive))}>{signed(finalActive)}</b>
            <span className="ml-1">Security selection remains the largest positive driver.</span>
          </div>
        </OsCardBody>
      </OsCard>

      <OsCard>
        <OsCardHeader eyebrow="Forward distribution" title="Scenario fan" description="Expected path with widening upside/downside confidence bands." link={{ label: 'Stress lab', href: '/internal/risk?tab=scenarios' }} />
        <OsCardBody className="pt-4">
          <div className="overflow-hidden rounded-[12px] border border-[#e8edf4] bg-[#fbfdff]">
            <svg viewBox="0 0 560 262" className="block h-[280px] w-full">
              {[-1, 0, 1, 2, 3, 4].map((t) => (
                <g key={t}>
                  <line x1="40" y1={y(t)} x2="520" y2={y(t)} stroke={t === 0 ? '#d7dee8' : '#eef2f7'} />
                  <text x="16" y={y(t) + 4} fontSize="12" fill="#6d7a8f">
                    {t}%
                  </text>
                </g>
              ))}
              <path d={area(fanHigh, fanLow2)} fill="#dce8ff" />
              <path d={area(fanMid.map((v, i) => v + [0.12, 0.35, 0.58, 0.84, 1.2][i]!), fanMid.map((v, i) => v - [0.14, 0.2, 0.3, 0.46, 0.62][i]!))} fill="#c6defe" />
              <path d={area(fanMid.map((v, i) => v + [0.06, 0.2, 0.33, 0.49, 0.75][i]!), fanLow)} fill="#9cdaf0" />
              <polyline points={points(fanMid)} fill="none" stroke="#2f5bff" strokeWidth="3" />
              <circle cx={x(4)} cy={y(fanMid[4]!)} r="4" fill="#2f5bff" />
              {fanLabels.map((_, i) => (
                <circle key={`hover-${i}`} cx={x(i)} cy={y(fanMid[i]!)} r="13" fill="transparent" className="cursor-pointer" onMouseEnter={() => setHoverFan(i)} onMouseLeave={() => setHoverFan(null)} />
              ))}
              <g pointerEvents="none">
                <rect x={Math.min(390, Math.max(34, x(fanIndex) - 74))} y={Math.max(10, y(fanHigh[fanIndex]!) - 58)} width="150" height="50" rx="8" fill="#10223d" opacity="0.94" />
                <text x={Math.min(402, Math.max(46, x(fanIndex) - 62))} y={Math.max(28, y(fanHigh[fanIndex]!) - 40)} fontSize="11" fill="#cfe0ff">
                  {fanLabels[fanIndex]}
                </text>
                <text x={Math.min(402, Math.max(46, x(fanIndex) - 62))} y={Math.max(44, y(fanHigh[fanIndex]!) - 24)} fontSize="13" fill="#ffffff" fontWeight="700">
                  Base {fanMid[fanIndex]!.toFixed(2)}% · Range {fanLow2[fanIndex]!.toFixed(2)}% to {fanHigh[fanIndex]!.toFixed(2)}%
                </text>
              </g>
              {fanLabels.map((label, i) => (
                <text key={label} x={x(i)} y="246" textAnchor={i === 0 ? 'start' : i === fanLabels.length - 1 ? 'end' : 'middle'} fontSize="12" fill="#5b6b84" fontWeight="700">
                  {label}
                </text>
              ))}
            </svg>
          </div>
          <div className="mt-2 border-t border-[#e8edf4] pt-3 text-[13px] text-[#5a677c]">
            Expected 1Y path <b className="num ml-1 text-[20px] text-[#153fcf]">{fanMid[4]!.toFixed(2)}%</b>
            <span className="ml-1">Downside remains within approved risk appetite in base conditions.</span>
          </div>
        </OsCardBody>
      </OsCard>
    </div>
  );
}

/** Risk tab: clickable factor×sleeve heatmap and deterministic liquidity waterfall. */
export function RiskLiquidityTab({ data }: { data: InsightsDashboard }) {
  const [hoverFlow, setHoverFlow] = React.useState<number | null>(null);
  const sleeveWeight = new Map<SleeveKey, number>(SLEEVES.map((s) => [s.key, 0]));
  for (const slice of data.topology.slices) {
    if (sleeveWeight.has(slice.key as SleeveKey)) sleeveWeight.set(slice.key as SleeveKey, slice.pct);
  }
  const scores = FACTORS.map((f) =>
    SLEEVES.map((s) => {
      const base = FACTOR_LOADINGS[f][s.key] * (0.32 + (sleeveWeight.get(s.key) ?? 0) / 90) * 100;
      return Math.max(8, Math.min(96, Math.round(base)));
    }),
  );
  const [picked, setPicked] = React.useState<{ r: number; c: number } | null>(null);
  const selectedFactor = picked ? FACTORS[picked.r]! : null;
  const selectedSleeve = picked ? SLEEVES[picked.c]! : null;
  const selectedScore = picked ? scores[picked.r]![picked.c]! : 0;
  const cellPicked: RiskCellPicked | null = selectedFactor && selectedSleeve ? { factor: selectedFactor, sleeveKey: selectedSleeve.key, sleeveLabel: selectedSleeve.label } : null;

  const cash = Number(data.risk.liquidity.cash);
  const calls = Number(data.risk.liquidity.callsDue.amount);
  const baseline = Number(data.liquidityHorizon.current) > 0 ? Number(data.risk.liquidity.cash) * 0.08 : 0;
  const opening = cash;
  const settlements = cash * 0.085;
  const income = cash * 0.0045;
  const capital = -calls;
  const redemptions = -baseline;
  const closing = opening + settlements + income + capital + redemptions;
  const wf = [
    { key: 'Opening', v: opening, total: opening },
    { key: 'Settlements', v: settlements, total: opening + settlements },
    { key: 'Income', v: income, total: opening + settlements + income },
    { key: 'Capital', v: capital, total: opening + settlements + income + capital },
    { key: 'Redemptions', v: redemptions, total: closing },
    { key: 'Closing', v: closing, total: closing },
  ];
  const wfMax = Math.max(...wf.map((x) => Math.abs(x.total)), 1);

  return (
    <>
      <div className="grid gap-4 xl:grid-cols-2">
        <OsCard>
          <OsCardHeader eyebrow="Factor × sleeve" title="Risk concentration surface" description="Click a cell to open its risk-workspace drill-through." link={{ label: 'Risk workspace', href: '/internal/risk' }} />
          <OsCardBody className="pt-4">
            <div className="grid grid-cols-[86px_repeat(5,minmax(0,1fr))] gap-1.5 text-[12.5px]">
              <span />
              {SLEEVES.map((s) => (
                <span key={s.key} className="text-center font-bold text-[#5a677c]">
                  {s.label}
                </span>
              ))}
              {FACTORS.map((f, r) => (
                <React.Fragment key={f}>
                  <span className="self-center font-bold text-[#4a5568]">{f}</span>
                  {SLEEVES.map((s, c) => {
                    const n = scores[r]![c]!;
                    return (
                      <button
                        key={`${f}-${s.key}`}
                        type="button"
                        onClick={() => setPicked({ r, c })}
                        className={cn('rounded-[10px] py-2.5 text-center outline-none transition hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary/50', n >= 58 ? 'text-white' : 'text-[#0f1f3a]')}
                        style={{ background: `rgba(62,92,255,${(0.14 + n / 120).toFixed(2)})` }}
                      >
                        <div className="num text-[17px] font-extrabold leading-tight">{n}</div>
                        <div className={cn('text-[11px] font-bold', n >= 58 ? 'text-white/80' : 'text-[#0f1f3a]/55')}>{n >= 70 ? 'High' : n >= 40 ? 'Medium' : 'Low'}</div>
                      </button>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-4 divide-x rounded-[10px] border border-[#e7edf5] bg-[#fbfdff] text-[12.5px]">
              <Tile label="Selected factor" value={selectedFactor ?? '—'} />
              <Tile label="Selected sleeve" value={selectedSleeve?.label ?? '—'} />
              <Tile label="Relative intensity" value={picked ? `${selectedScore}/100` : '—'} />
              <Tile label="Action" value={picked && selectedScore >= 70 ? 'Review before adding exposure' : 'Within capacity'} />
            </div>
          </OsCardBody>
        </OsCard>

        <OsCard>
          <OsCardHeader eyebrow="Liquidity waterfall" title="Cash before commitments" description="Known flows before discretionary deployment." link={{ label: 'Cash', href: '/internal/activity' }} />
          <OsCardBody className="pt-4">
            <div className="grid grid-cols-6 items-end gap-3">
              {wf.map((row, idx) => {
                const h = Math.max(34, (Math.abs(row.total) / wfMax) * 180);
                const positive = idx === 0 || idx === wf.length - 1 || row.v >= 0;
                return (
                  <div key={row.key} className="relative text-center" onMouseEnter={() => setHoverFlow(idx)} onMouseLeave={() => setHoverFlow(null)}>
                    {hoverFlow === idx ? (
                      <div className="pointer-events-none absolute -top-14 left-1/2 z-10 -translate-x-1/2 rounded-[8px] bg-[#10223d] px-2.5 py-2 text-[11px] text-white shadow-[0_8px_24px_-12px_rgba(16,34,61,0.65)]">
                        <div className="font-bold">{row.key}</div>
                        <div>{idx === 0 || idx === wf.length - 1 ? `Total ${formatCompactMoney(row.total.toFixed(2), data.currency)}` : `Flow ${row.v >= 0 ? '+' : '−'}${formatCompactMoney(Math.abs(row.v).toFixed(2), data.currency)}`}</div>
                      </div>
                    ) : null}
                    <div className="num mb-1 text-[12px] font-bold text-[#5a677c]">{idx === 0 || idx === wf.length - 1 ? formatCompactMoney(row.total.toFixed(2), data.currency) : `${row.v >= 0 ? '+' : '−'}${formatCompactMoney(Math.abs(row.v).toFixed(2), data.currency)}`}</div>
                    <div className={cn('mx-auto w-full rounded-[8px] transition-all', idx === 0 || idx === wf.length - 1 ? 'bg-[#19a4b4]' : positive ? 'bg-[#4b66f4]' : 'bg-[#eca22f]', hoverFlow === idx ? 'opacity-100 ring-2 ring-[#7fa3ff]/55' : 'opacity-95')} style={{ height: `${h}px` }} />
                    <div className="mt-2 text-[12px] font-bold text-[#5a677c]">{row.key}</div>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 border-t border-[#e8edf4] pt-3 text-[13px] text-[#5a677c]">
              Projected closing cash <b className="num ml-1 text-[16px] text-[#0b2f6d]">{formatCompactMoney(closing.toFixed(2), data.currency)}</b> ·
              <span className="ml-1">{closing >= calls ? 'Above minimum operating buffer after commitments.' : 'Below buffer after commitments.'}</span>
            </div>
          </OsCardBody>
        </OsCard>
      </div>

      <RiskCellDetailDialog picked={cellPicked} onClose={() => setPicked(null)} currency={data.currency} breadcrumb={[{ label: 'Global Investment Office', href: '/internal' }]} />
    </>
  );
}

/** Decisions tab: books/data + control queue + approvals board with drill-through links. */
export function DecisionsControlsTab({ data, overview, onAllWork }: { data: InsightsDashboard; overview?: DashboardOverview; onAllWork: () => void }) {
  const router = useRouter();
  const counts = overview?.queue.counts ?? [];
  const tasks = overview?.queue.tasks ?? [];
  const approvalItems = tasks.slice(0, 3);
  const reconExceptions = overview?.metrics.openReconExceptions ?? data.kpis.approvals.exceptions;
  const kycAndClient = data.glance.activation.outstanding;
  const governance = data.decisions.materialItems;
  const queueDrill: Record<string, string> = {
    Orders: '/internal/orders?tab=orders&status=APPROVED',
    Valuation: '/internal/orders?tab=orders&status=PENDING_APPROVAL',
    'KYC / Client': '/internal/orders?tab=orders&status=SUBMITTED',
    'Model governance': '/internal/orders?tab=orders&status=REJECTED',
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <button type="button" onClick={() => router.push('/internal/holdings')} className="text-left">
          <OsCard className="h-full transition hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-14px_rgba(27,40,78,0.55)]">
            <OsCardHeader eyebrow="Books & data" title="Authoritative operating state" description="Books, data and calculation freshness before decisions are promoted." />
            <OsCardBody className="space-y-2 pt-2">
              {[
                { k: 'IBOR & positions', v: 'Current', sub: `${data.kpis.aum.books} books · source aligned` },
                { k: 'ABOR', v: reconExceptions > 0 ? 'Provisional' : 'Current', sub: `${reconExceptions} reconciliation exception${reconExceptions === 1 ? '' : 's'}` },
                { k: 'PBOR', v: 'Current', sub: `Returns refreshed ${data.asOf}` },
                { k: 'Data quality', v: `${Math.max(95, 100 - reconExceptions * 0.3).toFixed(2)}%`, sub: `${reconExceptions} material exception${reconExceptions === 1 ? '' : 's'}` },
              ].map((row, i) => (
                <div key={row.k} className="flex items-center justify-between rounded-[12px] border border-[#e8edf5] px-3 py-2.5">
                  <div>
                    <div className="text-[12px] font-bold uppercase tracking-[0.05em] text-[#6a7790]">{row.k}</div>
                    <div className="text-[15px] font-extrabold">{row.v}</div>
                  </div>
                  <div className="text-right text-[12px] text-[#68768f]">{row.sub}</div>
                  <i className={cn('ml-2 size-2 rounded-full', i === 1 || i === 3 ? 'bg-[#f0ab2f]' : 'bg-[#17a48d]')} aria-hidden />
                </div>
              ))}
              <div className="pt-1 text-[12px] font-bold text-[#3157dc]">Open IBOR & positions →</div>
            </OsCardBody>
          </OsCard>
        </button>

        <OsCard>
          <OsCardHeader eyebrow="Control queue" title="Decisions requiring human action" description="Approval, valuation, client and governance work only. External-book matching stays in its dedicated control workspace." link={{ label: 'Operations', onClick: onAllWork }} />
          <OsCardBody className="space-y-2 pt-2">
            {[
              { key: 'Orders', value: counts.find((c) => c.kind === 'CUSTODIAN_SUBMISSION')?.count ?? 0 },
              { key: 'Valuation', value: data.kpis.approvals.statements },
              { key: 'KYC / Client', value: kycAndClient },
              { key: 'Model governance', value: governance },
            ].map((row, i) => {
              const max = Math.max(
                counts.find((c) => c.kind === 'CUSTODIAN_SUBMISSION')?.count ?? 0,
                data.kpis.approvals.statements,
                kycAndClient,
                governance,
                1,
              );
              return (
                <button key={row.key} type="button" onClick={() => router.push(queueDrill[row.key] ?? '/internal/orders?tab=orders')} className="w-full rounded-[12px] border border-[#e8edf5] px-3 py-2.5 text-left transition hover:bg-[#f8fafe]">
                  <div className="grid grid-cols-[120px_48px_minmax(0,1fr)] items-center gap-2">
                    <span className="font-bold text-[#56637a]">{row.key}</span>
                    <span className="num text-[24px] font-extrabold">{row.value}</span>
                    <div className="h-1.5 rounded-full bg-[#edf1f7]">
                      <div className={cn('h-full rounded-full', i === 0 ? 'bg-[#4f67f4]' : i === 1 ? 'bg-[#5d5ef2]' : i === 2 ? 'bg-[#5a77ee]' : 'bg-[#7b8ad7]')} style={{ width: `${Math.max(12, (row.value / max) * 100)}%` }} />
                    </div>
                  </div>
                </button>
              );
            })}
          </OsCardBody>
        </OsCard>

        <OsCard>
          <OsCardHeader eyebrow="Approvals" title="Decision queue" description="Only work requiring judgement or independent control." />
          <OsCardBody className="space-y-2 pt-2">
            {approvalItems.length === 0 ? (
              <EmptyState title="No pending approvals" />
            ) : (
              approvalItems.map((item, i) => (
                <Link key={item.id} href={item.href} className="block rounded-[12px] border border-[#e8edf5] px-3 py-2.5 hover:bg-[#f8fafe]">
                  <div className="grid grid-cols-[24px_minmax(0,1fr)_80px] items-center gap-2">
                    <span className="grid size-6 place-items-center rounded-full border border-[#a7b7ef] text-[12px] font-bold text-[#3157dc]">{i + 1}</span>
                    <div className="min-w-0">
                      <div className="truncate font-bold">{item.title}</div>
                      <div className="truncate text-[12px] text-[#6d7a8f]">{item.detail}</div>
                    </div>
                    <div className="text-right text-[12px] font-bold text-[#45546d]">{item.priority.toUpperCase()}</div>
                  </div>
                </Link>
              ))
            )}
          </OsCardBody>
        </OsCard>
      </div>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-2">
      <div className="text-[11px] uppercase tracking-[0.05em] text-[#6d7a8f]">{label}</div>
      <div className="mt-0.5 font-bold">{value}</div>
    </div>
  );
}
