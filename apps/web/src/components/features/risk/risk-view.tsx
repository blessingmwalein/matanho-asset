'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { P } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { ErrorState } from '@/components/nx/layout';
import { OsButton, OsPageHeader, UnderlineTabs } from '@/components/os/os-ui';
import { CaseFormDialog } from './case-dialogs';
import { CasesPanel } from './cases-panel';
import { FactorLensCard, SleeveMapCard } from './factor-cards';
import { InfoDialog } from './info-dialog';
import { ForwardLiquidityCard, RiskBudgetCard } from './liquidity-budget';
import { JumpChips, KpiRow, PostureSkeleton, PostureStrip, SECTION_IDS, jumpTo } from './posture-section';
import { parseStressFocus, type StressFocus } from './scenario';
import { ScenarioLab } from './scenario-lab';
import { CasesCard, LimitBookCard, SignalsCard, SourcesCard } from './sources-limits';
import { RISK_KEY, type RiskOverview } from './types';

export function RiskView() {
  const q = useQuery({ queryKey: RISK_KEY, queryFn: () => api<RiskOverview>('/insights/risk'), staleTime: 30_000 });
  const [runToken, setRunToken] = React.useState(0);
  const [dialog, setDialog] = React.useState<'positions' | 'limits' | null>(null);
  const [caseOpen, setCaseOpen] = React.useState(false);
  const can = useCan();
  const canReadCases = can(P.CASES_READ);
  const canManageCases = can(P.CASES_MANAGE);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab: 'overview' | 'cases' = params.get('tab') === 'cases' && canReadCases ? 'cases' : 'overview';
  const setTab = (t: 'overview' | 'cases') => router.replace(t === 'overview' ? pathname : `${pathname}?tab=${t}`, { scroll: false });

  // ?tab=scenarios (+ shocks) from the cell drill-through: keep the request in state, tidy the URL, and let the lab load it once the data is here
  const [focus, setFocus] = React.useState<StressFocus | null>(null);
  const query = params.toString();
  React.useEffect(() => {
    const f = parseStressFocus((k) => new URLSearchParams(query).get(k));
    if (!f) return;
    setFocus(f);
    router.replace(pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const runStress = () => {
    jumpTo(SECTION_IDS.stress);
    // let the scroll start before the toast, so the result is visible next to the lab
    window.setTimeout(() => setRunToken((n) => n + 1), 250);
  };

  const d = q.data;
  return (
    <>
      <OsPageHeader
        eyebrow="Portfolio risk · limits · stress · liquidity · compliance"
        title="Risk & Compliance"
        description="One decision cockpit for forward risk, liquidity, effective mandate limits and compliance cases. Every imported population carries a source and as-of state."
        actions={
          <>
            <OsButton onClick={() => setDialog('positions')}>Import positions</OsButton>
            <OsButton onClick={() => setDialog('limits')}>Import limits</OsButton>
            <OsButton asChild>
              <Link href="/internal/reports/portfolio">Compliance report</Link>
            </OsButton>
            <OsButton tone="primary" onClick={runStress} disabled={!d}>
              Run stress
            </OsButton>
          </>
        }
      />

      {canReadCases && (
        <UnderlineTabs
          tabs={[
            { key: 'overview' as const, label: 'Overview' },
            { key: 'cases' as const, label: 'Compliance cases', count: q.data?.compliance.openCases },
          ]}
          value={tab}
          onChange={setTab}
          className="mb-4"
        />
      )}

      {tab === 'cases' ? (
        <CasesPanel onNew={() => setCaseOpen(true)} />
      ) : q.isLoading ? (
        <PostureSkeleton />
      ) : q.error || !d ? (
        <div className="os-card">
          <ErrorState message={(q.error as Error | null)?.message} onRetry={() => q.refetch()} />
        </div>
      ) : (
        <div className="space-y-4">
          <PostureStrip d={d} />
          <JumpChips asOf={d.asOf} />
          <KpiRow d={d} />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <ForwardLiquidityCard d={d} />
            <RiskBudgetCard d={d} />
          </div>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <FactorLensCard d={d} />
            <SleeveMapCard d={d} />
          </div>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <ScenarioLab d={d} runToken={runToken} focus={focus} onFocusConsumed={() => setFocus(null)} />
            <SourcesCard d={d} />
          </div>
          <LimitBookCard d={d} />
          <div className="grid gap-4 lg:grid-cols-2">
            <SignalsCard signals={d.signals} />
            <CasesCard cases={d.cases} total={d.compliance.total} canManage={canManageCases} onNew={() => setCaseOpen(true)} onOpenAll={canReadCases ? () => setTab('cases') : undefined} />
          </div>
        </div>
      )}

      <CaseFormDialog open={caseOpen} onOpenChange={setCaseOpen} />
      <InfoDialog open={dialog === 'positions'} onOpenChange={(o) => !o && setDialog(null)} title="Import positions" description="File imports are deferred in the MVP.">
        <p>Risk is calculated from the holdings table, so positions are always the ones already in the book. There is no file upload, mapping or preview step yet.</p>
        <p>To change positions, record a transaction or edit holdings from Portfolios. The risk figures refresh the next time this page loads.</p>
        <p>
          <Link href="/internal/holdings" className="font-bold text-[#245cff] hover:underline">
            Open holdings
          </Link>
        </p>
      </InfoDialog>
      <InfoDialog open={dialog === 'limits'} onOpenChange={(o) => !o && setDialog(null)} title="Import limits" description="File import is deferred in the MVP.">
        <p>Limits are not imported from a file. They are maintained in the limit register: draft a limit, submit it, and an independent approver makes it active. Every version and decision is kept in the audit trail.</p>
        <p>Use Limit register on the limit book below to draft, revise, approve or retire a limit. Pre-trade checks in the order ticket are not live yet.</p>
      </InfoDialog>
    </>
  );
}
