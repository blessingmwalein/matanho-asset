'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { P, formatDateTime } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/nx/layout';
import { OsButton, OsCard, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { Input, Label } from '@/components/ui/input';

interface JobResponse {
  jobId: string;
  schedule: {
    enabled: boolean;
    hourUtc: number;
    minuteUtc: number;
    nextRunAt: string | null;
    dueNow: boolean;
  };
  status: {
    running: boolean;
    currentRunStartedAt: string | null;
    lastRunStartedAt: string | null;
    lastRunCompletedAt: string | null;
    lastRunStatus: 'SUCCEEDED' | 'FAILED' | null;
    lastError: string | null;
  };
}

interface SyncResult {
  rowsRead: number;
  rejected: Array<{ source: string; reason: string }>;
  securitiesCreated: number;
  securitiesUpdated: number;
  pricesInserted: number;
  pricesUpdated: number;
}

export function MarketSourceSyncCard() {
  const can = useCan();
  const canRun = can(P.MARKET_IMPORT);
  const qc = useQueryClient();
  const job = useQuery({
    queryKey: ['market-data', 'af-sync-job'],
    queryFn: () => api<JobResponse>('/market-data/sources/africanfinancials/job'),
    staleTime: 15_000,
    refetchInterval: 15_000,
  });
  const [draft, setDraft] = React.useState({ enabled: true, hourUtc: 16, minuteUtc: 0 });
  React.useEffect(() => {
    if (!job.data) return;
    setDraft({ enabled: job.data.schedule.enabled, hourUtc: job.data.schedule.hourUtc, minuteUtc: job.data.schedule.minuteUtc });
  }, [job.data]);

  const save = useMutation({
    mutationFn: () =>
      api('/market-data/sources/africanfinancials/job', {
        method: 'PATCH',
        body: { enabled: draft.enabled, hourUtc: draft.hourUtc, minuteUtc: draft.minuteUtc },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['market-data', 'af-sync-job'] });
      toast.success('Source sync schedule updated');
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save schedule'),
  });

  const runNow = useMutation({
    mutationFn: () => api<SyncResult>('/market-data/sources/africanfinancials/job/run-now', { method: 'POST', body: {} }),
    onSuccess: async (r) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['market-data', 'af-sync-job'] }), qc.invalidateQueries({ queryKey: ['market-data'] })]);
      toast.success(`Sync complete: ${r.rowsRead} rows`, {
        description:
          r.rejected.length > 0
            ? `${r.rejected.length} source warning${r.rejected.length === 1 ? '' : 's'}`
            : `${r.securitiesCreated} created · ${r.securitiesUpdated} updated · ${r.pricesInserted + r.pricesUpdated} closes upserted`,
      });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Sync failed'),
  });

  if (job.error) {
    return (
      <OsCard>
        <ErrorState message={(job.error as Error).message} onRetry={() => job.refetch()} />
      </OsCard>
    );
  }

  return (
    <OsCard>
      <OsCardHeader
        eyebrow="Market data source"
        title="AfricanFinancials EOD sync"
        description="Daily source pull for ZSE and VFEX closes. Default schedule is 16:00 UTC."
        actions={
          <div className="flex items-center gap-2">
            <StatusChip tone={job.data?.status.running ? 'blue' : job.data?.status.lastRunStatus === 'FAILED' ? 'red' : 'green'}>
              {job.data?.status.running ? 'Running' : job.data?.status.lastRunStatus === 'FAILED' ? 'Last failed' : 'Ready'}
            </StatusChip>
            <StatusChip tone={draft.enabled ? 'green' : 'grey'}>{draft.enabled ? 'Scheduled' : 'Paused'}</StatusChip>
          </div>
        }
      />
      <div className="px-[22px] pb-5 pt-4">
        <div className="mb-3 space-y-1 text-[12.5px] text-[#44516b]">
          <p>
            Next run: <span className="num font-semibold">{job.data?.schedule.nextRunAt ? formatDateTime(job.data.schedule.nextRunAt) : '—'}</span>
          </p>
          <p>
            Last completed: <span className="num font-semibold">{job.data?.status.lastRunCompletedAt ? formatDateTime(job.data.status.lastRunCompletedAt) : '—'}</span>
          </p>
          {job.data?.status.lastError && <p className="text-danger">{job.data.status.lastError}</p>}
        </div>

        <label className="mb-3 flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft((s) => ({ ...s, enabled: e.target.checked }))} disabled={!canRun} />
          Enable automatic daily run
        </label>

        <div className="grid grid-cols-2 gap-3 md:max-w-[320px]">
          <div className="grid gap-1">
            <Label htmlFor="af-hour-settings">Hour (UTC)</Label>
            <Input
              id="af-hour-settings"
              type="number"
              min={0}
              max={23}
              value={draft.hourUtc}
              disabled={!canRun}
              onChange={(e) => setDraft((s) => ({ ...s, hourUtc: Math.min(23, Math.max(0, Number(e.target.value || 0))) }))}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="af-minute-settings">Minute (UTC)</Label>
            <Input
              id="af-minute-settings"
              type="number"
              min={0}
              max={59}
              value={draft.minuteUtc}
              disabled={!canRun}
              onChange={(e) => setDraft((s) => ({ ...s, minuteUtc: Math.min(59, Math.max(0, Number(e.target.value || 0))) }))}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <OsButton onClick={() => save.mutate()} disabled={!canRun || save.isPending}>
            Save schedule
          </OsButton>
          <OsButton onClick={() => runNow.mutate()} disabled={!canRun || runNow.isPending || !!job.data?.status.running}>
            <RefreshCw className={cn((runNow.isPending || job.data?.status.running) && 'animate-spin')} /> Run now
          </OsButton>
        </div>
        {!canRun && <p className="mt-2 text-[12px] text-[#6f7c92]">You need Market Import permission to run or schedule this source sync.</p>}
      </div>
    </OsCard>
  );
}
