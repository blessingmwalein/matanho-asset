'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { formatCompactMoney, formatDate } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';
import { IndicativeTag, OsButton, OsCard, OsCardHeader, OsKpiCard, OsPageHeader, StatusChip, UnderlineTabs } from '@/components/os/os-ui';
import { ErrorState } from '@/components/nx/layout';
import { downloadCsv } from './csv';
import { CorporateActionsTab } from './corporate-actions-tab';
import { SettlementsTab } from './settlements-tab';
import { TaskFormDialog } from './task-dialogs';
import { TasksTab } from './tasks-tab';
import { CashChart, WorkloadChart } from './ops-charts';
import type { HealthDetail, OperationsInsight, RunState, RunbookItem } from './types';

const STATE_DOT: Record<RunState, string> = { due: '#d88c16', blocked: '#d23d54', scheduled: '#315feb' };
const STATE_LABEL: Record<RunState, string> = { due: 'Due', blocked: 'Blocked', scheduled: 'Scheduled' };
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'due', label: 'Due' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'scheduled', label: 'Scheduled' },
] as const;
type Filter = (typeof FILTERS)[number]['key'];

const CAT = 'Africa/Harare';
const catDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: CAT });
/** "15:50" when the work arrived (or is due) today in CAT, otherwise "16 Nov". */
function whenLabel(iso: string): string {
  const d = new Date(iso);
  if (catDay(d) === catDay(new Date())) return d.toLocaleTimeString('en-GB', { timeZone: CAT, hour: '2-digit', minute: '2-digit', hour12: false });
  return d.toLocaleDateString('en-GB', { timeZone: CAT, day: '2-digit', month: 'short' });
}

