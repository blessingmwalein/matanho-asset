import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { P, runStressSchema, saveStressScenarioSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { StressService } from './stress.service';

const runsQuery = z.object({ portfolioId: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(20) });

/** Shared stress scenarios and stored stress runs. Reading needs `portfolios.read`; saving, deleting and running needs `risk.manage`. */
@ApiTags('Stress')
@Controller('stress')
export class StressController {
  constructor(private readonly svc: StressService) {}

  @Get('scenarios')
  @Perms(P.PORTFOLIOS_READ)
  scenarios() {
    return this.svc.listScenarios();
  }

  @Post('scenarios')
  @Perms(P.RISK_MANAGE)
  @ApiZodBody(saveStressScenarioSchema)
  save(@Ctx() ctx: RequestContext, @Body(new ZodPipe(saveStressScenarioSchema)) body: z.infer<typeof saveStressScenarioSchema>) {
    return this.svc.saveScenario(ctx, body);
  }

  @Delete('scenarios/:id')
  @Perms(P.RISK_MANAGE)
  remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.deleteScenario(ctx, id);
  }

  /** Compute a stress on real holdings (whole book, or one portfolio) and store the run with its inputs and results. */
  @Post('run')
  @Perms(P.RISK_MANAGE)
  @ApiZodBody(runStressSchema)
  run(@Ctx() ctx: RequestContext, @Body(new ZodPipe(runStressSchema)) body: z.infer<typeof runStressSchema>) {
    return this.svc.run(ctx, body);
  }

  @Get('runs')
  @Perms(P.PORTFOLIOS_READ)
  runs(@Query(new ZodPipe(runsQuery)) q: z.infer<typeof runsQuery>) {
    return this.svc.listRuns(q);
  }
}
