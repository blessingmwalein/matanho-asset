import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AccessGuard } from './common/auth/access.guard';
import { AuditModule } from './common/audit/audit.service';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { IdempotencyInterceptor } from './common/idempotency/idempotency.interceptor';
import { PrismaModule } from './common/prisma/prisma.service';
import { ReferenceModule } from './common/references/reference.service';
import { StorageModule } from './common/storage/storage.service';
import { AdminModule } from './modules/admin/admin.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { AuthModule } from './modules/auth/auth.module';
import { CashModule } from './modules/cash/cash.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { CustodianModule } from './modules/custodian/custodian.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { ExportsModule } from './modules/exports/exports.module';
import { HealthController } from './modules/health/health.controller';
import { InsightsModule } from './modules/insights/insights.module';
import { InvestorPortalModule } from './modules/investor-portal/investor-portal.module';
import { InvestorsModule } from './modules/investors/investors.module';
import { LimitsModule } from './modules/limits/limits.module';
import { LiquidityModule } from './modules/liquidity/liquidity.module';
import { MarketDataModule } from './modules/market-data/market-data.module';
import { NotificationsModule } from './modules/notifications/notifications.service';
import { NavModule } from './modules/nav/nav.module';
import { OrdersModule } from './modules/orders/orders.module';
import { OperationsModule } from './modules/operations/operations.module';
import { CasesModule } from './modules/cases/cases.module';
import { PortfoliosModule } from './modules/portfolios/portfolios.module';
import { PrivateMarketsModule } from './modules/private-markets/private-markets.module';
import { PublicOnboardingModule } from './modules/public-onboarding/public-onboarding.module';
import { ReconciliationModule } from './modules/reconciliation/reconciliation.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ResearchModule } from './modules/research/research.module';
import { SavedItemsModule } from './modules/saved-items/saved-items.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StressModule } from './modules/stress/stress.module';
import { PerformanceModule } from './modules/performance/performance.module';
import { ServiceDeskModule } from './modules/service-desk/service-desk.module';
import { SchedulesModule } from './modules/schedules/schedules.module';

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1200 }]),
    // core (global)
    PrismaModule,
    AuditModule,
    ReferenceModule,
    StorageModule,
    NotificationsModule,
    SettingsModule,
    LiquidityModule,
    LimitsModule,
    SavedItemsModule,
    MarketDataModule,
    StressModule,
    PerformanceModule,
    ServiceDeskModule,
    SchedulesModule,
    DocumentsModule,
    AuthModule,
    // feature modules
    PublicOnboardingModule,
    ApplicationsModule,
    InvestorsModule,
    PortfoliosModule,
    PrivateMarketsModule,
    OrdersModule,
    CashModule,
    OperationsModule,
    CasesModule,
    NavModule,
    DashboardModule,
    InvestorPortalModule,
    CustodianModule,
    ReconciliationModule,
    CompaniesModule,
    ReportsModule,
    ResearchModule,
    AdminModule,
    InsightsModule,
    ExportsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
