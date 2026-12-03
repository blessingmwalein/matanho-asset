'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { P } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/nx/layout';
import { Skeleton } from '@/components/ui/controls';
import { OsButton, OsCard, PillTabs } from '@/components/os/os-ui';
import { CaseDialogs, type DialogState } from './case-dialogs';
import { STATE_LABEL, buildEvidence, caseState, evidenceCounts, factsOfDetail, nextAction, plural, riskLevel, screeningModel, shortName, typeShort, type CaseState } from './case-model';
import { BlockedReasons, Disclosure, Gauge, Pill, type PillTone, type RingTone } from './case-ui';
import { DecisionTab } from './decision-tab';
import { EVIDENCE_STEP, EvidenceTab } from './evidence-tab';
import { PartiesTab } from './parties-tab';
import { ProfileTab } from './profile-tab';
import { ScreeningTab } from './screening-tab';
import { SuitabilityTab } from './suitability-tab';
import type { ApplicationDetail } from './types';

type TabKey = 'profile' | 'parties' | 'screening' | 'evidence' | 'suitability' | 'decision';
const TABS: ReadonlyArray<{ key: TabKey; label: string }> = [
  { key: 'profile', label: 'Profile' },
  { key: 'parties', label: 'Parties & UBOs' },
  { key: 'screening', label: 'Screening' },
  { key: 'evidence', label: 'Evidence & previews' },
  { key: 'suitability', label: 'Suitability & mandate' },
  { key: 'decision', label: 'Decision & audit' },
];

const STATE_TONE: Record<CaseState, PillTone> = { action: 'amber', ready: 'green', waiting: 'grey', approved: 'green', rejected: 'red' };

const RULES: Array<{ title: string; body: string }> = [
  { title: 'Independent approval', body: 'Approving needs the onboarding.approve permission. Where the onboarding maker-checker policy is on, the reviewer who started the review cannot also approve it.' },
  { title: 'Evidence required', body: 'Approval is blocked until every readiness check passes, including all required evidence and the applicant’s signed declaration.' },
  { title: 'A person decides', body: 'Nothing is approved automatically. The approver sets the risk rating and may assign a relationship manager. Approval creates the investor and an investment account.' },
  { title: 'Audit trail', body: 'Starting a review, notes, information requests, approvals, rejections and reopenings are recorded with before and after values.' },
  { title: 'Declarations, not screening', body: 'Flags and the Screening gauge come from the applicant’s own declarations. They are not an external screening result.' },
];

