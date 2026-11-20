import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { OPS_PRIORITIES, P, createServiceRequestSchema, createSignatureRequestSchema, replySchema, updateServiceRequestSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { ServiceDeskService } from './service-desk.service';
import { SignaturesService } from './signatures.service';

const requestsQuery = z.object({
  status: z.string().optional(),
  q: z.string().trim().max(100).optional(),
  ownerId: z.string().optional(),
  investorId: z.string().optional(),
});
const signaturesQuery = z.object({ status: z.string().optional(), investorId: z.string().optional() });
/** Staff log a request on behalf of an investor (phone / email). */
const createOnBehalfSchema = createServiceRequestSchema.extend({ investorId: z.string().min(1, 'Choose an investor'), priority: z.enum(OPS_PRIORITIES).optional() });
const cancelSignatureSchema = z.object({ reason: z.string().trim().max(300).optional() });

/** Staff service desk: investor requests with threads and SLA, and typed-name signature requests. */
@ApiTags('Service desk')
@Controller('service-desk')
export class ServiceDeskController {
  constructor(
    private readonly desk: ServiceDeskService,
    private readonly signatures: SignaturesService,
  ) {}

  // ── requests ──────────────────────────────────────────────────────────────
  @Get('requests')
  @Perms(P.SERVICEDESK_MANAGE)
  list(@Query(new ZodPipe(requestsQuery)) q: z.infer<typeof requestsQuery>) {
    return this.desk.list(q);
  }

  /** Staff who can own a request. Declared before `requests/:id`. */
  @Get('owners')
  @Perms(P.SERVICEDESK_MANAGE)
  owners() {
    return this.desk.owners();
  }

  @Post('requests')
  @Perms(P.SERVICEDESK_MANAGE)
  @ApiZodBody(createOnBehalfSchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createOnBehalfSchema)) body: z.infer<typeof createOnBehalfSchema>) {
    return this.desk.createOnBehalf(ctx, body);
  }

  @Get('requests/:id')
  @Perms(P.SERVICEDESK_MANAGE)
  get(@Param('id') id: string) {
    return this.desk.get(id);
  }

  @Post('requests/:id/reply')
  @Perms(P.SERVICEDESK_MANAGE)
  @ApiZodBody(replySchema)
  reply(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(replySchema)) body: z.infer<typeof replySchema>) {
    return this.desk.reply(ctx, id, body);
  }

  @Patch('requests/:id')
  @Perms(P.SERVICEDESK_MANAGE)
  @ApiZodBody(updateServiceRequestSchema)
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateServiceRequestSchema)) body: z.infer<typeof updateServiceRequestSchema>) {
    return this.desk.update(ctx, id, body);
  }

  // ── signatures ────────────────────────────────────────────────────────────
  @Get('signatures')
  @Perms(P.SERVICEDESK_MANAGE)
  listSignatures(@Query(new ZodPipe(signaturesQuery)) q: z.infer<typeof signaturesQuery>) {
    return this.signatures.list(q);
  }

  @Post('signatures')
  @Perms(P.SERVICEDESK_MANAGE)
  @ApiZodBody(createSignatureRequestSchema)
  createSignature(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createSignatureRequestSchema)) body: z.infer<typeof createSignatureRequestSchema>) {
    return this.signatures.create(ctx, body);
  }

  @Post('signatures/:id/cancel')
  @Perms(P.SERVICEDESK_MANAGE)
  @ApiZodBody(cancelSignatureSchema)
  cancelSignature(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(cancelSignatureSchema)) body: z.infer<typeof cancelSignatureSchema>) {
    return this.signatures.cancel(ctx, id, body.reason);
  }
}
