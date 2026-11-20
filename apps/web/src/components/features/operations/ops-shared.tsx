'use client';

import * as React from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import type { Tone } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { ChipTone } from '@/components/os/os-ui';
import type { StaffOption } from './types';

/** Shared tone (neutral / info / success / warning / danger) to the Investment OS chip colours. */
export const TONE_CHIP: Record<Tone, ChipTone> = { neutral: 'grey', info: 'blue', success: 'green', warning: 'amber', danger: 'red' };

export const OPS_KEYS = {
  tasks: ['operations', 'tasks'] as const,
  settlements: ['operations', 'settlements'] as const,
  actions: ['operations', 'corporate-actions'] as const,
  overview: ['insights', 'operations'] as const,
};

/** After any change on the operations tabs: refresh the lists, the control tower and the dashboard. */
export function invalidateOps(qc: QueryClient) {
  for (const k of [OPS_KEYS.tasks, OPS_KEYS.settlements, OPS_KEYS.actions, OPS_KEYS.overview, ['insights', 'dashboard'], ['insights', 'risk'], ['dashboard']]) void qc.invalidateQueries({ queryKey: k });
}

/** Active staff who can own a task or a case. */
export function useStaff(source: '/operations/owners' | '/cases/owners', enabled = true) {
  return useQuery({ queryKey: ['staff-owners', source], queryFn: async () => (await api<{ data: StaffOption[] }>(source)).data, staleTime: 5 * 60_000, enabled });
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
      <CircleAlert className="mt-px size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

/** Table header cell in the Investment OS register style. */
export function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <th className={cn('h-[42px] whitespace-nowrap px-3 text-left text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#4a5568] first:pl-4 last:pr-4', className)}>{children}</th>;
}

export const todayIso = () => new Date().toISOString().slice(0, 10);

export const PRIORITY_RANK = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 } as const;
