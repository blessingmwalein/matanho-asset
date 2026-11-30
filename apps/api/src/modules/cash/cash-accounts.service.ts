import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type CashAccount } from '@prisma/client';
import type { z } from 'zod';
import { updateCashAccountSchema, type CashAccountView, type CashSummary } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import type { CashAccountListQuery } from './cash.dto';
import { CASH_TX, cashFail, dec2, last4, type Db } from './cash.util';

const ACCOUNT_INCLUDE = {
  portfolio: { select: { id: true, ref: true, name: true, status: true } },
  investor: { select: { id: true, ref: true, legalName: true } },
} satisfies Prisma.CashAccountInclude;
type AccountRow = Prisma.CashAccountGetPayload<{ include: typeof ACCOUNT_INCLUDE }>;

export const mapAccount = (a: AccountRow): CashAccountView => ({
  id: a.id,
  ref: a.ref,
  name: a.name,
  maskedNumber: a.maskedNumber,
  currency: a.currency,
  status: a.status,
  minimumBuffer: a.minimumBuffer.toFixed(2),
  portfolio: { id: a.portfolio.id, ref: a.portfolio.ref, name: a.portfolio.name, status: a.portfolio.status },
  investor: { id: a.investor.id, ref: a.investor.ref, legalName: a.investor.legalName },
  openedAt: a.openedAt.toISOString(),
});

/** What `ensureAccount` needs to know about the portfolio (a `Portfolio` row has all of it). */
export interface PortfolioForCash {
  id: string;
  ref: string;
  name: string;
  investorId: string;
  baseCurrency: string;
}

export type EnsuredCashAccount = CashAccount & {
  /** Journals that stand in the ledger (POSTED, or REVERSED and cancelled by their reversal): zero means the account has no history yet. */
  postedJournals: number;
  created: boolean;
};

/**
 * Cash accounts: one per portfolio and currency (the portfolio's base currency), named after the custodian account that holds the bank
 * cash where one is linked. The account is the sub-ledger the Cash & Ledgers screen shows; the portfolio's CASH holding is the book cash
 * the rest of the app uses, and the two are kept equal by posting every cash movement through the ledger in the same transaction.
 */
