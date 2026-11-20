import { Suspense } from 'react';
import { OperationsView } from '@/components/features/operations/operations-view';

export const metadata = { title: 'Operations Control' };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <OperationsView />
    </Suspense>
  );
}
