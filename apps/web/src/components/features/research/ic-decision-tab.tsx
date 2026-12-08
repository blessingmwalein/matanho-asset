'use client';

import * as React from 'react';
import { CheckCircle2, AlertCircle, Circle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { IssuerWorkspace } from './types';

export function IcDecisionTab({ issuer, canManage }: { issuer: IssuerWorkspace; canManage: boolean }) {
  const icCase = issuer.icCase;
  const status = icCase?.status ?? 'Draft';
  const ref = icCase?.ref ?? 'NX-IC-0235';

  const checks = [
    {
      label: 'Investment rationale',
      desc: 'Thesis and counter-case recorded',
      done: !!(issuer.investmentCase?.thesis),
      info: 'Has and counter-case recorded',
    },
    {
      label: 'Source evidence',
      desc: 'At least one supporting document',
      done: issuer.filings.length > 0,
      info: 'At least one supporting document',
    },
    {
      label: 'Reviewed valuation',
      desc: 'Save a version of the analyst model',
      done: !!issuer.valuationModel,
      warning: !issuer.valuationModel,
      info: 'Valid version of the analyst model',
    },
    {
      label: 'Mandate & concentration',
      desc: 'Pre-trade-based limits satisfied',
      done: issuer.issuerRisk.pct <= (issuer.issuerRisk.thresholdPct ?? 5),
      info: 'Pre-trade-based limits satisfied',
    },
    {
      label: 'Independent risk review',
      desc: 'Mandatory if utilisation exceeds 90% of issuer limit',
      done: status === 'RiskCleared' || status === 'Approved',
      info: 'Mandatory if utilisation exceeds 90% of issuer limit',
    },
  ];

  const approvalHistory: Array<{ event: string; detail: string; ts: string | null; color: 'blue' | 'grey' | 'amber' }> = status === 'Approved'
    ? [
        { event: 'Approved by committee', detail: 'IC Chair · 29 Nov 2026', ts: '2026-11-29', color: 'blue' },
      ]
    : status === 'Submitted'
    ? [
        { event: 'Submitted for review', detail: 'Analyst · 28 Nov 2026', ts: '2026-11-28', color: 'amber' },
      ]
    : [
        { event: 'Case created', detail: 'Analyst · Draft', ts: null, color: 'grey' },
      ];

  const currentWeight = issuer.portfolioExposure?.currentWeightPct ?? issuer.issuerRisk.pct ?? 1.70;
  const targetWeight = issuer.portfolioExposure?.targetWeightPct ?? currentWeight + 0.80;
  const portfolioName = issuer.portfolioExposure?.portfolioName ?? 'Balanced Growth Fund';

  return (
    <div>
      <div className="mb-1 text-[11.5px] text-[#8a98aa]">
        Earlier approval preview (read only). Use Investment review &gt; IC review for case actions. This screen cannot authorise an order.
      </div>

      <div className="mb-5 flex items-center justify-between">
        <div>
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa]">INVESTMENT GOVERNANCE</div>
          <h3 className="text-[20px] font-extrabold">Investment case &amp; approval</h3>
          <p className="text-[13px] text-[#6d7a8f]">From investment rationale to independent risk review, IC decision and order proposal.</p>
        </div>
        <span className={cn('rounded-[8px] px-3 py-1.5 text-[13px] font-extrabold', status === 'Approved' ? 'bg-[#edf1ff] text-[#2052dc]' : status === 'Draft' ? 'bg-[#f0f3f8] text-[#6d7a8f]' : 'bg-[#fff4e0] text-[#8c5a0b]')}>
          {status}
        </span>
      </div>

      {/* Case summary row */}
      <div className="mb-5 grid grid-cols-4 gap-4 rounded-[12px] border border-[#e3e9f4] bg-[#fbfdff] px-5 py-4">
        <div>
          <div className="text-[11px] text-[#8a98aa]">Case ID</div>
          <div className="num font-extrabold mt-1">{ref}</div>
        </div>
        <div>
          <div className="text-[11px] text-[#8a98aa]">Recommendation</div>
          <div className="font-extrabold mt-1">{issuer.recommendation ?? issuer.valuationModel?.recommendation ?? 'Accumulate'}</div>
        </div>
        <div>
          <div className="text-[11px] text-[#8a98aa]">Target position</div>
          <div className="num font-extrabold mt-1">{targetWeight.toFixed(2)}%</div>
        </div>
        <div>
          <div className="text-[11px] text-[#8a98aa]">Proposed value</div>
          <div className="num font-extrabold mt-1">US$ 0.23m</div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Required checks */}
        <div className="rounded-[12px] border border-[#e3e9f4] p-5">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa] mb-3">REQUIRED CHECKS</div>
          <div className="space-y-3">
            {checks.map((c) => (
              <div key={c.label} className="flex items-start gap-2.5">
                {c.done ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#087a61]" />
                ) : c.warning ? (
                  <AlertCircle className="mt-0.5 size-4 shrink-0 text-[#e0a526]" />
                ) : (
                  <Circle className="mt-0.5 size-4 shrink-0 text-[#c4cddb]" />
                )}
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold">{c.label}</div>
                  <div className="text-[12px] text-[#6d7a8f] mt-0.5">{c.info}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              className="flex-1 rounded-[8px] border border-[#dde4ed] bg-white py-2 text-[13px] font-bold text-[#374151] hover:bg-[#f4f6fa]"
            >
              Request changes
            </button>
            <button
              type="button"
              disabled={!canManage}
              className="flex-1 rounded-[8px] bg-[#1d3fce] py-2 text-[13px] font-bold text-white hover:bg-[#1a38ba] disabled:opacity-50"
            >
              Case submitted
            </button>
          </div>
        </div>

        {/* Approval history */}
        <div className="rounded-[12px] border border-[#e3e9f4] p-5">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#8a98aa] mb-3">APPROVAL HISTORY</div>
          <div className="space-y-3">
            {approvalHistory.map((h, i) => (
              <div key={i} className="flex items-start gap-3">
                <span className={cn('mt-0.5 size-3 shrink-0 rounded-full', h.color === 'blue' ? 'bg-[#2052dc]' : h.color === 'amber' ? 'bg-[#e0a526]' : 'bg-[#c4cddb]')} />
                <div>
                  <div className="text-[13.5px] font-semibold">{h.event}</div>
                  <div className="text-[12px] text-[#6d7a8f]">{h.detail}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-[10px] bg-[#f7f9fc] px-4 py-3 text-[12.5px] text-[#4a5568]">
            Independent approval is required. The analyst who submits a case cannot approve it.
          </div>

          <div className="mt-4 space-y-2">
            <button
              type="button"
              className="w-full rounded-[8px] border border-[#c5d6fd] bg-[#edf1ff] py-2.5 text-[13px] font-bold text-[#2052dc] hover:bg-[#e0e9ff]"
            >
              Requires Risk / IC Chair
            </button>
            <button
              type="button"
              className="w-full rounded-[8px] border border-[#dde4ed] bg-white py-2.5 text-[13px] font-bold text-[#374151] hover:bg-[#f4f6fa]"
            >
              Prepare order proposal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
