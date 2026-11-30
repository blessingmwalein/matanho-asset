'use client';

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, Download, RefreshCw, Users } from 'lucide-react';
import { INVESTOR_TYPE_LABELS } from '@nexus/shared';
import { api, type Paged } from '@/lib/api';
import { cn } from '@/lib/utils';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/menus';
import { EmptyState } from '@/components/nx/layout';
import { OsButton, OsCard, OsPageHeader } from '@/components/os/os-ui';
import { CaseDetail } from './case-detail';
import { CaseQueue } from './case-queue';
import { FILTER_LABELS, caseState, factsOfRow, matchesFilter, matchesSearch, riskLevel, shortName, sortQueue, STATE_LABEL, type QueueFilter } from './case-model';
import type { ApplicationRow } from './types';

const PAGE = 200;
const CASE_PATH = /^\/internal\/onboarding\/([^/?#]+)/;

/** KPI tile (reference: Needs review / Ready to approve / High risk · EDD). Clicking one filters the queue; the active filter is outlined. */
function KpiTile({ label, value, sub, active, loading, onClick }: { label: string; value: number | null; sub: string; active: boolean; loading: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'block min-w-0 rounded-[14px] border px-[18px] py-4 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
        active ? 'border-[#8eaaf5] bg-[#f5f8ff]' : 'border-[#dde4ed] bg-white hover:border-[#c8d3e2] hover:bg-[#fbfcfe]',
      )}
    >
      <div className="text-[13px] leading-snug text-[#5a677c]">{label}</div>
      <div className="num mt-2 text-[26px] font-extrabold leading-none tracking-[-0.02em] text-black">{loading || value === null ? '—' : value}</div>
      <div className="mt-2.5 text-[13px] leading-snug text-[#6d7a8f]">{sub}</div>
    </button>
  );
}

