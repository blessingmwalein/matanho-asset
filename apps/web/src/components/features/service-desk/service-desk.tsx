'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { P, formatCompactMoney } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCan } from '@/lib/session';
import { Skeleton } from '@/components/ui/controls';
import { ErrorState, EmptyState } from '@/components/nx/layout';
import { OsButton, OsCard, OsCardHeader, OsKpiCard, OsLink, OsPageHeader, PillTabs } from '@/components/os/os-ui';
import { RequestsPanel } from './requests-panel';
import { SignaturesPanel } from './signatures-panel';
import { CapitalEventDialog, SecureMessageDialog, ServiceRequestDialog } from './service-dialogs';
import type { ServiceDeskData, WorkCategory, WorkItem } from './types';

const DOT: Record<WorkItem['dot'], string> = { red: 'bg-[#d23d54]', amber: 'bg-[#d88c16]', blue: 'bg-[#315feb]', grey: 'bg-[#8a98aa]' };
const CATEGORY_LABEL: Record<WorkCategory, string> = { money: 'Money', publications: 'Publication', requests: 'Request', signatures: 'Signature', kyc: 'KYC / access' };
const FILTERS: Array<{ key: 'all' | WorkCategory; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'money', label: 'Money' },
  { key: 'publications', label: 'Publications' },
  { key: 'requests', label: 'Requests' },
  { key: 'signatures', label: 'Signatures' },
  { key: 'kyc', label: 'KYC / access' },
];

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

