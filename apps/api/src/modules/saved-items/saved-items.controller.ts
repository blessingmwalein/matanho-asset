import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { P, SAVED_ITEM_KINDS, createPriceAlertSchema, saveItemSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { SavedItemsService } from './saved-items.service';

const itemQuery = z.object({ kind: z.enum(SAVED_ITEM_KINDS).optional(), scope: z.string().trim().max(80).optional() });

/** Personal saved views / scenarios and price alerts. Always scoped to the signed-in user. */
@ApiTags('Saved items')
@Controller()
export class SavedItemsController {
  constructor(private readonly svc: SavedItemsService) {}

  @Get('saved-items')
  @Perms(P.DASHBOARD_VIEW)
  list(@Ctx() ctx: RequestContext, @Query(new ZodPipe(itemQuery)) q: z.infer<typeof itemQuery>) {
    return this.svc.listItems(ctx, q);
  }

  @Post('saved-items')
  @Perms(P.DASHBOARD_VIEW)
  @ApiZodBody(saveItemSchema)
  save(@Ctx() ctx: RequestContext, @Body(new ZodPipe(saveItemSchema)) body: z.infer<typeof saveItemSchema>) {
    return this.svc.saveItem(ctx, body);
  }

  @Delete('saved-items/:id')
  @Perms(P.DASHBOARD_VIEW)
  remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.deleteItem(ctx, id);
  }

  @Get('price-alerts')
  @Perms(P.ORDERS_READ)
  alerts(@Ctx() ctx: RequestContext) {
    return this.svc.listAlerts(ctx);
  }

  @Post('price-alerts')
  @Perms(P.ORDERS_READ)
  @ApiZodBody(createPriceAlertSchema)
  createAlert(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createPriceAlertSchema)) body: z.infer<typeof createPriceAlertSchema>) {
    return this.svc.createAlert(ctx, body);
  }

  @Delete('price-alerts/:id')
  @Perms(P.ORDERS_READ)
  cancelAlert(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.cancelAlert(ctx, id);
  }
}
