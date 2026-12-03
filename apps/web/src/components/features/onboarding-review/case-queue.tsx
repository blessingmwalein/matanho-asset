'use client';

import * as React from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Skeleton } from '@/components/ui/controls';
import { OsCard } from '@/components/os/os-ui';
import { ErrorState } from '@/components/nx/layout';
import { FILTER_LABELS, FILTER_ORDER, STATE_LABEL, barGradient, caseState, factsOfRow, nextAction, plural, riskLevel, shortName, typeShort, type CaseState, type QueueFilter } from './case-model';
import { Pill, type PillTone } from './case-ui';
import type { ApplicationRow } from './types';

const TAG: Record<CaseState, { label: string; tone: PillTone }> = {
  action: { label: 'Digital', tone: 'blue' },
  ready: { label: STATE_LABEL.ready, tone: 'green' },
  waiting: { label: STATE_LABEL.waiting, tone: 'grey' },
  approved: { label: STATE_LABEL.approved, tone: 'green' },
  rejected: { label: STATE_LABEL.rejected, tone: 'red' },
};

function CaseCard({ row, selected, onSelect }: { row: ApplicationRow; selected: boolean; onSelect: (id: string) => void }) {
  const f = factsOfRow(row);
  const state = caseState(f);
  const risk = riskLevel(f.flags);
  const tag = TAG[state];
  const tone: PillTone = state === 'action' && risk === 'High' ? 'red' : tag.tone;
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(row.id)}
        className={cn('block w-full border-b border-[#eceff4] px-[18px] py-4 text-left outline-none transition-colors last:border-b-0 focus-visible:bg-[#f3f7ff] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40', selected ? 'bg-[#f3f7ff]' : 'hover:bg-[#f9fbfe]')}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[14px] font-extrabold leading-snug text-black">{row.legalName ?? 'Unnamed applicant'}</div>
            <div className="mt-1 truncate text-[13px] text-[#6d7a8f]">
              {row.reference} · {typeShort(row.investorType)} · {row.assignedReviewer ? shortName(row.assignedReviewer) : 'Unassigned'}
            </div>
          </div>
          <Pill tone={tone} title={`${row.createdBy ? `Staff-entered application (${row.createdBy})` : 'Digital application'} · risk indicator ${risk}`} className="h-[28px] px-3 text-[13px]">
            {tag.label}
          </Pill>
        </div>
        <div className="mt-3 h-[7px] overflow-hidden rounded-full bg-[#e9eef6]" role="progressbar" aria-valuenow={f.score} aria-valuemin={0} aria-valuemax={100} aria-label="Readiness">
          <div className="h-full rounded-full" style={{ width: `${Math.max(f.score, 3)}%`, background: barGradient(f.score) }} />
        </div>
        <div className="mt-2.5 text-[13px] leading-snug text-[#6d7a8f]">
          {f.score}% ready · {plural(f.blockers, 'blocker')} · {nextAction(f)}
        </div>
      </button>
    </li>
  );
}

/** Case queue card: search, filter and the scrollable list of case cards. */
export function CaseQueue({
  rows,
  loading,
  error,
  onRetry,
  selectedId,
  onSelect,
  search,
  onSearch,
  filter,
  onFilter,
  note,
}: {
  rows: ApplicationRow[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  search: string;
  onSearch: (v: string) => void;
  filter: QueueFilter;
  onFilter: (f: QueueFilter) => void;
  note?: string | null;
}) {
  return (
    <OsCard className="overflow-hidden rounded-[18px]">
      <div className="px-[18px] pb-4 pt-[18px]">
        <div className="os-eyebrow">Case queue</div>
        <h2 className="mt-1.5 text-[18px] font-extrabold leading-tight tracking-[-0.015em] text-black">What needs action</h2>
        <div className="relative mt-4">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-[16px] -translate-y-1/2 text-[#8794a8]" aria-hidden />
          <Input
            type="search"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Search client, reference or owner"
            aria-label="Search cases"
            className="h-[46px] rounded-[12px] border-[#dde4ed] pl-10 text-[14px]"
          />
        </div>
        <div className="mt-3">
          <Select value={filter} onValueChange={(v) => onFilter(v as QueueFilter)}>
            <SelectTrigger aria-label="Filter cases" className="h-[46px] rounded-[12px] border-[#dde4ed] px-4 text-[14px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILTER_ORDER.map((k) => (
                <SelectItem key={k} value={k}>
                  {FILTER_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="nx-scroll max-h-[440px] min-h-[160px] overflow-y-auto border-t border-[#eceff4] xl:max-h-[calc(100vh-340px)]">
        {error ? (
          <ErrorState message={error} onRetry={onRetry} />
        ) : loading ? (
          <div className="grid gap-4 p-[18px]">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i}>
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="mt-2 h-3 w-1/2" />
                <Skeleton className="mt-3 h-[7px] w-full" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <div className="text-[14px] font-extrabold text-black">No cases here</div>
            <p className="mx-auto mt-1 max-w-[260px] text-[13px] leading-snug text-[#6d7a8f]">{search.trim() ? 'No case matches the search in this view.' : `No cases are in “${FILTER_LABELS[filter]}” right now.`}</p>
            {filter !== 'all' && (
              <button type="button" onClick={() => onFilter('all')} className="mt-3 text-[13px] font-bold text-[#245cff] hover:underline">
                Show all cases
              </button>
            )}
          </div>
        ) : (
          <ul>
            {rows.map((r) => (
              <CaseCard key={r.id} row={r} selected={r.id === selectedId} onSelect={onSelect} />
            ))}
          </ul>
        )}
      </div>
      {note && <div className="border-t border-[#eceff4] px-[18px] py-2.5 text-[12px] text-[#6d7a8f]">{note}</div>}
    </OsCard>
  );
}
