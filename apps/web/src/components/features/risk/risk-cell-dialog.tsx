'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Info } from 'lucide-react';
import { P, formatCompactMoney } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';
import { ExportMenu } from '@/components/os/export-menu';

export type CellBasis = 'computed' | 'indicative';

/** One contributor row of GET /insights/risk/cell (see apps/api risk.service.ts `cellDetail`). */
export interface CellContributor {
  kind?: 'HOLDING' | 'FUND_NAV';
  securityId?: string | null;
  ticker: string;
  name: string;
  exposureType: string;
  marketValue: string;
  currency?: string;
  cellContributionPct: number;
  /** points of the cell's 0..100 score this position accounts for */
  scoreContribution?: number;
  severeStressPct: number | null;
  source: string;
  portfolioId: string | null;
  portfolio?: { id: string; ref: string; name: string } | null;
  weightInPortfolioPct?: number | null;
  quantity?: string | null;
  price?: string | null;
  priceDate?: string | null;
  priceSource?: string | null;
  investor?: string | null;
  limit?: {
    ref: string;
    label: string;
    unit: 'x' | '%';
    threshold: number;
    action: string;
    scope: 'position' | 'portfolio';
    current: number;
    headroom: number;
    state: 'within' | 'tight' | 'breach';
    basis: string;
  } | null;
}

/** The scenario-lab shocks that stress this cell's factor on its own. */
export interface FocusedStress {
  equityShockPct: number;
  zwgShockPct: number;
  ratesBps: number;
  redemptionPct: number;
  label: string;
  note: string;
}

/** Server shape of GET /insights/risk/cell. Shared by the dashboard and Risk & Compliance pages. */
export interface RiskCellDetail {
  asOf: string;
  factor: string;
  sleeve: { key: string; label: string };
  score: number;
  mappedExposure: string;
  weightPct: number;
  riskContribution: number | null;
  severeStress: number | null;
  /** how the factor loading behind the score was obtained */
  loading?: { value: number; basis: CellBasis; note: string };
  /** what each headline value rests on */
  basis?: { score: CellBasis; mappedExposure: 'computed'; riskContribution: 'indicative'; severeStress: 'indicative'; limit: 'limit-book' | 'indicative' };
  focusedStress?: FocusedStress;
  contributors: CellContributor[];
  limits: {
    matched: boolean;
    limitId: string | null;
    ref: string | null;
    label: string | null;
    unit: 'x' | '%';
    threshold: number;
    currentUsage: number;
    headroom: number | null;
    utilisationPct: number | null;
    action: string | null;
    state: 'within' | 'tight' | 'breach' | null;
    version: number | null;
    note: string;
  };
  lineage: Array<{ block: string; title: string; note: string; recordId: string }>;
}

export interface RiskCellPicked {
  factor: string;
  sleeveKey: string;
  sleeveLabel: string;
}

/** Risk page deep link that loads (and optionally runs) the focused stress in the scenario lab. */
export function focusedStressHref(fs: FocusedStress | undefined, run: boolean): string {
  if (!fs) return '/internal/risk?tab=scenarios';
  const q = new URLSearchParams({ tab: 'scenarios', eq: String(fs.equityShockPct), zwg: String(fs.zwgShockPct), rates: String(fs.ratesBps), red: String(fs.redemptionPct), from: fs.label });
  if (run) q.set('run', '1');
  return `/internal/risk?${q.toString()}`;
}

/**
 * Where a Contributors row leads: the module that holds the instrument. A private fund opens Private Markets on that vehicle, a cash line opens
 * Cash on that portfolio's account, every other holding opens Holdings for its portfolio and security. Null when nothing identifies the book.
 */
export function contributorDestination(r: Pick<CellContributor, 'kind' | 'ticker' | 'portfolioId' | 'currency'>, sleeveKey: string): { href: string; where: string } | null {
  if (r.kind === 'FUND_NAV') return { href: `/internal/private-markets?${new URLSearchParams({ investment: r.ticker }).toString()}`, where: 'Private Markets' };
  if (!r.portfolioId) return null;
  if (sleeveKey === 'cash') return { href: `/internal/cash?${new URLSearchParams({ portfolio: r.portfolioId, ...(r.currency ? { currency: r.currency } : {}) }).toString()}`, where: 'Cash' };
  return { href: `/internal/holdings?${new URLSearchParams({ portfolioId: r.portfolioId, q: r.ticker }).toString()}`, where: 'Holdings' };
}

