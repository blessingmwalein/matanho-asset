import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JOURNAL_TEMPLATES, formatMoney, type JournalSource, type LedgerAccount } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, money } from '../../common/decimal';
import { ReferenceService } from '../../common/references/reference.service';
import { catDay, cashFail, yymmdd } from './cash.util';
import type { EnsuredCashAccount } from './cash-accounts.service';

export interface JournalLineInput {
  account: LedgerAccount;
  debit?: Prisma.Decimal.Value;
  credit?: Prisma.Decimal.Value;
  /** True on the line that moves the cash account itself. */
  isCashLine?: boolean;
}

export interface NewJournal {
  cashAccount: { id: string; ref?: string; currency: string };
  source: JournalSource;
  sourceRef?: string | null;
  transactionId?: string | null;
  orderId?: string | null;
  description: string;
  valueDate: Date;
  lines: JournalLineInput[];
  status: 'POSTED' | 'PENDING_APPROVAL';
  makerId: string;
  checkerId?: string | null;
  decisionNote?: string | null;
  evidenceRef?: string | null;
  reversalOfId?: string | null;
  ctx?: RequestContext | null;
  /** Audit action; defaults to JOURNAL_POSTED (system / approved) or JOURNAL_SUBMITTED (pending). */
  auditAction?: string;
  auditMetadata?: Record<string, unknown>;
}

/** What a caller of `TransactionsService.record` tells the ledger hook (all optional: the defaults post a system journal for the transaction). */
export interface CashPostingOptions {
  /** The caller links a journal it already holds (manual journal and reversal approvals): no journal is created for the transaction. */
  skipJournal?: boolean;
  source?: JournalSource;
  /** Business reference shown in the ledger (e.g. "ORD-000022 BUY_SETTLEMENT"); default "<transaction ref> <event>". */
  sourceRef?: string;
  orderId?: string;
  description?: string;
  makerId?: string;
  checkerId?: string | null;
}

/** The two lines of a system or manual journal. `direction` is the cash direction (IN debits the cash line, OUT credits it). */
export function journalLines(source: JournalSource, direction: 'IN' | 'OUT', amount: Prisma.Decimal.Value, side?: 'BUY' | 'SELL'): JournalLineInput[] {
  const a = money(amount);
  let pair: [LedgerAccount, LedgerAccount];
  if (source === 'ORDER_SETTLEMENT') {
    // BUY: cash out, investments in. SELL: cash in, investments out.
    pair = side === 'SELL' ? ['CLIENT_CASH', 'INVESTMENTS'] : ['INVESTMENTS', 'CLIENT_CASH'];
  } else if (source === 'MANUAL_ADJUSTMENT') {
    pair = direction === 'IN' ? ['CLIENT_CASH', 'ADJUSTMENT'] : ['ADJUSTMENT', 'CLIENT_CASH'];
  } else if (source === 'REVERSAL') {
    throw cashFail('A reversal mirrors the lines of the journal it reverses.');
  } else {
    const t = JOURNAL_TEMPLATES[source];
    pair = [t.debitIn, t.creditIn];
  }
  const [debit, credit] = pair;
  return [
    { account: debit, debit: a, credit: 0, isCashLine: debit === 'CLIENT_CASH' },
    { account: credit, debit: 0, credit: a, isCashLine: credit === 'CLIENT_CASH' },
  ];
}

/** Mirror lines of a journal: every line swapped debit for credit (the reversing journal). */
export const mirrorLines = (lines: Array<{ account: string; isCashLine: boolean; debit: Prisma.Decimal; credit: Prisma.Decimal }>): JournalLineInput[] =>
  lines.map((l) => ({ account: l.account as LedgerAccount, isCashLine: l.isCashLine, debit: l.credit, credit: l.debit }));

/**
 * Double-entry posting primitives (the cash account is an ASSET: a debit to the cash line is cash IN). Every journal is validated to be
 * balanced to the cent and to carry exactly one cash line before a row is written; a journal that does not balance is refused with 422.
 * Journals and their lines are never updated or deleted here once POSTED: corrections are reversal journals (see LedgerService).
 * All writes happen on the caller's transaction client so the ledger and the business event commit or roll back together.
 */
@Injectable()
export class LedgerPostingService {
  constructor(
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
  ) {}

