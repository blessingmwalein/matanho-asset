import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LOCK_STATUSES, P, assignBenchmarkSchema, benchmarkIndexImportSchema, benchmarkSchema, lockDecisionSchema, prepareLockSchema, rejectLockSchema } from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { BENCHMARK_INDEX_CSV_TEMPLATE, BenchmarksService } from './benchmarks.service';
import { LocksService } from './locks.service';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');
const lockListQuery = z.object({ portfolioId: z.string().optional(), status: z.enum(LOCK_STATUSES).optional() });
const previewQuery = z.object({ portfolioId: z.string().min(1), periodStart: isoDate, periodEnd: isoDate });

/**
 * Performance book of record: benchmarks (weights + index levels), benchmark assignment and the official-return lock.
 * Reading needs `portfolios.read`; preparing / maintaining needs `performance.lock`; deciding a lock needs `performance.approve`.
 */
@ApiTags('Performance')
@Controller('performance')
export class PerformanceController {
  constructor(
    private readonly benchmarks: BenchmarksService,
    private readonly locks: LocksService,
  ) {}

  // ── benchmarks ──
  @Get('benchmarks')
  @Perms(P.PORTFOLIOS_READ)
  listBenchmarks() {
    return this.benchmarks.list();
  }

  @Post('benchmarks')
  @Perms(P.PERFORMANCE_LOCK)
  @ApiZodBody(benchmarkSchema)
  createBenchmark(@Ctx() ctx: RequestContext, @Body(new ZodPipe(benchmarkSchema)) body: z.infer<typeof benchmarkSchema>) {
    return this.benchmarks.create(ctx, body);
  }

  /** CSV header and an example row (the import dialog offers it as a download). */
  @Get('benchmarks/index-template')
  @Perms(P.PORTFOLIOS_READ)
  indexTemplate() {
    return { filename: 'benchmark-index-template.csv', csv: BENCHMARK_INDEX_CSV_TEMPLATE };
  }

  /** Validate and upsert index levels. `dryRun: true` reports what would happen and writes nothing. */
  @Post('benchmarks/index-import')
  @Perms(P.PERFORMANCE_LOCK)
  @ApiZodBody(benchmarkIndexImportSchema)
  importIndex(@Ctx() ctx: RequestContext, @Body(new ZodPipe(benchmarkIndexImportSchema)) body: z.infer<typeof benchmarkIndexImportSchema>) {
    return this.benchmarks.importIndex(ctx, body);
  }

  @Put('portfolios/:id/benchmark')
  @Perms(P.PERFORMANCE_LOCK)
  @ApiZodBody(assignBenchmarkSchema)
  assign(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(assignBenchmarkSchema)) body: z.infer<typeof assignBenchmarkSchema>) {
    return this.benchmarks.assign(ctx, id, body.benchmarkId);
  }

  // ── official-return locks ──
  /** Computed figures and governance checks for a candidate period (nothing is stored). */
  @Get('locks/preview')
  @Perms(P.PERFORMANCE_LOCK)
  @ApiQuery({ name: 'portfolioId', required: true })
  @ApiQuery({ name: 'periodStart', required: true })
  @ApiQuery({ name: 'periodEnd', required: true })
  preview(@Query(new ZodPipe(previewQuery)) q: z.infer<typeof previewQuery>) {
    return this.locks.preview(q.portfolioId, q.periodStart, q.periodEnd);
  }

  @Get('locks')
  @Perms(P.PORTFOLIOS_READ)
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: LOCK_STATUSES })
  listLocks(@Query(new ZodPipe(lockListQuery)) q: z.infer<typeof lockListQuery>) {
    return this.locks.list(q);
  }

  /** Prepare an official return: computes and stores the figures and checks, then waits for an independent approver. */
  @Post('locks')
  @Perms(P.PERFORMANCE_LOCK)
  @ApiZodBody(prepareLockSchema)
  prepare(@Ctx() ctx: RequestContext, @Body(new ZodPipe(prepareLockSchema)) body: z.infer<typeof prepareLockSchema>) {
    return this.locks.prepare(ctx, body);
  }

  @Post('locks/:id/approve')
  @Perms(P.PERFORMANCE_APPROVE)
  @ApiZodBody(lockDecisionSchema)
  approve(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(lockDecisionSchema)) body: z.infer<typeof lockDecisionSchema>) {
    return this.locks.approve(ctx, id, body.note);
  }

  @Post('locks/:id/reject')
  @Perms(P.PERFORMANCE_APPROVE)
  @ApiZodBody(rejectLockSchema)
  reject(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(rejectLockSchema)) body: z.infer<typeof rejectLockSchema>) {
    return this.locks.reject(ctx, id, body.reason);
  }
}
