import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { OperationsInsightsService } from './operations.service';

@ApiTags('Insights')
@Controller('insights/operations')
export class OperationsInsightsController {
  constructor(protected readonly svc: OperationsInsightsService) {}

  /** Operations Control: today's runbook, KPIs, close dependencies, workload and cash deadlines (real work first, indicative blocks flagged). */
  @Get()
  @Perms(P.CUSTODIAN_READ)
  operations() {
    return this.svc.operations();
  }
}
