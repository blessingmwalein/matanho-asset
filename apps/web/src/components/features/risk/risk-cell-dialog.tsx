'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { formatCompactMoney } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';

/** Server shape of GET /insights/risk/cell (see apps/api risk.service.ts `cellDetail`). Shared by the dashboard and Risk & Compliance pages. */
export interface RiskCellDetail {
  asOf: string;
  factor: string;
  sleeve: { key: string; label: string };
  score: number;
  mappedExposure: string;
  weightPct: number;
  riskContribution: number | null;
  severeStress: number | null;
  contributors: Array<{
    ticker: string;
    name: string;
    exposureType: string;
    marketValue: string;
    cellContributionPct: number;
    severeStressPct: number | null;
    source: string;
    portfolioId: string | null;
  }>;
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

/**
 * Heatmap-cell drill-through: the exact modal shape shared by the dashboard's Risk & liquidity tab and the Risk &
 * Compliance page's Factor / sleeve map. Fetches real contributors, matched limit and lineage from the server
 * (`GET /insights/risk/cell`); nothing here is derived on the client.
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
                  <button type="button" onClick={() => router.push(b.href)} className="font-bold text-[#245cff] hover:underline">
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
                <StatBox label="Heatmap intensity" value={`${cellScore}/100`} sub={cellScore >= 70 ? 'High contribution.' : cellScore >= 40 ? 'Moderate contribution.' : 'Low contribution.'} alert={cellScore >= 70} />
                <StatBox label="Mapped exposure" value={formatCompactMoney(mappedExposure.toFixed(2), currency)} sub={`${weightPct.toFixed(1)}% of portfolio weight.`} />
                <StatBox label="Risk contribution" value={riskContribution === null ? '—' : `${riskContribution.toFixed(2)}%`} sub="Contribution to total portfolio risk." />
                <StatBox label="Severe stress" value={severe === null ? '—' : `${severe.toFixed(2)}%`} sub="Estimated portfolio P&L from selected cell." />
              </div>
              <div className="mt-1 flex gap-2">
                <button type="button" onClick={() => setDetailTab('contributors')} className={cn('rounded-[10px] border px-3 py-1.5 text-[13px] font-bold', detailTab === 'contributors' ? 'border-[#0f1b30] bg-[#0f1b30] text-white' : 'border-[#dbe3ef] bg-white text-[#4f617d]')}>
                  Contributors
                </button>
                <button type="button" onClick={() => setDetailTab('limits')} className={cn('rounded-[10px] border px-3 py-1.5 text-[13px] font-bold', detailTab === 'limits' ? 'border-[#0f1b30] bg-[#0f1b30] text-white' : 'border-[#dbe3ef] bg-white text-[#4f617d]')}>
                  Limits & stress
                </button>
                <button type="button" onClick={() => setDetailTab('lineage')} className={cn('rounded-[10px] border px-3 py-1.5 text-[13px] font-bold', detailTab === 'lineage' ? 'border-[#0f1b30] bg-[#0f1b30] text-white' : 'border-[#dbe3ef] bg-white text-[#4f617d]')}>
                  Lineage
                </button>
              </div>

              {detailTab === 'contributors' ? (
                <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
                  <div className="rounded-[14px] border border-[#e5ebf3]">
                    <div className="flex items-center justify-between border-b border-[#e9eef5] px-4 py-3">
                      <div>
                        <div className="text-[22px] font-extrabold">
                          Positions driving {factor} × {sleeveLabel}
                        </div>
                        <div className="text-[13px] text-[#6b7a91]">Click any row to open the underlying book. Contributions are real holdings scaled by the cell&apos;s indicative score.</div>
                      </div>
                      <span className="rounded-full border border-[#cdebe4] bg-[#ebfaf6] px-3 py-1 text-[12px] font-bold text-[#2e8975]">Source current</span>
                    </div>
                    {contributors.length === 0 ? (
                      <div className="p-6 text-[13px] text-[#6b7a91]">No mapped positions in this sleeve for the selected scope.</div>
                    ) : (
                      <table className="w-full text-[13px]">
                        <thead>
                          <tr className="border-b border-[#edf1f7] text-left text-[#3c4b65]">
                            <th className="px-4 py-2">Instrument / Asset</th>
                            <th className="px-4 py-2">Exposure type</th>
                            <th className="px-4 py-2 text-right">Market value</th>
                            <th className="px-4 py-2">Cell contribution</th>
                            <th className="px-4 py-2 text-right">Severe stress</th>
                            <th className="px-4 py-2">Source</th>
                          </tr>
                        </thead>
                        <tbody>
                          {contributors.map((row, i) => (
                            <tr key={`${row.ticker}-${i}`} className="border-b border-[#f0f3f8] last:border-b-0 hover:bg-[#f8fafe]">
                              <td className="px-4 py-2">
                                <div className="font-bold">{row.ticker}</div>
                                <div className="text-[12px] text-[#6d7a8f]">{row.name}</div>
                              </td>
                              <td className="px-4 py-2 text-[#5f6f89]">{row.exposureType}</td>
                              <td className="num px-4 py-2 text-right">{formatCompactMoney(row.marketValue, currency)}</td>
                              <td className="px-4 py-2">
                                <div className="num text-[12px] text-[#4264cb]">{row.cellContributionPct.toFixed(1)}% of cell</div>
                                <div className="mt-1 h-2 rounded-full bg-[#e7edf7]">
                                  <div className="h-full rounded-full bg-[#4768e8]" style={{ width: `${Math.min(100, Math.max(8, row.cellContributionPct))}%` }} />
                                </div>
                              </td>
                              <td className="num px-4 py-2 text-right">{row.severeStressPct === null ? '—' : `${row.severeStressPct.toFixed(2)}%`}</td>
                              <td className="px-4 py-2 text-[#7b8ba3]">{row.source}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <aside className="rounded-[14px] border border-[#e5ebf3] p-4">
                    <h4 className="text-[32px] font-extrabold leading-none">Why this cell matters</h4>
                    <dl className="mt-4 space-y-3 text-[14px]">
                      <Row label="Primary driver" value={factor} />
                      <Row label="Portfolio sleeve" value={sleeveLabel} />
                      <Row label="Risk intensity" value={`${cellScore}/100 · ${cellScore >= 70 ? 'High' : cellScore >= 40 ? 'Medium' : 'Low'}`} />
                      <Row label="Decision" value={cellScore >= 70 ? 'Review before adding exposure' : 'Within current risk capacity'} bold />
                    </dl>
                    <div className="mt-5 grid gap-2">
                      <Button variant="secondary" onClick={() => router.push(isPrivateOrReal ? '/internal/private-markets' : '/internal/holdings')}>
                        Open {isPrivateOrReal ? 'Private Markets' : 'Positions'}
                      </Button>
                      <Button variant="secondary" onClick={() => router.push('/internal/risk')}>
                        Limits & stress
                      </Button>
                      <Button onClick={() => router.push('/internal/risk?tab=scenarios')}>Run focused stress</Button>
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
                    <StatBox label="Selected cell" value={`${cellScore}/100`} sub={cellScore >= 70 ? 'High relative contribution.' : 'Low relative contribution.'} />
                    <StatBox label="Severe stress contribution" value={severe === null ? '—' : `${severe.toFixed(2)}%`} sub="Estimated portfolio P&L from this cell." />
                    <StatBox label="Limit headroom" value={limits?.headroom === null || limits?.headroom === undefined ? '—' : `${limits.headroom.toFixed(1)}${limits.unit === 'x' ? '×' : '%'}`} sub="Before the closest applicable threshold." />
                    <StatBox label="Effective threshold" value={limits ? `${limits.threshold.toFixed(1)}${limits.unit === 'x' ? '×' : '%'}` : '—'} sub={limits?.matched ? `${limits.label} (active limit book).` : 'Illustrative mandate/house constraint.'} />
                    <StatBox label="Current usage" value={limits ? `${limits.currentUsage.toFixed(1)}${limits.unit === 'x' ? '×' : '%'}` : '—'} sub="Exposure after approved look-through mappings." />
                    <StatBox
                      label="Review state"
                      value={limits?.matched ? (limits.state === 'breach' ? 'Escalate' : limits.state === 'tight' ? 'Review' : 'Monitor') : 'Indicative'}
                      sub={limits?.matched ? (limits.state === 'within' ? 'Within current risk capacity.' : 'Needs review before scaling exposure.') : (limits?.note ?? '')}
                      alert={limits?.state === 'breach' || limits?.state === 'tight'}
                    />
                  </div>
                  <div className="flex gap-2 px-4 pb-4">
                    <Button variant="secondary" onClick={() => router.push('/internal/risk')}>
                      Open effective limit book
                    </Button>
                    <Button onClick={() => router.push('/internal/risk?tab=scenarios')}>Load focused stress</Button>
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
                    {lineageRows.map((row) => (
                      <div key={row.recordId} className="rounded-[12px] border border-[#e5ebf3] p-3">
                        <div className="text-[12px] font-bold uppercase tracking-[0.04em] text-[#7b8ca5]">{row.block}</div>
                        <div className="mt-1 text-[24px] font-extrabold leading-tight">{row.title}</div>
                        <div className="mt-1 text-[13px] text-[#647590]">{row.note}</div>
                        <div className="mt-2 truncate rounded-[8px] bg-[#f3f6fb] px-2.5 py-1.5 text-[12px] font-semibold text-[#546683]">{row.recordId}</div>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2 px-4 pb-4">
                    <Button variant="secondary" onClick={() => router.push('/internal/admin/audit')}>
                      Open data lineage
                    </Button>
                    <Button variant="secondary" onClick={() => router.push('/internal/admin/audit')}>
                      Open audit trail
                    </Button>
                    <Button onClick={() => router.push(isPrivateOrReal ? '/internal/private-markets' : '/internal/holdings')}>Open underlying records</Button>
                  </div>
                  <p className="border-t border-[#eceff4] px-4 py-3 text-[12px] leading-relaxed text-[#8a98aa]">
                    Prototype values are illustrative. Production would resolve these rows to the asset manager&apos;s authoritative IBOR, market-data and risk-model objects.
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

function StatBox({ label, value, sub, alert }: { label: string; value: string; sub: string; alert?: boolean }) {
  return (
    <div className={cn('rounded-[12px] border px-4 py-3', alert ? 'border-[#f2cad0] bg-[#fff8f8]' : 'border-[#e8edf5]')}>
      <div className="text-[13px] font-bold text-[#6b7a91]">{label}</div>
      <div className="num mt-1 text-[40px] font-extrabold leading-none tracking-[-0.03em]">{value}</div>
      <div className="mt-1 text-[13px] text-[#6d7a8f]">{sub}</div>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-3 border-b border-[#eef2f7] pb-2 last:border-b-0">
      <dt className="text-[#6d7a8f]">{label}</dt>
      <dd className={cn('text-right', bold ? 'font-extrabold' : 'font-bold')}>{value}</dd>
    </div>
  );
}
