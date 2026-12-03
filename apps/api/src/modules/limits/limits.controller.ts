import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LIMIT_SCOPES, LIMIT_STATUSES, P, createLimitSchema, limitDecisionSchema, retireLimitSchema, updateLimitSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { LimitEngine } from './limit-engine.service';
import { LimitsService } from './limits.service';

export const listQuery = z.object({ status: z.enum(LIMIT_STATUSES).optional(), scope: z.enum(LIMIT_SCOPES).optional(), portfolioId: z.string().optional() });
const evalQuery = z.object({ portfolioId: z.string().optional() });
const preTradeSchema = z.object({
  portfolioId: z.string().min(1),
  securityId: z.string().min(1),
  side: z.enum(['BUY', 'SELL']),
  quantity: z.number().positive(),
  price: z.number().positive(),
});
const rejectSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(500) });

@ApiTags('Limits')
@Controller('limits')
export class LimitsController {
  constructor(
    private readonly limits: LimitsService,
    private readonly engine: LimitEngine,
  ) {}

  @Get()
  @Perms(P.LIMITS_READ)
  @ApiQuery({ name: 'status', required: false })
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.limits.list(q);
  }

  /** Live evaluation of the ACTIVE limit book against real holdings (per portfolio + headline per limit). */
  @Get('evaluate')
  @Perms(P.LIMITS_READ)
  evaluate(@Query(new ZodPipe(evalQuery)) q: z.infer<typeof evalQuery>) {
    return this.engine.evaluate(q.portfolioId);
  }

  /** Pre-trade check used by the order ticket: which limits would this trade trigger? */
  @Post('pre-trade')
  @Perms(P.LIMITS_READ)
  @ApiZodBody(preTradeSchema)
  preTrade(@Body(new ZodPipe(preTradeSchema)) body: z.infer<typeof preTradeSchema>) {
    return this.engine.preTrade(body);
  }

  @Get(':id')
  @Perms(P.LIMITS_READ)
  get(@Param('id') id: string) {
    return this.limits.get(id);
  }

  @Post()
  @Perms(P.LIMITS_MANAGE)
  @ApiZodBody(createLimitSchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createLimitSchema)) body: z.infer<typeof createLimitSchema>) {
    return this.limits.create(ctx, body);
  }

  @Patch(':id')
  @Perms(P.LIMITS_MANAGE)
  @ApiZodBody(updateLimitSchema)
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateLimitSchema)) body: z.infer<typeof updateLimitSchema>) {
    return this.limits.update(ctx, id, body);
  }

  /** Create a new draft version of an ACTIVE limit (the active one stays in force until approval). */
  @Post(':id/revise')
  @Perms(P.LIMITS_MANAGE)
  @ApiZodBody(updateLimitSchema)
  revise(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateLimitSchema)) body: z.infer<typeof updateLimitSchema>) {
    return this.limits.revise(ctx, id, body);
  }

  @Post(':id/submit')
  @Perms(P.LIMITS_MANAGE)
  submit(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.limits.submit(ctx, id);
  }

  /** Checker action: the approver must differ from the author/submitter when the maker-checker policy is on. */
  @Post(':id/approve')
  @Perms(P.LIMITS_APPROVE)
  approve(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(limitDecisionSchema)) body: z.infer<typeof limitDecisionSchema>) {
    return this.limits.approve(ctx, id, body.note);
  }

  @Post(':id/reject')
  @Perms(P.LIMITS_APPROVE)
  reject(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(rejectSchema)) body: z.infer<typeof rejectSchema>) {
    return this.limits.reject(ctx, id, body.reason);
  }

  @Post(':id/retire')
  @Perms(P.LIMITS_APPROVE)
  retire(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(retireLimitSchema)) body: z.infer<typeof retireLimitSchema>) {
    return this.limits.retire(ctx, id, body.reason);
  }

  @Delete(':id')
  @Perms(P.LIMITS_MANAGE)
  remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.limits.remove(ctx, id);
  }
}
