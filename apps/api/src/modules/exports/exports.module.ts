import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { ApplicationsModule } from '../applications/applications.module';
import { CashModule } from '../cash/cash.module';
import { CustodianModule } from '../custodian/custodian.module';
import { InsightsModule } from '../insights/insights.module';
import { InvestorsModule } from '../investors/investors.module';
import { NavModule } from '../nav/nav.module';
import { OrdersModule } from '../orders/orders.module';
import { PortfoliosModule } from '../portfolios/portfolios.module';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { ExportsController } from './exports.controller';
import { ExportsService } from './exports.service';

/**
 * File exports (CSV, Excel, PDF) of every register and report. It owns no data logic: each dataset reads through the owning module's own
 * list or query service, so those modules export the services it uses. Prisma, audit, limits, performance, operations and documents are global.
 */
@Module({
  imports: [PortfoliosModule, OrdersModule, InvestorsModule, ApplicationsModule, ReconciliationModule, CustodianModule, CashModule, NavModule, AdminModule, InsightsModule],
  controllers: [ExportsController],
  providers: [ExportsService],
})
export class ExportsModule {}
