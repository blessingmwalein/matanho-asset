import { OnboardingWorkspace } from '@/components/features/onboarding-review/onboarding-workspace';

export const metadata = { title: 'Onboarding & KYC' };

/** Same workspace as /internal/onboarding; the case id is read from the path, so this case opens selected. */
export default function ApplicationReviewPage() {
  return <OnboardingWorkspace />;
}
