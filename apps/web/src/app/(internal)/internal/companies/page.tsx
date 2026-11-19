'use client';

import * as React from 'react';
import Link from 'next/link';
import { FileCheck2 } from 'lucide-react';
import { OsButton, OsCard, OsPageHeader } from '@/components/os/os-ui';
import { CompanyRegister, CompanySheet } from '@/components/features/company/company-register';
import type { CompanyRow } from '@/components/features/company/internal-types';

export default function CompaniesPage() {
  const [open, setOpen] = React.useState<CompanyRow | null>(null);
  return (
    <div>
      <OsPageHeader
        eyebrow="Portfolio companies · reporting periods · pack progress"
        title="Company Register"
        description="Portfolio companies, their current reporting period and how far each monthly pack has progressed."
        actions={
          <OsButton asChild>
            <Link href="/internal/companies/submissions">
              <FileCheck2 /> Reporting submissions
            </Link>
          </OsButton>
        }
      />
      <OsCard className="overflow-hidden">
        <CompanyRegister onOpen={setOpen} activeId={open?.id} />
      </OsCard>
      <CompanySheet company={open} onClose={() => setOpen(null)} />
    </div>
  );
}
