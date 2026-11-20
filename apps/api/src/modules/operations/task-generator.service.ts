import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type OpsCategory, type OpsPriority, type OpsTaskStatus } from '@prisma/client';
import { formatMoney, titleCase } from '@nexus/shared';
import { randomUUID } from 'node:crypto';
import type { RequestContext } from '../../common/auth/request-context';
import { toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';

const DAY = 86_400_000;
const STALE_PRICE_DAYS = 5;
const THROTTLE_MS = 60_000;
export const OPEN_TASK: OpsTaskStatus[] = ['OPEN', 'IN_PROGRESS', 'BLOCKED'];
/** Every generated task starts with one of these `sourceKey` prefixes; only these keys are ever closed or reopened by the generator. */
const PREFIXES = ['recon:', 'settlement:', 'ca:', 'call:', 'doc:', 'kyc:', 'prices:'] as const;
const CLEARED = /Condition cleared on \d{4}-\d{2}-\d{2}\.?\s*$/;

/** The live-reconciliation filter used by the Operations page (superseded submissions are ignored). */
const LIVE_ITEM: Prisma.ReconciliationItemWhereInput = {
  AND: [{ OR: [{ executionId: null }, { execution: { isCurrent: true } }] }, { OR: [{ dayEndId: null }, { dayEnd: { isCurrent: true } }] }],
};

export interface TaskSpec {
  key: string;
  title: string;
  description?: string;
  category: OpsCategory;
  priority: OpsPriority;
  dueAt: Date | null;
  sourceType: string;
  sourceId: string;
}
interface ExistingRow {
  id: string;
  ref: string;
  sourceKey: string | null;
  status: OpsTaskStatus;
  title: string;
  priority: OpsPriority;
  dueAt: Date | null;
  description: string | null;
}
export interface SyncResult {
  created: number;
  reopened: number;
  closed: number;
  refreshed: number;
  at: string;
}

type Actor = Pick<RequestContext, 'userId' | 'email' | 'roleKey' | 'orgId' | 'ip'> | null | undefined;
const sameDate = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Generated operations tasks. Every condition the platform can already see (open reconciliation exceptions, failed or overdue
 * settlements, payable dividends, capital calls falling due, statements awaiting approval, KYC reviews, stale prices) is turned
 * into at most ONE task, identified by a stable `sourceKey`. The sync is idempotent: it creates what is missing, refreshes what
 * changed, closes a task (DONE, "Condition cleared on <date>") when its condition has cleared, and reopens such a task if the
 * condition comes back. A task a person completed or cancelled is never reopened and never duplicated.
 */
@Injectable()
export class TaskGenerator {
  private readonly log = new Logger('OperationsTasks');
  private lastRun = 0;
  private running: Promise<SyncResult> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Lazy entry point for GET routes: runs at most once a minute per process and never throws. */
  async syncThrottled(): Promise<void> {
    if (Date.now() - this.lastRun < THROTTLE_MS) return;
    try {
      await this.sync();
    } catch (e) {
      this.log.warn(`Task sync failed: ${(e as Error).message}`);
    }
  }

  /** Full sync (also behind POST /operations/tasks/sync). Concurrent callers share one run. */
  sync(ctx?: Actor): Promise<SyncResult> {
    if (this.running) return this.running;
    this.lastRun = Date.now();
    this.running = this.run(ctx).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  // ── conditions ──────────────────────────────────────────────────────────────
  private async conditions(): Promise<TaskSpec[]> {
    const today = todayUtc();
    const in7 = new Date(today.getTime() + 7 * DAY);
    const in30 = new Date(today.getTime() + 30 * DAY);
    const staleBefore = new Date(today.getTime() - STALE_PRICE_DAYS * DAY);
    const [exceptions, settlements, actions, calls, docs, kyc, stale] = await Promise.all([
      this.prisma.reconciliationException.findMany({
        where: { status: 'OPEN', item: LIVE_ITEM },
        orderBy: { createdAt: 'asc' },
        take: 300,
        select: { id: true, type: true, description: true, item: { select: { tradeReference: true, ticker: true, batch: { select: { ref: true } } } } },
      }),
      this.prisma.settlement.findMany({
        where: { OR: [{ status: 'FAILED' }, { status: { in: ['PENDING', 'INSTRUCTED'] }, settlementDate: { lt: today } }] },
        orderBy: { settlementDate: 'asc' },
        take: 300,
        select: { id: true, status: true, settlementDate: true, failReason: true, side: true, amount: true, currency: true, portfolio: { select: { ref: true } }, transaction: { select: { ref: true, security: { select: { ticker: true } } } } },
      }),
      this.prisma.corporateAction.findMany({
        where: { status: 'ANNOUNCED', type: 'DIVIDEND', payDate: { lte: today } },
        orderBy: { payDate: 'asc' },
        select: { id: true, ref: true, payDate: true, ratePerShare: true, currency: true, security: { select: { ticker: true } } },
      }),
      this.prisma.capitalCall.findMany({
        where: { status: { in: ['ISSUED', 'OVERDUE'] }, OR: [{ status: 'OVERDUE' }, { dueDate: { lte: in7 } }] },
        orderBy: { dueDate: 'asc' },
        take: 200,
        select: { id: true, ref: true, kind: true, amount: true, dueDate: true, status: true, commitment: { select: { fund: { select: { name: true, currency: true } } } } },
      }),
      this.prisma.document.findMany({
        where: { category: { in: ['STATEMENT', 'INVESTOR_REPORT'] }, status: { in: ['DRAFT', 'UNDER_REVIEW'] } },
        orderBy: { createdAt: 'asc' },
        take: 100,
        select: { id: true, ref: true, title: true, status: true },
      }),
      this.prisma.investor.findMany({
        where: { status: 'ACTIVE', isHouse: false, OR: [{ kycStatus: 'EXPIRED' }, { kycNextReviewAt: { lte: in30 } }] },
        orderBy: { kycNextReviewAt: 'asc' },
        take: 200,
        select: { id: true, ref: true, legalName: true, kycStatus: true, kycNextReviewAt: true },
      }),
      this.prisma.security.findMany({ where: { isActive: true, assetClass: { not: 'CASH' }, holdings: { some: {} }, priceDate: { lt: staleBefore } }, orderBy: { priceDate: 'asc' }, select: { ticker: true, priceDate: true } }),
    ]);

    const specs: TaskSpec[] = [];
    for (const x of exceptions) {
      const what = x.item.tradeReference ?? x.item.ticker ?? x.item.batch.ref;
      specs.push({
        key: `recon:${x.id}`,
        title: `Resolve reconciliation exception: ${what} (${titleCase(x.type).toLowerCase()})`,
        description: x.description,
        category: 'RECONCILIATION',
        priority: 'HIGH',
        dueAt: null,
        sourceType: 'ReconciliationException',
        sourceId: x.id,
      });
    }
    for (const s of settlements) {
      const failed = s.status === 'FAILED';
      specs.push({
        key: `settlement:${s.id}`,
        title: `${failed ? 'Settlement failed' : 'Settlement overdue'}: ${s.transaction.security?.ticker ?? 'trade'} ${s.side ? s.side.toLowerCase() : ''} ${s.portfolio.ref} (${s.transaction.ref})`.replace(/\s+/g, ' '),
        description: `${formatMoney(s.amount.toFixed(2), s.currency)} due ${toISODate(s.settlementDate)}.${failed && s.failReason ? ` Failure reason: ${s.failReason}` : ''}`,
        category: 'SETTLEMENT',
        priority: failed ? 'URGENT' : 'HIGH',
        dueAt: s.settlementDate,
        sourceType: 'Settlement',
        sourceId: s.id,
      });
    }
    for (const a of actions) {
      specs.push({
        key: `ca:${a.id}`,
        title: `Process dividend ${a.ref}: ${a.security.ticker}${a.ratePerShare ? ` ${a.ratePerShare.toString()} ${a.currency}/share` : ''}`,
        description: `Pay date ${a.payDate ? toISODate(a.payDate) : 'n/a'} has arrived. Processing posts a cash DIVIDEND to each entitled portfolio.`,
        category: 'CORPORATE_ACTION',
        priority: a.payDate && a.payDate < today ? 'HIGH' : 'NORMAL',
        dueAt: a.payDate,
        sourceType: 'CorporateAction',
        sourceId: a.id,
      });
    }
    for (const c of calls) {
      const overdue = c.status === 'OVERDUE' || (c.dueDate !== null && c.dueDate < today);
      const soon = c.dueDate !== null && c.dueDate.getTime() - today.getTime() <= 2 * DAY;
      specs.push({
        key: `call:${c.id}`,
        title: `${c.kind === 'CALL' ? 'Capital call' : 'Distribution'} ${c.ref}: ${c.commitment.fund.name} ${overdue ? 'overdue' : c.dueDate ? `due ${toISODate(c.dueDate)}` : 'awaiting a due date'}`,
        description: `${formatMoney(c.amount.toFixed(2), c.commitment.fund.currency)} ${c.kind === 'CALL' ? 'to be funded' : 'to be paid out'}.`,
        category: 'CAPITAL_CALL',
        priority: overdue ? 'URGENT' : soon ? 'HIGH' : 'NORMAL',
        dueAt: c.dueDate,
        sourceType: 'CapitalCall',
        sourceId: c.id,
      });
    }
    for (const d of docs) {
      specs.push({
        key: `doc:${d.id}`,
        title: `Approve ${d.title} (${d.ref})`,
        description: 'Independent approval is required before publication to the investor.',
        category: 'REPORTING',
        priority: 'NORMAL',
        dueAt: null,
        sourceType: 'Document',
        sourceId: d.id,
      });
    }
    for (const k of kyc) {
      const overdue = k.kycStatus === 'EXPIRED' || (k.kycNextReviewAt !== null && k.kycNextReviewAt < today);
      specs.push({
        key: `kyc:${k.id}`,
        title: `KYC review ${overdue ? 'overdue' : 'due'}: ${k.legalName} (${k.ref})`,
        description: k.kycNextReviewAt ? `Next review ${toISODate(k.kycNextReviewAt)}; status ${titleCase(k.kycStatus).toLowerCase()}.` : `Status ${titleCase(k.kycStatus).toLowerCase()}.`,
        category: 'KYC',
        priority: overdue ? 'HIGH' : 'NORMAL',
        dueAt: k.kycNextReviewAt,
        sourceType: 'Investor',
        sourceId: k.id,
      });
    }
    if (stale.length) {
      const key = `prices:${toISODate(today)}`;
      specs.push({
        key,
        title: `Refresh stale prices: ${stale.length} held ${stale.length === 1 ? 'security' : 'securities'}`,
        description: `Oldest: ${stale[0]!.ticker}, priced ${toISODate(stale[0]!.priceDate)}. Prices older than ${STALE_PRICE_DAYS} days feed risk, performance and limits. Import prices from Market data.`,
        category: 'OTHER',
        priority: 'NORMAL',
        dueAt: null,
        sourceType: 'Security',
        sourceId: key,
      });
    }
    return specs;
  }

  private async run(ctx?: Actor): Promise<SyncResult> {
    const [specs, existing] = await Promise.all([
      this.conditions(),
      this.prisma.operationsTask.findMany({
        where: { sourceKey: { not: null } },
        select: { id: true, ref: true, sourceKey: true, status: true, title: true, priority: true, dueAt: true, description: true },
      }),
    ]);
    // one stale-price task at a time: while one is open it keeps being used instead of opening a new date-keyed one
    const openPrices = existing.find((e) => e.sourceKey?.startsWith('prices:') && OPEN_TASK.includes(e.status));
    for (const s of specs) if (s.key.startsWith('prices:') && openPrices?.sourceKey) s.key = openPrices.sourceKey;
    const result = await this.prisma.$transaction((tx) => this.reconcile(tx, specs, existing, (k) => PREFIXES.some((p) => k.startsWith(p)), ctx), { maxWait: 10_000, timeout: 60_000 });
    if (result.created || result.closed || result.reopened) this.log.log(`Tasks synced: +${result.created} new, ${result.reopened} reopened, ${result.closed} cleared, ${result.refreshed} refreshed`);
    return result;
  }

  /**
   * Re-evaluate ONE settlement's task inside the caller's transaction (used when a settlement fails, is instructed or settles) so the
   * task appears or clears immediately instead of waiting for the next sync.
   */
  async syncSettlement(tx: Prisma.TransactionClient, settlementId: string, ctx?: Actor): Promise<void> {
    const key = `settlement:${settlementId}`;
    const today = todayUtc();
    const [s, existing] = await Promise.all([
      tx.settlement.findUnique({
        where: { id: settlementId },
        select: { id: true, status: true, settlementDate: true, failReason: true, side: true, amount: true, currency: true, portfolio: { select: { ref: true } }, transaction: { select: { ref: true, security: { select: { ticker: true } } } } },
      }),
      tx.operationsTask.findMany({ where: { sourceKey: key }, select: { id: true, ref: true, sourceKey: true, status: true, title: true, priority: true, dueAt: true, description: true } }),
    ]);
    const live = s && (s.status === 'FAILED' || ((s.status === 'PENDING' || s.status === 'INSTRUCTED') && s.settlementDate < today));
    const specs: TaskSpec[] = [];
    if (s && live) {
      const failed = s.status === 'FAILED';
      specs.push({
        key,
        title: `${failed ? 'Settlement failed' : 'Settlement overdue'}: ${s.transaction.security?.ticker ?? 'trade'} ${s.side ? s.side.toLowerCase() : ''} ${s.portfolio.ref} (${s.transaction.ref})`.replace(/\s+/g, ' '),
        description: `${formatMoney(s.amount.toFixed(2), s.currency)} due ${toISODate(s.settlementDate)}.${failed && s.failReason ? ` Failure reason: ${s.failReason}` : ''}`,
        category: 'SETTLEMENT',
        priority: failed ? 'URGENT' : 'HIGH',
        dueAt: s.settlementDate,
        sourceType: 'Settlement',
        sourceId: s.id,
      });
    }
    await this.reconcile(tx, specs, existing, (k) => k === key, ctx);
  }

  /** Close the open task of one corporate action (a dividend was processed or the action cancelled) inside the caller's transaction. */
  async clearCorporateAction(tx: Prisma.TransactionClient, actionId: string, ctx?: Actor): Promise<void> {
    const key = `ca:${actionId}`;
    const existing = await tx.operationsTask.findMany({ where: { sourceKey: key }, select: { id: true, ref: true, sourceKey: true, status: true, title: true, priority: true, dueAt: true, description: true } });
    await this.reconcile(tx, [], existing, (k) => k === key, ctx);
  }

  // ── core ────────────────────────────────────────────────────────────────────
  private auditRow(ctx: Actor, taskId: string, action: string, before: unknown, after: unknown, metadata: Record<string, unknown>): Prisma.AuditEventCreateManyInput {
    return {
      actorId: ctx?.userId ?? null,
      actorEmail: ctx?.email ?? null,
      actorRole: ctx?.roleKey ?? 'SYSTEM',
      orgId: ctx?.orgId ?? null,
      entityType: 'OperationsTask',
      entityId: taskId,
      action,
      before: before === null ? Prisma.JsonNull : (JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue),
      after: JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue,
      metadata: { generated: true, ...metadata } as Prisma.InputJsonValue,
      ip: ctx?.ip ?? null,
    };
  }

  /**
   * Compare the desired tasks with what exists and apply the difference inside `tx`. `managed(key)` limits which existing keys this
   * call may close (so a single-settlement sync never touches other tasks).
   */
  private async reconcile(tx: Prisma.TransactionClient, specs: TaskSpec[], existing: ExistingRow[], managed: (key: string) => boolean, ctx: Actor): Promise<SyncResult> {
    const today = toISODate(todayUtc());
    const byKey = new Map(existing.filter((e) => e.sourceKey).map((e) => [e.sourceKey as string, e]));
    const desired = new Map(specs.map((s) => [s.key, s]));
    const audits: Prisma.AuditEventCreateManyInput[] = [];

    // new tasks: one counter reservation, one createMany, one audit batch
    const fresh = specs.filter((s) => !byKey.has(s.key));
    if (fresh.length) {
      const counter = await tx.counter.upsert({ where: { key: 'OPS' }, create: { key: 'OPS', value: fresh.length }, update: { value: { increment: fresh.length } } });
      const first = counter.value - fresh.length + 1;
      const rows = fresh.map((s, i) => ({ id: randomUUID(), ref: `OPS-${String(first + i).padStart(4, '0')}`, s }));
      await tx.operationsTask.createMany({
        data: rows.map(({ id, ref, s }) => ({
          id,
          ref,
          title: s.title,
          description: s.description ?? null,
          category: s.category,
          priority: s.priority,
          status: 'OPEN' as const,
          dueAt: s.dueAt,
          sourceType: s.sourceType,
          sourceId: s.sourceId,
          sourceKey: s.key,
          createdById: ctx?.userId ?? null,
        })),
        skipDuplicates: true,
      });
      for (const { id, ref, s } of rows) audits.push(this.auditRow(ctx, id, 'OPS_TASK_GENERATED', null, { ref, title: s.title, category: s.category, priority: s.priority, status: 'OPEN' }, { sourceKey: s.key }));
    }

    let reopened = 0;
    let refreshed = 0;
    for (const s of specs) {
      const e = byKey.get(s.key);
      if (!e) continue;
      if (e.status === 'DONE' && e.description && clearedByGenerator(e.description)) {
        // the condition is back after the task cleared itself
        const description = (s.description ?? e.description.replace(CLEARED, '').trimEnd()) || null;
        await tx.operationsTask.update({ where: { id: e.id }, data: { status: 'OPEN', completedAt: null, title: s.title, priority: s.priority, dueAt: s.dueAt, description } });
        audits.push(this.auditRow(ctx, e.id, 'OPS_TASK_REOPENED', { status: 'DONE' }, { status: 'OPEN', title: s.title }, { sourceKey: s.key, reason: 'Condition returned' }));
        reopened += 1;
      } else if (OPEN_TASK.includes(e.status) && (e.title !== s.title || e.priority !== s.priority || !sameDate(e.dueAt, s.dueAt))) {
        await tx.operationsTask.update({ where: { id: e.id }, data: { title: s.title, priority: s.priority, dueAt: s.dueAt } });
        audits.push(this.auditRow(ctx, e.id, 'OPS_TASK_REFRESHED', { title: e.title, priority: e.priority }, { title: s.title, priority: s.priority }, { sourceKey: s.key }));
        refreshed += 1;
      }
    }

    // conditions that cleared: close the still-open generated task
    const toClose = existing.filter((e) => e.sourceKey && managed(e.sourceKey) && OPEN_TASK.includes(e.status) && !desired.has(e.sourceKey));
    if (toClose.length) {
      const note = `Condition cleared on ${today}.`;
      const ids = toClose.map((e) => e.id);
      await tx.$executeRaw`UPDATE "OperationsTask" SET "status" = 'DONE'::"OpsTaskStatus", "completedAt" = NOW(), "updatedAt" = NOW(),
        "description" = CASE WHEN "description" IS NULL OR "description" = '' THEN ${note} ELSE "description" || E'\n' || ${note} END
        WHERE "id" IN (${Prisma.join(ids)}) AND "status" IN ('OPEN'::"OpsTaskStatus", 'IN_PROGRESS'::"OpsTaskStatus", 'BLOCKED'::"OpsTaskStatus")`;
      for (const e of toClose) audits.push(this.auditRow(ctx, e.id, 'OPS_TASK_AUTO_CLOSED', { status: e.status }, { status: 'DONE', note }, { sourceKey: e.sourceKey }));
    }

    if (audits.length) await tx.auditEvent.createMany({ data: audits });
    return { created: fresh.length, reopened, closed: toClose.length, refreshed, at: new Date().toISOString() };
  }
}

/** True when a DONE task closed itself (its description ends with the "Condition cleared" note); a task a person completed never matches. */
function clearedByGenerator(description: string): boolean {
  return CLEARED.test(description);
}
