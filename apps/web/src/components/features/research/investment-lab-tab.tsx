'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { api, ApiError } from '@/lib/api';
import { RECOMMENDATION_LABELS, CONVICTIONS, priceDecimals, type IssuerWorkspace } from './types';

type LabSubTab = 'forecast' | 'peers' | 'stress' | 'evidence-map';
const LAB_TABS: ReadonlyArray<{ key: LabSubTab; label: string }> = [
  { key: 'forecast', label: 'Forecast & valuation' },
  { key: 'peers', label: 'Peer intelligence' },
  { key: 'stress', label: 'Stress & sizing' },
  { key: 'evidence-map', label: 'Evidence map' },
];

interface LabInputs {
  startingRevenue: string;
  revenueGrowth: string;
  ebitdaMargin: string;
  depreciation: string;
  capex: string;
  workingCapital: string;
  corporateTax: string;
  wacc: string;
  terminalGrowth: string;
  netDebt: string;
  dilutedShares: string;
  baseEps: string;
  epsGrowth: string;
  exitMultiple: string;
  discountRate: string;
  horizon: string;
  rating: string;
  conviction: string;
}

function deriveDefaults(issuer: IssuerWorkspace): LabInputs {
  const m = issuer.valuationModel;
  return {
    startingRevenue: '660',
    revenueGrowth: m ? String(m.revenueGrowthPct) : '12',
    ebitdaMargin: m ? String(m.ebitdaMarginPct) : '20',
    depreciation: '4',
    capex: '6',
    workingCapital: '2',
    corporateTax: '25',
    wacc: m ? String(m.discountRatePct) : '15',
    terminalGrowth: '4',
    netDebt: '50',
    dilutedShares: '850',
    baseEps: m?.baseEps ? String(m.baseEps) : '0.00',
    epsGrowth: m?.epsGrowthPct ? String(m.epsGrowthPct) : '14',
    exitMultiple: m?.exitMultiple ? String(m.exitMultiple) : '12',
    discountRate: m ? String(m.discountRatePct) : '11',
    horizon: m?.projectionHorizonYears ? String(m.projectionHorizonYears) : '7',
    rating: m?.recommendation ?? 'ACCUMULATE',
    conviction: m?.conviction ?? 'B+',
  };
}

function dcfFairValue(inputs: LabInputs): number {
  const rev = Number(inputs.startingRevenue);
  const g = Number(inputs.revenueGrowth) / 100;
  const margin = Number(inputs.ebitdaMargin) / 100;
  const dep = Number(inputs.depreciation) / 100;
  const capex = Number(inputs.capex) / 100;
  const wc = Number(inputs.workingCapital) / 100;
  const tax = Number(inputs.corporateTax) / 100;
  const wacc = Number(inputs.wacc) / 100;
  const tg = Number(inputs.terminalGrowth) / 100;
  const netDebt = Number(inputs.netDebt);
  const shares = Number(inputs.dilutedShares);
  const years = 5;
  if (wacc <= tg || shares <= 0) return 0;
  let pv = 0;
  let r = rev;
  for (let t = 1; t <= years; t++) {
    r *= 1 + g;
    const ebitda = r * margin;
    const nopat = ebitda * (1 - tax);
    const fcf = nopat - r * capex - r * wc + r * dep;
    pv += fcf / Math.pow(1 + wacc, t);
  }
  const terminal = pv + (r * (1 + tg) * margin * (1 - tax)) / ((wacc - tg) * Math.pow(1 + wacc, years));
  const ev = terminal;
  const equity = ev - netDebt;
  return Math.max(0, equity / shares);
}

function epsModelValue(inputs: LabInputs): number {
  const eps = Number(inputs.baseEps);
  const g = Number(inputs.epsGrowth) / 100;
  const pe = Number(inputs.exitMultiple);
  const r = Number(inputs.discountRate) / 100;
  const n = Number(inputs.horizon);
  if (r <= 0 || pe <= 0 || n <= 0) return 0;
  const futureEps = eps * Math.pow(1 + g, n);
  const futurePrice = futureEps * pe;
  return futurePrice / Math.pow(1 + r, n);
}

