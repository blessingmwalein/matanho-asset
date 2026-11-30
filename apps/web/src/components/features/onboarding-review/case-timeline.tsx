'use client';

import * as React from 'react';
import { whenLabel, whenTitle, type TimelineEntry } from './case-model';

const DOT: Record<TimelineEntry['tone'], string> = {
  info: 'bg-[#245cff]',
  success: 'bg-[#087f5b]',
  danger: 'bg-[#c0344b]',
  warning: 'bg-[#e49719]',
  neutral: 'bg-[#8794a8]',
};

/** Vertical activity list: time (CAT) on the left, a dot on a hairline, bold title with a muted description. */
export function CaseTimeline({ entries, empty = 'No activity recorded yet.' }: { entries: TimelineEntry[]; empty?: string }) {
  if (!entries.length) return <p className="py-3 text-[13px] text-[#6d7a8f]">{empty}</p>;
  return (
    <ol>
      {entries.map((e, i) => (
        <li key={e.id} className="grid grid-cols-[78px_10px_minmax(0,1fr)] gap-x-3 sm:grid-cols-[100px_10px_minmax(0,1fr)]">
          <time dateTime={e.at} title={whenTitle(e.at)} className="num pt-px text-[12px] leading-tight text-[#6d7a8f]">
            {whenLabel(e.at)}
          </time>
          <div className="flex flex-col items-center">
            <span className={`mt-[3px] size-[9px] shrink-0 rounded-full ${DOT[e.tone]}`} />
            {i < entries.length - 1 && <span className="mt-1 w-px flex-1 bg-[#d6e0f5]" aria-hidden />}
          </div>
          <div className="min-w-0 pb-5">
            <div className="text-[13.5px] font-extrabold leading-snug text-black [overflow-wrap:anywhere]">{e.title}</div>
            {e.body && <div className="mt-0.5 whitespace-pre-line text-[13px] leading-snug text-[#6d7a8f] [overflow-wrap:anywhere]">{e.body}</div>}
            {e.actor && <div className="mt-0.5 text-[12px] leading-snug text-[#8794a8] [overflow-wrap:anywhere]">{e.actor}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
