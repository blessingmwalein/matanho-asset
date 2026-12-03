import { NAV_FEE_BASIS_LABELS, formatDate } from '@nexus/shared';
import { Prisma, type PrismaClient } from '@prisma/client';
import { toISODate } from '../../common/decimal';
import type { StatementFeeLine, StatementFeePolicy, StatementFeeRun, StatementFeesSection } from '../investor-portal/statement-html';

/**
 * Fees and charges of a client statement (NX-014). Source of truth, decided by the client: the fee figures stored on RELEASED NAV runs
 * plus COMPLETED FEE transactions. Read-only: it reuses the NAV tables, it never changes them.
 *
 * DEFINITIONS (docs: packages/shared/src/schemas/nav.ts, NavAccrualView and NavBridge)
 *   released run      NavRun.status = 'RELEASED'. SUPERSEDED (replaced by a released correction), INVALIDATED, DRAFT and IN_REVIEW runs are never
 *                     used. Where several versions of a valuation date exist the HIGHEST RELEASED version is used (release supersedes the older ones,
 *                     so normally only one is RELEASED).
 *   window            a run covers fees from the day after its previous NAV date up to and including its valuation date; without a previous NAV
 *                     date the window has no start.
 *   periodAccrual     management fee accrued over the window = round2(previous official NAV x policy % / 100 x days / 365)  -> "management fee charged"
 *   feesPaid          COMPLETED FEE transactions with trade date inside the window (already out of cash)
 *   feesSettled       the part of feesPaid that settled the accrued management fee: min(FEE transactions whose notes say "management fee",
 *                     opening accrued fees + periodAccrual). It is NOT a second charge.
 *   other fees        feesPaid - feesSettled
 *   fees charged      periodAccrual + feesPaid - feesSettled  = minus the run's "fees and accruals" line of the NAV bridge
 *   accruedFees       opening accrued + periodAccrual - feesSettled: management fee accrued and not yet paid (a liability deducted from NAV)
 *   statement period  [periodStart, asOf]. A run belongs to the statement when its valuation date is inside the period; its figures are used in
 *                     full (never pro-rated: that would be an estimate) and its window is printed.
 *   since inception   every released run valued on or before the reporting date, plus COMPLETED FEE transactions of any date that no released
 *                     run's window covers.
 *   transaction fees  COMPLETED FEE transactions of the period that no released run's window covers: cash actually paid, listed line by line.
 * The performance fee is recorded on the policy but the NAV calculation neither accrues nor charges one, so it is always 0.00 here and the
 * statement says so.
 */

type FeeDb = Pick<PrismaClient, 'navRun' | 'navFeePolicy' | 'investmentTransaction'>;
type Dec = Prisma.Decimal;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const round2 = (v: Dec) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const money = (v: Dec) => round2(v).toFixed(2);
/** Grouped amount for the sentences of flags and notes: 10,300,000.00 */
const show = (v: Dec) => round2(v).toNumber().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DAY = 86_400_000;
const MANAGEMENT_FEE_NOTE = /management fee/i;

export interface FeeRunRow {
  ref: string;
  version: number;
  valuationDate: Date;
  currency: string;
  previousNav: Dec | null;
  previousNavDate: Date | null;
  openingAccruedFees: Dec;
  periodAccrual: Dec;
  feesPaid: Dec;
  feesSettled: Dec;
  accruedFees: Dec;
  feesAndAccruals: Dec;
  feePolicyId: string | null;
  releasedAt: Date | null;
}
export interface FeePolicyRow {
  id: string;
  version: number;
  status: string;
  managementFeePct: Dec;
  performanceFeePct: Dec;
  basis: string;
  effectiveFrom: Date;
  decidedAt: Date | null;
}
export interface FeeTxRow {
  ref: string;
  tradeDate: Date;
  amount: Dec;
  currency: string;
  notes: string | null;
}
export interface StatementFeesInput {
  portfolio: { ref: string; name: string; currency: string };
  periodStart: Date;
  asOf: Date;
  /** RELEASED runs with valuation date on or before `asOf` (any number of versions per date). */
  runs: FeeRunRow[];
  /** APPROVED and SUPERSEDED policies of the portfolio. */
  policies: FeePolicyRow[];
  /** COMPLETED FEE transactions with trade date on or before `asOf`. */
  transactions: FeeTxRow[];
}

