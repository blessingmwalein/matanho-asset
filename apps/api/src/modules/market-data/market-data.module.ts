import { Global, Module } from '@nestjs/common';
import { AfricanFinancialsRunner } from './african-financials-runner.service';
import { MarketDataController } from './market-data.controller';
import { MarketDataService } from './market-data.service';
import { PriceService } from './price.service';

/** Daily price history, CSV import and revaluation. Global so insights (candles, VaR) and stress read prices through `PriceService`. */
@Global()
@Module({ controllers: [MarketDataController], providers: [PriceService, MarketDataService, AfricanFinancialsRunner], exports: [PriceService, MarketDataService] })
export class MarketDataModule {}
