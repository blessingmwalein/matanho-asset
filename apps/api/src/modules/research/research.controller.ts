import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Ctx, type RequestContext } from '../../common/auth/request-context';
import { Perms } from '../../common/auth/decorators';
import { ApiListQuery, ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import {
  addNoteSchema,
  coverageQuerySchema,
  createIcPackSchema,
  decideIcPackSchema,
  icPackListQuerySchema,
  importFilingSchema,
  priceHistoryQuerySchema,
  saveInvestmentCaseSchema,
  saveValuationModelSchema,
  updateIcPackSchema,
  type AddNoteInput,
  type CoverageQuery,
  type CreateIcPackInput,
  type DecideIcPackInput,
  type IcPackListQuery,
  type ImportFilingInput,
  type PriceHistoryQuery,
  type SaveInvestmentCaseInput,
  type SaveValuationModelInput,
  type UpdateIcPackInput,
} from './research.dto';
import { ResearchService } from './research.service';

/**
 * Research & IC: issuer coverage, editable analyst valuation models, imported filings with extracted public facts,
 * the analyst journal (working notes / catalysts / risks / read-through), and controlled Investment Committee packs.
 * Issuer universe, prices and sector come from `Security`; everything an analyst writes is real and persisted. There
 * is no external market/filing connector yet (see QC issue NX-013): "Import filing" records what a person enters.
 */
@ApiTags('Research & IC')
@Controller('research')
export class ResearchController {
  constructor(private readonly svc: ResearchService) {}

  @Get('summary')
  @Perms(P.RESEARCH_READ)
  summary() {
    return this.svc.summary();
  }

  @Get('coverage')
  @Perms(P.RESEARCH_READ)
  coverage(@Query(new ZodPipe(coverageQuerySchema)) q: CoverageQuery) {
    return this.svc.coverage(q);
  }

  @Get('issuers/:id')
  @Perms(P.RESEARCH_READ)
  issuer(@Param('id') id: string) {
    return this.svc.issuerWorkspace(id);
  }

  @Get('issuers/:id/price-history')
  @Perms(P.RESEARCH_READ)
  priceHistory(@Param('id') id: string, @Query(new ZodPipe(priceHistoryQuerySchema)) q: PriceHistoryQuery) {
    return this.svc.priceHistory(id, q.days ?? 90);
  }

  @Put('issuers/:id/valuation-model')
  @Perms(P.RESEARCH_MANAGE)
  @ApiZodBody(saveValuationModelSchema)
  saveValuationModel(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(saveValuationModelSchema)) body: SaveValuationModelInput) {
    return this.svc.saveValuationModel(ctx, id, body);
  }

  @Put('issuers/:id/investment-case')
  @Perms(P.RESEARCH_MANAGE)
  @ApiZodBody(saveInvestmentCaseSchema)
  saveInvestmentCase(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(saveInvestmentCaseSchema)) body: SaveInvestmentCaseInput) {
    return this.svc.saveInvestmentCase(ctx, id, body);
  }

  @Post('issuers/:id/filings')
  @Perms(P.RESEARCH_MANAGE)
  @ApiZodBody(importFilingSchema)
  importFiling(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(importFilingSchema)) body: ImportFilingInput) {
    return this.svc.importFiling(ctx, id, body);
  }

  @Post('issuers/:id/notes')
  @Perms(P.RESEARCH_MANAGE)
  @ApiZodBody(addNoteSchema)
  addNote(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(addNoteSchema)) body: AddNoteInput) {
    return this.svc.addNote(ctx, id, body);
  }

  @Get('ic-packs')
  @Perms(P.RESEARCH_READ)
  @ApiListQuery()
  listIcPacks(@Query(new ZodPipe(icPackListQuerySchema)) q: IcPackListQuery) {
    return this.svc.listIcPacks(q);
  }

  @Get('ic-packs/:id')
  @Perms(P.RESEARCH_READ)
  getIcPack(@Param('id') id: string) {
    return this.svc.getIcPack(id);
  }

  @Post('ic-packs')
  @Perms(P.RESEARCH_MANAGE)
  @ApiZodBody(createIcPackSchema)
  createIcPack(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createIcPackSchema)) body: CreateIcPackInput) {
    return this.svc.createIcPack(ctx, body);
  }

  @Put('ic-packs/:id')
  @Perms(P.RESEARCH_MANAGE)
  @ApiZodBody(updateIcPackSchema)
  updateIcPack(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateIcPackSchema)) body: UpdateIcPackInput) {
    return this.svc.updateIcPack(ctx, id, body);
  }

  @Post('ic-packs/:id/submit')
  @Perms(P.RESEARCH_MANAGE)
  submitIcPack(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.submitIcPack(ctx, id);
  }

  @Post('ic-packs/:id/approve')
  @Perms(P.RESEARCH_APPROVE)
  @ApiZodBody(decideIcPackSchema)
  approveIcPack(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(decideIcPackSchema)) body: DecideIcPackInput) {
    return this.svc.decideIcPack(ctx, id, true, body);
  }

  @Post('ic-packs/:id/reject')
  @Perms(P.RESEARCH_APPROVE)
  @ApiZodBody(decideIcPackSchema)
  rejectIcPack(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(decideIcPackSchema)) body: DecideIcPackInput) {
    return this.svc.decideIcPack(ctx, id, false, body);
  }

  @Post('ic-packs/:id/publish')
  @Perms(P.RESEARCH_MANAGE)
  publishIcPack(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.publishIcPack(ctx, id);
  }
}
