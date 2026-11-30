'use client';

import * as React from 'react';
import Link from 'next/link';
import { CircleCheck } from 'lucide-react';
import { formatCompactMoney } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { OsCard, OsCardHeader } from '@/components/os/os-ui';
import type { InsightsDashboard, Severity } from './types';

const SEV_TEXT: Record<Severity, string> = { Critical: 'text-[#c0243f]', High: 'text-[#b4730a]', Medium: 'text-[#2052dc]', Low: 'text-[#5a677c]' };
const SEV_RING: Record<Severity, string> = { Critical: 'border-[#d23d54] text-[#c0243f]', High: 'border-[#d88c16] text-[#b4730a]', Medium: 'border-[#315feb] text-[#2052dc]', Low: 'border-[#8a98aa] text-[#5a677c]' };

/** Mini stacked bar: one bar per ranked decision, width and height proportional to the capital at stake. */
function StakeBars({ bars }: { bars: number[] }) {
  const total = bars.reduce((a, b) => a + b, 0);
  const max = Math.max(...bars, 0);
  if (!bars.length) return null;
  return (
    <div className="mt-4 flex h-[36px] items-end gap-1" aria-hidden>
      {bars.map((v, i) => {
        const w = total > 0 ? Math.max(6, (v / total) * 100) : 100 / bars.length;
        const h = max > 0 ? Math.max(24, (v / max) * 100) : 40;
        return (
          <div
            key={i}
            title={v > 0 ? formatCompactMoney(v) : 'No amount at stake'}
            className="rounded-[3px] bg-[linear-gradient(90deg,#3e60fc,#6a5cf6)]"
            style={{ width: `${w}%`, height: `${h * 0.36}px`, opacity: 1 - i * 0.12 }}
          />
        );
      })}
    </div>
  );
}

/** "What needs action now": capital affected by open decisions plus a ranked list of deep links. */
export function DecisionPulse({ data, currency, onAllWork }: { data: InsightsDashboard['decisions']; currency: string; onAllWork: () => void }) {
  return (
    <OsCard className="flex flex-col">
      <OsCardHeader eyebrow="Decision pulse" title="What needs action now" description="Ranked by financial impact, urgency and control state." link={{ label: 'All work', onClick: onAllWork }} />
      <div className="px-[22px] pb-[22px] pt-4">
        <div className="rounded-[12px] border border-[#e6ebf2] bg-[linear-gradient(135deg,#ffffff,#f6f8fd)] px-[16px] py-[14px]">
          <div className="text-[13.5px] text-[#5a677c]">Capital affected by open decisions</div>
          <div className="num mt-1.5 text-[30px] font-extrabold leading-none tracking-[-0.03em]">{formatCompactMoney(data.capitalAtStake, currency)}</div>
          <div className="mt-2 text-[13px] text-[#6d7a8f]">
            {data.materialItems} material item{data.materialItems === 1 ? '' : 's'} in the current window
          </div>
          <StakeBars bars={data.bars} />
        </div>

        {data.items.length === 0 ? (
          <div className="grid place-items-center gap-2 py-10 text-center text-[13.5px] text-[#6d7a8f]">
            <CircleCheck className="size-6 text-success" />
            Nothing is waiting on a decision.
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-[#eceff4]">
            {data.items.map((it) => (
              <li key={it.rank}>
                <Link href={it.href} className="group -mx-2 flex items-center gap-3.5 rounded-[10px] px-2 py-[15px] transition-colors hover:bg-[#f7f9fd]">
                  <span className={cn('grid size-[30px] shrink-0 place-items-center rounded-[9px] border-[1.5px] bg-white text-[13px] font-extrabold', SEV_RING[it.severity])}>{it.rank}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-bold">{it.title}</span>
                    <span className="mt-0.5 block truncate text-[13px] text-[#6d7a8f]">{it.detail}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    {/* the API pre-formats `metric` in US$ whenever amount > 0; render those from the raw amount so the display currency applies */}
                    <span className="num block text-[14px] font-extrabold">{Number(it.amount) > 0 ? formatCompactMoney(it.amount, currency) : it.metric}</span>
                    <span className={cn('block text-[11.5px] font-bold', SEV_TEXT[it.severity])}>{it.severity}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </OsCard>
  );
}