/** The open case: header, application profile with the four gauges, controls strip, six tabs and the decision dialogs. */
export function CaseDetail({ id }: { id: string }) {
  const can = useCan();
  const query = useQuery({ queryKey: ['application', id], queryFn: () => api<ApplicationDetail>(`/applications/${id}`), enabled: !!id });
  const [tab, setTab] = React.useState<TabKey>('profile');
  const [dialog, setDialog] = React.useState<DialogState>(null);
  const app = query.data;

  if (query.isLoading) {
    return (
      <OsCard className="rounded-[18px] p-5">
        <Skeleton className="h-3 w-56" />
        <Skeleton className="mt-3 h-7 w-80 max-w-full" />
        <Skeleton className="mt-3 h-3 w-full max-w-lg" />
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <Skeleton className="mt-4 h-72" />
      </OsCard>
    );
  }
  if (query.error || !app) {
    return (
      <OsCard className="rounded-[18px]">
        <ErrorState message={(query.error as Error | null)?.message ?? 'Application not found'} onRetry={() => query.refetch()} />
      </OsCard>
    );
  }

  const canReview = can(P.ONBOARDING_REVIEW);
  const canRequest = app.actions.requestInfo && canReview;
  const requestTitle = !canReview ? 'You need review access to contact the applicant.' : 'The applicant can be contacted while the application is submitted, resubmitted or under review.';
  const facts = factsOfDetail(app);
  const state = caseState(facts);
  const risk = riskLevel(facts.flags);
  const screening = screeningModel(app);
  const evidence = evidenceCounts(buildEvidence(app));
  const owner = app.assignedReviewer?.name ? shortName(app.assignedReviewer.name) : null;
  // the API's line is written for the signed-in user (permissions, independent approver); the generic line is only a fallback
  const next = app.nextStep || nextAction(facts, { missing: app.readiness.missing.map((m) => m.label), investorRef: app.investor?.ref });
  const requestReasons = app.blockers?.requestInfo ?? [];
  const approveReasons = app.blockers?.approve ?? [];
  // the Approve button lives on Decision & audit: say here, in words, why it is unavailable for a case that is still open
  const approveOpen = ['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUESTED'].includes(app.status);
  const evidencePct = evidence.requiredTotal ? Math.round((evidence.requiredReceived / evidence.requiredTotal) * 100) : 0;
  const evidenceTone: RingTone = evidence.requiredReceived === evidence.requiredTotal && evidence.requiredTotal > 0 ? 'green' : evidence.requiredReceived > 0 ? 'blue' : 'grey';
  const statusTone: PillTone = state === 'action' && risk === 'High' ? 'red' : STATE_TONE[state];
  const openInfo = (text?: string, step?: number) => setDialog({ kind: 'info', text, step });

  return (
    <OsCard className="@container rounded-[18px] p-[18px] @[560px]:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-[300px]">
          <div className="os-eyebrow">
            {app.reference} · {typeShort(app.payload.investorType)} · {app.createdBy ? 'Staff-entered application' : 'Digital application'}
          </div>
          <h2 className="mt-1.5 text-[24px] font-extrabold leading-tight tracking-[-0.02em] text-black [overflow-wrap:anywhere]">{app.payload.legalName ?? 'Unnamed applicant'}</h2>
          <p className="mt-2 text-[13px] leading-snug text-[#6d7a8f] [overflow-wrap:anywhere]">
            {facts.score}% ready · {plural(facts.blockers, 'blocker')} · owner {owner ?? 'unassigned'}
            {app.createdBy && (
              <span data-testid="created-by">
                {' '}
                · Created by {app.createdBy.name ?? 'a staff member'}
              </span>
            )}
          </p>
          <p className="mt-1.5 text-[13px] font-semibold leading-snug text-[#1f2a3d] [overflow-wrap:anywhere]" data-testid="header-next-step">
            Next step: {next}
          </p>
          {approveOpen && approveReasons.length > 0 && (
            <div data-testid="header-approve-reasons">
              <BlockedReasons items={[`Approve is unavailable: ${approveReasons[0]}${approveReasons.length > 1 ? ` (+${approveReasons.length - 1} more)` : ''}`]} />
              <button type="button" onClick={() => setTab('decision')} className="mt-1 text-[12.5px] font-bold text-[#245cff] hover:underline">
                See every reason on Decision &amp; audit
              </button>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <Pill tone={statusTone} className="h-[44px] px-[18px] text-[14px]">
            {STATE_LABEL[state]}
          </Pill>
          <OsButton tone="secondary" disabled={!canRequest} title={canRequest ? 'Send an information request to the applicant' : requestTitle} onClick={() => openInfo()}>
            Message applicant
          </OsButton>
        </div>
        {!canRequest && requestReasons.length > 0 && (
          <div className="basis-full" data-testid="header-message-reasons">
            <BlockedReasons items={requestReasons.map((r) => `Message applicant is unavailable: ${r}`)} className="mt-0" />
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-3 @[1000px]:grid-cols-[minmax(0,1.9fr)_repeat(4,minmax(0,1fr))]">
        <div className="rounded-[14px] border border-[#dbe5fb] bg-[#f5f8ff] p-[18px] @[1000px]:min-h-[132px]">
          <div className="os-eyebrow">Application profile</div>
          <div className="mt-1.5 text-[17px] font-extrabold leading-tight text-black">{typeShort(app.payload.investorType)} relationship</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Pill tone={risk === 'High' ? 'red' : risk === 'Medium' ? 'blue' : 'green'} className="h-[30px]" title="Indicator derived from the applicant’s declarations. The investor risk rating is set by the approver.">
              Risk · {risk}
            </Pill>
            <Pill tone="grey" className="h-[30px]">
              Owner · {owner ?? 'Unassigned'}
            </Pill>
            <Pill tone="grey" className="h-[30px]">
              Stage · {app.status === 'APPROVED' ? 'Approved' : app.status === 'REJECTED' ? 'Closed' : 'Application'}
            </Pill>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 @[1000px]:contents @[760px]:grid-cols-4">
          <Gauge
            label="Readiness"
            percent={facts.score}
            tone={facts.blockers === 0 ? 'green' : 'blue'}
            lines={app.status === 'APPROVED' ? 'Approved' : facts.blockers === 0 ? 'Near activation' : 'Controls open'}
            title="Share of the readiness checks that pass"
          />
          <Gauge
            label="Evidence"
            percent={evidencePct}
            tone={evidenceTone}
            lines={
              <>
                <span className="num">
                  {evidence.requiredReceived}/{evidence.requiredTotal}
                </span>{' '}
                received
              </>
            }
            title="Required evidence items received"
          />
          <Gauge label="Screening" percent={screening.percent} tone={screening.tone} lines={screening.label} title="Declarations answered No out of four. Not an external screening result." />
          <Gauge label="Mandate" percent={0} tone="grey" lines="Not started" title="A mandate and dealing permissions are created after approval." />
        </div>
      </div>

      <Disclosure title="Controls & workflow" className="mt-3">
        <ul className="grid gap-x-8 gap-y-3 @[760px]:grid-cols-2">
          {RULES.map((r) => (
            <li key={r.title}>
              <div className="text-[13.5px] font-extrabold text-black">{r.title}</div>
              <div className="mt-0.5 text-[13px] leading-snug text-[#6d7a8f]">{r.body}</div>
            </li>
          ))}
        </ul>
      </Disclosure>

      <PillTabs tabs={TABS} value={tab} onChange={setTab} className={cn('mt-4 border-[#dfe7f3] bg-[#eef3fb]')} />

      <div className="mt-4">
        {tab === 'profile' && <ProfileTab app={app} onOpenDecision={() => setTab('decision')} />}
        {tab === 'parties' && <PartiesTab app={app} />}
        {tab === 'screening' && <ScreeningTab app={app} />}
        {tab === 'evidence' && <EvidenceTab app={app} canRequest={canRequest} requestTitle={requestTitle} onRequest={(text) => openInfo(text, EVIDENCE_STEP)} />}
        {tab === 'suitability' && <SuitabilityTab app={app} />}
        {tab === 'decision' && <DecisionTab app={app} openDialog={setDialog} />}
      </div>

      <CaseDialogs app={app} dialog={dialog} onClose={() => setDialog(null)} />
    </OsCard>
  );
}
