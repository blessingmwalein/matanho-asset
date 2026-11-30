import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AVAILABLE_CASH_RULE, type CashAccountStatus, type CashPosition, type CashProofLine } from '@nexus/shared';
import { D } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { parseAsOf, type Db } from './cash.util';

interface RawPosition {
  id: string;
  ref: string;
  currency: string;
  status: CashAccountStatus;
  buffer: string;
  settled: string;
  book: string;
  committed: string;
  future_count: number;
  debits: string;
  credits: string;
  reserved: string;
  reservation_count: number;
  reservation_ref: string | null;
  holds: string;
  hold_count: number;
  pending_wd: string;
  pending_wd_count: number;
  pending_journals: number;
  open_settlements: number;
  holding_cash: string;
  holding_rows: number;
}

export interface PositionOptions {
  /** Date or ISO date-time; default now (CAT day). */
  asOf?: string;
  /** The order whose own reservation is left out (the pre-trade check of an order must not be blocked by its own reservation). */
  excludeOrderId?: string;
  /** The withdrawal whose own pending amount is left out (its approval re-check). */
  excludeWithdrawalId?: string;
}

/**
 * Available cash, computed only by the documented rule (AVAIL-v1, see `CashPosition` in `@nexus/shared`):
 *
 *   availableTrading = max(0, postedSettled - committedOutflows - reserved - holds - pendingWithdrawals - minimumBuffer)
 *
 * `postedSettled` is the signed sum of the cash lines of posted journals (POSTED, and REVERSED originals, which their reversal journals
 * cancel) whose value date is on or before the as-of day. `committedOutflows` is the outflow of posted journals still to value (a buy
 * booked today that settles later has already committed the cash); unsettled sale proceeds are never counted. The proof lines sum to the
 * diagnostic before the floor. Everything comes from ONE SQL statement, so it costs one database round trip and reads one snapshot.
 */
@Injectable()
export class AvailableCashService {
  constructor(private readonly prisma: PrismaService) {}

  /** The position of one account (404 when unknown). */
  async position(accountId: string, opts: PositionOptions = {}, db: Db = this.prisma): Promise<CashPosition> {
    const p = await this.compute(db, Prisma.sql`a.id = ${accountId}`, opts);
    if (!p) throw new NotFoundException('Cash account not found');
    return p;
  }

  /** The position of a portfolio's cash account in a currency, or null when the portfolio has no cash account yet. */
  forPortfolio(portfolioId: string, currency: string, opts: PositionOptions = {}, db: Db = this.prisma): Promise<CashPosition | null> {
    return this.compute(db, Prisma.sql`a."portfolioId" = ${portfolioId} AND a.currency = ${currency}`, opts);
  }

  /** Same as `forPortfolio` for the portfolio's base currency (resolved in SQL, so it can run alongside the portfolio read). */
  forPortfolioBase(portfolioId: string, opts: PositionOptions = {}, db: Db = this.prisma): Promise<CashPosition | null> {
    return this.compute(db, Prisma.sql`a."portfolioId" = ${portfolioId} AND a.currency = (SELECT "baseCurrency" FROM "Portfolio" WHERE id = ${portfolioId})`, opts);
  }

