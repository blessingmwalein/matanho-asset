import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createInvestmentSchema, forecastItemSchema, liquiditySourceSchema, P, updateForecastItemSchema, type CreateInvestmentInput, type ForecastItemInput, type LiquiditySourceInput, type UpdateForecastItemInput } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { PresentKeysPipe } from './present-keys.pipe';
import { PrivateMarketsService, forecastListSchema, type ForecastListQuery } from './private-markets.service';

const updateSourceSchema = liquiditySourceSchema.partial();

/** New investments, the cash-flow forecast and the funding plan. Reading needs `portfolios.read`; every change needs `privatemarkets.manage`. */
@ApiTags('Private markets')
@Controller('private-markets')
export class PrivateMarketsController {
  constructor(private readonly svc: PrivateMarketsService) {}

  /** The call schedule a new investment would generate (no writes), so the form can show it before saving. */
  @Post('investments/preview')
  @HttpCode(200)
  @Perms(P.PRIVATEMARKETS_MANAGE)
  @ApiZodBody(createInvestmentSchema)
  preview(@Body(new ZodPipe(createInvestmentSchema)) body: CreateInvestmentInput) {
    return this.svc.previewInvestment(body);
  }

  @Post('investments')
  @Perms(P.PRIVATEMARKETS_MANAGE)
  @ApiZodBody(createInvestmentSchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createInvestmentSchema)) body: CreateInvestmentInput) {
    return this.svc.createInvestment(ctx, body);
  }

  @Get('forecast-items')
  @Perms(P.PORTFOLIOS_READ)
  forecastItems(@Query(new ZodPipe(forecastListSchema)) q: ForecastListQuery) {
    return this.svc.listForecastItems(q);
  }

  @Post('forecast-items')
  @Perms(P.PRIVATEMARKETS_MANAGE)
  @ApiZodBody(forecastItemSchema)
  createItem(@Ctx() ctx: RequestContext, @Body(new ZodPipe(forecastItemSchema)) body: ForecastItemInput) {
    return this.svc.createForecastItem(ctx, body);
  }

  @Patch('forecast-items/:id')
  @Perms(P.PRIVATEMARKETS_MANAGE)
  @ApiZodBody(updateForecastItemSchema)
  updateItem(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new PresentKeysPipe(updateForecastItemSchema)) body: UpdateForecastItemInput) {
    return this.svc.updateForecastItem(ctx, id, body);
  }

  @Delete('forecast-items/:id')
  @Perms(P.PRIVATEMARKETS_MANAGE)
  deleteItem(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.deleteForecastItem(ctx, id);
  }

  @Get('liquidity-sources')
  @Perms(P.PORTFOLIOS_READ)
  sources() {
    return this.svc.listSources();
  }

  @Post('liquidity-sources')
  @Perms(P.PRIVATEMARKETS_MANAGE)
  @ApiZodBody(liquiditySourceSchema)
  createSource(@Ctx() ctx: RequestContext, @Body(new ZodPipe(liquiditySourceSchema)) body: LiquiditySourceInput) {
    return this.svc.createSource(ctx, body);
  }

  @Patch('liquidity-sources/:id')
  @Perms(P.PRIVATEMARKETS_MANAGE)
  @ApiZodBody(updateSourceSchema)
  updateSource(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new PresentKeysPipe(updateSourceSchema)) body: Partial<LiquiditySourceInput>) {
    return this.svc.updateSource(ctx, id, body);
  }

  @Delete('liquidity-sources/:id')
  @Perms(P.PRIVATEMARKETS_MANAGE)
  deleteSource(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.deleteSource(ctx, id);
  }
}