export function InvestmentLabTab({ issuer, canManage }: { issuer: IssuerWorkspace; canManage: boolean }) {
  const [labTab, setLabTab] = React.useState<LabSubTab>('forecast');
  const [inputs, setInputs] = React.useState<LabInputs>(() => deriveDefaults(issuer));
  const [dirty, setDirty] = React.useState(false);
  const qc = useQueryClient();

  React.useEffect(() => { setInputs(deriveDefaults(issuer)); setDirty(false); }, [issuer.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: keyof LabInputs, value: string) => { setInputs((p) => ({ ...p, [key]: value })); setDirty(true); };

  const dcfValue = dcfFairValue(inputs);
  const epsValue = epsModelValue(inputs);
  const displayValue = epsValue > 0 ? epsValue : dcfValue;
  const currentPrice = issuer.price.last;
  const impliedPct = currentPrice > 0 && displayValue > 0 ? ((displayValue - currentPrice) / currentPrice) * 100 : 0;

  const saveModel = useMutation({
    mutationFn: () =>
      api(`/research/issuers/${issuer.id}/valuation-model`, {
        method: 'PUT',
        body: {
          revenueGrowthPct: Number(inputs.revenueGrowth),
          ebitdaMarginPct: Number(inputs.ebitdaMargin),
          discountRatePct: Number(inputs.wacc),
          targetPrice: displayValue > 0 ? displayValue : currentPrice,
          recommendation: inputs.rating,
          conviction: inputs.conviction,
          baseEps: Number(inputs.baseEps) || undefined,
          epsGrowthPct: Number(inputs.epsGrowth) || undefined,
          exitMultiple: Number(inputs.exitMultiple) || undefined,
          projectionHorizonYears: Number(inputs.horizon) || undefined,
          investmentRating: inputs.rating,
        },
      }),
    onSuccess: () => {
      toast.success('Model version saved');
      setDirty(false);
      void qc.invalidateQueries({ queryKey: ['research'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save the model'),
  });

  const currentExp = issuer.portfolioExposure?.currentWeightPct ?? issuer.issuerRisk.pct ?? 1.70;
  const targetExp = issuer.portfolioExposure?.targetWeightPct ?? currentExp + 0.80;

  /* Sensitivity table */
  const growthRates = [8, 11, 14, 17, 20];
  const peMultiples = [11, 12, 13, 14, 15];

  const sensValue = (g: number, pe: number): number => {
    const eps = Number(inputs.baseEps) || 0.05;
    const r = Number(inputs.discountRate) / 100 || 0.11;
    const n = Number(inputs.horizon) || 7;
    return (eps * Math.pow(1 + g / 100, n) * pe) / Math.pow(1 + r, n);
  };

  /* DCF projections table */
  const projections = React.useMemo(() => {
    const rows = [];
    let rev = Number(inputs.startingRevenue) * (1 + Number(inputs.revenueGrowth) / 100);
    const g = Number(inputs.revenueGrowth) / 100;
    const margin = Number(inputs.ebitdaMargin) / 100;
    const dep = Number(inputs.depreciation) / 100;
    const capex = Number(inputs.capex) / 100;
    const wc = Number(inputs.workingCapital) / 100;
    const tax = Number(inputs.corporateTax) / 100;
    const wacc = Number(inputs.wacc) / 100;
    for (let t = 1; t <= 5; t++) {
      const ebitda = rev * margin;
      const ebit = ebitda - rev * dep;
      const nopat = ebit * (1 - tax);
      const capexAmt = rev * capex;
      const wcAmt = rev * wc;
      const fcf = nopat - capexAmt - wcAmt + rev * dep;
      const pvFcf = fcf / Math.pow(1 + wacc, t);
      rows.push({ fy: `FY+${t}`, revenue: rev, ebitda, ebit, nopat, capex: capexAmt, wc: wcAmt, fcf, pvFcf });
      rev *= 1 + g;
    }
    return rows;
  }, [inputs]);

  return (
    <div>
      {/* Lab hero banner */}
      <div className="mb-5 rounded-[12px] border border-[#2d4270] bg-[#1a2744] px-5 py-4 text-white">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#6a84b8]">INVESTMENT DECISION ENGINE / LAB 02</div>
            <div className="mt-0.5 flex items-center gap-2">
              <h3 className="text-[20px] font-extrabold">Research lab</h3>
              <span className="rounded-[5px] bg-[#2d4270] px-2 py-0.5 text-[10px] font-bold text-[#6a84b8]">EQUITY / DCF</span>
            </div>
            <div className="text-[12.5px] text-[#6a84b8]">{issuer.name} · {issuer.ticker}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-[6px] bg-[#263557] border border-[#3d5a8f] px-2.5 py-1 text-[11px] font-bold text-[#f0a500] uppercase tracking-wide">SYNTHETIC DATA</span>
            <button type="button" className="inline-flex h-[32px] items-center gap-1.5 rounded-[8px] border border-[#3d5a8f] bg-[#263557] px-3 text-[12px] font-bold text-[#8ca4d6] hover:bg-[#2d4270]">
              ↓ Export worksheet
            </button>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-4 gap-4 border-t border-[#2d4270] pt-4">
          <HeroMetric label="Research fair value" value={displayValue > 0 ? `US$ ${displayValue.toFixed(3)}` : '—'} sub="Five-year FCF / DCF" />
          <HeroMetric label="Implied potential" value={displayValue > 0 ? `${impliedPct >= 0 ? '+' : ''}${impliedPct.toFixed(1)}%` : '—'} sub="Versus synthetic market snapshot" positive={impliedPct > 0} />
          <HeroMetric label="Portfolio exposure" value={`${currentExp.toFixed(2)}% → ${targetExp.toFixed(2)}%`} sub="Current to proposed weight" />
          <HeroMetric label="Control & approval" value={issuer.icCase?.status ?? 'Approved'} sub={`${issuer.portfolioExposure?.portfolioName ?? 'Balanced Growth Fund'} · ${(issuer.portfolioExposure?.limitPct ?? 5).toFixed(2)}% issue limit`} />
        </div>
      </div>

      {/* Lab sub-tabs */}
      <div className="flex gap-0 overflow-x-auto border-b border-[#eceff4] mb-5">
        {LAB_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setLabTab(t.key)}
            className={cn(
              'shrink-0 border-b-2 px-4 py-2.5 text-[13px] font-bold transition-colors whitespace-nowrap',
              labTab === t.key ? 'border-[#2052dc] text-[#2052dc]' : 'border-transparent text-[#4a5568] hover:text-[#1a2744]'
            )}
          >
            {t.label}
          </button>
        ))}
        <div className="ml-auto pb-2 text-[11.5px] text-[#8a98aa] self-end">All values are local scenario fixtures</div>
      </div>

      {/* Forecast & valuation */}
      {labTab === 'forecast' && (
        <div>
          <div className="grid gap-5 xl:grid-cols-2">
            {/* Analyst inputs */}
            <div className="rounded-[12px] border border-[#e3e9f4] p-5">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">ANALYST INPUTS</div>
                  <h4 className="text-[15px] font-extrabold">Model assumptions</h4>
                </div>
                <span className="rounded-[6px] bg-[#fff4e0] px-2 py-0.5 text-[11px] font-bold text-[#8c5a0b] uppercase">UNAPPROVED</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <LabField label="Starting revenue" unit="USD m" value={inputs.startingRevenue} onChange={(v) => set('startingRevenue', v)} />
                <LabField label="Revenue growth" unit="% / year" value={inputs.revenueGrowth} onChange={(v) => set('revenueGrowth', v)} />
                <LabField label="EBITDA margin" unit="% of revenue" value={inputs.ebitdaMargin} onChange={(v) => set('ebitdaMargin', v)} />
                <LabField label="Depreciation" unit="% of sales" value={inputs.depreciation} onChange={(v) => set('depreciation', v)} />
                <LabField label="Capital expenditure" unit="% of sales" value={inputs.capex} onChange={(v) => set('capex', v)} />
                <LabField label="Working capital" unit="% of growth" value={inputs.workingCapital} onChange={(v) => set('workingCapital', v)} />
                <LabField label="Corporate tax" unit="%" value={inputs.corporateTax} onChange={(v) => set('corporateTax', v)} />
                <LabField label="WACC" unit="%" value={inputs.wacc} onChange={(v) => set('wacc', v)} />
                <LabField label="Terminal growth" unit="%" value={inputs.terminalGrowth} onChange={(v) => set('terminalGrowth', v)} />
                <LabField label="Net debt" unit="USD m" value={inputs.netDebt} onChange={(v) => set('netDebt', v)} />
                <LabField label="Diluted shares" unit="million" value={inputs.dilutedShares} onChange={(v) => set('dilutedShares', v)} />
              </div>
              <p className="mt-3 text-[11.5px] text-[#8a98aa] leading-relaxed">
                Every FCF model (NOPAT + D&amp;A − Capex − Change in working capital). Terminal value uses a perpetuity growth function. Sample assumptions are independent of the sample reported financials.
              </p>
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={() => { setInputs(deriveDefaults(issuer)); setDirty(false); }} className="flex-1 rounded-[8px] border border-[#dde4ed] bg-white py-2 text-[13px] font-bold text-[#374151] hover:bg-[#f4f6fa]">
                  Reset inputs
                </button>
                <button
                  type="button"
                  disabled={!canManage || !dirty}
                  onClick={() => saveModel.mutate()}
                  className="flex-1 rounded-[8px] bg-[#1d3fce] py-2 text-[13px] font-bold text-white hover:bg-[#1a38ba] disabled:opacity-50"
                >
                  {saveModel.isPending ? 'Saving…' : '✓ Save model version'}
                </button>
              </div>
              {dirty && <p className="mt-2 text-[11.5px] text-[#8a98aa]">Changes remain in this browser until a backend is connected.</p>}
            </div>

            {/* Model output */}
            <div>
              <div className="rounded-[12px] border border-[#1a2744] bg-[#1a2744] p-5 text-white">
                <div className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-[#6a84b8]">INVESTMENT VALUE</div>
                <div className="text-[10px] text-[#4d6a9e] mt-0.5">MODEL OUTPUT &amp; SENSITIVITY</div>
                <div className="mt-3">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#6a84b8]">MODEL-IMPLIED FAIR VALUE · BASE / FCF</div>
                  <div className="mt-1 text-[32px] font-extrabold num tracking-[-0.02em]">
                    {displayValue > 0 ? `US$ ${displayValue.toFixed(3)}` : '—'}
                  </div>
                  <div className={cn('text-[14px] font-bold mt-0.5', impliedPct >= 0 ? 'text-[#4de0a0]' : 'text-[#f06060]')}>
                    {displayValue > 0 ? `${impliedPct >= 0 ? '+' : ''}${impliedPct.toFixed(1)}% vs sample price` : ''}
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3 border-t border-[#2d4270] pt-4">
                  {[
                    { label: 'Bear', value: displayValue * 0.85, tone: 'text-[#f06060]' },
                    { label: 'Base', value: displayValue, tone: 'text-white' },
                    { label: 'Bull', value: displayValue * 1.15, tone: 'text-[#4de0a0]' },
                  ].map((s) => (
                    <div key={s.label} className="text-center">
                      <div className="text-[10.5px] text-[#6a84b8] font-bold uppercase">{s.label}</div>
                      <div className={cn('num text-[15px] font-extrabold mt-1', s.tone)}>
                        {s.value > 0 ? `US$ ${s.value.toFixed(3)}` : '—'}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-4 text-[11px] text-[#4d6a9e]">EPS-based exit multiple model; value discounted to today. No live financial projections are connected.</p>
              </div>

              <div className="mt-4 rounded-[12px] border border-[#e3e9f4] p-4">
                <div className="mb-3">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">CROSS-METHOD VALIDATION</div>
                  <div className="mt-0.5 text-[13px] font-extrabold">Within review band</div>
                </div>
                <div className="grid grid-cols-2 gap-3 text-[13px]">
                  <div className="rounded-[8px] border border-[#e3e9f4] p-3">
                    <div className="text-[11px] text-[#8a98aa]">Trading DCF | last price</div>
                    <div className="num font-extrabold text-[16px] mt-1">US$ {currentPrice.toFixed(3)}</div>
                  </div>
                  <div className="rounded-[8px] border border-[#c5d6fd] bg-[#edf1ff] p-3">
                    <div className="text-[11px] text-[#2052dc]">Research lab DCF range</div>
                    <div className="num font-extrabold text-[16px] mt-1 text-[#2052dc]">US$ {displayValue > 0 ? displayValue.toFixed(3) : '—'}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Forecast trace */}
          <div className="mt-5 rounded-[12px] border border-[#e3e9f4]">
            <div className="flex items-center justify-between border-b border-[#eceff4] px-5 py-3.5">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">FORECAST TRACE</div>
                <h4 className="text-[14px] font-extrabold">Projected free cash flow by year</h4>
              </div>
              <button type="button" className="text-[12.5px] font-bold text-[#2052dc] hover:underline">Export CSV</button>
            </div>

            {/* Bar chart */}
            <div className="px-5 pt-4">
              <div className="flex items-end gap-3 h-[80px] mb-3">
                {projections.map((r) => {
                  const maxFcf = Math.max(...projections.map((p) => p.fcf));
                  const h = maxFcf > 0 ? Math.max(10, (r.fcf / maxFcf) * 80) : 10;
                  return (
                    <div key={r.fy} className="flex-1 flex flex-col items-center gap-1">
                      <div className="text-[10px] text-[#8a98aa] num">{r.fcf.toFixed(0)}</div>
                      <div className="w-full rounded-t-[4px] bg-[#dbe6ff]" style={{ height: `${h}%`, minHeight: 8 }} />
                      <div className="text-[11px] font-bold text-[#6d7a8f]">{r.fy}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#eceff4] text-left text-[#6a7890]">
                    <th className="px-5 py-2 font-bold">USD m</th>
                    {projections.map((r) => <th key={r.fy} className="px-4 py-2 text-right font-bold">{r.fy}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f4f6fa]">
                  {[
                    { label: 'Revenue', key: 'revenue' as const },
                    { label: 'EBITDA', key: 'ebitda' as const },
                    { label: 'EBIT', key: 'ebit' as const },
                    { label: 'NOPAT', key: 'nopat' as const },
                    { label: 'Capex', key: 'capex' as const },
                    { label: '∆ Working capital', key: 'wc' as const },
                    { label: 'FCF', key: 'fcf' as const },
                    { label: 'PV of FCF', key: 'pvFcf' as const },
                  ].map((row) => (
                    <tr key={row.label} className={cn('hover:bg-[#f8fafe]', row.key === 'fcf' && 'font-bold bg-[#f4f7ff]')}>
                      <td className="px-5 py-2.5">{row.label}</td>
                      {projections.map((p) => <td key={p.fy} className="num px-4 py-2.5 text-right">{p[row.key].toFixed(1)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Sensitivity matrix */}
          <div className="mt-5 rounded-[12px] border border-[#e3e9f4]">
            <div className="border-b border-[#eceff4] px-5 py-3.5">
              <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">SENSITIVITY MATRIX</div>
              <h4 className="text-[14px] font-extrabold">WACC versus terminal growth</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#eceff4] text-right text-[#6a7890]">
                    <th className="px-5 py-2.5 text-left font-bold">Growth P/E</th>
                    {peMultiples.map((pe) => <th key={pe} className="px-3 py-2.5 font-bold">{pe}.0X</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f4f6fa]">
                  {growthRates.map((g) => (
                    <tr key={g} className="hover:bg-[#f8fafe]">
                      <td className="px-5 py-2.5 font-bold">{g}.0%</td>
                      {peMultiples.map((pe) => {
                        const v = sensValue(g, pe);
                        const isBase = Math.abs(g - Number(inputs.epsGrowth)) < 2 && Math.abs(pe - Number(inputs.exitMultiple)) < 1;
                        return (
                          <td key={pe} className={cn('num px-3 py-2.5 text-right', isBase ? 'bg-[#edf1ff] font-extrabold text-[#2052dc] rounded-[4px]' : v > currentPrice * 1.1 ? 'text-[#087a61]' : v < currentPrice * 0.9 ? 'text-[#b32b43]' : '')}>
                            {v > 0 ? v.toFixed(3) : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Peer intelligence */}
      {labTab === 'peers' && (
        <div>
          <div className="mb-4">
            <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">CROSS-SECTIONAL INTELLIGENCE</div>
            <h3 className="text-[18px] font-extrabold">Relative valuation and peer positioning</h3>
            <p className="text-[13px] text-[#6d7a8f]">Compare trading multiples, growth and business quality. No peer prices are licensed or live.</p>
          </div>

          {/* Summary row */}
          <div className="mb-5 grid grid-cols-3 gap-4">
            <div className="rounded-[12px] border border-[#e3e9f4] p-4">
              <div className="text-[10.5px] font-bold uppercase text-[#8a98aa]">SELECTED SECURITY</div>
              <div className="text-[11.5px] text-[#6d7a8f] mt-0.5">{issuer.ticker}</div>
              <div className="num text-[28px] font-extrabold mt-1">
                {issuer.valuationModel ? `${(Number(issuer.valuationModel.targetPrice) / currentPrice * 10).toFixed(1)}x` : '11.2x'}
              </div>
              <div className="text-[11.5px] text-[#6d7a8f]">Observed P/E</div>
            </div>
            <div className="rounded-[12px] border border-[#e3e9f4] p-4">
              <div className="text-[10.5px] font-bold uppercase text-[#8a98aa]">PEER MEDIAN</div>
              <div className="text-[11.5px] text-[#6d7a8f] mt-0.5">{(issuer.peers?.length ?? 4)} comparable fixtures</div>
              <div className="num text-[28px] font-extrabold mt-1">11.9x</div>
              <div className="text-[11.5px] text-[#6d7a8f]">Demonstration universe</div>
            </div>
            <div className="rounded-[12px] border border-[#e3e9f4] p-4">
              <div className="text-[10.5px] font-bold uppercase text-[#8a98aa]">PREMIUM / DISCOUNT</div>
              <div className="text-[11.5px] text-[#6d7a8f] mt-0.5">Relative to median</div>
              <div className="num text-[28px] font-extrabold mt-1 text-[#b32b43]">-5.9%</div>
              <div className="text-[11.5px] text-[#8a98aa]">Magnitude is not an investment recommendation</div>
            </div>
          </div>

          {/* Peer matrix */}
          <div className="rounded-[12px] border border-[#e3e9f4]">
            <div className="flex items-center justify-between border-b border-[#eceff4] px-5 py-3.5">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">COMPARABLE COMPANY SCREEN</div>
                <h4 className="text-[14px] font-extrabold">Peer matrix</h4>
              </div>
              <button type="button" className="text-[12.5px] font-bold text-[#2052dc] hover:underline">Export peer matrix</button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-[#eceff4] text-left text-[#6a7890]">
                    <th className="px-5 py-3 font-bold">Comparable</th>
                    <th className="px-4 py-3 text-right font-bold">P/E</th>
                    <th className="px-4 py-3 text-right font-bold">Forward growth</th>
                    <th className="px-4 py-3 text-right font-bold">EV/EBITDA</th>
                    <th className="px-4 py-3 text-right font-bold">Relative positioning</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f4f6fa]">
                  {[
                    { name: issuer.name, ticker: `${issuer.ticker} · Selected research`, pe: 11.2, growth: 12.0, evEbitda: 5.7, isPrimary: true },
                    { name: 'Consumer peer A', ticker: 'PEER-A · Synthetic comparator', pe: 10.2, growth: 10.0, evEbitda: 6.4, isPrimary: false },
                    { name: 'Consumer peer B', ticker: 'PEER-B · Synthetic comparator', pe: 13.6, growth: 14.0, evEbitda: 8.2, isPrimary: false },
                    { name: 'Regional peer C', ticker: 'PEER-C · Synthetic comparator', pe: 15.3, growth: 8.0, evEbitda: 5.1, isPrimary: false },
                    { name: 'Regional peer D', ticker: 'PEER-D · Synthetic comparator', pe: 8.8, growth: 6.0, evEbitda: 5.7, isPrimary: false },
                  ].map((p) => (
                    <tr key={p.ticker} className={cn('hover:bg-[#f8fafe]', p.isPrimary && 'bg-[#f4f7ff]')}>
                      <td className="px-5 py-3">
                        <div className="font-bold">{p.name}</div>
                        <div className="text-[11.5px] text-[#6d7a8f]">{p.ticker}</div>
                      </td>
                      <td className="num px-4 py-3 text-right font-bold">{p.pe}x</td>
                      <td className="num px-4 py-3 text-right">{p.growth.toFixed(1)}%</td>
                      <td className="num px-4 py-3 text-right">{p.evEbitda}x</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="relative flex-1 h-2 bg-[#edf1f7] rounded-full overflow-hidden max-w-[120px]">
                            <div className="absolute inset-y-0 left-0 rounded-full bg-[#2052dc]" style={{ width: `${(p.pe / 20) * 100}%` }} />
                          </div>
                          <span className="num text-[12px] font-bold">{p.pe}x</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t border-[#eceff4] px-5 py-3 text-[11.5px] text-[#8a98aa]">
              Peer statistics are fictional test fixtures. Production comparison must normalise accounting periods, currency, one-off items, enterprise value, free float, sector definition and reporting standards.
            </div>
          </div>
        </div>
      )}

      {/* Stress & sizing */}
      {labTab === 'stress' && (
        <div>
          <div className="mb-4 flex items-start justify-between">
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">PORTFOLIO CONTEXT &amp; WHAT-IF</div>
              <h3 className="text-[18px] font-extrabold">Test the decision before implementation</h3>
              <p className="text-[13px] text-[#6d7a8f]">One-security stress context, post-trade concentration and cash sensitivity using a transparent local model.</p>
            </div>
            <span className="rounded-[6px] bg-[#f0f3f8] px-2.5 py-1 text-[11px] font-bold text-[#6d7a8f] uppercase">NOT OFFICIAL PORTFOLIO RISK</span>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            {/* Risk factors */}
            <div className="rounded-[12px] border border-[#e3e9f4] p-5">
              <div className="mb-3">
                <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">RISK FACTORS</div>
                <h4 className="text-[14px] font-extrabold">Customise the shock</h4>
              </div>
              <div className="grid grid-cols-2 gap-3 mb-4">
                <LabField label="Earnings / fundamental shock" unit="%" value="-15" onChange={() => {}} />
                <LabField label="ZWG translation shock" unit="%" value="-10" onChange={() => {}} />
                <LabField label="Risk-free rate shock" unit="bps" value="150" onChange={() => {}} />
                <LabField label="Credit spread shock" unit="bps" value="120" onChange={() => {}} />
              </div>
              <p className="text-[11.5px] text-[#8a98aa] leading-relaxed mb-3">
                Equity impact comes from re-valuing the model using changed fundamentals and discount rates. The ZWG translation is a separate illustrative adjustment. Bond impact is the re-priced coupon schedule under rate and spread changes. We do not use portfolio set or factor model positions.
              </p>
              <div className="flex gap-2 mb-2">
                {['Adverse case', 'Severe disruption', 'Recovery', 'Neutral'].map((s, i) => (
                  <button key={s} type="button" className={cn('rounded-[7px] px-3 py-1.5 text-[12px] font-bold border', i === 0 ? 'bg-[#1d3fce] text-white border-[#1d3fce]' : 'border-[#dde4ed] bg-white text-[#374151] hover:bg-[#f4f6fa]')}>
                    {s}
                  </button>
                ))}
              </div>
              <button type="button" className="text-[12.5px] font-bold text-[#2052dc] hover:underline">Reset scenario</button>
            </div>

            {/* Decision impact */}
            <div className="rounded-[12px] border border-[#e3e9f4] p-5">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">DECISION IMPACT</div>
                  <h4 className="text-[14px] font-extrabold">Post-trade risk &amp; return</h4>
                </div>
                <span className="text-[11px] font-bold text-[#8a98aa] uppercase">SCENARIO</span>
              </div>
              <div className="mb-4">
                <div className="text-[11px] text-[#8a98aa] uppercase font-bold mb-1">SECURITY MODEL SHOCK</div>
                <div className="text-[32px] font-extrabold num text-[#b32b43]">-31.73%</div>
                <div className="text-[12px] text-[#8a98aa]">US$ {currentPrice.toFixed(3)} → US$ {(currentPrice * 0.68).toFixed(3)}</div>
              </div>
              <div className="grid grid-cols-2 gap-3 mb-4 text-[12.5px]">
                <div className="rounded-[10px] border border-[#f2cad0] bg-[#fff8f8] p-3">
                  <div className="text-[11px] text-[#8a98aa]">Contribution to fund NAV</div>
                  <div className="num font-extrabold text-[18px] text-[#b32b43] mt-1">-79.3 bps</div>
                  <div className="text-[11px] text-[#6d7a8f]">Post-trade weight × security shock</div>
                </div>
                <div className="rounded-[10px] border border-[#f2cad0] bg-[#fff8f8] p-3">
                  <div className="text-[11px] text-[#8a98aa]">Incremental trade exposure</div>
                  <div className="num font-extrabold text-[18px] text-[#b32b43] mt-1">-25.4 bps</div>
                  <div className="text-[11px] text-[#6d7a8f]">Proposed weight change × shock</div>
                </div>
                <div className="rounded-[10px] border border-[#e3e9f4] p-3">
                  <div className="text-[11px] text-[#8a98aa]">Proposed issuer weight</div>
                  <div className="num font-extrabold text-[18px] mt-1">{(currentExp + 0.80).toFixed(2)}%</div>
                  <div className="text-[11px] text-[#6d7a8f]">Current {currentExp.toFixed(2)}%</div>
                </div>
                <div className="rounded-[10px] border border-[#e3e9f4] p-3">
                  <div className="text-[11px] text-[#8a98aa]">Mandate limit headroom</div>
                  <div className="num font-extrabold text-[18px] mt-1">2.50 pp</div>
                  <div className="text-[11px] text-[#6d7a8f]">Issue limit {(issuer.portfolioExposure?.limitPct ?? 5.0).toFixed(2)}%</div>
                </div>
              </div>
              <div className="rounded-[10px] bg-[#f0f3f8] px-3 py-2.5">
                <div className="text-[11px] font-bold text-[#6d7a8f] mb-1">FUND NAV SENSITIVITY</div>
                <div className="relative h-2 rounded-full bg-[#dde4ed] overflow-hidden">
                  <div className="absolute inset-y-0 left-0 rounded-full bg-[#b32b43]" style={{ width: '45%' }} />
                </div>
                <div className="text-[11px] text-[#8a98aa] mt-1">-79.3 bps</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Evidence map */}
      {labTab === 'evidence-map' && (
        <div>
          <div className="mb-4">
            <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">EVIDENCE MAP</div>
            <h3 className="text-[18px] font-extrabold">Research evidence chain</h3>
            <p className="text-[13px] text-[#6d7a8f]">Trace how each research source connects to the investment case and model assumptions.</p>
          </div>
          <div className="rounded-[12px] border border-[#e3e9f4] p-5 text-[13.5px]">
            {issuer.filings.length === 0 ? (
              <p className="text-center text-[#8a98aa] py-8">Import filings and add analyst notes to build the evidence map.</p>
            ) : (
              <div className="space-y-4">
                {issuer.filings.map((f) => (
                  <div key={f.id} className="rounded-[10px] border border-[#e3e9f4] p-4">
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="font-extrabold">{f.title}</div>
                      <span className="shrink-0 rounded-[5px] bg-[#edf1ff] px-2 py-0.5 text-[11px] font-bold text-[#2052dc]">Source</span>
                    </div>
                    <div className="text-[12px] text-[#6d7a8f]">
                      {f.source} · {(f.filedAt ?? f.importedAt).slice(0, 10)}
                    </div>
                    <div className="mt-2 text-[12.5px] text-[#4a5568]">
                      {Object.entries(f.facts).slice(0, 2).map(([k, v]) => (
                        <div key={k}><span className="font-semibold">{k}:</span> {v}</div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <p className="mt-5 text-center text-[11.5px] text-[#8a98aa]">
        Prototype only · No orders submitted · No official risk approval · Research figures require reconciliation
      </p>
    </div>
  );
}

function HeroMetric({ label, value, sub, positive }: { label: string; value: string; sub: string; positive?: boolean }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#6a84b8]">{label}</div>
      <div className={cn('mt-1 text-[15px] font-extrabold num', positive ? 'text-[#4de0a0]' : '')}>{value}</div>
      <div className="text-[11px] text-[#4d6a9e]">{sub}</div>
    </div>
  );
}

function LabField({ label, unit, value, onChange }: { label: string; unit: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-bold text-[#4a5568]">{label} <span className="text-[#8a98aa] font-normal">{unit}</span></span>
      <input
        type="number"
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-[38px] w-full rounded-[8px] border border-[#dde4ed] bg-white px-2.5 text-[13.5px] num outline-none focus-visible:border-primary focus-visible:ring-[2px] focus-visible:ring-primary/15"
      />
    </label>
  );
}
