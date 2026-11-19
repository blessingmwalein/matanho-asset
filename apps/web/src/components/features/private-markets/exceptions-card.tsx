'use client';

import * as React from 'react';
import Link from 'next/link';
import { OsCard } from '@/components/os/os-ui';
import { Skeleton } from '@/components/ui/controls';
import { cn } from '@/lib/utils';
import { MiniTag } from './ui-bits';
import type { PmException } from './types';

const BADGE = {
  red: 'bg-[#fdeaee] text-[#c0304a]',
  amber: 'bg-[#fff1d9] text-[#a66a0a]',
  blue: 'bg-[#e8f0ff] text-[#2052dc]',
} as const;

/** "EXCEPTIONS / What needs judgement": numbered list with right-aligned action words. */
export function ExceptionsCard({ items, loading, onAct, className }: { items: PmException[] | undefined; loading: boolean; onAct: (e: PmException) => void; className?: string }) {
  return (
    <OsCard className={cn('flex flex-col', className)}>
      <div className="border-b border-[#eef1f6] px-[22px] pb-4 pt-[20px]">
        <div className="os-eyebrow">Exceptions</div>
        <h2 className="mt-1.5 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">What needs judgement</h2>
      </div>
      <ul className="flex-1 px-[22px] py-1.5">
        {loading && !items && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="my-4 h-10 w-full" />)}
        {items?.map((e, i) => {
          const body = (
            <>
              <span className={cn('grid size-[28px] shrink-0 place-items-center rounded-[8px] text-[13px] font-extrabold', BADGE[e.severity])}>{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-extrabold leading-snug" title={e.title}>
                  {e.title}
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-snug text-[#5a677c]">
                  {e.detail}
                  {e.indicative && <MiniTag />}
                </span>
              </span>
              <span className="shrink-0 pl-2 text-[14px] font-extrabold text-[#245cff] group-hover:underline">{e.action}</span>
            </>
          );
          const cls = 'group flex w-full items-center gap-3.5 border-b border-[#eef1f6] py-[15px] text-left outline-none last:border-b-0 focus-visible:bg-[#f6f8fe]';
          return (
            <li key={e.id}>
              {e.target.kind === 'link' && e.target.href ? (
                <Link href={e.target.href} className={cls}>
                  {body}
                </Link>
              ) : (
                <button type="button" onClick={() => onAct(e)} className={cls}>
                  {body}
                </button>
              )}
            </li>
          );
        })}
        {items && !items.length && <li className="py-10 text-center text-[13px] text-muted-foreground">Nothing needs judgement right now.</li>}
      </ul>
    </OsCard>
  );
}
