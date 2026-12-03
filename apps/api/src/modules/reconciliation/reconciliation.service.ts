import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  RECON_CHECKER_EXCEPTION_TYPES,
  RECON_RESOLUTION_LABELS,
  RECON_STATUS_LABELS,
  RECON_STATUS_TONES,
  type ListQuery,
  type ReconItemKind,
  type ReconResolutionCode,
  type ReconStatus,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, marketValue, toISODate } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

/** Work-queue buckets: open = needs a person (any kind); action = a true break; waiting = internal trade with no counterparty record yet. */
export type ItemBucket = 'open' | 'action' | 'waiting' | 'resolved' | 'matched';

export interface ItemListQuery extends ListQuery {
  bucket?: ItemBucket;
  status?: ReconStatus;
  kind?: ReconItemKind;
  portfolioId?: string;
  date?: string;
  includeSuperseded?: 'true' | 'false';
  /** Only the items linked to a fill of this order (by id or by ORD- reference): matched items, breaks, custodian-only records and internal-only orphans. */
  orderId?: string;
  orderRef?: string;
}

/** Items whose custodian record is still the current version (superseded history is hidden by default). */
const LIVE_ITEM: Prisma.ReconciliationItemWhereInput = {
  AND: [{ OR: [{ executionId: null }, { execution: { isCurrent: true } }] }, { OR: [{ dayEndId: null }, { dayEnd: { isCurrent: true } }] }],
};

const OPEN_STATUSES: ReconStatus[] = ['DIFFERENCE', 'UNMATCHED', 'PENDING_REVIEW'];

function bucketWhere(b: ItemBucket): Prisma.ReconciliationItemWhereInput {
  switch (b) {
    case 'open':
      return { status: { in: OPEN_STATUSES } };
    case 'action':
      return { status: { in: OPEN_STATUSES }, kind: { not: 'INTERNAL_ORPHAN' } };
    case 'waiting':
      return { status: { in: OPEN_STATUSES }, kind: 'INTERNAL_ORPHAN' };
    case 'resolved':
      return { status: 'RESOLVED' };
    case 'matched':
      return { status: 'MATCHED' };
  }
}

interface StoredDiff {
  field: string;
  label: string;
  custodian: string | null;
  internal: string | null;
  differs: boolean;
}

/** The first differing numeric field as a signed Decimal string (custodian minus internal). Used for the headline difference. */
function primaryDifference(differences: Prisma.JsonValue | null | undefined): { field: string; label: string; custodian: string; internal: string; delta: string } | null {
  if (!Array.isArray(differences)) return null;
  for (const raw of differences as unknown as StoredDiff[]) {
    if (!raw?.differs || raw.custodian == null || raw.internal == null) continue;
    const c = String(raw.custodian).replace(/,/g, '');
    const i = String(raw.internal).replace(/,/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(c) || !/^-?\d+(\.\d+)?$/.test(i)) continue;
    return { field: raw.field, label: raw.label, custodian: c, internal: i, delta: D(c).minus(D(i)).toFixed() };
  }
  return null;
}

const LIST_INCLUDE = {
  batch: { select: { id: true, ref: true, businessDate: true } },
  portfolio: { select: { id: true, ref: true, name: true } },
  execution: { select: { id: true, ref: true, executedAt: true, isCurrent: true, version: true, custodianAccount: { select: { accountNumber: true, custodianOrg: { select: { name: true } } } } } },
  dayEnd: { select: { id: true, ref: true, statementDate: true, isCurrent: true, version: true, custodianAccount: { select: { accountNumber: true, custodianOrg: { select: { name: true } } } } } },
  transaction: { select: { id: true, ref: true, tradeDate: true } },
  exceptions: { select: { type: true, status: true } },
} satisfies Prisma.ReconciliationItemInclude;
type ListRow = Prisma.ReconciliationItemGetPayload<{ include: typeof LIST_INCLUDE }>;

function mapRow(i: ListRow) {
  const sub = i.execution ?? i.dayEnd;
  const open = i.exceptions.filter((e) => e.status === 'OPEN');
  const date = i.execution ? toISODate(i.execution.executedAt) : i.dayEnd ? toISODate(i.dayEnd.statementDate) : i.transaction ? toISODate(i.transaction.tradeDate) : null;
  return {
    id: i.id,
    kind: i.kind,
    status: i.status,
    batch: { id: i.batch.id, ref: i.batch.ref, businessDate: toISODate(i.batch.businessDate) },
    portfolio: i.portfolio,
    tradeReference: i.tradeReference,
    ticker: i.ticker,
    quantity: i.quantity,
    price: i.price,
    currency: i.currency,
    date,
    custodianRef: sub?.ref ?? null,
    custodian: sub?.custodianAccount.custodianOrg.name ?? null,
    accountNumber: sub?.custodianAccount.accountNumber ?? null,
    transactionRef: i.transaction?.ref ?? null,
    amount: i.quantity && i.price ? marketValue(i.quantity, i.price).toFixed(2) : null,
    difference: primaryDifference(i.differences),
    exceptionCount: i.exceptions.length,
    openExceptions: open.length,
    openExceptionTypes: [...new Set(open.map((e) => e.type))],
    superseded: sub ? !sub.isCurrent : false,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  };
}