/** Reads the three record sets and builds the section. `db` is the Prisma client or a transaction client. */
export async function collectStatementFees(db: FeeDb, portfolio: { id: string; ref: string; name: string; baseCurrency: string }, periodStart: Date, asOf: Date): Promise<StatementFeesSection> {
  const [runs, policies, transactions] = await Promise.all([
    db.navRun.findMany({
      where: { portfolioId: portfolio.id, status: 'RELEASED', valuationDate: { lte: asOf } },
      orderBy: [{ valuationDate: 'asc' }, { version: 'desc' }],
      select: { ref: true, version: true, valuationDate: true, currency: true, previousNav: true, previousNavDate: true, openingAccruedFees: true, periodAccrual: true, feesPaid: true, feesSettled: true, accruedFees: true, feesAndAccruals: true, feePolicyId: true, releasedAt: true },
    }),
    db.navFeePolicy.findMany({
      where: { portfolioId: portfolio.id, status: { in: ['APPROVED', 'SUPERSEDED'] } },
      orderBy: [{ effectiveFrom: 'asc' }, { version: 'asc' }],
      select: { id: true, version: true, status: true, managementFeePct: true, performanceFeePct: true, basis: true, effectiveFrom: true, decidedAt: true },
    }),
    db.investmentTransaction.findMany({
      where: { portfolioId: portfolio.id, type: 'FEE', status: 'COMPLETED', tradeDate: { lte: asOf } },
      orderBy: [{ tradeDate: 'asc' }, { ref: 'asc' }],
      select: { ref: true, tradeDate: true, amount: true, currency: true, notes: true },
    }),
  ]);
  return computeStatementFees({ portfolio: { ref: portfolio.ref, name: portfolio.name, currency: portfolio.baseCurrency }, periodStart, asOf, runs, policies, transactions });
}

const iso = (d: Date) => toISODate(d);
const inWindow = (t: Date, run: FeeRunRow) => t.getTime() <= run.valuationDate.getTime() && (!run.previousNavDate || t.getTime() > run.previousNavDate.getTime());
const coversFrom = (run: FeeRunRow) => (run.previousNavDate ? new Date(run.previousNavDate.getTime() + DAY) : null);

