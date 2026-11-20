import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { D, sum, toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CorporateActionsService } from '../operations/corporate-actions.service';
import { OPEN_TASK } from '../operations/task-generator.service';
import { SettlementsService } from '../operations/settlements.service';
import { indicative, seeded } from './sample-data';

type RunState = 'due' | 'blocked' | 'scheduled';
type Area = 'Settlement' | 'Cash' | 'Valuation' | 'Reporting' | 'Onboarding' | 'Corporate actions' | 'Operations';

export interface RunbookItem {
  id: string;
  /** ISO timestamp the task is ordered by (when the underlying work arrived, or its due cut-off) */
  at: string;
  area: Area;
  title: string;
  detail: string;
  state: RunState;
  href: string;
  ref: string | null;
}

const EXCEPTION_LABELS: Record<string, string> = {
  NO_INTERNAL_MATCH: 'no internal match',
  NO_CUSTODIAN_RECORD: 'no custodian record',
  PROBABLE_MATCH: 'probable match',
  QUANTITY_DIFFERENCE: 'quantity difference',
  PRICE_DIFFERENCE: 'price difference',
  CURRENCY_DIFFERENCE: 'currency difference',
  SETTLEMENT_DATE_DIFFERENCE: 'settlement date difference',
  CASH_DIFFERENCE: 'cash difference',
  HOLDINGS_VALUE_DIFFERENCE: 'holdings value difference',
  TRADE_COUNT_DIFFERENCE: 'trade count difference',
};

const OWNER: Record<Area, string> = {
  Settlement: 'Operations Officer',
  Cash: 'Asset Manager',
  Valuation: 'Operations Officer',
  Reporting: 'Compliance Reviewer',
  Onboarding: 'Compliance Reviewer',
  'Corporate actions': 'Operations Officer',
  Operations: 'Operations Officer',
};

const LIVE_ITEM: Prisma.ReconciliationItemWhereInput = {
  AND: [{ OR: [{ executionId: null }, { execution: { isCurrent: true } }] }, { OR: [{ dayEndId: null }, { dayEnd: { isCurrent: true } }] }],
};

const DAY = 24 * 3600 * 1000;
const money0 = (v: Prisma.Decimal.Value) => D(v).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toFixed(0);

/** Africa/Harare (CAT) is UTC+2 all year (no daylight saving). */
const CAT_OFFSET = 2 * 3600 * 1000;
const HOUR = 3600 * 1000;

/**
 * Insights: Operations Control. Everything here is computed from stored records: the runbook, KPIs, close dependencies, settlement exposure
 * (Settlement rows), the corporate-actions tile (CorporateAction rows), the workload profile (task timestamps and audit events by hour in
 * Africa/Harare) and the cash chart (capital events, unsettled settlements, forecast fees). The ONLY indicative block left is accounting
 * readiness: there is no accounting module behind it.
 */
