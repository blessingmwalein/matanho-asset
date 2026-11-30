'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Eye, Paperclip, ShieldAlert, X } from 'lucide-react';
import { ACTIVATION_GATE_LABELS, P, PERMITTED_ASSET_CLASSES, STANCE_LABELS, formatBytes, formatDate, formatDateTime, type ActivationGate } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { InfoList, InfoRow } from '@/components/nx/layout';
import { OsButton, OsCard, OsCardBody, OsCardHeader, StatusChip, type ChipTone } from '@/components/os/os-ui';
import type { PreviewTarget } from '@/components/features/investors/document-preview-sheet';
import { PORTFOLIO_QUERY_KEYS, type PortfolioSetupView, type SetupControl, type SetupGate } from './types';

const GATE_SCOPE: Record<ActivationGate, string> = {
  MANDATE: 'Objective, benchmark, permitted asset classes and the IPS reference',
  RISK: 'Hard limits: approving creates the enforced portfolio limits',
  OPERATIONS: 'Custody and cash mapping, settlement and valuation set-up',
  ACCOUNTING: 'ABOR book, fees and pricing hierarchy',
};
const GATE_TONE: Record<SetupGate['status'], ChipTone> = { OPEN: 'amber', APPROVED: 'green', REJECTED: 'red' };
const GATE_STATUS_LABEL: Record<SetupGate['status'], string> = { OPEN: 'Open', APPROVED: 'Approved', REJECTED: 'Rejected' };

/** The setup record of a portfolio (mandate, risk controls, gates). Only portfolios created through the controlled setup have one. */
export function usePortfolioSetup(portfolioId: string, enabled: boolean) {
  return useQuery({ queryKey: ['portfolio', portfolioId, 'setup'], queryFn: () => api<PortfolioSetupView>(`/portfolios/${portfolioId}/setup`), enabled: enabled && !!portfolioId, retry: false });
}

function useInvalidatePortfolio() {
  const qc = useQueryClient();
  return () => {
    for (const k of PORTFOLIO_QUERY_KEYS) void qc.invalidateQueries({ queryKey: k });
  };
}