function InfoDialog({ open, onOpenChange, title, description, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: React.ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description}>
        <div className="grid gap-3 text-[13.5px] leading-relaxed text-ink-2">{children}</div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CalendarDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (o: boolean) => void; data: OperationsInsight | undefined }) {
  const kinds = { CAPITAL_CALL: 'Capital call', DISTRIBUTION: 'Distribution', REPORTING_PERIOD: 'Reporting pack' } as const;
  const byDate = new Map<string, OperationsInsight['calendar']>();
  for (const e of data?.calendar ?? []) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Calendar" description="Real due dates over the next 14 days: capital calls, distributions and portfolio-company reporting periods. Overdue items from the last 14 days stay visible." size="lg">
        {!data ? (
          <Skeleton className="h-24 w-full" />
        ) : data.calendar.length === 0 ? (
          <p className="text-[13.5px] text-muted-foreground">Nothing falls due in the next 14 days.</p>
        ) : (
          <div className="grid gap-4">
            {[...byDate.entries()].map(([date, entries]) => (
              <section key={date}>
                <h3 className="mb-1.5 text-[12.5px] font-extrabold uppercase tracking-[0.06em] text-[#4a5568]">
                  {formatDate(date)}
                  {date === data.today && <span className="ml-2 text-[#245cff]">Today</span>}
                </h3>
                <ul className="overflow-hidden rounded-[12px] border border-border">
                  {entries.map((e, i) => (
                    <li key={`${e.title}-${i}`} className="flex items-start justify-between gap-3 border-b border-border-soft px-3.5 py-2.5 last:border-b-0">
                      <div className="min-w-0">
                        <Link href={e.href} onClick={() => onOpenChange(false)} className="text-[13.5px] font-bold hover:text-[#245cff] hover:underline">
                          {e.title}
                        </Link>
                        <div className="text-[12.5px] text-muted-foreground">{e.detail}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {e.overdue && <StatusChip tone="red">Overdue</StatusChip>}
                        <StatusChip tone="grey">{kinds[e.kind]}</StatusChip>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Runbook({ items, loading }: { items: RunbookItem[] | undefined; loading: boolean }) {
  const [filter, setFilter] = React.useState<Filter>('all');
  const shown = (items ?? []).filter((r) => filter === 'all' || r.state === filter);
  return (
    <OsCard className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 px-[22px] pt-[20px]">
        <div>
          <div className="os-eyebrow">Today&apos;s runbook</div>
          <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">What the team needs to do next</h2>
          <p className="mt-1.5 text-[14px] text-[#5a677c]">Time-ordered tasks built from live work, with dependency, accountable owner and state.</p>
        </div>
        <div role="tablist" aria-label="Runbook filter" className="flex gap-2">
          {FILTERS.map((f) => (
            <button key={f.key} role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)} className={cn('h-[36px] rounded-[10px] border px-4 text-[13.5px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', filter === f.key ? 'border-[#cfdcff] bg-[#e8efff] text-[#2358ee]' : 'border-[#e1e7f0] bg-[#f9fbfe] text-[#4b5870] hover:bg-white')}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 px-[22px] pb-[14px]">
        {loading ? (
          <div className="grid gap-3 py-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <p className="py-10 text-center text-[14px] text-[#6d7a8f]">{filter === 'all' ? 'No outstanding work. The runbook fills from custodian submissions, reconciliation exceptions, reporting packs, capital calls, reports awaiting approval and applications.' : `No ${filter} tasks right now.`}</p>
        ) : (
          <ul>
            {shown.map((r) => (
              <li key={r.id} className="border-b border-[#eceff4] last:border-b-0">
                <Link href={r.href} className="grid grid-cols-[58px_14px_minmax(0,1fr)_auto] items-start gap-x-3 py-3.5 outline-none transition-colors hover:bg-[#fafbfe] focus-visible:bg-[#f1f5ff]">
                  <span className="num pt-px text-[14px] font-extrabold" title="When the work arrived, or the due cut-off">
                    {whenLabel(r.at)}
                  </span>
                  <span className="mt-[7px] size-[9px] rounded-full" style={{ background: STATE_DOT[r.state] }} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-[14px] font-extrabold leading-snug">{r.title}</span>
                    <span className="mt-0.5 block text-[13px] text-[#6d7a8f]">{r.detail}</span>
                  </span>
                  <span className="pt-0.5 text-[12px] text-[#6d7a8f]">{STATE_LABEL[r.state]}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </OsCard>
  );
}

function Tile({ label, pct, note, indicative, loading }: { label: string; pct: number | undefined; note: string; indicative?: boolean; loading: boolean }) {
  return (
    <div className="rounded-[12px] border border-[#dde4ed] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="os-label !text-[11px]">{label}</div>
        {indicative && <IndicativeTag />}
      </div>
      {loading ? (
        <Skeleton className="mt-2 h-5 w-24" />
      ) : (
        <>
          <div className="num mt-1.5 text-[16px] font-extrabold">{pct}% ready</div>
          <div className="mt-1 min-h-[34px] text-[13px] leading-snug text-[#6d7a8f]">{note}</div>
          <div className="mt-2 h-[5px] overflow-hidden rounded-full bg-[#e9eef6]">
            <div className="h-full rounded-full bg-[linear-gradient(90deg,#2864ff,#08a8ba)] transition-[width] duration-700" style={{ width: `${Math.max(2, Math.min(100, pct ?? 0))}%` }} />
          </div>
        </>
      )}
    </div>
  );
}

type OpsTab = 'overview' | 'tasks' | 'settlements' | 'actions';
const TAB_KEYS: OpsTab[] = ['overview', 'tasks', 'settlements', 'actions'];

export function OperationsView() {
  const q = useQuery({ queryKey: ['insights', 'operations'], queryFn: () => api<OperationsInsight>('/insights/operations'), refetchInterval: 60_000 });
  const health = useQuery({ queryKey: ['os-health', 'detail'], queryFn: () => api<HealthDetail>('/health'), refetchInterval: 60_000, retry: false });
  const d = q.data;
  const [calendar, setCalendar] = React.useState(false);
  const [taskOpen, setTaskOpen] = React.useState(false);
  const [caCreate, setCaCreate] = React.useState(false);
  const [info, setInfo] = React.useState<null | 'valuation'>(null);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tabParam = params.get('tab') as OpsTab | null;
  const tab: OpsTab = tabParam && TAB_KEYS.includes(tabParam) ? tabParam : 'overview';
  const setTab = (t: OpsTab) => router.replace(t === 'overview' ? pathname : `${pathname}?tab=${t}`, { scroll: false });

  const exportRunbook = () => {
    if (!d) return;
    downloadCsv(`operations-runbook-${d.today}.csv`, [
      ['Time', 'State', 'Area', 'Task', 'Detail', 'Reference', 'Link'],
      ...d.runbook.map((r) => [whenLabel(r.at), STATE_LABEL[r.state], r.area, r.title, r.detail, r.ref, r.href]),
    ]);
  };

  const h = health.data;
  const healthy = h?.status === 'ok';
  const k = d?.kpis;
  const dep = d?.closeDependencies;
  const tabs = [
    { key: 'overview' as const, label: 'Control tower' },
    { key: 'tasks' as const, label: 'Tasks' },
    { key: 'settlements' as const, label: 'Settlements', count: k?.settlementExposure.unsettled },
    { key: 'actions' as const, label: 'Corporate actions', count: k?.corporateActions.count },
  ];

  return (
    <div>
      <OsPageHeader
        eyebrow="Today's operating day · deadlines · dependencies · hand-offs"
        title="Operations Control"
        description="A responsive control tower for settlement, cash, corporate actions, valuation and close. Work is ordered by deadline and dependency, with reconciliations kept as an independent control function."
        actions={
          <>
            <OsButton onClick={() => setCalendar(true)}>Calendar</OsButton>
            <OsButton onClick={exportRunbook} disabled={!d}>
              Export runbook
            </OsButton>
            <OsButton tone="primary" onClick={() => setTaskOpen(true)}>
              <Plus /> Operations task
            </OsButton>
          </>
        }
      />

      <UnderlineTabs tabs={tabs} value={tab} onChange={setTab} className="mb-4" />

      {tab === 'tasks' && <TasksTab onNew={() => setTaskOpen(true)} />}
      {tab === 'settlements' && <SettlementsTab />}
      {tab === 'actions' && <CorporateActionsTab createOpen={caCreate} onCreateOpenChange={setCaCreate} />}

      {tab !== 'overview' ? null : q.error ? (
        <OsCard>
          <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />
        </OsCard>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
            <OsKpiCard className="[&>div]:min-h-[100px]" label="Due today" value={k?.dueToday.value ?? '–'} sub={k ? `${k.dueToday.blocked} blocked · ${k.dueToday.due} due` : ''} loading={q.isLoading} />
            <OsKpiCard className="[&>div]:min-h-[100px]" label="Settlement exposure" value={k ? formatCompactMoney(k.settlementExposure.amount, k.settlementExposure.currency, { digits: 0 }) : '–'} sub={k ? `${k.settlementExposure.unsettled} unsettled trade${k.settlementExposure.unsettled === 1 ? '' : 's'}${k.settlementExposure.failed ? ` · ${k.settlementExposure.failed} failed` : ''}${k.settlementExposure.overdue ? ` · ${k.settlementExposure.overdue} overdue` : ''}` : ''} loading={q.isLoading} href="/internal/operations?tab=settlements" />
            <OsKpiCard className="[&>div]:min-h-[100px]" label="Cash deadlines" value={k?.cashDeadlines.count ?? '–'} sub={k ? `${formatCompactMoney(k.cashDeadlines.gross, k.cashDeadlines.currency, { digits: 1 })} gross flows${k.cashDeadlines.overdue ? ` · ${k.cashDeadlines.overdue} overdue` : ''}` : ''} loading={q.isLoading} href="/internal/portfolios" />
            <OsKpiCard className="[&>div]:min-h-[100px]" label="Corporate actions" value={k?.corporateActions.count ?? '–'} sub={k ? `${k.corporateActions.due} payable now` : ''} loading={q.isLoading} href="/internal/operations?tab=actions" />
            <OsKpiCard className="[&>div]:min-h-[100px]" label="Close blockers" value={k?.closeBlockers.value ?? '–'} sub={k ? `${k.closeBlockers.openExceptions} recon · ${k.closeBlockers.packsToReview} pack review${k.closeBlockers.failedSettlements ? ` · ${k.closeBlockers.failedSettlements} failed settlement${k.closeBlockers.failedSettlements === 1 ? '' : 's'}` : ''}` : ''} loading={q.isLoading} href="/internal/operations/reconciliation" />
            <OsKpiCard className="[&>div]:min-h-[100px]" label="Service health" value={health.isLoading ? '–' : healthy ? 'Operational' : 'Degraded'} sub={healthy ? `Database ${h?.database ?? 'up'} · storage ${h?.storage ?? 'ok'}` : 'Check the API and database'} loading={health.isLoading} />
          </div>

          <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,2.25fr)_minmax(0,1fr)]">
            <Runbook items={d?.runbook} loading={q.isLoading} />

            <OsCard className="overflow-hidden">
              <OsCardHeader eyebrow="Close dependencies" title="What can stop the day from closing" description="Readiness is derived from the owning control process." />
              <div className="grid gap-3 px-[22px] pt-4 sm:grid-cols-2">
                <Tile label="Settlement" pct={dep?.settlement.pct} note={dep ? `${dep.settlement.openExceptions} break${dep.settlement.openExceptions === 1 ? '' : 's'} in Reconciliations · ${dep.settlement.unreconciled} awaiting matching` : ''} loading={q.isLoading} />
                <Tile label="Cash" pct={dep?.cash.pct} note={dep ? (dep.cash.outstanding === 0 ? 'No capital calls outstanding' : `${dep.cash.outstanding} outstanding · ${dep.cash.overdue} overdue`) : ''} loading={q.isLoading} />
                <Tile label="Valuation" pct={dep?.valuation.pct} note={dep ? (dep.valuation.packsAwaitingReview === 0 ? 'No company packs awaiting review' : `${dep.valuation.packsAwaitingReview} company pack${dep.valuation.packsAwaitingReview === 1 ? '' : 's'} awaiting review`) : ''} loading={q.isLoading} />
                <Tile label="Accounting" pct={dep?.accounting.pct} note={dep?.accounting.note ?? ''} indicative loading={q.isLoading} />
              </div>
              <ul className="mt-3 px-[22px] pb-[18px]">
                <li className="border-t border-[#eceff4] py-3.5">
                  <Link href="/internal/operations/reconciliation" className="group flex items-start justify-between gap-3">
                    <span>
                      <span className="block text-[14px] font-extrabold group-hover:text-[#245cff]">Open Reconciliations</span>
                      <span className="block text-[13px] text-[#6d7a8f]">Work genuine external-book differences</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[12.5px] font-extrabold text-[#245cff]">{k ? `${k.closeBlockers.openExceptions} open →` : ''}</span>
                  </Link>
                </li>
                <li className="border-t border-[#eceff4] py-3.5">
                  <button type="button" onClick={() => setInfo('valuation')} className="group flex w-full items-start justify-between gap-3 text-left">
                    <span>
                      <span className="block text-[14px] font-extrabold group-hover:text-[#245cff]">Open NAV &amp; Valuation</span>
                      <span className="block text-[13px] text-[#6d7a8f]">Resolve pricing and release NAV</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[12.5px] font-extrabold text-[#245cff]">{dep ? `${dep.valuation.packsAwaitingReview} pack${dep.valuation.packsAwaitingReview === 1 ? '' : 's'} →` : ''}</span>
                  </button>
                </li>
                <li className="border-t border-[#eceff4] pt-3.5">
                  <button type="button" onClick={() => setTab('actions')} className="group flex w-full items-start justify-between gap-3 text-left">
                    <span>
                      <span className="block text-[14px] font-extrabold group-hover:text-[#245cff]">Corporate Actions</span>
                      <span className="block text-[13px] text-[#6d7a8f]">Complete elections and entitlements</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[12.5px] font-extrabold text-[#245cff]">{k ? `${k.corporateActions.due} payable →` : ''}</span>
                  </button>
                </li>
              </ul>
            </OsCard>
          </div>

          <div className="mt-4 grid items-start gap-4 xl:grid-cols-2">
            <OsCard className="overflow-hidden">
              <OsCardHeader eyebrow="Workload profile" title="Operating workload by hour" description="Task counts at the end of each operating hour, from task timestamps and staff actions in the audit log. Hours still to come are empty." actions={<StatusChip tone="blue">Today · CAT</StatusChip>} />
              {d ? <WorkloadChart hours={d.workload.hours} /> : <Skeleton className="m-5 h-[360px]" />}
            </OsCard>
            <OsCard className="overflow-hidden">
              <OsCardHeader eyebrow="Cash deadlines" title="Cash movement by event" indicative={!!d && (!!d.cashChart.indicative || d.cashChart.events.some((e) => e.indicative))} description="Capital events, unsettled trades and forecast fees, all from your records (next 14 days and anything overdue)." actions={<StatusChip tone="blue">{d?.cashChart.currency === 'USD' ? 'US$ m' : (d?.cashChart.currency ?? 'US$ m')}</StatusChip>} />
              {d ? <CashChart events={d.cashChart.events} currency={d.cashChart.currency} /> : <Skeleton className="m-5 h-[360px]" />}
            </OsCard>
          </div>
        </>
      )}

      <CalendarDialog open={calendar} onOpenChange={setCalendar} data={d} />

      <TaskFormDialog open={taskOpen} onOpenChange={setTaskOpen} />
      <InfoDialog open={info === 'valuation'} onOpenChange={(o) => !o && setInfo(null)} title="NAV & valuation" description="Informational: there is no NAV workflow in this release.">
        <p>Valuations in the MVP are simplified (quantity times price) and there is no pricing exception or NAV release workflow. The valuation readiness figure on this page reflects portfolio-company reporting packs that have been accepted.</p>
        <Link href="/internal/companies/submissions" onClick={() => setInfo(null)} className="font-bold text-[#245cff] hover:underline">
          Open company reporting →
        </Link>
      </InfoDialog>
    </div>
  );
}
