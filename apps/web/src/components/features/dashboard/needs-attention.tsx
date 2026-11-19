'use client';

import * as React from 'react';
import Link from 'next/link';
import { ChevronRight, CircleCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { OsCard, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { EmptyState } from '@/components/nx/layout';
import type { DashboardOverview, DashboardTask } from './types';

const DOT: Record<DashboardTask['priority'], string> = { high: 'bg-[#d23d54]', medium: 'bg-[#d88c16]', low: 'bg-[#8a98aa]' };
const PRIORITY_LABEL: Record<DashboardTask['priority'], string> = { high: 'Urgent', medium: 'Due', low: 'In progress' };

function dueText(t: DashboardTask): string | null {
  if (t.dueInDays === null) return null;
  if (t.dueInDays < 0) return `${Math.abs(t.dueInDays)}d overdue`;
  if (t.dueInDays === 0) return 'Today';
  return `In ${t.dueInDays}d`;
}

/** Decisions & controls: prioritised tasks from every module with counts and deep links. */
export function NeedsAttention({ queue, className }: { queue: DashboardOverview['queue']; className?: string }) {
  return (
    <OsCard className={cn('flex flex-col', className)}>
      <OsCardHeader
        eyebrow="Decisions & controls"
        title="Needs attention"
        description="Open work across onboarding, operations and reporting."
        actions={queue.total > 0 ? <StatusChip tone="amber">{queue.total} open</StatusChip> : <StatusChip tone="green">All clear</StatusChip>}
      />
      <div className="mt-4 grid grid-cols-2 gap-px border-y border-[#eceff4] bg-[#eceff4] sm:grid-cols-3 xl:grid-cols-6">
        {queue.counts.map((c) => (
          <Link key={c.kind} href={c.href} className="group min-w-0 bg-white px-[22px] py-3.5 transition-colors hover:bg-[#f9fbfe]">
            <div className={cn('num text-[24px] font-extrabold leading-none tracking-tight', c.count === 0 && 'text-[#9ba7b8]')}>{c.count}</div>
            <div className="mt-1.5 truncate text-[12.5px] text-[#6d7a8f] group-hover:text-foreground">{c.label}</div>
          </Link>
        ))}
      </div>
      {queue.tasks.length === 0 ? (
        <EmptyState icon={<CircleCheck />} title="Nothing needs attention" description="New applications, exceptions and submissions will appear here as they arrive." className="py-10" />
      ) : (
        <ul className="nx-scroll max-h-[420px] min-h-0 flex-1 divide-y divide-[#eceff4] overflow-y-auto">
          {queue.tasks.map((t) => (
            <li key={t.id}>
              <Link href={t.href} className="group flex items-center gap-4 px-[22px] py-3.5 transition-colors hover:bg-[#f9fbfe]">
                <span className={cn('size-[9px] shrink-0 rounded-full', DOT[t.priority])} title={PRIORITY_LABEL[t.priority]} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-bold">{t.title}</span>
                  <span className="mt-0.5 block truncate text-[13px] text-[#6d7a8f]">{t.detail}</span>
                </span>
                <span className="hidden shrink-0 text-right sm:block">
                  <span className="block text-[13px] font-bold">{dueText(t) ?? PRIORITY_LABEL[t.priority]}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-[#9ba7b8] transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </OsCard>
  );
}
