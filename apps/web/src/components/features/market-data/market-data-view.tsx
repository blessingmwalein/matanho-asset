'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, FileUp, RefreshCw } from 'lucide-react';
import { ASSET_CLASS_LABELS, P, formatDate, formatDateTime, formatPrice } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, PanelSkeleton } from '@/components/nx/layout';
import { OsButton, OsCard, OsCardHeader, OsKpiCard, OsPageHeader, StatusChip } from '@/components/os/os-ui';
import { Input, Label } from '@/components/ui/input';
import { ImportPricesDialog } from './import-dialog';
import { RevalueDialog } from './revalue-dialog';
import { CSV_TEMPLATE, MARKET_KEYS, STALE_DAYS, daysOld, downloadText, type AfricanFinancialsJobResponse, type AfricanFinancialsSyncResult, type MarketSecuritiesResponse } from './types';

const signedPct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;

export function MarketDataView() {
  const can = useCan();
  const canImport = can(P.MARKET_IMPORT);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: MARKET_KEYS.securities, queryFn: () => api<MarketSecuritiesResponse>('/market-data/securities'), staleTime: 30_000 });
  const afJob = useQuery({
    queryKey: ['market-data', 'af-sync-job'],
    queryFn: () => api<AfricanFinancialsJobResponse>('/market-data/sources/africanfinancials/job'),
    enabled: canImport,
    staleTime: 15_000,
    refetchInterval: canImport ? 15_000 : false,
  });
  const [dialog, setDialog] = React.useState<'import' | 'revalue' | null>(null);
  const [scheduleDraft, setScheduleDraft] = React.useState({ enabled: false, hourUtc: 16, minuteUtc: 0 });
  React.useEffect(() => {
    if (!afJob.data) return;
    setScheduleDraft({
      enabled: afJob.data.schedule.enabled,
      hourUtc: afJob.data.schedule.hourUtc,
      minuteUtc: afJob.data.schedule.minuteUtc,
    });
  }, [afJob.data]);

  const runSync = useMutation({
    mutationFn: () => api<AfricanFinancialsSyncResult>('/market-data/sources/africanfinancials/job/run-now', { method: 'POST', body: {} }),
    onSuccess: async (r) => {
      await Promise.all([qc.invalidateQueries({ queryKey: MARKET_KEYS.securities }), qc.invalidateQueries({ queryKey: ['market-data', 'af-sync-job'] })]);
      toast.success(`Source sync finished: ${r.rowsRead} rows`, {
        description:
          r.rejected.length > 0
            ? `${r.rejected.length} source warning${r.rejected.length === 1 ? '' : 's'}: ${r.rejected.map((x) => `${x.source} (${x.reason})`).join('; ')}`
            : `${r.securitiesCreated} created · ${r.securitiesUpdated} updated · ${r.pricesInserted + r.pricesUpdated} closes upserted`,
      });
    },
    onError: (e) => toast.error('AfricanFinancials sync failed', { description: e instanceof Error ? e.message : 'Please try again.' }),
  });
  const saveSchedule = useMutation({
    mutationFn: () =>
      api('/market-data/sources/africanfinancials/job', {
        method: 'PATCH',
        body: { enabled: scheduleDraft.enabled, hourUtc: scheduleDraft.hourUtc, minuteUtc: scheduleDraft.minuteUtc },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['market-data', 'af-sync-job'] });
      toast.success('Source sync schedule updated');
    },
    onError: (e) => toast.error('Could not update schedule', { description: e instanceof Error ? e.message : 'Please try again.' }),
  });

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
            {canImport && (
              <OsButton onClick={() => runSync.mutate()} disabled={runSync.isPending || afJob.data?.status.running}>
                <RefreshCw className={cn((runSync.isPending || afJob.data?.status.running) && 'animate-spin')} /> Run source sync now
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

      {canImport && (
        <OsCard className="mt-4">
          <OsCardHeader
            eyebrow="AfricanFinancials source sync"
            title="Schedule, run state and history"
            description="This job pulls ZSE and VFEX closes from AfricanFinancials and upserts market data."
          />
          <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <div className="rounded-[14px] border border-[#e7ebf3] bg-[#fbfcfe] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip tone={afJob.data?.status.running ? 'blue' : afJob.data?.status.lastRunStatus === 'FAILED' ? 'red' : 'green'}>
                  {afJob.data?.status.running ? 'Running now' : afJob.data?.status.lastRunStatus === 'FAILED' ? 'Last run failed' : 'Ready'}
                </StatusChip>
                {afJob.data?.schedule.enabled ? <StatusChip tone="green">Schedule enabled</StatusChip> : <StatusChip tone="grey">Schedule paused</StatusChip>}
              </div>
              <div className="mt-3 space-y-1 text-[12.5px] text-[#44516b]">
                <p>
                  Next run:{' '}
                  <span className="num font-semibold">
                    {afJob.data?.schedule.nextRunAt ? formatDateTime(afJob.data.schedule.nextRunAt) : '—'}
                  </span>
                </p>
                <p>
                  Last started:{' '}
                  <span className="num font-semibold">
                    {afJob.data?.status.lastRunStartedAt ? formatDateTime(afJob.data.status.lastRunStartedAt) : '—'}
                  </span>
                </p>
                <p>
                  Last completed:{' '}
                  <span className="num font-semibold">
                    {afJob.data?.status.lastRunCompletedAt ? formatDateTime(afJob.data.status.lastRunCompletedAt) : '—'}
                  </span>
                </p>
              </div>
              {afJob.data?.status.lastError && <p className="mt-2 text-[12px] text-danger">{afJob.data.status.lastError}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <OsButton onClick={() => runSync.mutate()} disabled={runSync.isPending || afJob.data?.status.running}>
                  <RefreshCw className={cn((runSync.isPending || afJob.data?.status.running) && 'animate-spin')} /> Re-run now
                </OsButton>
                <OsButton onClick={() => void afJob.refetch()} disabled={afJob.isFetching}>
                  Refresh status
                </OsButton>
              </div>
            </div>

            <div className="rounded-[14px] border border-[#e7ebf3] bg-[#fbfcfe] p-4">
              <div className="mb-3 text-[12px] font-bold uppercase tracking-[0.08em] text-[#54627b]">Daily schedule (UTC)</div>
              <label className="mb-3 flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={scheduleDraft.enabled}
                  onChange={(e) => setScheduleDraft((s0) => ({ ...s0, enabled: e.target.checked }))}
                />
                Enable automatic run
              </label>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1">
                  <Label htmlFor="af-hour">Hour</Label>
                  <Input
                    id="af-hour"
                    type="number"
                    min={0}
                    max={23}
                    value={scheduleDraft.hourUtc}
                    onChange={(e) => setScheduleDraft((s0) => ({ ...s0, hourUtc: Math.min(23, Math.max(0, Number(e.target.value || 0))) }))}
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="af-minute">Minute</Label>
                  <Input
                    id="af-minute"
                    type="number"
                    min={0}
                    max={59}
                    value={scheduleDraft.minuteUtc}
                    onChange={(e) => setScheduleDraft((s0) => ({ ...s0, minuteUtc: Math.min(59, Math.max(0, Number(e.target.value || 0))) }))}
                  />
                </div>
              </div>
              <p className="mt-2 text-[12px] text-[#6f7c92]">Harare is UTC+2 most of the year (for example 16:00 UTC = 18:00 Harare).</p>
              <div className="mt-3">
                <OsButton onClick={() => saveSchedule.mutate()} disabled={saveSchedule.isPending}>
                  Save schedule
                </OsButton>
              </div>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto rounded-[12px] border border-[#eceff2]">
            <table className="w-full min-w-[760px] border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[#fbfcfe] text-left">
                  <th className="h-[40px] px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">Run time</th>
                  <th className="h-[40px] px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">Trigger</th>
                  <th className="h-[40px] px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">Status</th>
                  <th className="h-[40px] px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568] text-right">Rows</th>
                  <th className="h-[40px] px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568] text-right">Upserts</th>
                  <th className="h-[40px] px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568]">Message</th>
                </tr>
              </thead>
              <tbody>
                {(afJob.data?.runs ?? []).slice(0, 8).map((run) => (
                  <tr key={run.id} className="border-t border-[#eceff2]">
                    <td className="px-3 py-2.5 num">{formatDateTime(run.createdAt)}</td>
                    <td className="px-3 py-2.5">{run.trigger}</td>
                    <td className="px-3 py-2.5">
                      <StatusChip tone={run.action === 'AFRICAN_FINANCIALS_SYNC_COMPLETED' ? 'green' : 'red'}>{run.action === 'AFRICAN_FINANCIALS_SYNC_COMPLETED' ? 'Completed' : 'Failed'}</StatusChip>
                    </td>
                    <td className="px-3 py-2.5 text-right num">{run.rowsRead ?? '—'}</td>
                    <td className="px-3 py-2.5 text-right num">{run.pricesUpserted ?? '—'}</td>
                    <td className="px-3 py-2.5 text-[#5d6980]">{run.message ?? '—'}</td>
                  </tr>
                ))}
                {!afJob.data?.runs?.length && (
                  <tr>
                    <td colSpan={6} className="px-3 py-3 text-[#6f7c92]">
                      No source-sync runs yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </OsCard>
      )}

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
          Prices come from imported files and the manual AfricanFinancials source sync.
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