/** Pure: no database access. Exercised directly with constructed data when no released NAV run exists. */
export function computeStatementFees(input: StatementFeesInput): StatementFeesSection {
  const cur = input.portfolio.currency;
  const flags: string[] = [];
  const notes: string[] = [];

  // currency guard: never mix currencies (no FX source exists, nothing is converted)
  const foreignRuns = input.runs.filter((r) => r.currency !== cur);
  if (foreignRuns.length) flags.push(`${foreignRuns.length} released NAV run(s) are in a currency other than ${cur} and are excluded: ${foreignRuns.map((r) => r.ref).join(', ')}.`);
  const foreignTx = input.transactions.filter((t) => t.currency !== cur);
  if (foreignTx.length) flags.push(`${foreignTx.length} fee transaction(s) are booked in a currency other than ${cur} and are excluded from every total (nothing is converted): ${foreignTx.map((t) => `${t.ref} ${t.currency} ${show(t.amount)}`).join(', ')}.`);
  const txs = input.transactions.filter((t) => t.currency === cur);

  // one run per valuation date: the highest RELEASED version
  const byDate = new Map<string, FeeRunRow>();
  for (const r of input.runs.filter((x) => x.currency === cur)) {
    const key = iso(r.valuationDate);
    const cur0 = byDate.get(key);
    if (!cur0 || r.version > cur0.version) byDate.set(key, r);
  }
  const runsAll = [...byDate.values()].sort((a, b) => a.valuationDate.getTime() - b.valuationDate.getTime());
  const periodRuns = runsAll.filter((r) => r.valuationDate.getTime() >= input.periodStart.getTime() && r.valuationDate.getTime() <= input.asOf.getTime());

  // policies: the same rule the NAV service uses (approved or superseded, latest effective date on or before the date)
  const policyAt = (d: Date) => [...input.policies].filter((p) => p.effectiveFrom.getTime() <= d.getTime()).sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime() || b.version - a.version)[0] ?? null;
  const policyOfRun = (r: FeeRunRow) => (r.feePolicyId ? input.policies.find((p) => p.id === r.feePolicyId) : undefined) ?? policyAt(r.valuationDate);

  // per-run figures, exactly as stored
  const runViews: StatementFeeRun[] = [];
  const mgmtPaidByRun = new Map<string, Dec>();
  for (const r of periodRuns) {
    const policy = policyOfRun(r);
    const other = r.feesPaid.sub(r.feesSettled);
    const charged = r.periodAccrual.add(other);
    runViews.push({
      ref: r.ref,
      version: r.version,
      valuationDate: iso(r.valuationDate),
      coversFrom: coversFrom(r) ? iso(coversFrom(r)!) : null,
      releasedAt: r.releasedAt ? r.releasedAt.toISOString() : null,
      policyVersion: policy?.version ?? null,
      policyPct: policy ? policy.managementFeePct.toString() : null,
      managementFeeAccrued: money(r.periodAccrual),
      feesPaid: money(r.feesPaid),
      feesSettled: money(r.feesSettled),
      otherFees: money(other),
      totalCharged: money(charged),
      accruedFeesAtDate: money(r.accruedFees),
    });

    // integrity of what is stored (shown to the reviewer; the stored figure is still the one printed)
    const mgmtPaid = txs.filter((t) => inWindow(t.tradeDate, r) && MANAGEMENT_FEE_NOTE.test(t.notes ?? '')).reduce((a, t) => a.add(t.amount), D(0));
    mgmtPaidByRun.set(r.ref, mgmtPaid);
    const txInWindow = txs.filter((t) => inWindow(t.tradeDate, r)).reduce((a, t) => a.add(t.amount), D(0));
    if (!round2(txInWindow).eq(round2(r.feesPaid))) flags.push(`${r.ref}: the run records fees paid of ${cur} ${show(r.feesPaid)} but the fee transactions in its window total ${cur} ${show(txInWindow)}.`);
    if (!round2(r.openingAccruedFees.add(r.periodAccrual).sub(r.feesSettled)).eq(round2(r.accruedFees))) flags.push(`${r.ref}: accrued fees ${cur} ${show(r.accruedFees)} do not equal opening ${show(r.openingAccruedFees)} + accrual ${show(r.periodAccrual)} - settled ${show(r.feesSettled)}.`);
    if (policy && r.previousNav && r.previousNavDate) {
      const days = Math.round((r.valuationDate.getTime() - r.previousNavDate.getTime()) / DAY);
      const expected = round2(r.previousNav.mul(policy.managementFeePct).div(100).mul(days).div(365));
      if (expected.sub(r.periodAccrual).abs().gte('0.01')) {
        flags.push(`${r.ref}: the run records a management fee accrual of ${cur} ${show(r.periodAccrual)}; fee policy v${policy.version} (${policy.managementFeePct.toString()}% a year) on the previous NAV of ${cur} ${show(r.previousNav)} over ${days} day(s) gives ${cur} ${show(expected)}. The recorded figure is printed above; resolve the difference with Fund Accounting before this statement is approved.`);
      }
    }
  }

  const sum = (rows: Dec[]) => rows.reduce((a, x) => a.add(x), D(0));
  const accrued = sum(periodRuns.map((r) => r.periodAccrual));
  const paid = sum(periodRuns.map((r) => r.feesPaid));
  const settled = sum(periodRuns.map((r) => r.feesSettled));
  const otherInRuns = paid.sub(settled);
  const hasReleasedNav = periodRuns.length > 0;

  // fee transactions of the period that no released run of the period covers
  const inPeriod = (t: FeeTxRow) => t.tradeDate.getTime() >= input.periodStart.getTime() && t.tradeDate.getTime() <= input.asOf.getTime();
  const coveredByPeriodRun = (t: FeeTxRow) => periodRuns.some((r) => inWindow(t.tradeDate, r));
  const uncovered = txs.filter((t) => inPeriod(t) && !coveredByPeriodRun(t));
  const transactionFees = sum(uncovered.map((t) => t.amount));
  const totalPeriod = accrued.add(otherInRuns).add(transactionFees);

  // the list: every FEE transaction of the period plus those inside a period run's window (so the run's paid figure is traceable)
  const lines: StatementFeeLine[] = txs
    .filter((t) => inPeriod(t) || coveredByPeriodRun(t))
    .map((t) => {
      const run = periodRuns.find((r) => inWindow(t.tradeDate, r));
      const description = (t.notes ?? '').trim() || 'Fee';
      if (!run) return { date: iso(t.tradeDate), ref: t.ref, description, amount: money(t.amount), runRef: null, effect: 'TRANSACTION_ONLY' as const, effectNote: hasReleasedNav ? 'Not inside a released NAV run: cash paid, no accrual confirmed' : 'Fee transaction: no released NAV run covers it' };
      if (!MANAGEMENT_FEE_NOTE.test(t.notes ?? '')) return { date: iso(t.tradeDate), ref: t.ref, description, amount: money(t.amount), runRef: run.ref, effect: 'CHARGED' as const, effectNote: 'Charged as an other fee' };
      const mgmtPaid = mgmtPaidByRun.get(run.ref) ?? D(0);
      if (round2(mgmtPaid).lte(round2(run.feesSettled))) return { date: iso(t.tradeDate), ref: t.ref, description, amount: money(t.amount), runRef: run.ref, effect: 'SETTLES_ACCRUAL' as const, effectNote: 'Pays the accrued management fee (not charged twice)' };
      return { date: iso(t.tradeDate), ref: t.ref, description, amount: money(t.amount), runRef: run.ref, effect: 'PARTLY_SETTLES_ACCRUAL' as const, effectNote: `Management fee payments in the window total ${cur} ${show(mgmtPaid)}; ${cur} ${show(run.feesSettled)} settles the accrued fee and ${cur} ${show(mgmtPaid.sub(run.feesSettled))} is charged as an other fee` };
    });

  // since inception
  const accruedAll = sum(runsAll.map((r) => r.periodAccrual));
  const otherAll = sum(runsAll.map((r) => r.feesPaid.sub(r.feesSettled)));
  const uncoveredAll = txs.filter((t) => !runsAll.some((r) => inWindow(t.tradeDate, r)));
  const txOnlyAll = sum(uncoveredAll.map((t) => t.amount));
  const sinceTotal = accruedAll.add(otherAll).add(txOnlyAll);
  const sinceBasis = runsAll.length
    ? `${runsAll.length} released NAV run${runsAll.length === 1 ? '' : 's'} (${runsAll[0]!.ref}${runsAll.length > 1 ? ` to ${runsAll[runsAll.length - 1]!.ref}` : ''}) plus ${uncoveredAll.length} fee transaction${uncoveredAll.length === 1 ? '' : 's'} outside them (${cur} ${show(txOnlyAll)})`
    : `${uncoveredAll.length} fee transaction${uncoveredAll.length === 1 ? '' : 's'} (no released NAV run to date: accrued management fees are not confirmed)`;

  // last released NAV on or before the reporting date: accrued-and-unpaid management fee
  const lastRun = runsAll[runsAll.length - 1] ?? null;

  // policy in force: the policy of the last in-period run, else the policy in force at the reporting date
  const policy = periodRuns.length ? policyOfRun(periodRuns[periodRuns.length - 1]!) : policyAt(input.asOf);
  const policyView: StatementFeePolicy | null = policy
    ? {
        version: policy.version,
        status: policy.status,
        managementFeePct: policy.managementFeePct.toString(),
        performanceFeePct: policy.performanceFeePct.toString(),
        basisLabel: NAV_FEE_BASIS_LABELS[policy.basis as keyof typeof NAV_FEE_BASIS_LABELS] ?? policy.basis,
        effectiveFrom: iso(policy.effectiveFrom),
        approvedAt: policy.decidedAt ? policy.decidedAt.toISOString() : null,
      }
    : null;
  const distinctPolicies = new Set(runViews.map((r) => r.policyVersion).filter((v) => v !== null));
  if (distinctPolicies.size > 1) notes.push(`More than one fee policy version applied in the period (${[...distinctPolicies].map((v) => `v${v}`).join(', ')}); each NAV run above shows the version it used.`);

  // bridge reconciliation: minus the stored "fees and accruals" line of each run against what the same runs charged
  const bridgeAmount = sum(periodRuns.map((r) => r.feesAndAccruals));
  const chargedFromRuns = accrued.add(otherInRuns);
  const bridgeDiff = bridgeAmount.add(chargedFromRuns);
  const bridge = hasReleasedNav ? { amount: money(bridgeAmount), chargedFromRuns: money(chargedFromRuns), difference: money(bridgeDiff), reconciles: round2(bridgeDiff).isZero() } : null;
  if (bridge && !bridge.reconciles) flags.push(`The fees-and-accruals line of the NAV bridge (${cur} ${show(bridgeAmount)}) does not equal minus the fees charged from the same runs (${cur} ${show(chargedFromRuns)}); difference ${cur} ${show(bridgeDiff)}.`);

  // coverage notes (honest about what is NOT confirmed)
  if (hasReleasedNav) {
    const first = periodRuns[0]!;
    const from = coversFrom(first);
    if (from && from.getTime() > input.periodStart.getTime()) notes.push(`No released NAV covers ${formatDate(input.periodStart)} to ${formatDate(new Date(from.getTime() - DAY))}: only fee transactions in that interval are included.`);
    else if (from && from.getTime() < input.periodStart.getTime()) notes.push(`${first.ref} covers fees from ${formatDate(from)}, before the statement period start; its figures are shown in full, not pro-rated.`);
    const last = periodRuns[periodRuns.length - 1]!;
    if (last.valuationDate.getTime() < input.asOf.getTime()) notes.push(`Management fee accrued after ${formatDate(last.valuationDate)} up to ${formatDate(input.asOf)} is not yet confirmed by a released NAV run.`);
  }
  const perfPct = policy?.performanceFeePct ?? D(0);
  const performanceNote = perfPct.gt(0)
    ? `The fee policy records a performance fee of ${perfPct.toString()}%, but the NAV calculation does not accrue or charge one: none is included.`
    : policy
      ? 'No performance fee in the fee policy.'
      : 'No approved fee policy is on record, so no performance fee is recorded.';
  const policyNote = policyView ? null : hasReleasedNav ? 'No approved fee policy is on record for this portfolio: the NAV runs above accrued no management fee.' : 'No approved fee policy is on record for this portfolio.';
  notes.push(`Dates are calendar dates in Africa/Harare (CAT); amounts are in ${cur} and are not converted.`);

  return {
    portfolio: { ref: input.portfolio.ref, name: input.portfolio.name },
    currency: cur,
    periodStart: iso(input.periodStart),
    periodEnd: iso(input.asOf),
    hasReleasedNav,
    runs: runViews,
    runTotals: { managementFeeAccrued: money(accrued), feesPaid: money(paid), feesSettled: money(settled), totalCharged: money(accrued.add(otherInRuns)) },
    managementFee: hasReleasedNav ? money(accrued) : null,
    performanceFee: '0.00',
    performanceNote,
    otherFeesInRuns: money(otherInRuns),
    transactionFees: money(transactionFees),
    totalPeriod: money(totalPeriod),
    sinceInception: { total: money(sinceTotal), basis: sinceBasis },
    accruedUnpaid: hasReleasedNav && lastRun ? { amount: money(lastRun.accruedFees), asOf: iso(lastRun.valuationDate), runRef: lastRun.ref } : null,
    transactions: lines,
    policy: policyView,
    policyNote,
    bridge,
    flags,
    notes,
  };
}
