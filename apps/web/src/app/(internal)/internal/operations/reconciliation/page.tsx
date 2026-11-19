'use client';

import * as React from 'react';
import { ReconWorkspace } from '@/components/features/reconciliation/recon-workspace';

export default function ReconciliationPage() {
  return (
    <React.Suspense fallback={null}>
      <ReconWorkspace />
    </React.Suspense>
  );
}
