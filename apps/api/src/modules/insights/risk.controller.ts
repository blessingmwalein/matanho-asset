import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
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
}
