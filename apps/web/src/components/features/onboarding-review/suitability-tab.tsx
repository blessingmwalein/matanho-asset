'use client';

import * as React from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle } from 'lucide-react';
import { formatMoney } from '@nexus/shared';
import { RISK_NOTE, riskLevel } from './case-model';
import { CardHead, DataRow, InnerCard, Pill } from './case-ui';
import type { ApplicationDetail } from './types';

const dash = (v: React.ReactNode) => (v === undefined || v === null || v === '' ? '—' : v);

/** Suitability & mandate: what the applicant wants, how active they expect to be, and what a mandate will need once approved. */
export function SuitabilityTab({ app }: { app: ApplicationDetail }) {
  const p = app.payload;
  const d = app.declaration;
  const level = riskLevel(app.riskFlags ?? []);
  const approved = app.status === 'APPROVED';
  const currency = p.baseCurrency ?? 'USD';

  const steps: Array<{ label: string; detail: string; done: boolean }> = [
    { label: 'KYC verified', detail: approved ? 'Verified by the approval of this application.' : 'Verified when this application is approved by an authorised approver.', done: approved },
    { label: 'Investor record and investment account', detail: approved && app.investor ? `Created as ${app.investor.ref} at approval.` : 'Created in one step when the application is approved.', done: approved && !!app.investor },
    { label: 'Mandate / IPS evidence on file', detail: 'Uploaded in Create portfolio, Mandate step (the applicant’s subscription or mandate document is optional here).', done: false },
    { label: 'Risk and dealing limits', detail: 'Set in Create portfolio, Risk & dealing step, then enforced by the limit engine.', done: false },
    { label: 'Operations: custody and cash account', detail: 'Captured in Create portfolio, Operations step.', done: false },
    { label: 'Independent approval of the activation gates', detail: 'Mandate, Risk, Operations and Accounting gates are approved by designated roles before orders can be booked.', done: false },
  ];

  return (
    <div className="grid items-start gap-4 @[900px]:grid-cols-2">
      <InnerCard>
        <CardHead eyebrow="Suitability" title="Objective and expected activity" sub="As declared by the applicant. The reviewer confirms suitability when deciding." />
        <div className="mt-4">
          <DataRow label="Investment objective">{dash(p.investmentObjective)}</DataRow>
          <DataRow label="Relationship requested">{dash(p.relationshipRequested)}</DataRow>
          <DataRow label="Initial investment">{p.initialInvestment !== undefined ? formatMoney(p.initialInvestment, currency, { decimals: 0, native: true }) : '—'}</DataRow>
          <DataRow label="Base currency">{dash(p.baseCurrency)}</DataRow>
          <DataRow label="Investor classification">{dash(p.investorClassification)}</DataRow>
          <DataRow label="Risk indicator" sub={RISK_NOTE}>
            <Pill tone={level === 'High' ? 'red' : level === 'Medium' ? 'amber' : 'green'}>{level}</Pill>
          </DataRow>
          <DataRow label="Expected activity" sub={d?.expectedActivity ?? p.expectedActivity ?? 'Not provided'} />
          <DataRow label="Transaction frequency">{dash(d?.transactionFrequency ?? p.transactionFrequency)}</DataRow>
          <DataRow label="Mandate preference" sub={p.mandate || 'Not provided'} />
        </div>
      </InnerCard>

      <InnerCard>
        <CardHead
          eyebrow="Mandate"
          title="What a mandate will need"
          sub="Not started. A mandate and dealing permissions are created after approval, through Create portfolio."
          right={<Pill tone="grey">Not started</Pill>}
        />
        <ul className="mt-4 grid gap-3">
          {steps.map((s) => (
            <li key={s.label} className="flex items-start gap-2.5">
              {s.done ? <CheckCircle2 className="mt-px size-[18px] shrink-0 text-success" /> : <Circle className="mt-px size-[18px] shrink-0 text-[#b4bfce]" />}
              <div className="min-w-0">
                <div className="text-[14px] font-extrabold leading-snug text-black">{s.label}</div>
                <div className="mt-0.5 text-[13px] leading-snug text-[#6d7a8f]">{s.detail}</div>
              </div>
            </li>
          ))}
        </ul>
        {approved && app.investor && (
          <Link href={`/internal/investors/${app.investor.id}`} className="mt-4 inline-flex items-center gap-1.5 text-[13.5px] font-bold text-[#245cff] hover:underline">
            Open investor {app.investor.ref} to create the portfolio
          </Link>
        )}
      </InnerCard>
    </div>
  );
}
