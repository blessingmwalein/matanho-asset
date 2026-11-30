import { Suspense } from 'react';
import { NavWorkspace } from '@/components/features/nav/nav-workspace';

export const metadata = { title: 'NAV & Valuation' };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <NavWorkspace />
    </Suspense>
  );
}