@Injectable()
export class CashAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
  ) {}

  // ── reads ─────────────────────────────────────────────────────────────────
  async list(q: CashAccountListQuery) {
    const where: Prisma.CashAccountWhereInput = {
      ...(q.investorId ? { investorId: q.investorId } : {}),
      ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q
        ? {
            OR: [
              { ref: { contains: q.q, mode: 'insensitive' } },
              { name: { contains: q.q, mode: 'insensitive' } },
              { maskedNumber: { contains: q.q, mode: 'insensitive' } },
              { portfolio: { name: { contains: q.q, mode: 'insensitive' } } },
              { portfolio: { ref: { contains: q.q, mode: 'insensitive' } } },
              { investor: { legalName: { contains: q.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const orderBy = buildOrderBy<Prisma.CashAccountOrderByWithRelationInput[]>(
      q,
      {
        ref: (d) => [{ ref: d }],
        name: (d) => [{ name: d }],
        currency: (d) => [{ currency: d }, { ref: 'asc' }],
        status: (d) => [{ status: d }, { ref: 'asc' }],
        portfolio: (d) => [{ portfolio: { ref: d } }],
        investor: (d) => [{ investor: { legalName: d } }, { ref: 'asc' }],
      },
      [{ ref: 'asc' }],
    );
    const [rows, total] = await Promise.all([this.prisma.cashAccount.findMany({ where, orderBy, ...pageArgs(q), include: ACCOUNT_INCLUDE }), this.prisma.cashAccount.count({ where })]);
    return paged(rows.map(mapAccount), total, q);
  }

  async detail(id: string): Promise<CashAccountView> {
    const a = await this.prisma.cashAccount.findUnique({ where: { id }, include: ACCOUNT_INCLUDE });
    if (!a) throw new NotFoundException('Cash account not found');
    return mapAccount(a);
  }

  /** Account row or 404 (used by the other cash services before they query the account's journals). */
  async require(id: string, db: Db = this.prisma) {
    const a = await db.cashAccount.findUnique({ where: { id }, include: ACCOUNT_INCLUDE });
    if (!a) throw new NotFoundException('Cash account not found');
    return a;
  }

  // ── writes ────────────────────────────────────────────────────────────────
  /** Minimum buffer and freeze / unfreeze. A frozen account refuses new orders (buy), withdrawals and manual journals; incoming system postings still land. */
  async update(ctx: RequestContext, id: string, input: z.infer<typeof updateCashAccountSchema>) {
    if (input.minimumBuffer === undefined && input.status === undefined) throw cashFail('Nothing to update', { minimumBuffer: 'Change the buffer or the status' });
    const before = await this.require(id);
    if (before.status === 'CLOSED') throw cashFail(`${before.ref} is closed and cannot be changed.`);
    const data: Prisma.CashAccountUpdateInput = {
      ...(input.minimumBuffer !== undefined ? { minimumBuffer: D(input.minimumBuffer).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    };
    const row = await this.prisma.$transaction(async (tx) => {
      const u = await tx.cashAccount.update({ where: { id }, data, include: ACCOUNT_INCLUDE });
      const action = input.status !== undefined && input.status !== before.status ? (input.status === 'FROZEN' ? 'CASH_ACCOUNT_FROZEN' : 'CASH_ACCOUNT_UNFROZEN') : 'CASH_ACCOUNT_UPDATED';
      await this.audit.record(
        {
          ctx,
          entityType: 'CashAccount',
          entityId: id,
          action,
          before: { status: before.status, minimumBuffer: before.minimumBuffer.toFixed(2) },
          after: { status: u.status, minimumBuffer: u.minimumBuffer.toFixed(2), ref: u.ref },
        },
        tx,
      );
      return u;
    }, CASH_TX);
    return mapAccount(row);
  }

  /**
   * The cash account of a portfolio in its base currency, created on the fly when missing (zero opening: the opening balance, when the
   * portfolio already holds cash, is posted by `LedgerPostingService.ensureOpeningBalance`). Runs inside the caller's transaction.
   * Named after the custodian account linked to the portfolio ("Custodian ••••1001" as the masked number) or "<portfolio> cash account".
   */
  async ensureAccount(tx: Prisma.TransactionClient, portfolio: PortfolioForCash, ctx?: RequestContext | null): Promise<EnsuredCashAccount> {
    const where = { portfolioId_currency: { portfolioId: portfolio.id, currency: portfolio.baseCurrency } };
    const found = await tx.cashAccount.findUnique({ where, include: { _count: { select: { journals: { where: { status: { in: ['POSTED', 'REVERSED'] } } } } } } });
    if (found) {
      const { _count, ...row } = found;
      return { ...row, postedJournals: _count.journals, created: false };
    }
    const custodian = await tx.custodianAccount.findUnique({ where: { portfolioId: portfolio.id }, select: { id: true, name: true, accountNumber: true } });
    const n = await this.refs.nextValue('CCA', tx);
    const row = await tx.cashAccount.create({
      data: {
        ref: `CCA-${1000 + n}`,
        portfolioId: portfolio.id,
        investorId: portfolio.investorId,
        custodianAccountId: custodian?.id ?? null,
        name: custodian?.name ?? `${portfolio.name} cash account`,
        maskedNumber: custodian ? `Custodian ••••${last4(custodian.accountNumber)}` : null,
        currency: portfolio.baseCurrency,
      },
    });
    await this.audit.record(
      {
        ctx: ctx ?? null,
        entityType: 'CashAccount',
        entityId: row.id,
        action: 'CASH_ACCOUNT_CREATED',
        after: { ref: row.ref, portfolio: portfolio.ref, currency: row.currency, name: row.name, maskedNumber: row.maskedNumber, custodianAccountId: row.custodianAccountId },
      },
      tx,
    );
    return { ...row, postedJournals: 0, created: true };
  }

  // ── summary (nav badge, screen header) ────────────────────────────────────
  async summary(): Promise<CashSummary> {
    const [accounts, book, journals, withdrawals, unmatched, reservations, breaks] = await Promise.all([
      this.prisma.cashAccount.count({ where: { status: { not: 'CLOSED' } } }),
      this.prisma.$queryRaw<Array<{ currency: string; book: string }>>(Prisma.sql`
        SELECT a.currency, COALESCE(SUM(l.debit - l.credit), 0)::text AS book
        FROM "CashAccount" a
        LEFT JOIN "LedgerLine" l ON l."cashAccountId" = a.id AND l."isCashLine"
          AND l."journalId" IN (SELECT id FROM "LedgerJournal" WHERE status IN ('POSTED', 'REVERSED'))
        WHERE a.status <> 'CLOSED'
        GROUP BY a.currency
      `),
      this.prisma.ledgerJournal.count({ where: { status: 'PENDING_APPROVAL' } }),
      this.prisma.withdrawal.count({ where: { status: 'PENDING_APPROVAL' } }),
      this.prisma.bankStatementLine.count({ where: { matchStatus: { in: ['UNMATCHED', 'SUGGESTED'] } } }),
      this.prisma.cashReservation.count({ where: { status: 'ACTIVE' } }),
      this.prisma.$queryRaw<Array<{ breaks: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS breaks FROM (
          SELECT a.id,
            COALESCE((SELECT SUM(l.debit - l.credit) FROM "LedgerLine" l JOIN "LedgerJournal" j ON j.id = l."journalId"
                      WHERE l."cashAccountId" = a.id AND l."isCashLine" AND j.status IN ('POSTED', 'REVERSED')), 0) AS book,
            COALESCE((SELECT SUM(h."marketValue") FROM "Holding" h JOIN "Security" s ON s.id = h."securityId"
                      WHERE h."portfolioId" = a."portfolioId" AND s."assetClass" = 'CASH' AND h.currency = a.currency), 0) AS holding
          FROM "CashAccount" a WHERE a.status <> 'CLOSED'
        ) t WHERE t.book <> t.holding
      `),
    ]);
    return {
      accounts,
      bookCashByCurrency: Object.fromEntries(book.map((r) => [r.currency, dec2(r.book)])),
      pendingApprovals: { journals, withdrawals },
      unmatchedStatementLines: unmatched,
      activeReservations: reservations,
      integrityBreaks: breaks[0]?.breaks ?? 0,
    };
  }
}
