'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus, Search, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { P, PORTFOLIO_TYPES, PORTFOLIO_TYPE_LABELS, SIMPLIFIED_VALUATION_NOTICE, formatCompactMoney, formatPercent } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useSavedItems } from '@/lib/saved-items';
import { cn } from '@/lib/utils';
import { useCan } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/menus';
import { DataTable } from '@/components/nx/data-table';
import { ExportMenu } from '@/components/os/export-menu';
import { OsButton, OsCard, OsPageHeader, StatusChip, IndicativeTag, type ChipTone } from '@/components/os/os-ui';
import { CreatePortfolioDialog } from './create-portfolio-dialog';
import { PortfolioStatusTag } from './portfolio-status';
import type { PortfolioRegister, RegisterRisk, RegisterRow } from './types';

/** The register's saved view is one personal item per user: /saved-items kind VIEW, scope "portfolios", name "default". */
const VIEW_SCOPE = 'portfolios';
const VIEW_NAME = 'default';
const selectCls =
  'h-[48px] w-full appearance-none rounded-[12px] border border-[#dde4ed] bg-white bg-[length:16px] bg-[position:right_12px_center] bg-no-repeat px-4 pr-9 text-[14.5px] text-[#1f2937] outline-none transition-colors hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15';
const CHEVRON = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23111827' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")";

interface ViewState {
  q: string;
  type: string;
  currency: string;
  status: string;
  investorId: string;
  sort: string;
  order: 'asc' | 'desc';
}
const DEFAULT_VIEW: ViewState = { q: '', type: '', currency: '', status: '', investorId: '', sort: 'aum', order: 'desc' };

/** Read a stored payload defensively: unknown keys are ignored, wrong types fall back to the defaults. */
function parseView(p: Record<string, unknown>): ViewState {
  const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);
  return {
    q: str(p.q, DEFAULT_VIEW.q),
    type: str(p.type, DEFAULT_VIEW.type),
    currency: str(p.currency, DEFAULT_VIEW.currency),
    status: str(p.status, DEFAULT_VIEW.status),
    investorId: str(p.investorId, DEFAULT_VIEW.investorId),
    sort: str(p.sort, DEFAULT_VIEW.sort),
    order: p.order === 'asc' ? 'asc' : 'desc',
  };
}

/** Status filter: SETUP portfolios (non-tradable) are listed with an "In setup" tag. */
const STATUS_FILTERS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'SETUP', label: 'In setup' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'CLOSED', label: 'Closed' },
] as const;

const RISK_RANK: Record<RegisterRisk, number> = { within: 0, amber: 1, breach: 2 };
const RISK_TONE: Record<RegisterRisk, ChipTone> = { within: 'green', amber: 'amber', breach: 'red' };
const RISK_LABEL: Record<RegisterRisk, string> = { within: 'Within', amber: 'Amber', breach: 'Breach' };

