'use client';

import { useRouter } from 'next/navigation';
import { OsCard, OsPageHeader } from '@/components/os/os-ui';
import { SubmissionsRegister } from '@/components/features/company/company-register';

export default function CompanySubmissionsPage() {
  const router = useRouter();
  return (
    <div>
      <OsPageHeader eyebrow="Portfolio companies · monthly reporting packs" title="Reporting Submissions" description="Monthly reporting packs from portfolio companies. Open a pack to review the figures and evidence, raise questions, request corrections or accept it." />
      <OsCard className="overflow-hidden">
        <SubmissionsRegister onOpen={(s) => router.push(`/internal/companies/submissions/${s.id}`)} />
      </OsCard>
    </div>
  );
}
