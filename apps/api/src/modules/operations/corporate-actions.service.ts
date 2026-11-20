import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { CorporateActionStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { CORPORATE_ACTION_PROCESSABLE, CORPORATE_ACTION_STATUSES, CORPORATE_ACTION_TYPES, CORPORATE_ACTION_TYPE_LABELS, formatMoney, type CorporateActionInput } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, money, toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { TransactionsService } from '../portfolios/transactions.service';
import { TaskGenerator } from './task-generator.service';

const statusFilter = z
  .string()
  .optional()
  .transform((s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
  .pipe(z.array(z.enum(CORPORATE_ACTION_STATUSES)).optional());

export const corporateActionListSchema = z.object({ status: statusFilter, type: z.enum(CORPORATE_ACTION_TYPES).optional(), securityId: z.string().optional() });
export type CorporateActionListQuery = z.infer<typeof corporateActionListSchema>;

export const ENTITLEMENT_BASIS =
  'Entitlements are computed from CURRENT holdings at the moment the action is created (quantity held x rate per share). Holdings on the record date are not stored, so this is an approximation: check it against the register before processing.';

const INCLUDE = { security: { select: { id: true, ticker: true, name: true, currency: true } } } satisfies Prisma.CorporateActionInclude;
type Row = Prisma.CorporateActionGetPayload<{ include: typeof INCLUDE }>;
const TX_LONG = { maxWait: 10_000, timeout: 180_000 } as const;
const TX = { maxWait: 10_000, timeout: 30_000 } as const;
const fail = (message: string, errors?: Record<string, string>) => new UnprocessableEntityException({ message, ...(errors ? { errors } : {}) });

/**
 * Corporate actions (CA-####). Only dividends can be processed; splits, rights, mergers and other actions are tracked for
 * visibility and record keeping (no entitlement or position change is calculated for them).
 */
@Injectable()
export class CorporateActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly transactions: TransactionsService,
    private readonly generator: TaskGenerator,
  ) {}

  private view(a: Row, ent: { count: number; total: string; pending: number; paid: number; cancelled: number }, names: Map<string, string>) {
    const today = todayUtc();
    const processable = CORPORATE_ACTION_PROCESSABLE.includes(a.type);
    return {
      id: a.id,
      ref: a.ref,
      security: a.security,
      type: a.type,
      typeLabel: CORPORATE_ACTION_TYPE_LABELS[a.type],
      status: a.status,
      exDate: a.exDate ? toISODate(a.exDate) : null,
      recordDate: a.recordDate ? toISODate(a.recordDate) : null,
      payDate: a.payDate ? toISODate(a.payDate) : null,
      ratePerShare: a.ratePerShare ? a.ratePerShare.toString() : null,
      currency: a.currency,
      description: a.description,
      processable,
      payable: a.status === 'ANNOUNCED' && processable && !!a.payDate && a.payDate <= today,
      daysToPay: a.payDate ? Math.round((a.payDate.getTime() - today.getTime()) / 86_400_000) : null,
      processedAt: a.processedAt,
      processedBy: a.processedById ? (names.get(a.processedById) ?? null) : null,
      createdAt: a.createdAt,
      entitlements: ent,
      basis: processable ? ENTITLEMENT_BASIS : 'Tracked only: no entitlement or position change is calculated for this type.',
    };
  }

  private async summaries(ids: string[]) {
    const out = new Map<string, { count: number; total: string; pending: number; paid: number; cancelled: number }>();
    if (!ids.length) return out;
    const g = await this.prisma.corporateActionEntitlement.groupBy({ by: ['actionId', 'status'], where: { actionId: { in: ids } }, _count: { _all: true }, _sum: { amount: true } });
    for (const id of ids) {
      const rows = g.filter((x) => x.actionId === id);
      const n = (s: string) => rows.find((x) => x.status === s)?._count._all ?? 0;
      out.set(id, { count: rows.reduce((a, r) => a + r._count._all, 0), total: rows.filter((r) => r.status !== 'CANCELLED').reduce((a, r) => a.add(D(r._sum.amount)), D(0)).toFixed(2), pending: n('PENDING'), paid: n('PAID'), cancelled: n('CANCELLED') });
    }
    return out;
  }

  private async names(ids: Array<string | null>) {
    const unique = Array.from(new Set(ids.filter((x): x is string => !!x)));
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  async list(q: CorporateActionListQuery) {
    const today = todayUtc();
    const where: Prisma.CorporateActionWhereInput = { ...(q.status?.length ? { status: { in: q.status } } : {}), ...(q.type ? { type: q.type } : {}), ...(q.securityId ? { securityId: q.securityId } : {}) };
    const [rows, counts, payable] = await Promise.all([
      this.prisma.corporateAction.findMany({ where, include: INCLUDE, orderBy: [{ status: 'asc' }, { payDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], take: 300 }),
      this.prisma.corporateAction.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.corporateAction.count({ where: { status: 'ANNOUNCED', type: { in: CORPORATE_ACTION_PROCESSABLE }, payDate: { lte: today } } }),
    ]);
    const [sums, names] = await Promise.all([this.summaries(rows.map((r) => r.id)), this.names(rows.map((r) => r.processedById))]);
    const n = (s: CorporateActionStatus) => counts.find((c) => c.status === s)?._count._all ?? 0;
    const empty = { count: 0, total: '0.00', pending: 0, paid: 0, cancelled: 0 };
    return { data: rows.map((r) => this.view(r, sums.get(r.id) ?? empty, names)), summary: { announced: n('ANNOUNCED'), payable, processed: n('PROCESSED'), cancelled: n('CANCELLED') }, basis: ENTITLEMENT_BASIS };
  }

  /** Real counts for the control-tower tile. */
  async tile() {
    const today = todayUtc();
    const in7 = new Date(today.getTime() + 7 * 86_400_000);
    const [announced, payable, upcoming] = await Promise.all([
      this.prisma.corporateAction.count({ where: { status: 'ANNOUNCED' } }),
      this.prisma.corporateAction.count({ where: { status: 'ANNOUNCED', type: { in: CORPORATE_ACTION_PROCESSABLE }, payDate: { lte: today } } }),
      this.prisma.corporateAction.count({ where: { status: 'ANNOUNCED', payDate: { gt: today, lte: in7 } } }),
    ]);
    return { announced, payable, upcoming7: upcoming };
  }

  private async load(id: string): Promise<Row> {
    const a = await this.prisma.corporateAction.findUnique({ where: { id }, include: INCLUDE });
    if (!a) throw new NotFoundException('Corporate action not found');
    return a;
  }

  async get(id: string) {
    const a = await this.load(id);
    const [entitlements, sums, names] = await Promise.all([
      this.prisma.corporateActionEntitlement.findMany({ where: { actionId: id }, orderBy: { portfolio: { ref: 'asc' } }, include: { portfolio: { select: { id: true, ref: true, name: true, baseCurrency: true } }, transaction: { select: { ref: true } } } }),
      this.summaries([id]),
      this.names([a.processedById]),
    ]);
    return {
      ...this.view(a, sums.get(id) ?? { count: 0, total: '0.00', pending: 0, paid: 0, cancelled: 0 }, names),
      entitlementRows: entitlements.map((e) => ({
        id: e.id,
        portfolio: { id: e.portfolio.id, ref: e.portfolio.ref, name: e.portfolio.name, baseCurrency: e.portfolio.baseCurrency },
        quantity: e.quantity.toString(),
        amount: e.amount.toFixed(2),
        currency: a.currency,
        status: e.status,
        transactionRef: e.transaction?.ref ?? null,
        currencyMatch: e.portfolio.baseCurrency === a.currency,
        note: e.status === 'CANCELLED' && a.status === 'PROCESSED' ? `Skipped: portfolio is held in ${e.portfolio.baseCurrency}, the dividend is in ${a.currency}` : e.status === 'CANCELLED' ? 'Cancelled with the action' : e.portfolio.baseCurrency !== a.currency ? `Will be skipped: portfolio is held in ${e.portfolio.baseCurrency}` : null,
      })),
    };
  }

  async create(ctx: RequestContext, input: CorporateActionInput) {
    const security = await this.prisma.security.findUnique({ where: { id: input.securityId }, select: { id: true, ticker: true, name: true, assetClass: true, isActive: true } });
    if (!security || !security.isActive) throw fail('Security not found', { securityId: 'Select an active security' });
    if (security.assetClass === 'CASH') throw fail('Cash lines have no corporate actions', { securityId: 'Select a non-cash security' });
    if (input.exDate && input.recordDate && input.exDate > input.recordDate) throw fail('The ex-date cannot be after the record date', { exDate: 'Must be on or before the record date' });
    if (input.recordDate && input.payDate && input.payDate < input.recordDate) throw fail('The payment date cannot be before the record date', { payDate: 'Must be on or after the record date' });
    const dividend = input.type === 'DIVIDEND';
    const ref = await this.refs.generic('CA', 4);

    const created = await this.prisma.$transaction(async (tx) => {
      const a = await tx.corporateAction.create({
        data: {
          ref,
          securityId: security.id,
          type: input.type,
          exDate: input.exDate ? dateOnly(input.exDate) : null,
          recordDate: input.recordDate ? dateOnly(input.recordDate) : null,
          payDate: input.payDate ? dateOnly(input.payDate) : null,
          ratePerShare: input.ratePerShare ?? null,
          currency: input.currency,
          description: input.description ?? null,
          createdById: ctx.userId,
        },
        include: INCLUDE,
      });
      let entitlements = 0;
      let total = D(0);
      let dropped = 0;
      if (dividend && input.ratePerShare !== undefined) {
        const holdings = await tx.holding.findMany({ where: { securityId: security.id, quantity: { gt: 0 }, portfolio: { status: 'ACTIVE' } }, select: { portfolioId: true, quantity: true } });
        const rows = holdings.map((h) => ({ actionId: a.id, portfolioId: h.portfolioId, quantity: h.quantity, amount: money(h.quantity.mul(D(input.ratePerShare))) })).filter((r) => r.amount.gt(0));
        dropped = holdings.length - rows.length;
        if (rows.length) await tx.corporateActionEntitlement.createMany({ data: rows });
        entitlements = rows.length;
        total = rows.reduce((acc, r) => acc.add(r.amount), D(0));
      }
      await this.audit.record(
        {
          ctx,
          entityType: 'CorporateAction',
          entityId: a.id,
          action: 'CORPORATE_ACTION_CREATED',
          after: { ref, ticker: security.ticker, type: a.type, exDate: input.exDate ?? null, recordDate: input.recordDate ?? null, payDate: input.payDate ?? null, ratePerShare: input.ratePerShare ?? null, currency: a.currency, entitlements, totalAmount: total.toFixed(2) },
          metadata: dividend ? { basis: 'current holdings', droppedZeroAmount: dropped } : { trackedOnly: true },
        },
        tx,
      );
      return a;
    }, TX);
    return this.get(created.id);
  }

  async process(ctx: RequestContext, id: string) {
    const a = await this.load(id);
    if (a.status !== 'ANNOUNCED') throw new ConflictException(`${a.ref} is ${a.status.toLowerCase()}; only an announced action can be processed.`);
    if (!CORPORATE_ACTION_PROCESSABLE.includes(a.type)) throw fail(`${CORPORATE_ACTION_TYPE_LABELS[a.type]} actions are tracked only: there is nothing to process.`);
    const today = todayUtc();
    if (!a.payDate || a.payDate > today) throw new ConflictException(`${a.ref} cannot be processed before its payment date${a.payDate ? ` (${toISODate(a.payDate)})` : ''}.`);

    const result = await this.prisma.$transaction(async (tx) => {
      // claim the action first: a concurrent process or cancel loses (409) and a failure below rolls this back with everything else
      const claim = await tx.corporateAction.updateMany({ where: { id, status: 'ANNOUNCED' }, data: { status: 'PROCESSED', processedAt: new Date(), processedById: ctx.userId } });
      if (claim.count === 0) throw new ConflictException(`${a.ref} was processed or cancelled by someone else. Reload and check its status.`);
      const entitlements = await tx.corporateActionEntitlement.findMany({ where: { actionId: id, status: 'PENDING' }, include: { portfolio: { select: { id: true, ref: true, baseCurrency: true, status: true } } }, orderBy: { portfolio: { ref: 'asc' } } });
      const paid: Array<{ portfolio: string; amount: string; transaction: string }> = [];
      const skipped: Array<{ portfolio: string; reason: string }> = [];
      let totalPaid = D(0);
      for (const e of entitlements) {
        if (e.portfolio.baseCurrency !== a.currency) {
          await tx.corporateActionEntitlement.update({ where: { id: e.id }, data: { status: 'CANCELLED' } });
          skipped.push({ portfolio: e.portfolio.ref, reason: `Portfolio is held in ${e.portfolio.baseCurrency}; the dividend is in ${a.currency}` });
          continue;
        }
        if (e.portfolio.status !== 'ACTIVE') {
          await tx.corporateActionEntitlement.update({ where: { id: e.id }, data: { status: 'CANCELLED' } });
          skipped.push({ portfolio: e.portfolio.ref, reason: `Portfolio is ${e.portfolio.status.toLowerCase().replace('_', ' ')}` });
          continue;
        }
        const txn = await this.transactions.record(
          ctx,
          {
            portfolioId: e.portfolioId,
            type: 'DIVIDEND',
            securityId: a.securityId,
            amount: e.amount.toNumber(),
            currency: a.currency as 'USD',
            tradeDate: toISODate(a.payDate as Date),
            tradeReference: `${a.ref}-${e.portfolio.ref}`,
            notes: `Dividend ${a.ref}: ${a.security.ticker} ${e.quantity.toString()} shares x ${a.ratePerShare?.toString() ?? '?'} ${a.currency}`,
            status: 'COMPLETED',
          },
          tx,
        );
        await tx.corporateActionEntitlement.update({ where: { id: e.id }, data: { status: 'PAID', transactionId: txn.id } });
        paid.push({ portfolio: e.portfolio.ref, amount: e.amount.toFixed(2), transaction: txn.ref });
        totalPaid = totalPaid.add(e.amount);
      }
      await this.audit.record(
        {
          ctx,
          entityType: 'CorporateAction',
          entityId: id,
          action: 'CORPORATE_ACTION_PROCESSED',
          before: { status: 'ANNOUNCED' },
          after: { status: 'PROCESSED', ref: a.ref, ticker: a.security.ticker, paid: paid.length, skipped: skipped.length, totalPaid: totalPaid.toFixed(2), currency: a.currency },
          metadata: { paid, skipped },
        },
        tx,
      );
      await this.generator.clearCorporateAction(tx, id, ctx);
      return { paid, skipped, totalPaid: totalPaid.toFixed(2) };
    }, TX_LONG);
    return { action: await this.get(id), ...result, summary: `${result.paid.length} portfolio${result.paid.length === 1 ? '' : 's'} paid ${formatMoney(result.totalPaid, a.currency)}${result.skipped.length ? `; ${result.skipped.length} skipped` : ''}.` };
  }

  async cancel(ctx: RequestContext, id: string) {
    const a = await this.load(id);
    if (a.status !== 'ANNOUNCED') throw new ConflictException(`${a.ref} is ${a.status.toLowerCase()}; only an announced action can be cancelled.`);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.corporateAction.updateMany({ where: { id, status: 'ANNOUNCED' }, data: { status: 'CANCELLED' } });
      if (res.count === 0) throw new ConflictException(`${a.ref} was processed or cancelled by someone else. Reload and check its status.`);
      const ent = await tx.corporateActionEntitlement.updateMany({ where: { actionId: id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      await this.audit.record({ ctx, entityType: 'CorporateAction', entityId: id, action: 'CORPORATE_ACTION_CANCELLED', before: { status: 'ANNOUNCED' }, after: { status: 'CANCELLED', ref: a.ref, entitlementsCancelled: ent.count } }, tx);
      await this.generator.clearCorporateAction(tx, id, ctx);
    }, TX);
    return this.get(id);
  }
}
