import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import {
  JOURNAL_SOURCE_LABELS,
  JOURNAL_STATUS_LABELS,
  MANUAL_JOURNAL_SOURCES,
  P,
  type CreateManualJournalInput,
  type ExpectedMovementView,
  type JournalSource,
  type JournalStatus,
  type LedgerJournalDetail,
  type LedgerAccount,
  type LedgerJournalView,
  type LedgerPage,
  type RecordTransactionInput,
  type journalDecisionSchema,
  type journalRejectSchema,
  type reverseJournalSchema,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, money, toISODate } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TransactionsService } from '../portfolios/transactions.service';
import { AvailableCashService } from './available-cash.service';
import { CashAccountsService } from './cash-accounts.service';
import type { LedgerQuery } from './cash.dto';
import { CASH_TX, catDay, cashConflict, cashFail, parseAsOf, person, userNames } from './cash.util';
import { journalLines, LedgerPostingService, mirrorLines } from './ledger-posting.service';

const JOURNAL_INCLUDE = {
  lines: { orderBy: [{ isCashLine: 'desc' }, { debit: 'desc' }, { createdAt: 'asc' }] },
  cashAccount: { select: { id: true, ref: true, currency: true } },
} satisfies Prisma.LedgerJournalInclude;
type JournalRow = Prisma.LedgerJournalGetPayload<{ include: typeof JOURNAL_INCLUDE }>;

/** Sources a reversal journal may undo. Opening balances and trade settlements are corrected where they come from (the order / trade), a reversal cannot be reversed. */
const REVERSIBLE: JournalSource[] = ['CLIENT_DEPOSIT', 'CLIENT_WITHDRAWAL', 'DIVIDEND', 'EXTERNAL_FEE', 'MANUAL_ADJUSTMENT', 'BANK_STATEMENT'];

/** Cash direction each manual source allows. */
const MANUAL_DIRECTIONS: Record<(typeof MANUAL_JOURNAL_SOURCES)[number], Array<'IN' | 'OUT'>> = {
  CLIENT_DEPOSIT: ['IN'],
  DIVIDEND: ['IN'],
  EXTERNAL_FEE: ['OUT'],
  MANUAL_ADJUSTMENT: ['IN', 'OUT'],
};

const firstToken = (s: string | null) => (s ? s.trim().split(/\s+/)[0] || null : null);
const has = (ctx: RequestContext, p: string) => ctx.permissions.includes(p);
const stateLabel = (s: JournalStatus) => JOURNAL_STATUS_LABELS[s].toLowerCase();

/** The transaction type that books a journal's cash movement on the portfolio (the holding must move with the ledger). */
function transactionType(source: JournalSource, signed: Prisma.Decimal): RecordTransactionInput['type'] {
  if (signed.gt(0)) return source === 'DIVIDEND' ? 'DIVIDEND' : 'CASH_IN';
  return source === 'EXTERNAL_FEE' ? 'FEE' : 'CASH_OUT';
}

