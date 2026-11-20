import { Module } from '@nestjs/common';
import { PrivateMarketsController } from './private-markets.controller';
import { PrivateMarketsService } from './private-markets.service';

/** Firm-managed private-market records: new investments (house account), forecast items and funding-plan sources. */
@Module({ controllers: [PrivateMarketsController], providers: [PrivateMarketsService], exports: [PrivateMarketsService] })
export class PrivateMarketsModule {}
