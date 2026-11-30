import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { P, formatMoney, journalRejectSchema, type CreateWithdrawalInput, type RecordTransactionInput, type WithdrawalView } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { assertInvestorCanDeal } from '../../common/eligibility';
import { D, dateOnly, money, toISODate } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { TransactionsService } from '../portfolios/transactions.service';
import { AvailableCashService } from './available-cash.service';
import { CashAccountsService } from './cash-accounts.service';
import type { WithdrawalListQuery } from './cash.dto';
import { CASH_TX, catDay, cashConflict, cashFail, labelOf, person, userNames } from './cash.util';

const WITHDRAWAL_INCLUDE = {
  cashAccount: { select: { id: true, ref: true, name: true, currency: true, portfolioId: true, portfolio: { select: { id: true, ref: true, name: true } } } },
} satisfies Prisma.WithdrawalInclude;
type WithdrawalRow = Prisma.WithdrawalGetPayload<{ include: typeof WITHDRAWAL_INCLUDE }>;

const has = (ctx: RequestContext, p: string) => ctx.permissions.includes(p);

/**
 * Client withdrawals (rule 7), maker-checker. A `cash.manage` user requests an amount (at most the withdrawable cash at that moment) to
 * the beneficiary taken from the investor's approved bank details (masked, never typed). A different `cash.approve` user approves, which
 * re-checks eligibility, the bank details and the available amount, then books ONE `TransactionsService.record` CASH_OUT with the
 * WITHDRAWAL dealing kind (the manual `POST /transactions` cash-out refusal stays), posts the CLIENT_WITHDRAWAL journal and links it.
 * The maker may cancel while the withdrawal is pending; a pending withdrawal already reduces available cash.
 */
