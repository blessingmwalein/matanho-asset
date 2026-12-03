'use client';

import * as React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { formatDate, formatPrice } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { SecurityOption } from '@/components/features/portfolios/types';
import { FIELD_CLS } from './ticket-parts';
import { useDebounced } from './pre-trade-panel';

/** `GET /securities/counts`: active securities per exchange group for the same search. */
export interface SecurityCounts {
  ZSE: number;
  VFEX: number;
  local: number;
  other: number;
  total: number;
}

export type ExchangeChip = 'local' | 'ZSE' | 'VFEX' | 'other' | 'all';

const PAGE = 40;
const CHIPS: Array<{ value: ExchangeChip; label: string; count: (c: SecurityCounts) => number }> = [
  { value: 'local', label: 'ZSE + VFEX', count: (c) => c.local },
  { value: 'ZSE', label: 'ZSE', count: (c) => c.ZSE },
  { value: 'VFEX', label: 'VFEX', count: (c) => c.VFEX },
  { value: 'other', label: 'Other exchanges', count: (c) => c.other },
  { value: 'all', label: 'All', count: (c) => c.total },
];

/** The exchange a security trades on, never blank: a security with no exchange says so. */
export function exchangeTag(exchange: string | null | undefined) {
  return exchange?.trim() || 'No exchange';
}

/** Small exchange tag shown on every picker row and beside a chosen security. */
export function ExchangeTag({ exchange, className }: { exchange: string | null | undefined; className?: string }) {
  const local = exchange === 'ZSE' || exchange === 'VFEX';
  return (
    <span className={cn('inline-flex h-[20px] shrink-0 items-center rounded-[6px] border px-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.04em]', local ? 'border-[#c9d9ff] bg-[#eef3ff] text-[#2052dc]' : 'border-[#e0c397] bg-[#fffaf0] text-[#8c5a0b]', className)}>
      {exchangeTag(exchange)}
    </span>
  );
}

/**
 * Security search for the order ticket. The search runs on the server as you type (ticker, name or ISIN, debounced), so nothing is cut off by a
 * client-side list: exchange chips with live counts scope it (ZSE + VFEX first), the footer says how many there are in total and "Show more" loads
 * the next page. Every row carries its exchange tag and the date of its last price.
 */
