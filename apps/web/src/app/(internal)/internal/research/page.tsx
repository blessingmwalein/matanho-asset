import { Suspense } from 'react';
import { ResearchWorkspace } from '@/components/features/research/research-workspace';

export const metadata = { title: 'Research & IC' };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ResearchWorkspace />
    </Suspense>
  );
}
