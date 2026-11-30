import { Module } from '@nestjs/common';
import { PortfoliosModule } from '../portfolios/portfolios.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PreTradeService } from './pre-trade.service';
import { TicketMarketService } from './ticket-market.service';

/** Orders with maker-checker approval and manual fills. Posts fills through TransactionsService (PortfoliosModule). */
@Module({
  imports: [PortfoliosModule],
  controllers: [OrdersController],
  providers: [OrdersService, PreTradeService, TicketMarketService],
  exports: [OrdersService, PreTradeService],
})
export class OrdersModule {}
