import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { createHoldSchema, releaseHoldSchema, type HoldView } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { money } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CashAccountsService } from './cash-accounts.service';
import type { HoldListQuery } from './cash.dto';
import { CASH_TX, cashConflict, person, userNames } from './cash.util';

type HoldRow = Prisma.CashHoldGetPayload<object>;

const view = (h: HoldRow, names: Map<string, string | null>): HoldView => ({
  id: h.id,
  kind: h.kind,
  amount: h.amount.toFixed(2),
  reason: h.reason,
  placedBy: person(names, h.placedById),
  placedAt: h.placedAt.toISOString(),
  releasedAt: h.releasedAt ? h.releasedAt.toISOString() : null,
  releaseReason: h.releaseReason,
});

/** Compliance, legal and operational holds: an amount kept out of available cash until a person releases it with a reason. */
@Injectable()
export class HoldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounts: CashAccountsService,
  ) {}

  async list(accountId: string, q: HoldListQuery) {
    await this.accounts.require(accountId);
    const where: Prisma.CashHoldWhereInput = {
      cashAccountId: accountId,
      ...(q.status === 'ACTIVE' ? { releasedAt: null } : q.status === 'RELEASED' ? { releasedAt: { not: null } } : {}),
      ...(q.q ? { reason: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const orderBy = buildOrderBy<Prisma.CashHoldOrderByWithRelationInput[]>(q, { placedAt: (d) => [{ placedAt: d }], amount: (d) => [{ amount: d }], kind: (d) => [{ kind: d }, { placedAt: 'desc' }] }, [{ placedAt: 'desc' }]);
    const [rows, total] = await Promise.all([this.prisma.cashHold.findMany({ where, orderBy, ...pageArgs(q) }), this.prisma.cashHold.count({ where })]);
    const names = await userNames(this.prisma, rows.map((r) => r.placedById));
    return paged(
      rows.map((r) => view(r, names)),
      total,
      q,
    );
  }

  async place(ctx: RequestContext, accountId: string, input: z.infer<typeof createHoldSchema>): Promise<HoldView> {
    const account = await this.accounts.require(accountId);
    if (account.status === 'CLOSED') throw cashConflict(`Cash account ${account.ref} is closed: no hold can be placed on it.`);
    const amount = money(input.amount);
    const row = await this.prisma.$transaction(async (tx) => {
      const h = await tx.cashHold.create({ data: { cashAccountId: accountId, kind: input.kind, amount, reason: input.reason, placedById: ctx.userId } });
      await this.audit.record({ ctx, entityType: 'CashHold', entityId: h.id, action: 'HOLD_PLACED', after: { account: account.ref, kind: h.kind, amount: amount.toFixed(2), currency: account.currency, reason: h.reason } }, tx);
      return h;
    }, CASH_TX);
    return view(row, new Map([[ctx.userId, ctx.name]]));
  }

  async release(ctx: RequestContext, id: string, input: z.infer<typeof releaseHoldSchema>): Promise<HoldView> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CashHold" WHERE id = ${id} FOR UPDATE`;
      const h = await tx.cashHold.findUnique({ where: { id }, include: { cashAccount: { select: { ref: true, currency: true } } } });
      if (!h) throw new NotFoundException('Hold not found');
      if (h.releasedAt) throw cashConflict('This hold has already been released.');
      const u = await tx.cashHold.update({ where: { id }, data: { releasedAt: new Date(), releasedById: ctx.userId, releaseReason: input.reason } });
      await this.audit.record(
        { ctx, entityType: 'CashHold', entityId: id, action: 'HOLD_RELEASED', before: { released: false, amount: h.amount.toFixed(2) }, after: { released: true, account: h.cashAccount.ref, kind: h.kind, amount: h.amount.toFixed(2) }, metadata: { reason: input.reason } },
        tx,
      );
      return u;
    }, CASH_TX);
    return view(row, await userNames(this.prisma, [row.placedById]));
  }
}
