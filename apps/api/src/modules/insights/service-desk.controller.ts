import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { ServiceDeskInsightsService, secureMessageSchema, serviceRequestCreateSchema, type SecureMessageInput, type ServiceRequestCreateInput } from './service-desk.service';

@ApiTags('Insights')
@Controller('insights/service-desk')
export class ServiceDeskInsightsController {
  constructor(private readonly svc: ServiceDeskInsightsService) {}

  /** Investor Services: KPIs, prioritised work queue and Investor 360 list. */
  @Get()
  @Perms(P.INVESTORS_READ)
  desk() {
    return this.svc.desk();
  }

  /** Counts for the Investors register header. */
  @Get('investors-summary')
  @Perms(P.INVESTORS_READ)
  investorsSummary() {
    return this.svc.investorsSummary();
  }

  /** Secure message to an investor organisation (notification in the investor portal). */
  @Post('messages')
  @Perms(P.INVESTORS_MANAGE)
  @ApiZodBody(secureMessageSchema)
  message(@Ctx() ctx: RequestContext, @Body(new ZodPipe(secureMessageSchema)) body: SecureMessageInput) {
    return this.svc.sendSecureMessage(ctx, body);
  }

  /** Log a service request on behalf of an investor. */
  @Post('requests')
  @Perms(P.INVESTORS_MANAGE)
  @ApiZodBody(serviceRequestCreateSchema)
  request(@Ctx() ctx: RequestContext, @Body(new ZodPipe(serviceRequestCreateSchema)) body: ServiceRequestCreateInput) {
    return this.svc.createServiceRequest(ctx, body);
  }
}
