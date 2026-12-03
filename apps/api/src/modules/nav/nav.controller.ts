import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { Body, Post } from '@nestjs/common';
import { P, calculateNavSchema, decideFeePolicySchema, decidePriceOverrideSchema, draftFeePolicySchema, rejectFeePolicySchema, rejectPriceOverrideSchema, releaseNavRunSchema, returnNavRunSchema, submitNavRunSchema } from '@nexus/shared';
import { Ctx, type RequestContext } from '../../common/auth/request-context';
import { Perms } from '../../common/auth/decorators';
import { ApiListQuery, ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import {
  navFeePolicyListQuerySchema,
  navOverrideListQuerySchema,
  navRestatementListQuerySchema,
  navRunListQuerySchema,
  navUnitEventsQuerySchema,
  navWorkbenchQuerySchema,
  type NavFeePolicyListQuery,
  type NavOverrideListQuery,
  type NavRestatementListQuery,
  type NavRunListQuery,
  type NavUnitEventsQuery,
  type NavWorkbenchQuery,
} from './nav.dto';
import { NavService } from './nav.service';

@ApiTags('NAV & Valuation')
@Controller('nav')
export class NavController {
  constructor(private readonly nav: NavService) {}

  @Get('portfolios')
  @Perms(P.NAV_READ)
  portfolios() {
    return this.nav.portfolios();
  }

  @Get('workbench')
  @Perms(P.NAV_READ)
  @ApiQuery({ name: 'portfolioId', required: true })
  @ApiQuery({ name: 'valuationDate', required: false, description: 'YYYY-MM-DD' })
  workbench(@Query(new ZodPipe(navWorkbenchQuerySchema)) q: NavWorkbenchQuery) {
    return this.nav.workbench(q);
  }

  @Get('units')
  @Perms(P.NAV_READ)
  @ApiQuery({ name: 'portfolioId', required: true })
  units(@Query('portfolioId') portfolioId: string) {
    return this.nav.unitsOverview(portfolioId);
  }

  @Get('unit-events')
  @Perms(P.NAV_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'portfolioId', required: true })
  @ApiQuery({ name: 'runId', required: false })
  @ApiQuery({ name: 'status', required: false, description: 'Comma-separated statuses (PROPOSED, APPLIED, VOID)' })
  unitEvents(@Query(new ZodPipe(navUnitEventsQuerySchema)) q: NavUnitEventsQuery) {
    return this.nav.unitEvents(q);
  }

  @Get('runs')
  @Perms(P.NAV_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'status', required: false, description: 'Comma-separated statuses (DRAFT, IN_REVIEW, BLOCKED, RELEASED, SUPERSEDED, INVALIDATED)' })
  @ApiQuery({ name: 'mode', required: false })
  @ApiQuery({ name: 'from', required: false, description: 'YYYY-MM-DD' })
  @ApiQuery({ name: 'to', required: false, description: 'YYYY-MM-DD' })
  runs(@Query(new ZodPipe(navRunListQuerySchema)) q: NavRunListQuery) {
    return this.nav.runs(q);
  }

  @Get('runs/:id')
  @Perms(P.NAV_READ)
  run(@Param('id') id: string) {
    return this.nav.runDetail(id);
  }

  @Get('summary')
  @Perms(P.NAV_READ)
  summary(@Ctx() ctx: RequestContext) {
    return this.nav.summary(ctx);
  }

  @Post('runs')
  @Perms(P.NAV_MANAGE)
  @ApiZodBody(calculateNavSchema)
  calculate(@Ctx() ctx: RequestContext, @Body(new ZodPipe(calculateNavSchema)) body: { portfolioId: string; valuationDate: string; note?: string }) {
    return this.nav.calculate(ctx, body);
  }

  @Post('runs/:id/submit')
  @Perms(P.NAV_MANAGE)
  @ApiZodBody(submitNavRunSchema)
  submit(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(submitNavRunSchema)) body: { note?: string }) {
    return this.nav.submit(ctx, id, body.note);
  }

  @Post('runs/:id/return')
  @Perms(P.NAV_APPROVE)
  @ApiZodBody(returnNavRunSchema)
  returnRun(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(returnNavRunSchema)) body: { reason: string }) {
    return this.nav.returnToDraft(ctx, id, body.reason);
  }

  @Post('runs/:id/release')
  @Perms(P.NAV_APPROVE)
  @ApiZodBody(releaseNavRunSchema)
  release(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(releaseNavRunSchema)) body: { note?: string }) {
    return this.nav.release(ctx, id, body.note);
  }

  @Get('overrides')
  @Perms(P.NAV_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'runId', required: false })
  @ApiQuery({ name: 'status', required: false, description: 'Comma-separated statuses (PENDING, APPROVED, REJECTED)' })
  overrides(@Query(new ZodPipe(navOverrideListQuerySchema)) q: NavOverrideListQuery) {
    return this.nav.overrides(q);
  }

  @Post('overrides/:id/approve')
  @Perms(P.NAV_APPROVE)
  @ApiZodBody(decidePriceOverrideSchema)
  approveOverride(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(decidePriceOverrideSchema)) body: { note?: string }) {
    return this.nav.approveOverride(ctx, id, body.note);
  }

  @Post('overrides/:id/reject')
  @Perms(P.NAV_APPROVE)
  @ApiZodBody(rejectPriceOverrideSchema)
  rejectOverride(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(rejectPriceOverrideSchema)) body: { note: string }) {
    return this.nav.rejectOverride(ctx, id, body.note);
  }

  @Get('fee-policies')
  @Perms(P.NAV_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'status', required: false, description: 'Comma-separated statuses (DRAFT, APPROVED, REJECTED, SUPERSEDED)' })
  feePolicies(@Ctx() ctx: RequestContext, @Query(new ZodPipe(navFeePolicyListQuerySchema)) q: NavFeePolicyListQuery) {
    return this.nav.feePolicies(ctx, q);
  }

  @Post('fee-policies/:id/approve')
  @Perms(P.NAV_APPROVE)
  @ApiZodBody(decideFeePolicySchema)
  approveFeePolicy(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(decideFeePolicySchema)) body: { note?: string }) {
    return this.nav.approveFeePolicy(ctx, id, body.note);
  }

  @Post('fee-policies/:id/reject')
  @Perms(P.NAV_APPROVE)
  @ApiZodBody(rejectFeePolicySchema)
  rejectFeePolicy(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(rejectFeePolicySchema)) body: { note: string }) {
    return this.nav.rejectFeePolicy(ctx, id, body.note);
  }

  @Post('fee-policies')
  @Perms(P.NAV_MANAGE)
  @ApiZodBody(draftFeePolicySchema)
  draftFeePolicy(
    @Ctx() ctx: RequestContext,
    @Body(new ZodPipe(draftFeePolicySchema))
    body: { portfolioId: string; managementFeePct: number; performanceFeePct?: number; effectiveFrom: string; note?: string },
  ) {
    return this.nav.draftFeePolicy(ctx, body);
  }

  @Get('restatements')
  @Perms(P.NAV_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'portfolioId', required: false })
  restatements(@Query(new ZodPipe(navRestatementListQuerySchema)) q: NavRestatementListQuery) {
    return this.nav.restatements(q);
  }
}
