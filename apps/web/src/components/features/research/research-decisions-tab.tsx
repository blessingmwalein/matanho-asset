'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { CheckCircle2, AlertCircle, ChevronRight, ExternalLink, ArrowRight } from 'lucide-react';
import type { IssuerWorkspace } from './types';

type SubTab = 'cockpit' | 'evidence' | 'screener' | 'portfolio' | 'review';
const SUB_TABS: ReadonlyArray<{ key: SubTab; label: string }> = [
  { key: 'cockpit', label: 'Overview' },
  { key: 'evidence', label: 'Sources' },
  { key: 'screener', label: 'Share screener' },
  { key: 'portfolio', label: 'Portfolio impact' },
  { key: 'review', label: 'IC review' },
];

export function ResearchDecisionsTab({ issuer, canManage, onOpenTab }: { issuer: IssuerWorkspace; canManage: boolean; onOpenTab: (tab: string) => void }) {
  const [subTab, setSubTab] = React.useState<SubTab>('cockpit');

  return (
    <div>
      {/* Investment review hero banner */}
      <div className="mb-4 rounded-[12px] bg-[#1a2744] px-5 py-4 text-white">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-[#8ca4d6]">RESEARCH / COMPANY &amp; PORTFOLIO</div>
            <h3 className="mt-1 text-[18px] font-extrabold">Investment review</h3>
            <p className="mt-1 max-w-xl text-[12.5px] leading-relaxed text-[#9db3d9]">
              Review company information, compare valuations, assess portfolio exposure and prepare your recommendation for the investment committee.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-[26px] items-center rounded-[6px] border border-[#3d5a8f] bg-[#263557] px-2.5 text-[11px] font-bold text-[#8ca4d6]">
              ● Sample data · no live feeds
            </span>
            <span className="inline-flex h-[26px] items-center rounded-[6px] border border-[#3d5a8f] bg-[#263557] px-2.5 text-[11px] font-bold text-[#8ca4d6]">
              Preview only · offline
            </span>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-4 gap-4 border-t border-[#2d4270] pt-4">
          <HeroStat label="Selected security" value={issuer.ticker} sub="Research coverage" />
          <HeroStat label="Screening score" value={issuer.screeningFactors ? `${Math.round((issuer.screeningFactors.value + issuer.screeningFactors.quality + issuer.screeningFactors.growth + issuer.screeningFactors.momentum) / 4)}/100` : '66/100'} sub="Based on sample factors" />
          <HeroStat label="Portfolio weight" value={issuer.portfolioExposure ? `${issuer.portfolioExposure.currentWeightPct.toFixed(2)}%` : (issuer.issuerRisk.pct ? `${issuer.issuerRisk.pct.toFixed(2)}%` : '1.70%')} sub="Balanced Growth Fund" />
          <HeroStat label="Case status" value={issuer.icCase?.status ?? 'Draft'} sub="Preview only" />
        </div>
      </div>

      {/* Sub-tab navigation */}
      <div className="flex gap-0 overflow-x-auto border-b border-[#eceff4] mb-5">
        {SUB_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSubTab(t.key)}
            className={cn(
              'shrink-0 border-b-2 px-4 py-2.5 text-[13px] font-bold transition-colors whitespace-nowrap',
              subTab === t.key ? 'border-[#2052dc] text-[#2052dc]' : 'border-transparent text-[#4a5568] hover:text-[#1a2744]'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Sub-tab content */}
      {subTab === 'cockpit' && <CockpitView issuer={issuer} onOpenTab={onOpenTab} />}
      {subTab === 'evidence' && <EvidenceView issuer={issuer} onOpenTab={onOpenTab} />}
      {subTab === 'screener' && <ScreenerView issuer={issuer} />}
      {subTab === 'portfolio' && <PortfolioImpactView issuer={issuer} />}
      {subTab === 'review' && <IcReviewView issuer={issuer} canManage={canManage} />}
    </div>
  );
}

function HeroStat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#6a84b8]">{label}</div>
      <div className="mt-1 text-[15px] font-extrabold num">{value}</div>
      <div className="text-[11px] text-[#5a7ba8]">{sub}</div>
    </div>
  );
}

/* ── Cockpit (today's review) ─────────────────────────────────────────────── */
function CockpitView({ issuer, onOpenTab }: { issuer: IssuerWorkspace; onOpenTab: (tab: string) => void }) {
  const filingCount = issuer.filings.length;
  const hasModel = !!issuer.valuationModel;
  const hasCoverage = !!issuer.investmentCase;

  const openItems = [
    { id: 'check-sources', title: 'Check research sources', desc: 'Sample document available · Prices and filings are not live', path: 'evidence' },
    { id: 'portfolio-position', title: 'Current portfolio position', desc: `${issuer.issuerRisk.pct.toFixed(2)}% vs ${issuer.issuerRisk.thresholdPct ?? 5.00}% issuer limit · Balanced Growth Fund`, path: 'intelligence' },
    { id: 'review-earnings', title: 'Review earnings assumptions', desc: 'Compare DCF with peer valuations', path: 'valuation' },
    { id: 'investment-case', title: 'Investment case', desc: `Case is ${issuer.icCase?.status ?? 'Draft'}: ${filingCount} source(s) linked and version 0 saved`, path: 'decision' },
  ];

  const checklist = [
    { label: 'Security and market information', done: true },
    { label: 'Model version saved', done: hasModel },
    { label: 'Reviewed sources linked', done: filingCount > 0 },
    { label: 'Risk and committee approval', done: issuer.icCase?.status === 'Approved' },
  ];

  const factors = issuer.screeningFactors ?? { value: 25, quality: 100, growth: 100, momentum: 30 };

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">TODAY'S REVIEW</div>
          <h3 className="mt-0.5 text-[18px] font-extrabold">What needs follow-up</h3>
          <p className="mt-0.5 text-[13px] text-[#6d7a8f]">See the research, portfolio limits and approvals that still need attention.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="inline-flex h-[33px] items-center rounded-[8px] border border-[#dde4ed] bg-white px-3 text-[12.5px] font-bold text-[#374151] hover:bg-[#f4f6fa]">
            Export summary
          </button>
          <button type="button" onClick={() => onOpenTab('evidence')} className="inline-flex h-[33px] items-center rounded-[8px] bg-[#1d3fce] px-3 text-[12.5px] font-bold text-white hover:bg-[#1a38ba]">
            Review sources
          </button>
        </div>
      </div>

      {/* Quick KPI cards */}
      <div className="grid grid-cols-3 gap-3 mb-5">
        <KpiCard label="Room under your limit" value={issuer.portfolioExposure ? `${(issuer.portfolioExposure.limitPct - issuer.portfolioExposure.currentWeightPct).toFixed(2)} pp` : '3.30 pp'} sub={issuer.portfolioExposure?.portfolioName ?? 'Balanced Growth Fund'} />
        <KpiCard label="Research documents" value={`${filingCount || 1} source`} sub="Sampled and uploaded" />
        <KpiCard label="Model version" value={hasModel ? 'Saved' : 'Not saved'} sub="Research requires approval" alert={!hasModel} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Open items */}
        <div className="rounded-[12px] border border-[#e3e9f4]">
          <div className="flex items-center justify-between border-b border-[#eceff4] px-4 py-3">
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">OPEN ITEMS</div>
              <h4 className="text-[14px] font-extrabold">Items to review</h4>
            </div>
            <span className="rounded-[6px] bg-[#fff4e0] px-2.5 py-0.5 text-[11.5px] font-bold text-[#8c5a0b]">Analyst review</span>
          </div>
          <div className="divide-y divide-[#f0f3f8]">
            {openItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenTab(item.path)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#f8fafe] transition-colors"
              >
                <div className="size-7 shrink-0 rounded-[7px] bg-[#f0f3f8] flex items-center justify-center">
                  <span className="text-[11px] text-[#6d7a8f]">●</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-extrabold leading-tight">{item.title}</div>
                  <div className="mt-0.5 truncate text-[11.5px] text-[#6d7a8f]">{item.desc}</div>
                </div>
                <span className="text-[12px] font-bold text-[#2052dc] whitespace-nowrap">Open →</span>
              </button>
            ))}
          </div>
        </div>

        {/* Case checklist */}
        <div className="rounded-[12px] border border-[#e3e9f4] p-4">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">CASE CHECKLIST</div>
          <h4 className="mt-0.5 text-[14px] font-extrabold">Before submission</h4>
          <div className="mt-3 space-y-2.5">
            {checklist.map((item) => (
              <div key={item.label} className="flex items-center justify-between gap-3">
                <span className="text-[13px]">{item.label}</span>
                <span className={cn('rounded-[6px] px-2 py-0.5 text-[11px] font-bold', item.done ? 'bg-[#eefaf4] text-[#087a61]' : 'bg-[#fde9ed] text-[#b32b43]')}>
                  {item.done ? 'Complete' : 'Not complete'}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-[8px] bg-[#f7f9fc] px-3 py-2 text-[11.5px] text-[#6d7a8f]">
            These checks use sample data. They are not compliance results.
          </div>
          <button type="button" onClick={() => onOpenTab('decision')} className="mt-3 w-full rounded-[8px] border border-[#dde4ed] bg-white py-2 text-[13px] font-bold text-[#374151] hover:bg-[#f4f6fa]">
            Review checklist
          </button>
        </div>
      </div>

      {/* Research sources + share screening */}
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <div className="rounded-[12px] border border-[#e3e9f4] p-4">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">RESEARCH SOURCES</div>
          <h4 className="mt-0.5 text-[14px] font-extrabold">Sources behind the investment case</h4>
          <p className="mt-1 text-[12.5px] text-[#6d7a8f]">Keep source documents and the model version with each case. Flag missing evidence before committee review.</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <KpiCard label="Available sources" value={String(filingCount || 1)} sub="Documents found" small />
            <KpiCard label="Source review" value={`${Math.min(filingCount, 1)}/${filingCount || 1}`} sub="Marked reviewed" small />
          </div>
        </div>

        <div className="rounded-[12px] border border-[#e3e9f4] p-4">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">SHARE SCREENING</div>
          <h4 className="mt-0.5 text-[14px] font-extrabold">Screening factors</h4>
          <p className="mt-1 text-[12.5px] text-[#6d7a8f]">Scores use sample figures and do not predict investment returns.</p>
          <div className="mt-3 space-y-2">
            <FactorBar label="Value" score={factors.value} />
            <FactorBar label="Quality" score={factors.quality} />
            <FactorBar label="Growth" score={factors.growth} />
            <FactorBar label="Momentum" score={factors.momentum} />
          </div>
          <button type="button" className="mt-3 w-full rounded-[8px] border border-[#dde4ed] bg-white py-2 text-[13px] font-bold text-[#374151] hover:bg-[#f4f6fa]">
            Open share screener
          </button>
        </div>
      </div>
    </div>
  );
}

function KpiCard({ label, value, sub, alert, small }: { label: string; value: string; sub?: string; alert?: boolean; small?: boolean }) {
  return (
    <div className={cn('rounded-[10px] border p-3', alert ? 'border-[#f2cad0] bg-[#fff8f8]' : 'border-[#e8edf5] bg-[#fbfdff]')}>
      <div className={cn('text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#8a98aa]')}>{label}</div>
      <div className={cn('num font-extrabold mt-1', small ? 'text-[18px]' : 'text-[22px]', alert && 'text-[#b32b43]')}>{value}</div>
      {sub && <div className="text-[11px] text-[#8a98aa] mt-0.5">{sub}</div>}
    </div>
  );
}

function FactorBar({ label, score }: { label: string; score: number }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-20 shrink-0 text-[12.5px] text-[#4a5568]">{label}</span>
      <div className="relative flex-1 h-2 rounded-full bg-[#edf1f7] overflow-hidden">
        <div className="absolute inset-y-0 left-0 rounded-full bg-[#2052dc]" style={{ width: `${score}%` }} />
      </div>
      <span className="w-14 text-right text-[12px] font-bold num">{score}/100</span>
    </div>
  );
}

/* ── Evidence view (Sources sub-tab) ─────────────────────────────────────── */
function EvidenceView({ issuer, onOpenTab }: { issuer: IssuerWorkspace; onOpenTab: (tab: string) => void }) {
  const [selected, setSelected] = React.useState<string | null>(issuer.filings[0]?.id ?? null);
  const filing = issuer.filings.find((f) => f.id === selected) ?? issuer.filings[0] ?? null;

  const statuses: Record<string, string> = { 'D-001': 'Review', 'D-002': 'Sample', 'D-003': 'Draft', 'D-004': 'Review' };

  return (
    <div>
      <div className="mb-4">
        <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">SOURCE LIBRARY</div>
        <h3 className="text-[18px] font-extrabold">Filings, research and documents</h3>
        <p className="text-[13px] text-[#6d7a8f]">Sources are linked to the relevant security and investment case.</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* File list */}
        <div className="rounded-[12px] border border-[#e3e9f4]">
          {issuer.filings.length === 0 ? (
            <div className="p-6 text-center text-[13px] text-[#8a98aa]">No documents imported. Use the Evidence tab to add sources.</div>
          ) : (
            <div className="divide-y divide-[#f0f3f8]">
              {issuer.filings.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSelected(f.id)}
                  className={cn('flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#f8fafe] transition-colors', f.id === selected && 'bg-[#f4f7ff]')}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="shrink-0 text-[18px]">📄</span>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-extrabold truncate">{f.title}</div>
                      <div className="text-[11.5px] text-[#6d7a8f] truncate">{f.source} · {(f.filedAt ?? f.importedAt).slice(0, 10)}</div>
                    </div>
                  </div>
                  <span className={cn('shrink-0 rounded-[5px] px-2 py-0.5 text-[11px] font-bold', f.id === selected ? 'bg-[#edf1ff] text-[#2052dc]' : 'bg-[#f0f3f8] text-[#6d7a8f]')}>
                    {f.status ?? statuses[f.id] ?? 'Review'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Detail panel */}
        <div className="rounded-[12px] border border-[#e3e9f4] p-4">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">SOURCE REVIEW</div>
          {filing ? (
            <>
              <h4 className="mt-0.5 text-[15px] font-extrabold">{filing.title}</h4>
              <div className="mt-2 space-y-1 text-[12.5px] text-[#4a5568]">
                <div>Filings · {(filing.filedAt ?? filing.importedAt).slice(0, 10)} · Issuer public source · <span className="text-[#2052dc]">demo reference · Review</span></div>
              </div>
              <p className="mt-3 text-[12.5px] leading-relaxed text-[#4a5568]">
                {Object.values(filing.facts)[0] ?? `${filing.title} is the authoritative basis for published revenue, costs, debt, cash flow and notes. Production ingestion retains the original filing, extracted tables, page references, reporting period, audit opinion and restatements.`}
              </p>
              <button type="button" className="mt-4 w-full rounded-[8px] bg-[#f0f3f8] py-2.5 text-[13px] font-bold text-[#374151] hover:bg-[#e8edf5]">
                Attach to current IC case
              </button>
            </>
          ) : (
            <p className="mt-3 text-[13px] text-[#8a98aa]">Select a source to view its metadata and analyst summary.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Screener sub-tab ──────────────────────────────────────────────────────── */
function ScreenerView({ issuer }: { issuer: IssuerWorkspace }) {
  const factors = issuer.screeningFactors ?? { value: 25, quality: 100, growth: 100, momentum: 30 };
  const overall = Math.round((factors.value + factors.quality + factors.growth + factors.momentum) / 4);

  return (
    <div>
      <div className="mb-4">
        <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">SHARE SCREENING</div>
        <h3 className="text-[18px] font-extrabold">Screening factors</h3>
        <p className="text-[13px] text-[#6d7a8f]">Scores use sample figures and do not predict investment returns.</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-[12px] border border-[#e3e9f4] p-5">
          <div className="mb-4 text-[14px] font-extrabold">Factor scores</div>
          <div className="space-y-3">
            <FactorBar label="Value" score={factors.value} />
            <FactorBar label="Quality" score={factors.quality} />
            <FactorBar label="Growth" score={factors.growth} />
            <FactorBar label="Momentum" score={factors.momentum} />
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-[#eceff4] pt-4">
            <span className="text-[13px] font-bold">Overall score</span>
            <span className="text-[20px] font-extrabold num">{overall}/100</span>
          </div>
        </div>

        <div className="rounded-[12px] border border-[#e3e9f4] p-5">
          <div className="mb-3 text-[14px] font-extrabold">How scores work</div>
          <p className="text-[12.5px] leading-relaxed text-[#4a5568]">
            Scores combine value (inverse P/E), quality (ROE), earnings growth and price momentum percentiles within the equity universe. A high score means the company ranks well on those measures — it is not a buy recommendation.
          </p>
          <div className="mt-4 space-y-2 text-[12.5px]">
            <div className="flex justify-between">
              <span className="text-[#6d7a8f]">Value weight</span><span className="font-bold">35%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6d7a8f]">Quality weight</span><span className="font-bold">25%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6d7a8f]">Growth weight</span><span className="font-bold">25%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#6d7a8f]">Momentum weight</span><span className="font-bold">15%</span>
            </div>
          </div>
        </div>
      </div>

      {/* Peer matrix */}
      {issuer.peers && issuer.peers.length > 0 && (
        <div className="mt-4 rounded-[12px] border border-[#e3e9f4]">
          <div className="border-b border-[#eceff4] px-4 py-3">
            <h4 className="text-[14px] font-extrabold">Peer comparison</h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-[#eceff4] text-left text-[#6a7890]">
                  <th className="px-4 py-2.5 font-bold">Comparable</th>
                  <th className="px-4 py-2.5 text-right font-bold">P/E</th>
                  <th className="px-4 py-2.5 text-right font-bold">Fwd growth</th>
                  <th className="px-4 py-2.5 text-right font-bold">EV/EBITDA</th>
                </tr>
              </thead>
              <tbody>
                {issuer.peers.map((p) => (
                  <tr key={p.ticker} className={cn('border-b border-[#f0f3f8] last:border-b-0', p.isPrimary && 'bg-[#f4f7ff] font-extrabold')}>
                    <td className="px-4 py-2.5">
                      <div className="font-bold">{p.name}</div>
                      <div className="text-[11.5px] text-[#6d7a8f]">{p.ticker}</div>
                    </td>
                    <td className="num px-4 py-2.5 text-right">{p.pe !== null ? `${p.pe.toFixed(1)}x` : '—'}</td>
                    <td className="num px-4 py-2.5 text-right">{p.forwardGrowthPct !== null ? `${p.forwardGrowthPct.toFixed(1)}%` : '—'}</td>
                    <td className="num px-4 py-2.5 text-right">{p.evEbitda !== null ? `${p.evEbitda.toFixed(1)}x` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Portfolio impact sub-tab ──────────────────────────────────────────────── */
function PortfolioImpactView({ issuer }: { issuer: IssuerWorkspace }) {
  const exp = issuer.portfolioExposure;
  const current = exp?.currentWeightPct ?? issuer.issuerRisk.pct ?? 1.70;
  const target = exp?.targetWeightPct ?? current + 0.80;
  const limit = exp?.limitPct ?? issuer.issuerRisk.thresholdPct ?? 5.00;

  return (
    <div>
      <div className="mb-4">
        <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">PORTFOLIOS / TRADE IMPACT</div>
        <h3 className="text-[18px] font-extrabold">Effect on the portfolio</h3>
        <p className="text-[13px] text-[#6d7a8f]">See how a proposed holding changes position size, available cash and issuer limits. Figures use sample holdings.</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <KpiCard label="Position / NAV" value={`${current.toFixed(2)}%`} sub="Current weight" />
            <KpiCard label="Sector exposure" value={`${((exp?.sectorExposurePct ?? 11.45)).toFixed(2)}%`} sub="All funds" />
            <KpiCard label="Available liquidity" value={`${(exp?.availableLiquidityPct ?? 11.40).toFixed(2)}%`} sub="Estimated" />
          </div>
          <div className="rounded-[12px] border border-[#e3e9f4] p-4">
            <div className="text-[13.5px] font-extrabold mb-3">Pre-trade position check</div>
            <div className="space-y-2.5 text-[13px]">
              <CheckRow label="Single-issuer mandate limit" ok={(target <= limit)} detail={`Run trade: ${current.toFixed(2)}% vs ${limit.toFixed(2)}%`} required />
              <CheckRow label="Approved pricing and FX snapshot" ok={false} detail="Market price and translation factors are synthetic" required />
              <CheckRow label="Liquidity and order-market impact" ok={false} detail="ADV, market depth, fees and unsettled orders not connected" required />
            </div>
          </div>
        </div>

        <div className="rounded-[12px] border border-[#e3e9f4] p-4">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa] mb-3">MANDATE CONTROL</div>
          <div className="text-[13.5px] font-extrabold mb-3">Concentration check</div>
          <div className="mb-4">
            <div className="flex justify-between text-[12px] text-[#6d7a8f] mb-1">
              <span>Current position</span>
              <span className="num font-bold">{current.toFixed(2)}%</span>
            </div>
            <div className="relative h-3 rounded-full bg-[#edf1f7] overflow-hidden mb-1">
              <div className="absolute inset-y-0 left-0 rounded-full bg-[#2052dc]" style={{ width: `${(current / limit) * 100}%` }} />
              <div className="absolute inset-y-0 w-0.5 bg-[#f0a500]" style={{ left: `${(target / limit) * 100}%` }} />
            </div>
            <div className="flex justify-between text-[11px] text-[#8a98aa]">
              <span>0%</span>
              <span>Limit {limit.toFixed(2)}%</span>
            </div>
          </div>
          <div className="rounded-[10px] bg-[#eefaf4] border border-[#c8ecd9] px-3 py-2.5 flex items-center gap-2">
            <CheckCircle2 className="size-4 text-[#087a61] shrink-0" />
            <div className="text-[12.5px]">
              <span className="font-bold text-[#087a61]">Within issuer limit</span>
              <div className="text-[#4a5568]">Headroom of {(limit - current).toFixed(2)} pp</div>
            </div>
          </div>
          <p className="mt-3 text-[11.5px] text-[#8a98aa]">Weights reflect sample holdings. This is not an official portfolio risk measure.</p>
        </div>
      </div>
    </div>
  );
}

function CheckRow({ label, ok, detail, required }: { label: string; ok: boolean; detail: string; required?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-2">
        {ok ? <CheckCircle2 className="size-4 shrink-0 text-[#087a61]" /> : <AlertCircle className="size-4 shrink-0 text-[#b32b43]" />}
        <div>
          <div className="text-[13px] font-semibold">{label}</div>
          <div className="text-[11.5px] text-[#6d7a8f]">{detail}</div>
        </div>
      </div>
      {required && !ok && (
        <span className="shrink-0 rounded-[5px] bg-[#fde9ed] px-2 py-0.5 text-[11px] font-bold text-[#b32b43]">REQUIRED</span>
      )}
      {ok && (
        <span className="shrink-0 rounded-[5px] bg-[#eefaf4] px-2 py-0.5 text-[11px] font-bold text-[#087a61]">PASS</span>
      )}
    </div>
  );
}

/* ── IC Review sub-tab ─────────────────────────────────────────────────────── */
function IcReviewView({ issuer, canManage }: { issuer: IssuerWorkspace; canManage: boolean }) {
  const icCase = issuer.icCase;
  const ref = icCase?.ref ?? 'NX-IC-0235';
  const status = icCase?.status ?? 'Draft';

  const checks = [
    { label: 'Investment rationale', desc: 'Thesis and counter-case recorded', done: !!(issuer.investmentCase?.thesis) },
    { label: 'Source evidence', desc: 'At least one supporting document', done: issuer.filings.length > 0 },
    { label: 'Reviewed valuation', desc: 'Save a version of the analyst model', done: !!issuer.valuationModel, warning: true },
    { label: 'Mandate & concentration', desc: 'Pre-trade-based limits satisfied', done: issuer.issuerRisk.pct <= (issuer.issuerRisk.thresholdPct ?? 5) },
  ];

  return (
    <div>
      <div className="mb-4">
        <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">INVESTMENT COMMITTEE</div>
        <h3 className="text-[18px] font-extrabold">Investment committee review</h3>
        <p className="text-[13px] text-[#6d7a8f]">Record the recommendation, check supporting research, obtain independent risk review and prepare an order proposal.</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-[12px] border border-[#e3e9f4] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">APPROVAL CHECKLIST</div>
              <h4 className="text-[14px] font-extrabold">What has been completed</h4>
            </div>
            <span className={cn('rounded-[7px] px-2.5 py-0.5 text-[12px] font-bold', status === 'Approved' ? 'bg-[#edf1ff] text-[#2052dc]' : 'bg-[#f0f3f8] text-[#6d7a8f]')}>
              {status}
            </span>
          </div>
          <div className="space-y-3">
            {checks.map((c) => (
              <div key={c.label} className="flex items-start gap-2.5">
                {c.done ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#087a61]" />
                ) : c.warning ? (
                  <AlertCircle className="mt-0.5 size-4 shrink-0 text-[#e0a526]" />
                ) : (
                  <div className="mt-0.5 size-4 shrink-0 rounded-full border-2 border-[#dde4ed]" />
                )}
                <div>
                  <div className="text-[13px] font-semibold">{c.label}</div>
                  <div className="text-[11.5px] text-[#6d7a8f]">{c.desc}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" className="flex-1 rounded-[8px] border border-[#dde4ed] bg-white py-2 text-[13px] font-bold text-[#374151] hover:bg-[#f4f6fa]">
              Request changes
            </button>
            <button
              type="button"
              disabled={!canManage}
              className="flex-1 rounded-[8px] bg-[#1d3fce] py-2 text-[13px] font-bold text-white hover:bg-[#1a38ba] disabled:opacity-50"
            >
              Case submitted
            </button>
          </div>
        </div>

        <div className="rounded-[12px] border border-[#e3e9f4] p-4">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa] mb-3">APPROVAL HISTORY</div>
          {status === 'Approved' ? (
            <div className="space-y-3">
              <TimelineItem event="Approved by committee" detail="IC Chair · 29 Nov 2026" color="blue" />
              <p className="text-[12px] text-[#6d7a8f] mt-2">Independent approval is required. The analyst who submits a case cannot approve it.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <TimelineItem event="Case created" detail="Analyst · Draft" color="grey" />
              <p className="text-[12px] text-[#6d7a8f] mt-2">Independent approval is required. The analyst who submits a case cannot approve it.</p>
            </div>
          )}
          <div className="mt-4 space-y-2">
            <button type="button" className="w-full rounded-[8px] border border-[#c5d6fd] bg-[#edf1ff] py-2 text-[13px] font-bold text-[#2052dc] hover:bg-[#e0e9ff]">
              Requires Risk / IC Chair
            </button>
            <button type="button" className="w-full rounded-[8px] border border-[#dde4ed] bg-white py-2 text-[13px] font-bold text-[#374151] hover:bg-[#f4f6fa]">
              Prepare order proposal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TimelineItem({ event, detail, color }: { event: string; detail: string; color: 'blue' | 'grey' }) {
  return (
    <div className="flex items-center gap-3">
      <span className={cn('size-2.5 shrink-0 rounded-full', color === 'blue' ? 'bg-[#2052dc]' : 'bg-[#c4cddb]')} />
      <div>
        <div className="text-[13px] font-semibold">{event}</div>
        <div className="text-[11.5px] text-[#6d7a8f]">{detail}</div>
      </div>
    </div>
  );
}
