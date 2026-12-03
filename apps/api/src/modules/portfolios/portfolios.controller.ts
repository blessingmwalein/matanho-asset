import { Body, ConflictException, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import {
  P,
  createHoldingSchema,
  createPortfolioSchema,
  createSecuritySchema,
  recordTransactionSchema,
  updateHoldingSchema,
  updatePortfolioSchema,
} from '@nexus/shared';
import { AnyPerm, Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiListQuery, ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { HoldingListQuery, HoldingsService, holdingListSchema } from './holdings.service';
import { PortfolioListQuery, PortfoliosService, SecurityCountsQuery, SecurityListQuery, portfolioListSchema, securityCountsSchema, securityListSchema } from './portfolios.service';
import { TransactionListQuery, TransactionsService, transactionListSchema } from './transactions.service';

@ApiTags('Portfolios')
@Controller('portfolios')
export class PortfoliosController {
  constructor(private readonly svc: PortfoliosService) {}

  @Get()
  @Perms(P.PORTFOLIOS_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'investorId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'type', required: false })
  list(@Query(new ZodPipe(portfolioListSchema)) q: PortfolioListQuery) {
    return this.svc.list(q);
  }

  /** Slim list for pickers (declared before `:id`). */
  @Get('options')
  @AnyPerm(P.PORTFOLIOS_READ, P.TRANSACTIONS_READ)
  options() {
    return this.svc.options();
  }

  @Get(':id')
  @Perms(P.PORTFOLIOS_READ)
  detail(@Param('id') id: string) {
    return this.svc.detail(id);
  }

  @Post()
  @Perms(P.PORTFOLIOS_MANAGE)
  @ApiZodBody(createPortfolioSchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createPortfolioSchema)) body: z.infer<typeof createPortfolioSchema>) {
    return this.svc.create(ctx, body);
  }

  @Patch(':id')
  @Perms(P.PORTFOLIOS_MANAGE)
  @ApiZodBody(updatePortfolioSchema)
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updatePortfolioSchema)) body: z.infer<typeof updatePortfolioSchema>) {
    return this.svc.update(ctx, id, body);
  }
}

@ApiTags('Securities')
@Controller('securities')
export class SecuritiesController {
  constructor(private readonly svc: PortfoliosService) {}

  @Get()
  @AnyPerm(P.PORTFOLIOS_READ, P.TRANSACTIONS_READ)
  @ApiQuery({ name: 'q', required: false, description: 'Ticker, name or ISIN' })
  @ApiQuery({ name: 'assetClass', required: false })
  @ApiQuery({ name: 'exchange', required: false, enum: ['ZSE', 'VFEX', 'local', 'other', 'all'], description: 'Omitted = all exchanges, ZSE and VFEX equities first' })
  @ApiQuery({ name: 'tradable', required: false, description: 'true leaves out cash lines' })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'offset', required: false })
  list(@Query(new ZodPipe(securityListSchema)) q: SecurityListQuery) {
    return this.svc.listSecurities(q);
  }

  /** Active securities per exchange group for the same search (`{ ZSE, VFEX, local, other, total }`); declared before nothing that clashes (no `:id` route). */
  @Get('counts')
  @AnyPerm(P.PORTFOLIOS_READ, P.TRANSACTIONS_READ)
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'assetClass', required: false })
  @ApiQuery({ name: 'tradable', required: false })
  counts(@Query(new ZodPipe(securityCountsSchema)) q: SecurityCountsQuery) {
    return this.svc.securityCounts(q);
  }

  @Post()
  @AnyPerm(P.HOLDINGS_MANAGE, P.TRANSACTIONS_RECORD, P.PORTFOLIOS_MANAGE)
  @ApiZodBody(createSecuritySchema)
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createSecuritySchema)) body: z.infer<typeof createSecuritySchema>) {
    return this.svc.createSecurity(ctx, body);
  }
}

@ApiTags('Holdings')
@Controller()
export class HoldingsController {
  constructor(private readonly svc: HoldingsService) {}

  @Get('holdings')
  @Perms(P.PORTFOLIOS_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'assetClass', required: false })
  @ApiQuery({ name: 'status', required: false })
  list(@Query(new ZodPipe(holdingListSchema)) q: HoldingListQuery) {
    return this.svc.list(q);
  }

  @Post('portfolios/:id/holdings')
  @Perms(P.HOLDINGS_MANAGE)
  @ApiZodBody(createHoldingSchema)
  create(@Ctx() ctx: RequestContext, @Param('id') portfolioId: string, @Body(new ZodPipe(createHoldingSchema)) body: z.infer<typeof createHoldingSchema>) {
    return this.svc.create(ctx, portfolioId, body);
  }

  @Patch('holdings/:id')
  @Perms(P.HOLDINGS_MANAGE)
  @ApiZodBody(updateHoldingSchema)
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateHoldingSchema)) body: z.infer<typeof updateHoldingSchema>) {
    return this.svc.update(ctx, id, body);
  }

  @Delete('holdings/:id')
  @Perms(P.HOLDINGS_MANAGE)
  remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.remove(ctx, id);
  }

  @Post('holdings/:id/confirm')
  @Perms(P.HOLDINGS_MANAGE)
  confirm(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.confirm(ctx, id);
  }
}

@ApiTags('Investment transactions')
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly svc: TransactionsService) {}

  @Get()
  @Perms(P.TRANSACTIONS_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'side', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  list(@Query(new ZodPipe(transactionListSchema)) q: TransactionListQuery) {
    return this.svc.list(q);
  }

  @Get(':id')
  @Perms(P.TRANSACTIONS_READ)
  detail(@Param('id') id: string) {
    return this.svc.detail(id);
  }

  /** Accepts an `Idempotency-Key` header (handled globally) so retries / double clicks never post twice. */
  @Post()
  @Perms(P.TRANSACTIONS_RECORD)
  @ApiZodBody(recordTransactionSchema)
  record(@Ctx() ctx: RequestContext, @Body(new ZodPipe(recordTransactionSchema)) body: z.infer<typeof recordTransactionSchema>) {
    // a trade without an order would bypass pre-trade limits and order approval: trades are booked by order fills only (CASH_IN, DIVIDEND, FEE stay here)
    if (body.type === 'TRADE') throw new ConflictException('Trades are booked through approved orders');
    // there is no withdrawal workflow (beneficiary check, maker and checker) yet, so a cash-out cannot be posted by one person with transactions.record
    if (body.type === 'CASH_OUT') throw new ConflictException('Withdrawals are requested in Cash & ledgers and booked when an independent approver approves them');
    return this.svc.record(ctx, body);
  }
}