  /** Throws 422 unless debits equal credits to the cent, every line is positive on one side only, and one line is the cash line. */
  assertBalanced(lines: JournalLineInput[], currency: string): { debits: Prisma.Decimal; credits: Prisma.Decimal; cash: Prisma.Decimal } {
    if (lines.length < 2) throw cashFail('A journal needs at least two lines.');
    let debits = D(0);
    let credits = D(0);
    let cash = D(0);
    let cashLines = 0;
    for (const l of lines) {
      const d = money(l.debit ?? 0);
      const c = money(l.credit ?? 0);
      if (d.isNegative() || c.isNegative() || (d.gt(0) && c.gt(0)) || (d.isZero() && c.isZero())) throw cashFail('Every journal line must carry a positive debit or a positive credit, not both.');
      debits = debits.add(d);
      credits = credits.add(c);
      if (l.isCashLine) {
        cashLines += 1;
        cash = cash.add(d).sub(c);
      }
    }
    if (!debits.equals(credits)) {
      throw cashFail(`The journal does not balance: debits ${formatMoney(debits.toFixed(2), currency, { native: true })} and credits ${formatMoney(credits.toFixed(2), currency, { native: true })} must be equal to the cent.`, { lines: 'Debits must equal credits' });
    }
    if (cashLines !== 1) throw cashFail('A journal must have exactly one cash line.');
    return { debits, credits, cash };
  }

  /** Create a journal with its lines (validated) and audit it, inside the caller's transaction. Returns the journal with its cash movement. */
  async create(tx: Prisma.TransactionClient, j: NewJournal) {
    const { cash } = this.assertBalanced(j.lines, j.cashAccount.currency);
    const now = new Date();
    const posted = j.status === 'POSTED';
    const ref = await this.refs.generic(`JRN-${yymmdd(now)}`, 3, tx);
    const row = await tx.ledgerJournal.create({
      data: {
        ref,
        cashAccountId: j.cashAccount.id,
        source: j.source,
        sourceRef: j.sourceRef ?? null,
        transactionId: j.transactionId ?? null,
        orderId: j.orderId ?? null,
        description: j.description,
        valueDate: j.valueDate,
        postedAt: posted ? now : null,
        status: j.status,
        makerId: j.makerId,
        checkerId: j.checkerId ?? null,
        decidedAt: posted && j.checkerId ? now : null,
        decisionNote: j.decisionNote ?? null,
        evidenceRef: j.evidenceRef ?? null,
        reversalOfId: j.reversalOfId ?? null,
        lines: {
          create: j.lines.map((l) => ({
            cashAccountId: j.cashAccount.id,
            account: l.account,
            isCashLine: !!l.isCashLine,
            debit: money(l.debit ?? 0),
            credit: money(l.credit ?? 0),
            currency: j.cashAccount.currency,
          })),
        },
      },
      select: { id: true, ref: true, status: true, valueDate: true },
    });
    await this.audit.record(
      {
        ctx: j.ctx ?? null,
        entityType: 'LedgerJournal',
        entityId: row.id,
        action: j.auditAction ?? (posted ? 'JOURNAL_POSTED' : 'JOURNAL_SUBMITTED'),
        after: {
          ref,
          account: j.cashAccount.ref ?? j.cashAccount.id,
          source: j.source,
          sourceRef: j.sourceRef ?? null,
          status: j.status,
          cash: cash.toFixed(2),
          currency: j.cashAccount.currency,
          valueDate: j.valueDate.toISOString().slice(0, 10),
          lines: j.lines.map((l) => ({ account: l.account, debit: money(l.debit ?? 0).toFixed(2), credit: money(l.credit ?? 0).toFixed(2) })),
          reversalOfId: j.reversalOfId ?? null,
        },
        metadata: { evidenceRef: j.evidenceRef ?? undefined, ...(j.auditMetadata ?? {}) },
      },
      tx,
    );
    return { id: row.id, ref: row.ref, valueDate: row.valueDate, cash };
  }

  /**
   * Bring an account's history in line with the portfolio's cash holding before the first movement is posted: when the account has no
   * journal that stands in the ledger and the portfolio already holds cash, post one OPENING_BALANCE journal for that amount. Idempotent
   * (an account with history, or a portfolio with no cash, posts nothing). Call it BEFORE the cash holding is moved.
   */
  async ensureOpeningBalance(tx: Prisma.TransactionClient, account: EnsuredCashAccount, portfolio: { id: string; ref: string }, makerId: string, ctx?: RequestContext | null) {
    if (account.postedJournals > 0) return null;
    const rows = await tx.$queryRaw<Array<{ cash: string }>>(Prisma.sql`
      SELECT COALESCE(SUM(h."marketValue"), 0)::text AS cash
      FROM "Holding" h JOIN "Security" s ON s.id = h."securityId"
      WHERE h."portfolioId" = ${portfolio.id} AND s."assetClass" = 'CASH' AND h.currency = ${account.currency}
    `);
    const cash = money(rows[0]?.cash ?? 0);
    if (!cash.gt(0)) return null;
    return this.create(tx, {
      cashAccount: account,
      source: 'OPENING_BALANCE',
      sourceRef: `${portfolio.ref} OPENING_BALANCE`,
      description: `Opening balance brought forward from the portfolio cash holding (${formatMoney(cash.toFixed(2), account.currency, { native: true })})`,
      valueDate: catDay(),
      lines: journalLines('OPENING_BALANCE', 'IN', cash),
      status: 'POSTED',
      makerId,
      ctx: ctx ?? null,
      auditMetadata: { portfolio: portfolio.ref },
    });
  }
}
