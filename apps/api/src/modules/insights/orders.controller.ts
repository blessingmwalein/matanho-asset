import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { OrdersInsightsService } from './orders.service';

@ApiTags('Insights')
@Controller('insights/orders')
export class OrdersInsightsController {
  constructor(protected readonly svc: OrdersInsightsService) {}

  /** Securities master (real) plus an indicative sparkline / day change per ticker. */
  @Get('securities')
  @Perms(P.TRANSACTIONS_READ)
  securities() {
    return this.svc.securities();
  }

  /** Indicative OHLCV candles anchored on the real last price. */
  @Get(':ticker/candles')
  @Perms(P.TRANSACTIONS_READ)
  @ApiQuery({ name: 'range', required: false, enum: ['1M', '3M', '1Y'] })
  candles(@Param('ticker') ticker: string, @Query('range') range?: string) {
    return this.svc.candles(ticker, range);
  }

  /** Real holdings of the security across portfolios. */
  @Get(':ticker/position')
  @Perms(P.PORTFOLIOS_READ)
  position(@Param('ticker') ticker: string) {
    return this.svc.position(ticker);
  }
}