const TIMELINE_TITLES: Record<string, { title: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }> = {
  CUSTODIAN_EXECUTION_SUBMITTED: { title: 'Submitted by the custodian', tone: 'info' },
  CUSTODIAN_EXECUTION_CORRECTED: { title: 'Custodian submitted a correction (new version)', tone: 'warning' },
  CUSTODIAN_DAY_END_SUBMITTED: { title: 'Day-end package submitted by the custodian', tone: 'info' },
  CUSTODIAN_DAY_END_CORRECTED: { title: 'Custodian submitted a corrected day-end package', tone: 'warning' },
  RECON_EXCEPTION_RESOLVED: { title: 'Exception resolved', tone: 'success' },
  RECON_RESOLUTION_PROPOSED: { title: 'Resolution proposed, waiting for an independent checker', tone: 'info' },
  RECON_RESOLUTION_REJECTED: { title: 'Proposed resolution rejected', tone: 'warning' },
  RECON_EXCEPTION_REOPENED: { title: 'Exception reopened: detected again by a later run', tone: 'danger' },
  RECON_NOTE_ADDED: { title: 'Note added', tone: 'neutral' },
  RECON_ORPHAN_CLEARED: { title: 'Internal-only item cleared', tone: 'neutral' },
  RECON_COUNTERPARTY_QUERIED: { title: 'Query sent to the counterparty', tone: 'info' },
};

