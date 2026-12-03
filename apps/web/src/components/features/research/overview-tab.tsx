'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatMoney, formatPercent } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { CONVICTIONS, priceDecimals, type IssuerWorkspace, type PricePoint } from './types';

export function OverviewTab({ issuer, onOpenTab, canManage }: { issuer: IssuerWorkspace; onOpenTab: (tab: 'valuation') => void; canManage: boolean }) {
  const [editing, setEditing] = React.useState(false);
  React.useEffect(() => setEditing(false), [issuer.id]);
  const history = useQuery({ queryKey: ['research', 'issuer', issuer.id, 'price-history'], queryFn: () => api<{ points: PricePoint[] }>(`/research/issuers/${issuer.id}/price-history`, { query: { days: 30 } }) });
  const points = history.data?.points ?? [];

  const latestFiling = issuer.filings[0];
  const facts = latestFiling ? Object.entries(latestFiling.facts).slice(0, 2) : [];

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(260px,1fr)]">
      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Price context</div>
            <div className="text-[16px] font-extrabold">Market price history</div>
          </div>
          <span className="text-[12px] text-[#8a98aa]">Delayed public observations</span>
        </div>
        <div className="mt-3">
          {points.length < 2 ? (
            <div className="grid h-[220px] place-items-center text-[13px] text-muted-foreground">{history.isLoading ? 'Loading price history…' : 'No stored price history for this issuer yet.'}</div>
          ) : (
            <PriceChart points={points} />
          )}
        </div>
      </div>

      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Investment case</div>
        <div className="text-[16px] font-extrabold">Why we own it</div>
        {editing ? (
          <CaseEditor issuer={issuer} onDone={() => setEditing(false)} />
        ) : (
          <>
        <p className="mt-2 text-[13.5px] leading-relaxed text-[#4a5568]">{issuer.investmentCase?.thesis || (canManage ? 'No investment case captured yet. Use "Write the investment case" below to record the thesis, internal target and conviction.' : 'No investment case has been captured for this issuer yet.')}</p>
        <div className="mt-4 grid grid-cols-3 gap-2 rounded-[10px] border border-[#e8edf5] bg-[#fbfdff] p-2.5 text-center">
          <div>
            <div className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">Internal target</div>
            <div className="num mt-1 text-[14px] font-extrabold">{issuer.investmentCase?.internalTarget ? formatMoney(issuer.investmentCase.internalTarget, issuer.currency, { native: true, decimals: priceDecimals(issuer.investmentCase.internalTarget) }) : issuer.valuationModel ? formatMoney(issuer.valuationModel.targetPrice, issuer.currency, { native: true, decimals: priceDecimals(issuer.valuationModel.targetPrice) }) : '—'}</div>
          </div>
          <div>
            <div className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">Upside / downside</div>
            <div className={cn('num mt-1 text-[14px] font-extrabold', (issuer.investmentCase?.upsidePct ?? 0) >= 0 ? 'text-success' : 'text-danger')}>{issuer.investmentCase?.upsidePct !== null && issuer.investmentCase?.upsidePct !== undefined ? formatPercent(issuer.investmentCase.upsidePct, 1, { signed: true }) : '—'}</div>
          </div>
          <div>
            <div className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">Conviction</div>
            <div className="num mt-1 text-[14px] font-extrabold">{issuer.investmentCase?.conviction ?? issuer.valuationModel?.conviction ?? '—'}</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          {canManage && (
            <button type="button" onClick={() => setEditing(true)} className="text-[13px] font-bold text-[#245cff] hover:underline">
              {issuer.investmentCase ? 'Edit the investment case' : 'Write the investment case'}
            </button>
          )}
          <button type="button" onClick={() => onOpenTab('valuation')} className="text-[13px] font-bold text-[#245cff] hover:underline">
            Open full investment case →
          </button>
        </div>
          </>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 xl:col-span-2 xl:grid-cols-4">
        {facts.map(([label, value]) => (
          <FactTile key={label} label={label} value={value} sub={latestFiling ? `+ ${latestFiling.source}` : undefined} />
        ))}
        <FactTile label="Issuer risk utilisation" value={`${issuer.issuerRisk.pct.toFixed(0)}%`} sub={issuer.issuerRisk.thresholdPct ? `Limit ${issuer.issuerRisk.thresholdPct.toFixed(0)}% · internal portfolio control` : 'No house single-issuer limit set'} alert={issuer.issuerRisk.thresholdPct !== null && issuer.issuerRisk.pct >= issuer.issuerRisk.thresholdPct * 0.85} />
        <FactTile label="Latest annual report" value={issuer.latestAnnualReport?.period ?? '—'} sub={issuer.latestAnnualReport ? `${issuer.latestAnnualReport.source} available` : 'Not imported yet'} />
      </div>
    </div>
  );
}

