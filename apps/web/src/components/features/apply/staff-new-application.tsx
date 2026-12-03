'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { ErrorState, Panel } from '@/components/nx/layout';
import { Skeleton } from '@/components/ui/controls';
import { ApplyWizard } from './apply-wizard';

const NEW_PATH = '/internal/onboarding/new';

/** `POST /applications/staff`: a blank draft attributed to the signed-in staff member, with its one-time resume token. */
interface StaffDraft {
  id: string;
  reference: string;
  resumeToken: string;
  createdBy: { id: string; name: string };
}

/**
 * The internal "New application" page. Without a reference in the address it creates ONE draft for the signed-in staff member and replaces the URL
 * with `?ref=&token=`; with one in the address it resumes exactly that draft (a refresh never creates another and never opens anyone else's).
 * The draft is never written to the browser's applicant pointer. After a submission the wizard offers "Start another application", which opens
 * the bare page again and so creates a fresh draft.
 */
export function StaffNewApplication() {
  const router = useRouter();
  const search = useSearchParams();
  const ref = search.get('ref');
  const token = search.get('token');
  const identity = ref && token ? { reference: ref, token } : null;
  const asked = React.useRef(false);

  const create = useMutation({
    // No Idempotency-Key on purpose: the API would keep the response (it carries the one-time resume token) for replay.
    mutationFn: () => api<StaffDraft>('/applications/staff', { method: 'POST' }),
    onSuccess: (d) => {
      router.replace(`${NEW_PATH}?ref=${encodeURIComponent(d.reference)}&token=${encodeURIComponent(d.resumeToken)}`);
      toast.success('Draft created', { description: `Reference ${d.reference}, entered under your name. Your progress saves automatically; the address keeps this draft if you refresh.` });
    },
  });

  const identityRef = identity?.reference ?? null;
  React.useEffect(() => {
    if (identityRef) {
      asked.current = false; // a later visit to the bare page may create another draft
      return;
    }
    if (asked.current) return; // React strict mode runs effects twice in development: one draft only
    asked.current = true;
    create.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identityRef]);

  if (identity) {
    return <ApplyWizard key={identity.reference} staff={{ identity, onStartAnother: () => router.push(NEW_PATH) }} />;
  }
  if (create.isError) {
    return (
      <Panel>
        <ErrorState
          message={(create.error as Error).message}
          onRetry={() => {
            asked.current = true;
            create.mutate();
          }}
        />
      </Panel>
    );
  }
  return (
    <div role="status" aria-live="polite">
      <div className="mb-4 text-[12.5px] text-muted-foreground">Creating a new application under your name…</div>
      <Skeleton className="h-[420px] w-full" />
    </div>
  );
}
