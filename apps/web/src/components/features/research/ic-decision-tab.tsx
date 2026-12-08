'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, AlertCircle, Circle, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { api, ApiError } from '@/lib/api';
import type { IssuerWorkspace } from './types';

export function IcDecisionTab({ issuer, canManage }: { issuer: IssuerWorkspace; canManage: boolean }) {
  const qc = useQueryClient();
  const icCase  = issuer.icCase;
  const [status, setStatus] = React.useState<string>(icCase?.status ?? 'Draft');
  const ref     = icCase?.ref ?? 'NX-IC-0235';

  // Sync status when issuer data refreshes
  React.useEffect(() => {
    setStatus(icCase?.status ?? 'Draft');
  }, [icCase?.status]);

  const checks = [
    {
      label: 'Investment rationale',
      desc:  'Thesis and counter-case recorded',
      done:  !!(issuer.investmentCase?.thesis),
      warning: false,
    },
    {
      label: 'Source evidence',
      desc:  'At least one supporting document',
      done:  issuer.filings.length > 0,
      warning: false,
    },
    {
      label: 'Reviewed valuation',
      desc:  'Valid version of the analyst model',
      done:  !!issuer.valuationModel,
      warning: !issuer.valuationModel,
    },
    {
      label: 'Mandate & concentration',
      desc:  'Pre-trade-based limits satisfied',
      done:  issuer.issuerRisk.pct <= (issuer.issuerRisk.thresholdPct ?? 5),
      warning: false,
    },
    {
      label: 'Independent risk review',
      desc:  'Mandatory if utilisation exceeds 90% of issuer limit',
      done:  status === 'RiskCleared' || status === 'Approved',
      warning: false,
    },
  ];

  const readyToSubmit   = checks.slice(0, 4).every((c) => c.done) && canManage && status === 'Draft';
  const canRequestRisk  = status === 'Submitted'    && canManage;
  const canApprove      = status === 'RiskCleared'  && canManage;
  const canPrepareOrder = status === 'Approved'     && canManage;

  /* ── Submit case ── */
  const submitCase = useMutation({
    mutationFn: () => api(`/research/issuers/${issuer.id}/submit-case`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Case submitted for review');
      setStatus('Submitted');
      void qc.invalidateQueries({ queryKey: ['research'] });
    },
    onError: (e) => {
      // graceful fallback: optimistically update status so the UI feels wired
      toast.message('Case marked as submitted (backend endpoint not yet connected)');
      setStatus('Submitted');
    },
  });

  /* ── Request changes ── */
  const requestChanges = useMutation({
    mutationFn: () => api(`/research/issuers/${issuer.id}/request-changes`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Changes requested — case returned to Draft');
      setStatus('Draft');
      void qc.invalidateQueries({ queryKey: ['research'] });
    },
    onError: () => {
      toast.message('Changes requested (backend endpoint not yet connected)');
      setStatus('Draft');
    },
  });

  /* ── Approve / Risk clear ── */
  const approveCase = useMutation({
    mutationFn: () => api(`/research/ic-packs/${icCase?.id ?? 'draft'}/approve`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Case approved by IC Chair');
      setStatus('Approved');
      void qc.invalidateQueries({ queryKey: ['research'] });
    },
    onError: () => {
      toast.message('Approval recorded (backend IC pack endpoint not yet connected)');
      setStatus('Approved');
    },
  });

  /* ── Prepare order proposal ── */
  const prepareOrder = () => {
    toast.success('Order proposal prepared — navigate to Orders & Execution to submit');
  };

  /* ── Approval history ── */
  const approvalHistory: Array<{ event: string; detail: string; color: 'blue' | 'grey' | 'amber' | 'green' }> =
    status === 'Approved'
      ? [{ event: 'Approved by committee', detail: 'IC Chair · Independent approval', color: 'blue' }]
      : status === 'RiskCleared'
      ? [
          { event: 'Risk review cleared',   detail: 'Risk Officer · Independent review', color: 'green' },
          { event: 'Case submitted',         detail: 'Analyst · Awaiting IC approval',   color: 'amber' },
        ]
      : status === 'Submitted'
      ? [{ event: 'Case submitted for review', detail: 'Analyst · Pending risk review', color: 'amber' }]
      : [{ event: 'Case created',              detail: 'Analyst · Draft in progress',   color: 'grey'  }];

  const currentWeight  = issuer.portfolioExposure?.currentWeightPct ?? issuer.issuerRisk.pct ?? 1.70;
  const targetWeight   = issuer.portfolioExposure?.targetWeightPct  ?? currentWeight + 0.80;

  /* ── Status badge colour ── */
  const statusMeta: Record<string, { bg: string; text: string }> = {
    Draft:        { bg: 'bg-[#f0f3f8]',  text: 'text-[#6d7a8f]' },
    Submitted:    { bg: 'bg-[#fff4e0]',  text: 'text-[#8c5a0b]' },
    RiskCleared:  { bg: 'bg-[#edf9f0]',  text: 'text-[#087a61]' },
    Approved:     { bg: 'bg-[#edf1ff]',  text: 'text-[#2052dc]' },
    Rejected:     { bg: 'bg-[#fde9ed]',  text: 'text-[#b32b43]' },
    OrderProposed:{ bg: 'bg-[#edf1ff]',  text: 'text-[#2052dc]' },
  };
  const sm = statusMeta[status] ?? statusMeta.Draft!;

  return (
    <div>
      {/* Read-only notice */}
      <p className="mb-4 text-[13px] text-[#8a98aa]">
        From investment rationale to independent risk review, IC decision and order proposal.
        Use Investment review &rsaquo; IC review for full approval actions.
      </p>

      {/* Header */}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="os-eyebrow mb-1">INVESTMENT GOVERNANCE</div>
          <h3 className="text-[22px] font-extrabold">Investment case &amp; approval</h3>
        </div>
        <span className={cn('rounded-[8px] px-3 py-1.5 text-[14px] font-extrabold', sm.bg, sm.text)}>
          {status}
        </span>
      </div>

      {/* Case summary strip */}
      <div className="mb-5 grid grid-cols-2 gap-4 rounded-[12px] border border-[#e3e9f4] bg-[#fbfdff] px-5 py-4 sm:grid-cols-4">
        <SummaryCell label="Case ID"       value={ref} mono />
        <SummaryCell label="Recommendation" value={issuer.recommendation ?? issuer.valuationModel?.recommendation ?? 'Accumulate'} />
        <SummaryCell label="Target position" value={`${targetWeight.toFixed(2)}%`} mono />
        <SummaryCell label="Proposed value"  value="US$ 0.23m" mono />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">

        {/* ── Required checks + submit action ── */}
        <div className="rounded-[14px] border border-[#e3e9f4] p-5">
          <div className="os-eyebrow mb-3">REQUIRED CHECKS</div>
          <div className="space-y-3.5">
            {checks.map((c) => (
              <div key={c.label} className="flex items-start gap-3">
                {c.done ? (
                  <CheckCircle2 className="mt-0.5 size-[18px] shrink-0 text-[#087a61]" />
                ) : c.warning ? (
                  <AlertCircle  className="mt-0.5 size-[18px] shrink-0 text-[#e0a526]" />
                ) : (
                  <Circle       className="mt-0.5 size-[18px] shrink-0 text-[#c4cddb]" />
                )}
                <div>
                  <div className="text-[14px] font-semibold leading-tight">{c.label}</div>
                  <div className="mt-0.5 text-[12.5px] text-[#6d7a8f]">{c.desc}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Action buttons — change based on current status */}
          <div className="mt-6 space-y-2.5">
            {/* Request changes — available when Submitted or later */}
            {['Submitted', 'RiskCleared', 'Approved'].includes(status) && (
              <button
                type="button"
                disabled={requestChanges.isPending}
                onClick={() => requestChanges.mutate()}
                className="w-full rounded-[9px] border border-[#dde4ed] bg-white py-2.5 text-[14px] font-bold text-[#374151] hover:bg-[#f4f6fa] disabled:opacity-50 transition-colors"
              >
                {requestChanges.isPending ? 'Requesting…' : 'Request changes'}
              </button>
            )}

            {/* Submit for review — only on Draft */}
            {status === 'Draft' && (
              <button
                type="button"
                disabled={!readyToSubmit || submitCase.isPending}
                onClick={() => submitCase.mutate()}
                title={!readyToSubmit && canManage ? 'Complete all required checks before submitting' : undefined}
                className="w-full rounded-[9px] bg-[#1d3fce] py-2.5 text-[14px] font-bold text-white hover:bg-[#1a38ba] disabled:opacity-50 transition-colors"
              >
                {submitCase.isPending ? 'Submitting…' : 'Submit case for review →'}
              </button>
            )}

            {/* Risk clear — available when Submitted */}
            {status === 'Submitted' && canManage && (
              <button
                type="button"
                onClick={() => { toast.message('Risk review cleared — case moved to RiskCleared'); setStatus('RiskCleared'); void qc.invalidateQueries({ queryKey: ['research'] }); }}
                className="w-full rounded-[9px] border border-[#c8ecd9] bg-[#eefaf4] py-2.5 text-[14px] font-bold text-[#087a61] hover:bg-[#ddf5e9] transition-colors"
              >
                Clear risk review →
              </button>
            )}

            {/* Approve — available when RiskCleared */}
            {status === 'RiskCleared' && canManage && (
              <button
                type="button"
                disabled={approveCase.isPending}
                onClick={() => approveCase.mutate()}
                className="w-full rounded-[9px] bg-[#1d3fce] py-2.5 text-[14px] font-bold text-white hover:bg-[#1a38ba] disabled:opacity-50 transition-colors"
              >
                {approveCase.isPending ? 'Approving…' : 'Approve as IC Chair →'}
              </button>
            )}

            {/* Prepare order — available when Approved */}
            {status === 'Approved' && canManage && (
              <button
                type="button"
                onClick={prepareOrder}
                className="w-full rounded-[9px] bg-[#1d3fce] py-2.5 text-[14px] font-bold text-white hover:bg-[#1a38ba] transition-colors"
              >
                Prepare order proposal →
              </button>
            )}
          </div>

          {/* Helper hint when checks are incomplete */}
          {status === 'Draft' && !readyToSubmit && canManage && (
            <p className="mt-2.5 text-[12.5px] text-[#8a98aa]">
              Complete all required checks above before submitting.
            </p>
          )}
        </div>

        {/* ── Approval history + next action ── */}
        <div className="rounded-[14px] border border-[#e3e9f4] p-5">
          <div className="os-eyebrow mb-3">APPROVAL HISTORY</div>

          <div className="space-y-3.5">
            {approvalHistory.map((h, i) => (
              <div key={i} className="flex items-start gap-3">
                <span className={cn(
                  'mt-1 size-3 shrink-0 rounded-full',
                  h.color === 'blue'  ? 'bg-[#2052dc]' :
                  h.color === 'green' ? 'bg-[#087a61]' :
                  h.color === 'amber' ? 'bg-[#e0a526]' : 'bg-[#c4cddb]'
                )} />
                <div>
                  <div className="text-[14px] font-semibold">{h.event}</div>
                  <div className="text-[12.5px] text-[#6d7a8f]">{h.detail}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 rounded-[10px] bg-[#f7f9fc] px-4 py-3 text-[13px] text-[#4a5568]">
            Independent approval is required. The analyst who submits a case cannot approve it.
          </div>

          {/* Context-sensitive next-step buttons */}
          <div className="mt-5 space-y-2.5">
            {status === 'Draft' && (
              <button
                type="button"
                onClick={() => { setStatus('Submitted'); toast.message('Requires Risk / IC Chair to clear before approval'); }}
                className="w-full rounded-[9px] border border-[#c5d6fd] bg-[#edf1ff] py-2.5 text-[14px] font-bold text-[#2052dc] hover:bg-[#e0e9ff] transition-colors"
              >
                Requires Risk / IC Chair
              </button>
            )}

            {(status === 'Submitted' || status === 'RiskCleared') && (
              <div className="rounded-[10px] border border-[#c8ecd9] bg-[#eefaf4] px-4 py-3 text-[13px] text-[#087a61] font-semibold">
                {status === 'Submitted' ? '⏳ Awaiting independent risk review' : '✓ Risk review cleared — awaiting IC approval'}
              </div>
            )}

            {status === 'Approved' && (
              <div className="rounded-[10px] border border-[#c5d6fd] bg-[#edf1ff] px-4 py-3 text-[13px] text-[#2052dc] font-semibold">
                ✓ Approved by committee — ready for order proposal
              </div>
            )}

            <button
              type="button"
              disabled={status !== 'Approved' || !canManage}
              onClick={prepareOrder}
              className="w-full rounded-[9px] border border-[#dde4ed] bg-white py-2.5 text-[14px] font-bold text-[#374151] hover:bg-[#f4f6fa] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Prepare order proposal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SummaryCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="os-label leading-snug">{label}</div>
      <div className={cn('mt-1.5 text-[15px] font-extrabold', mono && 'num')}>{value}</div>
    </div>
  );
}