/* ── gate decision dialog (approve: optional note · reject: reason required) ── */
function GateDecisionDialog({ portfolioId, gate, mode, onClose }: { portfolioId: string; gate: SetupGate | null; mode: 'approve' | 'reject'; onClose: () => void }) {
  const invalidate = useInvalidatePortfolio();
  const key = useIdempotencyKey();
  const [note, setNote] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setNote('');
    setError(null);
  }, [gate, mode]);

  const decide = useMutation({
    mutationFn: () => api<{ gate: ActivationGate; status: string; limits?: { created: string[]; existing: string[]; skipped: Array<{ control: string; reason: string }> } }>(`/portfolios/${portfolioId}/gates/${gate!.gate}/${mode}`, { method: 'POST', idempotencyKey: key.get(), body: { note: note.trim() || undefined } }),
    onSuccess: (r) => {
      key.reset();
      if (mode === 'approve') {
        const n = (r.limits?.created.length ?? 0) + (r.limits?.existing.length ?? 0);
        toast.success(`${ACTIVATION_GATE_LABELS[gate!.gate]} approved`, { description: r.limits ? `${n} portfolio limit${n === 1 ? ' is' : 's are'} now in the limit book${r.limits.created.length ? ` (${r.limits.created.join(', ')})` : ''}.` : undefined });
      } else toast.success(`${ACTIVATION_GATE_LABELS[gate!.gate]} rejected`, { description: 'The gate stays open for a new decision. The reason is recorded in the audit trail.' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Could not record the decision'),
  });

  const submit = () => {
    if (mode === 'reject' && note.trim().length < 3) {
      setError('Give a reason (at least 3 characters).');
      return;
    }
    setError(null);
    decide.mutate();
  };
  const label = gate ? ACTIVATION_GATE_LABELS[gate.gate] : '';
  return (
    <Dialog open={!!gate} onOpenChange={(o) => !o && !decide.isPending && onClose()}>
      <DialogContent
        title={mode === 'approve' ? `Approve: ${label}` : `Reject: ${label}`}
        description={mode === 'approve' ? (gate?.gate === 'RISK' ? 'Approving the risk gate turns the risk controls that have a limit metric into active, blocking portfolio limits. The rest stay recorded on the mandate.' : 'Your approval is recorded in the audit trail. You cannot approve a portfolio you created.') : 'The gate stays open until it is approved. The reason is recorded in the audit trail and shown on the portfolio.'}
        size="md"
      >
        <label className="grid gap-1.5 text-[12.5px] font-semibold text-ink-2">
          {mode === 'approve' ? 'Note (optional)' : 'Reason *'}
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            maxLength={1000}
            aria-invalid={!!error}
            placeholder={mode === 'approve' ? 'Anything the next approver should know' : 'What has to change before this gate can be approved?'}
            className="min-h-[96px] w-full resize-y rounded-md border border-input bg-surface px-3 py-2 text-[13px] font-normal text-foreground outline-none placeholder:text-ink-3 focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12 aria-invalid:border-danger"
          />
        </label>
        {error && (
          <p role="alert" className="mt-2 text-[12px] font-semibold text-danger">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={decide.isPending}>
            Cancel
          </Button>
          <Button type="button" variant={mode === 'approve' ? 'primary' : 'destructive'} loading={decide.isPending} onClick={submit}>
            {mode === 'approve' ? 'Approve gate' : 'Reject gate'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── the four gates (status, approver role, decided by/when, note, actions) ── */
function GateRows({ portfolioId, gates, canDecide, onDecide }: { portfolioId: string; gates: SetupGate[]; canDecide: boolean; onDecide?: (g: SetupGate, mode: 'approve' | 'reject') => void }) {
  void portfolioId;
  return (
    <ul>
      {gates.map((g, i) => (
        <li key={g.gate} className={cn('grid items-start gap-x-6 gap-y-2 px-[22px] py-[14px] md:grid-cols-[minmax(220px,1.15fr)_minmax(160px,0.9fr)_minmax(200px,1.3fr)_auto]', i > 0 && 'border-t border-[#eceff4]')}>
          <div className="min-w-0">
            <div className="text-[14.5px] font-extrabold text-[#0b1220]">{ACTIVATION_GATE_LABELS[g.gate]}</div>
            <div className="mt-0.5 text-[12.5px] leading-snug text-[#6d7a8f]">{GATE_SCOPE[g.gate]}</div>
          </div>
          <div className="min-w-0">
            <StatusChip tone={GATE_TONE[g.status]}>{GATE_STATUS_LABEL[g.status]}</StatusChip>
            <div className="mt-1.5 text-[12.5px] text-[#5a677c]">
              Approver: <span className="font-semibold text-[#2e3a4d]">{g.approverRoleName ?? 'Any authorised approver'}</span>
            </div>
          </div>
          <div className="min-w-0 text-[12.5px] leading-snug text-[#5a677c]">
            {g.decidedAt ? (
              <>
                <div>
                  <span className="font-semibold text-[#2e3a4d]">{g.decidedBy ?? 'Unknown'}</span> · <span className="num">{formatDateTime(g.decidedAt)}</span>
                </div>
                {g.note && <div className="mt-0.5 break-words text-[#2e3a4d]">“{g.note}”</div>}
              </>
            ) : (
              <span className="text-[#8d99ab]">Not decided yet</span>
            )}
          </div>
          <div className="flex flex-wrap items-start justify-start gap-2 md:justify-end">
            {onDecide && g.viewer.canApprove && (
              <Button size="sm" variant="primary" onClick={() => onDecide(g, 'approve')}>
                <Check /> Approve
              </Button>
            )}
            {onDecide && g.viewer.canReject && (
              <Button size="sm" variant="destructive" onClick={() => onDecide(g, 'reject')}>
                <X /> Reject
              </Button>
            )}
            {onDecide && canDecide && !g.viewer.canApprove && !g.viewer.canReject && g.viewer.reason && <span className="max-w-[260px] text-[12px] leading-snug text-[#8d99ab]">{g.viewer.reason}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Banner of a SETUP portfolio: not tradable, the four gates, Approve / Reject per gate and Activate. */
export function SetupBanner({ portfolioId, setup }: { portfolioId: string; setup: PortfolioSetupView }) {
  const can = useCan();
  const invalidate = useInvalidatePortfolio();
  const key = useIdempotencyKey();
  const [decision, setDecision] = React.useState<{ gate: SetupGate; mode: 'approve' | 'reject' } | null>(null);
  const [activating, setActivating] = React.useState(false);
  const canDecide = can(P.PORTFOLIOS_APPROVE);
  const approved = setup.gates.filter((g) => g.status === 'APPROVED').length;

  const activate = useMutation({
    mutationFn: () => api(`/portfolios/${portfolioId}/activate`, { method: 'POST', idempotencyKey: key.get() }),
    onSuccess: () => {
      key.reset();
      toast.success('Portfolio activated', { description: 'It is now open for trading. The manager and the creator were notified.' });
      setActivating(false);
      invalidate();
    },
    onError: (e) => {
      toast.error(e instanceof ApiError ? e.message : 'Could not activate the portfolio');
      setActivating(false);
      invalidate();
    },
  });

  return (
    <OsCard className="mb-4 overflow-hidden border-[#e0c397]" role="region" aria-label="Portfolio in setup">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#f0e2c4] bg-[#fffaf0] px-[22px] py-[18px]">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-[10px] border border-[#e0c397] bg-white text-[#8c5a0b]">
            <ShieldAlert className="size-[18px]" />
          </span>
          <div className="min-w-0">
            <div className="os-eyebrow !text-[#8c5a0b]">In setup · controlled activation</div>
            <h2 className="mt-1 text-[20px] font-extrabold leading-tight tracking-[-0.02em]">In setup: not tradable</h2>
            <p className="mt-1 max-w-[760px] text-[14px] leading-snug text-[#5a677c]">
              Orders cannot be booked until the four gates are approved and the portfolio is activated. {approved} of {setup.gates.length} gates approved
              {setup.createdBy ? `; set up by ${setup.createdBy}` : ''}. The person who created the portfolio cannot approve its gates.
            </p>
          </div>
        </div>
        {canDecide && (
          <div className="flex max-w-[320px] flex-col items-end gap-1.5">
            <OsButton tone="primary" disabled={!setup.viewer.canActivate} onClick={() => setActivating(true)} title={setup.viewer.activateReason ?? undefined}>
              <Check /> Activate portfolio
            </OsButton>
            {!setup.viewer.canActivate && setup.viewer.activateReason && <span className="text-right text-[12px] leading-snug text-[#8c5a0b]">{setup.viewer.activateReason}</span>}
          </div>
        )}
      </div>
      <GateRows portfolioId={portfolioId} gates={setup.gates} canDecide={canDecide} onDecide={(gate, mode) => setDecision({ gate, mode })} />
      <GateDecisionDialog portfolioId={portfolioId} gate={decision?.gate ?? null} mode={decision?.mode ?? 'approve'} onClose={() => setDecision(null)} />
      <ConfirmDialog
        open={activating}
        onOpenChange={(o) => !o && !activate.isPending && setActivating(false)}
        title="Activate portfolio"
        description="All four gates are approved. Activating opens the portfolio for trading (orders, fills and transactions). This is recorded in the audit trail and the manager and creator are notified."
        confirmLabel="Activate portfolio"
        loading={activate.isPending}
        onConfirm={() => activate.mutate()}
      />
    </OsCard>
  );
}

/** Read-only record of the gates once the portfolio is no longer in setup. */
export function ActivationRecord({ portfolioId, setup }: { portfolioId: string; setup: PortfolioSetupView }) {
  return (
    <OsCard className="mb-4 overflow-hidden">
      <OsCardHeader
        eyebrow="Controlled setup"
        title="Activation record"
        description={setup.activatedAt ? `Activated ${formatDateTime(setup.activatedAt)}${setup.activatedBy ? ` by ${setup.activatedBy}` : ''}.` : 'Gate decisions taken before the portfolio was opened for trading.'}
        className="pb-1"
      />
      <div className="pt-2">
        <GateRows portfolioId={portfolioId} gates={setup.gates} canDecide={false} />
      </div>
    </OsCard>
  );
}

/* ── mandate, risk controls, operations, governance (read-only) ────────────── */
const num = (v: number | undefined, suffix = '', d?: number) => (v === undefined || v === null ? '—' : `${d === undefined ? v : v.toFixed(d)}${suffix}`);

function ControlChip({ c }: { c: SetupControl }) {
  if (c.state === 'ENFORCED') {
    return (
      <span title={c.note ?? undefined}>
        <StatusChip tone="green" className="h-[24px] px-[9px] text-[11.5px]">
          Enforced{c.limitRef ? ` · ${c.limitRef}` : ''}
        </StatusChip>
      </span>
    );
  }
  if (c.state === 'PENDING') {
    return (
      <span title={c.note ?? undefined}>
        <StatusChip tone="amber" className="h-[24px] px-[9px] text-[11.5px]">
          Enforced on risk approval
        </StatusChip>
      </span>
    );
  }
  return (
    <span title={c.note ?? undefined}>
      <StatusChip tone="grey" className="h-[24px] px-[9px] text-[11.5px]">
        Recorded, not yet enforced
      </StatusChip>
    </span>
  );
}

const controlValue = (c: SetupControl) => (c.unit === 'stance' ? (STANCE_LABELS[String(c.value)] ?? String(c.value)) : `${c.value}${c.unit}`);

export function SetupSections({ portfolioId, setup, status, onPreview }: { portfolioId: string; setup: PortfolioSetupView; status: string; onPreview: (t: PreviewTarget) => void }) {
  const can = useCan();
  const invalidate = useInvalidatePortfolio();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const m = setup.mandate;
  const o = setup.operations;
  const g = setup.governance;
  const roleOf = (gate: ActivationGate) => setup.gates.find((x) => x.gate === gate)?.approverRoleName ?? 'Any authorised approver';
  const permitted = PERMITTED_ASSET_CLASSES.filter((a) => m.permittedAssetClasses.includes(a.key));

  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api(`/portfolios/${portfolioId}/setup/evidence`, { method: 'POST', form });
    },
    onSuccess: () => {
      toast.success('Mandate evidence saved');
      invalidate();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not upload the evidence'),
  });
  const canEvidence = status === 'SETUP' && can(P.PORTFOLIOS_MANAGE);

  return (
    <div className="mb-4 grid gap-4 xl:grid-cols-2">
      <OsCard>
        <OsCardHeader eyebrow="Mandate" title="Mandate and investment intent" />
        <OsCardBody className="pt-2">
          <InfoList>
            <InfoRow label="Objective">{m.objective}</InfoRow>
            <InfoRow label="Benchmark">
              {m.benchmark} <span className="font-normal text-muted-foreground">· {m.benchmarkSource}</span>
            </InfoRow>
            <InfoRow label="Risk profile">{m.riskProfile}</InfoRow>
            <InfoRow label="Liquidity">{m.liquidityRequirement}</InfoRow>
            <InfoRow label="Target cash">{num(m.targetCashPct, '%')}</InfoRow>
            <InfoRow label="Reporting">{m.reportingFrequency}</InfoRow>
            <InfoRow label="Permitted classes">
              <span className="flex flex-wrap gap-1.5">
                {permitted.map((a) => (
                  <StatusChip key={a.key} tone="blue" className="h-[24px] px-[9px] text-[11.5px]">
                    {a.label}
                  </StatusChip>
                ))}
              </span>
            </InfoRow>
          </InfoList>
        </OsCardBody>
      </OsCard>

      <OsCard>
        <OsCardHeader eyebrow="Risk controls" title="Hard limits and pre-trade controls" description="Controls with a limit metric become active portfolio limits when the risk gate is approved; the others are kept on the mandate only." />
        <OsCardBody className="pt-2">
          <ul>
            {setup.enforcement.map((c, i) => (
              <li key={c.key} className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-[13px]', i > 0 && 'border-t border-border-soft')}>
                <span className="text-[#5a677c]">{c.label}</span>
                <span className="flex items-center gap-3">
                  <span className="num font-extrabold text-[#0b1220]">{controlValue(c)}</span>
                  <ControlChip c={c} />
                </span>
              </li>
            ))}
          </ul>
        </OsCardBody>
      </OsCard>

      <OsCard>
        <OsCardHeader eyebrow="Operations" title="Operating model" />
        <OsCardBody className="pt-2">
          <InfoList>
            <InfoRow label="Custodian">{o.primaryCustodian}</InfoRow>
            <InfoRow label="Cash account">{o.primaryCashAccount}</InfoRow>
            <InfoRow label="Approved brokers">{o.approvedBrokers || '—'}</InfoRow>
            <InfoRow label="Settlement">{o.settlementCycle}</InfoRow>
            <InfoRow label="IBOR book">{o.iborBookCode || '—'}</InfoRow>
            <InfoRow label="ABOR / GL">{o.aborGlCode || '—'}</InfoRow>
            <InfoRow label="Valuation">
              {o.valuationFrequency} · cut-off {o.valuationCutoff}
            </InfoRow>
            <InfoRow label="Pricing">{o.pricingHierarchy}</InfoRow>
            <InfoRow label="Fees">
              {num(o.managementFeePct, '% p.a.', 2)} management · {num(o.performanceFeePct, '%', 2)} performance · {o.feeBasis}
            </InfoRow>
          </InfoList>
        </OsCardBody>
      </OsCard>

      <OsCard>
        <OsCardHeader eyebrow="Governance" title="Mandate reference and approvals" />
        <OsCardBody className="pt-2">
          <InfoList>
            <InfoRow label="Mandate / IPS ref">{g.mandateReference}</InfoRow>
            <InfoRow label="Effective">{g.mandateEffectiveDate ? formatDate(g.mandateEffectiveDate) : '—'}</InfoRow>
            <InfoRow label="Risk approver">{roleOf('RISK')}</InfoRow>
            <InfoRow label="Operations approver">{roleOf('OPERATIONS')}</InfoRow>
            <InfoRow label="Accounting approver">{roleOf('ACCOUNTING')}</InfoRow>
            <InfoRow label="Activation authority">{setup.activationAuthorityRoleName ?? 'Any authorised approver'}</InfoRow>
            <InfoRow label="Setup note">{g.setupNote || '—'}</InfoRow>
            <InfoRow label="IPS evidence">
              <span className="flex flex-wrap items-center gap-2">
                {setup.evidence ? (
                  <>
                    <span className="min-w-0 break-all">
                      {setup.evidence.fileName ?? setup.evidence.title}
                      {setup.evidence.sizeBytes ? <span className="font-normal text-muted-foreground"> · {formatBytes(setup.evidence.sizeBytes)}</span> : null}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onPreview({ id: setup.evidence!.id, title: setup.evidence!.title, mimeType: setup.evidence!.mimeType, fileName: setup.evidence!.fileName, subtitle: setup.evidence!.ref })}
                    >
                      <Eye /> Preview
                    </Button>
                  </>
                ) : (
                  <span className="font-normal text-muted-foreground">No evidence attached</span>
                )}
                {canEvidence && (
                  <>
                    <input
                      ref={fileRef}
                      type="file"
                      hidden
                      accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.csv,.txt"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) upload.mutate(f);
                        e.target.value = '';
                      }}
                    />
                    <Button size="sm" variant="secondary" loading={upload.isPending} onClick={() => fileRef.current?.click()}>
                      <Paperclip /> {setup.evidence ? 'Replace' : 'Attach evidence'}
                    </Button>
                  </>
                )}
              </span>
            </InfoRow>
          </InfoList>
        </OsCardBody>
      </OsCard>
    </div>
  );
}
