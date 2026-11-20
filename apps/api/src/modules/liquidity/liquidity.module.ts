import { Global, Module } from '@nestjs/common';
import { LiquidityController } from './liquidity.controller';
import { LiquidityService } from './liquidity.service';

/** The single source of truth for firm liquidity (cover, forward curve). Global so the limit engine and the insights pages can inject it. */
@Global()
@Module({ controllers: [LiquidityController], providers: [LiquidityService], exports: [LiquidityService] })
export class LiquidityModule {}
