'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { GitCompareArrows } from 'lucide-react';
import { OsButton, OsCard, OsPageHeader } from '@/components/os/os-ui';
import { SubmissionRegister } from '@/components/features/custodian/submission-register';
import { SubmissionSheet } from '@/components/features/custodian/submission-sheet';
import type { SubmissionRow } from '@/components/features/custodian/types';

function Register() {
  const params = useSearchParams();
  const [open, setOpen] = React.useState<SubmissionRow | null>(null);
  const q = params.get('q') ?? undefined;
  return (
    <div>
      <OsPageHeader
        eyebrow="Custodian feeds · executions · day-end packages"
        title="Custodian Submissions"
        description="Every execution and day-end package received from custodians, with the values exactly as submitted, version history and reconciliation status."
        actions={
          <OsButton asChild>
            <Link href="/internal/operations/reconciliation">
              <GitCompareArrows /> Open reconciliation
            </Link>
          </OsButton>
        }
      />
      <OsCard className="overflow-hidden">
        <SubmissionRegister mode="internal" onOpen={setOpen} activeId={open?.id} initialQuery={q} />
      </OsCard>
      <SubmissionSheet mode="internal" row={open} onClose={() => setOpen(null)} />
    </div>
  );
}

export default function CustodianSubmissionsPage() {
  return (
    <React.Suspense fallback={null}>
      <Register />
    </React.Suspense>
  );
}
