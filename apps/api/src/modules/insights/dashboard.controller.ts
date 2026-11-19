import { Controller, Get, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { DashboardInsightsService } from './dashboard.service';

@ApiTags('Insights')
@Controller('insights/dashboard')
export class DashboardInsightsController {
  constructor(private readonly svc: DashboardInsightsService) {}

  /** Global Investment Office: KPIs, pulse, decisions, topology, headroom and liquidity for a portfolio sleeve. */
  @Get()
  @Perms(P.DASHBOARD_VIEW)
  @ApiQuery({ name: 'scope', required: false, enum: ['whole', 'listed', 'fixed', 'private', 'liquidity'] })
  dashboard(@Query('scope') scope?: string) {
    return this.svc.dashboard(scope);
  }
}
