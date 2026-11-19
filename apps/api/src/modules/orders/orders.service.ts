import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  ORDER_OPEN_STATUSES,
  ORDER_STATUSES,
  ORDER_STATUS_LABELS,
  P,
  SIDES,
  formatQuantity,
  listQuerySchema,
  type CreateOrderInput,
  type OrderStatus,
  type PreTradeResult,
  type RecordFillInput,
  type RecordTransactionInput,
  type UpdateOrderInput,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, money, todayUtc, toISODate } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TransactionsService } from '../portfolios/transactions.service';
import { SettingsService } from '../settings/settings.service';

/** `status=APPROVED,PARTIALLY_FILLED` (comma separated) or a single status. */
const statusFilter = z
  .string()
  .optional()
  .transform((s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
  .pipe(z.array(z.enum(ORDER_STATUSES)).optional());

export const orderListSchema = listQuerySchema.extend({
  status: statusFilter,
  portfolioId: z.string().optional(),
  securityId: z.string().optional(),
  side: z.enum(SIDES).optional(),
});
export type OrderListQuery = z.infer<typeof orderListSchema>;

const ORDER_INCLUDE = {
  portfolio: { select: { id: true, ref: true, name: true, baseCurrency: true } },
  security: { select: { id: true, ticker: true, name: true, currency: true, assetClass: true, lastPrice: true, exchange: true } },
} satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

const FINAL: OrderStatus[] = ['FILLED', 'REJECTED', 'CANCELLED'];
const fail = (message: string, errors?: Record<string, string>) => new UnprocessableEntityException({ message, ...(errors ? { errors } : {}) });
const label = (s: OrderStatus) => ORDER_STATUS_LABELS[s].toLowerCase();
const num = (v: Prisma.Decimal | null | undefined) => (v ? v.toString() : null);
/** Interactive transactions run several sequential statements against a remote database: give them room (the Prisma default is 5s). */
const TX = { maxWait: 10_000, timeout: 30_000 } as const;
const six = (v: number) => D(v).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);

/**
 * Orders with maker-checker approval and manual fills.
 *
 *   DRAFT ──submit──▶ PENDING_APPROVAL ──approve──▶ APPROVED ──fill──▶ PARTIALLY_FILLED ──fill──▶ FILLED
 *     │                    └──reject──▶ REJECTED                  └──cancel (remainder)──▶ CANCELLED
 *     └─(pre-trade BLOCK: stays DRAFT, 422)
 *
 * Every transition runs inside one DB transaction with the order row locked (so concurrent approve / fill / cancel
 * serialise and a wrong state is a 409) and is audited in that same transaction. A fill posts a real TRADE through
 * TransactionsService.record in the same transaction, so holdings, cash, valuation, the fill and the order update
 * commit or roll back together.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly settings: SettingsService,
    private readonly engine: LimitEngine,
    private readonly notifications: NotificationsService,
    private readonly transactions: TransactionsService,
  ) {}

  // ── views ─────────────────────────────────────────────────────────────────
  private async names(ids: Array<string | null | undefined>) {
    const unique = Array.from(new Set(ids.filter((x): x is string => !!x)));
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private view(o: OrderRow, names: Map<string, string>) {
    const remaining = o.quantity.sub(o.filledQuantity);
    const nm = (id: string | null) => (id ? (names.get(id) ?? null) : null);
    return {
      id: o.id,
      ref: o.ref,
      status: o.status,
      portfolio: o.portfolio,
      security: { id: o.security.id, ticker: o.security.ticker, name: o.security.name, currency: o.security.currency, assetClass: o.security.assetClass, exchange: o.security.exchange, lastPrice: o.security.lastPrice.toString() },
      side: o.side,
      orderType: o.orderType,
      tif: o.tif,
      currency: o.portfolio.baseCurrency,
      quantity: o.quantity.toString(),
      limitPrice: num(o.limitPrice),
      estPrice: num(o.estPrice),
      estValue: o.estPrice ? money(o.quantity.mul(o.estPrice)).toFixed(2) : null,
      filledQuantity: o.filledQuantity.toString(),
      remainingQuantity: remaining.toString(),
      avgFillPrice: num(o.avgFillPrice),
      filledValue: o.avgFillPrice ? money(o.filledQuantity.mul(o.avgFillPrice)).toFixed(2) : null,
      limitOutcome: o.limitOutcome,
      note: o.note,
      decisionNote: o.decisionNote,
      createdById: o.createdById,
      createdBy: nm(o.createdById),
      submittedById: o.submittedById,
      submittedBy: nm(o.submittedById),
      submittedAt: o.submittedAt,
      decidedById: o.decidedById,
      decidedBy: nm(o.decidedById),
      decidedAt: o.decidedAt,
      cancelledAt: o.cancelledAt,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    };
  }

  private async viewOne(o: OrderRow) {
    return this.view(o, await this.names([o.createdById, o.submittedById, o.decidedById]));
  }

  /** Independent approval is required by the maker-checker switch, and always when a limit's action is APPROVAL. */
  private async independentApproval(o: Pick<OrderRow, 'limitOutcome'>) {
    return o.limitOutcome === 'APPROVAL' || (await this.settings.makerChecker('orders'));
  }

  // ── reads ─────────────────────────────────────────────────────────────────
  async list(q: OrderListQuery) {
    const where: Prisma.OrderWhereInput = {
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}),
      ...(q.securityId ? { securityId: q.securityId } : {}),
      ...(q.side ? { side: q.side } : {}),
      ...(q.q
        ? {
            OR: [
              { ref: { contains: q.q, mode: 'insensitive' } },
              { note: { contains: q.q, mode: 'insensitive' } },
              { security: { ticker: { contains: q.q, mode: 'insensitive' } } },
              { security: { name: { contains: q.q, mode: 'insensitive' } } },
              { portfolio: { name: { contains: q.q, mode: 'insensitive' } } },
              { portfolio: { ref: { contains: q.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const orderBy = buildOrderBy<Prisma.OrderOrderByWithRelationInput[]>(
      q,
      {
        createdAt: (d) => [{ createdAt: d }],
        ref: (d) => [{ ref: d }],
        portfolio: (d) => [{ portfolio: { ref: d } }],
        security: (d) => [{ security: { ticker: d } }],
        side: (d) => [{ side: d }],
        orderType: (d) => [{ orderType: d }],
        quantity: (d) => [{ quantity: d }],
        filledQuantity: (d) => [{ filledQuantity: d }],
        estPrice: (d) => [{ estPrice: d }],
        status: (d) => [{ status: d }, { createdAt: 'desc' }],
      },
      [{ createdAt: 'desc' }],
    );
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({ where, orderBy, ...pageArgs(q), include: ORDER_INCLUDE }),
      this.prisma.order.count({ where }),
    ]);
    const names = await this.names(rows.flatMap((r) => [r.createdById, r.submittedById, r.decidedById]));
    return paged(
      rows.map((r) => this.view(r, names)),
      total,
      q,
    );
  }

  async summary(ctx: RequestContext) {
    const grouped = await this.prisma.order.groupBy({ by: ['status'], _count: { _all: true } });
    const counts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0])) as Record<OrderStatus, number>;
    for (const g of grouped) counts[g.status] = g._count._all;
    const total = ORDER_STATUSES.reduce((a, s) => a + counts[s], 0);
    const open = ORDER_OPEN_STATUSES.reduce((a, s) => a + counts[s], 0);
    const makerChecker = await this.settings.makerChecker('orders');
    const pending = await this.prisma.order.findMany({ where: { status: 'PENDING_APPROVAL' }, select: { createdById: true, submittedById: true, limitOutcome: true, submittedAt: true } });
    const own = (o: { createdById: string; submittedById: string | null }) => o.createdById === ctx.userId || o.submittedById === ctx.userId;
    const mine = pending.filter(own).length;
    // what this user could decide right now: everything pending, minus their own orders where independent approval is required
    const awaitingMyDecision = pending.filter((o) => !(own(o) && (makerChecker || o.limitOutcome === 'APPROVAL'))).length;
    const oldest = pending.reduce<Date | null>((a, o) => (o.submittedAt && (!a || o.submittedAt < a) ? o.submittedAt : a), null);
    return { counts, total, open, pendingApprovals: counts.PENDING_APPROVAL, awaitingMyDecision, ownPending: mine, makerChecker, oldestPendingAt: oldest };
  }

  async get(id: string) {
    const o = await this.load(id);
    const [fills, events, independent] = await Promise.all([
      this.prisma.orderFill.findMany({
        where: { orderId: id },
        orderBy: { createdAt: 'asc' },
        include: { transaction: { select: { id: true, ref: true, tradeReference: true, broker: true, amount: true, tradeDate: true, status: true } } },
      }),
      this.prisma.auditEvent.findMany({ where: { entityType: 'Order', entityId: id }, orderBy: { createdAt: 'asc' } }),
      this.independentApproval(o),
    ]);
    const names = await this.names([o.createdById, o.submittedById, o.decidedById, ...fills.map((f) => f.recordedById), ...events.map((e) => e.actorId)]);
    return {
      ...this.view(o, names),
      limitChecks: o.limitChecks ?? [],
      independentApproval: independent,
      fills: fills.map((f, i) => ({
        id: f.id,
        seq: i + 1,
        quantity: f.quantity.toString(),
        price: f.price.toString(),
        amount: money(f.quantity.mul(f.price)).toFixed(2),
        executedAt: f.executedAt,
        recordedBy: names.get(f.recordedById) ?? null,
        createdAt: f.createdAt,
        transaction: f.transaction ? { id: f.transaction.id, ref: f.transaction.ref, tradeReference: f.transaction.tradeReference, broker: f.transaction.broker, status: f.transaction.status } : null,
      })),
      audit: events.map((e) => {
        const meta = (e.metadata ?? {}) as { note?: string; reason?: string; messages?: string[] };
        return { id: e.id, action: e.action, actor: e.actorId ? (names.get(e.actorId) ?? e.actorEmail) : (e.actorEmail ?? 'System'), at: e.createdAt, note: meta.reason ?? meta.note ?? null, messages: meta.messages ?? null };
      }),
    };
  }

  private async load(id: string): Promise<OrderRow> {
    const o = await this.prisma.order.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }

  /** Lock the order row for the rest of the transaction and return its committed state (serialises approve / fill / cancel). */
  private async lock(tx: Prisma.TransactionClient, id: string): Promise<OrderRow> {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
    const o = await tx.order.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }

  // ── validation shared by create and submit ────────────────────────────────
  /** Active portfolio, tradeable (non-cash, active) security, security currency = portfolio base currency (same rule as TransactionsService.record). */
  private async target(portfolioId: string, securityId: string) {
    const portfolio = await this.prisma.portfolio.findUnique({ where: { id: portfolioId } });
    if (!portfolio) throw fail('Portfolio not found', { portfolioId: 'Select a portfolio' });
    if (portfolio.status !== 'ACTIVE') throw new ConflictException(`${portfolio.ref} is ${portfolio.status.toLowerCase().replace('_', ' ')}; orders can only be placed on active portfolios.`);
    const security = await this.prisma.security.findUnique({ where: { id: securityId } });
    if (!security) throw fail('Security not found', { securityId: 'Select a security' });
    if (!security.isActive) throw fail(`${security.ticker} is inactive and cannot be traded.`, { securityId: 'This security is inactive' });
    if (security.assetClass === 'CASH') throw fail('Cash lines are not traded. Record a cash event instead.', { securityId: 'Select a non-cash security' });
    if (security.currency !== portfolio.baseCurrency) {
      throw fail(`${security.ticker} is priced in ${security.currency}; ${portfolio.ref} is in ${portfolio.baseCurrency}. FX translation is outside the MVP valuation model.`, { securityId: `Security currency (${security.currency}) differs from the portfolio` });
    }
    return { portfolio, security };
  }

  // ── create / edit ─────────────────────────────────────────────────────────
  async create(ctx: RequestContext, input: CreateOrderInput) {
    const { portfolio, security } = await this.target(input.portfolioId, input.securityId);
    const row = await this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.generic('ORD', 6, tx);
      const o = await tx.order.create({
        data: {
          ref,
          portfolioId: portfolio.id,
          securityId: security.id,
          side: input.side,
          orderType: input.orderType,
          quantity: six(input.quantity),
          limitPrice: input.orderType === 'LIMIT' && input.limitPrice !== undefined ? six(input.limitPrice) : null,
          tif: input.tif,
          status: 'DRAFT',
          note: input.note || null,
          createdById: ctx.userId,
        },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'Order',
          entityId: o.id,
          action: 'ORDER_CREATED',
          after: { ref, portfolio: portfolio.ref, ticker: security.ticker, side: o.side, orderType: o.orderType, quantity: o.quantity.toString(), limitPrice: num(o.limitPrice), tif: o.tif, status: o.status },
        },
        tx,
      );
      return o;
    }, TX);
    if (input.submit) return this.submit(ctx, row.id, { justCreated: true });
    return this.viewOne(row);
  }

  async update(ctx: RequestContext, id: string, input: UpdateOrderInput) {
    const row = await this.prisma.$transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.createdById !== ctx.userId) throw new ForbiddenException('Only the author can edit this draft.');
      if (o.status !== 'DRAFT') throw new ConflictException(`Only a draft order can be edited (current status: ${label(o.status)}).`);

      const orderType = input.orderType ?? o.orderType;
      let limitPrice: number | null = input.limitPrice !== undefined ? input.limitPrice : (o.limitPrice?.toNumber() ?? null);
      if (orderType === 'MARKET') {
        if (input.limitPrice !== undefined && input.limitPrice !== null) throw fail('A market order has no limit price', { limitPrice: 'A market order has no limit price' });
        limitPrice = null;
      } else if (limitPrice === null) {
        throw fail('Enter the limit price', { limitPrice: 'Enter the limit price' });
      }
      const data: Prisma.OrderUncheckedUpdateInput = {
        orderType,
        limitPrice: limitPrice === null ? null : six(limitPrice),
        ...(input.quantity !== undefined ? { quantity: six(input.quantity) } : {}),
        ...(input.tif !== undefined ? { tif: input.tif } : {}),
        ...(input.note !== undefined ? { note: input.note || null } : {}),
      };
      const u = await tx.order.update({ where: { id }, data, include: ORDER_INCLUDE });
      await this.audit.record(
        {
          ctx,
          entityType: 'Order',
          entityId: id,
          action: 'ORDER_EDITED',
          before: { orderType: o.orderType, quantity: o.quantity.toString(), limitPrice: num(o.limitPrice), tif: o.tif, note: o.note },
          after: { orderType: u.orderType, quantity: u.quantity.toString(), limitPrice: num(u.limitPrice), tif: u.tif, note: u.note },
        },
        tx,
      );
      return u;
    }, TX);
    return this.viewOne(row);
  }

  // ── submit / approve / reject ─────────────────────────────────────────────
  /**
   * Run the pre-trade limit check at the estimated price (limit price, else the latest price). BLOCK → 422, the order stays a
   * draft and ORDER_SUBMIT_BLOCKED is audited. Otherwise the result is stored on the order; it goes to PENDING_APPROVAL when a
   * limit's action is APPROVAL or the maker-checker policy for orders is on, else it is approved automatically.
   */
  async submit(ctx: RequestContext, id: string, opts: { justCreated?: boolean } = {}) {
    const o = await this.load(id);
    if (o.status !== 'DRAFT') throw new ConflictException(`Only a draft order can be submitted (current status: ${label(o.status)}).`);
    await this.target(o.portfolioId, o.securityId);
    const est = o.limitPrice ?? o.security.lastPrice;
    if (!est.gt(0)) throw fail(`${o.security.ticker} has no reference price. Enter a limit price to submit this order.`, { limitPrice: 'Enter a limit price' });

    const pre: PreTradeResult = await this.engine.preTrade({ portfolioId: o.portfolioId, securityId: o.securityId, side: o.side, quantity: o.quantity.toNumber(), price: est.toNumber() });

    if (pre.outcome === 'BLOCK') {
      await this.audit.record({
        ctx,
        entityType: 'Order',
        entityId: id,
        action: 'ORDER_SUBMIT_BLOCKED',
        before: { status: o.status },
        after: { status: o.status },
        metadata: { outcome: pre.outcome, estPrice: est.toString(), messages: pre.messages },
      });
      const detail = pre.messages.join(' ');
      throw new UnprocessableEntityException({
        message: `${opts.justCreated ? `${o.ref} was saved as a draft but cannot be submitted` : `${o.ref} cannot be submitted`}: a hard pre-trade limit would be breached. ${detail}`.trim(),
        errors: Object.fromEntries(pre.checks.filter((c) => c.triggered).map((c) => [c.ref, `${c.name}: ${c.after}${c.unit} against ${c.threshold}${c.unit} (${c.action.toLowerCase()})`])),
      });
    }

    const needsApproval = pre.outcome === 'APPROVAL' || (await this.settings.makerChecker('orders'));
    const status: OrderStatus = needsApproval ? 'PENDING_APPROVAL' : 'APPROVED';
    const now = new Date();
    const autoNote = pre.outcome === 'OK' ? 'Auto-approved: within limits' : 'Auto-approved: limit warnings only, no approval limit triggered';

    const row = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lock(tx, id);
      if (cur.status !== 'DRAFT') throw new ConflictException(`Only a draft order can be submitted (current status: ${label(cur.status)}).`);
      const u = await tx.order.update({
        where: { id },
        data: {
          status,
          estPrice: est,
          limitOutcome: pre.outcome,
          limitChecks: pre.checks as unknown as Prisma.InputJsonValue,
          submittedById: ctx.userId,
          submittedAt: now,
          ...(needsApproval ? { decidedById: null, decidedAt: null, decisionNote: null } : { decidedById: null, decidedAt: now, decisionNote: autoNote }),
        },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        { ctx, entityType: 'Order', entityId: id, action: 'ORDER_SUBMITTED', before: { status: cur.status }, after: { status, estPrice: est.toString(), limitOutcome: pre.outcome }, metadata: { messages: pre.messages, needsApproval } },
        tx,
      );
      if (!needsApproval) {
        await this.audit.record({ ctx, entityType: 'Order', entityId: id, action: 'ORDER_AUTO_APPROVED', before: { status: 'PENDING_APPROVAL' }, after: { status }, metadata: { note: autoNote } }, tx);
      } else {
        await this.notifications.notifyStaff(
          {
            type: 'ORDER_PENDING_APPROVAL',
            title: `Order ${u.ref} awaiting approval`,
            body: `${u.side === 'BUY' ? 'Buy' : 'Sell'} ${formatQuantity(u.quantity.toString())} ${u.security.ticker} in ${u.portfolio.ref}. Pre-trade check: ${pre.outcome}.`,
            link: '/internal/orders',
            entityType: 'Order',
            entityId: id,
          },
          tx,
        );
      }
      return u;
    }, TX);
    return this.viewOne(row);
  }

  async approve(ctx: RequestContext, id: string, note?: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.status !== 'PENDING_APPROVAL') throw new ConflictException(`Only an order pending approval can be approved (current status: ${label(o.status)}).`);
      if ((await this.independentApproval(o)) && (o.createdById === ctx.userId || o.submittedById === ctx.userId)) {
        throw new ForbiddenException('Independent approval required: you created or submitted this order and cannot approve it.');
      }
      const u = await tx.order.update({ where: { id }, data: { status: 'APPROVED', decidedById: ctx.userId, decidedAt: new Date(), decisionNote: note || null }, include: ORDER_INCLUDE });
      await this.audit.record({ ctx, entityType: 'Order', entityId: id, action: 'ORDER_APPROVED', before: { status: o.status }, after: { status: u.status, ref: u.ref }, metadata: { note } }, tx);
      await this.notifications.notify({ userId: o.createdById, type: 'ORDER_APPROVED', title: `Order ${u.ref} approved`, body: note || 'The order is ready for execution.', link: '/internal/orders', entityType: 'Order', entityId: id }, tx);
      return u;
    }, TX);
    return this.viewOne(row);
  }

  async reject(ctx: RequestContext, id: string, reason: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.status !== 'PENDING_APPROVAL') throw new ConflictException(`Only an order pending approval can be rejected (current status: ${label(o.status)}).`);
      const u = await tx.order.update({ where: { id }, data: { status: 'REJECTED', decidedById: ctx.userId, decidedAt: new Date(), decisionNote: reason }, include: ORDER_INCLUDE });
      await this.audit.record({ ctx, entityType: 'Order', entityId: id, action: 'ORDER_REJECTED', before: { status: o.status }, after: { status: u.status, ref: u.ref }, metadata: { reason } }, tx);
      await this.notifications.notify({ userId: o.createdById, type: 'ORDER_REJECTED', title: `Order ${u.ref} rejected`, body: reason, link: '/internal/orders', entityType: 'Order', entityId: id }, tx);
      return u;
    }, TX);
    return this.viewOne(row);
  }

  // ── execution ─────────────────────────────────────────────────────────────
  /**
   * Record a manual fill. One transaction: lock the order, validate, post a TRADE through TransactionsService.record (cash / oversell
   * checks, holding update, valuation sync, its own audit), write the OrderFill, update filledQuantity / weighted avgFillPrice / status,
   * audit. Any failure (insufficient cash, oversell, duplicate reference) rolls all of it back and leaves the order untouched.
   * The trade reference is `<order ref>-F<n>` unless the caller supplies an execution reference; the unique [portfolio, tradeReference]
   * index plus the global Idempotency-Key header make a retried request unable to post twice.
   */
  async recordFill(ctx: RequestContext, id: string, input: RecordFillInput) {
    const result = await this.prisma.$transaction(
      async (tx) => {
        const o = await this.lock(tx, id);
        if (o.status !== 'APPROVED' && o.status !== 'PARTIALLY_FILLED') {
          throw new ConflictException(`Fills can only be recorded on an approved or partly filled order (current status: ${label(o.status)}).`);
        }
        const qty = six(input.quantity);
        const price = six(input.price);
        const remaining = o.quantity.sub(o.filledQuantity);
        if (qty.gt(remaining)) {
          throw fail(`Fill quantity ${formatQuantity(qty.toString())} exceeds the ${formatQuantity(remaining.toString())} remaining on ${o.ref}.`, { quantity: `Exceeds the ${formatQuantity(remaining.toString())} remaining` });
        }
        if (o.orderType === 'LIMIT' && o.limitPrice) {
          const ok = o.side === 'BUY' ? price.lte(o.limitPrice) : price.gte(o.limitPrice);
          if (!ok) {
            throw fail(`${o.side === 'BUY' ? 'A buy' : 'A sell'} limit order at ${o.limitPrice.toString()} cannot be filled at ${price.toString()} (${o.side === 'BUY' ? 'price must not exceed' : 'price must not be below'} the limit).`, {
              price: `${o.side === 'BUY' ? 'At most' : 'At least'} ${o.limitPrice.toString()}`,
            });
          }
        }
        const executedDate = input.executedAt ?? toISODate(todayUtc());
        if (executedDate > toISODate(todayUtc())) throw fail('The execution date cannot be in the future.', { executedAt: 'Cannot be in the future' });

        const seq = (await tx.orderFill.count({ where: { orderId: id } })) + 1;
        const tradeReference = input.tradeReference?.trim() || `${o.ref}-F${seq}`;
        const txn = await this.transactions.record(
          ctx,
          {
            type: 'TRADE',
            portfolioId: o.portfolioId,
            securityId: o.securityId,
            side: o.side,
            quantity: qty.toNumber(),
            price: price.toNumber(),
            currency: o.portfolio.baseCurrency as RecordTransactionInput['currency'],
            tradeDate: executedDate,
            tradeReference,
            broker: input.broker || undefined,
            notes: `Order ${o.ref} fill ${seq}`,
            status: 'COMPLETED',
          },
          tx,
        );

        const fill = await tx.orderFill.create({
          data: { orderId: id, quantity: qty, price, executedAt: input.executedAt ? dateOnly(input.executedAt) : new Date(), transactionId: txn.id, recordedById: ctx.userId },
        });
        const filled = o.filledQuantity.add(qty);
        const avg = o.filledQuantity.mul(o.avgFillPrice ?? 0).add(qty.mul(price)).div(filled).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
        const status: OrderStatus = filled.gte(o.quantity) ? 'FILLED' : 'PARTIALLY_FILLED';
        const u = await tx.order.update({ where: { id }, data: { filledQuantity: filled, avgFillPrice: avg, status }, include: ORDER_INCLUDE });
        await this.audit.record(
          {
            ctx,
            entityType: 'Order',
            entityId: id,
            action: status === 'FILLED' ? 'ORDER_FILLED' : 'ORDER_PARTIALLY_FILLED',
            before: { status: o.status, filledQuantity: o.filledQuantity.toString(), avgFillPrice: num(o.avgFillPrice) },
            after: { status, filledQuantity: filled.toString(), avgFillPrice: avg.toString(), fill: { seq, quantity: qty.toString(), price: price.toString(), tradeReference, transaction: txn.ref } },
            metadata: { holdingChanges: txn.holdingChanges, fillId: fill.id },
          },
          tx,
        );
        if (status === 'FILLED') {
          await this.notifications.notify({ userId: o.createdById, type: 'ORDER_FILLED', title: `Order ${u.ref} filled`, body: `${formatQuantity(filled.toString())} ${u.security.ticker} at an average ${avg.toString()}.`, link: '/internal/orders', entityType: 'Order', entityId: id }, tx);
        }
        return { order: u, fill, txn };
      },
      TX,
    );
    return {
      ...(await this.viewOne(result.order)),
      fill: { id: result.fill.id, quantity: result.fill.quantity.toString(), price: result.fill.price.toString(), executedAt: result.fill.executedAt, transaction: { id: result.txn.id, ref: result.txn.ref, tradeReference: result.txn.tradeReference }, holdingChanges: result.txn.holdingChanges },
    };
  }

  /** Cancel an open order (a partly filled order is cancelled for the remainder and keeps its fills). */
  async cancel(ctx: RequestContext, id: string, reason?: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (FINAL.includes(o.status)) throw new ConflictException(`A ${label(o.status)} order cannot be cancelled.`);
      const mayExecute = ctx.permissions.includes(P.ORDERS_EXECUTE);
      if (!mayExecute && !(o.createdById === ctx.userId && o.status === 'DRAFT')) {
        throw new ForbiddenException('Only the order desk can cancel a submitted order; an author may cancel their own draft.');
      }
      const u = await tx.order.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() }, include: ORDER_INCLUDE });
      await this.audit.record(
        {
          ctx,
          entityType: 'Order',
          entityId: id,
          action: 'ORDER_CANCELLED',
          before: { status: o.status, filledQuantity: o.filledQuantity.toString() },
          after: { status: u.status, filledQuantity: u.filledQuantity.toString(), cancelledQuantity: o.quantity.sub(o.filledQuantity).toString() },
          metadata: { reason },
        },
        tx,
      );
      return u;
    }, TX);
    return this.viewOne(row);
  }
}
