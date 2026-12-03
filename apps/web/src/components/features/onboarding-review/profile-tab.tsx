'use client';

import * as React from 'react';
import { ArrowRight } from 'lucide-react';
import { INVESTOR_TYPE_LABELS, formatDate, formatMoney } from '@nexus/shared';
import { InfoList, InfoRow } from '@/components/nx/layout';
import { buildTimeline, factsOfDetail, nextAction, plural, screeningModel, shortName } from './case-model';
import { CardHead, DataRow, Disclosure, InnerCard, Tile } from './case-ui';
import { CaseTimeline } from './case-timeline';
import type { ApplicationDetail } from './types';

const dash = (v: React.ReactNode) => (v === undefined || v === null || v === '' ? '—' : v);

export function ProfileTab({ app, onOpenDecision }: { app: ApplicationDetail; onOpenDecision: () => void }) {
  const p = app.payload;
  const facts = factsOfDetail(app);
  const screening = screeningModel(app);
  const missing = app.readiness.missing.map((m) => m.label);
  const owner = app.assignedReviewer?.name ? shortName(app.assignedReviewer.name) : null;
  const next = app.nextStep || nextAction(facts, { missing, investorRef: app.investor?.ref });
  const timeline = buildTimeline(app).slice(0, 6);
  const currency = p.baseCurrency ?? 'USD';

  return (
    <div className="grid items-start gap-4 @[900px]:grid-cols-[minmax(0,1fr)_340px]">
      <div className="grid gap-3.5 rounded-[18px] border border-[#e1e7f0] bg-white p-[18px]">
        <CardHead eyebrow="Decision brief" title="What must happen next" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Tile
            label="Next action"
            value={next}
            sub={owner ? `Assigned to ${owner}` : 'Not yet assigned'}
            action={
              <button type="button" onClick={onOpenDecision} className="inline-flex items-center gap-1 text-[12.5px] font-bold text-[#245cff] hover:underline">
                Open decision &amp; audit <ArrowRight className="size-3.5" />
              </button>
            }
          />
          <Tile
            label="Hard blockers"
            value={<span className="num">{facts.blockers}</span>}
            sub={facts.blockers > 0 ? `Activation remains blocked: ${missing.join(', ')}` : 'No hard blockers. Readiness checks are complete.'}
          />
          <Tile
            label="Financial crime"
            value={screening.label}
            sub={
              screening.label === 'Enhanced review'
                ? `${screening.flagged.length ? `${screening.flagged.join(' · ')} declared` : 'Declaration flags raised'}. Not an external screening result.`
                : screening.label === 'Clear'
                  ? 'All four declarations answered No. Not an external screening result.'
                  : 'The applicant has not answered every declaration yet.'
            }
          />
          <Tile label="Mandate" value="Not started" sub="Suitability and dealing permissions. Created after approval." />
        </div>

        <InnerCard>
          <CardHead eyebrow="Applicant-supplied data" title="Digital application summary" />
          <div className="mt-4">
            <DataRow label="Registration / ID reference">{dash(p.registrationNumber)}</DataRow>
            <DataRow label="Contact" sub={[p.contactName, p.email].filter(Boolean).join(' · ') || '—'}>
              {dash(p.country)}
            </DataRow>
            <DataRow label="Expected investment">{p.initialInvestment !== undefined ? formatMoney(p.initialInvestment, currency, { decimals: 0, native: true }) : '—'}</DataRow>
            <DataRow label="Purpose" sub={p.investmentObjective ?? 'Not provided'}>
              Applicant
            </DataRow>
          </div>
        </InnerCard>

        <Disclosure title="Full application record">
          <InfoList>
            <InfoRow label="Legal name">{p.legalName}</InfoRow>
            <InfoRow label="Investor type">{p.investorType ? INVESTOR_TYPE_LABELS[p.investorType] : undefined}</InfoRow>
            <InfoRow label="Registration no." mono>{p.registrationNumber}</InfoRow>
            <InfoRow label="Country">{p.country}</InfoRow>
            <InfoRow label="Incorporated">{p.incorporationDate ? formatDate(p.incorporationDate) : undefined}</InfoRow>
            <InfoRow label="Regulatory status">{p.regulatoryStatus}</InfoRow>
            <InfoRow label="Regulator">{[p.regulator, p.licenceRef].filter(Boolean).join(' · ') || undefined}</InfoRow>
            <InfoRow label="Website">{p.website}</InfoRow>
            <InfoRow label="Tax ID" mono>{p.taxIdentificationNumber}</InfoRow>
            <InfoRow label="Registered address">{p.registeredAddress}</InfoRow>
            <InfoRow label="Contact">{[p.contactName, p.email, p.telephone].filter(Boolean).join(' · ') || undefined}</InfoRow>
            <InfoRow label="Relationship">{p.relationshipRequested}</InfoRow>
            <InfoRow label="Classification">{p.investorClassification}</InfoRow>
            <InfoRow label="Submitted">{app.submittedAt ? formatDate(app.submittedAt) : 'Not submitted'}</InfoRow>
            <InfoRow label="Open items">{app.readiness.missing.length ? plural(app.readiness.missing.length, 'readiness check') : 'None'}</InfoRow>
          </InfoList>
        </Disclosure>
      </div>

      <div className="rounded-[18px] border border-[#e1e7f0] bg-white p-[18px] @[900px]:min-h-[420px]">
        <CardHead eyebrow="Case timeline" title="Latest activity" />
        <div className="mt-5">
          <CaseTimeline entries={timeline} empty="No activity recorded for this application yet." />
        </div>
      </div>
    </div>
  );
}
