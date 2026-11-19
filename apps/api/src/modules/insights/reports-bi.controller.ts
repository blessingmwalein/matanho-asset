import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { ReportsBiInsightsService } from './reports-bi.service';

@ApiTags('Insights')
@Controller('insights/reports-bi')
export class ReportsBiInsightsController {
  constructor(private readonly svc: ReportsBiInsightsService) {}

  /** Report library (documents that are reports, statements and notices) with publication-control signals. Filtering is done in the page. */
  @Get()
  @Perms(P.REPORTS_READ)
  library() {
    return this.svc.library();
  }
}
