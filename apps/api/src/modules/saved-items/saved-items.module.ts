import { Global, Module } from '@nestjs/common';
import { SavedItemsController } from './saved-items.controller';
import { SavedItemsService } from './saved-items.service';

/** Per-user saved views/scenarios and price alerts. Global so market-data can evaluate alerts after a price import. */
@Global()
@Module({ controllers: [SavedItemsController], providers: [SavedItemsService], exports: [SavedItemsService] })
export class SavedItemsModule {}
