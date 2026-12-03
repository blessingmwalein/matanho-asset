import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  addItemNoteSchema,
  confirmResolutionSchema,
  listQuerySchema,
  P,
  proposeResolutionSchema,
  RECON_ITEM_KINDS,
  RECON_STATUSES,
  rejectResolutionSchema,
  resolveExceptionSchema,
  runReconciliationSchema,
} from '@nexus/shared';
import { AnyPerm, Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiListQuery, ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { ReconciliationEngine } from './reconciliation.engine';
import { ReconciliationService, type ItemListQuery } from './reconciliation.service';

const queryCounterpartySchema = z.object({ message: z.string().trim().min(5, 'Write the question for the counterparty (at least 5 characters)').max(1000) });

export const itemListSchema = listQuerySchema.extend({
  bucket: z.enum(['open', 'action', 'waiting', 'resolved', 'matched']).optional(),
  status: z.enum(RECON_STATUSES).optional(),
  kind: z.enum(RECON_ITEM_KINDS).optional(),
  portfolioId: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  includeSuperseded: z.enum(['true', 'false']).optional(),
  /** only the items linked to the fills of one order (order id or ORD- reference), orphans included */
  orderId: z.string().trim().min(1).max(64).optional(),
  orderRef: z.string().trim().min(1).max(64).optional(),
});

@ApiTags('Reconciliation')
@Controller('reconciliation')
export class ReconciliationController {
  constructor(
    private readonly svc: ReconciliationService,
    private readonly engine: ReconciliationEngine,
  ) {}

  @Get('summary')
  @Perms(P.RECON_READ)
  summary() {
    return this.svc.summary();
  }

  /** Custodian feeds: latest submission and how many current records still wait for matching. */
  @Get('source-health')
  @Perms(P.RECON_READ)
  sourceHealth() {
    return this.svc.sourceHealth();
  }

  @Get('items')
  @Perms(P.RECON_READ)
  @ApiListQuery()
  items(@Query(new ZodPipe(itemListSchema)) q: z.infer<typeof itemListSchema>) {
    return this.svc.list(q as ItemListQuery);
  }

  @Get('items/:id')
  @Perms(P.RECON_READ)
  item(@Param('id') id: string) {
    return this.svc.detail(id);
  }

  /** Post-trade reconciliation of one order (id or ORD- reference): per fill the broker reference and the custodian match state. Visible to anyone who can read orders or reconciliation. */
  @Get('orders/:orderId/post-trade')
  @AnyPerm(P.RECON_READ, P.ORDERS_READ)
  orderPostTrade(@Param('orderId') orderId: string) {
    return this.svc.orderPostTrade(orderId);
  }

  /** Idempotent matching run over every current custodian record that is not yet reconciled or is unresolved. */
  @Post('run')
  @Perms(P.RECON_RUN)
  @ApiZodBody(runReconciliationSchema)
  run(@Ctx() ctx: RequestContext, @Body(new ZodPipe(runReconciliationSchema)) body: z.infer<typeof runReconciliationSchema>) {
    return this.engine.run(ctx, body.businessDate);
  }

  @Post('exceptions/:id/resolve')
  @Perms(P.RECON_RESOLVE)
  @ApiZodBody(resolveExceptionSchema)
  resolve(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(resolveExceptionSchema)) body: z.infer<typeof resolveExceptionSchema>) {
    return this.svc.resolveException(ctx, id, body.note);
  }

  /**
   * Maker step: propose how a break is resolved (code, note, posted-evidence reference). The break stays open until a different user with
   * reconciliation.resolve confirms it. Cash and holdings breaks can be closed no other way.
   */
  @Post('exceptions/:id/propose-resolution')
  @AnyPerm(P.RECON_RESOLVE, P.RECON_RUN)
  @ApiZodBody(proposeResolutionSchema)
  propose(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(proposeResolutionSchema)) body: z.infer<typeof proposeResolutionSchema>) {
    return this.svc.proposeResolution(ctx, id, body);
  }

  /** Checker step: a different user confirms the proposal, which closes the exception (403 when the confirmer is the proposer). */
  @Post('exceptions/:id/confirm-resolution')
  @Perms(P.RECON_RESOLVE)
  @ApiZodBody(confirmResolutionSchema)
  confirm(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(confirmResolutionSchema)) body: z.infer<typeof confirmResolutionSchema>) {
    return this.svc.confirmResolution(ctx, id, body.note);
  }

  /** Withdraw a proposal (with a reason) so the break stays open and a different resolution can be proposed. */
  @Post('exceptions/:id/reject-resolution')
  @Perms(P.RECON_RESOLVE)
  @ApiZodBody(rejectResolutionSchema)
  rejectResolution(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(rejectResolutionSchema)) body: z.infer<typeof rejectResolutionSchema>) {
    return this.svc.rejectResolution(ctx, id, body.reason);
  }

  /** Raises a question with the custodian that holds the account: a notification to that organisation plus an audit event. */
  @Post('items/:id/query-counterparty')
  @Perms(P.RECON_RESOLVE)
  @ApiZodBody(queryCounterpartySchema)
  queryCounterparty(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(queryCounterpartySchema)) body: z.infer<typeof queryCounterpartySchema>) {
    return this.svc.queryCounterparty(ctx, id, body.message);
  }

  @Post('items/:id/notes')
  @Perms(P.RECON_RESOLVE)
  @ApiZodBody(addItemNoteSchema)
  note(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(addItemNoteSchema)) body: z.infer<typeof addItemNoteSchema>) {
    return this.svc.addNote(ctx, id, body.note);
  }
}
