import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { acknowledgeCapitalCallSchema, createServiceRequestSchema, declineSignatureSchema, P, replySchema, signSchema } from '@nexus/shared';
import { OrgTypes, Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { ServiceDeskService } from '../service-desk/service-desk.service';
import { SignaturesService } from '../service-desk/signatures.service';
import { InvestorPortalService } from './investor-portal.service';

/** An investor can only add the message body: never an internal flag. */
const investorReplySchema = replySchema.pick({ body: true });

/**
 * Investor portal API. Class-level policy: investor organisations with the portal permission only.
 * Every query in the service is scoped by `ctx.investorId`; out-of-scope ids are 404s.
 */
@ApiTags('Investor portal')
@Controller('investor-portal')
@Perms(P.PORTAL_INVESTOR)
@OrgTypes('INVESTOR')
export class InvestorPortalController {
  constructor(
    private readonly svc: InvestorPortalService,
    private readonly desk: ServiceDeskService,
    private readonly signatures: SignaturesService,
  ) {}

  @Get('accounts')
  accounts(@Ctx() ctx: RequestContext) {
    return this.svc.accounts(ctx);
  }

  @Get('overview')
  @ApiQuery({ name: 'accountId', required: false })
  overview(@Ctx() ctx: RequestContext, @Query('accountId') accountId?: string) {
    return this.svc.overview(ctx, accountId);
  }

  @Get('investments')
  @ApiQuery({ name: 'accountId', required: false })
  investments(@Ctx() ctx: RequestContext, @Query('accountId') accountId?: string) {
    return this.svc.investments(ctx, accountId);
  }

  @Get('investments/:kind/:id')
  investment(@Ctx() ctx: RequestContext, @Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.investmentDetail(ctx, kind, id);
  }

  @Get('capital')
  @ApiQuery({ name: 'accountId', required: false })
  capital(@Ctx() ctx: RequestContext, @Query('accountId') accountId?: string) {
    return this.svc.capital(ctx, accountId);
  }

  @Post('capital-calls/:id/acknowledge')
  @ApiZodBody(acknowledgeCapitalCallSchema)
  acknowledge(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(acknowledgeCapitalCallSchema)) body: z.infer<typeof acknowledgeCapitalCallSchema>) {
    return this.svc.acknowledge(ctx, id, body.note);
  }

  @Get('documents')
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'accountId', required: false })
  documents(@Ctx() ctx: RequestContext, @Query('q') q?: string, @Query('type') type?: string, @Query('accountId') accountId?: string) {
    return this.svc.documents(ctx, { q, type, accountId });
  }

  @Get('profile')
  profile(@Ctx() ctx: RequestContext) {
    return this.svc.profile(ctx);
  }

  /** "Contact IR" and the request form: creates a service request (with its first message) for the caller's own investor. */
  @Post('service-requests')
  @ApiZodBody(createServiceRequestSchema)
  serviceRequest(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createServiceRequestSchema)) body: z.infer<typeof createServiceRequestSchema>) {
    return this.svc.serviceRequest(ctx, body);
  }

  @Get('service-requests')
  serviceRequests(@Ctx() ctx: RequestContext) {
    return this.desk.listForInvestor(ctx);
  }

  @Get('service-requests/:id')
  serviceRequestDetail(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.desk.getForInvestor(ctx, id);
  }

  @Post('service-requests/:id/messages')
  @ApiZodBody(investorReplySchema)
  serviceRequestReply(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(investorReplySchema)) body: z.infer<typeof investorReplySchema>) {
    return this.desk.replyAsInvestor(ctx, id, body);
  }

  @Get('signatures')
  signaturesList(@Ctx() ctx: RequestContext) {
    return this.signatures.listForInvestor(ctx);
  }

  /** Typed-name acknowledgement (not a certified e-signature). */
  @Post('signatures/:id/sign')
  @ApiZodBody(signSchema)
  sign(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(signSchema)) body: z.infer<typeof signSchema>) {
    return this.signatures.sign(ctx, id, body);
  }

  @Post('signatures/:id/decline')
  @ApiZodBody(declineSignatureSchema)
  declineSignature(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(declineSignatureSchema)) body: z.infer<typeof declineSignatureSchema>) {
    return this.signatures.decline(ctx, id, body);
  }
}
