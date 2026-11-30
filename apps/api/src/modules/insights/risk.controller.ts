import { Controller, Get, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { RiskInsightsService } from './risk.service';

@ApiTags('Insights')
@Controller('insights/risk')
export class RiskInsightsController {
  constructor(protected readonly svc: RiskInsightsService) {}

  /**
   * One call for the whole Risk & Compliance cockpit. Exposures, liquidity balances, calls and the compliance queue
   * are real; VaR, forward liquidity path, budget, factors, heatmap, thresholds and sensitivities are wrapped with
   * `indicative: true` blocks.
   */
  @Get()
  @Perms(P.PORTFOLIOS_READ)
  overview() {
    return this.svc.overview();
  }

  /** One heatmap cell (factor × sleeve) drill-through: real contributors, matched limit and lineage for the dashboard risk modal. */
  @Get('cell')
  @Perms(P.PORTFOLIOS_READ)
  @ApiQuery({ name: 'factor', required: true, enum: ['Growth', 'Rates', 'FX', 'Credit', 'Liquidity'] })
  @ApiQuery({ name: 'sleeve', required: true, enum: ['listed', 'fixed', 'private', 'real', 'cash'] })
  cell(@Query('factor') factor: string, @Query('sleeve') sleeve: string) {
    return this.svc.cellDetail(factor, sleeve);
  }
}
