import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { P, corporateActionSchema, createTaskSchema, failSettlementSchema, instructSettlementSchema, updateTaskSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { CorporateActionListQuery, CorporateActionsService, corporateActionListSchema } from './corporate-actions.service';
import { SettlementListQuery, SettlementsService, settlementListSchema } from './settlements.service';
import { TaskListQuery, TasksService, taskListSchema } from './tasks.service';

const blockSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(300) });

/** Operations: tasks (manual and generated), settlements, corporate actions. Reads need `operations.read`, every change `operations.manage`. */
@ApiTags('Operations')
@Controller('operations')
export class OperationsController {
  constructor(
    private readonly tasks: TasksService,
    private readonly settlements: SettlementsService,
    private readonly actions: CorporateActionsService,
  ) {}

  /** Active staff who can own a task. */
  @Get('owners')
  @Perms(P.OPERATIONS_READ)
  owners() {
    return this.tasks.owners();
  }

  // ── tasks ───────────────────────────────────────────────────────────────────
  @Get('tasks')
  @Perms(P.OPERATIONS_READ)
  @ApiQuery({ name: 'status', required: false, description: 'One status or a comma separated list' })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'ownerId', required: false, description: 'A user id, "me" or "none"' })
  @ApiQuery({ name: 'q', required: false })
  listTasks(@Ctx() ctx: RequestContext, @Query(new ZodPipe(taskListSchema)) q: TaskListQuery) {
    return this.tasks.list(ctx, q);
  }

  /** Re-evaluate every condition now (the list does this at most once a minute on its own). Declared before `:id`. */
  @Post('tasks/sync')
  @Perms(P.OPERATIONS_MANAGE)
  syncTasks(@Ctx() ctx: RequestContext) {
    return this.tasks.sync(ctx);
  }

  @Post('tasks')
  @Perms(P.OPERATIONS_MANAGE)
  @ApiZodBody(createTaskSchema)
  createTask(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createTaskSchema)) body: z.infer<typeof createTaskSchema>) {
    return this.tasks.create(ctx, body);
  }

  @Get('tasks/:id')
  @Perms(P.OPERATIONS_READ)
  getTask(@Param('id') id: string) {
    return this.tasks.get(id);
  }

  @Patch('tasks/:id')
  @Perms(P.OPERATIONS_MANAGE)
  @ApiZodBody(updateTaskSchema)
  updateTask(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateTaskSchema)) body: z.infer<typeof updateTaskSchema>) {
    return this.tasks.update(ctx, id, body);
  }

  @Post('tasks/:id/start')
  @Perms(P.OPERATIONS_MANAGE)
  startTask(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.tasks.start(ctx, id);
  }

  @Post('tasks/:id/block')
  @Perms(P.OPERATIONS_MANAGE)
  @ApiZodBody(blockSchema)
  blockTask(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(blockSchema)) body: z.infer<typeof blockSchema>) {
    return this.tasks.block(ctx, id, body.reason);
  }

  /** 409 while the task it depends on is not DONE. */
  @Post('tasks/:id/complete')
  @Perms(P.OPERATIONS_MANAGE)
  completeTask(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.tasks.complete(ctx, id);
  }

  @Post('tasks/:id/cancel')
  @Perms(P.OPERATIONS_MANAGE)
  cancelTask(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.tasks.cancel(ctx, id);
  }

  // ── settlements ─────────────────────────────────────────────────────────────
  @Get('settlements')
  @Perms(P.OPERATIONS_READ)
  @ApiQuery({ name: 'status', required: false, description: 'One status or a comma separated list' })
  listSettlements(@Query(new ZodPipe(settlementListSchema)) q: SettlementListQuery) {
    return this.settlements.list(q);
  }

  @Post('settlements/:id/instruct')
  @Perms(P.OPERATIONS_MANAGE)
  @ApiZodBody(instructSettlementSchema)
  instruct(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(instructSettlementSchema)) body: z.infer<typeof instructSettlementSchema>) {
    return this.settlements.instruct(ctx, id, body.counterparty);
  }

  @Post('settlements/:id/settle')
  @Perms(P.OPERATIONS_MANAGE)
  settle(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.settlements.settle(ctx, id);
  }

  @Post('settlements/:id/fail')
  @Perms(P.OPERATIONS_MANAGE)
  @ApiZodBody(failSettlementSchema)
  failSettlement(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(failSettlementSchema)) body: z.infer<typeof failSettlementSchema>) {
    return this.settlements.fail(ctx, id, body.reason);
  }

  // ── corporate actions ───────────────────────────────────────────────────────
  @Get('corporate-actions')
  @Perms(P.OPERATIONS_READ)
  listActions(@Query(new ZodPipe(corporateActionListSchema)) q: CorporateActionListQuery) {
    return this.actions.list(q);
  }

  @Get('corporate-actions/:id')
  @Perms(P.OPERATIONS_READ)
  getAction(@Param('id') id: string) {
    return this.actions.get(id);
  }

  /** A dividend computes its entitlements from current holdings (stated in the response `basis`). */
  @Post('corporate-actions')
  @Perms(P.OPERATIONS_MANAGE)
  @ApiZodBody(corporateActionSchema)
  createAction(@Ctx() ctx: RequestContext, @Body(new ZodPipe(corporateActionSchema)) body: z.infer<typeof corporateActionSchema>) {
    return this.actions.create(ctx, body);
  }

  /** Dividends only, from the payment date: posts a DIVIDEND cash transaction per entitled portfolio in one database transaction. */
  @Post('corporate-actions/:id/process')
  @Perms(P.OPERATIONS_MANAGE)
  processAction(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.actions.process(ctx, id);
  }

  @Post('corporate-actions/:id/cancel')
  @Perms(P.OPERATIONS_MANAGE)
  cancelAction(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.actions.cancel(ctx, id);
  }
}
