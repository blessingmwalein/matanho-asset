'use client';

import * as React from 'react';
import { Check, X } from 'lucide-react';
import type { PerformanceCheck } from '@nexus/shared';
import { cn } from '@/lib/utils';

/** The governance checks of a lock candidate or a stored lock: green tick, amber "!" (review) or red cross (blocks locking). */
export function ChecksList({ checks, compact }: { checks: PerformanceCheck[]; compact?: boolean }) {
  return (
    <ul className="divide-y divide-[#eef1f6] rounded-[12px] border border-[#e1e7f0] bg-white">
      {checks.map((c) => (
        <li key={c.key} className={cn('flex items-start gap-3', compact ? 'px-3 py-2.5' : 'px-4 py-3')}>
          <span className={cn('mt-0.5 grid size-[22px] shrink-0 place-items-center rounded-full border-[1.5px] text-[11px] font-extrabold', c.state === 'ok' ? 'border-[#5cc4a4] bg-[#f0faf7] text-[#087f5b]' : c.state === 'fail' ? 'border-[#e58a99] bg-[#fff0f2] text-[#b32b43]' : 'border-[#e3b25a] bg-[#fffaf0] text-[#b4730d]')}>
            {c.state === 'ok' ? <Check className="size-3.5" strokeWidth={2.5} /> : c.state === 'fail' ? <X className="size-3.5" strokeWidth={2.5} /> : '!'}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[13px] font-extrabold">
              {c.label}
              {c.state === 'fail' && <span className="rounded-[6px] border border-[#f2b8c2] bg-[#fff0f2] px-1.5 py-px text-[10px] font-extrabold uppercase tracking-[0.06em] text-[#b32b43]">Blocks locking</span>}
            </div>
            <div className="mt-0.5 text-[12.5px] leading-snug text-[#5a677c]">{c.detail}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
