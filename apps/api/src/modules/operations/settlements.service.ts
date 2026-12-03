import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, SettlementStatus } from '@prisma/client';
import { z } from 'zod';
import { SETTLEMENT_STATUSES, SETTLEMENT_STATUS_LABELS, formatMoney } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TaskGenerator } from './task-generator.service';

const statusFilter = z
  .string()
  .optional()
  .transform((s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
  .pipe(z.array(z.enum(SETTLEMENT_STATUSES)).optional());

export const settlementListSchema = z.object({
  status: statusFilter,
  portfolioId: z.string().optional(),
  q: z.string().trim().max(100).optional(),
});
export type SettlementListQuery = z.infer<typeof settlementListSchema>;

const INCLUDE = {
  portfolio: { select: { id: true, ref: true, name: true } },
  transaction: { select: { ref: true, tradeReference: true, broker: true, security: { select: { id: true, ticker: true, name: true } } } },
} satisfies Prisma.SettlementInclude;
type Row = Prisma.SettlementGetPayload<{ include: typeof INCLUDE }>;

const UNSETTLED: SettlementStatus[] = ['PENDING', 'INSTRUCTED'];
const TX = { maxWait: 10_000, timeout: 30_000 } as const;
const label = (s: SettlementStatus) => SETTLEMENT_STATUS_LABELS[s].toLowerCase();

/**
 * Settlement tracking for completed trades. A Settlement row is created in the same transaction as the trade (see
 * TransactionsService.record) with a settlement date from the `operations.settlementLag` setting.
 *
 *   PENDING ──instruct──▶ INSTRUCTED ──settle──▶ SETTLED
 *      │ ▲                    │
 *      └─┴────── fail ────────┘  (FAILED can be instructed again)
 *
 * Settling here records that cash and securities moved at the custodian: holdings and cash were already booked on the trade date
 * (the platform's simplified valuation model), so no balance changes. A failure raises an operations task.
 */
@Injectable()
export class SettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly generator: TaskGenerator,
    private readonly notifications: NotificationsService,
  ) {}

  private view(s: Row) {
    const today = todayUtc();
    const unsettled = UNSETTLED.includes(s.status);
    const daysToSettle = Math.round((s.settlementDate.getTime() - today.getTime()) / 86_400_000);
    return {
      id: s.id,
      transactionRef: s.transaction.ref,
      tradeReference: s.transaction.tradeReference,
      portfolio: s.portfolio,
      security: s.transaction.security,
      side: s.side,
      tradeDate: toISODate(s.tradeDate),
      settlementDate: toISODate(s.settlementDate),
      amount: s.amount.toFixed(2),
      currency: s.currency,
      status: s.status,
      counterparty: s.counterparty ?? s.transaction.broker ?? null,
      failReason: s.failReason,
      instructedAt: s.instructedAt,
      settledAt: s.settledAt,
      overdue: unsettled && s.settlementDate < today,
      daysToSettle,
      createdAt: s.createdAt,
    };
  }

  /** `opts.limit` replaces the page's cap of 400 rows (an export asks for the whole filtered result). */
  async list(q: SettlementListQuery, opts?: { limit?: number }) {
    const today = todayUtc();
    const where: Prisma.SettlementWhereInput = {
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}),
      ...(q.q
        ? {
            OR: [
              { portfolio: { ref: { contains: q.q, mode: 'insensitive' } } },
              { portfolio: { name: { contains: q.q, mode: 'insensitive' } } },
              { transaction: { ref: { contains: q.q, mode: 'insensitive' } } },
              { transaction: { tradeReference: { contains: q.q, mode: 'insensitive' } } },
              { transaction: { security: { ticker: { contains: q.q, mode: 'insensitive' } } } },
              { counterparty: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, grouped, overdue] = await Promise.all([
      this.prisma.settlement.findMany({ where, include: INCLUDE, orderBy: [{ settlementDate: 'desc' }, { createdAt: 'desc' }], take: opts?.limit ?? 400 }),
      this.prisma.settlement.groupBy({ by: ['status', 'currency'], _count: { _all: true }, _sum: { amount: true } }),
      this.prisma.settlement.count({ where: { status: { in: UNSETTLED }, settlementDate: { lt: today } } }),
    ]);
    return { data: rows.map((r) => this.view(r)), summary: this.summarise(grouped, overdue) };
  }

  /** Exposure = trades booked but not yet settled at the custodian (pending, instructed and failed). One headline currency (USD); others are listed. */
  private summarise(grouped: Array<{ status: SettlementStatus; currency: string; _count: { _all: number }; _sum: { amount: Prisma.Decimal | null } }>, overdue: number) {
    const by = (s: SettlementStatus) => grouped.filter((g) => g.status === s);
    const count = (s: SettlementStatus) => by(s).reduce((a, g) => a + g._count._all, 0);
    const open = grouped.filter((g) => g.status !== 'SETTLED');
    const usd = open.filter((g) => g.currency === 'USD').reduce((a, g) => a.add(D(g._sum.amount)), D(0));
    return {
      pending: count('PENDING'),
      instructed: count('INSTRUCTED'),
      settled: count('SETTLED'),
      failed: count('FAILED'),
      overdue,
      unsettledCount: count('PENDING') + count('INSTRUCTED') + count('FAILED'),
      exposureAmount: usd.toFixed(2),
      exposureCurrency: 'USD',
      otherCurrencies: Array.from(new Set(open.filter((g) => g.currency !== 'USD').map((g) => g.currency))),
    };
  }

  /** Real settlement exposure for the Operations control tower (unsettled amount and count, fails, overdue). */
  async exposure() {
    const today = todayUtc();
    const [grouped, overdue] = await Promise.all([
      this.prisma.settlement.groupBy({ by: ['status', 'currency'], _count: { _all: true }, _sum: { amount: true } }),
      this.prisma.settlement.count({ where: { status: { in: UNSETTLED }, settlementDate: { lt: today } } }),
    ]);
    return this.summarise(grouped, overdue);
  }

  private async load(id: string): Promise<Row> {
    const s = await this.prisma.settlement.findUnique({ where: { id }, include: INCLUDE });
    if (!s) throw new NotFoundException('Settlement not found');
    return s;
  }

  /** Guarded transition: the update only applies while the row is still in one of the allowed states (409 otherwise, also under a race). */
  private async transition(
    ctx: RequestContext,
    id: string,
    spec: { from: SettlementStatus[]; to: SettlementStatus; verb: string; action: string; data: Prisma.SettlementUncheckedUpdateManyInput; metadata?: Record<string, unknown>; notify?: boolean },
  ) {
    const s = await this.load(id);
    if (!spec.from.includes(s.status)) throw new ConflictException(`Settlement of ${s.transaction.ref} is ${label(s.status)}; it cannot be ${spec.verb}.`);
    const row = await this.prisma.$transaction(async (tx) => {
      const res = await tx.settlement.updateMany({ where: { id, status: { in: spec.from } }, data: { status: spec.to, ...spec.data } });
      if (res.count === 0) throw new ConflictException(`Settlement of ${s.transaction.ref} changed while you were working on it. Reload and try again.`);
      await this.audit.record(
        {
          ctx,
          entityType: 'Settlement',
          entityId: id,
          action: spec.action,
          before: { status: s.status, counterparty: s.counterparty, failReason: s.failReason },
          after: { status: spec.to, transaction: s.transaction.ref, portfolio: s.portfolio.ref, amount: s.amount.toFixed(2), currency: s.currency, ...spec.data },
          metadata: spec.metadata,
        },
        tx,
      );
      // the task for a failed / overdue settlement appears or clears in the same transaction
      await this.generator.syncSettlement(tx, id, ctx);
      if (spec.notify) {
        await this.notifications.notifyStaff(
          {
            type: 'SETTLEMENT_FAILED',
            title: `Settlement failed: ${s.transaction.security?.ticker ?? s.transaction.ref}`,
            body: `${s.portfolio.ref} · ${formatMoney(s.amount.toFixed(2), s.currency)} · ${String(spec.data.failReason ?? '')}`.trim(),
            link: '/internal/operations?tab=settlements',
            entityType: 'Settlement',
            entityId: id,
          },
          tx,
        );
      }
      return tx.settlement.findUniqueOrThrow({ where: { id }, include: INCLUDE });
    }, TX);
    return this.view(row);
  }

  instruct(ctx: RequestContext, id: string, counterparty?: string) {
    return this.transition(ctx, id, {
      from: ['PENDING', 'FAILED'],
      to: 'INSTRUCTED',
      verb: 'instructed',
      action: 'SETTLEMENT_INSTRUCTED',
      data: { instructedAt: new Date(), failReason: null, settledAt: null, ...(counterparty ? { counterparty } : {}) },
    });
  }

  settle(ctx: RequestContext, id: string) {
    return this.transition(ctx, id, { from: ['INSTRUCTED'], to: 'SETTLED', verb: 'settled (instruct it first)', action: 'SETTLEMENT_SETTLED', data: { settledAt: new Date() } });
  }

  fail(ctx: RequestContext, id: string, reason: string) {
    return this.transition(ctx, id, { from: ['PENDING', 'INSTRUCTED'], to: 'FAILED', verb: 'failed', action: 'SETTLEMENT_FAILED', data: { failReason: reason }, metadata: { reason }, notify: true });
  }
}
