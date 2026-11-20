import { Suspense } from 'react';
import { RiskView } from '@/components/features/risk/risk-view';

export const metadata = { title: 'Risk & Compliance' };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RiskView />
    </Suspense>
  );
}
