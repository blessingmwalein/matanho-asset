'use client';

import * as React from 'react';
import { CheckCircle2, AlertCircle, Circle, ChevronDown, ArrowRight, Plus, Send } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { IssuerWorkspace } from './types';

export function RightPanel({ issuer, canManage, onSelectPortfolio }: { issuer: IssuerWorkspace; canManage: boolean; onSelectPortfolio: () => void }) {
  return (
    <div className="space-y-4">
      <PortfolioExposurePanel issuer={issuer} onDrillDown={onSelectPortfolio} />
      <DecisionReadinessPanel issuer={issuer} onOpenWorkflow={onSelectPortfolio} />
      <ResearchAssistantPanel issuer={issuer} />
      <AlertsPanel issuer={issuer} canManage={canManage} />
    </div>
  );
}

/* ── Portfolio Exposure ────────────────────────────────────────────────────── */
function PortfolioExposurePanel({ issuer, onDrillDown }: { issuer: IssuerWorkspace; onDrillDown: () => void }) {
  const exp = issuer.portfolioExposure;
  const [portfolioName, setPortfolioName] = React.useState(exp?.portfolioName ?? 'Balanced Growth Fund');
  const current = exp?.currentWeightPct ?? issuer.issuerRisk.pct ?? 1.70;
  const target = exp?.targetWeightPct ?? current + 0.80;
  const limit = exp?.limitPct ?? issuer.issuerRisk.thresholdPct ?? 5.00;
  const delta = target - current;
  const withinLimit = target <= limit;

  const PORTFOLIOS = [
    'Balanced Growth Fund',
    'USD Equity Fund',
    'Pension Mandate 04',
  ];

  return (
    <div className="rounded-[14px] border border-[#e3e9f4] bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#8a98aa]">CONNECTED PORTFOLIO</div>
          <h3 className="mt-0.5 text-[14px] font-extrabold">Portfolio exposure</h3>
        </div>
        <button
          type="button"
          title="Open portfolio view"
          onClick={onDrillDown}
          className="size-7 flex items-center justify-center rounded-[7px] border border-[#dde4ed] text-[#8a98aa] hover:bg-[#f4f6fa] hover:text-[#374151] transition-colors"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 3H6a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3V6a3 3 0 0 0-3-3Z"/><path d="M9 9h6M9 12h6M9 15h4"/>
          </svg>
        </button>
      </div>

      {/* Portfolio selector */}
      <div className="mb-3">
        <div className="text-[11.5px] font-bold text-[#4a5568] mb-1">Portfolio</div>
        <div className="relative">
          <select
            value={portfolioName}
            onChange={(e) => setPortfolioName(e.target.value)}
            className="h-[36px] w-full appearance-none rounded-[8px] border border-[#dde4ed] bg-[#f7f9fc] pl-3 pr-8 text-[13px] font-bold outline-none focus-visible:border-[#2052dc]"
          >
            {PORTFOLIOS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 size-3.5 text-[#8a98aa]" />
        </div>
      </div>

      {/* Current / post-trade */}
      <div className="grid grid-cols-2 gap-3 mb-3">
        <div className="rounded-[10px] bg-[#f4f7ff] px-3 py-2.5">
          <div className="text-[10px] font-bold text-[#8a98aa] uppercase">Current position</div>
          <div className="num text-[20px] font-extrabold mt-1">{current.toFixed(2)}%</div>
        </div>
        <div className="rounded-[10px] bg-[#f4f7ff] px-3 py-2.5">
          <div className="text-[10px] font-bold text-[#8a98aa] uppercase">Post-trade position</div>
          <div className="num text-[20px] font-extrabold mt-1">{target.toFixed(2)}%</div>
        </div>
      </div>

      {/* Limit bar */}
      <div className="mb-1">
        <div className="relative h-2.5 rounded-full bg-[#edf1f7] overflow-visible">
          <div className="absolute inset-y-0 left-0 rounded-full bg-[#2052dc]" style={{ width: `${Math.min(100, (current / limit) * 100)}%` }} />
          <div
            className="absolute top-1/2 -translate-y-1/2 h-[14px] w-0.5 bg-[#f0a500] rounded-full"
            style={{ left: `${Math.min(100, (target / limit) * 100)}%` }}
            title={`Target: ${target.toFixed(2)}%`}
          />
        </div>
        <div className="mt-1 flex justify-between text-[10.5px] text-[#8a98aa]">
          <span>0%</span>
          <span>{limit.toFixed(2)}% issuer limit</span>
        </div>
      </div>

      {/* Proposed change */}
      <div className="mb-3 mt-2">
        <div className="flex items-center justify-between text-[12px]">
          <span className="text-[#4a5568]">Proposed change</span>
          <span className={cn('num font-extrabold', delta >= 0 ? 'text-[#2052dc]' : 'text-[#b32b43]')}>
            {delta >= 0 ? '+' : ''}{delta.toFixed(2)} pp
          </span>
        </div>
        <input
          type="range"
          min="-3"
          max="5"
          step="0.1"
          defaultValue={delta.toFixed(1)}
          className="mt-1.5 w-full accent-[#2052dc]"
          aria-label="Proposed position change in percentage points"
        />
      </div>

      {/* Pre-trade result */}
      <div className={cn('mb-3 flex items-center gap-2 rounded-[10px] border px-3 py-2.5', withinLimit ? 'border-[#c8ecd9] bg-[#eefaf4]' : 'border-[#f2cad0] bg-[#fff8f8]')}>
        {withinLimit
          ? <CheckCircle2 className="size-4 text-[#087a61] shrink-0" />
          : <AlertCircle className="size-4 text-[#b32b43] shrink-0" />}
        <div>
          <div className={cn('text-[13px] font-extrabold', withinLimit ? 'text-[#087a61]' : 'text-[#b32b43]')}>
            {withinLimit ? 'Within issuer limit' : 'Limit may be breached'}
          </div>
          <div className="text-[11.5px] text-[#4a5568]">
            {withinLimit
              ? `${(limit - current).toFixed(2)} percentage points of headroom remain.`
              : `Target ${target.toFixed(2)}% exceeds limit ${limit.toFixed(2)}%.`}
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onDrillDown}
        className="flex w-full items-center justify-between text-[12.5px] font-bold text-[#2052dc] hover:underline"
      >
        See exposure &amp; liquidity <ArrowRight className="size-3.5" />
      </button>
    </div>
  );
}

/* ── Decision Readiness ────────────────────────────────────────────────────── */
function DecisionReadinessPanel({ issuer, onOpenWorkflow }: { issuer: IssuerWorkspace; onOpenWorkflow: () => void }) {
  const checks = [
    {
      label: 'Investment rationale',
      desc: 'Thesis and counter-case recorded',
      done: !!(issuer.investmentCase?.thesis),
      warning: false,
    },
    {
      label: 'Source evidence',
      desc: 'At least one supporting document',
      done: issuer.filings.length > 0,
      warning: false,
    },
    {
      label: 'Reviewed valuation',
      desc: 'Valid version of the analyst model',
      done: !!issuer.valuationModel,
      warning: !issuer.valuationModel,
    },
    {
      label: 'Mandate & concentration',
      desc: 'Pre-trade-based limits satisfied',
      done: issuer.issuerRisk.pct <= (issuer.issuerRisk.thresholdPct ?? 5),
      warning: false,
    },
  ];

  const doneCount = checks.filter((c) => c.done).length;
  const total = checks.length;

  return (
    <div className="rounded-[14px] border border-[#e3e9f4] bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#8a98aa]">DECISION READINESS</div>
          <h3 className="mt-0.5 text-[14px] font-extrabold">Ready for committee?</h3>
        </div>
        <span className="text-[13px] font-extrabold text-[#2052dc]">{doneCount} of {total}</span>
      </div>

      <div className="space-y-2.5">
        {checks.map((c) => (
          <div key={c.label} className="flex items-start gap-2.5">
            {c.done ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#087a61]" />
            ) : c.warning ? (
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-[#e0a526]" />
            ) : (
              <Circle className="mt-0.5 size-4 shrink-0 text-[#c4cddb]" />
            )}
            <div>
              <div className="text-[13px] font-semibold">{c.label}</div>
              <div className="text-[11.5px] text-[#6d7a8f]">{c.desc}</div>
            </div>
          </div>
        ))}
      </div>

      <button type="button" onClick={onOpenWorkflow} className="mt-3 flex w-full items-center justify-between text-[12.5px] font-bold text-[#2052dc] hover:underline">
        Open approval workflow <ArrowRight className="size-3.5" />
      </button>
    </div>
  );
}

/* ── Research Assistant ────────────────────────────────────────────────────── */
function ResearchAssistantPanel({ issuer }: { issuer: IssuerWorkspace }) {
  const [query, setQuery] = React.useState('');
  const [response, setResponse] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const QUICK = [
    { label: 'Summarise thesis', prompt: 'Summarise the investment thesis for this security.' },
    { label: 'Portfolio risks', prompt: 'What are the main portfolio risks from holding this security?' },
    { label: 'Valuation assumptions', prompt: 'Explain the key valuation assumptions.' },
  ];

  const handleAsk = async (q: string) => {
    if (!q.trim()) return;
    setLoading(true);
    // Simulate a guided response (no live AI in demo)
    await new Promise((r) => setTimeout(r, 600));
    setResponse(
      `In this demo, answers use the sample information shown here. Live research sources are not connected. Query: "${q}". For ${issuer.name} (${issuer.ticker}), the analyst model indicates a target of ${issuer.valuationModel ? 'US$ ' + Number(issuer.valuationModel.targetPrice).toFixed(3) : 'not set'} with conviction ${issuer.investmentCase?.conviction ?? issuer.valuationModel?.conviction ?? 'not rated'}.`
    );
    setLoading(false);
    setQuery('');
  };

  return (
    <div className="rounded-[14px] border border-[#e3e9f4] bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#8a98aa]">RESEARCH ASSISTANT</div>
          <h3 className="mt-0.5 text-[14px] font-extrabold">Research assistant</h3>
        </div>
        <span className="rounded-[5px] bg-[#edf1ff] px-2 py-0.5 text-[10px] font-extrabold text-[#2052dc] uppercase tracking-wide">GUIDED</span>
      </div>

      <p className="mb-3 text-[12.5px] text-[#6d7a8f]">Ask about this security, its valuation or the portfolio holding.</p>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {QUICK.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => handleAsk(q.prompt)}
            className="rounded-[6px] border border-[#dde4ed] bg-[#f7f9fc] px-2.5 py-1 text-[11.5px] font-bold text-[#374151] hover:bg-[#edf1ff] hover:border-[#c5d6fd] hover:text-[#2052dc] transition-colors"
          >
            {q.label}
          </button>
        ))}
      </div>

      {/* Response */}
      <div className="mb-3 min-h-[60px] rounded-[10px] bg-[#f7f9fc] p-3 text-[12.5px]">
        <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#2052dc] mb-1">NEXUS</div>
        <p className="text-[#4a5568] leading-relaxed">
          {loading ? 'Thinking…' : response ?? 'In this demo, answers use the sample information shown here. Live research sources are not connected.'}
        </p>
      </div>

      <div className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleAsk(query); }}
          placeholder="Ask a research question"
          className="flex-1 h-[36px] rounded-[8px] border border-[#dde4ed] bg-white px-3 text-[13px] outline-none focus-visible:border-primary focus-visible:ring-[2px] focus-visible:ring-primary/15"
        />
        <button
          type="button"
          onClick={() => handleAsk(query)}
          disabled={!query.trim() || loading}
          className="size-9 flex items-center justify-center rounded-[8px] bg-[#1d3fce] text-white disabled:opacity-50 hover:bg-[#1a38ba]"
        >
          <Send className="size-4" />
        </button>
      </div>
    </div>
  );
}

