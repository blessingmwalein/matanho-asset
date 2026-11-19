'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';
import { DataTable } from '@/components/nx/data-table';
import { ErrorState } from '@/components/nx/layout';
import { OsButton, OsCard, OsCardBody, OsCardHeader, OsKpiCard, OsPageHeader, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { DocumentSheet } from '@/components/features/documents/document-sheet';

type Status = 'Published' | 'Review' | 'Approved' | 'Draft' | 'Rejected';
interface ReportRow {
  id: string;
  ref: string;
  title: string;
  category: string;
  type: string;
  audience: string;
  clientFacing: boolean;
  owner: string;
  updatedAt: string;
  status: Status;
  rawStatus: string;
}
interface ReportsBi {
  asOf: string;
  reports: ReportRow[];
  types: string[];
  owners: string[];
  control: {
    nav: { state: 'current' | 'stale' | 'none'; ageDays: number | null; asOf: string | null };
    dataQuality: { openExceptions: number };
    unapprovedDrafts: number;
    awaitingApproval: number;
    humanReviewer: string;
  };
}

const STATUS_TONE: Record<Status, ChipTone> = { Published: 'green', Review: 'amber', Approved: 'violet', Draft: 'blue', Rejected: 'red' };
const STATUSES: Status[] = ['Published', 'Review', 'Approved', 'Draft', 'Rejected'];
const PRESETS = ['7D', '30D', 'MTD', 'QTD', 'YTD', 'ALL'] as const;
type Preset = (typeof PRESETS)[number];
type SortKey = 'updated-desc' | 'updated-asc' | 'title' | 'status';

const selectCls =
  'h-[48px] w-full appearance-none rounded-[12px] border border-[#dde4ed] bg-white bg-[length:16px] bg-[position:right_12px_center] bg-no-repeat px-4 pr-9 text-[14.5px] text-[#1f2937] outline-none transition-colors hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15';
const CHEVRON = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23111827' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")";
const dateCls = 'h-[48px] rounded-[12px] border border-[#dde4ed] bg-white px-3.5 text-[14.5px] text-[#1f2937] outline-none hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15';

const STATUS_RANK: Record<Status, number> = { Review: 0, Approved: 1, Draft: 2, Published: 3, Rejected: 4 };

/** "2026-08-31 16:05" in Central Africa Time. */
const catStamp = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Harare', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const catDate = (iso: string) => catStamp(iso).slice(0, 10);
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function presetRange(p: Preset): { from: string; to: string } {
  const now = new Date();
  const to = ymd(now);
  if (p === 'ALL') return { from: '', to: '' };
  if (p === '7D' || p === '30D') return { from: ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (p === '7D' ? 7 : 30))), to };
  if (p === 'MTD') return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to };
  if (p === 'QTD') return { from: ymd(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)), to };
  return { from: ymd(new Date(now.getFullYear(), 0, 1)), to };
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function ReportsLibrary() {
  return (
    <React.Suspense fallback={null}>
      <Library />
    </React.Suspense>
  );
}

