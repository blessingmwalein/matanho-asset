import { Module } from '@nestjs/common';
import { StatementsService } from '../reports/statements.service';
import { ScheduleRunner } from './schedule-runner.service';
import { SchedulesController } from './schedules.controller';
import { SchedulesService } from './schedules.service';

/**
 * Report schedules and the in-process scheduler. `StatementsService` is provided here as well (it is stateless) so the
 * scheduler generates statements through exactly the same code as the Reports module, without changing that module.
 */
@Module({ controllers: [SchedulesController], providers: [SchedulesService, ScheduleRunner, StatementsService] })
export class SchedulesModule {}
