'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDateTime } from '@nexus/shared';
import { api } from '@/lib/api';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/controls';
import { StatusChip } from '@/components/os/os-ui';
import type { SourceHealth } from './types';

export function useSourceHealth(enabled = true) {
  return useQuery({ queryKey: ['recon', 'source-health'], queryFn: () => api<SourceHealth>('/reconciliation/source-health'), enabled, refetchInterval: 60_000 });
}

const FEED_TONE = { LIVE: 'green', STALE: 'amber', NONE: 'grey' } as const;
const FEED_LABEL = { LIVE: 'Live', STALE: 'Stale', NONE: 'No submissions' } as const;

/** One row per custodian feed: latest submission and how many records still wait for matching. All derived from real custodian submissions. */
export function SourceHealthDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const q = useSourceHealth(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Source health" description="Independently received custodian feeds. A feed is live when it has submitted within the last three days." size="lg">
        {q.isLoading && <Skeleton className="h-32 w-full" />}
        {q.error && <p className="text-[13px] text-danger">{(q.error as Error).message}</p>}
        {q.data && q.data.feeds.length === 0 && <p className="text-[13px] text-muted-foreground">No custodian accounts are registered yet.</p>}
        <ul className="grid gap-3">
          {q.data?.feeds.map((f) => (
            <li key={f.custodianId} className="rounded-[12px] border border-border">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-extrabold">{f.name}</div>
                  <div className="mt-0.5 text-[12.5px] text-muted-foreground">
                    Last submission {f.lastSubmissionAt ? formatDateTime(f.lastSubmissionAt) : 'never'} · {f.pending} awaiting matching
                  </div>
                </div>
                <StatusChip tone={FEED_TONE[f.status]}>{FEED_LABEL[f.status]}</StatusChip>
              </div>
              <ul className="divide-y divide-border-soft border-t border-border-soft">
                {f.accounts.map((a) => (
                  <li key={a.accountNumber} className="flex items-center justify-between gap-3 px-4 py-2 text-[12.5px]">
                    <span className="num font-semibold">{a.accountNumber}</span>
                    <span className="text-muted-foreground">{a.lastSubmissionAt ? formatDateTime(a.lastSubmissionAt) : 'No submissions'}</span>
                    <span className="num text-muted-foreground">{a.pending} pending</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <div className="mt-4 text-right">
          <Link href="/internal/operations/custodian" className="text-[13.5px] font-bold text-[#245cff] hover:underline">
            Open custodian submissions →
          </Link>
        </div>
      </DialogContent>
    </Dialog>
  );
}
