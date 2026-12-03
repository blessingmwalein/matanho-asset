'use client';

import * as React from 'react';
import { Search } from 'lucide-react';
import { daysUntil, formatDate, formatPercent, initials, P } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { OS_COLORS, OsButton, OsCard, OsPageHeader, PillTabs, StatusChip } from '@/components/os/os-ui';
import { useQuery } from '@tanstack/react-query';
import { OverviewTab } from './overview-tab';
import { FinancialsTab } from './financials-tab';
import { FilingsTab } from './filings-tab';
import { ValuationTab } from './valuation-tab';
import { NotesTab } from './notes-tab';
import { ImportFilingDialog } from './import-filing-dialog';
import { IcPackWorkspace } from './ic-pack-workspace';
import { RECOMMENDATION_LABELS, priceDecimals, type CoverageRow, type IssuerWorkspace, type ResearchSummary } from './types';

const TILES = ['#e8efff', '#efeaff', '#e2f6f8', '#fff1dc', '#e6f5ee', '#fde9ed'];
const TILE_TEXT = ['#2052dc', '#5b3fd6', '#08758a', '#8c5a0b', '#087a61', '#b32b43'];
const tileIdx = (t: string) => [...t].reduce((a, c) => a + c.charCodeAt(0), 0) % TILES.length;
const EXCHANGES = ['ALL', 'ZSE', 'VFEX'] as const;

type Tab = 'overview' | 'financials' | 'filings' | 'valuation' | 'notes';
const TABS: ReadonlyArray<{ key: Tab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'financials', label: 'Financials' },
  { key: 'filings', label: 'Filings & news' },
  { key: 'valuation', label: 'Valuation' },
  { key: 'notes', label: 'Analyst notes' },
];

function RecommendationChip({ value }: { value: string | null }) {
  if (!value) return <StatusChip tone="grey">Not rated</StatusChip>;
  const tone = value === 'BUY' || value === 'ACCUMULATE' ? 'green' : value === 'HOLD' ? 'blue' : value === 'REVIEW' ? 'amber' : 'red';
  return <StatusChip tone={tone}>{RECOMMENDATION_LABELS[value] ?? value}</StatusChip>;
}

