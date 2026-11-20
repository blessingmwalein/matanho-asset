import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { P, closeCaseSchema, createCaseSchema, updateCaseSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { CaseListQuery, CasesService, caseListSchema } from './cases.service';

/** Compliance cases. Reads need `cases.read`; opening, updating and closing need `cases.manage`. */
@ApiTags('Cases')
@Controller('cases')
export class CasesController {
  constructor(private readonly svc: CasesService) {}

  @Get()
  @Perms(P.CASES_READ)
  @ApiQuery({ name: 'status', required: false, description: 'One status or a comma separated list' })
  @ApiQuery({ name: 'severity', required: false })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'ownerId', required: false, description: 'A user id, "me" or "none"' })
  list(@Ctx() ctx: RequestContext, @Query(new ZodPipe(caseListSchema)) q: CaseListQuery) {
    return this.svc.list(ctx, q);
  }

  /** Active staff who can own a case. Declared before `:id`. */
  @Get('owners')
  @Perms(P.CASES_READ)
  owners() {
    return this.svc.owners();
  }

  /** Re-evaluate the auto-open conditions now (the list does this at most once a minute on its own). */
  @Post('sync')
  @Perms(P.CASES_MANAGE)
  sync(@Ctx() ctx: RequestContext) {
    return this.svc.sync(ctx);
  }

  @Get(':id')
  @Perms(P.CASES_READ)
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post()
  @Perms(P.CASES_MANAGE)
  @ApiZodBody(createCaseSchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createCaseSchema)) body: z.infer<typeof createCaseSchema>) {
    return this.svc.create(ctx, body);
  }

  @Patch(':id')
  @Perms(P.CASES_MANAGE)
  @ApiZodBody(updateCaseSchema)
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateCaseSchema)) body: z.infer<typeof updateCaseSchema>) {
    return this.svc.update(ctx, id, body);
  }

  @Post(':id/close')
  @Perms(P.CASES_MANAGE)
  @ApiZodBody(closeCaseSchema)
  close(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(closeCaseSchema)) body: z.infer<typeof closeCaseSchema>) {
    return this.svc.close(ctx, id, body.resolution);
  }
}
