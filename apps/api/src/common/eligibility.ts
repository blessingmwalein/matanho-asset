import { ConflictException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import { toISODate, todayUtc } from './decimal';

/**
 * Investor eligibility to deal (consolidation defect D3 / UAT ONB-011).
 *
 * An investor may not deal (create, submit, approve or fill an order, or have a transaction recorded) while the relationship is
 * SUSPENDED or CLOSED, while KYC is anything other than VERIFIED, or after the KYC review date has passed. Refusals are 409s with a
 * message that says what to do.
 *
 * `kind` only changes the wording of the message and one rule:
 *   - ORDER_CREATE / ORDER_SUBMIT / ORDER_APPROVE / ORDER_FILL: the step of the order workflow that is being refused.
 *   - TRANSACTION: a manual cash or income posting (TransactionsService.record). Every transaction type is checked, a fill included.
 *   - WITHDRAWAL: a client withdrawal (Cash module): requested, and again when approved and booked as a CASH_OUT. KYC applies as for any dealing.
 *   - REVERSAL: an explicit, caller-asserted correction of an earlier posting. It is the ONLY KYC-exempt kind (a mistaken posting must
 *     be reversible even when the client's KYC has lapsed) and is still refused for a CLOSED relationship. The cash ledger reversal workflow (LedgerService) uses it when an approved reversal journal books the offsetting cash movement.
 * The firm's own house account (`isHouse`) is not a client: it is exempt from the KYC tests but not from SUSPENDED / CLOSED.
 *
 * Pass `db` as the transaction client when calling from inside a transaction so the check sees the same snapshot.
 */
export type DealingKind = 'ORDER_CREATE' | 'ORDER_SUBMIT' | 'ORDER_APPROVE' | 'ORDER_FILL' | 'TRANSACTION' | 'WITHDRAWAL' | 'REVERSAL';

const WHAT: Record<DealingKind, string> = {
  ORDER_CREATE: 'create an order',
  ORDER_SUBMIT: 'submit an order',
  ORDER_APPROVE: 'approve an order',
  ORDER_FILL: 'record a fill',
  TRANSACTION: 'record a transaction',
  WITHDRAWAL: 'process a withdrawal',
  REVERSAL: 'record a reversal',
};

const KYC_LABEL: Record<string, string> = {
  PENDING: 'pending',
  IN_REVIEW: 'in review',
  EXPIRED: 'expired',
  REJECTED: 'rejected',
};

type Db = Pick<PrismaClient, 'investor'> | Pick<Prisma.TransactionClient, 'investor'>;

export async function assertInvestorCanDeal(db: Db, investorId: string, kind: DealingKind): Promise<void> {
  const inv = await db.investor.findUnique({
    where: { id: investorId },
    select: { ref: true, legalName: true, status: true, kycStatus: true, kycNextReviewAt: true, isHouse: true },
  });
  if (!inv) throw new ConflictException('The investor for this portfolio was not found, so dealing cannot proceed.');
  const who = `${inv.legalName} (${inv.ref})`;
  const what = WHAT[kind];

  if (inv.status === 'CLOSED') {
    throw new ConflictException(`Cannot ${what}: the relationship with ${who} is closed.`);
  }
  if (kind === 'REVERSAL') return;
  if (inv.status === 'SUSPENDED') {
    throw new ConflictException(`Cannot ${what}: ${who} is suspended. Compliance must lift the suspension first.`);
  }
  if (inv.isHouse) return;
  if (inv.kycStatus !== 'VERIFIED') {
    throw new ConflictException(`Cannot ${what}: KYC for ${who} is ${KYC_LABEL[inv.kycStatus] ?? inv.kycStatus.toLowerCase()}. KYC must be verified (application approval or an approved re-verification) before dealing.`);
  }
  if (inv.kycNextReviewAt && inv.kycNextReviewAt.getTime() < todayUtc().getTime()) {
    throw new ConflictException(`Cannot ${what}: the KYC review for ${who} was due on ${toISODate(inv.kycNextReviewAt)}. Request and approve a KYC re-verification before dealing.`);
  }
}