@Injectable()
export class ReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── summary ─────────────────────────────────────────────────────────────────
  async summary() {
    const [grouped, openExceptions, notStartedEx, notStartedDe, lastRunEvent, needsAction, waitingSource, coveredAccounts, latestBatch, pendingProposals] = await Promise.all([
      this.prisma.reconciliationItem.groupBy({ by: ['status'], where: LIVE_ITEM, _count: { _all: true } }),
      this.prisma.reconciliationException.count({ where: { status: 'OPEN', item: LIVE_ITEM } }),
      this.prisma.custodianExecution.count({ where: { isCurrent: true, reconStatus: 'NOT_STARTED' } }),
      this.prisma.custodianDayEndSubmission.count({ where: { isCurrent: true, reconStatus: 'NOT_STARTED' } }),
      this.prisma.auditEvent.findFirst({ where: { action: 'RECONCILIATION_RUN' }, orderBy: { createdAt: 'desc' } }),
      this.prisma.reconciliationItem.count({ where: { AND: [LIVE_ITEM, bucketWhere('action')] } }),
      this.prisma.reconciliationItem.count({ where: { AND: [LIVE_ITEM, bucketWhere('waiting')] } }),
      this.prisma.custodianAccount.findMany({ where: { portfolioId: { not: null } }, select: { id: true, accountNumber: true } }),
      this.prisma.reconciliationBatch.findFirst({ orderBy: { businessDate: 'desc' }, select: { id: true, ref: true, businessDate: true, status: true, _count: { select: { items: true } } } }),
      this.prisma.reconciliationException.count({ where: { status: 'OPEN', proposedAt: { not: null }, item: LIVE_ITEM } }),
    ]);

    // ── close readiness: Ready only when a run exists, it reconciled something, every expected source arrived and no break is open ──
    const reasons: string[] = [];
    let missingSources: string[] = [];
    if (!latestBatch) reasons.push('No reconciliation run exists yet.');
    else {
      if (latestBatch._count.items === 0) reasons.push(`The latest run (${latestBatch.ref}) found nothing to reconcile.`);
      if (coveredAccounts.length) {
        const got = await this.prisma.custodianDayEndSubmission.findMany({
          where: { isCurrent: true, statementDate: latestBatch.businessDate, custodianAccountId: { in: coveredAccounts.map((c) => c.id) } },
          select: { custodianAccountId: true },
        });
        const have = new Set(got.map((g) => g.custodianAccountId));
        missingSources = coveredAccounts.filter((c) => !have.has(c.id)).map((c) => c.accountNumber);
        if (missingSources.length) reasons.push(`No day-end package for ${toISODate(latestBatch.businessDate)} from ${missingSources.length} custodian account${missingSources.length === 1 ? '' : 's'} (${missingSources.join(', ')}).`);
      }
    }
    if (notStartedEx + notStartedDe > 0) reasons.push(`${notStartedEx + notStartedDe} custodian submission${notStartedEx + notStartedDe === 1 ? ' has' : 's have'} not been reconciled yet.`);
    if (waitingSource > 0) reasons.push(`${waitingSource} internal trade${waitingSource === 1 ? ' has' : 's have'} no custodian record yet.`);
    if (needsAction > 0) reasons.push(`${needsAction} open break${needsAction === 1 ? '' : 's'} need a decision.`);
    if (pendingProposals > 0) reasons.push(`${pendingProposals} proposed resolution${pendingProposals === 1 ? ' waits' : 's wait'} for an independent checker.`);
    const closeReadiness = {
      ready: reasons.length === 0,
      reasons,
      batch: latestBatch ? { ref: latestBatch.ref, businessDate: toISODate(latestBatch.businessDate), status: latestBatch.status, items: latestBatch._count.items } : null,
      expectedSources: coveredAccounts.length,
      missingSources,
    };
    const counts: Record<ReconStatus, number> = { NOT_STARTED: notStartedEx + notStartedDe, MATCHED: 0, UNMATCHED: 0, DIFFERENCE: 0, PENDING_REVIEW: 0, RESOLVED: 0 };
    for (const g of grouped) counts[g.status as ReconStatus] = g._count._all;

    let lastRun: null | { batchRef: string | null; businessDate: string | null; at: string; by: string | null; processed: number | null } = null;
    if (lastRunEvent) {
      const meta = (lastRunEvent.metadata ?? {}) as Record<string, unknown>;
      lastRun = {
        batchRef: (meta.batchRef as string) ?? null,
        businessDate: (meta.businessDate as string) ?? null,
        at: lastRunEvent.createdAt.toISOString(),
        by: (meta.actorName as string) ?? lastRunEvent.actorEmail ?? null,
        processed: typeof meta.processed === 'number' ? meta.processed : null,
      };
    }
    return {
      counts,
      totalItems: Object.entries(counts).filter(([k]) => k !== 'NOT_STARTED').reduce((a, [, v]) => a + v, 0),
      openExceptions,
      /** true breaks that need a person (open items that have a custodian record) */
      needsAction,
      /** internal trades still waiting for the counterparty's record */
      waitingSource,
      unreconciledSubmissions: { executions: notStartedEx, dayEnds: notStartedDe, total: notStartedEx + notStartedDe },
      /** resolutions proposed by a maker and waiting for an independent checker */
      pendingConfirmation: pendingProposals,
      closeReadiness,
      lastRun,
    };
  }

  // ── order scope (post-trade reconciliation of one order) ─────────────────────
  /**
   * The order and its fill transactions, found through OrderFill → InvestmentTransaction. The reconciliation `tradeReference` is the broker's
   * own reference typed in the fill dialog, never the order reference, so an order is tied to its items through the transactions its fills
   * posted (ReconciliationItem.transactionId), which also covers internal-only orphans.
   */
  private async orderWithFills(q: { orderId?: string; orderRef?: string }) {
    const id = q.orderId?.trim();
    const ref = q.orderRef?.trim();
    if (!id && !ref) return null;
    return this.prisma.order.findFirst({
      where: id ? { id } : { ref: { equals: ref, mode: 'insensitive' } },
      select: {
        id: true,
        ref: true,
        status: true,
        portfolioId: true,
        security: { select: { ticker: true } },
        fills: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, quantity: true, price: true, executedAt: true, transactionId: true, transaction: { select: { id: true, ref: true, tradeReference: true } } },
        },
      },
    });
  }

  /** Where-clause for "linked to this order": a fill's transaction, or a custodian record that carries one of the fills' broker references in the same portfolio. */
  private orderItemWhere(order: NonNullable<Awaited<ReturnType<ReconciliationService['orderWithFills']>>>): Prisma.ReconciliationItemWhereInput {
    const txIds = order.fills.map((f) => f.transactionId).filter((x): x is string => !!x);
    const refs = [...new Set(order.fills.map((f) => f.transaction?.tradeReference).filter((x): x is string => !!x))];
    const or: Prisma.ReconciliationItemWhereInput[] = [];
    if (txIds.length) or.push({ transactionId: { in: txIds } });
    if (refs.length) or.push({ portfolioId: order.portfolioId, tradeReference: { in: refs } });
    return or.length ? { OR: or } : { id: '__order_has_no_fills__' };
  }

  /**
   * Post-trade reconciliation of one order: for each fill the broker reference and the custodian match state, read from the same
   * reconciliation items (and the custodian records received) that the work queue shows.
   * States: MATCHED, RESOLVED, BREAK (the custodian record differs or needs review), MISSING_AT_CUSTODIAN (a run found no custodian record),
   * RECEIVED (the custodian record has arrived but no run has compared it yet) and NOT_YET_RECEIVED (no custodian record and no run yet).
   */
  async orderPostTrade(idOrRef: string) {
    const key = idOrRef.trim();
    const order = await this.orderWithFills(/^ORD-/i.test(key) ? { orderRef: key } : { orderId: key });
    if (!order) throw new NotFoundException('Order not found');
    const txIds = order.fills.map((f) => f.transactionId).filter((x): x is string => !!x);
    const refs = [...new Set(order.fills.map((f) => f.transaction?.tradeReference).filter((x): x is string => !!x))];
    const [items, received] = await Promise.all([
      txIds.length
        ? this.prisma.reconciliationItem.findMany({
            where: { AND: [LIVE_ITEM, { transactionId: { in: txIds } }] },
            include: {
              exceptions: { select: { type: true, status: true, description: true } },
              execution: { select: { ref: true, custodianAccount: { select: { accountNumber: true, custodianOrg: { select: { name: true } } } } } },
            },
          })
        : Promise.resolve([]),
      refs.length
        ? this.prisma.custodianExecution.findMany({
            where: { isCurrent: true, tradeReference: { in: refs }, custodianAccount: { portfolioId: order.portfolioId } },
            select: { ref: true, tradeReference: true, custodianAccount: { select: { accountNumber: true, custodianOrg: { select: { name: true } } } } },
          })
        : Promise.resolve([]),
    ]);
    type FillState = 'MATCHED' | 'RESOLVED' | 'BREAK' | 'MISSING_AT_CUSTODIAN' | 'RECEIVED' | 'NOT_YET_RECEIVED';
    const fills = order.fills.map((f, i) => {
      const item = f.transactionId ? items.find((it) => it.transactionId === f.transactionId) : undefined;
      const tradeReference = f.transaction?.tradeReference ?? null;
      const rec = tradeReference ? received.find((r) => r.tradeReference === tradeReference) : undefined;
      const open = item ? item.exceptions.filter((e) => e.status === 'OPEN') : [];
      let state: FillState;
      let detail: string;
      if (item?.status === 'MATCHED') {
        state = 'MATCHED';
        detail = 'The custodian record agrees with the internal trade.';
      } else if (item?.status === 'RESOLVED') {
        state = 'RESOLVED';
        detail = 'A break was found and has been resolved.';
      } else if (item && item.kind === 'INTERNAL_ORPHAN') {
        state = 'MISSING_AT_CUSTODIAN';
        detail = 'A reconciliation run found no custodian record for this trade.';
      } else if (item) {
        state = 'BREAK';
        detail = open[0]?.description ?? 'The custodian record differs from the internal trade.';
      } else if (rec) {
        state = 'RECEIVED';
        detail = `The custodian submitted ${rec.ref}; run matching to compare it with the internal trade.`;
      } else {
        state = 'NOT_YET_RECEIVED';
        detail = 'No custodian record has been received for this broker reference yet.';
      }
      const src = item?.execution ?? rec ?? null;
      return {
        fillId: f.id,
        seq: i + 1,
        quantity: f.quantity.toString(),
        price: f.price.toString(),
        executedAt: f.executedAt.toISOString(),
        transactionId: f.transaction?.id ?? null,
        transactionRef: f.transaction?.ref ?? null,
        tradeReference,
        state,
        detail,
        itemId: item?.id ?? null,
        itemStatus: item?.status ?? null,
        openExceptions: open.length,
        custodian: src?.custodianAccount.custodianOrg.name ?? null,
        custodianRef: item?.execution?.ref ?? rec?.ref ?? null,
        accountNumber: src?.custodianAccount.accountNumber ?? null,
      };
    });
    const count = (s: FillState) => fills.filter((f) => f.state === s).length;
    const counts = { matched: count('MATCHED'), resolved: count('RESOLVED'), breaks: count('BREAK'), missing: count('MISSING_AT_CUSTODIAN'), received: count('RECEIVED'), notReceived: count('NOT_YET_RECEIVED') };
    const state: 'NO_FILLS' | 'BREAK' | 'MISSING' | 'WAITING' | 'MATCHED' = fills.length === 0 ? 'NO_FILLS' : counts.breaks ? 'BREAK' : counts.missing ? 'MISSING' : counts.received + counts.notReceived ? 'WAITING' : 'MATCHED';
    const plural = (c: number, w: string) => `${c} ${w}${c === 1 ? '' : 's'}`;
    const settled = counts.matched + counts.resolved;
    const label =
      state === 'NO_FILLS'
        ? 'No fills yet'
        : state === 'MATCHED'
          ? fills.length === 1
            ? 'Matched with the custodian'
            : `All ${fills.length} fills matched`
          : state === 'BREAK'
            ? `${plural(counts.breaks, 'break')} to resolve`
            : state === 'MISSING'
              ? `${plural(counts.missing, 'fill')} missing at the custodian`
              : `${settled} of ${fills.length} matched, waiting for the custodian`;
    return { order: { id: order.id, ref: order.ref, status: order.status, ticker: order.security.ticker }, fills, summary: { total: fills.length, ...counts, state, label } };
  }

  // ── list ────────────────────────────────────────────────────────────────────
  async list(q: ItemListQuery) {
    const search = q.q?.trim();
    const scoped = !!(q.orderId?.trim() || q.orderRef?.trim());
    const order = scoped ? await this.orderWithFills(q) : null;
    const where: Prisma.ReconciliationItemWhereInput = {
      AND: [
        q.includeSuperseded === 'true' ? {} : LIVE_ITEM,
        ...(scoped ? [order ? this.orderItemWhere(order) : { id: '__no_such_order__' }] : []),
        ...(q.bucket ? [bucketWhere(q.bucket)] : []),
        ...(q.status ? [{ status: q.status }] : []),
        ...(q.kind ? [{ kind: q.kind }] : []),
        ...(q.portfolioId ? [{ portfolioId: q.portfolioId }] : []),
        ...(q.date ? [{ batch: { businessDate: dateOnly(q.date) } }] : []),
        ...(search
          ? [
              {
                OR: [
                  { tradeReference: { contains: search, mode: 'insensitive' as const } },
                  { ticker: { contains: search, mode: 'insensitive' as const } },
                  { portfolio: { ref: { contains: search, mode: 'insensitive' as const } } },
                  { portfolio: { name: { contains: search, mode: 'insensitive' as const } } },
                  { execution: { ref: { contains: search, mode: 'insensitive' as const } } },
                  { dayEnd: { ref: { contains: search, mode: 'insensitive' as const } } },
                  { transaction: { ref: { contains: search, mode: 'insensitive' as const } } },
                ],
              },
            ]
          : []),
      ],
    };
    const orderBy = buildOrderBy<Prisma.ReconciliationItemOrderByWithRelationInput>(
      q,
      {
        updatedAt: (d) => ({ updatedAt: d }),
        createdAt: (d) => ({ createdAt: d }),
        status: (d) => ({ status: d }),
        kind: (d) => ({ kind: d }),
        tradeReference: (d) => ({ tradeReference: d }),
        ticker: (d) => ({ ticker: d }),
        portfolio: (d) => ({ portfolio: { ref: d } }),
      },
      { updatedAt: 'desc' },
    );
    const [rows, total] = await Promise.all([
      this.prisma.reconciliationItem.findMany({ where, orderBy, ...pageArgs(q), include: LIST_INCLUDE }),
      this.prisma.reconciliationItem.count({ where }),
    ]);
    return paged(rows.map(mapRow), total, q);
  }

  // ── detail ──────────────────────────────────────────────────────────────────
  async detail(id: string) {
    const item = await this.prisma.reconciliationItem.findUnique({
      where: { id },
      include: {
        batch: { select: { id: true, ref: true, businessDate: true } },
        portfolio: { select: { id: true, ref: true, name: true, baseCurrency: true } },
        exceptions: { orderBy: { createdAt: 'asc' } },
        transaction: { include: { security: { select: { ticker: true, name: true } } } },
        execution: { include: { custodianAccount: { include: { custodianOrg: { select: { id: true, name: true } }, portfolio: { select: { ref: true, name: true } } } } } },
        dayEnd: { include: { custodianAccount: { include: { custodianOrg: { select: { id: true, name: true } }, portfolio: { select: { ref: true, name: true } } } } } },
      },
    });
    if (!item) throw new NotFoundException('Reconciliation item not found');

    let submission: Record<string, unknown> | null = null;
    const entityFilters: Prisma.AuditEventWhereInput[] = [{ entityType: 'ReconciliationItem', entityId: item.id }];
    if (item.execution) {
      const e = item.execution;
      entityFilters.push({ entityType: 'CustodianExecution', entityId: e.id });
      submission = {
        kind: 'EXECUTION',
        id: e.id,
        ref: e.ref,
        version: e.version,
        isCurrent: e.isCurrent,
        reconStatus: e.reconStatus,
        correctionReason: e.correctionReason,
        custodian: e.custodianAccount.custodianOrg,
        account: { id: e.custodianAccount.id, accountNumber: e.custodianAccount.accountNumber, name: e.custodianAccount.name },
        submittedByName: e.submittedByName,
        createdAt: e.createdAt.toISOString(),
        rawPayload: e.rawPayload,
        document: null,
      };
    } else if (item.dayEnd) {
      const d = item.dayEnd;
      entityFilters.push({ entityType: 'CustodianDayEnd', entityId: d.id });
      const doc = d.documentId
        ? await this.prisma.document.findUnique({
            where: { id: d.documentId },
            select: { id: true, title: true, versions: { orderBy: { versionNo: 'desc' }, take: 1, select: { fileName: true, mimeType: true, sizeBytes: true, sha256: true, versionNo: true } } },
          })
        : null;
      const dv = doc?.versions[0];
      submission = {
        kind: 'DAY_END',
        id: d.id,
        ref: d.ref,
        version: d.version,
        isCurrent: d.isCurrent,
        reconStatus: d.reconStatus,
        custodian: d.custodianAccount.custodianOrg,
        account: { id: d.custodianAccount.id, accountNumber: d.custodianAccount.accountNumber, name: d.custodianAccount.name },
        submittedByName: d.submittedByName,
        createdAt: d.createdAt.toISOString(),
        fileName: d.fileName,
        fileSha256: d.fileSha256,
        rawPayload: d.rawPayload,
        document: doc && dv ? { id: doc.id, title: doc.title, fileName: dv.fileName, mimeType: dv.mimeType, sizeBytes: dv.sizeBytes, sha256: dv.sha256, version: dv.versionNo } : null,
      };
    }

    const events = await this.prisma.auditEvent.findMany({ where: { OR: entityFilters }, orderBy: { createdAt: 'asc' }, take: 100 });
    const timeline = events.map((ev) => {
      const meta = (ev.metadata ?? {}) as Record<string, unknown>;
      const after = (ev.after ?? {}) as Record<string, unknown>;
      let title = TIMELINE_TITLES[ev.action]?.title ?? ev.action;
      let tone = TIMELINE_TITLES[ev.action]?.tone ?? 'neutral';
      let body: string | undefined;
      if (ev.action === 'RECON_ITEM_UPDATED') {
        const st = after.status as ReconStatus | undefined;
        title = st ? `Reconciliation: ${RECON_STATUS_LABELS[st] ?? st}` : 'Reconciliation updated';
        tone = st ? RECON_STATUS_TONES[st] : 'neutral';
        body = typeof meta.summary === 'string' ? meta.summary : undefined;
        if (typeof meta.batchRef === 'string') body = `${meta.batchRef}${body ? ': ' + body : ''}`;
      } else if (ev.action === 'RECON_EXCEPTION_RESOLVED') {
        const ex = (after.exception ?? {}) as Record<string, unknown>;
        body = [ex.type, ex.resolutionNote].filter(Boolean).join(': ');
      } else if (ev.action === 'RECON_RESOLUTION_PROPOSED') {
        const ex = (after.exception ?? {}) as Record<string, unknown>;
        const code = typeof ex.proposedCode === 'string' ? (RECON_RESOLUTION_LABELS[ex.proposedCode as ReconResolutionCode] ?? ex.proposedCode) : null;
        body = [ex.type, code, ex.proposedNote, ex.proposedEvidenceRef ? `evidence ${String(ex.proposedEvidenceRef)}` : null].filter(Boolean).join(': ');
      } else if (ev.action === 'RECON_NOTE_ADDED') {
        body = typeof meta.note === 'string' ? meta.note : undefined;
      } else if (typeof meta.reason === 'string') body = meta.reason;
      else if (ev.action.startsWith('CUSTODIAN_') && typeof meta.supersedes === 'string') body = `Supersedes ${meta.supersedes}`;
      return { id: ev.id, title, tone, body, at: ev.createdAt.toISOString(), actor: (meta.actorName as string) ?? ev.actorEmail ?? null };
    });

    const tx = item.transaction;
    return {
      id: item.id,
      kind: item.kind,
      status: item.status,
      batch: { id: item.batch.id, ref: item.batch.ref, businessDate: toISODate(item.batch.businessDate) },
      portfolio: item.portfolio,
      tradeReference: item.tradeReference,
      ticker: item.ticker,
      currency: item.currency,
      matchKey: item.matchKey,
      superseded: item.execution ? !item.execution.isCurrent : item.dayEnd ? !item.dayEnd.isCurrent : false,
      source: item.sourceSnapshot,
      internal: item.internalSnapshot,
      differences: item.differences ?? [],
      primaryDifference: primaryDifference(item.differences),
      exceptions: item.exceptions.map((x) => ({
        id: x.id,
        type: x.type,
        description: x.description,
        expected: x.expected,
        actual: x.actual,
        status: x.status,
        resolutionNote: x.resolutionNote,
        resolvedById: x.resolvedById,
        resolvedByName: x.resolvedByName,
        resolvedAt: x.resolvedAt?.toISOString() ?? null,
        resolutionCode: x.resolutionCode,
        resolutionLabel: x.resolutionCode ? (RECON_RESOLUTION_LABELS[x.resolutionCode as ReconResolutionCode] ?? x.resolutionCode) : null,
        /** cash and holdings breaks are closed only by propose (maker) then confirm (a different checker) */
        requiresChecker: (RECON_CHECKER_EXCEPTION_TYPES as readonly string[]).includes(x.type),
        proposal: x.proposedAt
          ? {
              code: x.proposedCode,
              codeLabel: x.proposedCode ? (RECON_RESOLUTION_LABELS[x.proposedCode as ReconResolutionCode] ?? x.proposedCode) : null,
              note: x.proposedNote,
              evidenceRef: x.proposedEvidenceRef,
              proposedById: x.proposedById,
              proposedByName: x.proposedByName,
              proposedAt: x.proposedAt.toISOString(),
            }
          : null,
        reopenedAt: x.reopenedAt?.toISOString() ?? null,
        reopenCount: x.reopenCount,
        createdAt: x.createdAt.toISOString(),
      })),
      openExceptions: item.exceptions.filter((x) => x.status === 'OPEN').length,
      submission,
      transaction: tx
        ? {
            id: tx.id,
            ref: tx.ref,
            tradeReference: tx.tradeReference,
            side: tx.side,
            ticker: tx.security?.ticker ?? null,
            security: tx.security?.name ?? null,
            quantity: tx.quantity,
            price: tx.price,
            amount: tx.amount,
            currency: tx.currency,
            tradeDate: toISODate(tx.tradeDate),
            settlementDate: tx.settlementDate ? toISODate(tx.settlementDate) : null,
            broker: tx.broker,
            status: tx.status,
          }
        : null,
      timeline,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    };
  }

  // ── resolution ──────────────────────────────────────────────────────────────
  /** Records the resolution (note, user, time). Never touches internal data or the custodian's source values. */
  async resolveException(ctx: RequestContext, exceptionId: string, note: string) {
    const ex = await this.prisma.reconciliationException.findUnique({ where: { id: exceptionId }, include: { item: true } });
    if (!ex) throw new NotFoundException('Exception not found');
    if (ex.status === 'RESOLVED') throw new ConflictException('This exception has already been resolved.');
    if ((RECON_CHECKER_EXCEPTION_TYPES as readonly string[]).includes(ex.type)) {
      throw new ConflictException('A cash or holdings break cannot be closed with a note alone. One person proposes the resolution (code, note and, where one exists, the posted evidence) and a different person with reconciliation.resolve confirms it.');
    }
    return this.closeException(ctx, ex, { note, code: null });
  }

  /** Close an exception (and its item when nothing else is open). Used by the single-step resolve and by the checker's confirmation. */
  private async closeException(
    ctx: RequestContext,
    ex: Prisma.ReconciliationExceptionGetPayload<{ include: { item: true } }>,
    r: { note: string; code: ReconResolutionCode | null; proposal?: { byName: string | null; byId: string | null; evidenceRef: string | null } },
  ) {
    const exceptionId = ex.id;
    const note = r.note;
    return this.prisma.$transaction(async (tx) => {
      const resolvedAt = new Date();
      const updated = await tx.reconciliationException.update({
        where: { id: exceptionId },
        data: { status: 'RESOLVED', resolutionNote: note, resolutionCode: r.code, resolvedById: ctx.userId, resolvedByName: ctx.name, resolvedAt },
      });
      const open = await tx.reconciliationException.count({ where: { itemId: ex.itemId, status: 'OPEN' } });
      let itemStatus = ex.item.status;
      if (open === 0) {
        itemStatus = 'RESOLVED';
        await tx.reconciliationItem.update({ where: { id: ex.itemId }, data: { status: 'RESOLVED' } });
        if (ex.item.executionId) await tx.custodianExecution.update({ where: { id: ex.item.executionId }, data: { reconStatus: 'RESOLVED' } });
        if (ex.item.dayEndId) await tx.custodianDayEndSubmission.update({ where: { id: ex.item.dayEndId }, data: { reconStatus: 'RESOLVED' } });
      }
      await this.audit.record(
        {
          ctx,
          entityType: 'ReconciliationItem',
          entityId: ex.itemId,
          action: 'RECON_EXCEPTION_RESOLVED',
          before: { exception: { id: ex.id, type: ex.type, status: 'OPEN' }, itemStatus: ex.item.status },
          after: { exception: { id: ex.id, type: ex.type, status: 'RESOLVED', resolutionNote: note, resolutionCode: r.code }, itemStatus },
          metadata: { actorName: ctx.name, openRemaining: open, ...(r.proposal ? { proposedBy: r.proposal.byName, proposedById: r.proposal.byId, evidenceRef: r.proposal.evidenceRef, independent: true } : {}) },
        },
        tx,
      );
      return {
        exception: { ...updated, resolvedAt: resolvedAt.toISOString(), createdAt: updated.createdAt.toISOString() },
        item: { id: ex.itemId, status: itemStatus },
        itemResolved: open === 0,
        openRemaining: open,
      };
    });
  }

  // ── maker-checker closure ───────────────────────────────────────────────────
  /**
   * Maker: propose how a break is resolved (a code, a note and the posted evidence reference when one exists). The exception stays OPEN and
   * the item stays a break until a different person confirms. Cash and holdings breaks can only be closed this way.
   */
  async proposeResolution(ctx: RequestContext, exceptionId: string, input: { code: ReconResolutionCode; note: string; evidenceRef?: string }) {
    const ex = await this.prisma.reconciliationException.findUnique({ where: { id: exceptionId }, include: { item: true } });
    if (!ex) throw new NotFoundException('Exception not found');
    if (ex.status === 'RESOLVED') throw new ConflictException('This exception has already been resolved.');
    if (ex.proposedAt) throw new ConflictException(`A resolution was already proposed by ${ex.proposedByName ?? 'another user'} and is waiting for an independent checker. Reject it first to propose a different one.`);

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const claimed = await tx.reconciliationException.updateMany({
        where: { id: exceptionId, status: 'OPEN', proposedAt: null },
        data: { proposedCode: input.code, proposedNote: input.note, proposedEvidenceRef: input.evidenceRef || null, proposedById: ctx.userId, proposedByName: ctx.name, proposedAt: now },
      });
      if (claimed.count === 0) throw new ConflictException('This exception changed while you were proposing a resolution. Refresh and try again.');
      await this.audit.record(
        {
          ctx,
          entityType: 'ReconciliationItem',
          entityId: ex.itemId,
          action: 'RECON_RESOLUTION_PROPOSED',
          before: { exception: { id: ex.id, type: ex.type, status: 'OPEN' } },
          after: { exception: { id: ex.id, type: ex.type, status: 'OPEN', proposedCode: input.code, proposedNote: input.note, proposedEvidenceRef: input.evidenceRef || null } },
          metadata: { actorName: ctx.name, requiresChecker: (RECON_CHECKER_EXCEPTION_TYPES as readonly string[]).includes(ex.type) },
        },
        tx,
      );
      return { exceptionId, status: 'OPEN' as const, pendingConfirmation: true, proposedBy: ctx.name, proposedAt: now.toISOString() };
    });
  }

  /** Checker: a different user with reconciliation.resolve confirms the proposal, which closes the exception (and the item when nothing else is open). */
  async confirmResolution(ctx: RequestContext, exceptionId: string, checkerNote?: string) {
    const ex = await this.prisma.reconciliationException.findUnique({ where: { id: exceptionId }, include: { item: true } });
    if (!ex) throw new NotFoundException('Exception not found');
    if (ex.status === 'RESOLVED') throw new ConflictException('This exception has already been resolved.');
    if (!ex.proposedAt || !ex.proposedCode || !ex.proposedNote) throw new ConflictException('There is no proposed resolution to confirm. A maker must propose one first.');
    if (ex.proposedById === ctx.userId) {
      throw new ForbiddenException('Independent confirmation required: you proposed this resolution, so a different person must confirm it.');
    }
    const label = RECON_RESOLUTION_LABELS[ex.proposedCode as ReconResolutionCode] ?? ex.proposedCode;
    const note = `${label}: ${ex.proposedNote}${ex.proposedEvidenceRef ? ` (evidence: ${ex.proposedEvidenceRef})` : ''}${checkerNote ? ` Checker: ${checkerNote}` : ''}`;
    return this.closeException(ctx, ex, { note, code: ex.proposedCode as ReconResolutionCode, proposal: { byName: ex.proposedByName, byId: ex.proposedById, evidenceRef: ex.proposedEvidenceRef } });
  }

  /** Checker (or the proposer) withdraws a proposal with a reason; the exception stays open and a new proposal can be made. */
  async rejectResolution(ctx: RequestContext, exceptionId: string, reason: string) {
    const ex = await this.prisma.reconciliationException.findUnique({ where: { id: exceptionId } });
    if (!ex) throw new NotFoundException('Exception not found');
    if (ex.status === 'RESOLVED') throw new ConflictException('This exception has already been resolved.');
    if (!ex.proposedAt) throw new ConflictException('There is no proposed resolution to reject.');
    return this.prisma.$transaction(async (tx) => {
      const cleared = await tx.reconciliationException.updateMany({
        where: { id: exceptionId, status: 'OPEN', proposedAt: { not: null } },
        data: { proposedCode: null, proposedNote: null, proposedEvidenceRef: null, proposedById: null, proposedByName: null, proposedAt: null },
      });
      if (cleared.count === 0) throw new ConflictException('The proposal was already confirmed or withdrawn.');
      await this.audit.record(
        {
          ctx,
          entityType: 'ReconciliationItem',
          entityId: ex.itemId,
          action: 'RECON_RESOLUTION_REJECTED',
          before: { exception: { id: ex.id, type: ex.type, proposedCode: ex.proposedCode, proposedNote: ex.proposedNote, proposedBy: ex.proposedByName } },
          after: { exception: { id: ex.id, type: ex.type, status: 'OPEN' } },
          metadata: { actorName: ctx.name, reason },
        },
        tx,
      );
      return { exceptionId, status: 'OPEN' as const, pendingConfirmation: false };
    });
  }

  async addNote(ctx: RequestContext, itemId: string, note: string) {
    const item = await this.prisma.reconciliationItem.findUnique({ where: { id: itemId }, select: { id: true } });
    if (!item) throw new NotFoundException('Reconciliation item not found');
    await this.audit.record({ ctx, entityType: 'ReconciliationItem', entityId: itemId, action: 'RECON_NOTE_ADDED', metadata: { note, actorName: ctx.name } });
    return { ok: true };
  }

  // ── counterparty query ──────────────────────────────────────────────────────
  /** Notifies the custodian organisation that holds the item's account and records the query in the audit trail. */
  async queryCounterparty(ctx: RequestContext, itemId: string, message: string) {
    const accountSelect = { custodianOrgId: true, accountNumber: true, custodianOrg: { select: { name: true } } } as const;
    const item = await this.prisma.reconciliationItem.findUnique({
      where: { id: itemId },
      include: {
        batch: { select: { ref: true } },
        execution: { select: { custodianAccount: { select: accountSelect } } },
        dayEnd: { select: { custodianAccount: { select: accountSelect } } },
      },
    });
    if (!item) throw new NotFoundException('Reconciliation item not found');

    let account = (item.execution ?? item.dayEnd)?.custodianAccount ?? null;
    if (!account && item.portfolioId) {
      // internal-only item: the custodian that holds this portfolio's account is the counterparty
      account = await this.prisma.custodianAccount.findUnique({ where: { portfolioId: item.portfolioId }, select: accountSelect });
    }
    if (!account) throw new BadRequestException('No counterparty is linked to this item, so there is nobody to query.');
    const target = account;

    const subject = item.tradeReference ?? item.ticker ?? item.kind;
    await this.prisma.$transaction(async (tx) => {
      await this.notifications.notify(
        {
          organisationId: target.custodianOrgId,
          type: 'RECON_QUERY',
          title: `Query from Matanho: ${subject}`,
          body: message,
          link: '/custodian',
          entityType: 'ReconciliationItem',
          entityId: item.id,
        },
        tx,
      );
      await this.audit.record(
        { ctx, entityType: 'ReconciliationItem', entityId: item.id, action: 'RECON_COUNTERPARTY_QUERIED', metadata: { actorName: ctx.name, message, custodian: target.custodianOrg.name, account: target.accountNumber, batchRef: item.batch.ref } },
        tx,
      );
    });
    return { ok: true };
  }

  // ── source health ───────────────────────────────────────────────────────────
  /** Per custodian feed: accounts, latest submission time and how many current records still wait for matching. */
  async sourceHealth() {
    const [accounts, execMax, dayMax, execPending, dayPending] = await Promise.all([
      this.prisma.custodianAccount.findMany({ select: { id: true, accountNumber: true, custodianOrgId: true, custodianOrg: { select: { name: true } } }, orderBy: { accountNumber: 'asc' } }),
      this.prisma.custodianExecution.groupBy({ by: ['custodianAccountId'], where: { isCurrent: true }, _max: { createdAt: true } }),
      this.prisma.custodianDayEndSubmission.groupBy({ by: ['custodianAccountId'], where: { isCurrent: true }, _max: { createdAt: true } }),
      this.prisma.custodianExecution.groupBy({ by: ['custodianAccountId'], where: { isCurrent: true, reconStatus: 'NOT_STARTED' }, _count: { _all: true } }),
      this.prisma.custodianDayEndSubmission.groupBy({ by: ['custodianAccountId'], where: { isCurrent: true, reconStatus: 'NOT_STARTED' }, _count: { _all: true } }),
    ]);
    const lastBy = new Map<string, Date>();
    for (const r of [...execMax, ...dayMax]) {
      const at = r._max.createdAt;
      if (!at) continue;
      const cur = lastBy.get(r.custodianAccountId);
      if (!cur || at > cur) lastBy.set(r.custodianAccountId, at);
    }
    const pendingBy = new Map<string, number>();
    for (const r of [...execPending, ...dayPending]) pendingBy.set(r.custodianAccountId, (pendingBy.get(r.custodianAccountId) ?? 0) + r._count._all);

    const FEED_FRESH_MS = 3 * 24 * 3600 * 1000;
    const now = Date.now();
    const byOrg = new Map<string, { custodianId: string; name: string; accounts: Array<{ accountNumber: string; lastSubmissionAt: string | null; pending: number }> }>();
    for (const a of accounts) {
      const row = byOrg.get(a.custodianOrgId) ?? { custodianId: a.custodianOrgId, name: a.custodianOrg.name, accounts: [] };
      row.accounts.push({ accountNumber: a.accountNumber, lastSubmissionAt: lastBy.get(a.id)?.toISOString() ?? null, pending: pendingBy.get(a.id) ?? 0 });
      byOrg.set(a.custodianOrgId, row);
    }
    const feeds = [...byOrg.values()].map((o) => {
      const last = o.accounts.map((a) => a.lastSubmissionAt).filter((x): x is string => !!x).sort().pop() ?? null;
      const status: 'LIVE' | 'STALE' | 'NONE' = !last ? 'NONE' : now - Date.parse(last) <= FEED_FRESH_MS ? 'LIVE' : 'STALE';
      return { ...o, lastSubmissionAt: last, pending: o.accounts.reduce((a, x) => a + x.pending, 0), status };
    });
    return { feeds, live: feeds.filter((f) => f.status === 'LIVE').length, total: feeds.length };
  }
}