@Injectable()
export class WithdrawalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly accounts: CashAccountsService,
    private readonly available: AvailableCashService,
    private readonly transactions: TransactionsService,
  ) {}

  // ── views ─────────────────────────────────────────────────────────────────
  private async views(ctx: RequestContext, rows: WithdrawalRow[]): Promise<WithdrawalView[]> {
    if (!rows.length) return [];
    const journalIds = rows.map((r) => r.journalId).filter((x): x is string => !!x);
    const [names, journals] = await Promise.all([
      userNames(this.prisma, rows.flatMap((r) => [r.requestedById, r.approvedById])),
      journalIds.length ? this.prisma.ledgerJournal.findMany({ where: { id: { in: journalIds } }, select: { id: true, ref: true } }) : Promise.resolve([]),
    ]);
    const ref = new Map(journals.map((j) => [j.id, j.ref]));
    const mayApprove = has(ctx, P.CASH_APPROVE);
    const mayManage = has(ctx, P.CASH_MANAGE);
    return rows.map((w) => {
      const pending = w.status === 'PENDING_APPROVAL';
      return {
        id: w.id,
        ref: w.ref,
        cashAccount: { id: w.cashAccount.id, ref: w.cashAccount.ref, name: w.cashAccount.name, currency: w.cashAccount.currency },
        portfolio: w.cashAccount.portfolio,
        amount: w.amount.toFixed(2),
        currency: w.currency,
        beneficiaryName: w.beneficiaryName,
        beneficiaryBank: w.beneficiaryBank,
        beneficiaryAccountMasked: w.beneficiaryAccountMasked,
        reason: w.reason,
        valueDate: toISODate(w.valueDate),
        status: w.status,
        requestedBy: person(names, w.requestedById),
        approvedBy: w.approvedById ? person(names, w.approvedById) : null,
        decidedAt: w.decidedAt ? w.decidedAt.toISOString() : null,
        decisionNote: w.decisionNote,
        journal: w.journalId && ref.get(w.journalId) ? { id: w.journalId, ref: ref.get(w.journalId)! } : null,
        createdAt: w.createdAt.toISOString(),
        actions: {
          approve: pending && mayApprove && w.requestedById !== ctx.userId,
          reject: pending && mayApprove && w.requestedById !== ctx.userId,
          cancel: pending && mayManage && w.requestedById === ctx.userId,
        },
      };
    });
  }

  private async load(id: string): Promise<WithdrawalRow> {
    const w = await this.prisma.withdrawal.findUnique({ where: { id }, include: WITHDRAWAL_INCLUDE });
    if (!w) throw new NotFoundException('Withdrawal not found');
    return w;
  }

  private async one(ctx: RequestContext, id: string): Promise<WithdrawalView> {
    return (await this.views(ctx, [await this.load(id)]))[0]!;
  }

  async list(ctx: RequestContext, q: WithdrawalListQuery) {
    const where: Prisma.WithdrawalWhereInput = {
      ...(q.cashAccountId ? { cashAccountId: q.cashAccountId } : {}),
      ...(q.status?.length ? { status: { in: q.status as Array<WithdrawalView['status']> } } : {}),
      ...(q.q
        ? {
            OR: [
              { ref: { contains: q.q, mode: 'insensitive' } },
              { beneficiaryName: { contains: q.q, mode: 'insensitive' } },
              { reason: { contains: q.q, mode: 'insensitive' } },
              { cashAccount: { ref: { contains: q.q, mode: 'insensitive' } } },
              { cashAccount: { portfolio: { name: { contains: q.q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const orderBy = buildOrderBy<Prisma.WithdrawalOrderByWithRelationInput[]>(
      q,
      { createdAt: (d) => [{ createdAt: d }], ref: (d) => [{ ref: d }], amount: (d) => [{ amount: d }], valueDate: (d) => [{ valueDate: d }, { createdAt: 'desc' }], status: (d) => [{ status: d }, { createdAt: 'desc' }] },
      [{ createdAt: 'desc' }],
    );
    const [rows, total] = await Promise.all([this.prisma.withdrawal.findMany({ where, orderBy, ...pageArgs(q), include: WITHDRAWAL_INCLUDE }), this.prisma.withdrawal.count({ where })]);
    return paged(await this.views(ctx, rows), total, q);
  }

  // ── request (maker) ───────────────────────────────────────────────────────
  /** The account, its portfolio and the investor's approved bank details, with every refusal a request or an approval must make. */
  private async context(accountId: string, kind: 'request' | 'approve') {
    const account = await this.prisma.cashAccount.findUnique({
      where: { id: accountId },
      include: { portfolio: { select: { id: true, ref: true, name: true, status: true, investorId: true } }, investor: { select: { id: true, ref: true, legalName: true, bankName: true, bankAccountHolder: true, bankAccountMasked: true, bankCurrency: true } } },
    });
    if (!account) throw new NotFoundException('Cash account not found');
    if (account.status !== 'ACTIVE') throw cashConflict(`Cash account ${account.ref} is ${account.status.toLowerCase()}: a withdrawal cannot be ${kind === 'request' ? 'requested on' : 'approved for'} it.`);
    if (account.portfolio.status !== 'ACTIVE') throw cashConflict(`${account.portfolio.ref} is not active: cash can only leave an active portfolio.`);
    await assertInvestorCanDeal(this.prisma, account.investorId, 'WITHDRAWAL');
    const inv = account.investor;
    if (!inv.bankName || !inv.bankAccountHolder || !inv.bankAccountMasked) {
      throw cashConflict(`${inv.legalName} has no approved bank details on file. The beneficiary is taken from the bank details approved with the client's application; it cannot be typed here.`);
    }
    if (inv.bankCurrency && inv.bankCurrency !== account.currency) {
      throw cashConflict(`The approved bank account of ${inv.legalName} is held in ${inv.bankCurrency}; ${account.ref} is in ${account.currency}. A withdrawal must go to a bank account in the same currency.`);
    }
    return { account, beneficiary: { name: inv.bankAccountHolder, bank: inv.bankName, masked: inv.bankAccountMasked } };
  }

  async create(ctx: RequestContext, input: CreateWithdrawalInput): Promise<WithdrawalView> {
    const { account, beneficiary } = await this.context(input.cashAccountId, 'request');
    const amount = money(input.amount);
    if (!amount.gt(0)) throw cashFail('The amount must be at least 0.01.', { amount: 'Must be at least 0.01' });
    const valueDate = dateOnly(input.valueDate);
    if (valueDate.getTime() < catDay().getTime()) throw cashFail('The value date cannot be in the past.', { valueDate: 'Cannot be in the past' });

    const id = await this.prisma.$transaction(async (tx) => {
      // serialise requests and reservations on this account, then check the amount on the locked snapshot
      await tx.$queryRaw`SELECT id FROM "CashAccount" WHERE id = ${account.id} FOR UPDATE`;
      const pos = await this.available.position(account.id, {}, tx);
      if (amount.gt(D(pos.withdrawable))) {
        throw cashFail(`The amount exceeds the withdrawable cash of ${formatMoney(pos.withdrawable, account.currency, { native: true })} (settled cash less reservations, holds, pending withdrawals and the minimum buffer).`, {
          amount: `At most ${formatMoney(pos.withdrawable, account.currency, { native: true })}`,
        });
      }
      const ref = await this.refs.generic('WD', 6, tx);
      const w = await tx.withdrawal.create({
        data: {
          ref,
          cashAccountId: account.id,
          amount,
          currency: account.currency,
          beneficiaryName: beneficiary.name,
          beneficiaryBank: beneficiary.bank,
          beneficiaryAccountMasked: beneficiary.masked,
          reason: input.reason,
          valueDate,
          requestedById: ctx.userId,
        },
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'Withdrawal',
          entityId: w.id,
          action: 'WITHDRAWAL_REQUESTED',
          after: { ref, account: account.ref, amount: amount.toFixed(2), currency: account.currency, beneficiary: `${beneficiary.name} · ${beneficiary.bank} · ${beneficiary.masked}`, valueDate: input.valueDate, reason: input.reason, withdrawableAtRequest: pos.withdrawable },
        },
        tx,
      );
      return w.id;
    }, CASH_TX);
    return this.one(ctx, id);
  }

  // ── decisions (checker) ───────────────────────────────────────────────────
  private assertIndependent(w: { ref: string; requestedById: string }, ctx: RequestContext, verb: string) {
    if (w.requestedById === ctx.userId) throw new ForbiddenException(`Independent approval required: you requested ${w.ref} and cannot ${verb} it.`);
  }

  async approve(ctx: RequestContext, id: string, note?: string): Promise<WithdrawalView> {
    const w0 = await this.load(id);
    if (w0.status !== 'PENDING_APPROVAL') throw cashConflict(`${w0.ref} is ${labelOf(w0.status)}: only a pending withdrawal can be approved.`);
    this.assertIndependent(w0, ctx, 'approve');
    // eligibility, account state and the bank details are re-checked at approval (they may have changed since the request)
    const { account, beneficiary } = await this.context(w0.cashAccountId, 'approve');
    if (beneficiary.masked !== w0.beneficiaryAccountMasked || beneficiary.bank !== w0.beneficiaryBank) {
      throw cashConflict(`The approved bank details of the client changed after ${w0.ref} was requested. Cancel it and request the withdrawal again so the beneficiary is current.`);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Withdrawal" WHERE id = ${id} FOR UPDATE`;
      const w = await tx.withdrawal.findUnique({ where: { id } });
      if (!w) throw new NotFoundException('Withdrawal not found');
      if (w.status !== 'PENDING_APPROVAL') throw cashConflict(`${w.ref} is ${labelOf(w.status)}: only a pending withdrawal can be approved.`);
      this.assertIndependent(w, ctx, 'approve');
      await tx.$queryRaw`SELECT id FROM "CashAccount" WHERE id = ${account.id} FOR UPDATE`;
      // the amount must still be available, not counting this withdrawal's own pending amount
      const pos = await this.available.position(account.id, { excludeWithdrawalId: id }, tx);
      if (w.amount.gt(D(pos.withdrawable))) {
        throw cashConflict(`${w.ref} can no longer be paid: ${formatMoney(pos.withdrawable, account.currency, { native: true })} is withdrawable now, ${formatMoney(w.amount.toFixed(2), account.currency, { native: true })} was requested.`);
      }
      const txn = await this.transactions.record(
        ctx,
        {
          portfolioId: account.portfolioId,
          type: 'CASH_OUT',
          amount: w.amount.toNumber(),
          currency: account.currency as RecordTransactionInput['currency'],
          tradeDate: toISODate(catDay()),
          settlementDate: toISODate(w.valueDate),
          notes: `Withdrawal ${w.ref} to ${w.beneficiaryName} (${w.beneficiaryBank} ${w.beneficiaryAccountMasked}): ${w.reason}`,
          status: 'COMPLETED',
        },
        tx,
        { dealingKind: 'WITHDRAWAL', cash: { source: 'CLIENT_WITHDRAWAL', sourceRef: `${w.ref} CLIENT_WITHDRAWAL`, description: `Client withdrawal ${w.ref}: ${w.reason}`, makerId: w.requestedById, checkerId: ctx.userId } },
      );
      const now = new Date();
      await tx.withdrawal.update({ where: { id }, data: { status: 'APPROVED', approvedById: ctx.userId, decidedAt: now, decisionNote: note || null, journalId: txn.journal?.id ?? null } });
      await this.audit.record(
        {
          ctx,
          entityType: 'Withdrawal',
          entityId: id,
          action: 'WITHDRAWAL_APPROVED',
          before: { status: w.status },
          after: { status: 'APPROVED', ref: w.ref, amount: w.amount.toFixed(2), currency: w.currency, transaction: txn.ref, journal: txn.journal?.ref ?? null },
          metadata: { note, requestedBy: w.requestedById },
        },
        tx,
      );
    }, CASH_TX);
    return this.one(ctx, id);
  }

  async reject(ctx: RequestContext, id: string, input: z.infer<typeof journalRejectSchema>): Promise<WithdrawalView> {
    await this.decideWithoutPosting(ctx, id, 'REJECTED', input.note, true);
    return this.one(ctx, id);
  }

  /** The maker may cancel their own pending request. */
  async cancel(ctx: RequestContext, id: string, note?: string): Promise<WithdrawalView> {
    await this.decideWithoutPosting(ctx, id, 'CANCELLED', note, false);
    return this.one(ctx, id);
  }

  private async decideWithoutPosting(ctx: RequestContext, id: string, status: 'REJECTED' | 'CANCELLED', note: string | undefined, independent: boolean) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Withdrawal" WHERE id = ${id} FOR UPDATE`;
      const w = await tx.withdrawal.findUnique({ where: { id } });
      if (!w) throw new NotFoundException('Withdrawal not found');
      if (w.status !== 'PENDING_APPROVAL') throw cashConflict(`${w.ref} is ${labelOf(w.status)}: only a pending withdrawal can be ${status === 'REJECTED' ? 'rejected' : 'cancelled'}.`);
      if (independent) this.assertIndependent(w, ctx, 'reject');
      else if (w.requestedById !== ctx.userId) throw new ForbiddenException(`Only the person who requested ${w.ref} can cancel it; an approver rejects it instead.`);
      await tx.withdrawal.update({ where: { id }, data: { status, decidedAt: new Date(), decisionNote: note || null, ...(independent ? { approvedById: ctx.userId } : {}) } });
      await this.audit.record(
        { ctx, entityType: 'Withdrawal', entityId: id, action: status === 'REJECTED' ? 'WITHDRAWAL_REJECTED' : 'WITHDRAWAL_CANCELLED', before: { status: w.status }, after: { status, ref: w.ref, amount: w.amount.toFixed(2) }, metadata: { reason: note, requestedBy: w.requestedById } },
        tx,
      );
    }, CASH_TX);
  }
}
