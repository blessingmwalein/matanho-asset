import { Global, Module } from '@nestjs/common';
import { AvailableCashService } from './available-cash.service';
import { CashAccountsService } from './cash-accounts.service';
import { LedgerPostingService } from './ledger-posting.service';
import { ReservationsService } from './reservations.service';

/**
 * The cash services other modules call from inside their own transactions: portfolios (cash account at creation, the journal of every
 * cash-moving transaction), orders (reservations, available cash in the dealing account). It depends only on global providers (Prisma,
 * audit, references), never on the portfolios module, which is what lets `TransactionsService` use it without a circular import.
 * `CashModule` imports it, so registering `CashModule` in the app module is enough.
 */
@Global()
@Module({
  providers: [CashAccountsService, LedgerPostingService, AvailableCashService, ReservationsService],
  exports: [CashAccountsService, LedgerPostingService, AvailableCashService, ReservationsService],
})
export class CashCoreModule {}
