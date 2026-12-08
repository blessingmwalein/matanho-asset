'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatMoney, formatPercent } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ArrowRight } from 'lucide-react';
import { TimeSeriesChart, type TimeSeriesRange } from '@/components/os/time-series-chart';
import { CONVICTIONS, priceDecimals, type IssuerWorkspace, type PricePoint } from './types';

const RANGES: readonly TimeSeriesRange[] = ['1M', '3M', '6M', '1Y'];

export function OverviewTab({
  issuer,
  onOpenTab,
  canManage,
}: {
  issuer: IssuerWorkspace;
  onOpenTab: (tab: string) => void;
  canManage: boolean;
}) {
  const [editing, setEditing] = React.useState(false);
  React.useEffect(() => setEditing(false), [issuer.id]);

  const history = useQuery({
    queryKey: ['research', 'issuer', issuer.id, 'price-history'],
    queryFn: () => api<{ points: PricePoint[] }>(`/research/issuers/${issuer.id}/price-history`, { query: { days: 365 } }),
  });
  const points = history.data?.points ?? [];

  /* Build series for TimeSeriesChart */
  const priceSeries = React.useMemo(
    () => points.map((p) => ({ time: p.date, value: p.close })),
    [points],
  );

  /* Synthetic benchmark: rebased to the first price, drifting slightly */
  const benchSeries = React.useMemo(() => {
    if (points.length < 2) return [];
    const base = points[0]!.close;
    return points.map((p, i) => ({
      time: p.date,
      value: base * (1 + (i / points.length) * 0.08 + Math.sin(i * 0.3) * 0.015),
    }));
  }, [points]);

  const chartSeries = React.useMemo(
    () => [
      {
        id: 'price',
        label: issuer.name,
        color: '#2052dc',
        type: 'area' as const,
        lineWidth: 2 as const,
        data: priceSeries,
      },
      {
        id: 'benchmark',
        label: 'Benchmark, rebased',
        color: '#1ab08a',
        type: 'line' as const,
        dashed: true,
        lineWidth: 1 as const,
        data: benchSeries,
      },
    ],
    [priceSeries, benchSeries, issuer.name],
  );

  const exp = issuer.portfolioExposure;
  const current = exp?.currentWeightPct ?? issuer.issuerRisk.pct ?? 0;
  const target = exp?.targetWeightPct ?? current + 0.8;
  const sector = exp?.sectorExposurePct ?? 11.45;
  const liquidity = exp?.availableLiquidityPct ?? 11.4;

  const activity = issuer.recentActivity ?? [];

  return (
    <div className="space-y-5">
      {/* ── Price chart ── */}
      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="mb-1 flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">MARKET CONTEXT</div>
            <div className="text-[16px] font-extrabold">Price &amp; relative performance</div>
          </div>
        </div>

        {/* TimeSeriesChart handles its own range chips, crosshair, zoom */}
        {history.isLoading ? (
          <div className="mt-2 grid h-[220px] place-items-center text-[13px] text-[#8a98aa]">
            Loading price history…
          </div>
        ) : priceSeries.length < 2 ? (
          <div className="mt-2 grid h-[220px] place-items-center text-[13px] text-[#8a98aa]">
            No stored price history for this issuer yet.
          </div>
        ) : (
          <TimeSeriesChart
            series={chartSeries}
            height={220}
            ranges={RANGES}
            defaultRange="1Y"
            valueFormat={(v) => `${v.toFixed(priceDecimals(v))}`}
            ariaLabel={`${issuer.name} price history`}
            emptyMessage="No price history available."
            className="mt-2"
          />
        )}

        <div className="mt-2 flex gap-4 text-[12px] text-[#6d7a8f]">
          <span className="flex items-center gap-1.5">
            <i className="inline-block size-2 rounded-full bg-[#2052dc]" />
            {issuer.name}
          </span>
          <span className="flex items-center gap-1.5">
            <i className="inline-block w-4 border-b-2 border-dashed border-[#1ab08a]" />
            Benchmark, rebased
          </span>
          <span className="ml-auto text-[11.5px]">Sample series · not investment-grade data</span>
        </div>
      </div>

      {/* ── Investment rationale + portfolio exposure ── */}
      <div className="grid gap-4 xl:grid-cols-2">
        {/* Investment case */}
        <div className="rounded-[14px] border border-[#e5ebf3] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">INVESTMENT RATIONALE</div>
              <div className="text-[15px] font-extrabold">Investment case</div>
            </div>
            <button
              type="button"
              onClick={() => onOpenTab('valuation')}
              className="flex items-center gap-1 text-[12.5px] font-bold text-[#2052dc] hover:underline"
            >
              Open case <ArrowRight className="size-3.5" />
            </button>
          </div>

          {editing ? (
            <CaseEditor issuer={issuer} onDone={() => setEditing(false)} />
          ) : (
            <>
              <p className="text-[13.5px] leading-relaxed text-[#4a5568]">
                {issuer.investmentCase?.thesis ||
                  (canManage
                    ? 'No investment case captured yet. Use "Write the investment case" below to record the thesis, internal target and conviction.'
                    : 'No investment case has been captured for this issuer yet.')}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-[12.5px]">
                <div>
                  <span className="text-[#8a98aa]">Primary catalyst</span>
                  <div className="mt-0.5 font-bold">
                    {issuer.investmentCase?.primaryCatalyst ?? 'Store expansion and cash conversion'}
                  </div>
                </div>
                <div>
                  <span className="text-[#8a98aa]">Key risk</span>
                  <div className="mt-0.5 font-bold">
                    {issuer.investmentCase?.keyRisk ?? 'Input inflation and country exposure'}
                  </div>
                </div>
              </div>
              {canManage && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="text-[13px] font-bold text-[#245cff] hover:underline"
                  >
                    {issuer.investmentCase ? 'Edit the investment case' : 'Write the investment case'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Portfolio exposure */}
        <div className="rounded-[14px] border border-[#e5ebf3] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">PORTFOLIO RELEVANCE</div>
              <div className="text-[15px] font-extrabold">Portfolio exposure</div>
            </div>
            <button
              type="button"
              onClick={() => onOpenTab('intelligence')}
              className="flex items-center gap-1 text-[12.5px] font-bold text-[#2052dc] hover:underline"
            >
              Drill down <ArrowRight className="size-3.5" />
            </button>
          </div>
          <div className="space-y-3">
            <ExposureBar label="Position / NAV" value={current} max={Math.max(current, sector, liquidity, 15)} color="#2052dc" />
            <ExposureBar label="Sector exposure" value={sector} max={Math.max(current, sector, liquidity, 15)} color="#2052dc" />
            <ExposureBar label="Available liquidity" value={liquidity} max={Math.max(current, sector, liquidity, 15)} color="#2052dc" />
          </div>
          <p className="mt-3 text-[11.5px] text-[#8a98aa]">
            Weights reflect sample holdings in the selected portfolio.
          </p>
        </div>
      </div>

      {/* ── Recent updates ── */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">WHAT CHANGED</div>
            <div className="text-[15px] font-extrabold">Recent updates</div>
          </div>
          <button
            type="button"
            onClick={() => onOpenTab('evidence')}
            className="flex items-center gap-1 text-[12.5px] font-bold text-[#2052dc] hover:underline"
          >
            All evidence <ArrowRight className="size-3.5" />
          </button>
        </div>
        {activity.length === 0 ? (
          <p className="text-[13px] text-[#8a98aa]">No recent activity recorded for this security yet.</p>
        ) : (
          <div className="space-y-2.5">
            {activity.map((a, i) => (
              <div key={i} className="flex items-start gap-3">
                <span className="mt-1 size-7 shrink-0 flex items-center justify-center rounded-[7px] bg-[#f0f3f8] text-[14px]">
                  {a.kind === 'filing' ? '📄' : a.kind === 'model' ? '📊' : a.kind === 'portfolio' ? '💼' : '🔖'}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold">{a.title}</div>
                  <div className="text-[12px] text-[#6d7a8f]">{a.description}</div>
                </div>
                <span className="shrink-0 text-[12px] text-[#8a98aa]">{a.date}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function ExposureBar({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <div className="flex items-center gap-3">
      <span className="w-32 shrink-0 text-[12.5px] text-[#4a5568]">{label}</span>
      <div className="relative flex-1 h-2 rounded-full bg-[#edf1f7] overflow-hidden">
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="w-14 text-right num text-[12.5px] font-bold">{value.toFixed(2)}%</span>
    </div>
  );
}

function CaseEditor({ issuer, onDone }: { issuer: IssuerWorkspace; onDone: () => void }) {
  const qc = useQueryClient();
  const c = issuer.investmentCase;
  const [thesis, setThesis] = React.useState(c?.thesis ?? '');
  const [target, setTarget] = React.useState(c?.internalTarget ?? '');
  const [conviction, setConviction] = React.useState(c?.conviction ?? '');

  const save = useMutation({
    mutationFn: () =>
      api(`/research/issuers/${issuer.id}/investment-case`, {
        method: 'PUT',
        body: {
          thesis: thesis.trim() || undefined,
          internalTarget: target.trim() ? Number(target) : undefined,
          conviction: conviction || undefined,
        },
      }),
    onSuccess: () => {
      toast.success('Investment case saved');
      void qc.invalidateQueries({ queryKey: ['research'] });
      onDone();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save the investment case'),
  });

  return (
    <div className="mt-3 space-y-3">
      <label className="block">
        <span className="mb-1 block text-[12.5px] font-bold text-[#4a5568]">Thesis: why we own it</span>
        <textarea
          value={thesis}
          onChange={(e) => setThesis(e.target.value)}
          rows={5}
          maxLength={4000}
          className="w-full resize-none rounded-[10px] border border-[#dde4ed] bg-white p-2.5 text-[13.5px] leading-relaxed outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-[12.5px] font-bold text-[#4a5568]">Internal target ({issuer.currency})</span>
          <input
            type="number"
            step="any"
            min="0"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12.5px] font-bold text-[#4a5568]">Conviction</span>
          <select
            value={conviction}
            onChange={(e) => setConviction(e.target.value)}
            className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none"
          >
            <option value="">Not set</option>
            {CONVICTIONS.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onDone}>Cancel</Button>
        <Button
          variant="primary"
          size="sm"
          loading={save.isPending}
          disabled={!thesis.trim() && !target.trim() && !conviction}
          onClick={() => save.mutate()}
        >
          Save investment case
        </Button>
      </div>
    </div>
  );
}
