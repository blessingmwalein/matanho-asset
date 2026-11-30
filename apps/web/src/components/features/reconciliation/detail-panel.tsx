'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, ExternalLink } from 'lucide-react';
import { formatBytes, formatDate, formatDateTime, formatNumber, formatPrice, formatQuantity, P, type ExceptionType } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { useCan, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { ActivityTimeline, DetailSection, DocumentPreviewPanel } from '@/components/nx/blocks';
import { ErrorState, InfoList, InfoRow, PanelSkeleton } from '@/components/nx/layout';
import { StatusIndicator, Tag } from '@/components/nx/status';
import { OsButton, StatusChip, type ChipTone } from '@/components/os/os-ui';
import { ProposalBox } from './proposal-actions';
import { ResolveDialog } from './resolve-dialog';
import { useReconRefresh, useRunMatching } from './use-run-matching';
import { EXCEPTION_LABELS, ITEM_KIND_LABELS, type DiffRow, type ReconDetail, type ReconException } from './types';

/* ── formatting helpers ───────────────────────────────────────────────────────── */
export function fmtField(field: string, v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  switch (field) {
    case 'quantity':
      return formatQuantity(v);
    case 'price':
      return formatPrice(v);
    case 'closingCash':
    case 'holdingsMarketValue':
      return formatNumber(v, 2);
    case 'tradeDate':
    case 'settlementDate':
      return formatDate(v);
    default:
      return v;
  }
}

const prettyKey = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

/** Signed display of a difference (custodian minus internal), shaped per field. Display only: the exact Decimal comes from the API. */
export function fmtDelta(field: string, delta: string, currency?: string | null): string {
  const n = Number(delta);
  if (!Number.isFinite(n) || n === 0) return '0';
  const sign = n > 0 ? '+' : '−';
  const abs = String(Math.abs(n));
  switch (field) {
    case 'quantity':
      return `${sign}${formatQuantity(abs)}`;
    case 'price':
      return `${sign}${formatPrice(abs)}`;
    case 'closingCash':
    case 'holdingsMarketValue':
      return `${sign}${currency ? `${currency} ` : ''}${formatNumber(abs, 2)}`;
    default:
      return `${sign}${abs}`;
  }
}

/** What each open exception means in plain words, and the next step for the person working it. */
const WHY: Record<ExceptionType, { headline: string; next: string }> = {
  NO_INTERNAL_MATCH: { headline: 'The custodian reports a trade that has no matching internal transaction.', next: 'Confirm whether the trade was booked in Investment activity, or query the custodian, then re-run matching.' },
  NO_CUSTODIAN_RECORD: { headline: 'An internal completed trade has no custodian record yet.', next: 'Query the counterparty for the missing execution, then re-run matching once it arrives.' },
  PROBABLE_MATCH: { headline: 'A custodian record resembles an internal trade but the references do not agree, so it is held for review.', next: 'Compare both records, confirm they are the same trade, then submit a resolution.' },
  QUANTITY_DIFFERENCE: { headline: 'The custodian and the internal book report different quantities for this trade.', next: 'Confirm the executed quantity with the counterparty (partial fill or allocation), then submit a resolution.' },
  PRICE_DIFFERENCE: { headline: 'The custodian and the internal book report different prices for this trade.', next: 'Check the contract note price with the broker, then submit a resolution.' },
  CURRENCY_DIFFERENCE: { headline: 'The custodian and the internal book use different currencies.', next: 'Confirm the settlement currency with the custodian, then submit a resolution.' },
  SETTLEMENT_DATE_DIFFERENCE: { headline: 'The settlement dates do not agree.', next: 'Confirm the settlement date with the broker or custodian, then submit a resolution.' },
  CASH_DIFFERENCE: { headline: 'The custodian closing cash differs from the internal book.', next: 'Review unsettled trades and cash movements for the day, query the custodian if needed, then submit a resolution.' },
  HOLDINGS_VALUE_DIFFERENCE: { headline: 'The custodian holdings value is outside tolerance of the internal book.', next: 'Compare positions and prices with the day-end file, then submit a resolution.' },
  TRADE_COUNT_DIFFERENCE: { headline: 'The number of trades in the custodian day-end book differs from the internal count.', next: 'Find the missing or extra trade in the day-end file, then submit a resolution.' },
};

const age = (iso: string) => {
  const h = (Date.now() - Date.parse(iso)) / 3600000;
  return h < 24 ? `${Math.max(1, Math.round(h))}h` : `${(h / 24).toFixed(1)}d`;
};

/** One-line summary of a record on either side of the comparison. */
function summarise(d: ReconDetail, side: 'internal' | 'custodian'): { headline: string; sub: string } {
  const row = (f: string) => d.differences.find((r) => r.field === f);
  const val = (r: DiffRow | undefined) => (r ? (side === 'internal' ? r.internal : r.custodian) : null);
  const cur = d.currency ?? d.portfolio?.baseCurrency ?? '';
  if (side === 'internal') {
    const tx = d.transaction;
    if (tx) return { headline: `${tx.side ?? ''} ${formatQuantity(tx.quantity)} ${tx.ticker ?? ''}`.trim(), sub: `Internal book · ${tx.ref}${d.portfolio ? ` · ${d.portfolio.ref}` : ''}` };
    if (d.kind === 'DAY_END') {
      const cash = d.internal && typeof d.internal.closingCash === 'string' ? d.internal.closingCash : null;
      return { headline: cash ? `Cash ${cur} ${formatNumber(cash, 2)}` : 'Internal holdings', sub: `Internal holdings${d.portfolio ? ` · ${d.portfolio.ref}` : ''}` };
    }
    return { headline: 'No internal record', sub: 'No matching internal transaction exists' };
  }
  if (!d.submission) return { headline: 'No counterparty record', sub: 'Waiting for the counterparty to submit' };
  const q = val(row('quantity'));
  if (d.kind === 'DAY_END') {
    const cash = val(row('closingCash'));
    return { headline: cash ? `Cash ${cur} ${formatNumber(cash, 2)}` : 'Day-end package', sub: `${d.submission.custodian.name} · ${d.submission.ref}` };
  }
  const side_ = val(row('side')) ?? '';
  const tkr = val(row('ticker')) ?? d.ticker ?? '';
  return { headline: `${side_} ${q ? formatQuantity(q) : ''} ${tkr}`.replace(/\s+/g, ' ').trim() || 'Custodian record', sub: `${d.submission.custodian.name} · ${d.submission.ref}` };
}

function stateOf(d: ReconDetail): { tone: ChipTone; label: string } {
  if (d.status === 'RESOLVED') return { tone: 'green', label: 'Resolved' };
  if (d.status === 'MATCHED') return { tone: 'green', label: 'Matched' };
  if (d.kind === 'INTERNAL_ORPHAN') return { tone: 'grey', label: 'Waiting source' };
  if (d.status === 'PENDING_REVIEW') return { tone: 'amber', label: 'Pending review' };
  return { tone: 'red', label: 'Needs action' };
}

/* ── evidence building blocks ─────────────────────────────────────────────────── */
function SnapshotCard({ title, data, empty }: { title: string; data: Record<string, unknown> | null; empty: string }) {
  const entries = Object.entries(data ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== '' && typeof v !== 'object');
  return (
    <div className="min-w-0 rounded-[10px] border border-border">
      <div className="border-b border-border bg-surface-2 px-3 py-2 text-[11.5px] font-semibold text-ink-2">{title}</div>
      {entries.length ? (
        <InfoList className="px-3">
          {entries.map(([k, v]) => (
            <InfoRow key={k} label={prettyKey(k)}>
              <span className="break-words">{String(v)}</span>
            </InfoRow>
          ))}
        </InfoList>
      ) : (
        <p className="px-3 py-4 text-[12px] text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}

function Comparison({ rows }: { rows: DiffRow[] }) {
  return (
    <div className="overflow-hidden rounded-[10px] border border-border">
      <div className="nx-scroll overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse text-[12.5px]">
          <thead className="bg-surface-2">
            <tr className="text-left">
              <th className="h-9 w-[28%] border-b border-border px-3 text-[10px] font-bold uppercase tracking-[0.07em] text-ink-3">Field</th>
              <th className="h-9 border-b border-border px-3 text-[10px] font-bold uppercase tracking-[0.07em] text-ink-3">Counterparty (source)</th>
              <th className="h-9 border-b border-border px-3 text-[10px] font-bold uppercase tracking-[0.07em] text-ink-3">Matanho internal book</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.field} className={cn('border-b border-border-soft last:border-b-0', r.differs && 'bg-warning-soft')}>
                <td className="px-3 py-2.5 align-top text-muted-foreground">
                  <span className="font-medium text-ink-2">{r.label}</span>
                  {r.differs && (
                    <Tag tone="warning" className="ml-2">
                      Differs
                    </Tag>
                  )}
                  {r.note && <div className="mt-0.5 text-[11px] font-normal text-ink-3">{r.note}</div>}
                </td>
                <td className={cn('num px-3 py-2.5 align-top', r.differs ? 'font-semibold text-foreground' : 'text-foreground')}>{fmtField(r.field, r.custodian)}</td>
                <td className={cn('num px-3 py-2.5 align-top', r.differs ? 'font-semibold text-foreground' : 'text-foreground')}>{fmtField(r.field, r.internal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── query counterparty dialog ────────────────────────────────────────────────── */
function QueryDialog({ d, open, onClose, onDone }: { d: ReconDetail; open: boolean; onClose: () => void; onDone: () => void }) {
  const subject = d.tradeReference ?? d.ticker ?? ITEM_KIND_LABELS[d.kind];
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (open) {
      setMessage(`Please review ${subject} (${d.batch.ref}) and confirm the details you hold. `);
      setError(null);
    }
  }, [open, subject, d.batch.ref]);

  const send = useMutation({
    mutationFn: () => api(`/reconciliation/items/${d.id}/query-counterparty`, { method: 'POST', body: { message: message.trim() } }),
    onSuccess: () => {
      toast.success('Query sent to the counterparty', { description: 'They are notified in their portal and the query is recorded in the item history.' });
      onDone();
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? (e.errors?.message ?? e.message) : 'Could not send the query'),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {open && (
        <DialogContent title="Query counterparty" description={`Sends a notification to ${d.submission?.custodian.name ?? 'the custodian that holds this account'} and records the query against this item.`}>
          <label htmlFor="recon-query" className="mb-1.5 block text-[11.5px] font-semibold text-ink-2">
            Message <span className="text-danger">*</span>
          </label>
          <Textarea id="recon-query" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} aria-invalid={!!error} />
          <div className="mt-1 text-[11px]">{error ? <span role="alert" className="font-medium text-danger">{error}</span> : <span className="text-muted-foreground">Nothing is edited: the item stays as it is until the counterparty responds.</span>}</div>
          <DialogFooter>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={send.isPending} disabled={message.trim().length < 5} onClick={() => send.mutate()}>
              Send query
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

/* ── the panel ────────────────────────────────────────────────────────────────── */
export function ReconDetailPanel({ id }: { id: string | null }) {
  const refresh = useReconRefresh();
  const can = useCan();
  const canResolve = can(P.RECON_RESOLVE);
  const canRun = can(P.RECON_RUN);
  const userId = useSession().data?.id;

  const [evidence, setEvidence] = React.useState(false);
  const [resolveSet, setResolveSet] = React.useState<ReconException[] | null>(null);
  const [querying, setQuerying] = React.useState(false);
  const [internalOpen, setInternalOpen] = React.useState(false);
  const [counterpartyOpen, setCounterpartyOpen] = React.useState(false);
  const [note, setNote] = React.useState('');

  React.useEffect(() => {
    setEvidence(false);
    setNote('');
  }, [id]);

  const q = useQuery({ queryKey: ['recon', 'item', id], queryFn: () => api<ReconDetail>(`/reconciliation/items/${id}`), enabled: !!id });
  const d = q.data;
  const rerun = useRunMatching();

  const addNote = useMutation({
    mutationFn: () => api(`/reconciliation/items/${id}/notes`, { method: 'POST', body: { note: note.trim() } }),
    onSuccess: () => {
      setNote('');
      toast.success('Note added');
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not add the note'),
  });

  if (!id) return <div className="grid min-h-[320px] place-items-center px-6 text-center text-[14px] text-muted-foreground">Select an item from the work queue to review it.</div>;
  if (q.isLoading) return <PanelSkeleton rows={8} />;
  if (q.error || !d) return <ErrorState message={(q.error as Error | undefined)?.message} onRetry={() => void q.refetch()} />;

  const openEx = d.exceptions.filter((x) => x.status === 'OPEN');
  // exceptions with a proposal waiting for a checker are not proposed again
  const proposable = openEx.filter((x) => !x.proposal);
  const state = stateOf(d);
  const pd = d.primaryDifference;
  const cur = d.currency ?? d.portfolio?.baseCurrency ?? null;
  const comparable = d.differences.filter((r) => !r.note?.startsWith('Informational'));
  const agree = comparable.filter((r) => !r.differs).length;
  const why = openEx[0] ? WHY[openEx[0].type] : null;
  const internal = summarise(d, 'internal');
  const counterparty = summarise(d, 'custodian');
  const headline = d.kind === 'DAY_END' ? `Day-end · ${d.submission?.account.accountNumber ?? d.portfolio?.ref ?? ''}` : [d.ticker, d.tradeReference].filter(Boolean).join(' · ') || 'Reconciliation item';
  const orphan = d.kind === 'INTERNAL_ORPHAN';
  const diffTone: 'red' | 'amber' | 'green' = d.status === 'RESOLVED' ? (pd ? 'amber' : 'green') : orphan || openEx.length > 0 || pd ? 'red' : 'green';

  const whyHeadline = why
    ? `${why.headline}${openEx.length > 1 ? ` (${openEx.length - 1} more difference${openEx.length > 2 ? 's' : ''} on this item.)` : ''}`
    : d.status === 'RESOLVED'
      ? `All exceptions on this item were resolved${d.exceptions.at(-1)?.resolvedByName ? ` by ${d.exceptions.at(-1)!.resolvedByName}` : ''}.`
      : d.status === 'MATCHED'
        ? 'Every compared field agrees. Nothing needs a person.'
        : 'This item has no open exceptions.';
  const whyNext = why ? why.next : d.status === 'RESOLVED' ? 'The decision, who made it and when are kept in the item history. Source values were not changed.' : 'No action is required.';

  return (
    <div>
      {/* header */}
      <div className="flex items-start justify-between gap-4 border-b border-[#eceff4] px-[22px] py-[18px]">
        <div className="min-w-0">
          <div className="os-eyebrow">
            {d.batch.ref} · {ITEM_KIND_LABELS[d.kind]}
          </div>
          <h2 className="mt-1.5 truncate text-[20px] font-extrabold leading-tight tracking-[-0.02em]">{headline}</h2>
          <div className="mt-1 text-[13px] text-[#6d7a8f]">
            {d.portfolio ? `${d.portfolio.ref} · ${d.portfolio.name}` : 'No portfolio'}
            {d.submission ? ` · ${d.submission.custodian.name}` : ''} · {formatDate(d.batch.businessDate)}
            {d.superseded ? ' · superseded custodian version' : ''}
          </div>
        </div>
        <StatusChip tone={state.tone} className="shrink-0">
          {state.label}
        </StatusChip>
      </div>

      <div className="grid gap-4 p-[22px]">
        {/* why this is here */}
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 rounded-[12px] border border-[#e6ecf5] bg-[#f8faff] px-[18px] py-4">
          <div className="min-w-0 flex-1 basis-[420px]">
            <div className="os-eyebrow">Why this is here</div>
            <p className="mt-1.5 text-[17px] font-extrabold leading-snug tracking-[-0.01em]">{whyHeadline}</p>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#6d7a8f]">{whyNext}</p>
          </div>
          {(pd || comparable.length > 0) && (
            <div className="text-right">
              <div className="num text-[26px] font-extrabold leading-none tracking-[-0.03em]">{pd ? fmtDelta(pd.field, pd.delta, cur) : `${agree} / ${comparable.length}`}</div>
              <div className="mt-1.5 text-[12.5px] text-[#6d7a8f]">{pd ? `${pd.label} difference` : 'fields agree'}</div>
              {comparable.length > 0 && pd && (
                <div className="text-[12.5px] text-[#6d7a8f]">
                  {agree} of {comparable.length} fields agree
                </div>
              )}
            </div>
          )}
        </div>

        {/* internal vs counterparty */}
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_200px_minmax(0,1fr)]">
          <div className="rounded-[12px] border border-[#dde4ed] p-4">
            <div className="os-label !text-[11px]">Internal expected record</div>
            <div className="mt-2.5 truncate text-[19px] font-extrabold tracking-[-0.02em]">{internal.headline}</div>
            <div className="mt-1 truncate text-[13px] text-[#6d7a8f]">{internal.sub}</div>
            <OsButton className="mt-3.5 h-[40px] w-full rounded-[10px] text-[13.5px]" onClick={() => setInternalOpen(true)}>
              View internal source record
            </OsButton>
          </div>

          <div className={cn('flex flex-col items-center justify-center rounded-[12px] border px-3 py-4 text-center', diffTone === 'red' && 'border-[#f3c3cc] bg-[#fff2f4]', diffTone === 'amber' && 'border-[#ecd49a] bg-[#fffaf0]', diffTone === 'green' && 'border-[#bfe0d3] bg-[#f0faf6]')}>
            <div className={cn('text-[11px] font-extrabold uppercase tracking-[0.08em]', diffTone === 'red' && 'text-[#b32b43]', diffTone === 'amber' && 'text-[#8c5a0b]', diffTone === 'green' && 'text-[#087a61]')}>{orphan ? 'No counterparty record' : d.status === 'RESOLVED' && pd ? 'Difference · resolved' : pd || openEx.length ? 'Difference' : 'No difference'}</div>
            <div className="num mt-2 text-[22px] font-extrabold leading-tight tracking-[-0.02em]">{pd ? fmtDelta(pd.field, pd.delta, cur) : orphan ? '—' : openEx.length ? `${openEx.length} open` : `${agree} / ${comparable.length}`}</div>
            <div className="mt-1 text-[12.5px] text-[#6d7a8f]">{pd ? pd.label : comparable.length ? `${agree} of ${comparable.length} fields agree` : 'No comparison available'}</div>
          </div>

          <div className="rounded-[12px] border border-[#dde4ed] p-4">
            <div className="os-label !text-[11px]">Independent counterparty record</div>
            <div className="mt-2.5 truncate text-[19px] font-extrabold tracking-[-0.02em]">{counterparty.headline}</div>
            <div className="mt-1 truncate text-[13px] text-[#6d7a8f]">{counterparty.sub}</div>
            <OsButton className="mt-3.5 h-[40px] w-full rounded-[10px] text-[13.5px]" disabled={!d.submission} onClick={() => setCounterpartyOpen(true)}>
              Preview counterparty record
            </OsButton>
          </div>
        </div>

        {/* actions */}
        <div className="border-t border-[#eceff4] pt-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <OsButton className="h-[42px] rounded-[10px] px-4 text-[13.5px]" aria-expanded={evidence} onClick={() => setEvidence((v) => !v)}>
              {evidence ? 'Hide evidence' : 'Show evidence'}
            </OsButton>
            <OsButton className="h-[42px] rounded-[10px] px-4 text-[13.5px]" disabled={!canResolve} title={canResolve ? undefined : 'Requires the reconciliation resolve permission'} onClick={() => setQuerying(true)}>
              Query counterparty
            </OsButton>
            <OsButton className="h-[42px] rounded-[10px] px-4 text-[13.5px]" disabled={!canRun || rerun.isPending} loading={rerun.isPending} title={canRun ? `Run matching for ${formatDate(d.batch.businessDate)}` : 'Requires the reconciliation run permission'} onClick={() => rerun.mutate(d.batch.businessDate)}>
              Re-run match
            </OsButton>
            <OsButton tone="primary" className="h-[42px] rounded-[10px] px-4 text-[13.5px]" disabled={!canResolve || proposable.length === 0} title={openEx.length === 0 ? 'No open exceptions on this item' : proposable.length === 0 ? 'Every open exception already has a proposal waiting for a checker' : canResolve ? undefined : 'Requires the reconciliation resolve permission'} onClick={() => setResolveSet(proposable)}>
              Submit resolution
            </OsButton>
          </div>
          <p className="mt-3 text-[12.5px] leading-relaxed text-[#6d7a8f]">
            Source values are preserved. The counterparty&apos;s submitted values and Matanho&apos;s internal records are never edited from this screen; a resolution records a note of at least 10 characters with your name and the time. Cash and holdings breaks are closed in two steps: one person proposes, a different person confirms.
          </p>
        </div>

        {/* evidence */}
        {evidence && (
          <div className="overflow-hidden rounded-[12px] border border-[#dde4ed]">
            <DetailSection title={orphan ? 'Internal trade without a custodian record' : 'Counterparty vs Matanho internal book'} description={d.kind === 'DAY_END' ? 'Differences are highlighted. Internal figures are taken from current holdings (MVP simplification), not a historical snapshot.' : 'Fields that differ are highlighted. A matching trade reference alone is never enough to match.'}>
              {d.differences.length > 0 ? (
                <Comparison rows={d.differences} />
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  <SnapshotCard title="Counterparty (source)" data={d.source} empty="No custodian record has been received." />
                  <SnapshotCard title="Matanho internal book" data={d.internal} empty="No matching internal record." />
                </div>
              )}
              {d.kind === 'DAY_END' && typeof d.internal?.basis === 'string' && <p className="mt-2 text-[11px] leading-relaxed text-ink-3">{d.internal.basis}</p>}
            </DetailSection>

            <DetailSection title="Exceptions" description={d.exceptions.length ? 'Resolve each exception with a note. Cash and holdings breaks need a proposal and an independent confirmation. A resolved exception reopens if a later run detects the difference again.' : undefined}>
              {d.exceptions.length === 0 ? (
                <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                  <Check className="size-4 text-success" /> Every compared field agrees. Nothing to resolve.
                </p>
              ) : (
                <ul className="grid gap-2.5">
                  {d.exceptions.map((x) => (
                    <li key={x.id} className="rounded-[10px] border border-border bg-surface px-3.5 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[12.5px] font-semibold">{EXCEPTION_LABELS[x.type]}</span>
                            {x.status === 'OPEN' ? <StatusIndicator tone="warning">{x.proposal ? 'Open · proposal waiting' : 'Open'}</StatusIndicator> : <StatusIndicator tone="success">Resolved</StatusIndicator>}
                            {x.reopenCount > 0 && <StatusIndicator tone="danger">{`Reopened${x.reopenCount > 1 ? ` ×${x.reopenCount}` : ''}`}</StatusIndicator>}
                          </div>
                          <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{x.description}</p>
                          {(x.expected || x.actual) && (
                            <p className="num mt-1 text-[11.5px] text-muted-foreground">
                              Internal: <b className="font-semibold text-foreground">{x.expected ?? '—'}</b> · Counterparty: <b className="font-semibold text-foreground">{x.actual ?? '—'}</b>
                            </p>
                          )}
                        </div>
                        {x.status === 'OPEN' && canResolve && !x.proposal && (
                          <Button size="sm" variant="secondary" onClick={() => setResolveSet([x])}>
                            {x.requiresChecker ? 'Propose resolution…' : 'Resolve…'}
                          </Button>
                        )}
                      </div>
                      {x.status === 'OPEN' && x.reopenedAt && !x.proposal && <p className="mt-2 text-[11.5px] font-medium text-[#b32b43]">Reopened {formatDateTime(x.reopenedAt)}: a later run detected this difference again, so the earlier resolution no longer holds.</p>}
                      {x.status === 'OPEN' && x.proposal && <ProposalBox x={x} canResolve={canResolve} userId={userId} onDone={refresh} />}
                      {x.status === 'RESOLVED' && (
                        <div className="mt-2.5 rounded-md border border-border-soft bg-surface-2 px-3 py-2 text-[12px]">
                          <div className="text-ink-2">{x.resolutionNote}</div>
                          <div className="num mt-1 text-[11px] text-muted-foreground">
                            {x.proposal ? 'Proposed by ' : ''}
                            {x.proposal && <b className="font-semibold text-foreground">{x.proposal.proposedByName ?? 'unknown'}</b>}
                            {x.proposal ? ' · confirmed by ' : 'Resolved by '}
                            <b className="font-semibold text-foreground">{x.resolvedByName ?? 'unknown'}</b> · {formatDateTime(x.resolvedAt)}
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {d.openExceptions > 0 && !canResolve && <p className="mt-3 text-[11.5px] text-muted-foreground">You have read-only access. An operations officer must resolve open exceptions.</p>}
            </DetailSection>

            {d.submission && (
              <DetailSection title="Original custodian submission" description="Preserved as submitted; corrections create a new version.">
                <InfoList>
                  <InfoRow label="Reference" mono>
                    {d.submission.ref} (version {d.submission.version})
                  </InfoRow>
                  <InfoRow label="Custodian">{d.submission.custodian.name}</InfoRow>
                  <InfoRow label="Account">
                    {d.submission.account.accountNumber} · {d.submission.account.name}
                  </InfoRow>
                  <InfoRow label="Submitted by">
                    {d.submission.submittedByName ?? '—'} · {formatDateTime(d.submission.createdAt)}
                  </InfoRow>
                  {d.submission.correctionReason && <InfoRow label="Correction">{d.submission.correctionReason}</InfoRow>}
                  {d.submission.fileSha256 && (
                    <InfoRow label="File SHA-256" mono>
                      <span className="break-all text-[11.5px]">{d.submission.fileSha256}</span>
                    </InfoRow>
                  )}
                </InfoList>
                <div className="mt-3">
                  <Button asChild variant="secondary" size="sm">
                    <Link href={`/internal/operations/custodian?q=${encodeURIComponent(d.submission.ref)}`}>
                      <ExternalLink /> Open in custodian submissions
                    </Link>
                  </Button>
                </div>
              </DetailSection>
            )}

            {d.transaction && (
              <DetailSection title="Linked internal transaction" description="Read-only. Matched by reconciliation; each internal trade is consumed by at most one item.">
                <InfoList>
                  <InfoRow label="Transaction" mono>
                    {d.transaction.ref} · {d.transaction.tradeReference ?? 'no reference'}
                  </InfoRow>
                  <InfoRow label="Trade">
                    {d.transaction.side} {formatQuantity(d.transaction.quantity)} {d.transaction.ticker} @ {formatPrice(d.transaction.price)} {d.transaction.currency}
                  </InfoRow>
                  <InfoRow label="Trade date">{formatDate(d.transaction.tradeDate)}</InfoRow>
                  <InfoRow label="Settlement">{formatDate(d.transaction.settlementDate)}</InfoRow>
                  <InfoRow label="Broker">{d.transaction.broker ?? '—'}</InfoRow>
                </InfoList>
              </DetailSection>
            )}

            <DetailSection title="Notes and history">
              <ActivityTimeline items={d.timeline.map((t) => ({ id: t.id, title: t.title, body: t.body, at: t.at, actor: t.actor, tone: t.tone }))} empty="No activity has been recorded for this item yet." />
              {canResolve && (
                <div className="mt-4 border-t border-border-soft pt-3">
                  <label htmlFor="recon-note" className="mb-1.5 block text-[11.5px] font-semibold text-ink-2">
                    Add a note
                  </label>
                  <Textarea id="recon-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Visible in the item history. Does not change the status." />
                  <div className="mt-2 flex justify-end">
                    <Button size="sm" variant="secondary" disabled={note.trim().length < 3} loading={addNote.isPending} onClick={() => addNote.mutate()}>
                      Add note
                    </Button>
                  </div>
                </div>
              )}
            </DetailSection>

            <DetailSection title="How matching works">
              <ul className="grid gap-2 text-[12px] leading-relaxed text-ink-2">
                <li>A trade reference alone is not a match: quantity, price (±0.0001), currency and settlement date must also agree.</li>
                <li>Each internal trade is matched to one custodian record. Trades with no custodian record surface as internal-only items waiting for the source.</li>
                <li>Day-end cash and holdings value (±0.10%) and trade count are compared with current holdings, not a historical snapshot.</li>
                <li>Re-running is safe: items update in place and are never duplicated. Internal data is never changed.</li>
              </ul>
            </DetailSection>
          </div>
        )}
      </div>

      <ResolveDialog exceptions={resolveSet ?? []} open={resolveSet !== null} onClose={() => setResolveSet(null)} onDone={refresh} />
      <QueryDialog d={d} open={querying} onClose={() => setQuerying(false)} onDone={refresh} />

      {/* internal source record */}
      <Dialog open={internalOpen} onOpenChange={setInternalOpen}>
        <DialogContent title="Internal source record" description="Matanho's own record that this item is compared against. Read-only." size="lg">
          {d.transaction ? (
            <InfoList>
              <InfoRow label="Transaction" mono>
                {d.transaction.ref} · {d.transaction.tradeReference ?? 'no reference'}
              </InfoRow>
              <InfoRow label="Trade">
                {d.transaction.side} {formatQuantity(d.transaction.quantity)} {d.transaction.ticker} @ {formatPrice(d.transaction.price)} {d.transaction.currency}
              </InfoRow>
              <InfoRow label="Amount" mono>
                {formatNumber(d.transaction.amount, 2)} {d.transaction.currency}
              </InfoRow>
              <InfoRow label="Trade date">{formatDate(d.transaction.tradeDate)}</InfoRow>
              <InfoRow label="Settlement">{formatDate(d.transaction.settlementDate)}</InfoRow>
              <InfoRow label="Broker">{d.transaction.broker ?? '—'}</InfoRow>
              <InfoRow label="Status">{d.transaction.status}</InfoRow>
            </InfoList>
          ) : (
            <SnapshotCard title="Internal book snapshot" data={d.internal} empty="No internal record is linked to this item." />
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {d.transaction && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`/internal/activity?q=${encodeURIComponent(d.transaction.ref)}`}>
                  <ExternalLink /> Open in investment activity
                </Link>
              </Button>
            )}
            {d.portfolio && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`/internal/portfolios/${d.portfolio.id}`}>
                  <ExternalLink /> Open portfolio {d.portfolio.ref}
                </Link>
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* counterparty record */}
      <Dialog open={counterpartyOpen} onOpenChange={setCounterpartyOpen}>
        <DialogContent title="Counterparty record" description="Exactly as submitted by the counterparty. Source values are preserved." size="lg">
          {d.submission && (
            <>
              <InfoList>
                <InfoRow label="Reference" mono>
                  {d.submission.ref} (version {d.submission.version})
                </InfoRow>
                <InfoRow label="Custodian">{d.submission.custodian.name}</InfoRow>
                <InfoRow label="Account">
                  {d.submission.account.accountNumber} · {d.submission.account.name}
                </InfoRow>
                <InfoRow label="Submitted by">
                  {d.submission.submittedByName ?? '—'} · {formatDateTime(d.submission.createdAt)}
                </InfoRow>
                {d.submission.correctionReason && <InfoRow label="Correction">{d.submission.correctionReason}</InfoRow>}
              </InfoList>
              <div className="mt-4">
                <SnapshotCard title="Submitted values" data={d.submission.rawPayload} empty="No payload is stored for this submission." />
              </div>
              {d.submission.document && (
                <div className="mt-4">
                  <div className="mb-1.5 text-[11.5px] font-semibold text-ink-2">
                    Official day-end file · {d.submission.document.fileName} · {formatBytes(d.submission.document.sizeBytes)}
                  </div>
                  <DocumentPreviewPanel doc={{ id: d.submission.document.id, title: d.submission.document.title, mimeType: d.submission.document.mimeType, fileName: d.submission.document.fileName, version: d.submission.document.version }} height={340} />
                </div>
              )}
              <div className="mt-4">
                <Button asChild variant="secondary" size="sm">
                  <Link href={`/internal/operations/custodian?q=${encodeURIComponent(d.submission.ref)}`}>
                    <ExternalLink /> Open in custodian submissions
                  </Link>
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
