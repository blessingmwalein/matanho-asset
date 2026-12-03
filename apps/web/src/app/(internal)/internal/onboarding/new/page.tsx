import { Suspense } from 'react';
import { StaffNewApplication } from '@/components/features/apply/staff-new-application';

export const metadata = { title: 'New application' };

/**
 * Staff "create a new onboarding application". Opening the page creates ONE blank draft attributed to the signed-in staff member
 * (`POST /applications/staff`) and keeps its reference and private resume token in the URL, so a refresh resumes the same draft and never
 * anyone else's. It mounts the same six-step wizard as the public /apply link (same steps, same readiness rules).
 */
export default function NewOnboardingApplicationPage() {
  return (
    <Suspense fallback={null}>
      <StaffNewApplication />
    </Suspense>
  );
}