  private async compute(db: Db, cond: Prisma.Sql, opts: PositionOptions): Promise<CashPosition | null> {
    const { instant, day } = parseAsOf(opts.asOf);
    const asOf = day.toISOString().slice(0, 10);
    const exOrder = opts.excludeOrderId ?? null;
    const exWd = opts.excludeWithdrawalId ?? null;
    const rows = await db.$queryRaw<RawPosition[]>(Prisma.sql`
      WITH a AS (
        SELECT id, ref, "portfolioId", currency, status, "minimumBuffer" FROM "CashAccount" a WHERE ${cond} LIMIT 1
      ),
      led AS (
        SELECT
          COALESCE(SUM(CASE WHEN l."isCashLine" AND j."valueDate" <= ${asOf}::date THEN l.debit - l.credit END), 0) AS settled,
          COALESCE(SUM(CASE WHEN l."isCashLine" THEN l.debit - l.credit END), 0) AS book,
          COALESCE(SUM(CASE WHEN l."isCashLine" AND j."valueDate" > ${asOf}::date AND l.credit > l.debit THEN l.credit - l.debit END), 0) AS committed,
          COUNT(DISTINCT CASE WHEN l."isCashLine" AND j."valueDate" > ${asOf}::date THEN j.id END) AS future_count,
          COALESCE(SUM(l.debit), 0) AS debits,
          COALESCE(SUM(l.credit), 0) AS credits
        FROM "LedgerLine" l
        JOIN "LedgerJournal" j ON j.id = l."journalId"
        WHERE l."cashAccountId" IN (SELECT id FROM a) AND j.status IN ('POSTED', 'REVERSED')
      )
      SELECT
        a.id, a.ref, a.currency, a.status, a."minimumBuffer"::text AS buffer,
        led.settled::text AS settled, led.book::text AS book, led.committed::text AS committed, led.future_count::int AS future_count,
        led.debits::text AS debits, led.credits::text AS credits,
        (SELECT COALESCE(SUM(r.amount), 0)::text FROM "CashReservation" r WHERE r."cashAccountId" = a.id AND r.status = 'ACTIVE' AND (${exOrder}::text IS NULL OR r."orderId" IS DISTINCT FROM ${exOrder}::text)) AS reserved,
        (SELECT COUNT(*)::int FROM "CashReservation" r WHERE r."cashAccountId" = a.id AND r.status = 'ACTIVE' AND (${exOrder}::text IS NULL OR r."orderId" IS DISTINCT FROM ${exOrder}::text)) AS reservation_count,
        (SELECT MIN(r.ref) FROM "CashReservation" r WHERE r."cashAccountId" = a.id AND r.status = 'ACTIVE' AND (${exOrder}::text IS NULL OR r."orderId" IS DISTINCT FROM ${exOrder}::text)) AS reservation_ref,
        (SELECT COALESCE(SUM(h.amount), 0)::text FROM "CashHold" h WHERE h."cashAccountId" = a.id AND h."releasedAt" IS NULL) AS holds,
        (SELECT COUNT(*)::int FROM "CashHold" h WHERE h."cashAccountId" = a.id AND h."releasedAt" IS NULL) AS hold_count,
        (SELECT COALESCE(SUM(w.amount), 0)::text FROM "Withdrawal" w WHERE w."cashAccountId" = a.id AND w.status = 'PENDING_APPROVAL' AND (${exWd}::text IS NULL OR w.id <> ${exWd}::text)) AS pending_wd,
        (SELECT COUNT(*)::int FROM "Withdrawal" w WHERE w."cashAccountId" = a.id AND w.status = 'PENDING_APPROVAL' AND (${exWd}::text IS NULL OR w.id <> ${exWd}::text)) AS pending_wd_count,
        (SELECT COUNT(*)::int FROM "LedgerJournal" j WHERE j."cashAccountId" = a.id AND j.status = 'PENDING_APPROVAL') AS pending_journals,
        (SELECT COUNT(*)::int FROM "Settlement" s WHERE s."portfolioId" = a."portfolioId" AND s.status IN ('PENDING', 'INSTRUCTED')
           AND NOT EXISTS (SELECT 1 FROM "LedgerJournal" j2 WHERE j2."transactionId" = s."transactionId" AND j2.status IN ('POSTED', 'REVERSED'))) AS open_settlements,
        (SELECT COALESCE(SUM(h."marketValue"), 0)::text FROM "Holding" h JOIN "Security" s ON s.id = h."securityId"
           WHERE h."portfolioId" = a."portfolioId" AND s."assetClass" = 'CASH' AND h.currency = a.currency) AS holding_cash,
        (SELECT COUNT(*)::int FROM "Holding" h JOIN "Security" s ON s.id = h."securityId"
           WHERE h."portfolioId" = a."portfolioId" AND s."assetClass" = 'CASH' AND h.currency = a.currency) AS holding_rows
      FROM a CROSS JOIN led
    `);
    const r = rows[0];
    if (!r) return null;

    const ccy = r.currency;
    const settled = D(r.settled);
    const book = D(r.book);
    const committed = D(r.committed);
    const reserved = D(r.reserved);
    const holds = D(r.holds);
    const pendingWd = D(r.pending_wd);
    const buffer = D(r.buffer);
    const debits = D(r.debits);
    const credits = D(r.credits);
    const diagnostic = settled.sub(committed).sub(reserved).sub(holds).sub(pendingWd).sub(buffer);
    const available = Prisma.Decimal.max(D(0), diagnostic);
    const holdingCash = r.holding_rows > 0 ? D(r.holding_cash) : null;

    const f = (v: Prisma.Decimal) => v.toFixed(2);
    const proof: CashProofLine[] = [
      { key: 'POSTED_SETTLED', label: 'Eligible posted settled cash', amount: f(settled), source: 'LEDGER' },
      { key: 'COMMITTED_OUTFLOWS', label: 'Less committed outflows (booked, settling later)', amount: f(committed.neg()), source: 'LEDGER', ...(r.future_count > 0 ? { ref: `${r.future_count} future-dated` } : {}) },
      { key: 'RESERVATIONS', label: 'Less active reservations', amount: f(reserved.neg()), source: 'RESERVATION', ...(r.reservation_count > 0 ? { ref: r.reservation_count === 1 && r.reservation_ref ? r.reservation_ref : `${r.reservation_count} reservations` } : {}) },
      { key: 'HOLDS', label: 'Less compliance, legal and operational holds', amount: f(holds.neg()), source: 'CONTROL', ...(r.hold_count > 0 ? { ref: `${r.hold_count} hold${r.hold_count === 1 ? '' : 's'}` } : {}) },
      { key: 'PENDING_WITHDRAWALS', label: 'Less pending withdrawals', amount: f(pendingWd.neg()), source: 'CONTROL', ...(r.pending_wd_count > 0 ? { ref: `${r.pending_wd_count} pending` } : {}) },
      { key: 'MINIMUM_BUFFER', label: 'Less minimum cash buffer', amount: f(buffer.neg()), source: 'POLICY' },
    ];

    return {
      cashAccountId: r.id,
      accountRef: r.ref,
      accountStatus: r.status,
      currency: ccy,
      asOf: instant.toISOString(),
      postedSettled: f(settled),
      bookCash: f(book),
      expectedNet: f(book.sub(settled)),
      expectedMovements: r.future_count + r.pending_journals + r.pending_wd_count + r.open_settlements,
      committedOutflows: f(committed),
      reserved: f(reserved),
      reservationCount: r.reservation_count,
      holds: f(holds),
      holdCount: r.hold_count,
      pendingWithdrawals: f(pendingWd),
      minimumBuffer: f(buffer),
      availableTrading: f(available),
      withdrawable: f(available),
      ruleVersion: AVAILABLE_CASH_RULE,
      proof,
      integrity: {
        debits: f(debits),
        credits: f(credits),
        balanced: debits.equals(credits),
        holdingCash: holdingCash ? f(holdingCash) : null,
        matchesHolding: book.equals(holdingCash ?? D(0)),
      },
    };
  }
}
