import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { AccessInsightsService } from './access.service';

@ApiTags('Insights')
@Controller('insights/access')
export class AccessInsightsController {
  constructor(protected readonly svc: AccessInsightsService) {}

  /** RBAC & Controls: capability catalogue, locked permissions, a live segregation-of-duties scan and the controls the API really enforces. */
  @Get()
  @Perms(P.ADMIN_ROLES)
  access() {
    return this.svc.access();
  }
}
