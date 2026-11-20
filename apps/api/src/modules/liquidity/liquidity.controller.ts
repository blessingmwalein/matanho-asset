import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { FORECAST_SCENARIOS, P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { ZodPipe } from '../../common/zod/zod.pipe';
import { LiquidityService } from './liquidity.service';

const horizonQuery = z.object({
  days: z.coerce.number().int().min(1).max(400).default(90),
  scenario: z.enum(FORECAST_SCENARIOS).default('BASE'),
  step: z.coerce.number().int().min(0).max(90).default(1),
});

@ApiTags('Liquidity')
@Controller('liquidity')
export class LiquidityController {
  constructor(private readonly svc: LiquidityService) {}

  /** The dated cumulative liquidity curve with cover30 / coverHorizon (the same engine the limit book, risk page and private markets use). */
  @Get('horizon')
  @Perms(P.PORTFOLIOS_READ)
  horizon(@Query(new ZodPipe(horizonQuery)) q: z.infer<typeof horizonQuery>) {
    return this.svc.horizon(q.days, q.scenario, { step: q.step });
  }
}
