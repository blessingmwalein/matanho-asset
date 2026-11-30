import { Module } from '@nestjs/common';
import { HoldingsService } from './holdings.service';
import { PortfolioSetupController } from './portfolio-setup.controller';
import { PortfolioSetupService } from './portfolio-setup.service';
import { HoldingsController, PortfoliosController, SecuritiesController, TransactionsController } from './portfolios.controller';
import { PortfoliosService } from './portfolios.service';
import { TransactionsService } from './transactions.service';

/** Portfolios, controlled setup and activation gates, holdings, securities, investment transactions (staff). */
@Module({
  // PortfolioSetupController first: its static `portfolios/approver-roles` route must be registered before `portfolios/:id`
  controllers: [PortfolioSetupController, PortfoliosController, SecuritiesController, HoldingsController, TransactionsController],
  providers: [PortfoliosService, PortfolioSetupService, HoldingsService, TransactionsService],
  exports: [PortfoliosService, PortfolioSetupService, HoldingsService, TransactionsService],
})
export class PortfoliosModule {}