/** "Tendai Moyo" → "T. Moyo" */
const shortPerson = (n: string | null) => {
  if (!n) return null;
  const parts = n.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]![0]}. ${parts[parts.length - 1]}` : n;
};

const sorters: Record<string, (a: RegisterRow, b: RegisterRow) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  type: (a, b) => a.type.localeCompare(b.type),
  currency: (a, b) => a.baseCurrency.localeCompare(b.baseCurrency),
  aum: (a, b) => Number(a.aum) - Number(b.aum),
  cash: (a, b) => a.cashPct - b.cashPct,
  ytd: (a, b) => (a.ytd ?? -Infinity) - (b.ytd ?? -Infinity),
  active: (a, b) => (a.active ?? -Infinity) - (b.active ?? -Infinity),
  risk: (a, b) => RISK_RANK[a.risk.status] - RISK_RANK[b.risk.status],
  manager: (a, b) => (a.manager ?? '').localeCompare(b.manager ?? ''),
};

function Kpi({ label, value, sub, tag }: { label: string; value: React.ReactNode; sub: React.ReactNode; tag?: boolean }) {
  return (
    <div className="os-card overflow-hidden border-t-[2.5px] border-t-[#2864ff]">
      <div className="px-[18px] pb-[16px] pt-[16px]">
        <div className="flex items-center justify-between gap-2 text-[14px] font-bold">
          {label}
          {tag && <IndicativeTag />}
        </div>
        <div className="num mt-[14px] text-[30px] font-extrabold leading-none tracking-[-0.03em]">{value}</div>
        <div className="mt-[10px] text-[13.5px] text-[#4a5568]">{sub}</div>
      </div>
    </div>
  );
}

export function PortfoliosRegister() {
  const router = useRouter();
  const can = useCan();
  const [creating, setCreating] = React.useState(false);
  const [newForInvestor, setNewForInvestor] = React.useState<string | undefined>(undefined);
  const [view, setView] = React.useState<ViewState>(DEFAULT_VIEW);
  const [savedApplied, setSavedApplied] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);

  // entry point from the investor page: /internal/portfolios?new=1&investorId=<id> opens the wizard for that client
  React.useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('new') !== '1') return;
      setNewForInvestor(sp.get('investorId') || undefined);
      setCreating(true);
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      /* no browser history access: the button still opens the wizard */
    }
  }, []);

  const query = useQuery({ queryKey: ['portfolios', 'register'], queryFn: () => api<PortfolioRegister>('/insights/portfolios'), refetchInterval: 60_000 });

  // the saved view lives on the server (per user), so it follows the person across browsers and devices
  const views = useSavedItems('VIEW', VIEW_SCOPE);
  const savedView = views.items.find((i) => i.name === VIEW_NAME);
  const touched = React.useRef(false);
  const restored = React.useRef(false);
  React.useEffect(() => {
    if (restored.current || views.isLoading) return;
    restored.current = true;
    if (savedView && !touched.current) {
      setView(parseView(savedView.payload));
      setSavedApplied(true);
    }
  }, [views.isLoading, savedView]);

  const patch = (p: Partial<ViewState>) => {
    touched.current = true;
    setView((v) => ({ ...v, ...p }));
    setPage(1);
    setSavedApplied(false);
  };

  const saveView = () => {
    views.save.mutate(
      { name: VIEW_NAME, payload: { ...view } },
      {
        onSuccess: (item) => {
          setSavedApplied(true);
          toast.success('View saved', {
            description: 'Your filters and sort order are restored whenever you open this page, on any device you sign in from.',
            action: {
              label: 'Clear saved view',
              onClick: () =>
                views.remove.mutate(item.id, {
                  onSuccess: () => setSavedApplied(false),
                  onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not clear the saved view'),
                }),
            },
          });
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save the view. Try again.'),
      },
    );
  };

  const data = query.data;
  const filtered = React.useMemo(() => {
    const rows = data?.portfolios ?? [];
    const q = view.q.trim().toLowerCase();
    const out = rows.filter(
      (r) =>
        (!q || [r.name, r.ref, r.manager ?? '', r.investor.legalName, r.benchmark ?? ''].some((s) => s.toLowerCase().includes(q))) &&
        (!view.type || r.type === view.type) &&
        (!view.currency || r.baseCurrency === view.currency) &&
        (view.status ? r.status === view.status : r.status !== 'CLOSED') &&
        (!view.investorId || r.investor.id === view.investorId),
    );
    const cmp = sorters[view.sort] ?? sorters.aum!;
    return [...out].sort((a, b) => (view.order === 'asc' ? cmp(a, b) : cmp(b, a)));
  }, [data, view]);

  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);
  const meta = { page, pageSize, total: filtered.length, totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)) };
  const extraFilters = [view.status, view.investorId].filter(Boolean).length;
  const hasFilters = !!(view.q || view.type || view.currency || extraFilters);

  const onSort = (key: string) => {
    touched.current = true;
    setSavedApplied(false);
    setPage(1);
    setView((v) => (v.sort === key ? { ...v, order: v.order === 'asc' ? 'desc' : 'asc' } : { ...v, sort: key, order: key === 'name' || key === 'type' || key === 'manager' || key === 'currency' ? 'asc' : 'desc' }));
  };

  const policy = data?.policy;
  const indicativePolicy = !!policy?.indicative;

  const columns = React.useMemo<ColumnDef<RegisterRow>[]>(
    () => [
      {
        id: 'name',
        header: 'Portfolio',
        meta: { sortKey: 'name' },
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span title={`${row.original.ref} · ${row.original.investor.legalName}`} className="font-bold">{row.original.name}</span>
            {row.original.status === 'SETUP' && <PortfolioStatusTag status="SETUP" />}
          </span>
        ),
      },
      { id: 'type', header: 'Type', meta: { sortKey: 'type' }, cell: ({ row }) => <span className="text-[#2e3a4d]">{PORTFOLIO_TYPE_LABELS[row.original.type]}</span> },
      { id: 'currency', header: 'Base CCY', meta: { sortKey: 'currency' }, cell: ({ row }) => row.original.baseCurrency },
      { id: 'aum', header: 'AUM', meta: { sortKey: 'aum' }, cell: ({ row }) => <span className="num font-extrabold">{formatCompactMoney(row.original.aum, row.original.baseCurrency)}</span> },
      { id: 'cash', header: 'Cash', meta: { sortKey: 'cash' }, cell: ({ row }) => <span className="num">{row.original.cashPct.toFixed(1)}%</span> },
      {
        id: 'ytd',
        header: 'YTD return',
        meta: { sortKey: 'ytd' },
        cell: ({ row }) => <span className={cn('num', row.original.ytd === null ? 'text-[#9ba7b8]' : row.original.ytd >= 0 ? 'text-[#0a8a68]' : 'text-danger')}>{row.original.ytd === null ? '—' : formatPercent(row.original.ytd, 1)}</span>,
      },
      {
        id: 'active',
        header: 'vs BM',
        meta: { sortKey: 'active' },
        cell: ({ row }) => <span className={cn('num', row.original.active !== null && row.original.active < 0 && 'text-danger')}>{row.original.active === null ? '—' : formatPercent(row.original.active, 1, { signed: true })}</span>,
      },
      {
        id: 'risk',
        header: 'Risk status',
        meta: { sortKey: 'risk' },
        cell: ({ row }) => (
          <span title={row.original.risk.reasons.length ? `${row.original.risk.reasons.join('. ')}. ${indicativePolicy ? 'Indicative policy thresholds.' : 'Approved limit book.'}` : indicativePolicy ? 'Within indicative policy thresholds' : 'Within the approved limit book'}>
            <StatusChip tone={RISK_TONE[row.original.risk.status]}>{RISK_LABEL[row.original.risk.status]}</StatusChip>
          </span>
        ),
      },
      { id: 'manager', header: 'Manager', meta: { sortKey: 'manager' }, cell: ({ row }) => shortPerson(row.original.manager) ?? <span className="text-[#9ba7b8]">Unassigned</span> },
    ],
    [indicativePolicy],
  );

  const k = data?.kpis;

  return (
    <>
      <OsPageHeader
        eyebrow="Whole portfolio · Investment book of record"
        title="Whole Portfolio"
        actions={
          <>
            <ExportMenu dataset="portfolios" params={{ q: view.q.trim(), type: view.type, currency: view.currency, status: view.status, excludeClosed: view.status ? undefined : 'true', investorId: view.investorId }} />
            <OsButton onClick={saveView} loading={views.save.isPending}>Save view</OsButton>
            {can(P.PORTFOLIOS_MANAGE) && (
              <OsButton tone="primary" onClick={() => { setNewForInvestor(undefined); setCreating(true); }}>
                <Plus /> New portfolio
              </OsButton>
            )}
          </>
        }
      />

      <div className="grid gap-4">
        {/* filter bar */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-[1.6_1_260px]">
            <Search className="pointer-events-none absolute left-4 top-1/2 size-[17px] -translate-y-1/2 text-[#4a5568]" />
            <input
              value={view.q}
              onChange={(e) => patch({ q: e.target.value })}
              placeholder="Search portfolios or managers"
              aria-label="Search portfolios or managers"
              className="h-[48px] w-full rounded-[12px] border border-[#dde4ed] bg-white pl-11 pr-4 text-[14.5px] outline-none placeholder:text-[#6d7a8f] hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15"
            />
          </div>
          <div className="min-w-[180px] flex-[0.7_1_200px]">
            <select aria-label="Strategy" value={view.type} onChange={(e) => patch({ type: e.target.value })} className={selectCls} style={{ backgroundImage: CHEVRON }}>
              <option value="">All strategies</option>
              {PORTFOLIO_TYPES.map((t) => (
                <option key={t} value={t}>
                  {PORTFOLIO_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-[160px] flex-[0.55_1_170px]">
            <select aria-label="Currency" value={view.currency} onChange={(e) => patch({ currency: e.target.value })} className={selectCls} style={{ backgroundImage: CHEVRON }}>
              <option value="">All currencies</option>
              {(data?.options.currencies ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <button className={cn('inline-flex h-[48px] items-center gap-2.5 rounded-[12px] border bg-white px-5 text-[14.5px] font-bold outline-none transition-colors hover:border-[#c8d3e2] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15', extraFilters ? 'border-[#245cff] text-[#245cff]' : 'border-[#dde4ed]')}>
                <SlidersHorizontal className="size-[17px]" /> More filters{extraFilters ? ` · ${extraFilters}` : ''}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-[300px] space-y-3 p-4" align="start">
              <label className="grid gap-1.5 text-[12.5px] font-bold text-[#4a5568]">
                Status
                <select value={view.status} onChange={(e) => patch({ status: e.target.value })} className={cn(selectCls, 'h-[42px] text-[14px]')} style={{ backgroundImage: CHEVRON }}>
                  <option value="">Open portfolios</option>
                  {STATUS_FILTERS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-[12.5px] font-bold text-[#4a5568]">
                Investor
                <select value={view.investorId} onChange={(e) => patch({ investorId: e.target.value })} className={cn(selectCls, 'h-[42px] text-[14px]')} style={{ backgroundImage: CHEVRON }}>
                  <option value="">All investors</option>
                  {(data?.options.investors ?? []).map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="tertiary" size="sm" onClick={() => { setView({ ...DEFAULT_VIEW, sort: view.sort, order: view.order }); setPage(1); }}>
                Clear all filters
              </Button>
            </PopoverContent>
          </Popover>
          <div className="ml-auto flex items-center gap-3 text-[14px] text-[#4a5568]">
            {savedApplied && (
              <span className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#eef3ff] px-2.5 py-1 text-[12.5px] font-bold text-[#2052dc]">
                Saved view
                <button className="underline" onClick={() => { setView(DEFAULT_VIEW); setSavedApplied(false); setPage(1); }}>
                  Reset
                </button>
              </span>
            )}
            <span className="num">{k ? k.activeCount : '—'} active portfolios</span>
          </div>
        </div>

        {/* KPIs */}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi label="Total AUM" value={k ? formatCompactMoney(k.totalAum, data?.currency) : '—'} sub={k ? (k.aumMtdPct === null ? 'MTD change not available' : `${formatPercent(k.aumMtdPct, 1, { signed: true })} MTD`) : ' '} />
          <Kpi label="Available cash" value={k ? formatCompactMoney(k.cash, data?.currency) : '—'} sub={k ? `${k.cashPct.toFixed(1)}% of AUM` : ' '} />
          <Kpi label="Weighted return" value={k ? (k.weightedReturn === null ? '—' : formatPercent(k.weightedReturn, 2)) : '—'} sub={k ? (k.activeReturn === null ? 'No benchmark history' : `${formatPercent(k.activeReturn, 2, { signed: true })} active`) : ' '} />
          <Kpi tag={indicativePolicy} label="Open breaches" value={policy ? policy.openBreaches : '—'} sub={policy ? `${policy.hardBreaches} hard breach${policy.hardBreaches === 1 ? '' : 'es'}` : ' '} />
        </div>

        {/* register */}
        <OsCard className="overflow-hidden">
          <DataTable
            columns={columns}
            data={query.isLoading ? undefined : pageRows}
            loading={query.isFetching}
            error={query.error ? (query.error as Error).message : null}
            onRetry={() => query.refetch()}
            meta={meta}
            onPageChange={setPage}
            onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
            sort={view.sort}
            order={view.order}
            onSort={onSort}
            onRowClick={(r) => router.push(`/internal/portfolios/${r.id}`)}
            emptyTitle="No portfolios"
            emptyDescription={hasFilters ? 'No portfolios match the current search or filters.' : 'Create a portfolio to start the investment book.'}
            emptyAction={hasFilters ? <Button variant="secondary" size="sm" onClick={() => { setView(DEFAULT_VIEW); setPage(1); }}>Clear filters</Button> : undefined}
          />
        </OsCard>
        <p className="px-1 text-[12px] leading-relaxed text-[#6d7a8f]">
          {SIMPLIFIED_VALUATION_NOTICE} Risk status compares calculated exposures with {indicativePolicy ? <><b>indicative</b> policy thresholds</> : 'the approved limit book'}{policy ? ` (${policy.note})` : ''}.
        </p>
      </div>
      <CreatePortfolioDialog open={creating} onOpenChange={setCreating} defaultInvestorId={newForInvestor} />
    </>
  );
}
