'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Download, FileUp, RefreshCw } from 'lucide-react';
import { ASSET_CLASS_LABELS, P, formatDate, formatPrice } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { OsButton, OsCard, OsCardHeader, OsKpiCard, OsPageHeader, StatusChip } from '@/components/os/os-ui';
import { ImportPricesDialog } from './import-dialog';
import { RevalueDialog } from './revalue-dialog';
import { CSV_TEMPLATE, MARKET_KEYS, STALE_DAYS, daysOld, downloadText, type MarketSecuritiesResponse } from './types';

const signedPct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;

export function MarketDataView() {
  const can = useCan();
  const canImport = can(P.MARKET_IMPORT);
  const q = useQuery({ queryKey: MARKET_KEYS.securities, queryFn: () => api<MarketSecuritiesResponse>('/market-data/securities'), staleTime: 30_000 });
  const [dialog, setDialog] = React.useState<'import' | 'revalue' | null>(null);

  const rows = q.data?.data ?? [];
  const s = q.data?.summary;
  const stale = rows.filter((r) => daysOld(r.priceDate) > STALE_DAYS).length;
  const sources = Array.from(new Set(rows.map((r) => r.barSource).filter((x): x is string => !!x))).sort();

  return (
    <>
      <OsPageHeader
        eyebrow="Operations · prices · valuation"
        title="Market data"
        description="Daily prices for every tradeable security. Import a price file, check what was accepted, then revalue holdings so portfolio values, risk and limits use the new closes."
        actions={
          <>
            <OsButton onClick={() => downloadText('price-import-template.csv', CSV_TEMPLATE)}>
              <Download /> CSV template
            </OsButton>
            {canImport && (
              <OsButton onClick={() => setDialog('revalue')}>
                <RefreshCw /> Revalue holdings
              </OsButton>
            )}
            {canImport && (
              <OsButton tone="primary" onClick={() => setDialog('import')}>
                <FileUp /> Import prices
              </OsButton>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <OsKpiCard label="Securities" value={s ? s.securities : '—'} sub="Active, excluding cash" loading={q.isLoading} />
        <OsKpiCard label="With price history" value={s ? `${s.withHistory} / ${s.securities}` : '—'} sub={s && s.withoutHistory ? `${s.withoutHistory} without history` : 'All have stored closes'} loading={q.isLoading} />
        <OsKpiCard label="Latest stored close" value={s?.latestBar ? formatDate(s.latestBar) : '—'} sub={s?.latestBar ? `${daysOld(s.latestBar)} day${daysOld(s.latestBar) === 1 ? '' : 's'} ago` : 'No prices stored'} loading={q.isLoading} />
        <OsKpiCard label="Stale prices" value={q.data ? stale : '—'} sub={`Master price older than ${STALE_DAYS} days`} loading={q.isLoading} tint={stale ? 'pink' : undefined} />
      </div>

      <OsCard className="mt-4 overflow-hidden">
        <OsCardHeader
          eyebrow="Securities master"
          title="Prices by security"
          description="Last price and price date are what holdings are marked from. History length is how many daily bars are stored; risk measures and charts read these bars."
        />
        <div className="mt-4 border-t border-[#eceff4]">
          {q.isLoading ? (
            <div className="p-5">
              <PanelSkeleton rows={6} />
            </div>
          ) : q.error ? (
            <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState title="No securities" description="Add securities to the master before importing prices." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-[13.5px]">
                <thead>
                  <tr className="bg-[#fbfcfe] text-left">
                    {['Security', 'Sector', 'Last price', 'Day change', 'Price date', 'Source', 'History'].map((h, i) => (
                      <th key={h} className={cn('h-[46px] px-4 text-[12px] font-bold uppercase tracking-[0.08em] text-[#4a5568] first:pl-[22px]', (i === 2 || i === 3) && 'text-right')}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const age = daysOld(r.priceDate);
                    return (
                      <tr key={r.id} className="border-t border-[#eceff2] transition-colors hover:bg-[#fafbfe]">
                        <td className="px-4 py-3.5 pl-[22px]">
                          <div className="font-extrabold">{r.ticker}</div>
                          <div className="max-w-[300px] truncate text-[12.5px] text-[#5a677c]">{r.name}</div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div>{r.sector ?? '—'}</div>
                          <div className="text-[12px] text-[#8b97a9]">
                            {ASSET_CLASS_LABELS[r.assetClass]}
                            {r.exchange ? ` · ${r.exchange}` : ''}
                          </div>
                        </td>
                        <td className="num px-4 py-3.5 text-right font-semibold">
                          {formatPrice(r.lastPrice)} <span className="text-[12px] font-normal text-[#8b97a9]">{r.currency}</span>
                        </td>
                        <td className={cn('num px-4 py-3.5 text-right font-bold', r.dayChangePct !== null && r.dayChangePct > 0 && 'text-success', r.dayChangePct !== null && r.dayChangePct < 0 && 'text-danger')}>
                          {r.dayChangePct === null ? <span className="font-normal text-[#8b97a9]">n/a</span> : signedPct(r.dayChangePct)}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="num">{formatDate(r.priceDate)}</span>
                          {age > STALE_DAYS && <StatusChip tone="amber" className="ml-2 h-[22px] px-2 text-[11.5px]">{age} d old</StatusChip>}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="max-w-[210px] truncate" title={r.source}>
                            {r.source}
                          </div>
                          {r.barSource && r.barSource !== r.source && <div className="text-[12px] text-[#8b97a9]">Bars: {r.barSource}</div>}
                        </td>
                        <td className="px-4 py-3.5">
                          {r.historyLength ? (
                            <>
                              <div className="num font-semibold">{r.historyLength} bars</div>
                              <div className="num text-[12px] text-[#8b97a9]">
                                {r.historyFrom ? formatDate(r.historyFrom) : ''} to {r.historyTo ? formatDate(r.historyTo) : ''}
                              </div>
                            </>
                          ) : (
                            <StatusChip tone="grey" className="h-[22px] px-2 text-[11.5px]">
                              No history
                            </StatusChip>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <p className="border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] leading-relaxed text-[#6d7a8f]">
          Prices come from files imported here; no live market feed is connected.
          {sources.includes('Synthetic seed') && ' Bars marked Synthetic seed are generated demonstration data: import real closes to replace them, then revalue.'}{' '}
          {!canImport && 'Importing and revaluing need the market data permission. '}
          After a revaluation, <Link href="/internal/risk" className="font-bold text-[#245cff] hover:underline">risk</Link>, limits and portfolio values use the new marks.
        </p>
      </OsCard>

      {canImport && <ImportPricesDialog open={dialog === 'import'} onOpenChange={(o) => !o && setDialog(null)} />}
      {canImport && <RevalueDialog open={dialog === 'revalue'} onOpenChange={(o) => !o && setDialog(null)} />}
    </>
  );
}
