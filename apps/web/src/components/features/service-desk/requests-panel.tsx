'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { formatDateTime } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useSession } from '@/lib/session';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { OsCard, OsKpiCard, StatusChip } from '@/components/os/os-ui';
import { RequestSheet } from './request-sheet';
import { PRIORITY_TONE, STATUS_TONE, SlaBadge } from './sla-badge';
import type { RequestList, RequestSummary } from './types';

type View = 'open' | 'WAITING_CLIENT' | 'closed' | 'all';
const VIEWS: Array<{ key: View; label: string }> = [
  { key: 'open', label: 'Open' },
  { key: 'WAITING_CLIENT', label: 'Waiting for client' },
  { key: 'closed', label: 'Resolved & closed' },
  { key: 'all', label: 'All' },
];
type Who = 'all' | 'mine' | 'unassigned';

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'h-[38px] rounded-[10px] border px-4 text-[13.5px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
        active ? 'border-[#9db8ff] bg-[#eef3ff] text-[#2052dc]' : 'border-[#e1e7f0] bg-white text-[#2e3a4d] hover:border-[#c8d3e2]',
      )}
    >
      {children}
    </button>
  );
}

/** Most urgent first: breached, then due soon, then oldest. Closed items sink. */
const RANK: Record<RequestSummary['sla'], number> = { BREACHED: 0, DUE_SOON: 1, ON_TRACK: 2, NONE: 3, MISSED: 4, MET: 5 };

