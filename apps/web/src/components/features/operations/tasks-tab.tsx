'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, ChevronDown, Link2, Pencil, RefreshCw } from 'lucide-react';
import { OPS_CATEGORIES, OPS_CATEGORY_LABELS, OPS_PRIORITY_LABELS, OPS_PRIORITY_TONES, OPS_TASK_STATUS_LABELS, OPS_TASK_STATUS_TONES, P, formatDate, type OpsTaskStatus } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/menus';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { FilterBar, FilterSelect, SearchInput, Segmented } from '@/components/nx/filters';
import { ExportMenu } from '@/components/os/export-menu';
import { OsButton, OsCard, PillTabs, StatusChip } from '@/components/os/os-ui';
import { OPS_KEYS, TONE_CHIP, Th, invalidateOps, useStaff } from './ops-shared';
import { BlockTaskDialog, TaskFormDialog } from './task-dialogs';
import type { OpsTask, TaskList } from './types';

type StatusFilter = 'active' | 'all' | OpsTaskStatus;
const ACTIVE = 'OPEN,IN_PROGRESS,BLOCKED';
type TaskAction = 'start' | 'complete' | 'cancel';

const DONE_VERB: Record<TaskAction, string> = { start: 'started', complete: 'completed', cancel: 'cancelled' };

/** Start / resume / complete / cancel. The API's own message is shown verbatim (for example the dependency 409). */
function useTaskAction() {
  const qc = useQueryClient();
  return useMutation<OpsTask, Error, { task: OpsTask; action: TaskAction }>({
    mutationFn: ({ task, action }) => api<OpsTask>(`/operations/tasks/${task.id}/${action}`, { method: 'POST' }),
    onSuccess: (t, { action }) => {
      toast.success(`${t.ref} ${DONE_VERB[action]}`);
      invalidateOps(qc);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'The task could not be changed. Check your connection and try again.'),
  });
}

function DueCell({ task }: { task: OpsTask }) {
  if (!task.dueAt) return <span className="text-[#9ba7b8]">No date</span>;
  return (
    <span className={cn('num whitespace-nowrap', task.overdue && 'font-bold text-[#b32b43]')} title={task.overdue ? 'Overdue' : undefined}>
      {formatDate(task.dueAt)}
      {task.overdue && <span className="ml-1.5 text-[11px] font-extrabold uppercase tracking-wide">Overdue</span>}
    </span>
  );
}

function TitleCell({ task }: { task: OpsTask }) {
  return (
    <div className="min-w-[260px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-extrabold leading-snug">{task.title}</span>
        {task.generated && (
          <span title="Raised automatically from a live condition; it closes itself when the condition clears" className="rounded-[6px] border border-[#d3e0ff] bg-[#f3f7ff] px-1.5 py-px text-[10.5px] font-extrabold uppercase tracking-wide text-[#2052dc]">
            Auto
          </span>
        )}
      </div>
      <div className="num mt-0.5 text-[12px] text-[#6d7a8f]">{task.ref}</div>
      {task.description && (
        <div className="mt-1 line-clamp-2 whitespace-pre-line text-[12px] text-[#5a677c]" title={task.description}>
          {task.description}
        </div>
      )}
      {task.blockedReason && <div className="mt-1 flex items-start gap-1 text-[12px] font-semibold text-[#b32b43]"><Ban className="mt-0.5 size-3.5 shrink-0" /> {task.blockedReason}</div>}
      {task.dependsOn && (
        <div className={cn('mt-1 flex items-start gap-1 text-[12px]', task.dependsOn.status === 'DONE' ? 'text-[#6d7a8f]' : 'font-semibold text-[#8c5a0b]')}>
          <Link2 className="mt-0.5 size-3.5 shrink-0" /> Depends on {task.dependsOn.ref}: {task.dependsOn.status === 'DONE' ? 'done' : OPS_TASK_STATUS_LABELS[task.dependsOn.status].toLowerCase()}
        </div>
      )}
    </div>
  );
}

