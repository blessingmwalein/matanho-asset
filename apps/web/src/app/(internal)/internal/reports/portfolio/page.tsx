'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { PanelSkeleton } from '@/components/nx/layout';
import { OsPageHeader } from '@/components/os/os-ui';
import { ReportRunner, type ReportCatalogueItem } from '@/components/features/reports/report-runner';

export default function PortfolioReportsPage() {
  const catalogue = useQuery({ queryKey: ['report-catalogue'], queryFn: () => api<ReportCatalogueItem[]>('/reports') });
  const reports = (catalogue.data ?? []).filter((r) => r.group === 'portfolio');
  return (
    <>
      <OsPageHeader
        eyebrow="Reports · Portfolio reports"
        title="Portfolio Reports"
        description="Portfolio, holdings, custodian and reporting-status reports generated from live records. Export operational registers to CSV or open a printable view."
      />
      {catalogue.isLoading ? <PanelSkeleton rows={6} /> : <ReportRunner reports={reports} />}
    </>
  );
}
