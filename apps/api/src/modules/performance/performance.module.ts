import { Global, Module } from '@nestjs/common';
import { BenchmarksService } from './benchmarks.service';
import { LocksService } from './locks.service';
import { PerformanceController } from './performance.controller';
import { PerformanceEngine } from './performance.engine';

/**
 * Performance book of record: time-weighted returns, benchmarks, Brinson attribution and the maker-checker official-return lock.
 * Global so the Performance insights page reads the same engine the lock uses.
 */
@Global()
@Module({ controllers: [PerformanceController], providers: [PerformanceEngine, BenchmarksService, LocksService], exports: [PerformanceEngine, LocksService, BenchmarksService] })
export class PerformanceModule {}
