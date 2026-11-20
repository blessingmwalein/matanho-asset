import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { P, reportScheduleSchema, updateReportScheduleSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { SchedulesService } from './schedules.service';

/** Report schedules: recurring draft reports, produced by the in-process scheduler or on demand. Email delivery is not built. */
@ApiTags('Schedules')
@Controller('schedules')
export class SchedulesController {
  constructor(private readonly svc: SchedulesService) {}

  @Get()
  @Perms(P.SCHEDULES_MANAGE)
  list() {
    return this.svc.list();
  }

  /** Reports that can be scheduled. Declared before `:id`. */
  @Get('kinds')
  @Perms(P.SCHEDULES_MANAGE)
  kinds() {
    return this.svc.kinds();
  }

  @Post()
  @Perms(P.SCHEDULES_MANAGE)
  @ApiZodBody(reportScheduleSchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(reportScheduleSchema)) body: z.infer<typeof reportScheduleSchema>) {
    return this.svc.create(ctx, body);
  }

  @Patch(':id')
  @Perms(P.SCHEDULES_MANAGE)
  @ApiZodBody(updateReportScheduleSchema)
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateReportScheduleSchema)) body: z.infer<typeof updateReportScheduleSchema>) {
    return this.svc.update(ctx, id, body);
  }

  @Delete(':id')
  @Perms(P.SCHEDULES_MANAGE)
  remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.remove(ctx, id);
  }

  @Post(':id/run-now')
  @Perms(P.SCHEDULES_MANAGE)
  runNow(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.runNow(ctx, id);
  }

  @Get(':id/runs')
  @Perms(P.SCHEDULES_MANAGE)
  runs(@Param('id') id: string) {
    return this.svc.runs(id);
  }
}
