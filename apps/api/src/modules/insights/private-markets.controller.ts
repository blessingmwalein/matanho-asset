import { Controller, Get, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { ZodPipe } from '../../common/zod/zod.pipe';
import { PrivateMarketsInsightsService, privateMarketsQuerySchema, type PrivateMarketsQuery } from './private-markets.service';

@ApiTags('Insights')
@Controller('insights/private-markets')
export class PrivateMarketsInsightsController {
  constructor(protected readonly svc: PrivateMarketsInsightsService) {}

  /** Private Markets: real commitments / capital calls / liquidity plus a labelled indicative cashflow forecast. */
  @Get()
  @Perms(P.PORTFOLIOS_READ)
  @ApiQuery({ name: 'scenario', required: false, enum: ['base', 'downside', 'upside'] })
  @ApiQuery({ name: 'horizon', required: false, enum: ['90D', '6M', '12M'] })
  overview(@Query(new ZodPipe(privateMarketsQuerySchema)) q: PrivateMarketsQuery) {
    return this.svc.overview(q);
  }
}
