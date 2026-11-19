import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { P, priceImportSchema, revalueSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { MarketDataService } from './market-data.service';
import { PRICE_CSV_TEMPLATE } from './price-provider';

const pricesQuery = z.object({
  ticker: z.string().trim().min(1, 'ticker is required'),
  days: z.coerce.number().int().min(1).max(3650).default(90),
});

/** Prices, price import and holdings revaluation. Reading needs `transactions.read`; changing anything needs `market.import`. */
@ApiTags('Market data')
@Controller('market-data')
export class MarketDataController {
  constructor(private readonly svc: MarketDataService) {}

  /** Tradeable securities with last price, day change, sector, price source and the amount of stored history. */
  @Get('securities')
  @Perms(P.TRANSACTIONS_READ)
  securities() {
    return this.svc.securities();
  }

  /** Stored OHLCV bars of one security within `days` calendar days of its latest bar. */
  @Get('prices')
  @Perms(P.TRANSACTIONS_READ)
  @ApiQuery({ name: 'ticker', required: true })
  @ApiQuery({ name: 'days', required: false, type: Number })
  prices(@Query(new ZodPipe(pricesQuery)) q: z.infer<typeof pricesQuery>) {
    return this.svc.priceHistory(q.ticker, q.days);
  }

  /** The CSV header and an example row (the upload dialog offers it as a download). */
  @Get('prices/template')
  @Perms(P.TRANSACTIONS_READ)
  template() {
    return { filename: 'price-import-template.csv', csv: PRICE_CSV_TEMPLATE };
  }

  /** Validate and upsert a price file. `dryRun: true` reports what would happen and writes nothing. */
  @Post('prices/import')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(priceImportSchema)
  import(@Ctx() ctx: RequestContext, @Body(new ZodPipe(priceImportSchema)) body: z.infer<typeof priceImportSchema>) {
    return this.svc.importPrices(ctx, body);
  }

  /** Re-mark holdings to the latest stored close on or before `asOf` and refresh today's NAV point. */
  @Post('revalue')
  @Perms(P.MARKET_IMPORT)
  @ApiZodBody(revalueSchema)
  revalue(@Ctx() ctx: RequestContext, @Body(new ZodPipe(revalueSchema)) body: z.infer<typeof revalueSchema>) {
    return this.svc.revalue(ctx, body);
  }
}
