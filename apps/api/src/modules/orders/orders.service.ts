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
  type PreTradeAssessment,
  type RecordFillInput,
  type RecordTransactionInput,
  type UpdateOrderInput,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import { assertInvestorCanDeal } from '../../common/eligibility';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, money, todayUtc, toISODate } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { ReservationsService } from '../cash/reservations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TransactionsService } from '../portfolios/transactions.service';
import { SettingsService } from '../settings/settings.service';
import { assertTradable, orderFail } from './order-rules';
import { PreTradeService } from './pre-trade.service';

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
  portfolio: { select: { id: true, ref: true, name: true, baseCurrency: true, status: true, investorId: true } },
  security: { select: { id: true, ticker: true, name: true, currency: true, assetClass: true, lastPrice: true, exchange: true, isActive: true } },
} satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

const FINAL: OrderStatus[] = ['FILLED', 'REJECTED', 'CANCELLED'];
const fail = orderFail;
/** Settlement cycles an order may carry (the options of the ticket's Settlement field). */
const SETTLEMENT_CYCLES = ['T+0', 'T+1', 'T+2', 'T+3'];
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
 * TransactionsService.record in the same transaction, so holdings, cash, the ledger journal, valuation, the fill and the order update
 * commit or roll back together.
 *
 * Cash reservations (Wave 2, modules/cash): submitting a BUY reserves consideration plus estimated fee in the same transaction as the
 * submit (one ACTIVE reservation per order); cancelling or rejecting releases it; each fill consumes it in proportion. The pre-trade
 * check of an order that already holds a reservation leaves that reservation out of available cash (`excludeOrderId`).
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly settings: SettingsService,
    private readonly preTrade: PreTradeService,
    private readonly notifications: NotificationsService,
    private readonly transactions: TransactionsService,
    private readonly reservations: ReservationsService,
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
      portfolio: { id: o.portfolio.id, ref: o.portfolio.ref, name: o.portfolio.name, baseCurrency: o.portfolio.baseCurrency, status: o.portfolio.status },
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
      rationale: o.rationale,
      broker: o.broker,
      settlementCycle: o.settlementCycle,
      executionRoute: o.executionRoute,
      feePct: num(o.feePct),
      estFee: o.estFee ? o.estFee.toFixed(2) : null,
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

  // ── validation shared by create, edit, submit, approve and fill ───────────
  /** Active portfolio, tradeable (non-cash, active) security, security currency = portfolio base currency (same rule as TransactionsService.record). */
  private async target(portfolioId: string, securityId: string) {
    const portfolio = await this.prisma.portfolio.findUnique({ where: { id: portfolioId } });
    if (!portfolio) throw fail('Portfolio not found', { portfolioId: 'Select a portfolio' });
    const security = await this.prisma.security.findUnique({ where: { id: securityId } });
    if (!security) throw fail('Security not found', { securityId: 'Select a security' });
    assertTradable(portfolio, security);
    return { portfolio, security };
  }

  /** Broker, execution route and settlement cycle must come from the `trading.defaults` lists (a value an existing draft already carries is kept). */
  private async checkTicketLists(input: { broker?: string; executionRoute?: string; settlementCycle?: string }, current?: { broker: string | null; executionRoute: string | null; settlementCycle: string | null }) {
    const d = await this.settings.get('trading.defaults');
    const errors: Record<string, string> = {};
    if (input.broker && !d.brokers.includes(input.broker) && input.broker !== current?.broker) errors.broker = 'Choose a broker from the approved list';
    if (input.executionRoute && !d.executionRoutes.includes(input.executionRoute) && input.executionRoute !== current?.executionRoute) errors.executionRoute = 'Choose an execution route from the approved list';
    if (input.settlementCycle && !SETTLEMENT_CYCLES.includes(input.settlementCycle) && input.settlementCycle !== current?.settlementCycle) errors.settlementCycle = `Choose ${SETTLEMENT_CYCLES.join(', ')}`;
    if (Object.keys(errors).length) throw fail('Check the ticket: ' + Object.values(errors).join('; ') + '.', errors);
    return d;
  }

  /** The BLOCK lines of an assessment, joined for a refusal message, and the same lines keyed by check for the web. */
  private blocks(a: PreTradeAssessment) {
    const blocking = a.checks.filter((c) => c.outcome === 'BLOCK');
    return {
      text: blocking.map((c) => `${c.label}: ${c.message}`).join(' '),
      errors: Object.fromEntries(blocking.map((c) => [`check.${c.key}`, c.message])),
    };
  }

  // ── create / edit ─────────────────────────────────────────────────────────
  async create(ctx: RequestContext, input: CreateOrderInput) {
    const { portfolio, security } = await this.target(input.portfolioId, input.securityId);
    await assertInvestorCanDeal(this.prisma, portfolio.investorId, 'ORDER_CREATE');
    const defaults = await this.checkTicketLists(input);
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
          rationale: input.rationale || null,
          broker: input.broker || null,
          settlementCycle: input.settlementCycle || defaults.settlementCycle,
          executionRoute: input.executionRoute || null,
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
          after: { ref, portfolio: portfolio.ref, ticker: security.ticker, side: o.side, orderType: o.orderType, quantity: o.quantity.toString(), limitPrice: num(o.limitPrice), tif: o.tif, broker: o.broker, settlementCycle: o.settlementCycle, executionRoute: o.executionRoute, status: o.status },
        },
        tx,
      );
      return o;
    }, TX);
    if (input.submit) return this.submit(ctx, row.id, { justCreated: true });
    return this.viewOne(row);
  }

  async update(ctx: RequestContext, id: string, input: UpdateOrderInput) {
    // validate the (possibly changed) portfolio and security before opening the transaction
    const before = await this.load(id);
    await this.target(input.portfolioId ?? before.portfolioId, input.securityId ?? before.securityId);
    await this.checkTicketLists(input, before);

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
        ...(input.portfolioId !== undefined ? { portfolioId: input.portfolioId } : {}),
        ...(input.securityId !== undefined ? { securityId: input.securityId } : {}),
        ...(input.side !== undefined ? { side: input.side } : {}),
        ...(input.quantity !== undefined ? { quantity: six(input.quantity) } : {}),
        ...(input.tif !== undefined ? { tif: input.tif } : {}),
        ...(input.note !== undefined ? { note: input.note || null } : {}),
        ...(input.rationale !== undefined ? { rationale: input.rationale || null } : {}),
        ...(input.broker !== undefined ? { broker: input.broker || null } : {}),
        ...(input.settlementCycle !== undefined ? { settlementCycle: input.settlementCycle || null } : {}),
        ...(input.executionRoute !== undefined ? { executionRoute: input.executionRoute || null } : {}),
      };
      const u = await tx.order.update({ where: { id }, data, include: ORDER_INCLUDE });
      const snap = (r: OrderRow) => ({ portfolio: r.portfolio.ref, ticker: r.security.ticker, side: r.side, orderType: r.orderType, quantity: r.quantity.toString(), limitPrice: num(r.limitPrice), tif: r.tif, note: r.note, rationale: r.rationale, broker: r.broker, settlementCycle: r.settlementCycle, executionRoute: r.executionRoute });
      await this.audit.record({ ctx, entityType: 'Order', entityId: id, action: 'ORDER_EDITED', before: snap(o), after: snap(u) }, tx);
      return u;
    }, TX);
    return this.viewOne(row);
  }

  // ── submit / approve / reject ─────────────────────────────────────────────
  /**
   * Submit runs the full pre-trade assessment on the server (mandate eligibility, cash / position, ADV, issuer concentration and
   * the limit book) at the estimated price (limit price, else the latest price). BLOCK → 422, the order stays a draft and
   * ORDER_SUBMIT_BLOCKED is audited. Otherwise the result, the dealing fee and the outcome are stored on the order and it goes to
   * PENDING_APPROVAL when a limit or the ADV threshold needs approval or the maker-checker policy for orders is on, else it is approved
   * automatically. The investment rationale is mandatory here.
   */
  async submit(ctx: RequestContext, id: string, opts: { justCreated?: boolean } = {}) {
    const o = await this.load(id);
    if (o.status !== 'DRAFT') throw new ConflictException(`Only a draft order can be submitted (current status: ${label(o.status)}).`);
    const { portfolio: submitPortfolio } = await this.target(o.portfolioId, o.securityId);
    await assertInvestorCanDeal(this.prisma, submitPortfolio.investorId, 'ORDER_SUBMIT');
    if (!o.rationale?.trim()) throw fail(`${o.ref} needs an investment / implementation rationale before it can be submitted.`, { rationale: 'Enter the investment / implementation rationale' });
    const est = o.limitPrice ?? o.security.lastPrice;
    if (!est.gt(0)) throw fail(`${o.security.ticker} has no reference price. Enter a limit price to submit this order.`, { limitPrice: 'Enter a limit price' });

    const pre = await this.preTrade.assess({ portfolioId: o.portfolioId, securityId: o.securityId, side: o.side, quantity: o.quantity, price: est, excludeOrderId: o.id });

    if (pre.blocked) {
      const b = this.blocks(pre);
      await this.audit.record({
        ctx,
        entityType: 'Order',
        entityId: id,
        action: 'ORDER_SUBMIT_BLOCKED',
        before: { status: o.status },
        after: { status: o.status },
        metadata: { outcome: pre.outcome, estPrice: est.toString(), messages: pre.messages },
      });
      throw new UnprocessableEntityException({
        message: `${opts.justCreated ? `${o.ref} was saved as a draft but cannot be submitted` : `${o.ref} cannot be submitted`}: a pre-trade control blocks it. ${b.text}`.trim(),
        errors: b.errors,
      });
    }

    const needsApproval = pre.requiresApproval || (await this.settings.makerChecker('orders'));
    const status: OrderStatus = needsApproval ? 'PENDING_APPROVAL' : 'APPROVED';
    const now = new Date();
    const autoNote = pre.outcome === 'OK' ? 'Auto-approved: within limits' : 'Auto-approved: pre-trade warnings only, no approval threshold triggered';

    const row = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lock(tx, id);
      if (cur.status !== 'DRAFT') throw new ConflictException(`Only a draft order can be submitted (current status: ${label(cur.status)}).`);
      const u = await tx.order.update({
        where: { id },
        data: {
          status,
          estPrice: est,
          limitOutcome: pre.outcome,
          limitChecks: pre.limits.checks as unknown as Prisma.InputJsonValue,
          feePct: D(pre.fee.pct).toDecimalPlaces(4),
          estFee: D(pre.fee.amount),
          submittedById: ctx.userId,
          submittedAt: now,
          ...(needsApproval ? { decidedById: null, decidedAt: null, decisionNote: null } : { decidedById: null, decidedAt: now, decisionNote: autoNote }),
        },
        include: ORDER_INCLUDE,
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'Order',
          entityId: id,
          action: 'ORDER_SUBMITTED',
          before: { status: cur.status },
          after: { status, estPrice: est.toString(), limitOutcome: pre.outcome, estFee: pre.fee.amount, feePct: pre.fee.pct },
          metadata: { messages: pre.messages, needsApproval, checks: pre.checks.map((c) => ({ key: c.key, outcome: c.outcome })) },
        },
        tx,
      );
      if (u.side === 'BUY') {
        // a submitted buy reserves consideration plus the estimated fee; refused (409) when the locked cash account cannot cover it any more
        await this.reservations.reserve(tx, ctx, {
          order: { id: u.id, ref: u.ref, side: u.side },
          portfolio: u.portfolio,
          amount: D(pre.consideration.amount).add(D(pre.fee.amount)),
          reason: `Buy ${formatQuantity(u.quantity.toString())} ${u.security.ticker} at ${est.toString()}: consideration plus estimated dealing fee`,
        });
      }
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

  /**
   * Approval re-runs the full pre-trade assessment against today's holdings, cash and prices (the submit-time result may be stale)
   * and refuses a BLOCK with 409. The portfolio must still be ACTIVE. The re-run happens before the transaction because it makes several
   * round trips; the transaction then re-locks the order and re-checks its status.
   */
  async approve(ctx: RequestContext, id: string, note?: string) {
    const o0 = await this.load(id);
    if (o0.status !== 'PENDING_APPROVAL') throw new ConflictException(`Only an order pending approval can be approved (current status: ${label(o0.status)}).`);
    if ((await this.independentApproval(o0)) && (o0.createdById === ctx.userId || o0.submittedById === ctx.userId)) {
      throw new ForbiddenException('Independent approval required: you created or submitted this order and cannot approve it.');
    }
    assertTradable(o0.portfolio, o0.security);
    await assertInvestorCanDeal(this.prisma, o0.portfolio.investorId, 'ORDER_APPROVE');
    const px = o0.limitPrice ?? (o0.security.lastPrice.gt(0) ? o0.security.lastPrice : o0.estPrice);
    const pre = await this.preTrade.assess({ portfolioId: o0.portfolioId, securityId: o0.securityId, side: o0.side, quantity: o0.quantity, price: px, excludeOrderId: o0.id });
    if (pre.blocked) {
      const b = this.blocks(pre);
      await this.audit.record({ ctx, entityType: 'Order', entityId: id, action: 'ORDER_APPROVE_BLOCKED', before: { status: o0.status }, after: { status: o0.status }, metadata: { outcome: pre.outcome, messages: pre.messages } });
      throw new ConflictException(`${o0.ref} cannot be approved: the pre-trade check now blocks it. ${b.text}`);
    }

    const row = await this.prisma.$transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.status !== 'PENDING_APPROVAL') throw new ConflictException(`Only an order pending approval can be approved (current status: ${label(o.status)}).`);
      if ((await this.independentApproval(o)) && (o.createdById === ctx.userId || o.submittedById === ctx.userId)) {
        throw new ForbiddenException('Independent approval required: you created or submitted this order and cannot approve it.');
      }
      const u = await tx.order.update({ where: { id }, data: { status: 'APPROVED', decidedById: ctx.userId, decidedAt: new Date(), decisionNote: note || null }, include: ORDER_INCLUDE });
      await this.audit.record({ ctx, entityType: 'Order', entityId: id, action: 'ORDER_APPROVED', before: { status: o.status }, after: { status: u.status, ref: u.ref }, metadata: { note, recheck: pre.outcome, messages: pre.messages } }, tx);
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
      if (o.side === 'BUY') await this.reservations.releaseForOrder(tx, ctx, { id: o.id, ref: o.ref }, `Order ${o.ref} rejected: ${reason}`);
      await this.audit.record({ ctx, entityType: 'Order', entityId: id, action: 'ORDER_REJECTED', before: { status: o.status }, after: { status: u.status, ref: u.ref }, metadata: { reason } }, tx);
      await this.notifications.notify({ userId: o.createdById, type: 'ORDER_REJECTED', title: `Order ${u.ref} rejected`, body: reason, link: '/internal/orders', entityType: 'Order', entityId: id }, tx);
      return u;
    }, TX);
    return this.viewOne(row);
  }

  // ── execution ─────────────────────────────────────────────────────────────
  /**
   * Record a manual fill. Controls first (outside the transaction, which would otherwise hold a lock across several round trips):
   * the portfolio must be ACTIVE, the fill cannot exceed the open quantity, and the full pre-trade assessment is re-run for this fill
   * (fill quantity at the execution price against today's holdings, cash and limits), refusing a BLOCK with 409. Then one transaction:
   * lock the order, re-validate, post a TRADE through TransactionsService.record (cash / oversell checks, holding update, valuation sync,
   * its own audit), write the OrderFill, update filledQuantity / weighted avgFillPrice / status, audit. Any failure (insufficient cash,
   * oversell, duplicate reference) rolls all of it back and leaves the order untouched.
   * The broker's or exchange's execution reference is mandatory and becomes the trade reference; the unique [portfolio, tradeReference]
   * index plus the global Idempotency-Key header make a retried request unable to post twice.
   */
  async recordFill(ctx: RequestContext, id: string, input: RecordFillInput) {
    const o0 = await this.load(id);
    if (o0.status !== 'APPROVED' && o0.status !== 'PARTIALLY_FILLED') {
      throw new ConflictException(`Fills can only be recorded on an approved or partly filled order (current status: ${label(o0.status)}).`);
    }
    assertTradable(o0.portfolio, o0.security);
    await assertInvestorCanDeal(this.prisma, o0.portfolio.investorId, 'ORDER_FILL');
    const open = o0.quantity.sub(o0.filledQuantity);
    if (six(input.quantity).gt(open)) {
      throw fail(`Fill quantity ${formatQuantity(six(input.quantity).toString())} exceeds the ${formatQuantity(open.toString())} remaining on ${o0.ref}.`, { quantity: `Exceeds the ${formatQuantity(open.toString())} remaining` });
    }
    const pre = await this.preTrade.assess({ portfolioId: o0.portfolioId, securityId: o0.securityId, side: o0.side, quantity: six(input.quantity), price: six(input.price), excludeOrderId: o0.id });
    if (pre.blocked) {
      const b = this.blocks(pre);
      await this.audit.record({ ctx, entityType: 'Order', entityId: id, action: 'ORDER_FILL_BLOCKED', before: { status: o0.status, filledQuantity: o0.filledQuantity.toString() }, after: { status: o0.status, filledQuantity: o0.filledQuantity.toString() }, metadata: { outcome: pre.outcome, messages: pre.messages, quantity: input.quantity, price: input.price } });
      throw new ConflictException(`The fill on ${o0.ref} cannot be recorded: the pre-trade check blocks it. ${b.text}`);
    }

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
        const tradeReference = input.tradeReference.trim();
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
            broker: input.broker || o.broker || undefined,
            notes: `Order ${o.ref} fill ${seq}`,
            status: 'COMPLETED',
          },
          tx,
          {
            dealingKind: 'ORDER_FILL',
            // the ledger journal of the fill: "ORD-000022 BUY_SETTLEMENT", linked to the order, filled by this user, order approved by its checker
            cash: { orderId: o.id, sourceRef: `${o.ref} ${o.side}_SETTLEMENT`, description: `${o.side === 'BUY' ? 'Purchase' : 'Sale'} of ${formatQuantity(qty.toString())} ${o.security.ticker} at ${price.toString()} (${o.ref} fill ${seq})`, makerId: ctx.userId, checkerId: o.decidedById ?? null },
          },
        );
        // the reservation of a buy is consumed in proportion to this fill's share of the quantity still open
        if (o.side === 'BUY') await this.reservations.consumeForFill(tx, ctx, { id: o.id, ref: o.ref }, { quantity: qty, openBefore: remaining, journalId: txn.journal?.id ?? null });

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
            metadata: { holdingChanges: txn.holdingChanges, fillId: fill.id, recheck: pre.outcome, messages: pre.messages },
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
      // a draft holds no reservation; a submitted buy (also a partly filled one) releases whatever is left of it
      if (o.side === 'BUY' && o.status !== 'DRAFT') await this.reservations.releaseForOrder(tx, ctx, { id: o.id, ref: o.ref }, reason ? `Order ${o.ref} cancelled: ${reason}` : `Order ${o.ref} cancelled`);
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
