'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { LIMIT_STATUS_LABELS, P, formatDate, formatDateTime } from '@nexus/shared';
import { useCan, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/nx/layout';
import { ExportMenu } from '@/components/os/export-menu';
import { IndicativeTag, OsCard, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { LimitFormDialog } from './limit-form-dialog';
import { LimitRegisterSheet, NoteDialog, authoredBy, useLimitAction, type Decision, type LimitFocus } from './limit-register';
import { useLimits, type Limit } from './limits-data';
import { SECTION_IDS, jumpTo } from './posture-section';
import type { CaseRow, RiskOverview, Signal } from './types';
import { fmtX } from './types';

/* ═══ Source populations ═══════════════════════════════════════════════════════ */
export function SourcesCard({ d }: { d: RiskOverview }) {
  const s = d.sources;
  const cards: Array<{ code: string; title: string; sub: string; status: string; tone: 'green' | 'amber' | 'blue'; indicative?: boolean }> = [
    {
      code: 'POS',
      title: 'IBOR positions',
      sub: `${s.positions.count} position${s.positions.count === 1 ? '' : 's'}${s.positions.commitments ? ` + ${s.positions.commitments} fund NAV` : ''} · ${s.positions.asOf ? formatDate(s.positions.asOf) : 'no valuation'}`,
      status: s.positions.status,
      tone: s.positions.status === 'Current' ? 'green' : 'amber',
    },
    s.policy.indicative
      ? { code: 'LIM', title: 'Policy / mandate rules', sub: `Indicative constants · effective ${formatDate(s.policy.effective)}`, status: 'Indicative', tone: 'blue', indicative: true }
      : { code: 'LIM', title: 'Limit register', sub: `${s.policy.limits} active limit${s.policy.limits === 1 ? '' : 's'} · effective ${formatDate(s.policy.effective)}`, status: s.policy.status, tone: ['Current', 'Active', 'Enforced'].includes(s.policy.status) ? 'green' : 'amber' },
    {
      code: 'PX',
      title: 'Price / FX snapshot',
      sub: s.prices.latest ? `${s.prices.securities} securities · latest ${formatDate(s.prices.latest)}${s.prices.staleCount ? ` · ${s.prices.staleCount} stale` : ''}` : 'No priced holdings',
      status: s.prices.status,
      tone: s.prices.status === 'Current' ? 'green' : 'amber',
    },
    { code: 'MOD', title: 'Risk model set', sub: `${s.model.version} · sample sensitivities`, status: 'Indicative', tone: 'blue', indicative: true },
  ];
  const color = { green: 'text-success', amber: 'text-[#b36b00]', blue: 'text-[#2052dc]' } as const;
  const cov = d.sourceCoverage;
  return (
    <OsCard className="flex flex-col">
      <OsCardHeader eyebrow="Source populations" title="What risk is calculated from" description="Every population carries a source and as-of state. Imports are deferred in the MVP: positions come from the holdings table." />
      <div className="mt-4 grid flex-1 gap-3 border-t border-[#eceff4] px-[22px] py-5 sm:grid-cols-2">
        {cards.map((c) => (
          <div key={c.code} className="flex min-h-[120px] flex-col justify-between rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] p-4">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-[#e8efff] text-[11.5px] font-extrabold tracking-wide text-[#2052dc]">{c.code}</span>
              <div className="min-w-0">
                <div className="text-[14px] font-extrabold leading-tight">{c.title}</div>
                <div className="mt-1 text-[12.5px] leading-snug text-[#6d7a8f]">{c.sub}</div>
              </div>
            </div>
            <div className={cn('mt-3 text-right text-[13px] font-extrabold', color[c.tone])}>{c.status}</div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3 border-t border-[#eceff4] px-[22px] py-4">
        <div>
          <div className="os-label text-[11px]">Source coverage</div>
          <div className="num mt-1.5 text-[14px] font-extrabold">
            {cov.current} / {cov.total} current
          </div>
          <div className="text-[12px] text-[#6d7a8f]">{cov.indicative} indicative</div>
        </div>
        <div>
          <div className="os-label text-[11px]">Position cut-off</div>
          <div className="num mt-1.5 text-[14px] font-extrabold">{s.positions.updatedAt ? formatDateTime(s.positions.updatedAt) : '—'}</div>
        </div>
        <div>
          <div className="os-label text-[11px]">Model version</div>
          <div className="num mt-1.5 text-[14px] font-extrabold">{s.model.version}</div>
        </div>
      </div>
    </OsCard>
  );
}

/* ═══ Effective limit book ═════════════════════════════════════════════════════ */
const STATE_CHIP = { within: { tone: 'green', label: 'Within' }, tight: { tone: 'amber', label: 'Tight' }, breach: { tone: 'red', label: 'Breach' } } as const;
const unitFmt = (n: number, unit: '%' | 'x') => (unit === 'x' ? fmtX(n) : `${n.toFixed(1)}%`);

/** Which limits in the register belong to a row of the limit book (by metric; the register is filtered to them). */
const FOCUS: Record<string, LimitFocus> = {
  'single-issuer': { metric: 'SINGLE_ISSUER' },
  equities: { metric: 'ASSET_CLASS_MAX', assetClass: 'EQUITY' },
  usd: { metric: 'USD_EXPOSURE' },
  illiquid: { metric: 'ILLIQUID' },
  liquidity: { metric: 'LIQUIDITY_COVER_MIN' },
};

/** A reason a primary action is unavailable, shown as text (not only a tooltip). */
function Reason({ children }: { children: React.ReactNode }) {
  return <span className="max-w-[15rem] text-right text-[11.5px] leading-snug text-[#8c5a0b]">{children}</span>;
}

export function LimitBookCard({ d }: { d: RiskOverview }) {
  const can = useCan();
  const session = useSession();
  const me = session.data?.id;
  const canRead = can(P.LIMITS_READ);
  const canManage = can(P.LIMITS_MANAGE);
  const canApprove = can(P.LIMITS_APPROVE);
  const rows = d.limitBook.rows;
  const indicative = !!d.limitBook.indicative;
  const [register, setRegister] = React.useState<{ open: boolean; focus: LimitFocus | null }>({ open: false, focus: null });
  const [draft, setDraft] = React.useState(false);
  const [amendId, setAmendId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState<Limit | null>(null);
  const [decision, setDecision] = React.useState<Decision | null>(null);
  const act = useLimitAction(() => setDecision(null));
  const limitsQuery = useLimits(canRead && !indicative);
  const all = limitsQuery.data ?? [];
  const byId = React.useMemo(() => new Map(all.map((l) => [l.id, l])), [all]);
  // a limit can have at most one revision in progress: Propose change is unavailable on the version it would revise
  const revisionOf = React.useMemo(() => new Map(all.filter((x) => x.supersedesId && (x.status === 'DRAFT' || x.status === 'PENDING_APPROVAL')).map((x) => [x.supersedesId as string, x])), [all]);
  const amendLimit = amendId ? (byId.get(amendId) ?? null) : null;

  // ?limit=<ref> (or ?limit=all) from the heatmap cell drill-through: open the limit register on that limit
  const router = useRouter();
  const pathname = usePathname();
  const limitParam = useSearchParams().get('limit');
  const sessionReady = !!session.data;
  React.useEffect(() => {
    if (!limitParam || !sessionReady) return;
    if (canRead) {
      setRegister({ open: true, focus: limitParam === 'all' ? null : { ref: limitParam } });
      jumpTo(SECTION_IDS.limits);
    } else {
      toast.info('Opening the limit register needs the limits.read permission, which your role does not hold.');
    }
    router.replace(pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [limitParam, sessionReady]);

  const openRegister = (focus: LimitFocus | null) => setRegister({ open: true, focus });
  const roleLine =
    canManage && canApprove
      ? 'Your role can propose, submit and approve limit changes, but never approve a change you authored or submitted.'
      : canManage
        ? 'Your role can propose and submit limit changes; a different role with limits.approve approves them.'
        : canApprove
          ? 'Your role approves or rejects revisions it did not author or submit.'
          : 'Your role can view limits but not change them.';

  return (
    <OsCard id={SECTION_IDS.limits} className="scroll-mt-24 overflow-hidden">
      <OsCardHeader
        eyebrow="Mandate & house limits"
        title="Effective limit book"
        description={
          indicative
            ? 'Current usage is calculated from holdings. Stress, thresholds and actions are indicative policy constants, not enforced rules.'
            : 'Current usage is calculated from holdings against the approved limit book. Thresholds and actions change only through a proposed revision and independent approval. The stress column is an indicative multiple.'
        }
        actions={
          <>
            {indicative && <IndicativeTag label="Indicative limits" />}
            <ExportMenu dataset="limit-book" label="Export limit book" />
            {canRead && (
              <Button variant="osSecondary" className="h-[44px] rounded-[12px] px-[18px] text-[14px] font-bold" onClick={() => openRegister(null)}>
                Limit register
              </Button>
            )}
            {canManage && (
              <Button variant="osSecondary" className="h-[44px] rounded-[12px] px-[18px] text-[14px] font-bold" onClick={() => setDraft(true)}>
                + Draft limit
              </Button>
            )}
          </>
        }
      />
      {!indicative && (
        <section aria-label="How limits change" className="mt-4 border-t border-[#eceff4] bg-[#f7f9fd] px-[22px] py-3.5 text-[13px] leading-relaxed text-[#2b3f6b]">
          <div className="text-[13px] font-extrabold">How limits change</div>
          <ol className="mt-1.5 grid list-none gap-x-6 gap-y-1.5 sm:grid-cols-2 xl:grid-cols-4">
            <li>
              <b>1. Propose.</b> A limit in force is never edited in place. <i>Propose change</i> saves a revision as a draft; a draft can be edited directly until it is submitted.
            </li>
            <li>
              <b>2. Submit.</b> The author submits the revision for approval (or saves and submits in one step).
            </li>
            <li>
              <b>3. Independent decision.</b> Someone with limits.approve who neither authored nor submitted it approves or rejects it, here or in the register.
            </li>
            <li>
              <b>4. In force.</b> On approval the revision becomes the version in force and the old version is retired; until then the current version keeps applying. Every step is audited.
            </li>
          </ol>
          <p className="mt-2 text-[12.5px] text-[#4a5a7d]">{roleLine}</p>
        </section>
      )}
      <div className="overflow-x-auto border-t border-[#eceff4]">
        <table className="w-full min-w-[920px] border-collapse text-[13.5px]">
          <thead>
            <tr className="bg-[#fbfcfe] text-left">
              {['Limit', 'Current', 'Stress (indicative)', 'Threshold', 'Headroom', 'Action', 'State', ''].map((h, i) => (
                <th key={i} className="h-[46px] px-4 text-[12px] font-bold uppercase tracking-[0.08em] text-[#4a5568] first:pl-[22px]">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const st = STATE_CHIP[r.state];
              const fill = Math.min(100, r.direction === 'max' ? r.utilisationPct : Math.min(100, (r.threshold / Math.max(r.current, 0.01)) * 100));
              const bar = r.state === 'breach' ? '#e24c63' : r.state === 'tight' ? '#e49719' : '#2864ff';
              const focus = FOCUS[r.key] ?? null;
              const lim = r.limitId ? byId.get(r.limitId) : undefined;
              const rev = lim ? revisionOf.get(lim.id) : undefined;
              const why = lim && r.status === 'PENDING_APPROVAL' ? authoredBy(lim, me) : null;
              return (
                <tr key={r.key} className="border-t border-[#eceff2] transition-colors hover:bg-[#fafbfe]">
                  <td className="px-4 py-4 pl-[22px]">
                    <Link href={r.href} className="font-extrabold hover:text-[#245cff] hover:underline">
                      {r.label}
                    </Link>
                    <span className="ml-2 text-[#5a677c]">{r.scope}</span>
                    {r.ref && (
                      <span className="num ml-2 text-[12px] text-[#8b97a9]">
                        {r.ref}
                        {r.version ? ` · v${r.version}` : ''}
                      </span>
                    )}
                    {r.status && r.status !== 'ACTIVE' && (
                      <StatusChip tone={r.status === 'PENDING_APPROVAL' ? 'amber' : 'grey'} className="ml-2 h-[22px] px-2 text-[11.5px]">
                        {LIMIT_STATUS_LABELS[r.status]}
                      </StatusChip>
                    )}
                    {rev && (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          onClick={() => openRegister({ ref: rev.ref })}
                          title={`Open ${rev.ref} in the limit register`}
                          className={cn('inline-flex h-[24px] items-center gap-1 rounded-[7px] border px-2 text-[11.5px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-primary/40', rev.status === 'PENDING_APPROVAL' ? 'border-[#e0c397] bg-[#fffaf0] text-[#8c5a0b] hover:bg-[#fff3dc]' : 'border-[#c9d9ff] bg-[#eef3ff] text-[#2052dc] hover:bg-[#e3ebff]')}
                        >
                          Revision {rev.ref} {rev.status === 'PENDING_APPROVAL' ? 'awaiting approval' : 'in draft'} →
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="w-[230px] px-4 py-4">
                    <div className="num text-[13px] font-semibold">{unitFmt(r.current, r.unit)}</div>
                    <div className="mt-1.5 h-[6px] w-[190px] overflow-hidden rounded-full bg-[#e8ecf3]">
                      <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.max(2, fill)}%`, background: bar }} />
                    </div>
                  </td>
                  <td className="num px-4 py-4">{unitFmt(r.stress, r.unit)}</td>
                  <td className="num px-4 py-4">{r.direction === 'min' ? `≥ ${unitFmt(r.threshold, r.unit)}` : `≤ ${unitFmt(r.threshold, r.unit)}`}</td>
                  <td className={cn('num px-4 py-4', r.headroom < 0 && 'font-bold text-danger')}>{r.unit === 'x' ? `${r.headroom < 0 ? '−' : ''}${Math.abs(r.headroom).toFixed(2)}×` : `${r.headroom < 0 ? '−' : ''}${Math.abs(r.headroom).toFixed(1)}%`}</td>
                  <td className="px-4 py-4">{r.action}</td>
                  <td className="px-4 py-4">
                    <StatusChip tone={st.tone}>{st.label}</StatusChip>
                  </td>
                  <td className="px-4 py-4 pr-[22px]">
                    {canRead && (
                      <div className="flex flex-col items-end gap-1.5">
                        {indicative || !lim ? (
                          <Button variant="osSecondary" size="sm" className="h-[38px] rounded-[10px] px-4 text-[13.5px] font-bold" onClick={() => openRegister(focus)}>
                            View
                          </Button>
                        ) : r.status === 'PENDING_APPROVAL' ? (
                          <>
                            <div className="flex gap-1.5">
                              {canApprove && (
                                <>
                                  <Button variant="osPrimary" size="sm" className="h-[38px] rounded-[10px] px-4 text-[13.5px] font-bold" disabled={!!why} title={why ?? `Approve ${lim.ref}: it becomes the version in force`} onClick={() => setDecision({ kind: 'approve', limit: lim })}>
                                    Approve
                                  </Button>
                                  <Button variant="osSecondary" size="sm" className="h-[38px] rounded-[10px] px-4 text-[13.5px] font-bold" title={`Reject ${lim.ref} and return it to its author`} onClick={() => setDecision({ kind: 'reject', limit: lim })}>
                                    Reject
                                  </Button>
                                </>
                              )}
                              <Button variant="osSecondary" size="sm" className="h-[38px] rounded-[10px] px-4 text-[13.5px] font-bold" onClick={() => openRegister({ ref: lim.ref })}>
                                View
                              </Button>
                            </div>
                            {canApprove ? why && <Reason>{why}</Reason> : <Reason>Waiting for an approver: approving needs the limits.approve permission.</Reason>}
                          </>
                        ) : (
                          <>
                            <div className="flex gap-1.5">
                              {rev?.status === 'DRAFT' && canManage && (
                                <Button variant="osSecondary" size="sm" className="h-[38px] rounded-[10px] px-4 text-[13.5px] font-bold" title={`Edit the draft revision ${rev.ref} directly`} onClick={() => setEditDraft(rev)}>
                                  Edit draft
                                </Button>
                              )}
                              {!canManage && (
                                <Button variant="osSecondary" size="sm" className="h-[38px] rounded-[10px] px-4 text-[13.5px] font-bold" onClick={() => openRegister({ ref: lim.ref })}>
                                  View
                                </Button>
                              )}
                              <Button
                                variant="osSecondary"
                                size="sm"
                                className="h-[38px] rounded-[10px] px-4 text-[13.5px] font-bold"
                                disabled={limitsQuery.isLoading || !canManage || !!rev}
                                loading={limitsQuery.isLoading}
                                title={!canManage ? 'Proposing a change needs the limits.manage permission' : rev ? `Revision ${rev.ref} is already open` : 'Propose a change: saved as a revision that an independent approver must approve'}
                                onClick={() => setAmendId(lim.id)}
                              >
                                Propose change
                              </Button>
                            </div>
                            {!canManage ? <Reason>Proposing a change needs the limits.manage permission.</Reason> : rev ? <Reason>Revision {rev.ref} is already open: finish or decide it first.</Reason> : null}
                          </>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] text-[#6d7a8f]">
        {d.limitBook.note} Single issuer excludes cash, sovereign fixed income and ETFs.
        {!indicative && ' Pre-trade checks in the order ticket are not live yet, so limits are measured and reported but do not stop a trade.'}
      </p>

      <LimitRegisterSheet open={register.open} onOpenChange={(o) => setRegister((r) => ({ ...r, open: o }))} focus={register.focus} onClearFocus={() => setRegister((r) => ({ ...r, focus: null }))} />
      <LimitFormDialog open={draft} onOpenChange={setDraft} mode="create" onSaved={() => openRegister(null)} />
      <LimitFormDialog open={!!amendLimit} onOpenChange={(o) => !o && setAmendId(null)} mode="revise" limit={amendLimit} onSaved={() => setAmendId(null)} />
      <LimitFormDialog open={!!editDraft} onOpenChange={(o) => !o && setEditDraft(null)} mode="edit" limit={editDraft} onSaved={() => setEditDraft(null)} />
      <NoteDialog decision={decision} onClose={() => setDecision(null)} act={act} />
    </OsCard>
  );
}

/* ═══ Early warning + compliance cases ═════════════════════════════════════════ */
const SIGNAL_TONE = { red: 'text-danger', amber: 'text-[#b36b00]', blue: 'text-[#2052dc]' } as const;

function Row({ title, sub, badge, href, badgeClass, indicative }: { title: string; sub: string; badge: string; href: string; badgeClass?: string; indicative?: boolean }) {
  return (
    <li>
      <Link href={href} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-[22px] py-3.5 transition-colors hover:bg-[#fafbfe]">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2 text-[14px] font-extrabold leading-snug">
            {title}
            {indicative && <IndicativeTag className="h-[18px] px-1.5 text-[9.5px]" />}
          </span>
          <span className="mt-0.5 block text-[13px] leading-snug text-[#6d7a8f]">{sub}</span>
        </span>
        <b className={cn('num whitespace-nowrap text-[14px] font-extrabold', badgeClass)}>{badge}</b>
      </Link>
    </li>
  );
}

export function SignalsCard({ signals }: { signals: Signal[] }) {
  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader eyebrow="Early warning" title="Signals requiring action" />
      <ul className="mt-4 divide-y divide-[#eceff4] border-t border-[#eceff4]">
        {signals.length === 0 ? (
          <li>
            <EmptyState title="No signals" description="No limit is near its threshold, no capital call is due, prices are current and there are no open reconciliation exceptions." className="py-10" />
          </li>
        ) : (
          signals.map((s) => <Row key={s.id} title={s.title} sub={s.sub} badge={s.badge} href={s.href} badgeClass={SIGNAL_TONE[s.tone]} indicative={s.indicative} />)
        )}
      </ul>
    </OsCard>
  );
}

export function CasesCard({ cases, total, canManage, onNew, onOpenAll }: { cases: CaseRow[]; total: number; canManage: boolean; onNew: () => void; onOpenAll?: () => void }) {
  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader
        eyebrow="Compliance cases"
        title="Human decision queue"
        link={onOpenAll ? { label: 'All cases', onClick: onOpenAll } : undefined}
        actions={
          canManage ? (
            <Button variant="osSecondary" className="h-[44px] rounded-[12px] px-[18px] text-[14px] font-bold" onClick={onNew}>
              + Case
            </Button>
          ) : undefined
        }
      />
      <ul className="mt-4 divide-y divide-[#eceff4] border-t border-[#eceff4]">
        {cases.length === 0 ? (
          <li>
            <EmptyState title="No open cases" description="No compliance cases, applications with risk flags, KYC reviews or reconciliation exceptions are waiting." className="py-10" />
          </li>
        ) : (
          cases.map((c) => <Row key={c.id} title={c.title} sub={c.sub} badge={c.badge} href={c.href} />)
        )}
      </ul>
      {total > cases.length && <div className="border-t border-[#eceff4] px-[22px] py-3 text-[12.5px] text-[#6d7a8f]">Showing {cases.length} of {total} open items.</div>}
    </OsCard>
  );
}
