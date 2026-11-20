'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CASE_SEVERITIES, CASE_SEVERITY_LABELS, CASE_SEVERITY_TONES, CASE_STATUS_LABELS, CASE_STATUS_TONES, CASE_TYPES, CASE_TYPE_LABELS, P, formatDate } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { FilterBar, FilterSelect, SearchInput } from '@/components/nx/filters';
import { OsButton, OsCard, OsKpiCard, PillTabs, StatusChip } from '@/components/os/os-ui';
import { TONE_CHIP, Th, useStaff } from '@/components/features/operations/ops-shared';
import { CaseUpdateDialog, CloseCaseDialog } from './case-dialogs';
import { CASES_KEY, type CaseList, type ComplianceCaseRow } from './cases-types';

type View = 'active' | 'OPEN' | 'IN_REVIEW' | 'ESCALATED' | 'CLOSED' | 'all';
const VIEW_STATUS: Record<View, string | undefined> = { active: 'OPEN,IN_REVIEW,ESCALATED', OPEN: 'OPEN', IN_REVIEW: 'IN_REVIEW', ESCALATED: 'ESCALATED', CLOSED: 'CLOSED', all: undefined };
const SEV_RANK = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 } as const;
const STATUS_RANK = { ESCALATED: 0, OPEN: 1, IN_REVIEW: 2, CLOSED: 3 } as const;

/**
 * Compliance cases: opened by people or automatically (limit breach, overdue KYC review), worked through open / in review / escalated and
 * closed with a resolution. Reading needs `cases.read`; opening, updating and closing need `cases.manage` (the API enforces both).
 */
