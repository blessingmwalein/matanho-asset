import { Controller, Get, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { ZodPipe } from '../../common/zod/zod.pipe';
import { PerformanceInsightsService, performanceQuerySchema, type PerformanceQuery } from './performance.service';

@ApiTags('Insights')
@Controller('insights/performance')
export class PerformanceInsightsController {
  constructor(protected readonly svc: PerformanceInsightsService) {}

  /** Performance: simple valuation-based returns (not TWR), indicative attribution, real governance checks. */
  @Get()
  @Perms(P.PORTFOLIOS_READ)
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'period', required: false, enum: ['1M', '3M', 'YTD', '1Y'] })
  performance(@Query(new ZodPipe(performanceQuerySchema)) q: PerformanceQuery) {
    return this.svc.performance(q);
  }
}
