'use client';

import * as React from 'react';
import { Search } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { formatDate, formatPercent, initials } from '@nexus/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { IndicativeTag, OS_COLORS, Sparkline } from '@/components/os/os-ui';
import { UP, DOWN } from './candle-chart';
import { ExchangeTag, type SecurityCounts } from './security-picker';
import { fmtPx, type MarketSecurity, type SecuritiesResponse } from './types';

const TILES = ['#e8efff', '#efeaff', '#e2f6f8', '#fff1dc', '#e6f5ee', '#fde9ed'];
const TILE_TEXT = ['#2052dc', '#5b3fd6', '#08758a', '#8c5a0b', '#087a61', '#b32b43'];
const tileIdx = (t: string) => [...t].reduce((a, c) => a + c.charCodeAt(0), 0) % TILES.length;

const FILTERS = [
  { value: 'ALL', label: 'All' },
  { value: 'EQUITY', label: 'Equity' },
  { value: 'FIXED_INCOME', label: 'Fixed income' },
  { value: 'ETF', label: 'ETF' },
] as const;

export function SecurityList({
  data,
  loading,
  error,
  onRetry,
  selected,
  onSelect,
}: {
  data: SecuritiesResponse | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  selected: string | null;
  onSelect: (ticker: string) => void;
}) {
  const [q, setQ] = React.useState('');
  const [kind, setKind] = React.useState<string>('ALL');
  const [exchange, setExchange] = React.useState<'ALL' | 'ZSE' | 'VFEX'>('ALL');
  // live number of securities per exchange from the securities master (cash lines left out)
  const counts = useQuery({ queryKey: ['securities', 'counts', 'analyse'], queryFn: () => api<SecurityCounts>('/securities/counts', { query: { tradable: 'true' } }), staleTime: 60_000 });

  const rows = React.useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data?.securities ?? []).filter((s) => (exchange === 'ALL' || s.exchange === exchange) && (kind === 'ALL' || s.kind === kind) && (!term || s.ticker.toLowerCase().includes(term) || s.name.toLowerCase().includes(term)));
  }, [data, q, kind, exchange]);
  const c = counts.data;
  const exchangeChips = [
    { value: 'ALL', label: 'All', n: c ? c.local : null },
    { value: 'ZSE', label: 'ZSE', n: c ? c.ZSE : null },
    { value: 'VFEX', label: 'VFEX', n: c ? c.VFEX : null },
  ] as const;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-[22px] pt-[20px]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="os-eyebrow">Market</div>
            <h2 className="mt-1.5 text-[17px] font-extrabold leading-tight tracking-[-0.01em]">ZSE + VFEX securities</h2>
          </div>
          {data && <IndicativeTag label="Indicative quotes" />}
        </div>
        <div className="relative mt-4">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#8a98aa]" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search ticker or issuer"
            aria-label="Search ticker or issuer"
            className="h-[46px] w-full rounded-[12px] border border-[#dde4ed] bg-white pl-10 pr-3 text-[14.5px] outline-none placeholder:text-[#7c899b] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Exchange">
          {exchangeChips.map((x) => (
            <button
              key={x.value}
              type="button"
              aria-pressed={exchange === x.value}
              onClick={() => setExchange(x.value)}
              className={cn('inline-flex h-[30px] items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', exchange === x.value ? 'border-[#245cff] bg-[#eef3ff] text-[#1c3fa8]' : 'border-[#dde4ed] bg-white text-[#4a5568] hover:bg-[#f4f6fa]')}
            >
              {x.label}
              {x.n !== null && <span className="num text-[12px] opacity-80">{x.n}</span>}
            </button>
          ))}
        </div>
        {c && (
          <p className="mt-2 text-[12px] text-[#6d7a8f]" data-testid="exchange-counts">
            ZSE {c.ZSE} · VFEX {c.VFEX}
            {c.other > 0 ? ` · ${c.other} more on other exchanges, not listed here` : ''}
          </p>
        )}
        <div className="mt-3">
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger aria-label="Filter by instrument type" className="h-[46px] w-[130px] rounded-[12px] border-[#dde4ed] text-[14.5px] font-medium">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILTERS.map((f) => (
                <SelectItem key={f.value} value={f.value}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="nx-scroll mt-3 min-h-0 max-h-[520px] flex-1 overflow-y-auto px-2 pb-2 xl:max-h-none" role="listbox" aria-label="Securities">
        {loading ? (
          <div className="space-y-3 p-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-[84px] w-full" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={onRetry} />
        ) : rows.length === 0 ? (
          <EmptyState title="No securities match" description="Try a different ticker, issuer, exchange or instrument type." />
        ) : (
          rows.map((s) => <Row key={s.ticker} s={s} market={data?.market.bySecurity[s.ticker]} active={s.ticker === selected} onSelect={() => onSelect(s.ticker)} />)
        )}
      </div>
    </div>
  );
}

function Row({ s, market, active, onSelect }: { s: MarketSecurity; market: { dayChangePct: number | null; spark: number[] } | undefined; active: boolean; onSelect: () => void }) {
  const t = tileIdx(s.ticker);
  const chg = market?.dayChangePct ?? null;
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onClick={onSelect}
      className={cn(
        'grid w-full grid-cols-[48px_minmax(0,1fr)_auto] items-start gap-x-3.5 rounded-[14px] border px-3 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40',
        active ? 'border-[#bcd0fd] bg-[#f5f8ff]' : 'border-transparent hover:bg-[#f7f9fc]',
      )}
    >
      <span className="grid size-12 shrink-0 place-items-center rounded-[12px] border border-[#e1e7f0] text-[14px] font-extrabold tracking-tight" style={{ background: TILES[t], color: TILE_TEXT[t] }}>
        {initials(s.name)}
      </span>
      <span className="min-w-0">
        <span className="block text-[15.5px] font-extrabold leading-tight">{s.ticker}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-[#6d7a8f]">{s.name}</span>
        <span className="mt-1 flex items-center gap-1.5">
          <ExchangeTag exchange={s.exchange} />
        </span>
        {market && market.spark.length > 1 && <Sparkline values={market.spark} color={OS_COLORS.blue} width={150} height={30} className="mt-1.5 opacity-70" />}
      </span>
      <span className="text-right">
        <span className="num block whitespace-nowrap text-[13px] font-semibold text-[#2e3a4d]">
          {s.currency} {fmtPx(Number(s.lastPrice))}
        </span>
        {market && (
          <span className="num mt-0.5 block text-[13px] font-extrabold" style={{ color: chg === null ? '#8b97a9' : chg >= 0 ? UP : DOWN }} title={chg === null ? 'Needs two stored daily prices' : undefined}>
            {chg === null ? '—' : formatPercent(chg, 2, { signed: true })}
          </span>
        )}
        <span className="num mt-0.5 block whitespace-nowrap text-[11.5px] text-[#6d7a8f]">price {formatDate(s.priceDate)}</span>
      </span>
    </button>
  );
}
