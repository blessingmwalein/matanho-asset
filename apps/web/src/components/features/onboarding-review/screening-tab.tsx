'use client';

import * as React from 'react';
import { formatDateTime } from '@nexus/shared';
import { riskLevel, screeningModel, RISK_NOTE } from './case-model';
import { CardHead, DataRow, InnerCard, Pill, Tile, type PillTone } from './case-ui';
import type { ApplicationDetail } from './types';

const ANSWER: Record<'NO' | 'YES' | 'UNKNOWN', { label: string; tone: PillTone }> = {
  NO: { label: 'No: clear', tone: 'green' },
  YES: { label: 'Yes: declared', tone: 'red' },
  UNKNOWN: { label: 'Unknown', tone: 'amber' },
};

const maskAccount = (n?: string) => (n ? `•••• ${n.slice(-4)}` : undefined);
const dash = (v: React.ReactNode) => (v === undefined || v === null || v === '' ? '—' : v);

/** Screening: the applicant's declarations, the flags derived from them, funds and wealth, tax residency, FATCA / CRS and the funding account. */
export function ScreeningTab({ app }: { app: ApplicationDetail }) {
  const d = app.declaration;
  const p = app.payload;
  const model = screeningModel(app);
  const level = riskLevel(app.riskFlags ?? []);
  const consent = app.consentAt || d?.consentGiven ? `Given ${formatDateTime(d?.consentAt ?? app.consentAt)} · signed ${d?.signatureName ?? app.signatureName ?? p.signatureName ?? ''}` : 'Not given';

  return (
    <div className="grid gap-4">
      <InnerCard>
        <CardHead
          eyebrow="Financial crime"
          title="Declarations and derived flags"
          sub="Taken from the applicant’s own declarations. These are not external screening results and do not replace the reviewer’s judgement."
          right={
            <Pill tone={model.tone} title={RISK_NOTE}>
              {model.label} · {level} risk
            </Pill>
          }
        />
        <div className="mt-4 grid grid-cols-2 gap-3 @[760px]:grid-cols-4">
          {model.answers.map((a) => {
            const meta = a.value ? ANSWER[a.value] : { label: 'Not answered', tone: 'grey' as PillTone };
            return <Tile key={a.key} label={a.short} value={<Pill tone={meta.tone} className="h-[24px] px-2.5 text-[12px]">{meta.label}</Pill>} sub={a.label} />;
          })}
        </div>
        <div className="mt-4">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.04em] text-[#6d7a8f]">Derived risk flags</div>
          {app.riskFlags.length ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {app.riskFlags.map((f) => (
                <Pill key={f} tone="amber" className="h-auto min-h-[28px] whitespace-normal py-1">
                  {f}
                </Pill>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[13px] text-[#6d7a8f]">No adverse declarations or risk flags.</p>
          )}
        </div>
      </InnerCard>

      <div className="grid gap-4 @[900px]:grid-cols-2">
        <InnerCard>
          <CardHead eyebrow="Funds and wealth" title="Source of funds and wealth" />
          <div className="mt-4">
            <DataRow label="Source of funds">{dash(d?.sourceOfFunds ?? p.sourceOfFunds)}</DataRow>
            <DataRow label="Source of wealth">{dash(d?.sourceOfWealth ?? p.sourceOfWealth)}</DataRow>
            <DataRow label="Applicant narrative" sub={d?.riskNarrative ?? p.riskNarrative ?? 'Not provided'} />
            <DataRow label="Consent and signature" sub={consent} />
          </div>
        </InnerCard>

        <InnerCard>
          <CardHead eyebrow="Tax" title="Tax residency, FATCA and CRS" />
          <div className="mt-4">
            <DataRow label="Tax residency">{dash(d?.taxResidency ?? p.taxResidency)}</DataRow>
            <DataRow label="FATCA">{dash(d?.fatca ?? p.fatca)}</DataRow>
            <DataRow label="CRS">{dash(d?.crs ?? p.crs)}</DataRow>
            <DataRow label="US indicia">{(d?.usIndicia ?? p.usIndicia) ? 'Present' : 'None declared'}</DataRow>
          </div>
        </InnerCard>
      </div>

      <InnerCard>
        <CardHead eyebrow="Funding account" title="Bank details supplied" sub="Account numbers are masked. The original bank evidence is in Evidence & previews." />
        <div className="mt-4 grid gap-x-8 @[900px]:grid-cols-2">
          <div>
            <DataRow label="Bank">{dash(d?.bankName ?? p.bankName)}</DataRow>
            <DataRow label="Account holder">{dash(d?.bankAccountHolder ?? p.bankAccountHolder)}</DataRow>
            <DataRow label="Account">{dash(d?.bankAccountMasked ?? maskAccount(p.bankAccountNumber))}</DataRow>
          </div>
          <div>
            <DataRow label="Currency">{dash(d?.bankCurrency ?? p.bankCurrency)}</DataRow>
            <DataRow label="SWIFT / BIC">{dash(d?.swiftBic ?? p.swiftBic)}</DataRow>
          </div>
        </div>
      </InnerCard>
    </div>
  );
}