export function SecuritySearch({
  selected,
  onSelect,
  invalid,
}: {
  selected: { id: string; ticker: string; name: string; exchange?: string | null } | undefined;
  onSelect: (s: SecurityOption) => void;
  invalid?: boolean;
}) {
  const [text, setText] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const [chip, setChip] = React.useState<ExchangeChip>('local');
  const [limit, setLimit] = React.useState(PAGE);
  const term = useDebounced(text.trim(), 250);
  const display = selected ? `${selected.ticker} · ${selected.name}` : '';

  const list = useQuery({
    queryKey: ['securities', 'search', term, chip, limit],
    queryFn: () => api<SecurityOption[]>('/securities', { query: { q: term || undefined, exchange: chip, tradable: 'true', limit } }),
    enabled: open,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const counts = useQuery({
    queryKey: ['securities', 'counts', term],
    queryFn: () => api<SecurityCounts>('/securities/counts', { query: { q: term || undefined, tradable: 'true' } }),
    enabled: open,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const results = list.data ?? [];
  const total = counts.data ? (CHIPS.find((c) => c.value === chip)?.count(counts.data) ?? results.length) : results.length;
  const remaining = Math.max(0, total - results.length);

  React.useEffect(() => {
    setActive(0);
    setLimit(PAGE);
  }, [term, chip]);

  const choose = (s: SecurityOption) => {
    onSelect(s);
    setText('');
    setOpen(false);
  };

  // when the chosen scope has nothing but another scope has matches, say where they are instead of a bare "no match"
  const elsewhere = counts.data && !list.isFetching && results.length === 0 ? CHIPS.filter((c) => c.value !== chip && c.value !== 'all' && c.value !== 'local' && c.count(counts.data!) > 0) : [];

  return (
    <div className="relative min-w-0 flex-1">
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls="ticket-security-list"
        aria-autocomplete="list"
        aria-label="Security"
        aria-invalid={invalid || undefined}
        autoComplete="off"
        placeholder="Search ticker or security name"
        value={open ? text : display}
        onFocus={() => {
          setText('');
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(results.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter' && open && results[active]) {
            e.preventDefault();
            choose(results[active]!);
          } else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
        className={cn(FIELD_CLS, 'pr-11')}
      />
      <Search className="pointer-events-none absolute right-[15px] top-1/2 size-4 -translate-y-1/2 text-[#6d7a8f]" aria-hidden />
      {open && (
        // mousedown never takes focus from the input, so a chip or a row can be used without closing the list
        <div onMouseDown={(e) => e.preventDefault()} className="absolute left-0 right-0 top-[54px] z-30 overflow-hidden rounded-[12px] border border-[#dde4ed] bg-white shadow-[0_16px_36px_-14px_rgba(16,32,64,0.35)]">
          <div className="flex flex-wrap gap-1.5 border-b border-[#eceff4] px-2.5 py-2" role="group" aria-label="Exchange">
            {CHIPS.map((c) => {
              const n = counts.data ? c.count(counts.data) : null;
              return (
                <button
                  key={c.value}
                  type="button"
                  aria-pressed={chip === c.value}
                  onClick={() => setChip(c.value)}
                  className={cn('inline-flex h-[28px] items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', chip === c.value ? 'border-[#245cff] bg-[#eef3ff] text-[#1c3fa8]' : 'border-[#dde4ed] bg-white text-[#4a5568] hover:bg-[#f4f6fa]')}
                >
                  {c.label}
                  {n !== null && <span className="num text-[11.5px] opacity-80">{n}</span>}
                </button>
              );
            })}
          </div>
          <ul id="ticket-security-list" role="listbox" aria-label="Securities" className="nx-scroll max-h-[300px] overflow-y-auto p-1.5">
            {list.isLoading ? (
              <li className="px-3 py-3 text-[13px] text-[#6d7a8f]">Searching securities…</li>
            ) : list.error ? (
              <li className="px-3 py-3 text-[13px] text-[#b32b43]">
                Could not load securities: {(list.error as Error).message}{' '}
                <button type="button" className="font-bold underline" onClick={() => void list.refetch()}>
                  Retry
                </button>
              </li>
            ) : results.length === 0 ? (
              <li className="px-3 py-3 text-[13px] text-[#6d7a8f]">
                {term ? <>No security matches &ldquo;{term}&rdquo; in this selection.</> : 'No securities in this selection.'}
                {elsewhere.length > 0 && (
                  <>
                    {' '}
                    Matches exist on {elsewhere.map((c) => `${c.label.toLowerCase()} (${c.count(counts.data!)})`).join(', ')}:{' '}
                    <button type="button" className="font-bold text-[#245cff] hover:underline" onClick={() => setChip(elsewhere[0]!.value)}>
                      show them
                    </button>
                    .
                  </>
                )}
              </li>
            ) : (
              results.map((s, i) => (
                <li
                  key={s.id}
                  role="option"
                  aria-selected={s.id === selected?.id}
                  // mousedown (not click) so the choice lands before the input loses focus and closes the list
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(s);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cn('grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[9px] px-3 py-2 text-[14px]', i === active ? 'bg-[#f1f5ff]' : '', s.id === selected?.id && 'font-bold')}
                >
                  <span className="min-w-0 truncate">
                    <b className="font-bold">{s.ticker}</b> <span className="text-[#5a677c]">{s.name}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <ExchangeTag exchange={s.exchange} />
                    <span className="num text-right text-[12.5px] leading-tight text-[#6d7a8f]">
                      <span className="block">
                        {s.currency} {formatPrice(s.lastPrice)}
                      </span>
                      <span className="block text-[11px]">price {formatDate(s.priceDate)}</span>
                    </span>
                  </span>
                </li>
              ))
            )}
          </ul>
          {results.length > 0 && (
            <div className="flex items-center justify-between gap-3 border-t border-[#eceff4] px-3 py-2 text-[12px] text-[#6d7a8f]" data-testid="security-picker-footer">
              <span>
                {counts.data ? `Showing ${results.length} of ${total}` : `Showing ${results.length}`}
                {term ? ` matching "${term}"` : ''}
              </span>
              {remaining > 0 ? (
                <button type="button" onClick={() => setLimit((l) => l + PAGE)} className="font-bold text-[#245cff] hover:underline">
                  Show {Math.min(PAGE, remaining)} more ({remaining} remaining)
                </button>
              ) : (
                <span>That is all of them</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