/** "Why we own it": thesis, internal target and conviction (PUT /research/issuers/:id/investment-case; the upside is fixed against the latest close when saved). */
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
        body: { thesis: thesis.trim() || undefined, internalTarget: target.trim() ? Number(target) : undefined, conviction: conviction || undefined },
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
        <textarea value={thesis} onChange={(e) => setThesis(e.target.value)} rows={5} maxLength={4000} className="w-full resize-none rounded-[10px] border border-[#dde4ed] bg-white p-2.5 text-[13.5px] leading-relaxed outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-[12.5px] font-bold text-[#4a5568]">Internal target ({issuer.currency})</span>
          <input type="number" step="any" min="0" value={target} onChange={(e) => setTarget(e.target.value)} className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12" />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12.5px] font-bold text-[#4a5568]">Conviction</span>
          <select value={conviction} onChange={(e) => setConviction(e.target.value)} className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none">
            <option value="">Not set</option>
            {CONVICTIONS.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" loading={save.isPending} disabled={!thesis.trim() && !target.trim() && !conviction} onClick={() => save.mutate()}>
          Save investment case
        </Button>
      </div>
    </div>
  );
}

function FactTile({ label, value, sub, alert }: { label: string; value: string; sub?: string; alert?: boolean }) {
  return (
    <div className={cn('rounded-[12px] border px-3.5 py-3', alert ? 'border-[#f2cad0] bg-[#fff8f8]' : 'border-[#e8edf5] bg-[#fbfdff]')}>
      <div className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">{label}</div>
      <div className="num mt-1 text-[16px] font-extrabold">{value}</div>
      {sub && <div className="mt-0.5 truncate text-[11.5px] text-[#6d7a8f]">{sub}</div>}
    </div>
  );
}

function PriceChart({ points }: { points: PricePoint[] }) {
  const w = 560;
  const h = 220;
  const pad = 18;
  const values = points.map((p) => p.close);
  const lo = Math.min(...values);
  const hi = Math.max(...values, lo + 0.01);
  const x = (i: number) => pad + (i / Math.max(1, points.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((v - lo) / (hi - lo)) * (h - pad * 2);
  const line = points.map((p, i) => `${x(i)},${y(p.close)}`).join(' ');
  const area = `M ${x(0)} ${h - pad} L ${line.split(' ').join(' L ')} L ${x(points.length - 1)} ${h - pad} Z`;
  const last = points[points.length - 1]!;
  const first = points[0]!;
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} className="block h-[220px] w-full">
        <defs>
          <linearGradient id="researchPriceFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4a67ff" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#4a67ff" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#researchPriceFill)" />
        <polyline points={line} fill="none" stroke="#2f5bff" strokeWidth="2.5" />
        <circle cx={x(points.length - 1)} cy={y(last.close)} r="4" fill="#2f5bff" />
      </svg>
      <div className="mt-1 flex justify-between text-[11.5px] text-[#8a98aa]">
        <span>{first.date}</span>
        <span>{last.date}</span>
      </div>
    </div>
  );
}