function RowActions({ task, canManage, run, pending, onEdit, onBlock, onCancel }: { task: OpsTask; canManage: boolean; run: (a: TaskAction) => void; pending: boolean; onEdit: () => void; onBlock: () => void; onCancel: () => void }) {
  const open = task.status === 'OPEN' || task.status === 'IN_PROGRESS' || task.status === 'BLOCKED';
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {task.href && (
        <Button asChild variant="tertiary" size="sm">
          <Link href={task.href}>Open</Link>
        </Button>
      )}
      {canManage && open && (
        <>
          {task.status === 'OPEN' && (
            <Button variant="secondary" size="sm" disabled={pending} onClick={() => run('start')}>
              Start
            </Button>
          )}
          {task.status === 'BLOCKED' && (
            <Button variant="secondary" size="sm" disabled={pending} onClick={() => run('start')}>
              Resume
            </Button>
          )}
          {task.status === 'IN_PROGRESS' && (
            <Button variant="primary" size="sm" disabled={pending} onClick={() => run('complete')}>
              Complete
            </Button>
          )}
          {task.status === 'OPEN' && (
            <Button variant="primary" size="sm" disabled={pending} onClick={() => run('complete')} title="Complete without starting">
              Complete
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="tertiary" size="sm" aria-label={`More actions for ${task.ref}`}>
                More <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil /> Edit
              </DropdownMenuItem>
              {task.status !== 'BLOCKED' && (
                <DropdownMenuItem onSelect={onBlock}>
                  <Ban /> Block with a reason
                </DropdownMenuItem>
              )}
              <DropdownMenuItem tone="danger" onSelect={onCancel}>
                Cancel task
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
}

const BOARD: Array<{ status: OpsTaskStatus; hint: string }> = [
  { status: 'OPEN', hint: 'Waiting to be picked up' },
  { status: 'IN_PROGRESS', hint: 'Someone is on it' },
  { status: 'BLOCKED', hint: 'Cannot move' },
  { status: 'DONE', hint: 'Finished' },
];

export function TasksTab({ onNew }: { onNew: () => void }) {
  const can = useCan();
  const canManage = can(P.OPERATIONS_MANAGE);
  const qc = useQueryClient();
  const [status, setStatus] = React.useState<StatusFilter>('active');
  const [category, setCategory] = React.useState<string | undefined>();
  const [owner, setOwner] = React.useState<string | undefined>();
  const [source, setSource] = React.useState<string | undefined>();
  const [search, setSearch] = React.useState('');
  const [q, setQ] = React.useState('');
  const [view, setView] = React.useState<'list' | 'board'>('list');
  const [edit, setEdit] = React.useState<OpsTask | null>(null);
  const [block, setBlock] = React.useState<OpsTask | null>(null);
  const [cancel, setCancel] = React.useState<OpsTask | null>(null);
  const staff = useStaff('/operations/owners');
  const action = useTaskAction();

  React.useEffect(() => {
    const t = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  // the board always shows every column, the list follows the status chips
  const statusParam = view === 'board' ? undefined : status === 'active' ? ACTIVE : status === 'all' ? undefined : status;
  const list = useQuery({
    queryKey: [...OPS_KEYS.tasks, 'list', view, statusParam ?? 'all', category ?? '', owner ?? '', source ?? '', q],
    queryFn: () => api<TaskList>('/operations/tasks', { query: { status: statusParam, category, ownerId: owner, source, q: q || undefined } }),
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  const sync = useMutation({
    mutationFn: () => api<{ created: number; reopened: number; closed: number }>('/operations/tasks/sync', { method: 'POST' }),
    onSuccess: (r) => {
      toast.success('Tasks refreshed', { description: `${r.created} new, ${r.closed} cleared${r.reopened ? `, ${r.reopened} reopened` : ''}.` });
      invalidateOps(qc);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'The refresh failed. Try again.'),
  });

  const counts = list.data?.counts;
  const tabs = [
    { key: 'active' as const, label: 'Active', count: counts ? counts.open + counts.inProgress + counts.blocked : undefined },
    { key: 'OPEN' as const, label: 'Open', count: counts?.open },
    { key: 'IN_PROGRESS' as const, label: 'In progress', count: counts?.inProgress },
    { key: 'BLOCKED' as const, label: 'Blocked', count: counts?.blocked },
    { key: 'DONE' as const, label: 'Done', count: counts?.done },
    { key: 'CANCELLED' as const, label: 'Cancelled', count: counts?.cancelled },
    { key: 'all' as const, label: 'All' },
  ];
  const rows = list.data?.data ?? [];
  const run = (task: OpsTask, a: TaskAction) => action.mutate({ task, action: a });

  const ownerOptions = [{ value: 'me', label: 'Me' }, { value: 'none', label: 'Unassigned' }, ...(staff.data ?? []).map((s) => ({ value: s.id, label: s.name }))];

  return (
    <OsCard className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 px-[22px] pt-[20px]">
        <div>
          <div className="os-eyebrow">Operations tasks</div>
          <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">Work the team owns</h2>
          <p className="mt-1.5 max-w-[760px] text-[14px] text-[#5a677c]">
            Manual tasks plus tasks raised automatically from live conditions: open reconciliation exceptions, failed or overdue settlements, payable dividends, capital calls falling due, statements awaiting approval, KYC reviews and stale prices. An automatic task closes itself when its condition clears.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {counts && counts.overdue > 0 && <StatusChip tone="red">{counts.overdue} overdue</StatusChip>}
          {counts && counts.unassigned > 0 && <StatusChip tone="amber">{counts.unassigned} unassigned</StatusChip>}
          <ExportMenu dataset="operations-tasks" compact params={{ status: statusParam, category, ownerId: owner, source, q: q || undefined }} />
          {canManage && (
            <>
              <OsButton onClick={() => sync.mutate()} loading={sync.isPending} title="Check every condition now (this also runs once a minute on its own)">
                <RefreshCw /> Refresh
              </OsButton>
              <OsButton tone="primary" onClick={onNew}>
                New task
              </OsButton>
            </>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 px-[22px]">
        {view === 'list' ? <PillTabs tabs={tabs} value={status} onChange={setStatus} /> : <span className="text-[13px] text-[#6d7a8f]">Board: every status at a glance</span>}
        <Segmented<'list' | 'board'> value={view} onChange={setView} options={[{ value: 'list', label: 'List' }, { value: 'board', label: 'Board' }]} />
      </div>

      <FilterBar className="mt-3 border-t px-[22px]">
        <SearchInput value={search} onChange={setSearch} placeholder="Search tasks" />
        <FilterSelect label="Category" value={category} onChange={setCategory} options={OPS_CATEGORIES.map((c) => ({ value: c, label: OPS_CATEGORY_LABELS[c] }))} />
        <FilterSelect label="Owner" value={owner} onChange={setOwner} options={ownerOptions} />
        <FilterSelect label="Source" value={source} onChange={setSource} options={[{ value: 'generated', label: 'Automatic' }, { value: 'manual', label: 'Manual' }]} />
      </FilterBar>

      {list.isLoading ? (
        <PanelSkeleton rows={6} />
      ) : list.error ? (
        <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
      ) : view === 'list' ? (
        rows.length === 0 ? (
          <EmptyState title="No tasks here" description={status === 'active' && !category && !owner && !source && !q ? 'Nothing is waiting. Tasks appear here as conditions arise or when someone creates one.' : 'No task matches these filters.'} className="py-12" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-[13px]">
              <thead>
                <tr className="bg-[#fbfcfe]">
                  <Th>Task</Th>
                  <Th>Category</Th>
                  <Th>Priority</Th>
                  <Th>Due</Th>
                  <Th>Owner</Th>
                  <Th>Status</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className="border-t border-[#eceff2] align-top transition-colors hover:bg-[#fafbfe]">
                    <td className="px-3 py-3.5 pl-4">
                      <TitleCell task={t} />
                    </td>
                    <td className="px-3 py-3.5 text-[#4b5870]">{t.categoryLabel}</td>
                    <td className="px-3 py-3.5">
                      <StatusChip tone={TONE_CHIP[OPS_PRIORITY_TONES[t.priority]]}>{OPS_PRIORITY_LABELS[t.priority]}</StatusChip>
                    </td>
                    <td className="px-3 py-3.5">
                      <DueCell task={t} />
                    </td>
                    <td className="px-3 py-3.5">{t.ownerName ?? <span className="text-[#9ba7b8]">Unassigned</span>}</td>
                    <td className="px-3 py-3.5">
                      <StatusChip tone={TONE_CHIP[OPS_TASK_STATUS_TONES[t.status]]}>{OPS_TASK_STATUS_LABELS[t.status]}</StatusChip>
                    </td>
                    <td className="px-3 py-3.5 pr-4">
                      <RowActions task={t} canManage={canManage} run={(a) => run(t, a)} pending={action.isPending} onEdit={() => setEdit(t)} onBlock={() => setBlock(t)} onCancel={() => setCancel(t)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="grid gap-3 p-[22px] pt-4 md:grid-cols-2 xl:grid-cols-4">
          {BOARD.map((col) => {
            const items = rows.filter((t) => t.status === col.status);
            return (
              <section key={col.status} className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe]">
                <header className="flex items-center justify-between gap-2 border-b border-[#e8edf4] px-3.5 py-2.5">
                  <div>
                    <div className="text-[13.5px] font-extrabold">{OPS_TASK_STATUS_LABELS[col.status]}</div>
                    <div className="text-[11.5px] text-[#6d7a8f]">{col.hint}</div>
                  </div>
                  <span className="num text-[13px] font-bold text-[#4b5870]">{items.length}</span>
                </header>
                <ul className="grid gap-2 p-2.5">
                  {items.length === 0 && <li className="px-1 py-4 text-center text-[12.5px] text-[#9ba7b8]">Nothing here</li>}
                  {items.map((t) => (
                    <li key={t.id} className="rounded-[10px] border border-[#e1e7f0] bg-white p-3">
                      <TitleCell task={t} />
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
                        <StatusChip tone={TONE_CHIP[OPS_PRIORITY_TONES[t.priority]]} className="h-[22px] px-2 text-[11.5px]">
                          {OPS_PRIORITY_LABELS[t.priority]}
                        </StatusChip>
                        <DueCell task={t} />
                        <span className="text-[#6d7a8f]">{t.ownerName ?? 'Unassigned'}</span>
                      </div>
                      <div className="mt-2">
                        <RowActions task={t} canManage={canManage} run={(a) => run(t, a)} pending={action.isPending} onEdit={() => setEdit(t)} onBlock={() => setBlock(t)} onCancel={() => setCancel(t)} />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {list.data && rows.length >= 500 && <p className="border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] text-[#6d7a8f]">Showing the first 500 tasks. Narrow the filters to see the rest.</p>}

      <TaskFormDialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)} task={edit} />
      <BlockTaskDialog task={block} onClose={() => setBlock(null)} />
      <ConfirmDialog
        open={!!cancel}
        onOpenChange={(o) => !o && setCancel(null)}
        title={cancel ? `Cancel ${cancel.ref}` : 'Cancel task'}
        description={cancel?.generated ? 'This task was raised automatically. Cancelling it dismisses it: it will not come back while the condition lasts, so make sure the work is handled another way.' : 'The task is closed without being done. This is recorded in the audit trail and cannot be undone.'}
        confirmLabel="Cancel task"
        tone="destructive"
        loading={action.isPending}
        onConfirm={() => {
          if (cancel) action.mutate({ task: cancel, action: 'cancel' }, { onSettled: () => setCancel(null) });
        }}
      />
    </OsCard>
  );
}