const SLEEVE_ASSET_CLASS: Record<string, string> = { listed: 'EQUITY', fixed: 'FIXED_INCOME', cash: 'CASH' };
const unitText = (n: number, unit: 'x' | '%') => (unit === 'x' ? `${n.toFixed(2)}×` : `${n.toFixed(1)}%`);
const tabBtn = (on: boolean) => cn('rounded-[10px] border px-3 py-1.5 text-[13px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-primary/40', on ? 'border-[#0f1b30] bg-[#0f1b30] text-white' : 'border-[#dbe3ef] bg-white text-[#4f617d]');

/**
 * Heatmap-cell drill-through: the exact modal shape shared by the dashboard's Risk & liquidity tab and the Risk &
 * Compliance page's Factor / sleeve map. Fetches real contributors, matched limit and lineage from the server
 * (`GET /insights/risk/cell`). Every control does something: rows open a line-item panel, tabs switch, and the
 * links either navigate (closing the dialog first) or are disabled with the reason shown.
 */
export function RiskCellDetailDialog({
  picked,
  onClose,
  currency = 'USD',
  breadcrumb,
}: {
  picked: RiskCellPicked | null;
  onClose: () => void;
  currency?: string;
  /** e.g. [{ label: 'Risk & Compliance', href: '/internal/risk' }] — "Risk heatmap" and the cell label are appended automatically. */
  breadcrumb: Array<{ label: string; href: string }>;
}) {
  const router = useRouter();
  const can = useCan();
  const canLimits = can(P.LIMITS_READ);
  const canAudit = can(P.AUDIT_READ);
  const [detailTab, setDetailTab] = React.useState<'contributors' | 'limits' | 'lineage'>('contributors');

  const cellQuery = useQuery({
    queryKey: ['risk-cell', picked?.factor, picked?.sleeveKey],
    queryFn: () => api<RiskCellDetail>('/insights/risk/cell', { query: { factor: picked!.factor, sleeve: picked!.sleeveKey } }),
    enabled: !!picked,
    staleTime: 60_000,
  });

  React.useEffect(() => {
    if (picked) setDetailTab('contributors');
  }, [picked]);

  /** Close the dialog first, then navigate: on the risk page itself the dialog would otherwise stay open over a no-op. */
  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  const cell = cellQuery.data;
  const factor = picked?.factor ?? '';
  const sleeveLabel = picked?.sleeveLabel ?? '';
  const sleeveKey = picked?.sleeveKey ?? '';
  const cellScore = cell?.score ?? 0;
  const mappedExposure = cell ? Number(cell.mappedExposure) : 0;
  const weightPct = cell?.weightPct ?? 0;
  const riskContribution = cell?.riskContribution ?? null;
  const severe = cell?.severeStress ?? null;
  const contributors = cell?.contributors ?? [];
  const limits = cell?.limits ?? null;
  const lineageRows = cell?.lineage ?? [];
  const isPrivateOrReal = sleeveKey === 'private' || sleeveKey === 'real';
  const scoreBasis: CellBasis = cell?.basis?.score ?? 'indicative';

  // where "Open positions" / "Open underlying records" lead for the whole cell
  const assetClass = SLEEVE_ASSET_CLASS[sleeveKey];
  const positionsHref = isPrivateOrReal ? '/internal/private-markets' : assetClass ? `/internal/holdings?assetClass=${assetClass}` : '/internal/holdings';
  const positionsLabel = isPrivateOrReal ? 'Private Markets' : 'Positions';

  const limitBookHref = limits?.matched && limits.ref ? `/internal/risk?limit=${encodeURIComponent(limits.ref)}` : '/internal/risk?limit=all';
  const limitBookReason = !canLimits ? 'Needs the limits.read permission, which your role does not hold.' : null;
  const auditReason = !canAudit ? 'Needs the audit.read permission, which your role does not hold.' : null;

  return (
    <Dialog open={!!picked} onOpenChange={(o) => !o && onClose()}>
      {picked ? (
        <DialogContent
          title={`${factor} risk · ${sleeveLabel}`}
          description="Drill-through from the heatmap cell to the exposures, stress, limits and governed source records that produced the score."
          breadcrumb={
            <span className="flex flex-wrap items-center gap-1.5 text-[#6d7a8f]">
              {breadcrumb.map((b, i) => (
                <React.Fragment key={b.href}>
                  {i > 0 && <span>›</span>}
                  <button type="button" onClick={() => go(b.href)} title={`Close this view and go to ${b.label}`} className="font-bold text-[#245cff] hover:underline">
                    {b.label}
                  </button>
                </React.Fragment>
              ))}
              <span>›</span>
              <span className="font-bold text-[#6d7a8f]">Risk heatmap</span>
              <span>›</span>
              <span className="font-bold text-[#2e3a4d]">
                {factor} × {sleeveLabel}
              </span>
            </span>
          }
          size="xl"
          className="max-w-[96vw]"
        >
          {cellQuery.isLoading ? (
            <div className="grid gap-3">
              <Skeleton className="h-[86px] w-full rounded-[12px]" />
              <Skeleton className="h-[320px] w-full rounded-[14px]" />
            </div>
          ) : cellQuery.isError ? (
            <div className="rounded-[12px] border border-[#f2cad0] bg-[#fff8f8] p-4 text-[13px] text-[#b32b43]">
              Could not load this cell&apos;s detail.{' '}
              <button type="button" className="font-bold underline" onClick={() => cellQuery.refetch()}>
                Retry
              </button>
            </div>
          ) : (
            <>
              <div className="grid gap-3 md:grid-cols-4">
                <StatBox label="Heatmap intensity" value={`${cellScore}/100`} sub={cellScore >= 70 ? 'High contribution.' : cellScore >= 40 ? 'Moderate contribution.' : 'Low contribution.'} alert={cellScore >= 70} indicative={scoreBasis === 'indicative'} why={cell?.loading?.note} />
                <StatBox label="Mapped exposure" value={formatCompactMoney(mappedExposure.toFixed(2), currency)} sub={`${weightPct.toFixed(1)}% of portfolio weight.`} />
                <StatBox label="Risk contribution" value={riskContribution === null ? '—' : `${riskContribution.toFixed(2)}%`} sub="Contribution to total portfolio risk." indicative why="The whole-book value at risk (historical simulation) allocated to this cell in proportion to its score." />
                <StatBox label="Severe stress" value={severe === null ? '—' : `${severe.toFixed(2)}%`} sub="Estimated portfolio P&L from selected cell." indicative why="The cell's risk contribution scaled by a fixed stress multiple, not a calibrated scenario." />
              </div>
              <div className="mt-1 flex flex-wrap gap-2" role="tablist" aria-label="Cell detail">
                <button type="button" role="tab" aria-selected={detailTab === 'contributors'} onClick={() => setDetailTab('contributors')} className={tabBtn(detailTab === 'contributors')}>
                  Contributors
                </button>
                <button type="button" role="tab" aria-selected={detailTab === 'limits'} onClick={() => setDetailTab('limits')} className={tabBtn(detailTab === 'limits')}>
                  Limits & stress
                </button>
                <button type="button" role="tab" aria-selected={detailTab === 'lineage'} onClick={() => setDetailTab('lineage')} className={tabBtn(detailTab === 'lineage')}>
                  Lineage
                </button>
              </div>

              {detailTab === 'contributors' ? (
                <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
                  <div className="min-w-0 rounded-[14px] border border-[#e5ebf3]">
                    <div className="flex items-center justify-between gap-3 border-b border-[#e9eef5] px-4 py-3">
                      <div>
                        <div className="text-[22px] font-extrabold">
                          Positions driving {factor} × {sleeveLabel}
                        </div>
                        <div className="text-[13px] text-[#6b7a91]">Click any row to open the underlying book. Positions and values are the live holdings; the cell score is tagged Computed or Indicative above.</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <ExportMenu dataset="risk-contributors" label="Export" compact params={{ factor, sleeve: sleeveKey }} />
                        <span className="rounded-full border border-[#cdebe4] bg-[#ebfaf6] px-3 py-1 text-[12px] font-bold text-[#2e8975]">Source current</span>
                      </div>
                    </div>
                    {contributors.length === 0 ? (
                      <div className="p-6 text-[13px] text-[#6b7a91]">No mapped positions in this sleeve for the selected scope.</div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[620px] text-[13px]">
                          <thead>
                            <tr className="border-b border-[#edf1f7] text-left text-[#3c4b65]">
                              <th className="px-4 py-2">Instrument / Asset</th>
                              <th className="px-4 py-2">Exposure type</th>
                              <th className="px-4 py-2 text-right">Market value</th>
                              <th className="px-4 py-2">Cell contribution</th>
                              <th className="px-4 py-2 text-right">Severe stress</th>
                              <th className="px-4 py-2">Source</th>
                              <th className="w-8 px-2 py-2" aria-label="Open" />
                            </tr>
                          </thead>
                          <tbody>
                            {contributors.map((r, i) => {
                              const dest = contributorDestination(r, sleeveKey);
                              const open = () => dest && go(dest.href);
                              return (
                                <tr
                                  key={`${r.ticker}-${i}`}
                                  role="link"
                                  tabIndex={dest ? 0 : -1}
                                  aria-disabled={!dest || undefined}
                                  aria-label={dest ? `Open ${r.ticker} in ${dest.where}` : `${r.ticker}: no underlying book to open`}
                                  title={dest ? `Close this view and open ${r.ticker} in ${dest.where}${r.portfolio ? ` (${r.portfolio.ref})` : ''}` : 'This line is not tied to a portfolio or fund, so there is no book to open.'}
                                  onClick={open}
                                  onKeyDown={(e) => {
                                    if (dest && (e.key === 'Enter' || e.key === ' ')) {
                                      e.preventDefault();
                                      open();
                                    }
                                  }}
                                  className={cn('border-b border-[#f0f3f8] outline-none last:border-b-0', dest ? 'cursor-pointer hover:bg-[#f8fafe] focus-visible:bg-[#eef3ff] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50' : 'cursor-not-allowed opacity-70')}
                                >
                                  <td className="px-4 py-2">
                                    <div className="font-bold">{r.ticker}</div>
                                    <div className="text-[12px] text-[#6d7a8f]">
                                      {r.name}
                                      {r.portfolio ? ` · ${r.portfolio.ref}` : ''}
                                    </div>
                                  </td>
                                  <td className="px-4 py-2 text-[#5f6f89]">{r.exposureType}</td>
                                  <td className="num px-4 py-2 text-right">{formatCompactMoney(r.marketValue, r.currency ?? currency)}</td>
                                  <td className="px-4 py-2">
                                    <div className="num text-[12px] text-[#4264cb]">{r.cellContributionPct.toFixed(1)}% of cell</div>
                                    <div className="mt-1 h-2 rounded-full bg-[#e7edf7]">
                                      <div className="h-full rounded-full bg-[#4768e8]" style={{ width: `${Math.min(100, Math.max(8, r.cellContributionPct))}%` }} />
                                    </div>
                                  </td>
                                  <td className="num px-4 py-2 text-right">{r.severeStressPct === null ? '—' : `${r.severeStressPct.toFixed(2)}%`}</td>
                                  <td className="px-4 py-2 text-[#7b8ba3]">{r.source}</td>
                                  <td className="px-2 py-2 text-[#8a98aa]">{dest && <ArrowUpRight aria-hidden className="size-4" />}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                    <aside className="rounded-[14px] border border-[#e5ebf3] p-4">
                      <h4 className="text-[32px] font-extrabold leading-none">Why this cell matters</h4>
                      <dl className="mt-4 space-y-3 text-[14px]">
                        <DlRow label="Primary driver" value={factor} />
                        <DlRow label="Portfolio sleeve" value={sleeveLabel} />
                        <DlRow label="Risk intensity" value={`${cellScore}/100 · ${cellScore >= 70 ? 'High' : cellScore >= 40 ? 'Medium' : 'Low'}`} />
                        {cell?.loading && <DlRow label="Factor loading" value={`${cell.loading.value.toFixed(2)} · ${cell.loading.basis === 'computed' ? 'Computed' : 'Indicative'}`} />}
                        <DlRow label="Decision" value={cellScore >= 70 ? 'Review before adding exposure' : 'Within current risk capacity'} bold />
                      </dl>
                      {cell?.loading && <p className="mt-3 text-[12px] leading-snug text-[#6d7a8f]">{cell.loading.note}</p>}
                      <div className="mt-5 grid gap-2">
                        <Button variant="secondary" onClick={() => go(positionsHref)}>
                          Open {positionsLabel}
                        </Button>
                        <Button variant="secondary" onClick={() => setDetailTab('limits')}>
                          Limits & stress
                        </Button>
                        <Button onClick={() => go(focusedStressHref(cell?.focusedStress, true))}>Run focused stress</Button>
                      </div>
                    </aside>
                </div>
              ) : null}

              {detailTab === 'limits' ? (
                <div className="mt-3 rounded-[14px] border border-[#e5ebf3]">
                  <div className="flex items-center justify-between border-b border-[#e9eef5] px-4 py-3">
                    <div>
                      <div className="text-[30px] font-extrabold leading-none">Effective limits and stress transmission</div>
                      <div className="mt-1 text-[13px] text-[#6b7a91]">See how the selected factor/sleeve combination behaves against the approved risk envelope.</div>
                    </div>
                    <span className={cn('rounded-full border px-3 py-1 text-[12px] font-bold', limits?.matched ? 'border-[#cdebe4] bg-[#ebfaf6] text-[#2e8975]' : 'border-[#e5dcb8] bg-[#fdf9ec] text-[#8a6a1a]')}>
                      {limits?.matched ? limits.ref : 'No matched limit'}
                    </span>
                  </div>
                  <div className="grid gap-2 p-4 md:grid-cols-3">
                    <StatBox label="Selected cell" value={`${cellScore}/100`} sub={cellScore >= 70 ? 'High relative contribution.' : 'Low relative contribution.'} indicative={scoreBasis === 'indicative'} why={cell?.loading?.note} />
                    <StatBox label="Severe stress contribution" value={severe === null ? '—' : `${severe.toFixed(2)}%`} sub="Estimated portfolio P&L from this cell." indicative why="The cell's risk contribution scaled by a fixed stress multiple, not a calibrated scenario." />
                    <StatBox label="Limit headroom" value={limits?.headroom === null || limits?.headroom === undefined ? '—' : `${limits.headroom.toFixed(1)}${limits.unit === 'x' ? '×' : '%'}`} sub="Before the closest applicable threshold." indicative={!limits?.matched} why={limits?.matched ? undefined : limits?.note} />
                    <StatBox label="Effective threshold" value={limits ? `${limits.threshold.toFixed(1)}${limits.unit === 'x' ? '×' : '%'}` : '—'} sub={limits?.matched ? `${limits.label} (active limit book).` : 'Illustrative mandate/house constraint.'} indicative={!limits?.matched} why={limits?.matched ? undefined : limits?.note} />
                    <StatBox label="Current usage" value={limits ? `${limits.currentUsage.toFixed(1)}${limits.unit === 'x' ? '×' : '%'}` : '—'} sub="Exposure after approved look-through mappings." indicative={!limits?.matched} why={limits?.matched ? undefined : limits?.note} />
                    <StatBox
                      label="Review state"
                      value={limits?.matched ? (limits.state === 'breach' ? 'Escalate' : limits.state === 'tight' ? 'Review' : 'Monitor') : 'Indicative'}
                      sub={limits?.matched ? (limits.state === 'within' ? 'Within current risk capacity.' : 'Needs review before scaling exposure.') : (limits?.note ?? '')}
                      alert={limits?.state === 'breach' || limits?.state === 'tight'}
                    />
                  </div>
                  {cell?.focusedStress && <p className="px-4 pb-3 text-[12.5px] leading-snug text-[#6d7a8f]">Focused stress: {cell.focusedStress.note}</p>}
                  <div className="flex flex-wrap items-start gap-2 px-4 pb-4">
                    <div className="grid gap-1">
                      <Button variant="secondary" disabled={!!limitBookReason} title={limitBookReason ?? (limits?.matched ? `Close this view and open ${limits.ref} in the limit register` : 'Close this view and open the limit register')} onClick={() => go(limitBookHref)}>
                        Open effective limit book
                      </Button>
                      {limitBookReason && <span className="max-w-[260px] text-[12px] leading-snug text-[#8c5a0b]">{limitBookReason}</span>}
                    </div>
                    <Button onClick={() => go(focusedStressHref(cell?.focusedStress, false))} title="Close this view and load the focused shocks into the scenario lab">
                      Load focused stress
                    </Button>
                  </div>
                </div>
              ) : null}

              {detailTab === 'lineage' ? (
                <div className="mt-3 rounded-[14px] border border-[#e5ebf3]">
                  <div className="flex items-center justify-between border-b border-[#e9eef5] px-4 py-3">
                    <div>
                      <div className="text-[30px] font-extrabold leading-none">Data lineage for this heatmap cell</div>
                      <div className="mt-1 text-[13px] text-[#6b7a91]">The drill-down shows the governed records used to calculate the displayed score.</div>
                    </div>
                    <span className="rounded-full border border-[#cdebe4] bg-[#ebfaf6] px-3 py-1 text-[12px] font-bold text-[#2e8975]">
                      {lineageRows.length} / {lineageRows.length} current
                    </span>
                  </div>
                  <div className="grid gap-2 p-4 md:grid-cols-2">
                    {lineageRows.map((r) => (
                      <div key={r.recordId} className="rounded-[12px] border border-[#e5ebf3] p-3">
                        <div className="text-[12px] font-bold uppercase tracking-[0.04em] text-[#7b8ca5]">{r.block}</div>
                        <div className="mt-1 text-[24px] font-extrabold leading-tight">{r.title}</div>
                        <div className="mt-1 text-[13px] text-[#647590]">{r.note}</div>
                        <div className="mt-2 truncate rounded-[8px] bg-[#f3f6fb] px-2.5 py-1.5 text-[12px] font-semibold text-[#546683]">{r.recordId}</div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-start gap-2 px-4 pb-4">
                    <div className="grid gap-1">
                      <Button variant="secondary" disabled={!!auditReason} title={auditReason ?? 'Close this view and open the audit trail'} onClick={() => go('/internal/admin/audit')}>
                        Open audit trail
                      </Button>
                      {auditReason && <span className="max-w-[260px] text-[12px] leading-snug text-[#8c5a0b]">{auditReason}</span>}
                    </div>
                    <Button onClick={() => go(positionsHref)} title={`Close this view and open ${positionsLabel}`}>
                      Open underlying records
                    </Button>
                  </div>
                  <p className="border-t border-[#eceff4] px-4 py-3 text-[12px] leading-relaxed text-[#6d7a8f]">
                    Positions, prices, fund NAV and limits are read from the live book. Values tagged <IndTag className="mx-0.5 align-middle" /> rest on fixed model constants or an allocation by score, not on a calibrated risk model; a factor loading is marked Computed only when it was measured from holdings and stored prices.
                  </p>
                </div>
              ) : null}
            </>
          )}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function IndTag({ className, why }: { className?: string; why?: string }) {
  return (
    <span title={why ?? 'Indicative: based on fixed model constants or an allocation by score, not a calibrated model.'} className={cn('inline-flex h-[20px] items-center gap-1 rounded-[6px] border border-[#ecd49a] bg-[#fff8e6] px-1.5 text-[10px] font-extrabold uppercase tracking-[0.06em] text-[#8a5a0b]', className)}>
      <Info className="size-3" /> Indicative
    </span>
  );
}

function StatBox({ label, value, sub, alert, indicative, why }: { label: string; value: string; sub: string; alert?: boolean; indicative?: boolean; why?: string }) {
  return (
    <div className={cn('rounded-[12px] border px-4 py-3', alert ? 'border-[#f2cad0] bg-[#fff8f8]' : 'border-[#e8edf5]')}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-[13px] font-bold text-[#6b7a91]">{label}</div>
        {indicative && <IndTag why={why} />}
      </div>
      <div className="num mt-1 text-[40px] font-extrabold leading-none tracking-[-0.03em]">{value}</div>
      <div className="mt-1 text-[13px] text-[#6d7a8f]">{sub}</div>
    </div>
  );
}

function DlRow({ label, value, bold, sub }: { label: string; value: string; bold?: boolean; sub?: string }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-start gap-3 border-b border-[#eef2f7] pb-2 last:border-b-0">
      <dt className="text-[#6d7a8f]">{label}</dt>
      <dd className={cn('text-right', bold ? 'font-extrabold' : 'font-bold')}>
        {value}
        {sub && <div className="text-[11.5px] font-normal text-[#8a98aa]">{sub}</div>}
      </dd>
    </div>
  );
}
