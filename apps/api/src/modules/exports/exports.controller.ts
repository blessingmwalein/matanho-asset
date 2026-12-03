import { Controller, Get, Logger, Param, Query, Res } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { EXPORT_FORMATS, exportFormatQuerySchema } from '@nexus/shared';
import { Authenticated } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ZodPipe } from '../../common/zod/zod.pipe';
import { ExportsService } from './exports.service';

const formatPipe = new ZodPipe(exportFormatQuerySchema);

/**
 * `GET /exports/datasets` lists what the caller may export. `GET /exports/:dataset?format=csv|xlsx|pdf&<filters>` returns the FULL
 * filtered result as a file. Access is the dataset's own read permission, checked by the service (these routes carry `@Authenticated()`
 * because the permission depends on the dataset). The route writes the response itself (streamed), so errors raised before the first
 * byte are the usual JSON errors; one raised after it can only cut the download.
 */
@ApiTags('Exports')
@Controller('exports')
export class ExportsController {
  private readonly log = new Logger('Exports');
  constructor(private readonly svc: ExportsService) {}

  @Get('datasets')
  @Authenticated()
  datasets(@Ctx() ctx: RequestContext) {
    return this.svc.list(ctx);
  }

  @Get(':dataset')
  @Authenticated()
  @ApiQuery({ name: 'format', required: false, enum: EXPORT_FORMATS })
  async download(@Ctx() ctx: RequestContext, @Param('dataset') dataset: string, @Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const { format } = formatPipe.transform(query);
    try {
      await this.svc.export(ctx, dataset, format, query, res);
    } catch (e) {
      if (!res.headersSent) throw e;
      // part of the file is already on the wire: end the connection abnormally so the client sees a failed download, never a file that looks complete
      this.log.error(`${dataset} ${format} export failed after it had started for ${ctx.email}: ${(e as Error).message}`);
      res.destroy(e as Error);
    }
  }
}