function Library() {
  const params = useSearchParams();
  const [q, setQ] = React.useState('');
  const [type, setType] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [owner, setOwner] = React.useState('');
  const [preset, setPreset] = React.useState<Preset | null>('ALL');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [sort, setSort] = React.useState<SortKey>('updated-desc');
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  const [docId, setDocId] = React.useState<string | null>(params.get('doc'));
  const [schedules, setSchedules] = React.useState(false);

  const query = useQuery({ queryKey: ['reports-bi'], queryFn: () => api<ReportsBi>('/insights/reports-bi'), refetchInterval: 60_000 });
  const data = query.data;

  const applyPreset = (p: Preset) => {
    const r = presetRange(p);
    setPreset(p);
    setFrom(r.from);
    setTo(r.to);
    setPage(1);
  };

  /** every filter except the type (the BI chart keeps all bars visible so a bar click can switch type) */
  const base = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.reports ?? []).filter((r) => {
      const day = catDate(r.updatedAt);
      return (
        (!needle || `${r.title} ${r.ref} ${r.audience} ${r.owner} ${r.type}`.toLowerCase().includes(needle)) &&
        (!status || r.status === status) &&
        (!owner || r.owner === owner) &&
        (!from || day >= from) &&
        (!to || day <= to)
      );
    });
  }, [data, q, status, owner, from, to]);

  const rows = React.useMemo(() => {
    const out = base.filter((r) => !type || r.type === type);
    return out.sort((a, b) => {
      switch (sort) {
        case 'updated-asc':
          return a.updatedAt.localeCompare(b.updatedAt);
        case 'title':
          return a.title.localeCompare(b.title);
        case 'status':
          return STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.updatedAt.localeCompare(a.updatedAt);
        default:
          return b.updatedAt.localeCompare(a.updatedAt);
      }
    });
  }, [base, type, sort]);

  const byType = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const r of base) m.set(r.type, (m.get(r.type) ?? 0) + 1);
    return Array.from(m.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [base]);

  const count = (f: (r: ReportRow) => boolean) => rows.filter(f).length;
  const dates = rows.map((r) => catDate(r.updatedAt)).sort();
  const rangeLabel = from || to ? `${from || dates[0] || '…'} → ${to || dates[dates.length - 1] || '…'}` : dates.length ? `${dates[0]} → ${dates[dates.length - 1]}` : 'All dates';

  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const meta = { page, pageSize, total: rows.length, totalPages: Math.max(1, Math.ceil(rows.length / pageSize)) };
  const filtersActive = !!(q || type || status || owner || from || to);

  const exportCsv = () => {
    if (!rows.length) {
      toast.info('There are no reports in the current view to export');
      return;
    }
    const head = ['Reference', 'Report', 'Type', 'Audience', 'Owner', 'Updated (CAT)', 'Status'];
    const lines = [head, ...rows.map((r) => [r.ref, r.title, r.type, r.audience, r.owner, catStamp(r.updatedAt), r.status])].map((l) => l.map(csvCell).join(','));
    const blob = new Blob([`${lines.join('\n')}\n`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `report-register-${ymd(new Date())}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rows.length} report${rows.length === 1 ? '' : 's'} to CSV`);
  };

  const columns = React.useMemo<ColumnDef<ReportRow>[]>(
    () => [
      {
        id: 'title',
        header: 'Report',
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="truncate font-bold">{r.title}</div>
            <div className="num text-[12px] text-[#6d7a8f]">{r.ref}</div>
          </div>
        ),
      },
      { id: 'type', header: 'Type', cell: ({ row }) => row.original.type },
      { id: 'audience', header: 'Audience', cell: ({ row }) => row.original.audience },
      { id: 'owner', header: 'Owner', cell: ({ row }) => row.original.owner },
      { id: 'updated', header: 'Updated', cell: ({ row }) => <span className="num">{catStamp(row.original.updatedAt)}</span> },
      { id: 'status', header: 'Status', cell: ({ row }) => <StatusChip tone={STATUS_TONE[row.original.status]}>{row.original.status}</StatusChip> },
    ],
    [],
  );

  const ctl = data?.control;

  return (
    <>
      <OsPageHeader
        eyebrow="Reports · BI · controlled publication · date-aware analytics"
        title="Reports & BI"
        description="Filter the actual reporting population by date, type, status and owner. KPI counts and BI summaries recalculate from the same working set; row clicks open the report."
        actions={
          <>
            <OsButton onClick={exportCsv}>Export register</OsButton>
            <OsButton onClick={() => setSchedules(true)}>Schedules</OsButton>
            <OsButton tone="primary" asChild>
              <Link href="/internal/reports/investor">+ Report</Link>
            </OsButton>
          </>
        }
      />

      {query.isLoading ? (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-[108px] rounded-[14px]" />
            ))}
          </div>
          <Skeleton className="h-[220px] rounded-[14px]" />
          <Skeleton className="h-[320px] rounded-[14px]" />
        </div>
      ) : query.error || !data ? (
        <OsCard>
          <ErrorState message={(query.error as Error | null)?.message} onRetry={() => query.refetch()} />
        </OsCard>
      ) : (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">
            <OsKpiCard label="Reports in view" value={rows.length} sub={rangeLabel} />
            <OsKpiCard label="Published" value={count((r) => r.status === 'Published')} sub="Released outputs" />
            <OsKpiCard label="Awaiting review" value={count((r) => r.status === 'Review' || r.status === 'Approved')} sub="Human sign-off required" />
            <OsKpiCard label="Draft" value={count((r) => r.status === 'Draft')} sub="Work in progress" />
            <OsKpiCard label="Investor reports" value={count((r) => r.clientFacing)} sub="Client-facing outputs" />
            <OsKpiCard label="Regulatory" value={count((r) => r.type === 'Regulatory')} sub="Controlled filing packs" />
          </div>

          {/* working view */}
          <OsCard>
            <div className="flex items-start justify-between gap-4 px-[22px] pt-[20px]">
              <div>
                <div className="os-eyebrow">Working view</div>
                <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Report library</h2>
                <p className="mt-1.5 text-[14px] text-[#5a677c]">Dates are real controls, not decorative filters.</p>
              </div>
              <div className="num text-[13px] font-bold text-[#5a677c]">
                {rows.length} result{rows.length === 1 ? '' : 's'}
              </div>
            </div>
            <div className="grid gap-3.5 px-[22px] pb-[22px] pt-4">
              <div className="grid gap-3 lg:grid-cols-[minmax(0,2.6fr)_repeat(3,minmax(0,1fr))]">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-4 top-1/2 size-[16px] -translate-y-1/2 text-[#6d7a8f]" />
                  <input
                    value={q}
                    onChange={(e) => { setQ(e.target.value); setPage(1); }}
                    placeholder="Search report, portfolio, audience or owner"
                    aria-label="Search reports"
                    className="h-[48px] w-full rounded-[12px] border border-[#dde4ed] bg-white pl-11 pr-4 text-[14.5px] outline-none placeholder:text-[#6d7a8f] hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15"
                  />
                </div>
                <select aria-label="Type" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} className={selectCls} style={{ backgroundImage: CHEVRON }}>
                  <option value="">All types</option>
                  {data.types.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={selectCls} style={{ backgroundImage: CHEVRON }}>
                  <option value="">All statuses</option>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select aria-label="Owner" value={owner} onChange={(e) => { setOwner(e.target.value); setPage(1); }} className={selectCls} style={{ backgroundImage: CHEVRON }}>
                  <option value="">All owners</option>
                  {data.owners.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                <label className="grid gap-1.5 text-[13px] font-bold text-[#2e3a4d]">
                  Updated from
                  <input type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPreset(null); setPage(1); }} className={cn(dateCls, 'w-[176px]')} />
                </label>
                <label className="grid gap-1.5 text-[13px] font-bold text-[#2e3a4d]">
                  Updated to
                  <input type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPreset(null); setPage(1); }} className={cn(dateCls, 'w-[176px]')} />
                </label>
                <div className="flex items-center gap-2" role="group" aria-label="Date presets">
                  {PRESETS.map((p) => (
                    <button
                      key={p}
                      aria-pressed={preset === p}
                      onClick={() => applyPreset(p)}
                      className={cn(
                        'h-[42px] min-w-[46px] rounded-[10px] border px-3.5 text-[13px] font-extrabold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
                        preset === p ? 'border-[#9db8ff] bg-[#eef3ff] text-[#2052dc]' : 'border-[#dde4ed] bg-[#f4f7fb] text-[#2e3a4d] hover:border-[#c8d3e2]',
                      )}
                    >
                      {p}
                    </button>
                  ))}
                </div>
                <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={cn(selectCls, 'w-[170px]')} style={{ backgroundImage: CHEVRON }}>
                  <option value="updated-desc">Updated ↓</option>
                  <option value="updated-asc">Updated ↑</option>
                  <option value="title">Title A–Z</option>
                  <option value="status">Status</option>
                </select>
                {filtersActive && (
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() => { setQ(''); setType(''); setStatus(''); setOwner(''); applyPreset('ALL'); }}
                  >
                    Clear filters
                  </Button>
                )}
              </div>
            </div>
          </OsCard>

          <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,2.15fr)_minmax(0,1fr)]">
            <OsCard>
              <OsCardHeader eyebrow="BI summary" title="Outputs by type" description="Recalculates from the date-filtered report set. Click a bar to filter the register." />
              <OsCardBody className="pt-3">
                {byType.length === 0 ? (
                  <div className="grid h-[200px] place-items-center text-[13.5px] text-[#6d7a8f]">No reports in this view.</div>
                ) : (
                  <div className="h-[230px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={byType} margin={{ top: 22, right: 8, bottom: 0, left: 8 }} barCategoryGap="28%">
                        <defs>
                          <linearGradient id="biBar" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#2f68ff" />
                            <stop offset="100%" stopColor="#6f9bff" />
                          </linearGradient>
                        </defs>
                        <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: '#e1e7f0' }} tick={{ fontSize: 12.5, fill: '#5a677c' }} interval={0} />
                        <Tooltip
                          cursor={{ fill: 'rgba(36,92,255,0.06)' }}
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const p = payload[0]!.payload as { name: string; count: number };
                            return (
                              <div className="rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-2.5 text-[12.5px] shadow-[0_12px_32px_-12px_rgba(16,32,64,0.3)]">
                                <div className="font-extrabold">{p.name}</div>
                                <div className="mt-0.5 text-[#5a677c]">
                                  <b className="num text-foreground">{p.count}</b> report{p.count === 1 ? '' : 's'} · click to {type === p.name ? 'clear' : 'filter'}
                                </div>
                              </div>
                            );
                          }}
                        />
                        <Bar dataKey="count" radius={[5, 5, 0, 0]} maxBarSize={56} isAnimationActive={false} onClick={(d) => { const e = d as unknown as { name?: string; payload?: { name?: string } }; const n = e.payload?.name ?? e.name; if (!n) return; setType((t) => (t === n ? '' : n)); setPage(1); }} style={{ cursor: 'pointer' }}>
                          {byType.map((b) => (
                            <Cell key={b.name} fill="url(#biBar)" fillOpacity={type && type !== b.name ? 0.35 : 1} />
                          ))}
                          <LabelList dataKey="count" position="top" style={{ fontSize: 12.5, fontWeight: 800, fill: '#111827' }} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </OsCardBody>
            </OsCard>

            <OsCard>
              <OsCardHeader eyebrow="Publication control" title="What can block a report" />
              <OsCardBody className="pt-3">
                <ul className="divide-y divide-[#eceff4]">
                  <ControlRow
                    title="NAV / performance"
                    sub="Official period must be locked"
                    value={ctl ? (ctl.nav.state === 'current' ? 'Current' : ctl.nav.state === 'stale' ? `Stale · ${ctl.nav.ageDays}d` : 'No data') : '—'}
                    tone={ctl?.nav.state === 'current' ? 'good' : 'warn'}
                  />
                  <ControlRow
                    title="Data quality"
                    sub={ctl && ctl.dataQuality.openExceptions ? `${ctl.dataQuality.openExceptions} open reconciliation exception${ctl.dataQuality.openExceptions === 1 ? '' : 's'}` : 'No open reconciliation exceptions'}
                    value={ctl ? (ctl.dataQuality.openExceptions ? `${ctl.dataQuality.openExceptions} review${ctl.dataQuality.openExceptions === 1 ? '' : 's'}` : 'Clear') : '—'}
                    tone={ctl?.dataQuality.openExceptions ? 'warn' : 'good'}
                    href={ctl?.dataQuality.openExceptions ? '/internal/operations/reconciliation' : undefined}
                  />
                  <ControlRow
                    title="Unapproved drafts"
                    sub={ctl && ctl.awaitingApproval ? `${ctl.awaitingApproval} client-facing awaiting independent approval` : 'No client-facing drafts waiting'}
                    value={ctl ? (ctl.unapprovedDrafts ? `${ctl.unapprovedDrafts} draft${ctl.unapprovedDrafts === 1 ? '' : 's'}` : 'None') : '—'}
                    tone={ctl?.unapprovedDrafts ? 'warn' : 'good'}
                    href={ctl?.unapprovedDrafts ? '/internal/reports/investor' : undefined}
                  />
                  <ControlRow title="Human reviewer" sub="Required for client/regulatory release" value={ctl?.humanReviewer ?? '—'} tone="neutral" />
                </ul>
              </OsCardBody>
            </OsCard>
          </div>

          {/* register */}
          <OsCard className="overflow-hidden">
            <DataTable
              columns={columns}
              data={pageRows}
              loading={query.isFetching}
              meta={meta}
              onPageChange={setPage}
              onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
              onRowClick={(r) => setDocId(r.id)}
              activeId={docId ?? undefined}
              emptyTitle="No reports in this view"
              emptyDescription={filtersActive ? 'Widen the date range or clear a filter to see more reports.' : 'Statements, investor reports and notices appear here once generated.'}
            />
          </OsCard>
        </div>
      )}

      <DocumentSheet docId={docId} onClose={() => setDocId(null)} />

      <Dialog open={schedules} onOpenChange={setSchedules}>
        <DialogContent title="Report schedules" description="Scheduled and recurring publication." size="md">
          <div className="space-y-3 text-[13.5px] leading-relaxed text-[#4a5568]">
            <p>Automatic scheduling is deferred in this MVP: reports are generated on demand, approved by an independent checker and then published to the investor portal.</p>
            <p>Until schedules are available, use <b>+ Report</b> to generate statements for a statement date, and <b>Export register</b> to download the current view as CSV.</p>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setSchedules(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ControlRow({ title, sub, value, tone, href }: { title: string; sub: string; value: string; tone: 'good' | 'warn' | 'neutral'; href?: string }) {
  const inner = (
    <div className="flex items-center justify-between gap-4 py-[15px]">
      <div className="min-w-0">
        <div className="text-[14.5px] font-bold">{title}</div>
        <div className="mt-0.5 text-[13px] text-[#6d7a8f]">{sub}</div>
      </div>
      <div className={cn('num shrink-0 text-[14px] font-extrabold', tone === 'good' && 'text-[#087f5b]', tone === 'warn' && 'text-[#b4730a]')}>{value}</div>
    </div>
  );
  return <li>{href ? <Link href={href} className="block hover:bg-[#f9fbfe]">{inner}</Link> : inner}</li>;
}
