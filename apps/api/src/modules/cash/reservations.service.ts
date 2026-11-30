import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { formatMoney, releaseReservationSchema, type ReservationView } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, money } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { AvailableCashService } from './available-cash.service';
import { CashAccountsService, type PortfolioForCash } from './cash-accounts.service';
import { LedgerPostingService } from './ledger-posting.service';
import type { ReservationListQuery } from './cash.dto';
import { CASH_TX, cashConflict } from './cash.util';

type ReservationRow = Prisma.CashReservationGetPayload<object>;

export interface ReserveInput {
  order: { id: string; ref: string; side: 'BUY' | 'SELL' };
  portfolio: PortfolioForCash;
  /** Consideration plus the estimated dealing fee. */
  amount: Prisma.Decimal.Value;
  reason: string;
  /** The seed reserves for orders that were submitted before reservations existed: the availability recheck is skipped. */
  skipAvailabilityCheck?: boolean;
}

const mapReservation = (r: ReservationRow, order: ReservationView['order']): ReservationView => ({
  id: r.id,
  ref: r.ref,
  amount: r.amount.toFixed(2),
  currency: r.currency,
  status: r.status,
  reason: r.reason,
  order,
  createdAt: r.createdAt.toISOString(),
  releasedAt: r.releasedAt ? r.releasedAt.toISOString() : null,
  releaseReason: r.releaseReason,
});

/**
 * Cash reservations (rule 6): a submitted BUY order reserves its consideration plus estimated fee (one ACTIVE reservation per order); a
 * SELL reserves nothing. The reservation is released when the order is cancelled or rejected, and consumed in proportion as fills are
 * booked (reduced by the filled share of the open quantity; CONSUMED at zero). A partial fill then cancel releases the remainder.
 * Every method that changes a reservation takes the caller's transaction and audits inside it.
 */