/** Staff request queue: real two-way requests with their response-time clock. A row opens the thread. */
export function RequestsPanel({ initialId }: { initialId?: string | null }) {
  const me = useSession().data?.id;
  const [view, setView] = React.useState<View>('open');
  const [who, setWho] = React.useState<Who>('all');
  const [q, setQ] = React.useState('');
  const [openId, setOpenId] = React.useState<string | null>(initialId ?? null);
  React.useEffect(() => {
    if (initialId) setOpenId(initialId);
  }, [initialId]);

  // one fetch for everything; the filters below are applied on the loaded set so the counts stay honest
  const query = useQuery({ queryKey: ['service-desk-requests'], queryFn: () => api<RequestList>('/service-desk/requests'), refetchInterval: 60_000 });
  const all = query.data?.data ?? [];

  const open = all.filter((r) => r.status === 'OPEN' || r.status === 'IN_PROGRESS' || r.status === 'WAITING_CLIENT');
  const shown = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all
      .filter((r) => (view === 'all' ? true : view === 'open' ? r.status === 'OPEN' || r.status === 'IN_PROGRESS' : view === 'closed' ? r.status === 'RESOLVED' || r.status === 'CLOSED' : r.status === view))
      .filter((r) => (who === 'all' ? true : who === 'unassigned' ? !r.ownerId : r.ownerId === me))
      .filter((r) => !needle || `${r.subject} ${r.ref} ${r.investor.name}`.toLowerCase().includes(needle))
      .sort((a, b) => RANK[a.sla] - RANK[b.sla] || a.createdAt.localeCompare(b.createdAt));
  }, [all, view, who, q, me]);

  const count = (v: View) => (v === 'all' ? all.length : v === 'open' ? all.filter((r) => r.status === 'OPEN' || r.status === 'IN_PROGRESS').length : v === 'closed' ? all.filter((r) => r.status === 'RESOLVED' || r.status === 'CLOSED').length : all.filter((r) => r.status === v).length);

  return (
    <div className="grid gap-4">
      {query.isLoading ? (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-[108px] rounded-[14px]" />
            ))}
          </div>
          <Skeleton className="h-[420px] rounded-[14px]" />
        </>
      ) : query.error ? (
        <OsCard>
          <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />
        </OsCard>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <OsKpiCard label="Open requests" value={open.length} sub={`${count('WAITING_CLIENT')} waiting for the client`} />
            <OsKpiCard label="SLA breached" value={open.filter((r) => r.sla === 'BREACHED').length} sub="Not answered in time" tint="pink" />
            <OsKpiCard label="Due soon" value={open.filter((r) => r.sla === 'DUE_SOON').length} sub="Answer before the clock runs out" />
            <OsKpiCard label="Unassigned" value={open.filter((r) => !r.ownerId).length} sub="No owner yet" />
          </div>

          <OsCard className="flex flex-col">
            <div className="flex flex-wrap items-start justify-between gap-4 px-[22px] pt-[20px]">
              <div className="min-w-0">
                <div className="os-eyebrow">Investor requests</div>
                <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Request queue</h2>
                <p className="mt-1.5 text-[14px] text-[#5a677c]">Requests raised in the portal or logged by staff. The response clock uses the targets in Settings. Open a request to read the thread and reply.</p>
              </div>
              <div className="relative w-full max-w-[330px]">
                <Search className="pointer-events-none absolute left-4 top-1/2 size-[16px] -translate-y-1/2 text-[#6d7a8f]" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search subject, reference or investor"
                  aria-label="Search requests"
                  className="h-[48px] w-full rounded-[12px] border border-[#dde4ed] bg-white pl-11 pr-4 text-[14px] outline-none placeholder:text-[#6d7a8f] hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 px-[22px] pt-4" role="group" aria-label="Filter requests">
              {VIEWS.map((v) => (
                <Chip key={v.key} active={view === v.key} onClick={() => setView(v.key)}>
                  {v.label}
                  <span className="num ml-1.5 text-[12px] opacity-60">{count(v.key)}</span>
                </Chip>
              ))}
              <span className="mx-1 hidden h-6 w-px bg-[#e1e7f0] sm:block" />
              {(['all', 'mine', 'unassigned'] as const).map((w) => (
                <Chip key={w} active={who === w} onClick={() => setWho(w)}>
                  {w === 'all' ? 'Anyone' : w === 'mine' ? 'Mine' : 'Unassigned'}
                </Chip>
              ))}
            </div>

            {shown.length === 0 ? (
              <EmptyState title="No requests here" description={all.length ? 'No requests match these filters.' : 'Requests raised by investors in the portal, or logged by staff, will appear here.'} className="py-12" />
            ) : (
              <ul className="nx-scroll mt-3 max-h-[560px] divide-y divide-[#eceff4] overflow-y-auto border-t border-[#eceff4]">
                {shown.map((r) => (
                  <li key={r.id}>
                    <button onClick={() => setOpenId(r.id)} className={cn('group flex w-full flex-wrap items-start gap-x-4 gap-y-2 px-[22px] py-[15px] text-left transition-colors hover:bg-[#f9fbfe] focus-visible:bg-[#f9fbfe] focus-visible:outline-none', openId === r.id && 'bg-[#f4f8ff]')}>
                      <span className="min-w-0 flex-1 basis-[320px]">
                        <span className="block truncate text-[14.5px] font-bold group-hover:text-primary">{r.subject}</span>
                        <span className="mt-0.5 block truncate text-[13px] text-[#6d7a8f]">
                          {r.investor.name} · {r.ref}
                          {r.category ? ` · ${r.category}` : ''}
                        </span>
                        {r.lastMessage && (
                          <span className="mt-1 block truncate text-[12.5px] text-[#6d7a8f]">
                            <b className="font-semibold text-[#4b5870]">{r.lastMessage.internal ? 'Internal note' : r.lastMessage.authorType === 'STAFF' ? 'Staff' : 'Investor'}:</b> {r.lastMessage.preview}
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                        <StatusChip tone={PRIORITY_TONE[r.priority]}>{r.priorityLabel}</StatusChip>
                        <StatusChip tone={STATUS_TONE[r.status]}>{r.statusLabel}</StatusChip>
                        <SlaBadge request={r} />
                      </span>
                      <span className="w-[150px] shrink-0 text-right text-[12.5px] text-[#6d7a8f]">
                        <span className="block font-semibold text-[#4b5870]">{r.owner?.name ?? 'Unassigned'}</span>
                        <span className="num block">{formatDateTime(r.updatedAt)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </OsCard>
        </>
      )}
      <RequestSheet requestId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