export function ResearchWorkspace() {
  const can = useCan();
  const canManage = can(P.RESEARCH_MANAGE);
  const [exchange, setExchange] = React.useState<(typeof EXCHANGES)[number]>('ALL');
  const [q, setQ] = React.useState('');
  const [selected, setSelected] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<Tab>('overview');
  const [importOpen, setImportOpen] = React.useState(false);
  const [icPackOpen, setIcPackOpen] = React.useState(false);
  const [pickerOpen, setPickerOpen] = React.useState(false);

  const summary = useQuery({ queryKey: ['research', 'summary'], queryFn: () => api<ResearchSummary>('/research/summary'), staleTime: 30_000 });
  const coverage = useQuery({ queryKey: ['research', 'coverage', exchange, q], queryFn: () => api<CoverageRow[]>('/research/coverage', { query: { exchange, q: q || undefined } }), placeholderData: (p) => p });

  React.useEffect(() => {
    if (!selected && coverage.data?.length) setSelected(coverage.data[0]!.id);
  }, [coverage.data, selected]);

  const issuer = useQuery({
    queryKey: ['research', 'issuer', selected],
    queryFn: () => api<IssuerWorkspace>(`/research/issuers/${selected}`),
    enabled: !!selected,
  });

  return (
    <>
      <OsPageHeader
        eyebrow="Equity intelligence · filings · models · IC memory"
        title="Research & IC"
        actions={
          <>
            <OsButton onClick={() => setImportOpen(true)} disabled={!selected}>
              Import filing
            </OsButton>
            <OsButton onClick={() => setIcPackOpen(true)}>IC pack</OsButton>
            <OsButton tone="primary" onClick={() => setPickerOpen(true)}>
              + New investment case
            </OsButton>
          </>
        }
      />

      <OsCard className="mb-4 flex flex-wrap items-center gap-x-8 gap-y-3 px-[22px] py-4">
        <CoverageStatus summary={summary.data} loading={summary.isLoading} failed={!!summary.error} />
        <div className="ml-auto flex flex-wrap items-center gap-6">
          <Stat label="Coverage" value={summary.data?.coverage ? `${summary.data.coverage.coveredIssuers} of ${summary.data.issuerWorkspaces} issuers` : '—'} />
          <Stat label="Current research packs" value={summary.data ? `${summary.data.researchPacksLoaded} loaded` : '—'} />
          <Stat label="Models requiring review" value={summary.data ? String(summary.data.modelsRequiringReview) : '—'} alert={!!summary.data?.modelsRequiringReview} />
          <Stat label="IC queue" value={summary.data ? String(summary.data.icQueue) : '—'} />
        </div>
      </OsCard>

      <div className="grid gap-4 xl:grid-cols-[minmax(300px,0.3fr)_minmax(0,1fr)] xl:items-start">
        <OsCard className="overflow-hidden">
          <div className="px-[18px] pt-[18px]">
            <div className="os-eyebrow">Coverage</div>
            <h2 className="mt-1 text-[16px] font-extrabold">Equity universe</h2>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#8a98aa]" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search issuer or ticker"
                aria-label="Search issuer or ticker"
                className="h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white pl-9 pr-3 text-[14px] outline-none placeholder:text-[#7c899b] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
              />
            </div>
            <div className="mt-3 flex gap-1.5">
              {EXCHANGES.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => setExchange(e)}
                  className={cn('h-[30px] rounded-[8px] border px-3 text-[12.5px] font-bold', exchange === e ? 'border-[#1f2937] bg-[#1f2937] text-white' : 'border-[#dde4ed] bg-white text-[#4a5568]')}
                >
                  {e === 'ALL' ? 'All' : e}
                </button>
              ))}
            </div>
          </div>
          <div className="nx-scroll mt-3 max-h-[560px] overflow-y-auto px-2 pb-3">
            {coverage.isLoading ? (
              <div className="space-y-2.5 p-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-[64px] w-full" />
                ))}
              </div>
            ) : coverage.error ? (
              <ErrorState message={(coverage.error as Error).message} onRetry={() => coverage.refetch()} />
            ) : !coverage.data?.length ? (
              <EmptyState title="No issuers match" description="Try a different ticker, issuer name or exchange." className="py-10" />
            ) : (
              coverage.data.map((row) => {
                const t = tileIdx(row.ticker);
                const active = row.id === selected;
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => setSelected(row.id)}
                    className={cn('grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-start gap-x-3 rounded-[12px] border px-2.5 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', active ? 'border-[#bcd0fd] bg-[#f5f8ff]' : 'border-transparent hover:bg-[#f7f9fc]')}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-[10px] border border-[#e1e7f0] text-[12.5px] font-extrabold" style={{ background: TILES[t], color: TILE_TEXT[t] }}>
                      {initials(row.name)}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[14.5px] font-extrabold leading-tight">{row.ticker}</span>
                      <span className="mt-0.5 block truncate text-[12.5px] leading-snug text-[#6d7a8f]">{row.name}</span>
                    </span>
                    <span className="text-right text-[12px] font-bold text-[#4a5568]">{row.recommendation ? (RECOMMENDATION_LABELS[row.recommendation] ?? row.recommendation) : 'Review'}</span>
                  </button>
                );
              })
            )}
          </div>
          <p className="border-t border-[#eceff4] px-[18px] py-3 text-[11.5px] leading-snug text-[#8a98aa]">Public-source snapshots are retained with source date and provenance.</p>
        </OsCard>

        <OsCard className="overflow-hidden">
          {issuer.error ? (
            <ErrorState message={(issuer.error as Error).message} onRetry={() => issuer.refetch()} />
          ) : !issuer.data ? (
            <div className="grid h-[420px] place-items-center text-[14px] text-muted-foreground">{issuer.isLoading || coverage.isLoading ? 'Loading coverage…' : 'No equities in the book yet.'}</div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 px-6 pb-4 pt-5">
                <div className="flex min-w-0 items-start gap-3.5">
                  <span
                    className="grid size-12 shrink-0 place-items-center rounded-[12px] border border-[#e1e7f0] text-[14px] font-extrabold"
                    style={{ background: TILES[tileIdx(issuer.data.ticker)], color: TILE_TEXT[tileIdx(issuer.data.ticker)] }}
                  >
                    {initials(issuer.data.name)}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-[21px] font-extrabold leading-tight tracking-[-0.02em]">{issuer.data.name}</h2>
                      <RecommendationChip value={issuer.data.recommendation} />
                    </div>
                    <div className="mt-0.5 text-[13.5px] text-[#6d7a8f]">
                      {issuer.data.ticker} · {issuer.data.sector ?? 'Unclassified'} · {issuer.data.exchange ?? 'OTC'}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="num text-[26px] font-extrabold leading-none tracking-[-0.02em]">
                    {issuer.data.currency} {issuer.data.price.last.toFixed(priceDecimals(issuer.data.price.last))}
                  </div>
                  {issuer.data.price.changePct !== null && (
                    <div className={cn('num mt-1.5 text-[13.5px] font-semibold', issuer.data.price.changePct >= 0 ? 'text-success' : 'text-danger')}>{formatPercent(issuer.data.price.changePct, 2, { signed: true })}</div>
                  )}
                  <div className="mt-0.5 text-[12px] text-[#8a98aa]">Delayed public-market snapshot · {issuer.data.price.asOf}</div>
                </div>
              </div>

              <div className="border-t border-[#e8edf4] px-5 py-4">
                <PillTabs tabs={TABS} value={tab} onChange={setTab} />
              </div>

              <div className="px-5 pb-5 pt-4">
                {tab === 'overview' && <OverviewTab issuer={issuer.data} onOpenTab={setTab} canManage={canManage} />}
                {tab === 'financials' && <FinancialsTab issuer={issuer.data} />}
                {tab === 'filings' && <FilingsTab issuer={issuer.data} canManage={canManage} />}
                {tab === 'valuation' && <ValuationTab issuer={issuer.data} canManage={canManage} />}
                {tab === 'notes' && <NotesTab issuer={issuer.data} canManage={canManage} />}
              </div>
            </>
          )}
        </OsCard>
      </div>

      <ImportFilingDialog open={importOpen} onOpenChange={setImportOpen} securityId={selected} />
      <IcPackWorkspace open={icPackOpen} onOpenChange={setIcPackOpen} />
      {pickerOpen && (
        <IssuerPickerDialog
          rows={coverage.data ?? []}
          onClose={() => setPickerOpen(false)}
          onPick={(id) => {
            setSelected(id);
            setTab('overview');
            setPickerOpen(false);
          }}
        />
      )}
    </>
  );
}

