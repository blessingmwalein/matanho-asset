import { Global, Module } from '@nestjs/common';
import { PortfoliosModule } from '../portfolios/portfolios.module';
import { CorporateActionsService } from './corporate-actions.service';
import { OperationsController } from './operations.controller';
import { SettlementsService } from './settlements.service';
import { TaskGenerator } from './task-generator.service';
import { TasksService } from './tasks.service';

/**
 * Operations: tasks (manual + generated from live conditions), settlement tracking for completed trades and corporate actions
 * (dividend entitlements, processing). Global so the insights services can read the real counts.
 */
@Global()
@Module({
  imports: [PortfoliosModule],
  controllers: [OperationsController],
  providers: [TaskGenerator, TasksService, SettlementsService, CorporateActionsService],
  exports: [TaskGenerator, TasksService, SettlementsService, CorporateActionsService],
})
export class OperationsModule {}
