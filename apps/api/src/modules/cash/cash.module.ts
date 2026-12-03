import { Module } from '@nestjs/common';
import { PortfoliosModule } from '../portfolios/portfolios.module';
import { CashController } from './cash.controller';
import { CashCoreModule } from './cash-core.module';
import { HoldsService } from './holds.service';
import { LedgerService } from './ledger.service';
import { StatementService } from './statement.service';
import { WithdrawalsService } from './withdrawals.service';

/**
 * Cash & ledgers (Wave 2). The services portfolios and orders call from their own transactions live in `CashCoreModule` (global, no
 * dependency on portfolios); this module adds the routes and the workflows that book cash through `TransactionsService` (manual journal and
 * reversal approval, withdrawals), so it imports `PortfoliosModule`. See docs/WAVE2.md.
 */
@Module({
  imports: [CashCoreModule, PortfoliosModule],
  controllers: [CashController],
  providers: [LedgerService, HoldsService, WithdrawalsService, StatementService],
  // read by the exports module (the cash tabs' ledger, withdrawals and statement lists)
  exports: [LedgerService, WithdrawalsService, StatementService],
})
export class CashModule {}
