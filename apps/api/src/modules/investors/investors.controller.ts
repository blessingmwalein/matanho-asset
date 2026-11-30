import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { P, approveKycReverificationSchema, requestKycReverificationSchema } from '@nexus/shared';
import { AnyPerm, Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiListQuery, ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { InvestorListQuery, InvestorsService, investorListSchema, updateInvestorSchema, UpdateInvestorInput } from './investors.service';

@ApiTags('Investors')
@Controller('investors')
export class InvestorsController {
  constructor(private readonly svc: InvestorsService) {}

  @Get()
  @Perms(P.INVESTORS_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'kycStatus', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'country', required: false })
  @ApiQuery({ name: 'investorType', required: false })
  list(@Query(new ZodPipe(investorListSchema)) q: InvestorListQuery) {
    return this.svc.list(q);
  }

  /** Slim investor list for pickers (declared before `:id`). */
  @Get('options')
  @AnyPerm(P.INVESTORS_READ, P.PORTFOLIOS_READ)
  options() {
    return this.svc.options();
  }

  /** Active internal users for relationship / portfolio manager pickers. */
  @Get('staff-options')
  @AnyPerm(P.INVESTORS_READ, P.PORTFOLIOS_READ, P.ONBOARDING_READ)
  staffOptions() {
    return this.svc.staffOptions();
  }

  @Get(':id')
  @Perms(P.INVESTORS_READ)
  detail(@Param('id') id: string) {
    return this.svc.detail(id);
  }

  @Patch(':id')
  @Perms(P.INVESTORS_MANAGE)
  @ApiZodBody(updateInvestorSchema)
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateInvestorSchema)) body: UpdateInvestorInput) {
    return this.svc.update(ctx, id, body);
  }

  /** KYC re-verification, step 1: ask for it with a reason (INVESTORS_MANAGE). Does not change KYC status. */
  @Post(':id/kyc/request-reverification')
  @Perms(P.INVESTORS_MANAGE)
  @ApiZodBody(requestKycReverificationSchema)
  requestReverification(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(requestKycReverificationSchema)) body: z.infer<typeof requestKycReverificationSchema>) {
    return this.svc.requestKycReverification(ctx, id, body);
  }

  /** KYC re-verification, step 2: a different user with onboarding.approve records the evidence reviewed and verifies KYC. */
  @Post(':id/kyc/reverify')
  @Perms(P.ONBOARDING_APPROVE)
  @ApiZodBody(approveKycReverificationSchema)
  reverify(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(approveKycReverificationSchema)) body: z.infer<typeof approveKycReverificationSchema>) {
    return this.svc.approveKycReverification(ctx, id, body);
  }
}