@Injectable()
export class ReservationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly accounts: CashAccountsService,
    private readonly available: AvailableCashService,
    private readonly posting: LedgerPostingService,
  ) {}

  // ── reads ─────────────────────────────────────────────────────────────────
  async list(accountId: string, q: ReservationListQuery) {
    await this.accounts.require(accountId);
    const where: Prisma.CashReservationWhereInput = {
      cashAccountId: accountId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { OR: [{ ref: { contains: q.q, mode: 'insensitive' } }, { reason: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const orderBy = buildOrderBy<Prisma.CashReservationOrderByWithRelationInput[]>(
      q,
      { createdAt: (d) => [{ createdAt: d }], ref: (d) => [{ ref: d }], amount: (d) => [{ amount: d }], status: (d) => [{ status: d }, { createdAt: 'desc' }] },
      [{ createdAt: 'desc' }],
    );
    const [rows, total] = await Promise.all([this.prisma.cashReservation.findMany({ where, orderBy, ...pageArgs(q) }), this.prisma.cashReservation.count({ where })]);
    const orderIds = rows.map((r) => r.orderId).filter((x): x is string => !!x);
    const orders = orderIds.length ? await this.prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, ref: true, status: true } }) : [];
    const byId = new Map(orders.map((o) => [o.id, o]));
    return paged(
      rows.map((r) => mapReservation(r, r.orderId && byId.get(r.orderId) ? { id: r.orderId, ref: byId.get(r.orderId)!.ref, status: byId.get(r.orderId)!.status } : null)),
      total,
      q,
    );
  }

  // ── order lifecycle hooks (run inside the order's transaction) ────────────
  /** Reserve cash for a submitted BUY order. Locks the cash account, re-checks availability on the locked snapshot and creates the reservation. */
  async reserve(tx: Prisma.TransactionClient, ctx: RequestContext | null, input: ReserveInput) {
    const amount = money(input.amount);
    const account = await this.accounts.ensureAccount(tx, input.portfolio, ctx);
    // an account created on the fly for a portfolio that already holds cash starts with its opening balance, so the ledger never disagrees with the holding
    await this.posting.ensureOpeningBalance(tx, account, input.portfolio, ctx?.userId ?? 'system', ctx);
    await tx.$queryRaw`SELECT id FROM "CashAccount" WHERE id = ${account.id} FOR UPDATE`;
    if (!input.skipAvailabilityCheck) {
      if (account.status !== 'ACTIVE') throw cashConflict(`Cash account ${account.ref} is ${account.status.toLowerCase()}: a buy order cannot reserve cash on it.`);
      const pos = await this.available.position(account.id, { excludeOrderId: input.order.id }, tx);
      if (amount.gt(D(pos.availableTrading))) {
        throw cashConflict(
          `${input.order.ref} cannot reserve ${formatMoney(amount.toFixed(2), account.currency, { native: true })}: only ${formatMoney(pos.availableTrading, account.currency, { native: true })} of available cash is left after reservations, holds and pending withdrawals.`,
        );
      }
    }
    const ref = await this.refs.generic('RSV', 6, tx);
    const r = await tx.cashReservation.create({ data: { ref, cashAccountId: account.id, orderId: input.order.id, amount, currency: account.currency, reason: input.reason } });
    await this.audit.record(
      { ctx, entityType: 'CashReservation', entityId: r.id, action: 'RESERVATION_CREATED', after: { ref, order: input.order.ref, account: account.ref, amount: amount.toFixed(2), currency: account.currency, reason: input.reason } },
      tx,
    );
    return r;
  }

  /** Release an order's ACTIVE reservation (cancelled or rejected order): whatever is left of it stops being reserved. No-op when there is none. */
  async releaseForOrder(tx: Prisma.TransactionClient, ctx: RequestContext | null, order: { id: string; ref: string }, reason: string) {
    const r = await tx.cashReservation.findUnique({ where: { orderId: order.id } });
    if (!r || r.status !== 'ACTIVE') return null;
    const u = await tx.cashReservation.update({ where: { id: r.id }, data: { status: 'RELEASED', releasedAt: new Date(), releaseReason: reason } });
    await this.audit.record(
      { ctx, entityType: 'CashReservation', entityId: r.id, action: 'RESERVATION_RELEASED', before: { status: r.status, amount: r.amount.toFixed(2) }, after: { status: u.status, amount: u.amount.toFixed(2), order: order.ref }, metadata: { reason, automatic: true } },
      tx,
    );
    return u;
  }

  /**
   * Consume the reservation of a BUY order in proportion as a fill is booked: the amount is reduced by the filled share of the quantity
   * still open before the fill (a fill of the whole open quantity consumes all of it). CONSUMED at zero; the fill's journal is recorded.
   */
  async consumeForFill(tx: Prisma.TransactionClient, ctx: RequestContext | null, order: { id: string; ref: string }, fill: { quantity: Prisma.Decimal; openBefore: Prisma.Decimal; journalId?: string | null }) {
    const r = await tx.cashReservation.findUnique({ where: { orderId: order.id } });
    if (!r || r.status !== 'ACTIVE') return null;
    const share = fill.openBefore.gt(0) ? Prisma.Decimal.min(D(1), fill.quantity.div(fill.openBefore)) : D(1);
    const reduce = share.gte(1) ? r.amount : money(r.amount.mul(share));
    const left = Prisma.Decimal.max(D(0), r.amount.sub(reduce));
    const status = left.isZero() ? 'CONSUMED' : 'ACTIVE';
    const u = await tx.cashReservation.update({ where: { id: r.id }, data: { amount: left, status, consumedJournalId: fill.journalId ?? r.consumedJournalId } });
    await this.audit.record(
      {
        ctx,
        entityType: 'CashReservation',
        entityId: r.id,
        action: status === 'CONSUMED' ? 'RESERVATION_CONSUMED' : 'RESERVATION_PARTLY_CONSUMED',
        before: { status: r.status, amount: r.amount.toFixed(2) },
        after: { status: u.status, amount: u.amount.toFixed(2), order: order.ref },
        metadata: { consumed: reduce.toFixed(2), fillQuantity: fill.quantity.toString(), openBefore: fill.openBefore.toString(), journalId: fill.journalId ?? null },
      },
      tx,
    );
    return u;
  }

  // ── manual release (cash.manage) ──────────────────────────────────────────
  async release(ctx: RequestContext, id: string, input: z.infer<typeof releaseReservationSchema>): Promise<ReservationView> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CashReservation" WHERE id = ${id} FOR UPDATE`;
      const r = await tx.cashReservation.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Reservation not found');
      if (r.status !== 'ACTIVE') throw cashConflict(`${r.ref} is ${r.status.toLowerCase()}: only an active reservation can be released.`);
      const order = r.orderId ? await tx.order.findUnique({ where: { id: r.orderId }, select: { id: true, ref: true, status: true } }) : null;
      const u = await tx.cashReservation.update({ where: { id }, data: { status: 'RELEASED', releasedAt: new Date(), releaseReason: input.reason } });
      await this.audit.record(
        {
          ctx,
          entityType: 'CashReservation',
          entityId: id,
          action: 'RESERVATION_RELEASED',
          before: { status: r.status, amount: r.amount.toFixed(2) },
          after: { status: u.status, amount: u.amount.toFixed(2), order: order?.ref ?? null },
          metadata: { reason: input.reason, automatic: false, orderStatus: order?.status ?? null },
        },
        tx,
      );
      return { u, order };
    }, CASH_TX);
    return mapReservation(row.u, row.order ? { id: row.order.id, ref: row.order.ref, status: row.order.status } : null);
  }
}