/* ── Alerts ────────────────────────────────────────────────────────────────── */
function AlertsPanel({ issuer, canManage }: { issuer: IssuerWorkspace; canManage: boolean }) {
  const [alerts, setAlerts] = React.useState<Array<{ title: string; date: string }>>(
    (issuer.recentActivity ?? [])
      .filter((a) => a.kind === 'case' || a.kind === 'model')
      .map((a) => ({ title: a.title, date: a.date }))
  );
  const [adding, setAdding] = React.useState(false);
  const [newAlert, setNewAlert] = React.useState('');

  const handleAdd = () => {
    if (!newAlert.trim()) return;
    setAlerts((prev) => [{ title: newAlert.trim(), date: new Date().toISOString().slice(0, 10) }, ...prev]);
    setNewAlert('');
    setAdding(false);
  };

  return (
    <div className="rounded-[14px] border border-[#e3e9f4] bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#8a98aa]">ALERTS</div>
          <h3 className="mt-0.5 text-[14px] font-extrabold">Research alerts</h3>
        </div>
        <button
          type="button"
          title="Add alert"
          onClick={() => setAdding((v) => !v)}
          className="size-7 flex items-center justify-center rounded-[7px] border border-[#dde4ed] text-[#8a98aa] hover:bg-[#f4f6fa] hover:text-[#374151] transition-colors"
        >
          <Plus className="size-4" />
        </button>
      </div>

      {adding && (
        <div className="mb-3 flex gap-2">
          <input
            autoFocus
            value={newAlert}
            onChange={(e) => setNewAlert(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleAdd(); if (e.key === 'Escape') setAdding(false); }}
            placeholder="Alert description…"
            className="flex-1 h-[34px] rounded-[7px] border border-[#dde4ed] bg-white px-2.5 text-[12.5px] outline-none focus-visible:border-[#2052dc]"
          />
          <button
            type="button"
            onClick={handleAdd}
            className="h-[34px] rounded-[7px] bg-[#2052dc] px-3 text-[12px] font-bold text-white hover:bg-[#1a44c0]"
          >
            Add
          </button>
        </div>
      )}

      {alerts.length === 0 ? (
        <p className="text-[12.5px] text-[#8a98aa]">
          No alerts for this security. Create one using +
        </p>
      ) : (
        <div className="space-y-2">
          {alerts.slice(0, 4).map((a, i) => (
            <div key={i} className="rounded-[8px] border border-[#e3e9f4] px-3 py-2.5 text-[12.5px]">
              <div className="font-semibold">{a.title}</div>
              <div className="mt-0.5 text-[11.5px] text-[#6d7a8f]">{a.date}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