const csvCell = (v: string | number | null | undefined) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Onboarding & KYC: header, three KPIs, the case queue and the open case (also served at /internal/onboarding/[id]). */
export function OnboardingWorkspace() {
  const router = useRouter();
  const pathname = usePathname();
  const pathId = React.useMemo(() => {
    const m = CASE_PATH.exec(pathname ?? '');
    return m ? decodeURIComponent(m[1]!) : null;
  }, [pathname]);

  const [filter, setFilter] = React.useState<QueueFilter>('needs');
  const [search, setSearch] = React.useState('');
  const [picked, setPicked] = React.useState<string | null>(null);
  const detailRef = React.useRef<HTMLDivElement>(null);

  const query = useQuery({
    queryKey: ['applications', 'queue'],
    queryFn: () => api<Paged<ApplicationRow>>('/applications', { query: { pageSize: PAGE, sort: 'lastSavedAt', order: 'desc' } }),
    refetchInterval: 30_000,
  });
  const all = React.useMemo(() => query.data?.data ?? [], [query.data]);
  const total = query.data?.meta.total ?? all.length;

  const counts = React.useMemo(() => {
    const c = { needs: 0, ready: 0, edd: 0 };
    for (const r of all) {
      const f = factsOfRow(r);
      if (matchesFilter(f, 'needs')) c.needs++;
      if (matchesFilter(f, 'ready')) c.ready++;
      if (matchesFilter(f, 'edd')) c.edd++;
    }
    return c;
  }, [all]);

  const rows = React.useMemo(() => sortQueue(all.filter((r) => matchesFilter(factsOfRow(r), filter) && matchesSearch(r, search))), [all, filter, search]);

  // Opening a case by link (dashboard, investor page, search) that the default filter hides: widen the view once so the case shows in the queue.
  const widened = React.useRef(false);
  React.useEffect(() => {
    if (widened.current || !pathId || all.length === 0) return;
    widened.current = true;
    const row = all.find((r) => r.id === pathId);
    if (row && !matchesFilter(factsOfRow(row), filter)) setFilter('all');
  }, [pathId, all, filter]);

  // The URL wins when it changes from outside (a link to another case); our own picks write the URL themselves.
  React.useEffect(() => {
    if (pathId) setPicked(pathId);
  }, [pathId]);

  // Without a pick or a link, the first case of the queue opens, and stays open while its status changes (it may leave the filtered list).
  const [auto, setAuto] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!auto && rows[0]) setAuto(rows[0].id);
  }, [rows, auto]);
  const selectedId = picked ?? pathId ?? auto ?? rows[0]?.id ?? null;

  // Changing the filter or the search keeps the open case when it is still listed, otherwise opens the first listed case.
  const setView = (nextFilter: QueueFilter, nextSearch: string) => {
    setFilter(nextFilter);
    setSearch(nextSearch);
    const next = sortQueue(all.filter((r) => matchesFilter(factsOfRow(r), nextFilter) && matchesSearch(r, nextSearch)));
    if (next.length && !next.some((r) => r.id === selectedId)) open(next[0]!.id, false);
  };

  function open(id: string, scroll: boolean) {
    setPicked(id);
    // Keep the URL shareable (/internal/onboarding/<id>) without remounting the page.
    window.history.replaceState(null, '', `/internal/onboarding/${id}`);
    if (scroll && !window.matchMedia('(min-width: 1280px)').matches) detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const choose = (id: string) => open(id, true);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/apply`);
      toast.success('Public application link copied');
    } catch {
      toast.error('Could not copy the link. Open /apply and copy it from the address bar.');
    }
  };

  const exportCsv = () => {
    const header = ['Reference', 'Applicant', 'Type', 'Status', 'Case state', 'Readiness %', 'Blockers', 'Risk indicator', 'Owner', 'Submitted'];
    const lines = rows.map((r) => {
      const f = factsOfRow(r);
      return [r.reference, r.legalName, r.investorType ? INVESTOR_TYPE_LABELS[r.investorType] : '', r.status, STATE_LABEL[caseState(f)], f.score, f.blockers, riskLevel(f.flags), r.assignedReviewer ? shortName(r.assignedReviewer) : '', r.submittedAt ?? ''].map(csvCell).join(',');
    });
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `onboarding-queue-${filter}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rows.length} case${rows.length === 1 ? '' : 's'} (${FILTER_LABELS[filter]})`);
  };

  const loading = query.isLoading;
  return (
    <>
      <OsPageHeader
        eyebrow="Applications · KYC · Approval"
        title="Onboarding & KYC"
        description="Review only what needs a person: application evidence, exceptions and the final compliance decision."
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <OsButton tone="secondary">More</OsButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => void query.refetch()}>
                  <RefreshCw /> Refresh queue
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void copyLink()}>
                  <Copy /> Copy public application link
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={exportCsv} disabled={rows.length === 0}>
                  <Download /> Export this view (CSV)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => router.push('/internal/investors')}>
                  <Users /> Investor register
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <OsButton tone="primary" asChild>
              <a href="/apply" target="_blank" rel="noopener noreferrer">
                + New application
              </a>
            </OsButton>
          </>
        }
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <KpiTile label="Needs review" value={counts.needs} sub="Human action required" active={filter === 'needs'} loading={loading} onClick={() => setView('needs', search)} />
        <KpiTile label="Ready to approve" value={counts.ready} sub="Hard gates passed" active={filter === 'ready'} loading={loading} onClick={() => setView('ready', search)} />
        <KpiTile label="High risk / EDD" value={counts.edd} sub="Enhanced review" active={filter === 'edd'} loading={loading} onClick={() => setView('edd', search)} />
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(320px,27%)_minmax(0,1fr)]">
        <div className="min-w-0 xl:sticky xl:top-[84px]">
          <CaseQueue
            rows={rows}
            loading={loading}
            error={query.error ? (query.error as Error).message : null}
            onRetry={() => void query.refetch()}
            selectedId={selectedId}
            onSelect={choose}
            search={search}
            onSearch={(v) => setView(filter, v)}
            filter={filter}
            onFilter={(f) => setView(f, search)}
            note={total > all.length ? `Showing the ${all.length} most recent applications of ${total}.` : null}
          />
        </div>
        <div ref={detailRef} className="min-w-0 scroll-mt-4">
          {selectedId ? (
            <CaseDetail key={selectedId} id={selectedId} />
          ) : (
            <OsCard className="rounded-[18px]">
              <EmptyState title={loading ? 'Loading cases…' : 'No case selected'} description={loading ? undefined : 'Pick a case from the queue to review its evidence, screening and decision.'} />
            </OsCard>
          )}
        </div>
      </div>
    </>
  );
}
