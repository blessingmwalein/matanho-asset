import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { PortfoliosInsightsService } from './portfolios.service';

@ApiTags('Insights')
@Controller('insights/portfolios')
export class PortfoliosInsightsController {
  constructor(private readonly svc: PortfoliosInsightsService) {}

  /** Whole Portfolio register: AUM, cash, returns and policy status for every open portfolio. */
  @Get()
  @Perms(P.PORTFOLIOS_READ)
  register() {
    return this.svc.register();
  }
}
