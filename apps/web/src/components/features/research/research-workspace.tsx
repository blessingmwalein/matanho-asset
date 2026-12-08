'use client';

import * as React from 'react';
import { Search, Download, Plus, Star, Shield, Copy, Layers, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { formatPercent, initials, P } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { OverviewTab } from './overview-tab';
import { FinancialsTab } from './financials-tab';
import { FilingsTab } from './filings-tab';
import { ValuationTab } from './valuation-tab';
import { NotesTab } from './notes-tab';
import { ImportFilingDialog } from './import-filing-dialog';
import { IcPackWorkspace } from './ic-pack-workspace';
import { ResearchDecisionsTab } from './research-decisions-tab';
import { InvestmentLabTab } from './investment-lab-tab';
import { IcDecisionTab } from './ic-decision-tab';
import { RightPanel } from './right-panel';
import { NewInvestmentCaseDialog } from './new-investment-case-dialog';
import { RECOMMENDATION_LABELS, priceDecimals, type CoverageRow, type IssuerWorkspace, type ResearchSummary } from './types';

const TILES = ['#e8efff', '#efeaff', '#e2f6f8', '#fff1dc', '#e6f5ee', '#fde9ed'];
const TILE_TEXT = ['#2052dc', '#5b3fd6', '#08758a', '#8c5a0b', '#087a61', '#b32b43'];
const tileIdx = (t: string) => [...t].reduce((a, c) => a + c.charCodeAt(0), 0) % TILES.length;
const EXCHANGES = ['ALL', 'ZSE', 'VFEX', 'Credit'] as const;

export type MainTab = 'overview' | 'financials' | 'valuation' | 'intelligence' | 'lab' | 'evidence' | 'notes' | 'decision';

const TABS: ReadonlyArray<{ key: MainTab; label: string; badge?: string }> = [
  { key: 'overview',     label: 'Overview' },
  { key: 'financials',   label: 'Financials' },
  { key: 'valuation',    label: 'Valuation' },
  { key: 'intelligence', label: 'Research & decisions' },
  { key: 'lab',          label: 'Investment lab', badge: 'NEW' },
  { key: 'evidence',     label: 'Evidence' },
  { key: 'notes',        label: 'Analyst notes' },
  { key: 'decision',     label: 'IC decision' },
];

function RecommendationBadge({ value }: { value: string | null }) {
  if (!value) return null;
  const label = RECOMMENDATION_LABELS[value] ?? value;
  const isPositive = value === 'BUY' || value === 'ACCUMULATE';
  return (
    <span className={cn(
      'inline-flex items-center rounded-[6px] px-2.5 py-1 text-[13px] font-extrabold uppercase tracking-wide',
      isPositive ? 'bg-[#e4f8ed] text-[#087a61]'
        : value === 'HOLD'   ? 'bg-[#edf3ff] text-[#2052dc]'
        : value === 'REVIEW' ? 'bg-[#fff4e0] text-[#8c5a0b]'
        : 'bg-[#fde9ed] text-[#b32b43]'
    )}>
      {label}
    </span>
  );
}

export function ResearchWorkspace() {
  const can      = useCan();
  const canManage = can(P.RESEARCH_MANAGE);
  const qc       = useQueryClient();

  const [exchange,    setExchange]    = React.useState<(typeof EXCHANGES)[number]>('ALL');
  const [q,           setQ]           = React.useState('');
  const [selected,    setSelected]    = React.useState<string | null>(null);
  const [tab,         setTab]         = React.useState<MainTab>('overview');
  const [importOpen,  setImportOpen]  = React.useState(false);
  const [icPackOpen,  setIcPackOpen]  = React.useState(false);
  const [newCaseOpen, setNewCaseOpen] = React.useState(false);
  const [watchlist,   setWatchlist]   = React.useState<Set<string>>(new Set());
  const [focusMode,   setFocusMode]   = React.useState(false);

  const apiExchange = exchange === 'Credit' ? 'ALL' : exchange;

  const summary = useQuery({
    queryKey: ['research', 'summary'],
    queryFn: () => api<ResearchSummary>('/research/summary'),
    staleTime: 30_000,
  });
  const coverage = useQuery({
    queryKey: ['research', 'coverage', apiExchange, q],
    queryFn: () => api<CoverageRow[]>('/research/coverage', { query: { exchange: apiExchange, q: q || undefined } }),
    placeholderData: (p) => p,
  });

  React.useEffect(() => {
    if (!selected && coverage.data?.length) setSelected(coverage.data[0]!.id);
  }, [coverage.data, selected]);

  const issuer = useQuery({
    queryKey: ['research', 'issuer', selected],
    queryFn:  () => api<IssuerWorkspace>(`/research/issuers/${selected}`),
    enabled:  !!selected,
  });

  const toggleWatch = (id: string) =>
    setWatchlist((w) => {
      const n = new Set(w);
      if (n.has(id)) { n.delete(id); toast.message('Removed from watchlist'); }
      else { n.add(id); toast.success('Added to watchlist'); }
      return n;
    });

  const handleFocusView = () => setFocusMode((v) => !v);

  const handleRiskLens = () => {
    setTab('lab');
    toast.message('Risk lens — opened Investment lab › Stress & sizing');
  };

  const handleCopySummary = () => {
    if (!issuer.data) return;
    const d = issuer.data;
    const target    = d.valuationModel ? Number(d.valuationModel.targetPrice).toFixed(3) : '—';
    const upside    = d.investmentCase?.upsidePct != null
      ? `${d.investmentCase.upsidePct >= 0 ? '+' : ''}${d.investmentCase.upsidePct.toFixed(1)}%` : '—';
    const conviction = d.investmentCase?.conviction ?? d.valuationModel?.conviction ?? '—';
    const text = [
      `${d.name} (${d.ticker}) · ${d.recommendation ?? 'No rating'}`,
      `Fair value: ${d.currency} ${target}  |  Upside: ${upside}  |  Conviction: ${conviction}`,
      `Sector: ${d.sector ?? '—'}  |  Exchange: ${d.exchange ?? '—'}`,
      `Portfolio weight: ${d.portfolioExposure?.currentWeightPct.toFixed(2) ?? d.issuerRisk.pct.toFixed(2)}% — ${d.portfolioExposure?.portfolioName ?? 'Balanced Growth Fund'}`,
      `Thesis: ${d.investmentCase?.thesis ?? 'No thesis captured yet'}`,
    ].join('\n');
    navigator.clipboard.writeText(text).then(
      () => toast.success('Summary copied to clipboard'),
      () => toast.error('Could not access clipboard'),
    );
  };

  const handleExportBrief = () => {
    if (!issuer.data) { toast.error('Select a security first'); return; }
    const d = issuer.data;
    const rows = [
      ['Field', 'Value'],
      ['Security', d.name],
      ['Ticker', d.ticker],
      ['Exchange', d.exchange ?? '—'],
      ['Sector', d.sector ?? '—'],
      ['Recommendation', d.recommendation ?? '—'],
      ['Fair value', d.valuationModel ? `${d.currency} ${Number(d.valuationModel.targetPrice).toFixed(3)}` : '—'],
      ['Upside', d.investmentCase?.upsidePct != null ? `${d.investmentCase.upsidePct.toFixed(1)}%` : '—'],
      ['Conviction', d.investmentCase?.conviction ?? d.valuationModel?.conviction ?? '—'],
      ['Portfolio weight', `${d.portfolioExposure?.currentWeightPct.toFixed(2) ?? d.issuerRisk.pct.toFixed(2)}%`],
      ['Thesis', d.investmentCase?.thesis ?? ''],
    ];
    const csv  = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url;
    a.download = `nexus-ic-brief-${d.ticker}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`IC brief exported for ${d.name}`);
  };

  const handleResetDemo = () => {
    void qc.invalidateQueries();
    toast.message('Demo data refreshed');
  };

  const displayedRows = React.useMemo(() => {
    if (!coverage.data) return [];
    if (exchange === 'Credit') return coverage.data.filter((r) => !['ZSE', 'VFEX'].includes(r.exchange ?? ''));
    return coverage.data;
  }, [coverage.data, exchange]);

  const isWatching = watchlist.has(selected ?? '');

  return (
    <div className="flex min-h-0 flex-col">

      {/* ── Page header ──────────────────────────────────────────────────────── */}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          {/* eyebrow — same os-eyebrow style used on dashboard */}
          <div className="os-eyebrow mb-1.5">
            COMPANY RESEARCH · VALUATION · PORTFOLIO IMPACT
          </div>
          <h1 className="text-[30px] font-extrabold leading-[1.1] tracking-[-0.03em] text-black">
            Research &amp; Investment Committee
            <span className="ml-2 inline-flex items-center rounded-[7px] bg-[#1a2744] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-widest text-white align-middle">
              PRO
            </span>
          </h1>
          <p className="mt-2 text-[14.5px] leading-relaxed text-[#5a677c]">
            Find a company, review the numbers and build an investment recommendation.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleExportBrief}
            className="inline-flex h-[42px] items-center gap-2 rounded-[10px] border border-[#dde4ed] bg-white px-5 text-[14px] font-bold text-[#374151] transition-colors hover:bg-[#f4f6fa]"
          >
            <Download className="size-[18px]" /> Export IC brief
          </button>
          <button
            type="button"
            onClick={() => setNewCaseOpen(true)}
            className="inline-flex h-[42px] items-center gap-2 rounded-[10px] bg-[#1d3fce] px-5 text-[14px] font-bold text-white transition-colors hover:bg-[#1a38ba]"
          >
            <Plus className="size-[18px]" /> New investment case
          </button>
        </div>
      </div>

      {/* ── Stats banner ─────────────────────────────────────────────────────── */}
      <div className="mb-5 os-card px-6 py-4">
        <div className="flex flex-wrap items-center gap-x-10 gap-y-3">
          <SampleDataBanner loading={summary.isLoading} />
          <div className="ml-auto flex flex-wrap items-center gap-x-10 gap-y-3">
            <StatBlock
              label="Securities covered"
              value={summary.data ? `${summary.data.securitiesCovered ?? summary.data.coverage?.universe ?? 0} instruments` : '—'}
              sub="ZSE, VFEX and debt"
            />
            <StatBlock
              label="Portfolios"
              value={summary.data ? `${summary.data.portfolioCount ?? 3} portfolios` : '—'}
              sub="Sample holdings"
            />
            <StatBlock
              label="Sources to check"
              value={summary.data ? `${summary.data.sourcesToCheck ?? 2} items` : '—'}
              sub="Review pending"
            />
            <StatBlock
              label="IC cases"
              value={summary.data ? `${summary.data.icQueue} cases` : '—'}
              sub="In review"
            />
          </div>
        </div>
      </div>

      {/* ── 3-column grid ────────────────────────────────────────────────────── */}
      {/* Right rail auto-collapses on Research & decisions and Investment lab tabs */}
      <div className={cn(
        'grid gap-5 xl:items-start',
        focusMode
          ? 'xl:grid-cols-[minmax(0,1fr)]'
          : (['intelligence', 'lab'] as MainTab[]).includes(tab)
            ? 'xl:grid-cols-[300px_minmax(0,1fr)]'
            : 'xl:grid-cols-[300px_minmax(0,1fr)_300px]'
      )}>

        {/* ════ Left rail: Securities followed ════ */}
        {!focusMode && (
          <div className="os-card overflow-hidden">

            <div className="px-5 pt-5 pb-0">
              <div className="os-eyebrow">COVERAGE</div>
              <div className="mt-1 flex items-center justify-between">
                <h2 className="text-[18px] font-extrabold">Securities followed</h2>
                <button
                  type="button"
                  className="size-8 flex items-center justify-center rounded-[8px] text-[#8a98aa] hover:bg-[#f4f6fa]"
                  title="Filter universe"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 6h16M7 12h10M10 18h4"/>
                  </svg>
                </button>
              </div>

              {/* Search */}
              <div className="relative mt-3">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#8a98aa]" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Name or ticker"
                  aria-label="Search issuer or ticker"
                  className="h-[40px] w-full rounded-[8px] border border-[#dde4ed] bg-white pl-9 pr-3 text-[14px] outline-none placeholder:text-[#9ba8bb] focus-visible:border-[#2052dc] focus-visible:ring-[2px] focus-visible:ring-[#2052dc]/15"
                />
              </div>

              {/* Exchange filter chips */}
              <div className="mt-3 flex gap-1.5 flex-wrap">
                {EXCHANGES.map((e) => (
                  <button
                    key={e}
                    type="button"
                    onClick={() => setExchange(e)}
                    className={cn(
                      'h-[30px] rounded-[7px] border px-3 text-[13px] font-bold transition-colors',
                      exchange === e
                        ? 'border-[#1a2744] bg-[#1a2744] text-white'
                        : 'border-[#dde4ed] bg-white text-[#4a5568] hover:bg-[#f4f6fa]'
                    )}
                  >
                    {e === 'Credit' ? 'FI' : e}
                  </button>
                ))}
                <button
                  type="button"
                  title="Watchlist"
                  className="ml-auto h-[30px] w-[30px] flex items-center justify-center rounded-[7px] border border-[#dde4ed] bg-white text-[#8a98aa] hover:bg-[#f4f6fa]"
                >
                  <Star className="size-3.5" />
                </button>
              </div>
            </div>

            {/* Security rows */}
            <div className="mt-3 max-h-[560px] overflow-y-auto nx-scroll pb-2 px-2.5" id="universeList">
              {coverage.isLoading ? (
                <div className="space-y-2 p-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="h-[70px] w-full" />
                  ))}
                </div>
              ) : coverage.error ? (
                <ErrorState message={(coverage.error as Error).message} onRetry={() => coverage.refetch()} />
              ) : !displayedRows.length ? (
                <EmptyState title="No issuers match" description="Try a different ticker, name or exchange." className="py-10" />
              ) : (
                displayedRows.map((row) => {
                  const t      = tileIdx(row.ticker);
                  const active = row.id === selected;
                  const pct    = row.dayChangePct;
                  const up     = pct !== null && pct >= 0;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => { setSelected(row.id); setTab('overview'); }}
                      className={cn(
                        'grid w-full grid-cols-[42px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-[10px] border px-3 py-3 text-left outline-none transition-colors',
                        active ? 'border-[#c5d6fd] bg-[#f4f7ff]' : 'border-transparent hover:bg-[#f7f9fc]'
                      )}
                    >
                      {/* Avatar */}
                      <span
                        className="grid size-[42px] shrink-0 place-items-center rounded-[10px] text-[13px] font-extrabold"
                        style={{ background: TILES[t], color: TILE_TEXT[t] }}
                      >
                        {initials(row.name).slice(0, 2)}
                      </span>

                      {/* Name + meta */}
                      <span className="min-w-0">
                        <span className="block text-[14.5px] font-extrabold leading-tight truncate">{row.name}</span>
                        <span className="mt-0.5 block text-[13px] leading-snug text-[#6d7a8f] truncate">
                          {row.ticker} · {row.exchange ?? 'OTC'}
                        </span>
                      </span>

                      {/* Price + change */}
                      <span className="text-right shrink-0">
                        <span className="block text-[14px] font-extrabold num">
                          {Number(row.lastPrice).toFixed(priceDecimals(row.lastPrice))}
                        </span>
                        {pct !== null && (
                          <span className={cn('block text-[12.5px] font-bold num', up ? 'text-[#087a61]' : 'text-[#b32b43]')}>
                            {up ? '+' : ''}{pct.toFixed(2)}%
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="border-t border-[#eceff4] px-5 py-3.5">
              <p className="text-[12.5px] text-[#9ba8bb] leading-snug">
                ● Quotes and dates are demonstration values
              </p>
              <button
                type="button"
                onClick={() => setNewCaseOpen(true)}
                className="mt-1.5 text-[13px] font-bold text-[#2052dc] hover:underline"
              >
                + Add to research coverage
              </button>
            </div>
          </div>
        )}

        {/* ════ Centre: Security workspace ════ */}
        <div className="os-card overflow-hidden min-w-0">
          {!issuer.data ? (
            <div className="grid h-[420px] place-items-center text-[14px] text-[#8a98aa]">
              {issuer.isLoading || coverage.isLoading ? 'Loading…' : 'Select a security to begin.'}
            </div>
          ) : issuer.error ? (
            <ErrorState message={(issuer.error as Error).message} onRetry={() => issuer.refetch()} />
          ) : (
            <>
              {/* ── Security header ── */}
              <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 border-b border-[#eceff4]">
                <div className="flex items-center gap-4 min-w-0">
                  <span
                    className="grid size-[52px] shrink-0 place-items-center rounded-[13px] text-[16px] font-extrabold"
                    style={{ background: TILES[tileIdx(issuer.data.ticker)], color: TILE_TEXT[tileIdx(issuer.data.ticker)] }}
                  >
                    {initials(issuer.data.name).slice(0, 2)}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-[22px] font-extrabold tracking-[-0.025em]">{issuer.data.name}</h2>
                      <RecommendationBadge value={issuer.data.recommendation} />
                    </div>
                    <div className="mt-0.5 text-[14px] text-[#6d7a8f]">
                      {issuer.data.ticker} · {issuer.data.exchange ?? 'OTC'} · {issuer.data.sector ?? 'Consumer services'}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[28px] font-extrabold num tracking-[-0.025em]">
                    {issuer.data.price.last.toFixed(priceDecimals(issuer.data.price.last))}
                  </div>
                  {issuer.data.price.changePct !== null && (
                    <div className={cn('num text-[14px] font-semibold', issuer.data.price.changePct >= 0 ? 'text-[#087a61]' : 'text-[#b32b43]')}>
                      {issuer.data.price.changePct >= 0 ? '+' : ''}{issuer.data.price.changePct.toFixed(2)}%
                    </div>
                  )}
                  <div className="text-[12.5px] text-[#8a98aa]">Sample quote · {issuer.data.currency} / share</div>
                </div>
              </div>

              {/* ── Status pills + action row ── */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-6 py-3 border-b border-[#eceff4]">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill green>● Covered</Pill>
                  <Pill>Analyst model · sample</Pill>
                  <Pill>Source: demo data</Pill>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/* Instrument picker */}
                  <label className="flex items-center gap-2 h-[34px] rounded-[8px] border border-[#dde4ed] bg-white px-3 text-[13px] font-bold text-[#374151] cursor-pointer hover:bg-[#f4f6fa]">
                    <span className="text-[11.5px] font-bold text-[#8a98aa]">Instrument</span>
                    <select
                      value={selected ?? ''}
                      onChange={(e) => { setSelected(e.target.value); setTab('overview'); }}
                      className="bg-transparent outline-none text-[14px] font-bold cursor-pointer"
                    >
                      {(coverage.data ?? []).map((r) => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                    <ChevronDown className="size-3.5 text-[#8a98aa]" />
                  </label>

                  <ActionPill
                    icon={focusMode ? <EyeOff className="size-3.5" /> : <Layers className="size-3.5" />}
                    label="Focus view"
                    active={focusMode}
                    onClick={handleFocusView}
                  />
                  <ActionPill
                    icon={<Star className={cn('size-3.5', isWatching ? 'fill-[#f0a500] text-[#f0a500]' : '')} />}
                    label="Watching"
                    active={isWatching}
                    onClick={() => toggleWatch(selected ?? '')}
                  />
                  <ActionPill
                    icon={<Shield className="size-3.5" />}
                    label="Risk lens"
                    onClick={handleRiskLens}
                  />
                  <ActionPill
                    icon={<Copy className="size-3.5" />}
                    label="Copy summary"
                    onClick={handleCopySummary}
                  />
                </div>
              </div>

              {/* ── Key metrics row ── */}
              <div className="grid grid-cols-4 divide-x divide-[#eceff4] border-b border-[#eceff4]">
                <MetricCell
                  label="Internal fair value"
                  value={issuer.data.valuationModel
                    ? `US$ ${Number(issuer.data.valuationModel.targetPrice).toFixed(3)}`
                    : '—'}
                  sub="Analyst model"
                />
                <MetricCell
                  label="Return to fair value"
                  value={issuer.data.investmentCase?.upsidePct != null
                    ? formatPercent(issuer.data.investmentCase.upsidePct, 1, { signed: true })
                    : (issuer.data.valuationModel ? '+0.0%' : '—')}
                  sub="Before dividends"
                  positive={!!(issuer.data.investmentCase?.upsidePct && issuer.data.investmentCase.upsidePct > 0)}
                />
                <MetricCell
                  label="Conviction"
                  value={issuer.data.investmentCase?.conviction ?? issuer.data.valuationModel?.conviction ?? '—'}
                  sub="Research assessment"
                />
                <MetricCell
                  label="Current weight"
                  value={issuer.data.portfolioExposure
                    ? `${issuer.data.portfolioExposure.currentWeightPct.toFixed(2)}%`
                    : (issuer.data.issuerRisk.pct ? `${issuer.data.issuerRisk.pct.toFixed(2)}%` : '—')}
                  sub={issuer.data.portfolioExposure?.portfolioName ?? 'Balanced Growth Fund'}
                />
              </div>

              {/* ── Tab navigation ── */}
              <div className="overflow-x-auto border-b border-[#eceff4]">
                <div className="flex min-w-max px-6">
                  {TABS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setTab(t.key)}
                      className={cn(
                        'relative mr-1 flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-4 text-[14px] font-bold transition-colors whitespace-nowrap',
                        tab === t.key
                          ? 'border-[#2052dc] text-[#2052dc]'
                          : 'border-transparent text-[#4a5568] hover:text-[#1a2744]'
                      )}
                    >
                      {t.key === 'lab' && <span className="text-[#6d7a8f]">⚗</span>}
                      {t.label}
                      {t.badge && (
                        <span className="rounded-[4px] bg-[#2052dc] px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                          {t.badge}
                        </span>
                      )}
                      {t.key === 'evidence' && issuer.data.filings.length > 0 && (
                        <span className="rounded-full bg-[#edf1fa] px-1.5 text-[12px] font-bold text-[#4a5568]">
                          {issuer.data.filings.length}
                        </span>
                      )}
                      {t.key === 'decision'
                        && issuer.data.icCase?.status
                        && issuer.data.icCase.status !== 'Draft' && (
                        <span className="size-2 rounded-full bg-[#2052dc]" />
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {/* ── Tab body ── */}
              <div className="p-6">
                {tab === 'overview'      && <OverviewTab issuer={issuer.data} onOpenTab={(t) => setTab(t as MainTab)} canManage={canManage} />}
                {tab === 'financials'    && <FinancialsTab issuer={issuer.data} />}
                {tab === 'evidence'      && <FilingsTab issuer={issuer.data} canManage={canManage} />}
                {tab === 'valuation'     && <ValuationTab issuer={issuer.data} canManage={canManage} />}
                {tab === 'notes'         && <NotesTab issuer={issuer.data} canManage={canManage} />}
                {tab === 'intelligence'  && <ResearchDecisionsTab issuer={issuer.data} canManage={canManage} onOpenTab={(t) => setTab(t as MainTab)} />}
                {tab === 'lab'           && <InvestmentLabTab issuer={issuer.data} canManage={canManage} />}
                {tab === 'decision'      && <IcDecisionTab issuer={issuer.data} canManage={canManage} />}
              </div>
            </>
          )}
        </div>

        {/* ════ Right panel — auto-hidden on Research & decisions and Investment lab tabs ════ */}
        {!focusMode && !(['intelligence', 'lab'] as MainTab[]).includes(tab) && (
          <div className="hidden xl:block space-y-5">
            {issuer.data ? (
              <RightPanel
                issuer={issuer.data}
                onSelectPortfolio={() => setTab('intelligence')}
                canManage={canManage}
              />
            ) : (
              <div className="os-card p-6 text-[14px] text-[#8a98aa]">
                Select a security to see portfolio exposure and decision readiness.
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Footer ── */}
      <div className="mt-6 border-t border-[#eceff4] py-3.5 text-center text-[13px] text-[#8a98aa]">
        <span className="font-bold">matanho nexus</span> · Research preview · Prices, holdings and documents shown are sample data.{' '}
        <button type="button" onClick={handleResetDemo} className="font-semibold text-[#2052dc] hover:underline">
          Reset demo data
        </button>
      </div>

      <ImportFilingDialog open={importOpen} onOpenChange={setImportOpen} securityId={selected} />
      <IcPackWorkspace open={icPackOpen} onOpenChange={setIcPackOpen} />
      <NewInvestmentCaseDialog
        open={newCaseOpen}
        onOpenChange={setNewCaseOpen}
        issuer={issuer.data ?? null}
        onCreated={() => { setTab('intelligence'); }}
      />
    </div>
  );
}

/* ── Sub-components ──────────────────────────────────────────────────────── */

function SampleDataBanner({ loading }: { loading: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span className="inline-flex size-8 items-center justify-center rounded-full bg-[#fff4e0] text-[16px]">⚠</span>
      <div>
        <div className="text-[14.5px] font-extrabold">{loading ? 'Loading…' : 'Sample data loaded'}</div>
        <div className="text-[13px] text-[#8a98aa]">No live market-data connection</div>
      </div>
    </div>
  );
}

function StatBlock({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <div className="os-label leading-snug">{label}</div>
      <div className="num text-[18px] font-extrabold mt-1">{value}</div>
      <div className="text-[13px] text-[#8a98aa]">{sub}</div>
    </div>
  );
}

function MetricCell({ label, value, sub, positive }: { label: string; value: string; sub?: string; positive?: boolean }) {
  return (
    <div className="px-5 py-4">
      <div className="os-label leading-snug">{label}</div>
      <div className={cn('num mt-2 text-[20px] font-extrabold tracking-[-0.02em]', positive && 'text-[#087a61]')}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[12.5px] text-[#8a98aa]">{sub}</div>}
    </div>
  );
}

function Pill({ children, green }: { children: React.ReactNode; green?: boolean }) {
  return (
    <span className={cn(
      'inline-flex h-[28px] items-center rounded-[7px] border px-3 text-[13px] font-semibold',
      green
        ? 'border-[#c8ecd9] bg-[#eefaf4] text-[#087a61]'
        : 'border-[#e3e9f4] bg-[#f7f9fc] text-[#4a5568]'
    )}>
      {children}
    </span>
  );
}

function ActionPill({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex h-[34px] items-center gap-2 rounded-[8px] border px-3 text-[13.5px] font-bold transition-colors',
        active
          ? 'border-[#2052dc] bg-[#edf1ff] text-[#2052dc]'
          : 'border-[#dde4ed] bg-white text-[#374151] hover:bg-[#f4f6fa]'
      )}
    >
      {icon} {label}
    </button>
  );
}
