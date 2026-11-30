'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatMoney, formatPercent } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { IssuerWorkspace, PricePoint } from './types';

export function OverviewTab({ issuer, onOpenTab }: { issuer: IssuerWorkspace; onOpenTab: (tab: 'valuation') => void }) {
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
        <p className="mt-2 text-[13.5px] leading-relaxed text-[#4a5568]">{issuer.investmentCase?.thesis || 'No investment case captured yet. Open the Valuation tab to set a target and recommendation, then add a thesis here.'}</p>
        <div className="mt-4 grid grid-cols-3 gap-2 rounded-[10px] border border-[#e8edf5] bg-[#fbfdff] p-2.5 text-center">
          <div>
            <div className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">Internal target</div>
            <div className="num mt-1 text-[14px] font-extrabold">{issuer.investmentCase?.internalTarget ? formatMoney(issuer.investmentCase.internalTarget, issuer.currency, { native: true }) : issuer.valuationModel ? formatMoney(issuer.valuationModel.targetPrice, issuer.currency, { native: true }) : '—'}</div>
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
        <button type="button" onClick={() => onOpenTab('valuation')} className="mt-3 text-[13px] font-bold text-[#245cff] hover:underline">
          Open full investment case →
        </button>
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