/**
 * The cash ledger: journals and their lines. A journal is created PENDING_APPROVAL by a `cash.manage` user (manual entry, or a reversal
 * of a posted journal) and POSTED only by a different `cash.approve` user; approving books the cash movement on the portfolio through
 * `TransactionsService.record` in the same transaction, so the ledger and the portfolio CASH holding stay equal to the cent. Journals
 * posted by the system (deposits, fees, dividends, order fills, withdrawals, opening balances) are written by `LedgerPostingService` from
 * inside the business event's own transaction. A POSTED journal and its lines are never updated or deleted: a correction is a reversal
 * journal that mirrors every line, needs the same independent approval, and on approval sets the original to REVERSED.
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounts: CashAccountsService,
    private readonly posting: LedgerPostingService,
    private readonly available: AvailableCashService,
    private readonly transactions: TransactionsService,
  ) {}

  // ── views ─────────────────────────────────────────────────────────────────
  async views(ctx: RequestContext, rows: JournalRow[]): Promise<LedgerJournalView[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const linked = Array.from(new Set(rows.flatMap((r) => [r.reversalOfId, r.reversedById]).filter((x): x is string => !!x)));
    const [names, refs, wds, recon, reversals] = await Promise.all([
      userNames(this.prisma, rows.flatMap((r) => [r.makerId, r.checkerId])),
      linked.length ? this.prisma.ledgerJournal.findMany({ where: { id: { in: linked } }, select: { id: true, ref: true } }) : Promise.resolve([]),
      this.prisma.withdrawal.findMany({ where: { journalId: { in: ids } }, select: { id: true, ref: true, journalId: true } }),
      this.prisma.bankStatementLine.findMany({ where: { matchedJournalId: { in: ids }, matchStatus: { in: ['SUGGESTED', 'MATCHED'] } }, select: { matchedJournalId: true, suggestionScore: true, matchStatus: true } }),
      this.prisma.ledgerJournal.findMany({ where: { reversalOfId: { in: ids } }, select: { reversalOfId: true } }),
    ]);
    const refOf = new Map(refs.map((r) => [r.id, r.ref]));
    const wdOf = new Map(wds.map((w) => [w.journalId as string, w]));
    const scoreOf = new Map(recon.map((l) => [l.matchedJournalId as string, l.suggestionScore ? Number(l.suggestionScore.toFixed(2)) : null]));
    const reversing = new Set(reversals.map((r) => r.reversalOfId as string));
    const mayApprove = has(ctx, P.CASH_APPROVE);
    const mayManage = has(ctx, P.CASH_MANAGE);

    return rows.map((r) => {
      const cash = r.lines.find((l) => l.isCashLine) ?? null;
      const wd = wdOf.get(r.id);
      const sourceLink: LedgerJournalView['sourceLink'] = wd
        ? { kind: 'WITHDRAWAL', id: wd.id, label: wd.ref }
        : r.orderId
          ? { kind: 'ORDER', id: r.orderId, label: firstToken(r.sourceRef) ?? 'Order' }
          : r.transactionId
            ? { kind: 'TRANSACTION', id: r.transactionId, label: firstToken(r.sourceRef) ?? 'Transaction' }
            : null;
      const pending = r.status === 'PENDING_APPROVAL';
      return {
        id: r.id,
        ref: r.ref,
        source: r.source,
        sourceRef: r.sourceRef,
        sourceLink,
        description: r.description,
        valueDate: toISODate(r.valueDate),
        postedAt: r.postedAt ? r.postedAt.toISOString() : null,
        status: r.status,
        cashLine: cash ? { account: cash.account, debit: cash.debit.toFixed(2), credit: cash.credit.toFixed(2), signed: cash.debit.sub(cash.credit).toFixed(2), currency: cash.currency } : null,
        lines: r.lines.map((l) => ({ id: l.id, account: l.account, isCashLine: l.isCashLine, debit: l.debit.toFixed(2), credit: l.credit.toFixed(2), currency: l.currency })),
        maker: person(names, r.makerId),
        checker: r.checkerId ? person(names, r.checkerId) : null,
        decisionNote: r.decisionNote,
        evidenceRef: r.evidenceRef,
        reconStatus: (r.reconStatus === 'MATCHED' || r.reconStatus === 'SUGGESTED' ? r.reconStatus : 'UNMATCHED') as LedgerJournalView['reconStatus'],
        reversalOf: r.reversalOfId && refOf.get(r.reversalOfId) ? { id: r.reversalOfId, ref: refOf.get(r.reversalOfId)! } : null,
        reversedBy: r.reversedById && refOf.get(r.reversedById) ? { id: r.reversedById, ref: refOf.get(r.reversedById)! } : null,
        cashAccount: r.cashAccount,
        reconScore: scoreOf.get(r.id) ?? null,
        actions: {
          approve: pending && mayApprove && r.makerId !== ctx.userId,
          reject: pending && mayApprove && r.makerId !== ctx.userId,
          reverse: r.status === 'POSTED' && mayManage && REVERSIBLE.includes(r.source) && !r.reversedById && !reversing.has(r.id),
        },
      };
    });
  }

  private async load(id: string): Promise<JournalRow> {
    const j = await this.prisma.ledgerJournal.findUnique({ where: { id }, include: JOURNAL_INCLUDE });
    if (!j) throw new NotFoundException('Journal not found');
    return j;
  }

  async one(ctx: RequestContext, id: string): Promise<LedgerJournalView> {
    return (await this.views(ctx, [await this.load(id)]))[0]!;
  }

  // ── reads ─────────────────────────────────────────────────────────────────
  /**
   * The ledger of one account, newest value date first. `totals` cover the POSTED (and REVERSED, which their reversals cancel) journals of
   * the period `from`..`to` by value date, regardless of the status / source / text filters: opening = posted cash before `from`
   * (zero when there is no `from`), inflows = cash-line debits, outflows = cash-line credits, closing = opening + inflows - outflows,
   * plus the debit = credit check over every line of those journals.
   */
  async ledger(ctx: RequestContext, accountId: string, q: LedgerQuery): Promise<LedgerPage> {
    await this.accounts.require(accountId);
    const where: Prisma.LedgerJournalWhereInput = {
      cashAccountId: accountId,
      ...(q.status?.length ? { status: { in: q.status as JournalStatus[] } } : {}),
      ...(q.source?.length ? { source: { in: q.source as JournalSource[] } } : {}),
      ...(q.from || q.to ? { valueDate: { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lte: dateOnly(q.to) } : {}) } } : {}),
      ...(q.q
        ? {
            OR: [
              { ref: { contains: q.q, mode: 'insensitive' } },
              { sourceRef: { contains: q.q, mode: 'insensitive' } },
              { description: { contains: q.q, mode: 'insensitive' } },
              { evidenceRef: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const orderBy = buildOrderBy<Prisma.LedgerJournalOrderByWithRelationInput[]>(
      q,
      {
        valueDate: (d) => [{ valueDate: d }, { createdAt: d }],
        ref: (d) => [{ ref: d }],
        source: (d) => [{ source: d }, { createdAt: 'desc' }],
        status: (d) => [{ status: d }, { createdAt: 'desc' }],
        postedAt: (d) => [{ postedAt: { sort: d, nulls: 'last' } }, { createdAt: d }],
      },
      [{ valueDate: 'desc' }, { createdAt: 'desc' }],
    );
    const from = q.from ?? null;
    const to = q.to ?? null;
    const [rows, total, t] = await Promise.all([
      this.prisma.ledgerJournal.findMany({ where, orderBy, ...pageArgs(q), include: JOURNAL_INCLUDE }),
      this.prisma.ledgerJournal.count({ where }),
      this.prisma.$queryRaw<Array<{ opening: string; inflows: string; outflows: string; debits: string; credits: string }>>(Prisma.sql`
        SELECT
          COALESCE(SUM(CASE WHEN l."isCashLine" AND ${from}::date IS NOT NULL AND j."valueDate" < ${from}::date THEN l.debit - l.credit END), 0)::text AS opening,
          COALESCE(SUM(CASE WHEN l."isCashLine" AND (${from}::date IS NULL OR j."valueDate" >= ${from}::date) AND (${to}::date IS NULL OR j."valueDate" <= ${to}::date) THEN l.debit END), 0)::text AS inflows,
          COALESCE(SUM(CASE WHEN l."isCashLine" AND (${from}::date IS NULL OR j."valueDate" >= ${from}::date) AND (${to}::date IS NULL OR j."valueDate" <= ${to}::date) THEN l.credit END), 0)::text AS outflows,
          COALESCE(SUM(CASE WHEN (${from}::date IS NULL OR j."valueDate" >= ${from}::date) AND (${to}::date IS NULL OR j."valueDate" <= ${to}::date) THEN l.debit END), 0)::text AS debits,
          COALESCE(SUM(CASE WHEN (${from}::date IS NULL OR j."valueDate" >= ${from}::date) AND (${to}::date IS NULL OR j."valueDate" <= ${to}::date) THEN l.credit END), 0)::text AS credits
        FROM "LedgerLine" l JOIN "LedgerJournal" j ON j.id = l."journalId"
        WHERE l."cashAccountId" = ${accountId} AND j.status IN ('POSTED', 'REVERSED')
      `),
    ]);
    const tot = t[0] ?? { opening: '0', inflows: '0', outflows: '0', debits: '0', credits: '0' };
    const opening = D(tot.opening);
    const inflows = D(tot.inflows);
    const outflows = D(tot.outflows);
    return {
      ...paged(await this.views(ctx, rows), total, q),
      totals: {
        opening: opening.toFixed(2),
        inflows: inflows.toFixed(2),
        outflows: outflows.toFixed(2),
        closing: opening.add(inflows).sub(outflows).toFixed(2),
        debits: D(tot.debits).toFixed(2),
        credits: D(tot.credits).toFixed(2),
        balanced: D(tot.debits).equals(D(tot.credits)),
      },
    };
  }

  /** The journal with its audit trail and the statement lines that match or suggest it. */
  async detail(ctx: RequestContext, id: string): Promise<LedgerJournalDetail> {
    const j = await this.load(id);
    const [view, events, lines] = await Promise.all([
      this.views(ctx, [j]),
      this.prisma.auditEvent.findMany({ where: { entityType: 'LedgerJournal', entityId: id }, orderBy: { createdAt: 'asc' } }),
      this.prisma.bankStatementLine.findMany({
        where: { matchedJournalId: id, matchStatus: { in: ['SUGGESTED', 'MATCHED'] } },
        include: { statementImport: { select: { id: true, ref: true } } },
        orderBy: { valueDate: 'asc' },
      }),
    ]);
    return {
      ...view[0]!,
      trace: events.map((e) => {
        const meta = (e.metadata ?? {}) as { note?: string; reason?: string };
        return { at: e.createdAt.toISOString(), action: e.action, actor: e.actorEmail, note: meta.reason ?? meta.note ?? null };
      }),
      statementLines: lines.map((l) => ({
        id: l.id,
        importId: l.statementImport.id,
        importRef: l.statementImport.ref,
        valueDate: toISODate(l.valueDate),
        description: l.description,
        reference: l.reference,
        amount: l.amount.toFixed(2),
        matchStatus: l.matchStatus,
        suggestionScore: l.suggestionScore ? Number(l.suggestionScore.toFixed(2)) : null,
      })),
    };
  }

  /** Money that is booked or known but not yet settled (the Expected cash tab): future-dated posted journals, unsettled trades that have no journal, pending withdrawals and pending journals. */
  async expected(accountId: string, asOfRaw?: string): Promise<ExpectedMovementView[]> {
    const account = await this.accounts.require(accountId);
    const { day } = parseAsOf(asOfRaw);
    const [future, pending, withdrawals, settlements] = await Promise.all([
      this.prisma.ledgerJournal.findMany({ where: { cashAccountId: accountId, status: { in: ['POSTED', 'REVERSED'] }, valueDate: { gt: day } }, include: { lines: { where: { isCashLine: true } } }, orderBy: { valueDate: 'asc' } }),
      this.prisma.ledgerJournal.findMany({ where: { cashAccountId: accountId, status: 'PENDING_APPROVAL' }, include: { lines: { where: { isCashLine: true } } }, orderBy: { valueDate: 'asc' } }),
      this.prisma.withdrawal.findMany({ where: { cashAccountId: accountId, status: 'PENDING_APPROVAL' }, orderBy: { valueDate: 'asc' } }),
      this.prisma.settlement.findMany({
        where: { portfolioId: account.portfolioId, status: { in: ['PENDING', 'INSTRUCTED'] } },
        include: { transaction: { select: { id: true, ref: true } } },
      }),
    ]);
    // unsettled trades whose cash is already a posted journal are covered by that journal (listed above when future-dated)
    const journalled = settlements.length ? await this.prisma.ledgerJournal.findMany({ where: { transactionId: { in: settlements.map((s) => s.transactionId) }, status: { in: ['POSTED', 'REVERSED'] } }, select: { transactionId: true } }) : [];
    const covered = new Set(journalled.map((j) => j.transactionId));
    const signed = (j: { lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }> }) => j.lines.reduce((a, l) => a.add(l.debit).sub(l.credit), D(0));
    const out: ExpectedMovementView[] = [
      ...future.map((j): ExpectedMovementView => ({ kind: 'FUTURE_JOURNAL', ref: j.ref, description: j.description, expectedDate: toISODate(j.valueDate), amount: signed(j).toFixed(2), currency: account.currency, status: j.status, link: { kind: 'JOURNAL', id: j.id } })),
      ...settlements
        .filter((s) => !covered.has(s.transactionId))
        .map((s): ExpectedMovementView => ({
          kind: 'UNSETTLED_TRADE',
          ref: s.transaction.ref,
          description: `${s.side === 'SELL' ? 'Sale' : 'Purchase'} settlement (${s.status.toLowerCase()}), cash already moved in the book before the ledger existed`,
          expectedDate: toISODate(s.settlementDate),
          amount: (s.side === 'SELL' ? s.amount : s.amount.neg()).toFixed(2),
          currency: s.currency,
          status: s.status,
          link: { kind: 'TRANSACTION', id: s.transaction.id },
        })),
      ...withdrawals.map((w): ExpectedMovementView => ({ kind: 'PENDING_WITHDRAWAL', ref: w.ref, description: `Withdrawal to ${w.beneficiaryName} awaiting approval`, expectedDate: toISODate(w.valueDate), amount: w.amount.neg().toFixed(2), currency: w.currency, status: w.status, link: { kind: 'WITHDRAWAL', id: w.id } })),
      ...pending.map((j): ExpectedMovementView => ({ kind: 'PENDING_JOURNAL', ref: j.ref, description: j.description, expectedDate: toISODate(j.valueDate), amount: signed(j).toFixed(2), currency: account.currency, status: j.status, link: { kind: 'JOURNAL', id: j.id } })),
    ];
    return out.sort((a, b) => (a.expectedDate < b.expectedDate ? -1 : a.expectedDate > b.expectedDate ? 1 : a.ref.localeCompare(b.ref)));
  }

  // ── manual journal (maker) ────────────────────────────────────────────────
  async createManual(ctx: RequestContext, input: CreateManualJournalInput): Promise<LedgerJournalView> {
    const account = await this.accounts.require(input.cashAccountId);
    if (account.status !== 'ACTIVE') throw cashConflict(`Cash account ${account.ref} is ${account.status.toLowerCase()}: no new journals can be entered on it.`);
    if (account.portfolio.status !== 'ACTIVE') throw cashConflict(`${account.portfolio.ref} is not active: cash can only move on an active portfolio.`);
    if (!MANUAL_DIRECTIONS[input.source].includes(input.direction)) {
      throw cashFail(`${JOURNAL_SOURCE_LABELS[input.source]} can only be cash ${MANUAL_DIRECTIONS[input.source][0] === 'IN' ? 'in' : 'out'}.`, { direction: `${JOURNAL_SOURCE_LABELS[input.source]} is cash ${MANUAL_DIRECTIONS[input.source][0] === 'IN' ? 'in' : 'out'} only` });
    }
    const amount = money(input.amount);
    if (!amount.gt(0)) throw cashFail('The amount must be at least 0.01.', { amount: 'Must be at least 0.01' });
    const valueDate = dateOnly(input.valueDate);
    if (valueDate.getTime() > catDay().getTime() + 90 * 86400000) throw cashFail('The value date cannot be more than 90 days ahead.', { valueDate: 'Cannot be more than 90 days ahead' });
    const created = await this.prisma.$transaction(async (tx) => {
      return this.posting.create(tx, {
        cashAccount: account,
        source: input.source,
        sourceRef: null,
        description: input.description,
        valueDate,
        lines: journalLines(input.source, input.direction, amount),
        status: 'PENDING_APPROVAL',
        makerId: ctx.userId,
        evidenceRef: input.evidenceRef,
        ctx,
        auditAction: 'JOURNAL_SUBMITTED',
        auditMetadata: { direction: input.direction, amount: amount.toFixed(2) },
      });
    }, CASH_TX);
    return this.one(ctx, created.id);
  }

  // ── decisions (checker) ───────────────────────────────────────────────────
  private async lock(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "LedgerJournal" WHERE id = ${id} FOR UPDATE`;
    const j = await tx.ledgerJournal.findUnique({ where: { id }, include: { lines: true, cashAccount: { select: { id: true, ref: true, currency: true, status: true, portfolioId: true } } } });
    if (!j) throw new NotFoundException('Journal not found');
    return j;
  }

  /** Maker is not checker: 403 when the caller entered the journal. */
  private assertIndependent(j: { ref: string; makerId: string }, ctx: RequestContext, verb: string) {
    if (j.makerId === ctx.userId) throw new ForbiddenException(`Independent approval required: you entered ${j.ref} and cannot ${verb} it.`);
  }

  /**
   * Approve a pending journal. A manual journal books its cash movement on the portfolio through `TransactionsService.record` (so the
   * CASH holding moves with the ledger; a movement that would overdraw the portfolio cash is refused 422) and posts. A reversal journal
   * books the opposite movement of the journal it reverses and sets that original to REVERSED. All in one transaction.
   */
  async approve(ctx: RequestContext, id: string, input: z.infer<typeof journalDecisionSchema>): Promise<LedgerJournalView> {
    const pre = await this.prisma.ledgerJournal.findUnique({ where: { id }, select: { ref: true, status: true, makerId: true } });
    if (!pre) throw new NotFoundException('Journal not found');
    if (pre.status !== 'PENDING_APPROVAL') throw cashConflict(`${pre.ref} is ${stateLabel(pre.status)}: only a journal pending approval can be approved.`);
    this.assertIndependent(pre, ctx, 'approve');

    await this.prisma.$transaction(async (tx) => {
      const j = await this.lock(tx, id);
      if (j.status !== 'PENDING_APPROVAL') throw cashConflict(`${j.ref} is ${stateLabel(j.status)}: only a journal pending approval can be approved.`);
      this.assertIndependent(j, ctx, 'approve');
      if (j.cashAccount.status !== 'ACTIVE') throw cashConflict(`Cash account ${j.cashAccount.ref} is ${j.cashAccount.status.toLowerCase()}: the journal cannot be posted.`);
      const cashLine = j.lines.find((l) => l.isCashLine);
      if (!cashLine) throw cashFail(`${j.ref} has no cash line.`);
      this.posting.assertBalanced(j.lines.map((l) => ({ account: l.account as LedgerAccount, debit: l.debit, credit: l.credit, isCashLine: l.isCashLine })), j.cashAccount.currency);
      const signed = cashLine.debit.sub(cashLine.credit);
      const reversal = j.reversalOfId ? await this.lock(tx, j.reversalOfId) : null;
      if (reversal && reversal.status !== 'POSTED') throw cashConflict(`${reversal.ref} is ${stateLabel(reversal.status)}: a journal that is not posted, or is already reversed, cannot be reversed.`);

      const txn = await this.transactions.record(
        ctx,
        {
          portfolioId: j.cashAccount.portfolioId,
          type: transactionType(reversal ? reversal.source : j.source, signed),
          amount: signed.abs().toNumber(),
          currency: j.cashAccount.currency as RecordTransactionInput['currency'],
          tradeDate: toISODate(catDay()),
          settlementDate: toISODate(j.valueDate),
          notes: reversal ? `Reversal of ${reversal.ref}: ${j.description}` : `${j.ref}: ${j.description}${j.evidenceRef ? ` (evidence ${j.evidenceRef})` : ''}`,
          status: 'COMPLETED',
        },
        tx,
        { dealingKind: reversal ? 'REVERSAL' : 'TRANSACTION', cash: { skipJournal: true } },
      );
      const now = new Date();
      await tx.ledgerJournal.update({
        where: { id },
        data: { status: 'POSTED', checkerId: ctx.userId, decidedAt: now, postedAt: now, decisionNote: input.note || null, transactionId: txn.id, ...(reversal ? {} : { sourceRef: `${txn.ref} ${j.source}` }) },
      });
      if (reversal) await tx.ledgerJournal.update({ where: { id: reversal.id }, data: { status: 'REVERSED', reversedById: j.id } });
      await this.audit.record(
        {
          ctx,
          entityType: 'LedgerJournal',
          entityId: id,
          action: 'JOURNAL_APPROVED',
          before: { status: j.status },
          after: { status: 'POSTED', ref: j.ref, cash: signed.toFixed(2), currency: j.cashAccount.currency, transaction: txn.ref, checker: ctx.email },
          metadata: { note: input.note, maker: j.makerId, reversalOf: reversal?.ref },
        },
        tx,
      );
      if (reversal) {
        await this.audit.record({ ctx, entityType: 'LedgerJournal', entityId: reversal.id, action: 'JOURNAL_REVERSED', before: { status: 'POSTED' }, after: { status: 'REVERSED', reversedBy: j.ref }, metadata: { note: input.note } }, tx);
      }
    }, CASH_TX);
    return this.one(ctx, id);
  }

  async reject(ctx: RequestContext, id: string, input: z.infer<typeof journalRejectSchema>): Promise<LedgerJournalView> {
    await this.prisma.$transaction(async (tx) => {
      const j = await this.lock(tx, id);
      if (j.status !== 'PENDING_APPROVAL') throw cashConflict(`${j.ref} is ${stateLabel(j.status)}: only a journal pending approval can be rejected.`);
      this.assertIndependent(j, ctx, 'reject');
      // a rejected reversal frees its original so a corrected reversal can be requested (the link is kept in the audit trail and the reference text)
      await tx.ledgerJournal.update({
        where: { id },
        data: { status: 'REJECTED', checkerId: ctx.userId, decidedAt: new Date(), decisionNote: input.note, ...(j.reversalOfId ? { reversalOfId: null, sourceRef: j.sourceRef ?? 'REVERSAL' } : {}) },
      });
      await this.audit.record(
        { ctx, entityType: 'LedgerJournal', entityId: id, action: 'JOURNAL_REJECTED', before: { status: j.status }, after: { status: 'REJECTED', ref: j.ref }, metadata: { reason: input.note, maker: j.makerId, reversalOfId: j.reversalOfId } },
        tx,
      );
    }, CASH_TX);
    return this.one(ctx, id);
  }

  /** Request the reversal of a posted journal: a PENDING_APPROVAL journal that mirrors every line and points at the original. */
  async reverse(ctx: RequestContext, id: string, input: z.infer<typeof reverseJournalSchema>): Promise<LedgerJournalView> {
    const created = await this.prisma.$transaction(async (tx) => {
      const o = await this.lock(tx, id);
      if (o.status === 'REVERSED') throw cashConflict(`${o.ref} has already been reversed; a journal is never reversed twice.`);
      if (o.status !== 'POSTED') throw cashConflict(`${o.ref} is ${stateLabel(o.status)}: only a posted journal can be reversed.`);
      if (o.source === 'REVERSAL') throw cashConflict(`${o.ref} is itself a reversal and cannot be reversed. Enter a new journal instead.`);
      if (o.source === 'OPENING_BALANCE') throw cashConflict(`${o.ref} is the opening balance and cannot be reversed. Correct it with a manual adjustment.`);
      if (o.source === 'ORDER_SETTLEMENT') throw cashConflict(`${o.ref} settles an order fill: a cash reversal would leave the securities position unchanged. Correct the trade through the order, not through the cash ledger.`);
      const existing = await tx.ledgerJournal.findUnique({ where: { reversalOfId: id }, select: { ref: true, status: true } });
      if (existing) throw cashConflict(`${o.ref} already has a reversal (${existing.ref}, ${stateLabel(existing.status)}).`);
      const account = await tx.cashAccount.findUnique({ where: { id: o.cashAccountId }, select: { id: true, ref: true, currency: true, status: true } });
      if (!account || account.status !== 'ACTIVE') throw cashConflict(`Cash account ${account?.ref ?? ''} is ${account?.status.toLowerCase() ?? 'missing'}: no new journals can be entered on it.`);
      const today = catDay();
      const j = await this.posting.create(tx, {
        cashAccount: account,
        source: 'REVERSAL',
        sourceRef: `REVERSAL OF ${o.ref}`,
        description: `Reversal of ${o.ref}: ${input.reason}`,
        // the reversal values on the later of today and the original's value date, so a future-dated original is never half undone
        valueDate: o.valueDate.getTime() > today.getTime() ? o.valueDate : today,
        lines: mirrorLines(o.lines),
        status: 'PENDING_APPROVAL',
        makerId: ctx.userId,
        evidenceRef: o.ref,
        reversalOfId: o.id,
        ctx,
        auditAction: 'JOURNAL_REVERSAL_REQUESTED',
        auditMetadata: { reason: input.reason, original: o.ref },
      });
      await this.audit.record({ ctx, entityType: 'LedgerJournal', entityId: o.id, action: 'JOURNAL_REVERSAL_REQUESTED', before: { status: o.status }, after: { status: o.status, reversalJournal: j.ref }, metadata: { reason: input.reason } }, tx);
      return j;
    }, CASH_TX);
    return this.one(ctx, created.id);
  }
}

