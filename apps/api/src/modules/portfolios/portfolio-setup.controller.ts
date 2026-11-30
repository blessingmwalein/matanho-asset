import { Body, Controller, Get, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ACTIVATION_GATES, P, UPLOAD_LIMITS, createPortfolioSetupSchema, gateDecisionSchema, gateRejectSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { PortfolioSetupService } from './portfolio-setup.service';

const gateParam = new ZodPipe(z.enum(ACTIVATION_GATES, { error: 'Unknown activation gate' }));

/**
 * Controlled portfolio setup and activation gates. Registered BEFORE PortfoliosController in the module so the static
 * `approver-roles` route is matched ahead of `GET portfolios/:id`.
 */
@ApiTags('Portfolio setup')
@Controller('portfolios')
export class PortfolioSetupController {
  constructor(private readonly svc: PortfolioSetupService) {}

  /** Roles that hold portfolios.approve: the Governance step's approver dropdowns. */
  @Get('approver-roles')
  @Perms(P.PORTFOLIOS_MANAGE)
  approverRoles() {
    return this.svc.approverRoles();
  }

  /** Creates a SETUP (non-tradable) portfolio master with its setup record and four OPEN activation gates. Honours `Idempotency-Key`. */
  @Post('setup')
  @Perms(P.PORTFOLIOS_MANAGE)
  @ApiZodBody(createPortfolioSetupSchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createPortfolioSetupSchema)) body: z.infer<typeof createPortfolioSetupSchema>) {
    return this.svc.createSetup(ctx, body);
  }

  @Get(':id/setup')
  @Perms(P.PORTFOLIOS_READ)
  setup(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.getSetup(ctx, id);
  }

  @Post(':id/setup/evidence')
  @Perms(P.PORTFOLIOS_MANAGE)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: UPLOAD_LIMITS.maxBytes } }))
  evidence(@Ctx() ctx: RequestContext, @Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    return this.svc.attachEvidence(ctx, id, file);
  }

  @Post(':id/gates/:gate/approve')
  @Perms(P.PORTFOLIOS_APPROVE)
  @ApiZodBody(gateDecisionSchema)
  approve(
    @Ctx() ctx: RequestContext,
    @Param('id') id: string,
    @Param('gate', gateParam) gate: (typeof ACTIVATION_GATES)[number],
    @Body(new ZodPipe(gateDecisionSchema)) body: z.infer<typeof gateDecisionSchema>,
  ) {
    return this.svc.approveGate(ctx, id, gate, body.note);
  }

  @Post(':id/gates/:gate/reject')
  @Perms(P.PORTFOLIOS_APPROVE)
  @ApiZodBody(gateRejectSchema)
  reject(
    @Ctx() ctx: RequestContext,
    @Param('id') id: string,
    @Param('gate', gateParam) gate: (typeof ACTIVATION_GATES)[number],
    @Body(new ZodPipe(gateRejectSchema)) body: z.infer<typeof gateRejectSchema>,
  ) {
    return this.svc.rejectGate(ctx, id, gate, body.note);
  }

  /** Every gate approved, caller is not the creator and holds the designated activation authority: SETUP becomes ACTIVE. */
  @Post(':id/activate')
  @Perms(P.PORTFOLIOS_APPROVE)
  activate(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.activate(ctx, id);
  }
}