/** The banner status is computed from what is stored (counts, newest price date), never a fixed string. */
function CoverageStatus({ summary, loading, failed }: { summary: ResearchSummary | undefined; loading: boolean; failed: boolean }) {
  if (!summary || !summary.coverage) {
    return (
      <div className="flex items-center gap-2.5">
        <i className={cn('size-2.5 rounded-full', failed ? 'bg-danger' : 'bg-[#c4cddb]')} aria-hidden />
        <div className="text-[14px] font-extrabold">{failed ? 'Coverage status unavailable' : loading ? 'Checking coverage…' : 'Coverage status unavailable'}</div>
      </div>
    );
  }
  const c = summary.coverage;
  const age = c.latestPriceDate ? daysUntil(c.latestPriceDate) : null;
  const stale = age !== null && age < -7;
  const prices = c.latestPriceDate ? `prices to ${formatDate(c.latestPriceDate)}${stale ? ` (${Math.abs(age!)} days old)` : ''}` : 'no stored prices';
  if (c.status === 'EMPTY') {
    return (
      <div className="flex items-center gap-2.5">
        <i className="size-2.5 rounded-full bg-[#e0a526]" aria-hidden />
        <div>
          <div className="text-[14px] font-extrabold">No coverage yet</div>
          <div className="text-[12.5px] text-[#6d7a8f]">
            No investment case, filing or analyst note has been captured · {c.universe} equities in the universe · {prices}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2.5">
      <i className={cn('size-2.5 rounded-full', stale ? 'bg-[#e0a526]' : 'bg-success')} aria-hidden />
      <div>
        <div className="text-[14px] font-extrabold">Research coverage loaded</div>
        <div className="text-[12.5px] text-[#6d7a8f]">
          {c.coveredIssuers} covered issuer{c.coveredIssuers === 1 ? '' : 's'} · {c.filings} filing{c.filings === 1 ? '' : 's'} · {c.notes} analyst note{c.notes === 1 ? '' : 's'} · <span className={stale ? 'font-semibold text-[#8a5a0b]' : undefined}>{prices}</span>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, alert }: { label: string; value: string; alert?: boolean }) {
  return (
    <div>
      <div className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">{label}</div>
      <div className={cn('num mt-0.5 text-[14px] font-extrabold', alert && 'text-danger')}>{value}</div>
    </div>
  );
}

function IssuerPickerDialog({ rows, onClose, onPick }: { rows: CoverageRow[]; onClose: () => void; onPick: (id: string) => void }) {
  const [q, setQ] = React.useState('');
  const filtered = rows.filter((r) => !q.trim() || r.ticker.toLowerCase().includes(q.toLowerCase()) || r.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#0b1420]/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-[14px] border border-border bg-surface p-5 shadow-[var(--shadow-pop)]" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-[16px] font-extrabold">Start a new investment case</h3>
        <p className="mt-1 text-[12.5px] text-muted-foreground">Pick a covered issuer. You will land on its Overview tab to capture &ldquo;Why we own it&rdquo;.</p>
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search issuer or ticker"
          className="mt-3 h-[42px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
        />
        <div className="nx-scroll mt-3 max-h-[260px] overflow-y-auto">
          {filtered.map((r) => (
            <button key={r.id} type="button" onClick={() => onPick(r.id)} className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-2 text-left text-[13.5px] hover:bg-[#f4f6fa]">
              <span className="font-bold">{r.ticker}</span>
              <span className="truncate text-[#6d7a8f]">{r.name}</span>
            </button>
          ))}
        </div>
        <div className="mt-3 flex justify-end">
          <OsButton onClick={onClose}>Cancel</OsButton>
        </div>
      </div>
    </div>
  );
}
