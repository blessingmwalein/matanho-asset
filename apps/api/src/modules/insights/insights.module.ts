import { Module } from '@nestjs/common';
import { DashboardInsightsController } from './dashboard.controller';
import { DashboardInsightsService } from './dashboard.service';
import { PortfoliosInsightsController } from './portfolios.controller';
import { PortfoliosInsightsService } from './portfolios.service';
import { ServiceDeskInsightsController } from './service-desk.controller';
import { ServiceDeskInsightsService } from './service-desk.service';
import { ReportsBiInsightsController } from './reports-bi.controller';
import { ReportsBiInsightsService } from './reports-bi.service';
import { OperationsInsightsController } from './operations.controller';
import { OperationsInsightsService } from './operations.service';
import { PrivateMarketsInsightsController } from './private-markets.controller';
import { PrivateMarketsInsightsService } from './private-markets.service';
import { OrdersInsightsController } from './orders.controller';
import { OrdersInsightsService } from './orders.service';
import { RiskInsightsController } from './risk.controller';
import { RiskInsightsService } from './risk.service';
import { RiskCalcService } from './risk-calc';
import { PerformanceInsightsController } from './performance.controller';
import { PerformanceInsightsService } from './performance.service';
import { AccessInsightsController } from './access.controller';
import { AccessInsightsService } from './access.service';

/** Read-only aggregation endpoints behind the Investment OS pages (real data + labelled indicative blocks). */
@Module({
  controllers: [
    DashboardInsightsController,
    PortfoliosInsightsController,
    ServiceDeskInsightsController,
    ReportsBiInsightsController,
    OperationsInsightsController,
    PrivateMarketsInsightsController,
    OrdersInsightsController,
    RiskInsightsController,
    PerformanceInsightsController,
    AccessInsightsController,
  ],
  providers: [
    DashboardInsightsService,
    PortfoliosInsightsService,
    ServiceDeskInsightsService,
    ReportsBiInsightsService,
    OperationsInsightsService,
    PrivateMarketsInsightsService,
    OrdersInsightsService,
    RiskInsightsService,
    RiskCalcService,
    PerformanceInsightsService,
    AccessInsightsService,
  ],
  // read by the exports module (the performance attribution table, the operations runbook and the report register)
  exports: [PerformanceInsightsService, OperationsInsightsService, ReportsBiInsightsService],
})
export class InsightsModule {}