@Injectable()
export class OperationsInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly settlements: SettlementsService,
    private readonly corporateActions: CorporateActionsService,
  ) {}

  async operations() {
    const today = todayUtc();
    const todayISO = toISODate(today);
    const horizon = new Date(today.getTime() + 14 * DAY);
    const lookback = new Date(today.getTime() - 14 * DAY);

    const [execPending, dayPending, openExceptions, packsToReview, capitalEvents, draftReports, applications, periods, reconGrouped, execNotStarted, dayNotStarted, packStatuses] = await Promise.all([
      this.prisma.custodianExecution.findMany({
        where: { isCurrent: true, reconStatus: 'NOT_STARTED' },
        select: { createdAt: true, custodianAccount: { select: { custodianOrgId: true, custodianOrg: { select: { name: true } } } } },
        take: 300,
      }),
      this.prisma.custodianDayEndSubmission.findMany({
        where: { isCurrent: true, reconStatus: 'NOT_STARTED' },
        select: { createdAt: true, custodianAccount: { select: { custodianOrgId: true, custodianOrg: { select: { name: true } } } } },
        take: 300,
      }),
      this.prisma.reconciliationException.findMany({
        where: { status: 'OPEN', item: LIVE_ITEM },
        orderBy: { createdAt: 'asc' },
        select: { id: true, type: true, createdAt: true, item: { select: { id: true, tradeReference: true, ticker: true, kind: true, batch: { select: { ref: true } } } } },
        take: 300,
      }),
      this.prisma.companyReportingSubmission.findMany({
        where: { status: { in: ['SUBMITTED', 'RESUBMITTED'] } },
        orderBy: { submittedAt: 'asc' },
        select: { id: true, ref: true, submittedAt: true, createdAt: true, company: { select: { name: true } }, period: { select: { label: true } } },
        take: 100,
      }),
      this.prisma.capitalCall.findMany({
        where: { status: { in: ['ISSUED', 'OVERDUE'] }, OR: [{ dueDate: null }, { dueDate: { lte: horizon } }] },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, ref: true, kind: true, amount: true, dueDate: true, issueDate: true, status: true, commitment: { select: { fund: { select: { name: true, currency: true } } } } },
        take: 100,
      }),
      this.prisma.document.findMany({
        where: { category: { in: ['STATEMENT', 'INVESTOR_REPORT'] }, status: { in: ['DRAFT', 'UNDER_REVIEW'] } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, ref: true, title: true, status: true, createdAt: true },
        take: 50,
      }),
      this.prisma.investorApplication.findMany({
        where: { status: { in: ['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW'] } },
        orderBy: { submittedAt: 'asc' },
        select: { id: true, reference: true, legalName: true, status: true, submittedAt: true, createdAt: true },
        take: 50,
      }),
      this.prisma.reportingPeriod.findMany({
        where: { status: 'OPEN', dueDate: { gte: lookback, lte: horizon } },
        orderBy: { dueDate: 'asc' },
        select: { id: true, label: true, dueDate: true, company: { select: { name: true } } },
        take: 100,
      }),
      this.prisma.reconciliationItem.groupBy({ by: ['status'], where: LIVE_ITEM, _count: { _all: true } }),
      this.prisma.custodianExecution.count({ where: { isCurrent: true, reconStatus: 'NOT_STARTED' } }),
      this.prisma.custodianDayEndSubmission.count({ where: { isCurrent: true, reconStatus: 'NOT_STARTED' } }),
      this.prisma.companyReportingSubmission.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);

    // 00:00 CAT today, as an instant
    const dayStart = new Date(Math.floor((Date.now() + CAT_OFFSET) / (24 * HOUR)) * 24 * HOUR - CAT_OFFSET);
    const [exposure, caTile, failedSettlements, brokerLegs, feeItems, manualTasks, workloadTasks, staffEvents, payableActions] = await Promise.all([
      this.settlements.exposure(),
      this.corporateActions.tile(),
      this.prisma.settlement.findMany({
        where: { OR: [{ status: 'FAILED' }, { status: { in: ['PENDING', 'INSTRUCTED'] }, settlementDate: { lt: today } }] },
        orderBy: { settlementDate: 'asc' },
        take: 5,
        select: { id: true, status: true, settlementDate: true, amount: true, currency: true, side: true, createdAt: true, portfolio: { select: { ref: true } }, transaction: { select: { ref: true, security: { select: { ticker: true } } } } },
      }),
      this.prisma.settlement.findMany({ where: { status: { not: 'SETTLED' }, currency: 'USD', settlementDate: { lte: horizon } }, select: { side: true, amount: true } }),
      this.prisma.cashflowForecastItem.findMany({ where: { kind: 'FEE', scenario: 'BASE', status: 'FORECAST', currency: 'USD', expectedDate: { gte: today, lte: horizon } }, select: { amount: true, probability: true } }),
      this.prisma.operationsTask.findMany({
        where: { sourceKey: null, status: { in: OPEN_TASK }, OR: [{ status: 'BLOCKED' }, { dueAt: { lte: new Date(today.getTime() + 2 * DAY) } }] },
        orderBy: { dueAt: 'asc' },
        take: 8,
        select: { ref: true, id: true, title: true, status: true, dueAt: true, createdAt: true },
      }),
      this.prisma.operationsTask.findMany({
        where: { OR: [{ status: { in: OPEN_TASK } }, { completedAt: { gte: dayStart } }, { status: 'CANCELLED', updatedAt: { gte: dayStart } }] },
        select: { createdAt: true, completedAt: true, status: true, updatedAt: true },
      }),
      this.prisma.auditEvent.findMany({ where: { createdAt: { gte: dayStart }, actorId: { not: null } }, select: { createdAt: true }, take: 5000 }),
      this.prisma.corporateAction.findMany({ where: { status: 'ANNOUNCED', type: 'DIVIDEND', payDate: { lte: today } }, orderBy: { payDate: 'asc' }, take: 5, select: { id: true, ref: true, payDate: true, security: { select: { ticker: true } } } }),
    ]);

    /* ── runbook (all items are real records) ─────────────────────────────── */
    const runbook: RunbookItem[] = [];

    const byCustodian = new Map<string, { name: string; count: number; oldest: Date }>();
    for (const r of [...execPending, ...dayPending]) {
      const key = r.custodianAccount.custodianOrgId;
      const cur = byCustodian.get(key);
      if (!cur) byCustodian.set(key, { name: r.custodianAccount.custodianOrg.name, count: 1, oldest: r.createdAt });
      else {
        cur.count += 1;
        if (r.createdAt < cur.oldest) cur.oldest = r.createdAt;
      }
    }
    for (const [key, c] of byCustodian) {
      runbook.push({
        id: `sub-${key}`,
        at: c.oldest.toISOString(),
        area: 'Settlement',
        title: `Settlement · Match ${c.count} custodian submission${c.count === 1 ? '' : 's'} from ${c.name}`,
        detail: `Reconciliations dependency · owner ${OWNER.Settlement}`,
        state: 'due',
        href: '/internal/operations/reconciliation',
        ref: null,
      });
    }

    for (const x of openExceptions.slice(0, 6)) {
      const what = x.item.tradeReference ?? x.item.ticker ?? x.item.batch.ref;
      runbook.push({
        id: `exc-${x.id}`,
        at: x.createdAt.toISOString(),
        area: 'Settlement',
        title: `Settlement · Resolve ${EXCEPTION_LABELS[x.type] ?? x.type}: ${what}`,
        detail: `Blocks reconciliation close · owner ${OWNER.Settlement}`,
        state: 'blocked',
        href: `/internal/operations/reconciliation?item=${x.item.id}`,
        ref: x.item.tradeReference,
      });
    }

    for (const p of packsToReview.slice(0, 5)) {
      runbook.push({
        id: `pack-${p.id}`,
        at: (p.submittedAt ?? p.createdAt).toISOString(),
        area: 'Valuation',
        title: `Valuation · Review ${p.company.name} ${p.period.label} reporting pack`,
        detail: `Company reporting awaiting review · owner ${OWNER.Valuation}`,
        state: 'due',
        href: `/internal/companies/submissions/${p.id}`,
        ref: p.ref,
      });
    }

    for (const c of capitalEvents) {
      const due = c.dueDate ?? c.issueDate;
      const overdue = c.status === 'OVERDUE' || (c.dueDate != null && c.dueDate < today);
      const soon = due.getTime() - today.getTime() <= 2 * DAY;
      runbook.push({
        id: `cap-${c.id}`,
        at: new Date(due.getTime() + 15 * 3600 * 1000).toISOString(), // 17:00 CAT cut-off on the due date
        area: 'Cash',
        title: `Cash · ${c.commitment.fund.name} ${c.kind === 'CALL' ? 'capital call' : 'distribution'} ${c.ref}`,
        detail: `${c.commitment.fund.currency} ${money0(c.amount)} due ${toISODate(due)} · owner ${OWNER.Cash}`,
        state: overdue ? 'blocked' : soon ? 'due' : 'scheduled',
        href: '/internal/portfolios',
        ref: c.ref,
      });
    }

    for (const d of draftReports.slice(0, 5)) {
      runbook.push({
        id: `doc-${d.id}`,
        at: d.createdAt.toISOString(),
        area: 'Reporting',
        title: `Reporting · Approve ${d.title}`,
        detail: `Independent approver required (maker-checker) · owner ${OWNER.Reporting}`,
        state: 'scheduled',
        href: `/internal/documents?doc=${d.id}`,
        ref: d.ref,
      });
    }

    for (const a of applications.slice(0, 5)) {
      runbook.push({
        id: `app-${a.id}`,
        at: (a.submittedAt ?? a.createdAt).toISOString(),
        area: 'Onboarding',
        title: `Onboarding · Review ${a.legalName ?? a.reference}`,
        detail: `Application ${a.reference} awaiting review · owner ${OWNER.Onboarding}`,
        state: a.status === 'UNDER_REVIEW' ? 'scheduled' : 'due',
        href: `/internal/onboarding/${a.id}`,
        ref: a.reference,
      });
    }
    for (const s of failedSettlements) {
      const failed = s.status === 'FAILED';
      runbook.push({
        id: `stl-${s.id}`,
        at: new Date(s.settlementDate.getTime() + 15 * HOUR).toISOString(), // 17:00 CAT cut-off on the settlement date
        area: 'Settlement',
        title: `Settlement · ${failed ? 'Failed' : 'Overdue'} ${s.transaction.security?.ticker ?? 'trade'} ${s.side ? s.side.toLowerCase() : ''} ${s.portfolio.ref}`.replace(/\s+/g, ' '),
        detail: `${s.currency} ${money0(s.amount)} due ${toISODate(s.settlementDate)} · owner ${OWNER.Settlement}`,
        state: 'blocked',
        href: '/internal/operations?tab=settlements',
        ref: s.transaction.ref,
      });
    }
    for (const a of payableActions) {
      runbook.push({
        id: `ca-${a.id}`,
        at: new Date((a.payDate as Date).getTime() + 7 * HOUR).toISOString(), // 09:00 CAT on the pay date
        area: 'Corporate actions',
        title: `Corporate action · Process dividend ${a.ref} (${a.security.ticker})`,
        detail: `Pay date ${toISODate(a.payDate as Date)} has arrived · owner ${OWNER['Corporate actions']}`,
        state: 'due',
        href: '/internal/operations?tab=actions',
        ref: a.ref,
      });
    }
    for (const t of manualTasks) {
      const overdue = t.dueAt !== null && t.dueAt < today;
      runbook.push({
        id: `task-${t.id}`,
        at: (t.dueAt ? new Date(t.dueAt.getTime() + 15 * HOUR) : t.createdAt).toISOString(),
        area: 'Operations',
        title: `Task · ${t.title}`,
        detail: `${t.ref} · ${t.status === 'BLOCKED' ? 'blocked' : t.dueAt ? `due ${toISODate(t.dueAt)}` : 'no due date'} · owner ${OWNER.Operations}`,
        state: t.status === 'BLOCKED' ? 'blocked' : overdue || (t.dueAt !== null && t.dueAt.getTime() === today.getTime()) ? 'due' : 'scheduled',
        href: '/internal/operations?tab=tasks',
        ref: t.ref,
      });
    }
    runbook.sort((a, b) => a.at.localeCompare(b.at));
    const dueCount = runbook.filter((r) => r.state === 'due').length;
    const blockedCount = runbook.filter((r) => r.state === 'blocked').length;

    /* ── cash deadlines (real capital events) ─────────────────────────────── */
    const windowEvents = capitalEvents;
    const overdueEvents = windowEvents.filter((c) => c.status === 'OVERDUE' || (c.dueDate != null && c.dueDate < today));
    const gross = sum(windowEvents.map((c) => c.amount));
    const callsTotal = sum(windowEvents.filter((c) => c.kind === 'CALL').map((c) => c.amount));
    const distTotal = sum(windowEvents.filter((c) => c.kind === 'DISTRIBUTION').map((c) => c.amount));

    /* ── close dependencies ───────────────────────────────────────────────── */
    const notStarted = execNotStarted + dayNotStarted;
    const reconCount = (s: string) => reconGrouped.find((g) => g.status === s)?._count._all ?? 0;
    const reconTotal = reconGrouped.reduce((a, g) => a + g._count._all, 0);
    const reconDone = reconCount('MATCHED') + reconCount('RESOLVED');
    const settlementDen = reconTotal + notStarted;
    const settlementPct = settlementDen === 0 ? 100 : Math.round((reconDone / settlementDen) * 100);

    const cashPct = windowEvents.length === 0 ? 100 : Math.round((1 - overdueEvents.length / windowEvents.length) * 100);

    const packCount = (s: string) => packStatuses.find((g) => g.status === s)?._count._all ?? 0;
    const reviewable = packCount('SUBMITTED') + packCount('RESUBMITTED') + packCount('QUESTIONS_OPEN') + packCount('CORRECTIONS_REQUESTED') + packCount('ACCEPTED');
    const valuationPct = reviewable === 0 ? 100 : Math.round((packCount('ACCEPTED') / reviewable) * 100);
    const packsOpen = packCount('SUBMITTED') + packCount('RESUBMITTED');

    /* ── settlement exposure, corporate actions, workload and cash chart: real; accounting readiness is the only indicative block ── */
    const settlementExposure = {
      amount: exposure.exposureAmount,
      unsettled: exposure.unsettledCount,
      currency: exposure.exposureCurrency,
      // additive
      pending: exposure.pending,
      instructed: exposure.instructed,
      failed: exposure.failed,
      overdue: exposure.overdue,
      otherCurrencies: exposure.otherCurrencies,
    };
    const corporateActions = { count: caTile.announced, due: caTile.payable, upcoming7: caTile.upcoming7 };
    // There is no accounting module behind this figure: it stays a flagged sample.
    const rnd = seeded(`operations-${todayISO}`);
    const accounting = indicative({ pct: 52 + Math.floor(rnd() * 20), note: 'Waiting NAV release (sample: no accounting module)' });

    /* workload by hour (Africa/Harare): task timestamps give the active / completed / blocked counts, audit events the staff actions per hour.
       A point is the state at the end of that hour (the current hour is clipped to now); hours still to come are empty. */
    const nowMs = Date.now();
    const currentHour = Math.floor((nowMs - dayStart.getTime()) / HOUR);
    const hours = Array.from({ length: 10 }, (_, i) => {
      const h = 9 + i;
      const hour = `${String(h).padStart(2, '0')}:00`;
      if (h > currentHour) return { hour, active: null, completed: null, blocked: null, events: null };
      const startMs = dayStart.getTime() + h * HOUR;
      const at = Math.min(startMs + HOUR, nowMs);
      return {
        hour,
        active: workloadTasks.filter((t) => t.createdAt.getTime() <= at && (t.completedAt ? t.completedAt.getTime() > at : true) && !(t.status === 'CANCELLED' && t.updatedAt.getTime() <= at)).length,
        completed: workloadTasks.filter((t) => t.completedAt && t.completedAt.getTime() >= dayStart.getTime() && t.completedAt.getTime() <= at).length,
        blocked: workloadTasks.filter((t) => t.status === 'BLOCKED' && t.createdAt.getTime() <= at && t.updatedAt.getTime() <= at).length,
        events: staffEvents.filter((e) => e.createdAt.getTime() > startMs && e.createdAt.getTime() <= at).length,
      };
    });
    const workload = {
      hours,
      timezone: 'Africa/Harare',
      basis: 'Counted from operations task timestamps (created, completed, blocked) and staff actions in the audit log, by hour in Africa/Harare. A task blocked today is counted from its last update; hours still to come are empty.',
    };

    const brokerIn = sum(brokerLegs.filter((l) => l.side === 'SELL').map((l) => l.amount));
    const brokerOut = sum(brokerLegs.filter((l) => l.side === 'BUY').map((l) => l.amount));
    const fees = feeItems.reduce((acc, f) => acc.add(D(f.amount).mul(D(f.probability))), D(0));
    const cashChart = {
      currency: 'USD',
      events: [
        { key: 'capital_call', label: 'Capital call', inflow: money0(callsTotal), outflow: '0', indicative: false },
        { key: 'broker_settle', label: 'Broker settle', inflow: money0(brokerIn), outflow: money0(brokerOut), indicative: false },
        { key: 'distribution', label: 'Distribution', inflow: '0', outflow: money0(distTotal), indicative: false },
        { key: 'fees', label: 'Fees', inflow: '0', outflow: money0(fees), indicative: false },
      ],
      basis: 'Capital calls and distributions: issued events due within 14 days or overdue. Broker settle: trades booked but not yet settled (USD), sells in and buys out. Fees: probability-weighted base-case fee forecast items in the next 14 days.',
    };

    /* ── calendar: next 14 days of real due dates ─────────────────────────── */
    const calendar = [
      ...capitalEvents
        .filter((c) => c.dueDate)
        .map((c) => ({
          date: toISODate(c.dueDate as Date),
          kind: c.kind === 'CALL' ? ('CAPITAL_CALL' as const) : ('DISTRIBUTION' as const),
          title: `${c.commitment.fund.name} ${c.kind === 'CALL' ? 'capital call' : 'distribution'} ${c.ref}`,
          detail: `${c.commitment.fund.currency} ${money0(c.amount)}`,
          overdue: (c.dueDate as Date) < today,
          href: '/internal/portfolios',
        })),
      ...periods.map((p) => ({
        date: toISODate(p.dueDate),
        kind: 'REPORTING_PERIOD' as const,
        title: `${p.company.name} ${p.label} reporting pack due`,
        detail: 'Portfolio company monthly reporting',
        overdue: p.dueDate < today,
        href: '/internal/companies/submissions',
      })),
    ].sort((a, b) => a.date.localeCompare(b.date));

    return {
      asOf: new Date().toISOString(),
      today: todayISO,
      kpis: {
        dueToday: { value: dueCount + blockedCount, due: dueCount, blocked: blockedCount },
        settlementExposure,
        cashDeadlines: { count: windowEvents.length, gross: money0(gross), currency: 'USD', overdue: overdueEvents.length },
        corporateActions,
        closeBlockers: { value: openExceptions.length + packsToReview.length + exposure.failed, openExceptions: openExceptions.length, packsToReview: packsToReview.length, failedSettlements: exposure.failed },
      },
      runbook,
      closeDependencies: {
        settlement: { pct: settlementPct, openExceptions: openExceptions.length, unreconciled: notStarted },
        cash: { pct: cashPct, outstanding: windowEvents.length, overdue: overdueEvents.length },
        valuation: { pct: valuationPct, packsAwaitingReview: packsOpen, reviewable },
        accounting,
      },
      workload,
      cashChart,
      calendar,
    };
  }
}
