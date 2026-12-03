import { Global, Module } from '@nestjs/common';
import { MarketDataController } from './market-data.controller';
import { MarketDataService } from './market-data.service';
import { MarketSourceRunner } from './market-source-runner.service';
import { MarketSyncService } from './market-sync.service';
import { PriceService } from './price.service';

/** Daily price history, CSV import, the source adapters with their scheduled run, and revaluation. Global so insights (candles, VaR) and stress read prices through `PriceService`. */
@Global()
@Module({ controllers: [MarketDataController], providers: [PriceService, MarketDataService, MarketSyncService, MarketSourceRunner], exports: [PriceService, MarketDataService, MarketSyncService] })
export class MarketDataModule {}
