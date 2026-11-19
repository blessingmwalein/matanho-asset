'use client';

import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IndicativeTag, OsCard } from '@/components/os/os-ui';
import { Skeleton } from '@/components/ui/controls';
import type { PolicyControl } from './types';

/**
 * Maker-checker and session policy, read-only. Controls the API really enforces are marked Enforced; everything else is
 * shown as "Not enforced in the MVP" so nobody mistakes a mock setting for a control. There is nothing to save here.
 */
export function PolicyCard({ policy }: { policy: PolicyControl[] | undefined }) {
  return (
    <OsCard className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eceff4] px-[22px] py-[16px]">
        <h2 className="flex items-center gap-2.5 text-[18px] font-extrabold tracking-[-0.02em]">
          <i className="size-[7px] rounded-full bg-[#2e3a4d]" aria-hidden />
          Maker-checker &amp; session policy
        </h2>
        <p className="text-[13px] text-[#6d7a8f]">Read-only. Policy settings are not editable in the MVP.</p>
      </div>
      {!policy ? (
        <Skeleton className="m-5 h-28" />
      ) : (
        <ul className="grid sm:grid-cols-2 xl:grid-cols-3">
          {policy.map((c) => (
            <li key={c.key} className="border-b border-r border-[#eceff4] px-[22px] py-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[13.5px] font-bold text-[#4a5568]">{c.label}</div>
                {c.enforced ? (
                  <span className="inline-flex h-[22px] items-center gap-1 rounded-[7px] border border-[#96d3c4] bg-[#f0faf7] px-2 text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#087a61]">
                    <Check className="size-3" strokeWidth={3} /> Enforced
                  </span>
                ) : (
                  <IndicativeTag label="Not enforced" />
                )}
              </div>
              <div className={cn('mt-2 flex min-h-[44px] items-center rounded-[10px] border px-3 text-[14px]', c.enforced ? 'border-[#d5deea] bg-[#fafbfd] font-semibold text-foreground' : 'border-dashed border-[#d5deea] bg-[#fafbfd] text-[#6d7a8f]')}>{c.value}</div>
              <p className="mt-2 text-[12.5px] leading-snug text-[#6d7a8f]">{c.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </OsCard>
  );
}