function WorkQueue({ items }: { items: WorkItem[] }) {
  const router = useRouter();
  const [filter, setFilter] = React.useState<'all' | WorkCategory>('all');
  const [q, setQ] = React.useState('');

  const counts = React.useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const i of items) c[i.category] = (c[i.category] ?? 0) + 1;
    return c;
  }, [items]);

  const shown = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((i) => (filter === 'all' || i.category === filter) && (!needle || `${i.title} ${i.detail}`.toLowerCase().includes(needle)));
  }, [items, filter, q]);

  return (
    <OsCard className="flex flex-col">
      <div className="flex flex-wrap items-start justify-between gap-4 px-[22px] pt-[20px]">
        <div className="min-w-0">
          <div className="os-eyebrow">My work</div>
          <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">What needs attention next</h2>
          <p className="mt-1.5 text-[14px] text-[#5a677c]">One prioritised queue across capital activity, requests, signatures, publications and access.</p>
        </div>
        <div className="relative w-full max-w-[330px]">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-[16px] -translate-y-1/2 text-[#6d7a8f]" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search work or investor"
            aria-label="Search work or investor"
            className="h-[48px] w-full rounded-[12px] border border-[#dde4ed] bg-white pl-11 pr-4 text-[14px] outline-none placeholder:text-[#6d7a8f] hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15"
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2 px-[22px] pt-4" role="group" aria-label="Filter work by category">
        {FILTERS.map((f) => (
          <Chip key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
            <span className="num ml-1.5 text-[12px] opacity-60">{counts[f.key] ?? 0}</span>
          </Chip>
        ))}
      </div>
      {shown.length === 0 ? (
        <EmptyState title="Nothing to action" description={items.length ? 'No work items match this filter.' : 'Calls, publications, requests and KYC reviews will queue here.'} className="py-12" />
      ) : (
        <ul className="nx-scroll mt-3 max-h-[440px] divide-y divide-[#eceff4] overflow-y-auto border-t border-[#eceff4]">
          {shown.map((w) => (
            <li key={w.id} className="group flex items-start gap-3.5 px-[22px] py-[15px] transition-colors hover:bg-[#f9fbfe]">
              <span className={cn('mt-[7px] size-[9px] shrink-0 rounded-full', DOT[w.dot])} aria-hidden />
              <Link href={w.href} className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-bold">{w.title}</span>
                <span className="mt-0.5 block truncate text-[13px] text-[#6d7a8f]">{w.detail}</span>
              </Link>
              <div className="shrink-0 text-right">
                <div className="num text-[13.5px] font-bold">{w.due}</div>
                <div className="text-[13px] text-[#6d7a8f]">{CATEGORY_LABEL[w.category]}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex justify-end border-t border-[#eceff4] px-[22px] py-3">
        <button onClick={() => router.push('/internal/onboarding')} className="text-[13.5px] font-bold text-[#245cff] hover:underline">
          Open onboarding queue →
        </button>
      </div>
    </OsCard>
  );
}

function QuickActions({ onCapital, onGo }: { onCapital: () => void; onGo?: (t: Tab) => void }) {
  const rows: Array<{ title: string; sub: string; cta: string; href?: string; onClick?: () => void }> = [
    ...(onGo
      ? [
          { title: 'Answer investor requests', sub: 'Threads, internal notes, SLA clock', cta: 'Open', onClick: () => onGo('requests') },
          { title: 'Request a signature', sub: 'Typed-name acknowledgement of a document', cta: 'Start', onClick: () => onGo('signatures') },
        ]
      : []),
    { title: 'Review KYC / access restriction', sub: 'Client evidence, screening and activation', cta: 'Open', href: '/internal/onboarding' },
    { title: 'Publish investor report', sub: 'Approved report → entitled recipients', cta: 'Open', href: '/internal/reports/investor' },
    { title: 'Create capital call / distribution', sub: 'Amount, LP allocation, notice, cash matching', cta: 'Start', onClick: onCapital },
    { title: 'Find client document', sub: 'Mandate, signature, tax or correspondence', cta: 'Open', href: '/internal/documents' },
  ];
  return (
    <OsCard className="flex flex-col">
      <OsCardHeader eyebrow="Quick actions" title="Common service jobs" description="Open the right workflow directly." />
      <ul className="mt-3 divide-y divide-[#eceff4] px-[22px] pb-3">
        {rows.map((r) => {
          const body = (
            <>
              <span className="min-w-0">
                <span className="block text-[14.5px] font-bold">{r.title}</span>
                <span className="mt-0.5 block text-[13px] text-[#6d7a8f]">{r.sub}</span>
              </span>
              <span className="shrink-0 whitespace-nowrap text-[14px] font-bold text-[#245cff] group-hover:underline">{r.cta} →</span>
            </>
          );
          return (
            <li key={r.title}>
              {r.href ? (
                <Link href={r.href} className="group flex items-center justify-between gap-4 py-[17px]">
                  {body}
                </Link>
              ) : (
                <button onClick={r.onClick} className="group flex w-full items-center justify-between gap-4 py-[17px] text-left">
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </OsCard>
  );
}

function Investor360({ data }: { data: ServiceDeskData['investors'] }) {
  const [all, setAll] = React.useState(false);
  const rows = all ? data : data.slice(0, 6);
  return (
    <OsCard>
      <div className="flex items-start justify-between gap-4 px-[22px] pt-[20px]">
        <div className="min-w-0">
          <div className="os-eyebrow">Relationships</div>
          <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Investor 360 without losing service context</h2>
          <p className="mt-1.5 text-[14px] text-[#5a677c]">Click any relationship to see money, publications, access and the next obligation.</p>
        </div>
        <OsButton asChild className="h-[44px] text-[14px] font-semibold">
          <Link href="/internal/onboarding">+ Investor</Link>
        </OsButton>
      </div>
      {data.length === 0 ? (
        <EmptyState title="No investor relationships yet" description="Approved onboarding applications appear here." className="py-12" />
      ) : (
        <ul className="mt-3 divide-y divide-[#eceff4] border-t border-[#eceff4]">
          {rows.map((i) => (
            <li key={i.id}>
              <Link href={`/internal/investors/${i.id}`} className="group flex items-center gap-4 px-[22px] py-[15px] transition-colors hover:bg-[#f9fbfe]">
                <span className="grid size-[46px] shrink-0 place-items-center rounded-[12px] bg-[#eaf0ff] text-[14px] font-extrabold text-[#2052dc]">{i.initials}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-bold group-hover:text-primary">{i.name}</span>
                  <span className="mt-0.5 block truncate text-[13px] text-[#6d7a8f]">
                    {i.ref} · {i.mandate}
                    {i.manager ? ` · ${i.manager}` : ''}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-[13.5px] font-bold">{i.next.label}</span>
                  <span className="mt-0.5 block text-[13px] text-[#6d7a8f]">
                    {i.next.when} · {i.state}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.length > 6 && (
        <div className="flex justify-between border-t border-[#eceff4] px-[22px] py-3">
          <button onClick={() => setAll((v) => !v)} className="text-[13.5px] font-bold text-[#245cff] hover:underline">
            {all ? 'Show fewer' : `Show all ${data.length} relationships`}
          </button>
          <OsLink href="/internal/investors">Investor register</OsLink>
        </div>
      )}
    </OsCard>
  );
}

type Tab = 'overview' | 'requests' | 'signatures';

export function ServiceDesk() {
  return (
    <React.Suspense fallback={null}>
      <Desk />
    </React.Suspense>
  );
}

function Desk() {
  const can = useCan();
  const params = useSearchParams();
  const canDesk = can(P.SERVICEDESK_MANAGE);
  const initialTab = params.get('tab');
  const [tab, setTab] = React.useState<Tab>(canDesk && (initialTab === 'requests' || initialTab === 'signatures') ? initialTab : 'overview');
  const [dialog, setDialog] = React.useState<'message' | 'request' | 'capital' | null>(null);
  const canManage = can(P.INVESTORS_MANAGE);
  const tabs = [
    { key: 'overview' as const, label: 'Overview' },
    ...(canDesk ? [{ key: 'requests' as const, label: 'Requests' }, { key: 'signatures' as const, label: 'Signatures' }] : []),
  ];

  return (
    <>
      <OsPageHeader
        eyebrow="Relationships · money · publications · requests · portal access"
        title="Investor Services"
        description="Start with the investor or the work item. The service desk shows the next human action, the client context, money movement, documents and access status without making teams hunt across modules."
        actions={
          <>
            <OsButton asChild>
              <Link href="/internal/investors">Investor portal</Link>
            </OsButton>
            {canManage && <OsButton onClick={() => setDialog('message')}>New secure message</OsButton>}
            {canDesk && (
              <OsButton tone="primary" onClick={() => setDialog('request')}>
                + Service request
              </OsButton>
            )}
          </>
        }
      />

      {tabs.length > 1 && <PillTabs tabs={tabs} value={tab} onChange={setTab} className="mb-4" />}

      {tab === 'overview' && <Overview onCapital={() => setDialog('capital')} canTabs={canDesk} onGo={setTab} />}
      {tab === 'requests' && canDesk && <RequestsPanel initialId={params.get('request')} />}
      {tab === 'signatures' && canDesk && <SignaturesPanel canManage={canDesk} />}

      <SecureMessageDialog open={dialog === 'message'} onOpenChange={(o) => !o && setDialog(null)} />
      <ServiceRequestDialog open={dialog === 'request'} onOpenChange={(o) => !o && setDialog(null)} />
      <CapitalEventDialog open={dialog === 'capital'} onOpenChange={(o) => !o && setDialog(null)} />
    </>
  );
}

function Overview({ onCapital, canTabs, onGo }: { onCapital: () => void; canTabs: boolean; onGo: (t: Tab) => void }) {
  const query = useQuery({ queryKey: ['service-desk'], queryFn: () => api<ServiceDeskData>('/insights/service-desk'), refetchInterval: 60_000 });
  const d = query.data;
  const k = d?.kpis;

  if (query.isLoading) {
    return (
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-[112px] rounded-[14px]" />
          ))}
        </div>
        <Skeleton className="h-[480px] rounded-[14px]" />
      </div>
    );
  }
  if (query.error || !d || !k) {
    return (
      <OsCard>
        <ErrorState message={(query.error as Error | null)?.message} onRetry={() => query.refetch()} />
      </OsCard>
    );
  }
  const hours = k.sla.medianFirstResponseHours;
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">
        <OsKpiCard
          label="Needs action today"
          value={k.needsAction.total}
          sub={`${k.needsAction.money} money · ${k.needsAction.docs} docs · ${k.needsAction.kyc} KYC/access${k.needsAction.requests ? ` · ${k.needsAction.requests} requests` : ''}${k.needsAction.signatures ? ` · ${k.needsAction.signatures} signatures` : ''}`}
        />
        <OsKpiCard label="Money due in" value={formatCompactMoney(k.moneyIn.amount)} sub={`${k.moneyIn.count} investor obligation${k.moneyIn.count === 1 ? '' : 's'}`} />
        <OsKpiCard label="Money due out" value={formatCompactMoney(k.moneyOut.amount)} sub={`${k.moneyOut.count} distribution${k.moneyOut.count === 1 ? '' : 's'} pending`} />
        <OsKpiCard label="Publication queue" value={k.publicationQueue.count} sub={`${k.publicationQueue.draft} draft · ${k.publicationQueue.approved} approved`} />
        <OsKpiCard
          label="Open requests"
          value={k.openRequests.count}
          sub={k.openRequests.count ? `${k.openRequests.breached} SLA breached · ${k.openRequests.dueSoon} due soon · oldest ${k.openRequests.oldestAge?.replace(' old', '')}` : 'No open requests'}
        />
        <OsKpiCard label="Service risk" value={k.serviceRisk.count} sub={`${k.serviceRisk.overdue} overdue · ${k.serviceRisk.expiring} expiring KYC`} tint="pink" />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <OsKpiCard label="Answered within SLA" value={k.sla.withinSlaPct === null ? '—' : `${k.sla.withinSlaPct}%`} sub={k.sla.judged ? `${k.sla.judged} request${k.sla.judged === 1 ? '' : 's'} · last ${k.sla.windowDays} days` : 'No requests to judge yet'} />
        <OsKpiCard label="Median first response" value={hours === null ? '—' : hours < 1 ? `${Math.round(hours * 60)} min` : `${hours} h`} sub="Request to first staff reply, from message timestamps" />
        <OsKpiCard label="Signatures awaiting" value={k.signatures.pending} sub={`${k.signatures.dueSoon} due within 2 days · typed-name acknowledgements`} />
      </div>

      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,2.14fr)_minmax(0,1fr)]">
        <WorkQueue items={d.work} />
        <QuickActions onCapital={onCapital} onGo={canTabs ? onGo : undefined} />
      </div>

      <Investor360 data={d.investors} />
    </div>
  );
}
