import { Suspense } from 'react';
import { CashWorkspace } from '@/components/features/cash/cash-workspace';

export const metadata = { title: 'Cash & Ledgers' };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <CashWorkspace />
    </Suspense>
  );
}
