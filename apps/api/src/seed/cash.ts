import { Prisma } from '@prisma/client';
import { formatQuantity } from '@nexus/shared';
import { AvailableCashService } from '../modules/cash/available-cash.service';
import { CashAccountsService } from '../modules/cash/cash-accounts.service';
import { LedgerPostingService } from '../modules/cash/ledger-posting.service';
import { ReservationsService } from '../modules/cash/reservations.service';
import { SettingsService } from '../modules/settings/settings.service';
import type { SeedContext } from './seed-context';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const money = (v: Prisma.Decimal.Value) => D(v).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/**
 * Cash & ledgers demo data (Wave 2). Idempotent and additive: it never resets or deletes anything, so it is safe to run on the shared
 * database with `--only=cash`.
 *   1. A cash account for every portfolio (named after the custodian account when one is linked; currency = the portfolio base).
 *   2. An OPENING_BALANCE journal equal to the portfolio's CASH holding for every account that has no journal yet, so the ledger book
 *      cash equals the holding to the cent.
 *   3. An ACTIVE reservation for every currently submitted BUY order (pending approval, approved, or partly filled) that has none: the
 *      open quantity at the order's price plus the share of its estimated dealing fee.
 * Afterwards every account reports `integrity.matchesHolding = true` (checked and logged at the end).
 */
export async function seedCash(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  const accounts = ctx.app.get(CashAccountsService, { strict: false });
  const posting = ctx.app.get(LedgerPostingService, { strict: false });
  const reservations = ctx.app.get(ReservationsService, { strict: false });
  const available = ctx.app.get(AvailableCashService, { strict: false });
  const settings = ctx.app.get(SettingsService, { strict: false });

  const maker = (await prisma.user.findUnique({ where: { email: 'admin@matanho.example' }, select: { id: true } })) ?? (await prisma.user.findFirst({ where: { memberships: { some: { organisation: { type: 'ASSET_MANAGER' } } } }, select: { id: true } }));
  if (!maker) throw new Error('No staff user found: run the core demo seed first');

  const portfolios = await prisma.portfolio.findMany({ select: { id: true, ref: true, name: true, investorId: true, baseCurrency: true }, orderBy: { ref: 'asc' } });
  let createdAccounts = 0;
  let openings = 0;
  for (const p of portfolios) {
    await prisma.$transaction(
      async (tx) => {
        const account = await accounts.ensureAccount(tx, p, null);
        if (account.created) createdAccounts++;
        // the opening balance is only brought forward while the account has no history; the portfolio cash holding is not touched
        const opening = await posting.ensureOpeningBalance(tx, account, p, maker.id, null);
        if (opening) openings++;
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
  }

  // reservations for submitted BUY orders that have none
  const fees = await settings.get('trading.fees');
  const orders = await prisma.order.findMany({
    where: { side: 'BUY', status: { in: ['PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_FILLED'] } },
    include: { portfolio: { select: { id: true, ref: true, name: true, investorId: true, baseCurrency: true } }, security: { select: { ticker: true, lastPrice: true } } },
    orderBy: { createdAt: 'asc' },
  });
  let reserved = 0;
  for (const o of orders) {
    if (await prisma.cashReservation.findUnique({ where: { orderId: o.id }, select: { id: true } })) continue;
    const open = o.quantity.sub(o.filledQuantity);
    if (!open.gt(0)) continue;
    const price = o.limitPrice ?? o.estPrice ?? o.security.lastPrice;
    const consideration = money(open.mul(price));
    // the estimated fee stored at submit (for the whole order), taken pro rata to the open quantity; else the current fee settings
    const fee = o.estFee ? money(o.estFee.mul(open).div(o.quantity)) : money(Prisma.Decimal.max(D(fees.minimumFee), consideration.mul(fees.dealerFeePct).div(100)));
    await prisma.$transaction(
      async (tx) => {
        await reservations.reserve(tx, null, {
          order: { id: o.id, ref: o.ref, side: 'BUY' },
          portfolio: o.portfolio,
          amount: consideration.add(fee),
          reason: `Buy ${formatQuantity(open.toString())} ${o.security.ticker} at ${price.toString()}: consideration plus estimated dealing fee (seeded for an order submitted before reservations existed)`,
          skipAvailabilityCheck: true,
        });
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
    reserved++;
  }

  // integrity: the ledger must agree with the cash holding for every account
  const all = await prisma.cashAccount.findMany({ select: { id: true, ref: true }, orderBy: { ref: 'asc' } });
  let mismatches = 0;
  for (const a of all) {
    const pos = await available.position(a.id);
    if (!pos.integrity.matchesHolding || !pos.integrity.balanced) {
      mismatches++;
      ctx.log(`INTEGRITY BREAK ${a.ref}: book ${pos.bookCash} vs holding ${pos.integrity.holdingCash ?? 'none'}, debits ${pos.integrity.debits} credits ${pos.integrity.credits}`);
    }
  }
  const [accountCount, journalCount, reservationCount] = await Promise.all([prisma.cashAccount.count(), prisma.ledgerJournal.count(), prisma.cashReservation.count({ where: { status: 'ACTIVE' } })]);
  ctx.log(`cash: ${createdAccounts} account(s) created, ${openings} opening balance(s) posted, ${reserved} reservation(s) created; totals: ${accountCount} accounts, ${journalCount} journals, ${reservationCount} active reservations; integrity mismatches: ${mismatches}`);
}
