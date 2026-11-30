import { Suspense } from 'react';
import { ApplyWizard } from '@/components/features/apply/apply-wizard';

export const metadata = { title: 'New application' };

/**
 * Admin-side "create a new onboarding application": the exact same investor apply wizard used on the public
 * /apply link, mounted inside the internal app so staff can capture an application on behalf of an investor
 * (same steps, same data captured, same readiness rules). Always starts blank: it never resumes a draft left
 * behind by a previous admin or applicant on this device.
 */
export default function NewOnboardingApplicationPage() {
  return (
    <Suspense fallback={null}>
      <ApplyWizard forceNew />
    </Suspense>
  );
}