export function CasesPanel({ onNew }: { onNew: () => void }) {
  const can = useCan();
  const canManage = can(P.CASES_MANAGE);
  const [view, setView] = React.useState<View>('active');
  const [severity, setSeverity] = React.useState<string | undefined>();
  const [type, setType] = React.useState<string | undefined>();
  const [owner, setOwner] = React.useState<string | undefined>();
  const [search, setSearch] = React.useState('');
  const [q, setQ] = React.useState('');
  const [edit, setEdit] = React.useState<ComplianceCaseRow | null>(null);
  const [closing, setClosing] = React.useState<ComplianceCaseRow | null>(null);
  const staff = useStaff('/cases/owners');
  React.useEffect(() => {
    const t = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const list = useQuery({
    queryKey: [...CASES_KEY, view, severity ?? '', type ?? '', owner ?? '', q],
    queryFn: () => api<CaseList>('/cases', { query: { status: VIEW_STATUS[view], severity, type, ownerId: owner, q: q || undefined } }),
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  const c = list.data?.counts;
  const rows = React.useMemo(() => [...(list.data?.data ?? [])].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || SEV_RANK[a.severity] - SEV_RANK[b.severity] || b.createdAt.localeCompare(a.createdAt)), [list.data]);

  const tabs = [
    { key: 'active' as const, label: 'Active', count: c?.active },
    { key: 'OPEN' as const, label: 'Open', count: c?.open },
    { key: 'IN_REVIEW' as const, label: 'In review', count: c?.inReview },
    { key: 'ESCALATED' as const, label: 'Escalated', count: c?.escalated },
    { key: 'CLOSED' as const, label: 'Closed', count: c?.closed },
    { key: 'all' as const, label: 'All' },
  ];
  const ownerOptions = [{ value: 'me', label: 'Me' }, { value: 'none', label: 'Unassigned' }, ...(staff.data ?? []).map((s) => ({ value: s.id, label: s.name }))];

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Active cases" value={c?.active ?? '–'} sub="Open, in review or escalated" loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Critical / high" value={c ? `${c.critical} / ${c.high}` : '–'} sub="Among the active cases" loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Overdue" value={c?.overdue ?? '–'} sub="Past their due date" loading={list.isLoading} />
        <OsKpiCard className="[&>div]:min-h-[100px]" label="Escalated" value={c?.escalated ?? '–'} sub="Waiting for a senior decision" loading={list.isLoading} />
      </div>

      <OsCard className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-[22px] pt-[20px]">
          <div>
            <div className="os-eyebrow">Compliance cases</div>
            <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Human decision queue</h2>
            <p className="mt-1.5 max-w-[780px] text-[14px] text-[#5a677c]">
              Limit breaches and overdue KYC reviews open a case on their own and close it when the condition clears. Other cases are opened by compliance staff. Closing a case needs a resolution and is final; every change is in the audit trail.
            </p>
          </div>
          {canManage && (
            <OsButton tone="primary" onClick={onNew}>
              Open a case
            </OsButton>
          )}
        </div>
        <div className="mt-4 px-[22px]">
          <PillTabs tabs={tabs} value={view} onChange={setView} />
        </div>
        <FilterBar className="mt-3 border-t px-[22px]">
          <SearchInput value={search} onChange={setSearch} placeholder="Search cases" />
          <FilterSelect label="Severity" value={severity} onChange={setSeverity} options={CASE_SEVERITIES.map((s) => ({ value: s, label: CASE_SEVERITY_LABELS[s] }))} />
          <FilterSelect label="Type" value={type} onChange={setType} options={CASE_TYPES.map((t) => ({ value: t, label: CASE_TYPE_LABELS[t] }))} />
          <FilterSelect label="Owner" value={owner} onChange={setOwner} options={ownerOptions} />
        </FilterBar>

        {list.isLoading ? (
          <PanelSkeleton rows={5} />
        ) : list.error ? (
          <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No cases here" description={view === 'active' && !severity && !type && !owner && !q ? 'No case needs a decision right now.' : 'No case matches these filters.'} className="py-12" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-[13px]">
              <thead>
                <tr className="bg-[#fbfcfe]">
                  <Th>Case</Th>
                  <Th>Type</Th>
                  <Th>Severity</Th>
                  <Th>Status</Th>
                  <Th>Owner</Th>
                  <Th>Due</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-[#eceff2] align-top transition-colors hover:bg-[#fafbfe]">
                    <td className="px-3 py-3.5 pl-4">
                      <div className="min-w-[280px]">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-extrabold leading-snug">{r.subject}</span>
                          {r.auto && (
                            <span title="Opened by the platform from a live condition; it closes itself when the condition clears" className="rounded-[6px] border border-[#d3e0ff] bg-[#f3f7ff] px-1.5 py-px text-[10.5px] font-extrabold uppercase tracking-wide text-[#2052dc]">
                              Auto
                            </span>
                          )}
                        </div>
                        <div className="num mt-0.5 text-[12px] text-[#6d7a8f]">
                          {r.ref} · opened {formatDate(r.createdAt)} ({r.ageDays} day{r.ageDays === 1 ? '' : 's'}{r.status === 'CLOSED' ? ' to close' : ''}){r.createdBy ? ` · ${r.createdBy}` : ''}
                        </div>
                        {r.detail && (
                          <div className="mt-1 line-clamp-3 whitespace-pre-line text-[12px] text-[#5a677c]" title={r.detail}>
                            {r.detail}
                          </div>
                        )}
                        {r.resolution && (
                          <div className="mt-1 text-[12px] font-semibold text-[#087a61]">
                            Resolution: {r.resolution}
                            {r.closedAt ? ` (${formatDate(r.closedAt)}${r.closedBy ? `, ${r.closedBy}` : ''})` : ''}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-[#4b5870]">{r.typeLabel}</td>
                    <td className="px-3 py-3.5">
                      <StatusChip tone={TONE_CHIP[CASE_SEVERITY_TONES[r.severity]]}>{CASE_SEVERITY_LABELS[r.severity]}</StatusChip>
                    </td>
                    <td className="px-3 py-3.5">
                      <StatusChip tone={TONE_CHIP[CASE_STATUS_TONES[r.status]]}>{CASE_STATUS_LABELS[r.status]}</StatusChip>
                    </td>
                    <td className="px-3 py-3.5">{r.ownerName ?? <span className="text-[#9ba7b8]">Unassigned</span>}</td>
                    <td className="px-3 py-3.5">
                      {r.dueAt ? (
                        <span className={cn('num whitespace-nowrap', r.overdue && 'font-bold text-[#b32b43]')}>
                          {formatDate(r.dueAt)}
                          {r.overdue && <span className="ml-1.5 text-[11px] font-extrabold uppercase tracking-wide">Overdue</span>}
                        </span>
                      ) : (
                        <span className="text-[#9ba7b8]">No date</span>
                      )}
                    </td>
                    <td className="px-3 py-3.5 pr-4">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {r.href && (
                          <Button asChild variant="tertiary" size="sm">
                            <Link href={r.href}>Source</Link>
                          </Button>
                        )}
                        {canManage && r.status !== 'CLOSED' && (
                          <>
                            <Button variant="secondary" size="sm" onClick={() => setEdit(r)}>
                              Update
                            </Button>
                            <Button variant="primary" size="sm" onClick={() => setClosing(r)}>
                              Close
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && !canManage && <p className="border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] text-[#6d7a8f]">Your role can view cases. Opening, updating and closing needs the compliance cases permission.</p>}
      </OsCard>

      <CaseUpdateDialog row={edit} onClose={() => setEdit(null)} />
      <CloseCaseDialog row={closing} onClose={() => setClosing(null)} />
    </div>
  );
}
