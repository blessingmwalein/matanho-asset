import { Global, Module } from '@nestjs/common';
import { LimitEngine } from './limit-engine.service';
import { LimitsController } from './limits.controller';
import { LimitsService } from './limits.service';

/** Mandate and house limit book: versioned limits with maker-checker, live evaluation, pre-trade checks. Global so insights and orders can use the engine. */
@Global()
@Module({ controllers: [LimitsController], providers: [LimitsService, LimitEngine], exports: [LimitsService, LimitEngine] })
export class LimitsModule {}
