'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ClipboardPaste, Download, FileUp, FileText, Pause, Play, RefreshCw } from 'lucide-react';
import { P, formatDate, formatDateTime, titleCase, type MarketSourcesSettings } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/nx/layout';
import { Switch } from '@/components/ui/controls';
import { Input, Label } from '@/components/ui/input';
import { OsButton, OsCard, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { Callout, SETTINGS_KEY } from '@/components/features/admin/settings-forms';
import { CaptureBookmarklet } from '@/components/features/market-data/capture';
import { PageImportDialog } from '@/components/features/market-data/page-import-dialog';
import { PasteTableDialog } from '@/components/features/market-data/paste-table-dialog';
import { SourceStatusChip, useRunSources, useSourceRuns, useSourcesStatus } from '@/components/features/market-data/sources';
import { MARKET_KEYS, VIA_LABEL, csvCell, downloadText, type ExchangeCode, type PageVia, type SnapshotBoard, type SnapshotMover, type SourceRunRow, type SourcesStatus } from '@/components/features/market-data/types';

const TH = 'h-[38px] px-3 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-[#4a5568] whitespace-nowrap';
const secs = (ms: number | null) => (ms === null ? '-' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
/** Harare is UTC+2 all year. */
const catHour = (hourUtc: number) => (hourUtc + 2) % 24;
const utcHour = (cat: number) => (cat + 22) % 24;
const pad = (n: number) => String(n).padStart(2, '0');
const pct = (v: number | null) => (v === null ? '-' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);
const px = (v: number | null) => (v === null ? '-' : v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(3) : v.toPrecision(3));

/** Top movers of one exchange, as a compact list (the API's own movers once taken after the close, else those computed from the latest read). */
function MoverList({ title, tone, rows }: { title: string; tone: 'up' | 'down'; rows: SnapshotMover[] }) {
  return (
    <div className="min-w-[150px] flex-1">
      <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', tone === 'up' ? 'text-[#087a61]' : 'text-[#b32b43]')}>{title}</div>
      {rows.length ? (
        rows.map((m) => (
          <div key={m.ticker} className="flex items-baseline justify-between gap-2 text-[12.5px]">
            <span className="font-semibold text-foreground" title={m.name}>{m.ticker.replace(/\.(ZW|VX)$/, '')}</span>
            <span className="num text-[#5a677c]">{px(m.price)}</span>
            <span className={cn('num w-[58px] text-right font-semibold', tone === 'up' ? 'text-[#087a61]' : 'text-[#b32b43]')}>{pct(m.changePct)}</span>
          </div>
        ))
      ) : (
        <div className="text-[12.5px] text-[#6d7a8f]">None</div>
      )}
    </div>
  );
}

function SnapshotCard({ b }: { b: SnapshotBoard }) {
  const o = b.official;
  const om = b.officialMovers && !b.officialMovers.stale && b.officialMovers.gainers.length + b.officialMovers.losers.length > 0 ? b.officialMovers : null;
  const g = (om?.gainers ?? b.gainers).slice(0, 3);
  const l = (om?.losers ?? b.losers).slice(0, 3);
  return (
    <div className="min-w-[280px] flex-1 rounded-[10px] border border-[#e8edf5] px-3 py-2.5" data-testid={`snapshot-${b.exchange}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[13px] font-bold text-foreground">{b.exchange}</span>
        <span className="text-[11.5px] text-[#6d7a8f]">
          {o?.status ? `Market ${o.status}` : ''}
          {b.asOf ? `${o?.status ? ' · ' : ''}prices as of ${formatDateTime(b.asOf)}` : ''}
        </span>
      </div>
      <div className="mt-0.5 text-[12.5px] text-[#44516b]">
        <span className="num font-semibold text-[#087a61]">{o?.gainersCount ?? b.advancers}</span> up · <span className="num font-semibold text-[#b32b43]">{o?.losersCount ?? b.decliners}</span> down
        {o?.gainersCount == null ? ` · ${b.unchanged} unchanged` : ''}
        {o?.indexName && o.indexValue !== null ? (
          <>
            {' · '}
            {o.indexName} <span className="num font-semibold">{o.indexValue.toLocaleString('en-GB', { maximumFractionDigits: 2 })}</span>
            {o.indexChangePct !== null ? ` (${pct(o.indexChangePct)})` : ''}
          </>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-4">
        <MoverList title="Top gainers" tone="up" rows={g} />
        <MoverList title="Top losers" tone="down" rows={l} />
      </div>
    </div>
  );
}
const FEED: Record<SourcesStatus['exchanges'][number]['feed'], { label: string; tone: 'green' | 'red' | 'violet' | 'grey' }> = {
  OK: { label: 'Receiving prices', tone: 'green' },
  BLOCKED: { label: 'Blocked', tone: 'red' },
  UNAVAILABLE: { label: 'Unavailable', tone: 'violet' },
  NONE: { label: 'No source run yet', tone: 'grey' },
};
/** A spreadsheet treats a cell that starts with = + - @ as a formula: prefix it, as the file exports do. */
const safe = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? '' : String(v);
  return csvCell(/^[=+\-@]/.test(s) ? `'${s}` : s);
};

/**
 * Market data sources (Settings): one row per source with its state, the last run (Harare time), rows, duration and message, a Run now
 * button per source and for all, the daily schedule (on by default, weekdays 16:30 Harare, paused only by an administrator), the counts per
 * exchange, the latest discrepancies and currency conflicts, the manual routes (Paste table, CSV import) and the run history.
 */
export function MarketSourceSyncCard() {
  const can = useCan();
  const canRun = can(P.MARKET_IMPORT);
  const canConfigure = can(P.ADMIN_SETTINGS);
  const qc = useQueryClient();
  const status = useSourcesStatus(canRun);
  const runs = useSourceRuns(12, canRun);
  const run = useRunSources();
  const [paste, setPaste] = React.useState<ExchangeCode | null>(null);
  const [pageImport, setPageImport] = React.useState(false);
  const [draft, setDraft] = React.useState({ time: '16:30', weekdaysOnly: true });
  const [idraft, setIdraft] = React.useState({ enabled: true, every: '30', from: '09:00', to: '16:30' });
  const d = status.data;

  React.useEffect(() => {
    if (!d) return;
    setDraft({ time: `${pad(catHour(d.schedule.hourUtc))}:${pad(d.schedule.minuteUtc)}`, weekdaysOnly: d.schedule.weekdaysOnly });
  }, [d?.schedule.hourUtc, d?.schedule.minuteUtc, d?.schedule.weekdaysOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  const si = d?.schedule.intraday;
  React.useEffect(() => {
    if (si) setIdraft({ enabled: si.enabled, every: String(si.everyMinutes), from: si.from, to: si.to });
  }, [si?.enabled, si?.everyMinutes, si?.from, si?.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveSchedule = useMutation({
    mutationFn: (body: { enabled?: boolean; hourUtc?: number; minuteUtc?: number; weekdaysOnly?: boolean; intraday?: { enabled?: boolean; everyMinutes?: number; from?: string; to?: string } }) => api('/market-data/sources/schedule', { method: 'PATCH', body }),
    onSuccess: async (_r, v) => {
      await qc.invalidateQueries({ queryKey: MARKET_KEYS.sourcesStatus });
      toast.success(v.enabled === false ? 'Schedule paused' : v.enabled === true && Object.keys(v).length === 1 ? 'Schedule resumed' : 'Schedule saved');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save the schedule'),
  });
  const saveSources = useMutation({
    mutationFn: (value: MarketSourcesSettings) => api(`/settings/marketdata.sources`, { method: 'PUT', body: { value } }),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: MARKET_KEYS.sourcesStatus }), qc.invalidateQueries({ queryKey: SETTINGS_KEY })]);
      toast.success('Sources updated');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not update the sources'),
  });

  if (!canRun) {
    return (
      <OsCard>
        <OsCardHeader eyebrow="Market data sources" title="Source status and schedule" description="You need the Market Import permission to see the state of the price sources or run them." />
      </OsCard>
    );
  }
  if (status.error) {
    return (
      <OsCard>
        <ErrorState message={(status.error as Error).message} onRetry={() => status.refetch()} />
      </OsCard>
    );
  }

  const busy = run.isPending || !!d?.running;
  const priced = d?.exchanges.filter((e) => e.exchange === 'ZSE' || e.exchange === 'VFEX').reduce((a, e) => a + e.priced7, 0) ?? 0;
  const scheduleDirty = !!d && (draft.time !== `${pad(catHour(d.schedule.hourUtc))}:${pad(d.schedule.minuteUtc)}` || draft.weekdaysOnly !== d.schedule.weekdaysOnly);
  const intradayDirty = !!si && (idraft.enabled !== si.enabled || Number(idraft.every) !== si.everyMinutes || idraft.from !== si.from || idraft.to !== si.to);
  const intradaySources = d?.sources.filter((x) => x.cadence === 'INTRADAY') ?? [];
  const intradayActive = intradaySources.some((x) => x.enabled);
  const conflicts = d ? [...new Map(d.conflicts.map((c) => [`${c.ticker}|${c.source}`, c])).values()] : [];

  const toggleSource = (key: string, on: boolean) => {
    if (!d) return;
    const enabled = on ? [...new Set([...d.settings.enabled, key])] : d.settings.enabled.filter((k) => k !== key);
    if (!enabled.length) return toast.error('At least one source must stay enabled');
    saveSources.mutate({ ...d.settings, enabled } as MarketSourcesSettings);
  };

  const exportRuns = (rows: SourceRunRow[]) => {
    const head = ['Started (CAT)', 'Source', 'Trigger', 'Status', 'Outcome', 'Rows read', 'Prices written', 'Securities created', 'Securities deactivated', 'Duration (ms)', 'Discrepancies', 'Currency conflicts', 'Message', 'Started by', 'How the page arrived'];
    const lines = rows.map((r) => [formatDateTime(r.startedAt), r.label, r.trigger, r.status, r.outcome ?? '', r.rowsRead, r.rowsWritten, r.securitiesCreated, r.securitiesDeactivated, r.durationMs ?? '', r.discrepancyCount, r.conflictCount, r.message ?? '', r.triggeredBy ?? '', r.acquisition ?? ''].map(safe).join(','));
    downloadText(`market-source-runs-${new Date().toISOString().slice(0, 10)}.csv`, `${head.map(csvCell).join(',')}\n${lines.join('\n')}\n`);
  };

  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader
        eyebrow="Market data sources"
        title="Source status, schedule and manual routes"
        description="Prices come from the sources below, merged by precedence: ZSE website, African Markets, African Financials (a page handed over), the Mansa API (read during market hours), afx.kwayisi.org. Each source is read at most once per page per run. When a site blocks the server, a person can hand over the page: Import page, or the one-click capture."
        actions={
          <OsButton tone="primary" onClick={() => run.mutate(null)} disabled={busy || !d} loading={run.isPending && run.variables === null}>
            <RefreshCw className={cn(d?.running && 'animate-spin')} /> Run all now
          </OsButton>
        }
      />
      <div className="space-y-5 px-[22px] pb-5 pt-4">
        {/* schedule */}
        {d?.schedule.paused ? (
          <Callout tone="warn">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span data-testid="schedule-paused">
                <span className="font-bold">Paused by an administrator</span>
                {d.schedule.pausedBy ? ` (${d.schedule.pausedBy}${d.schedule.pausedAt ? `, ${formatDateTime(d.schedule.pausedAt)}` : ''})` : ''}. Prices are not collected automatically until the schedule is resumed.
              </span>
              <OsButton onClick={() => saveSchedule.mutate({ enabled: true })} loading={saveSchedule.isPending} disabled={saveSchedule.isPending}>
                <Play /> Resume schedule
              </OsButton>
            </div>
          </Callout>
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3">
            <div className="text-[13px] leading-relaxed text-[#44516b]" data-testid="schedule-on">
              <div>
                <StatusChip tone="green" className="mr-2 h-[24px]">
                  Scheduled
                </StatusChip>
                {d?.schedule.weekdaysOnly ? 'Weekdays' : 'Every day'} at <span className="num font-semibold">{d?.schedule.harareTime ?? '16:30'} CAT</span> (after the 16:00 close){d?.schedule.isDefault ? ', the standard schedule' : ''}.
              </div>
              <div className="mt-1">
                Next run: <span className="num font-semibold">{d?.schedule.nextRunAt ? formatDateTime(d.schedule.nextRunAt) : '-'}</span>
                {d?.running && <span className="ml-2 font-semibold text-[#2052dc]">A run is in progress{d.runningSince ? ` since ${formatDateTime(d.runningSince)}` : ''}.</span>}
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="grid gap-1">
                <Label htmlFor="ms-time">Run time (CAT)</Label>
                <Input id="ms-time" type="time" value={draft.time} disabled={!canRun || saveSchedule.isPending} onChange={(e) => setDraft((s) => ({ ...s, time: e.target.value }))} className="w-[120px]" />
              </div>
              <label className="flex items-center gap-2 pb-2 text-[13px]">
                <input type="checkbox" checked={draft.weekdaysOnly} disabled={saveSchedule.isPending} onChange={(e) => setDraft((s) => ({ ...s, weekdaysOnly: e.target.checked }))} />
                Weekdays only
              </label>
              <OsButton
                onClick={() => {
                  const [h, m] = draft.time.split(':').map(Number);
                  if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return toast.error('Enter a valid time');
                  saveSchedule.mutate({ hourUtc: utcHour(h), minuteUtc: m, weekdaysOnly: draft.weekdaysOnly });
                }}
                disabled={!scheduleDirty || saveSchedule.isPending}
              >
                Save schedule
              </OsButton>
              <OsButton onClick={() => saveSchedule.mutate({ enabled: false })} disabled={saveSchedule.isPending}>
                <Pause /> Pause
              </OsButton>
            </div>
          </div>
        )}

        {/* intraday refresh of the API source */}
        {d && !d.schedule.paused && si && intradaySources.length > 0 && (
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3" data-testid="intraday">
            <div className="text-[13px] leading-relaxed text-[#44516b]">
              <div>
                <StatusChip tone={si.enabled && intradayActive ? 'green' : 'grey'} className="mr-2 h-[24px]">
                  {!si.enabled ? 'Intraday off' : intradayActive ? 'Intraday on' : 'Intraday waiting'}
                </StatusChip>
                {intradaySources.map((x) => x.label).join(', ')}: every <span className="num font-semibold">{si.everyMinutes} min</span> on weekdays, <span className="num font-semibold">{si.from} to {si.to} CAT</span>. About {Math.ceil(((Number(si.to.slice(0, 2)) * 60 + Number(si.to.slice(3))) - (Number(si.from.slice(0, 2)) * 60 + Number(si.from.slice(3)))) / si.everyMinutes) + 1} runs a day, 2 requests each, inside the 100 a day of the free plan.
              </div>
              <div className="mt-1">
                Next: <span className="num font-semibold">{si.enabled && intradayActive && si.nextRunAt ? formatDateTime(si.nextRunAt) : '-'}</span>
                {si.enabled && !intradayActive && <span className="ml-3 font-semibold text-[#8c5a0b]">Switch the source on in the table below to start it.</span>}
                {si.lastStartedAt && <span className="ml-3 text-[#6d7a8f]">Last: {formatDateTime(si.lastStartedAt)}</span>}
              </div>
            </div>
            {canRun && (
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex items-center gap-2 pb-2 text-[13px]">
                  <Switch checked={idraft.enabled} onCheckedChange={(v) => setIdraft((x) => ({ ...x, enabled: v }))} disabled={saveSchedule.isPending} aria-label="Intraday refresh on or off" />
                  On
                </label>
                <div className="grid gap-1">
                  <Label htmlFor="ms-every">Every (min)</Label>
                  <Input id="ms-every" type="number" min={15} max={120} step={5} value={idraft.every} disabled={saveSchedule.isPending} onChange={(e) => setIdraft((x) => ({ ...x, every: e.target.value }))} className="w-[90px]" />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="ms-from">From (CAT)</Label>
                  <Input id="ms-from" type="time" value={idraft.from} disabled={saveSchedule.isPending} onChange={(e) => setIdraft((x) => ({ ...x, from: e.target.value }))} className="w-[110px]" />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="ms-to">To (CAT)</Label>
                  <Input id="ms-to" type="time" value={idraft.to} disabled={saveSchedule.isPending} onChange={(e) => setIdraft((x) => ({ ...x, to: e.target.value }))} className="w-[110px]" />
                </div>
                <OsButton
                  onClick={() => {
                    const every = Number(idraft.every);
                    if (!Number.isInteger(every) || every < 15 || every > 120) return toast.error('Every must be 15 to 120 minutes');
                    if (!idraft.from || !idraft.to || idraft.from >= idraft.to) return toast.error('The window must start before it ends');
                    saveSchedule.mutate({ intraday: { enabled: idraft.enabled, everyMinutes: every, from: idraft.from, to: idraft.to } });
                  }}
                  disabled={!intradayDirty || saveSchedule.isPending}
                >
                  Save intraday
                </OsButton>
              </div>
            )}
          </div>
        )}

        {/* per exchange */}
        <div>
          <p className="text-[13px] font-semibold text-foreground" data-testid="exchange-line">
            {d ? `${d.exchanges.filter((e) => e.exchange === 'ZSE' || e.exchange === 'VFEX').map((e) => `${e.exchange} ${e.active}`).join(' · ')} active, ${priced} priced in the last 7 days` : 'Loading counts...'}
          </p>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            {(d?.exchanges ?? []).filter((e) => e.exchange === 'ZSE' || e.exchange === 'VFEX').map((e) => {
              const feed = e.exchange === 'VFEX' && e.feed !== 'OK' ? { label: 'Blocked / no open source', tone: 'red' as const } : FEED[e.feed];
              return (
                <div key={e.exchange} className="rounded-[12px] border border-[#e1e7f0] px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[15px] font-extrabold">{e.exchange}</div>
                    <StatusChip tone={feed.tone} className="h-[24px]">
                      {feed.label}
                    </StatusChip>
                  </div>
                  <div className="num mt-1 text-[12.5px] text-[#5a677c]">
                    {e.active} active · {e.priced7} priced in the last 7 days{e.latest ? ` · newest price ${e.latest}` : ''}
                  </div>
                  {e.message && (
                    <div className="mt-2 text-[12.5px] leading-relaxed text-[#6f4a0a]">
                      {e.message}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <OsButton tone="primary" onClick={() => setPageImport(true)}>
                          <FileText /> Import page
                        </OsButton>
                        <OsButton onClick={() => setPaste(e.exchange as ExchangeCode)}>
                          <ClipboardPaste /> Paste table
                        </OsButton>
                        <OsButton asChild>
                          <Link href="/internal/operations/market-data">
                            <FileUp /> CSV price import
                          </Link>
                        </OsButton>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {d && d.exchanges.some((e) => e.exchange !== 'ZSE' && e.exchange !== 'VFEX') && <p className="mt-2 text-[12px] text-[#6d7a8f]">Other listings in the master (not covered by these sources): {d.exchanges.filter((e) => e.exchange !== 'ZSE' && e.exchange !== 'VFEX').map((e) => `${e.exchange} ${e.active}`).join(' · ')}.</p>}
        </div>

        {/* sources */}
        <div className="overflow-x-auto rounded-[12px] border border-[#e1e7f0]">
          <table className="w-full min-w-[980px] border-collapse text-[12.5px]" data-testid="sources-table">
            <thead>
              <tr className="bg-[#fbfcfe]">
                <th className={TH}>Source</th>
                <th className={TH}>Status</th>
                <th className={TH}>Last run</th>
                <th className={cn(TH, 'text-right')}>Rows</th>
                <th className={cn(TH, 'text-right')}>Duration</th>
                <th className={TH}>Message</th>
                <th className={cn(TH, 'text-right')}>Action</th>
              </tr>
            </thead>
            <tbody>
              {(d?.sources ?? []).map((s) => (
                <tr key={s.key} className="border-t border-[#eceff2] align-top" data-testid={`source-${s.key}`}>
                  <td className="px-3 py-3">
                    <div className="font-extrabold">{s.label}</div>
                    <div className="text-[11.5px] text-[#6d7a8f]">
                      {s.exchanges.join(' + ')} · precedence {s.precedence} ·{' '}
                      <a href={s.homepage} target="_blank" rel="noreferrer" className="font-semibold text-[#245cff] hover:underline">
                        site
                      </a>
                    </div>
                    <details className="mt-1 text-[11.5px] text-[#6d7a8f]">
                      <summary className="cursor-pointer font-semibold">Terms and politeness</summary>
                      <p className="mt-1 max-w-[320px] leading-relaxed">{s.terms}</p>
                    </details>
                  </td>
                  <td className="px-3 py-3">
                    <SourceStatusChip status={s.status} />
                    {s.lastSuccess && s.status !== 'HEALTHY' && <div className="mt-1 text-[11px] text-[#6d7a8f]">Last success {formatDateTime(s.lastSuccess.startedAt)}</div>}
                  </td>
                  <td className="num px-3 py-3 whitespace-nowrap">{s.lastRun ? formatDateTime(s.lastRun.startedAt) : '-'}{s.lastRun && <div className="text-[11px] text-[#6d7a8f]">{titleCase(s.lastRun.trigger.toLowerCase())}</div>}</td>
                  <td className="num px-3 py-3 text-right">{s.lastRun ? `${s.lastRun.rowsRead} read` : '-'}{s.lastRun && <div className="text-[11px] text-[#6d7a8f]">{s.lastRun.rowsWritten} written</div>}</td>
                  <td className="num px-3 py-3 text-right whitespace-nowrap">{secs(s.lastRun?.durationMs ?? null)}</td>
                  <td className="max-w-[300px] px-3 py-3 text-[#44516b]">
                    {s.lastRun?.message ?? (s.status === 'NEVER_RUN' ? 'Not run yet.' : s.status === 'PAUSED' ? 'Not part of the scheduled run.' : 'Read normally.')}
                    {s.runBlockedReason && <div className="mt-1 text-[11.5px] text-[#8c5a0b]">{s.runBlockedReason}</div>}
                    {s.key === 'MANSA_API' && (
                      <div className={cn('mt-1 text-[11.5px]', s.accessConfigured ? 'font-semibold text-[#087a61]' : 'font-semibold text-[#8c5a0b]')} data-testid="mansa-key">
                        {s.accessConfigured ? 'API key configured on the server.' : 'API key missing: ask the administrator to set MANSA_API_KEY on the server.'}
                      </div>
                    )}
                    {s.status === 'BLOCKED' && (
                      <div className="mt-1 text-[11.5px] text-[#6d7a8f]">
                        The site's bot protection answers the server, and the app does not try to get past it. Permission from the site (an API key or an allowed server address) or an official feed (ZSE Data Direct) lets this run by itself. Until then: Import page, the one-click capture, Paste table or the CSV import.
                        {s.key === 'AFRICAN_FINANCIALS' && s.accessConfigured && <span className="mt-1 block font-semibold text-[#087a61]">An access header from the site is configured on the server.</span>}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <div className="flex items-center justify-end gap-2.5">
                      {canConfigure && <Switch checked={s.enabled} onCheckedChange={(v) => toggleSource(s.key, v)} disabled={saveSources.isPending} aria-label={`${s.label}: ${s.enabled ? 'enabled in the scheduled run' : 'paused'}`} />}
                      <OsButton onClick={() => run.mutate(s.key)} disabled={busy || !!s.runBlockedUntil} loading={run.isPending && run.variables === s.key} title={s.runBlockedReason ?? undefined}>
                        <RefreshCw className={cn(d?.running && 'animate-spin')} /> Run now
                      </OsButton>
                    </div>
                  </td>
                </tr>
              ))}
              {!d && (
                <tr>
                  <td colSpan={7} className="px-3 py-4 text-[#6d7a8f]">
                    Loading...
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* the newest African Financials page held, however it arrived */}
        {d?.latestPage && (
          <div className="rounded-[12px] border border-[#e1e7f0] px-4 py-3 text-[12.5px] leading-relaxed text-[#44516b]" data-testid="latest-page">
            <div className="text-[13px] font-bold text-foreground">Latest African Financials page held</div>
            <div className="mt-0.5">
              {d.latestPage.pages.map((p) => `${p.exchange} ${p.marketDate ? formatDate(p.marketDate) : '-'} (${p.rowCount} prices)`).join(' · ')}. Received {formatDateTime(d.latestPage.at)} by {VIA_LABEL[d.latestPage.via as PageVia] ?? d.latestPage.via}
              {d.latestPage.by ? `, ${d.latestPage.by}` : ''}. The page's price table is kept with the run.
            </div>
            {(() => {
              const seen = new Set<string>();
              const lines = d.latestPage.pages.flatMap((p) => [...p.rates, ...p.indices]).map((r) => `${r.label} ${r.value}${r.change ? ` (${r.change})` : ''}`).filter((t) => (seen.has(t) ? false : (seen.add(t), true)));
              return lines.length ? <div className="mt-0.5 text-[#5a677c]">Recorded, not applied: {lines.join(' · ')}.</div> : null;
            })()}
          </div>
        )}

        {/* the Mansa market snapshot: movers from the latest read, official figures once a day (recorded only) */}
        {d?.latestSnapshot && d.latestSnapshot.boards.length > 0 && (
          <div className="rounded-[12px] border border-[#e1e7f0] px-4 py-3" data-testid="market-snapshot">
            <div className="text-[13px] font-bold text-foreground">Market snapshot (Mansa API)</div>
            <div className="mb-2 text-[12px] text-[#6d7a8f]">
              Read {formatDateTime(d.latestSnapshot.at)}.{' '}
              {d.latestSnapshot.officialAt ? `Market status, index and official movers as of ${formatDateTime(d.latestSnapshot.officialAt)} (taken once a day after the close). ` : 'Market status, index and official movers are taken once a day after the 16:00 close. '}
              Recorded only: nothing here changes a price.
            </div>
            <div className="flex flex-wrap gap-3">
              {d.latestSnapshot.boards.map((b) => (
                <SnapshotCard key={b.exchange} b={b} />
              ))}
            </div>
          </div>
        )}

        {/* index reading */}
        {d?.index && (
          <p className="text-[12.5px] text-[#44516b]">
            ZSE All Share index {d.index.date ? `(${d.index.date})` : ''}: <span className="num font-semibold">{d.index.value}</span>
            {d.index.change ? ` (${d.index.change})` : ''}
            {d.index.ytdPct ? `, ${d.index.ytdPct}% year to date` : ''}
            {d.index.marketCap ? `, market cap ${d.index.marketCap.text}` : ''}. Source: afx.kwayisi.org. Prices from that source are quoted in ZWG.
          </p>
        )}

        {/* conflicts and discrepancies */}
        {conflicts.length > 0 && (
          <div className="rounded-[12px] border border-[#f2b8c2]" data-testid="conflicts">
            <div className="border-b border-[#f2d3d9] bg-[#fff6f7] px-4 py-2.5 text-[13px] font-bold text-[#b32b43]">
              Currency conflicts ({conflicts.length}): skipped. A source never changes the currency of a security that already exists; a person decides what to do (for example a separate ZWG listing).
            </div>
            <div className="nx-scroll max-h-[200px] overflow-auto">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-[#fbfcfe]">
                    <th className={TH}>Ticker</th>
                    <th className={TH}>In the master</th>
                    <th className={TH}>Source quote</th>
                    <th className={cn(TH, 'text-right')}>Price</th>
                    <th className={TH}>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {conflicts.map((c) => (
                    <tr key={`${c.ticker}-${c.source}`} className="border-t border-[#eceff2]">
                      <td className="px-3 py-2 font-bold">{c.ticker}</td>
                      <td className="px-3 py-2">{c.existingCurrency}</td>
                      <td className="px-3 py-2">{c.sourceCurrency}</td>
                      <td className="num px-3 py-2 text-right">{c.sourcePrice}</td>
                      <td className="px-3 py-2 text-[#6d7a8f]">{c.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <div className="rounded-[12px] border border-[#e1e7f0]" data-testid="discrepancies">
          <div className="border-b border-[#eceff4] bg-[#fbfcfe] px-4 py-2.5 text-[13px] font-bold">Latest discrepancies between sources {d ? `(more than ${d.settings.discrepancyPct}% apart; the higher-precedence price is kept)` : ''}</div>
          {d && d.discrepancies.length === 0 ? (
            <p className="px-4 py-3 text-[12.5px] text-[#6d7a8f]">None in the latest runs.</p>
          ) : (
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[#fbfcfe]">
                  <th className={TH}>Ticker</th>
                  <th className={TH}>Date</th>
                  <th className={TH}>Kept</th>
                  <th className={TH}>Other</th>
                  <th className={cn(TH, 'text-right')}>Difference</th>
                </tr>
              </thead>
              <tbody>
                {(d?.discrepancies ?? []).map((x) => (
                  <tr key={`${x.ticker}-${x.date}-${x.other.source}`} className="border-t border-[#eceff2]">
                    <td className="px-3 py-2 font-bold">{x.ticker}</td>
                    <td className="num px-3 py-2">{x.date}</td>
                    <td className="num px-3 py-2">
                      {x.kept.price} <span className="text-[11px] text-[#6d7a8f]">{x.kept.source}</span>
                    </td>
                    <td className="num px-3 py-2">
                      {x.other.price} <span className="text-[11px] text-[#6d7a8f]">{x.other.source}</span>
                    </td>
                    <td className="num px-3 py-2 text-right font-semibold text-[#8c5a0b]">{x.diffPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* history */}
        <p className="text-[12.5px] text-[#5a677c]" data-testid="history-note">
          Price history: {d?.history.message ?? 'No source offers price history: daily snapshots accumulate from the first run.'} Missing days can be filled from a price file with the CSV import.
        </p>

        {/* manual routes */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="os-label text-[11px]">Manual routes</span>
          <OsButton tone="primary" onClick={() => setPageImport(true)}>
            <FileText /> Import African Financials page
          </OsButton>
          <OsButton onClick={() => setPaste('ZSE')}>
            <ClipboardPaste /> Paste table: ZSE
          </OsButton>
          <OsButton onClick={() => setPaste('VFEX')}>
            <ClipboardPaste /> Paste table: VFEX
          </OsButton>
          <OsButton asChild>
            <Link href="/internal/operations/market-data">
              <FileUp /> CSV price import
            </Link>
          </OsButton>
        </div>

        <CaptureBookmarklet />

        {/* run history */}
        <div className="rounded-[12px] border border-[#e1e7f0]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eceff4] bg-[#fbfcfe] px-4 py-2.5">
            <span className="text-[13px] font-bold">Run history</span>
            <OsButton onClick={() => exportRuns(runs.data?.data ?? [])} disabled={!runs.data?.data.length}>
              <Download /> Export CSV
            </OsButton>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-[12.5px]" data-testid="run-history">
              <thead>
                <tr className="bg-[#fbfcfe]">
                  <th className={TH}>Started</th>
                  <th className={TH}>Source</th>
                  <th className={TH}>Trigger</th>
                  <th className={TH}>Status</th>
                  <th className={cn(TH, 'text-right')}>Read</th>
                  <th className={cn(TH, 'text-right')}>Written</th>
                  <th className={cn(TH, 'text-right')}>Created</th>
                  <th className={cn(TH, 'text-right')}>Deactivated</th>
                  <th className={cn(TH, 'text-right')}>Duration</th>
                  <th className={TH}>Message</th>
                </tr>
              </thead>
              <tbody>
                {(runs.data?.data ?? []).map((r) => (
                  <tr key={r.id} className="border-t border-[#eceff2]">
                    <td className="num px-3 py-2 whitespace-nowrap">{formatDateTime(r.startedAt)}</td>
                    <td className="px-3 py-2">{r.label}</td>
                    <td className="px-3 py-2">{titleCase(r.trigger.toLowerCase())}{r.acquisition || r.triggeredBy ? <div className="text-[11px] text-[#6d7a8f]">{[r.acquisition ? VIA_LABEL[r.acquisition.split('+')[0] as PageVia] ?? null : null, r.triggeredBy].filter(Boolean).join(' · ')}</div> : null}</td>
                    <td className="px-3 py-2">
                      <SourceStatusChip status={r.outcome === 'OK' ? 'HEALTHY' : r.outcome === 'PARTIAL' ? 'PARTIAL' : r.outcome === 'UNAVAILABLE' ? 'UNAVAILABLE' : r.outcome === 'BLOCKED' ? 'BLOCKED' : r.status === 'SUCCESS' ? 'HEALTHY' : r.status === 'PARTIAL' ? 'PARTIAL' : 'FAILED'} className="h-[22px] px-2 text-[11.5px]" />
                    </td>
                    <td className="num px-3 py-2 text-right">{r.rowsRead}</td>
                    <td className="num px-3 py-2 text-right">{r.rowsWritten}</td>
                    <td className="num px-3 py-2 text-right">{r.securitiesCreated}</td>
                    <td className="num px-3 py-2 text-right">{r.securitiesDeactivated}</td>
                    <td className="num px-3 py-2 text-right whitespace-nowrap">{secs(r.durationMs)}</td>
                    <td className="max-w-[260px] truncate px-3 py-2 text-[#5d6980]" title={r.message ?? ''}>
                      {r.message ?? ''}
                    </td>
                  </tr>
                ))}
                {runs.data && runs.data.data.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-3 py-3 text-[#6f7c92]">
                      No runs yet. The first scheduled run is at the next run time above, or press Run all now.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {paste && <PasteTableDialog open exchange={paste} onOpenChange={(o) => !o && setPaste(null)} />}
      <PageImportDialog open={pageImport} onOpenChange={setPageImport} />
    </OsCard>
  );
}
