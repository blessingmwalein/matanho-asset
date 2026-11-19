import { Suspense } from 'react';
import { PerformanceView } from '@/components/features/performance/performance-view';

export const metadata = { title: 'Performance' };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PerformanceView />
    </Suspense>
  );
}
