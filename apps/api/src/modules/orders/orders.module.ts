import { Module } from '@nestjs/common';
import { PortfoliosModule } from '../portfolios/portfolios.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

/** Orders with maker-checker approval and manual fills. Posts fills through TransactionsService (PortfoliosModule). */
@Module({
  imports: [PortfoliosModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
