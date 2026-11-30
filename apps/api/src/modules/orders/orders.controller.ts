import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { P, cancelOrderSchema, createOrderSchema, orderDecisionSchema, orderPreTradeSchema, recordFillSchema, rejectOrderSchema, updateOrderSchema } from '@nexus/shared';
import { AnyPerm, Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiListQuery, ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { OrderListQuery, OrdersService, orderListSchema } from './orders.service';
import { PreTradeService } from './pre-trade.service';
import { TicketMarketService } from './ticket-market.service';

/** Trade orders with maker-checker approval and manually entered fills (no broker connectivity). */
@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly svc: OrdersService,
    private readonly preTrade: PreTradeService,
    private readonly market: TicketMarketService,
  ) {}

  @Get()
  @Perms(P.ORDERS_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'status', required: false, description: 'One status or a comma separated list' })
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'securityId', required: false })
  @ApiQuery({ name: 'side', required: false })
  list(@Query(new ZodPipe(orderListSchema)) q: OrderListQuery) {
    return this.svc.list(q);
  }

  /** Counts per status and pending approvals (declared before `:id`). */
  @Get('summary')
  @Perms(P.ORDERS_READ)
  summary(@Ctx() ctx: RequestContext) {
    return this.svc.summary(ctx);
  }

  /** The order ticket's market context for one security: price series (1D / 1M / 3M / 1Y), last price with day change and the stats grid, all from stored data (declared before `:id`). */
  @Get('market/:securityId')
  @AnyPerm(P.ORDERS_READ, P.ORDERS_CREATE)
  marketContext(@Param('securityId') securityId: string) {
    return this.market.context(securityId);
  }

  /**
   * The order ticket's live pre-trade check: dealing account (cash now / required / after), dealing fee, consideration, ADV participation,
   * post-trade issuer weight and the four named checks (PASS | WARN | BLOCK) on top of the limit book. Submit, approval and every fill
   * re-run the same assessment on the server (declared before `:id`).
   */
  @Post('pre-trade')
  @AnyPerm(P.ORDERS_READ, P.ORDERS_CREATE)
  @ApiZodBody(orderPreTradeSchema)
  assess(@Body(new ZodPipe(orderPreTradeSchema)) body: z.infer<typeof orderPreTradeSchema>) {
    return this.preTrade.assess(body);
  }

  @Get(':id')
  @Perms(P.ORDERS_READ)
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  /** Maker: create an order (and submit it in the same call with `submit: true`). */
  @Post()
  @Perms(P.ORDERS_CREATE)
  @ApiZodBody(createOrderSchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createOrderSchema)) body: z.infer<typeof createOrderSchema>) {
    return this.svc.create(ctx, body);
  }

  /** Edit a DRAFT (author only). */
  @Patch(':id')
  @Perms(P.ORDERS_CREATE)
  @ApiZodBody(updateOrderSchema)
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateOrderSchema)) body: z.infer<typeof updateOrderSchema>) {
    return this.svc.update(ctx, id, body);
  }

  /** Re-runs the full pre-trade assessment and needs the rationale: BLOCK is a 422 and the order stays a draft. */
  @Post(':id/submit')
  @Perms(P.ORDERS_CREATE)
  submit(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.submit(ctx, id);
  }

  /** Checker: the approver must differ from the author and submitter when maker-checker applies. The pre-trade assessment is re-run: a BLOCK is a 409. */
  @Post(':id/approve')
  @Perms(P.ORDERS_APPROVE)
  @ApiZodBody(orderDecisionSchema)
  approve(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(orderDecisionSchema)) body: z.infer<typeof orderDecisionSchema>) {
    return this.svc.approve(ctx, id, body.note);
  }

  @Post(':id/reject')
  @Perms(P.ORDERS_APPROVE)
  @ApiZodBody(rejectOrderSchema)
  reject(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(rejectOrderSchema)) body: z.infer<typeof rejectOrderSchema>) {
    return this.svc.reject(ctx, id, body.reason);
  }

  /** Execution desk: record a manual fill (execution reference required). Re-runs the pre-trade assessment (BLOCK is a 409) and posts a real trade atomically. Send an `Idempotency-Key` header so a retry never double-posts. */
  @Post(':id/fills')
  @Perms(P.ORDERS_EXECUTE)
  @ApiZodBody(recordFillSchema)
  fill(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(recordFillSchema)) body: z.infer<typeof recordFillSchema>) {
    return this.svc.recordFill(ctx, id, body);
  }

  /** The order desk (`orders.execute`) may cancel any open order; an author (`orders.create`) only their own draft (checked in the service). */
  @Post(':id/cancel')
  @AnyPerm(P.ORDERS_EXECUTE, P.ORDERS_CREATE)
  @ApiZodBody(cancelOrderSchema)
  cancel(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(cancelOrderSchema)) body: z.infer<typeof cancelOrderSchema>) {
    return this.svc.cancel(ctx, id, body.reason);
  }
}
