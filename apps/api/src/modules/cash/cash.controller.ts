import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import {
  P,
  createHoldSchema,
  createManualJournalSchema,
  createWithdrawalSchema,
  importStatementSchema,
  journalDecisionSchema,
  journalRejectSchema,
  matchStatementLineSchema,
  releaseHoldSchema,
  releaseReservationSchema,
  reverseJournalSchema,
  updateCashAccountSchema,
} from '@nexus/shared';
import { Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiListQuery, ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { AvailableCashService } from './available-cash.service';
import { CashAccountsService } from './cash-accounts.service';
import {
  CashAccountListQuery,
  HoldListQuery,
  LedgerQuery,
  PositionQuery,
  ReservationListQuery,
  StatementListQuery,
  WithdrawalListQuery,
  cashAccountListSchema,
  holdListSchema,
  ledgerQuerySchema,
  positionQuerySchema,
  reservationListSchema,
  statementListSchema,
  withdrawalListSchema,
} from './cash.dto';
import { HoldsService } from './holds.service';
import { LedgerService } from './ledger.service';
import { ReservationsService } from './reservations.service';
import { StatementService } from './statement.service';
import { WithdrawalsService } from './withdrawals.service';

/**
 * Cash & ledgers: cash accounts, the immutable double-entry cash ledger (maker-checker journals and reversals), available cash with its
 * proof, reservations, holds, withdrawals (maker-checker) and bank statement imports. `cash.read` views, `cash.manage` makes,
 * `cash.approve` checks (a different person). Every state change is audited in its own transaction. Response shapes: `@nexus/shared` `schemas/cash.ts`.
 */
@ApiTags('Cash & ledgers')
@Controller('cash')
export class CashController {
  constructor(
    private readonly accounts: CashAccountsService,
    private readonly available: AvailableCashService,
    private readonly ledger: LedgerService,
    private readonly reservations: ReservationsService,
    private readonly holds: HoldsService,
    private readonly withdrawals: WithdrawalsService,
    private readonly statements: StatementService,
  ) {}

  // ── summary ───────────────────────────────────────────────────────────────
  @Get('summary')
  @Perms(P.CASH_READ)
  summary() {
    return this.accounts.summary();
  }

  // ── accounts ──────────────────────────────────────────────────────────────
  @Get('accounts')
  @Perms(P.CASH_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'investorId', required: false })
  @ApiQuery({ name: 'portfolioId', required: false })
  @ApiQuery({ name: 'status', required: false })
  listAccounts(@Query(new ZodPipe(cashAccountListSchema)) q: CashAccountListQuery) {
    return this.accounts.list(q);
  }

  @Get('accounts/:id')
  @Perms(P.CASH_READ)
  account(@Param('id') id: string) {
    return this.accounts.detail(id);
  }

  /** Minimum cash buffer and freeze / unfreeze. */
  @Patch('accounts/:id')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(updateCashAccountSchema)
  updateAccount(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(updateCashAccountSchema)) body: z.infer<typeof updateCashAccountSchema>) {
    return this.accounts.update(ctx, id, body);
  }

  /** Available cash by the documented rule with its reproducible proof, and the ledger-versus-holding integrity check. */
  @Get('accounts/:id/position')
  @Perms(P.CASH_READ)
  @ApiQuery({ name: 'asOf', required: false, description: 'YYYY-MM-DD or an ISO date-time; default now' })
  position(@Param('id') id: string, @Query(new ZodPipe(positionQuerySchema)) q: PositionQuery) {
    return this.available.position(id, { asOf: q.asOf });
  }

  @Get('accounts/:id/ledger')
  @Perms(P.CASH_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'status', required: false, description: 'One status or a comma separated list' })
  @ApiQuery({ name: 'source', required: false, description: 'One source or a comma separated list' })
  accountLedger(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query(new ZodPipe(ledgerQuerySchema)) q: LedgerQuery) {
    return this.ledger.ledger(ctx, id, q);
  }

  @Get('accounts/:id/reservations')
  @Perms(P.CASH_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'status', required: false })
  accountReservations(@Param('id') id: string, @Query(new ZodPipe(reservationListSchema)) q: ReservationListQuery) {
    return this.reservations.list(id, q);
  }

  @Get('accounts/:id/expected')
  @Perms(P.CASH_READ)
  @ApiQuery({ name: 'asOf', required: false })
  expected(@Param('id') id: string, @Query(new ZodPipe(positionQuerySchema)) q: PositionQuery) {
    return this.ledger.expected(id, q.asOf);
  }

  @Get('accounts/:id/holds')
  @Perms(P.CASH_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'status', required: false, description: 'ACTIVE or RELEASED' })
  accountHolds(@Param('id') id: string, @Query(new ZodPipe(holdListSchema)) q: HoldListQuery) {
    return this.holds.list(id, q);
  }

  @Post('accounts/:id/holds')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(createHoldSchema)
  placeHold(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(createHoldSchema)) body: z.infer<typeof createHoldSchema>) {
    return this.holds.place(ctx, id, body);
  }

  @Get('accounts/:id/statements')
  @Perms(P.CASH_READ)
  @ApiListQuery()
  accountStatements(@Param('id') id: string, @Query(new ZodPipe(statementListSchema)) q: StatementListQuery) {
    return this.statements.list(id, q);
  }

  // ── journals ──────────────────────────────────────────────────────────────
  @Get('journals/:id')
  @Perms(P.CASH_READ)
  journal(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.ledger.detail(ctx, id);
  }

  /** Maker: a manual journal. Created PENDING_APPROVAL; it posts only when a different `cash.approve` user approves. */
  @Post('journals')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(createManualJournalSchema)
  createJournal(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createManualJournalSchema)) body: z.infer<typeof createManualJournalSchema>) {
    return this.ledger.createManual(ctx, body);
  }

  /** Checker (not the maker, else 403): posts the journal and books the cash movement on the portfolio in the same transaction. */
  @Post('journals/:id/approve')
  @Perms(P.CASH_APPROVE)
  @ApiZodBody(journalDecisionSchema)
  approveJournal(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(journalDecisionSchema)) body: z.infer<typeof journalDecisionSchema>) {
    return this.ledger.approve(ctx, id, body);
  }

  @Post('journals/:id/reject')
  @Perms(P.CASH_APPROVE)
  @ApiZodBody(journalRejectSchema)
  rejectJournal(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(journalRejectSchema)) body: z.infer<typeof journalRejectSchema>) {
    return this.ledger.reject(ctx, id, body);
  }

  /** Maker: request the reversal of a posted journal (a mirror journal, PENDING_APPROVAL; the original becomes REVERSED when it is approved). */
  @Post('journals/:id/reverse')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(reverseJournalSchema)
  reverseJournal(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(reverseJournalSchema)) body: z.infer<typeof reverseJournalSchema>) {
    return this.ledger.reverse(ctx, id, body);
  }

  // ── reservations and holds ────────────────────────────────────────────────
  @Post('reservations/:id/release')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(releaseReservationSchema)
  releaseReservation(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(releaseReservationSchema)) body: z.infer<typeof releaseReservationSchema>) {
    return this.reservations.release(ctx, id, body);
  }

  @Post('holds/:id/release')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(releaseHoldSchema)
  releaseHold(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(releaseHoldSchema)) body: z.infer<typeof releaseHoldSchema>) {
    return this.holds.release(ctx, id, body);
  }

  // ── withdrawals ───────────────────────────────────────────────────────────
  @Get('withdrawals')
  @Perms(P.CASH_READ)
  @ApiListQuery()
  @ApiQuery({ name: 'status', required: false, description: 'One status or a comma separated list' })
  @ApiQuery({ name: 'cashAccountId', required: false })
  listWithdrawals(@Ctx() ctx: RequestContext, @Query(new ZodPipe(withdrawalListSchema)) q: WithdrawalListQuery) {
    return this.withdrawals.list(ctx, q);
  }

  /** Maker: request a withdrawal to the investor's approved bank details (never a typed beneficiary). */
  @Post('withdrawals')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(createWithdrawalSchema)
  requestWithdrawal(@Ctx() ctx: RequestContext, @Body(new ZodPipe(createWithdrawalSchema)) body: z.infer<typeof createWithdrawalSchema>) {
    return this.withdrawals.create(ctx, body);
  }

  /** Checker (not the requester, else 403): re-checks eligibility and availability, books the cash out and posts the CLIENT_WITHDRAWAL journal. */
  @Post('withdrawals/:id/approve')
  @Perms(P.CASH_APPROVE)
  @ApiZodBody(journalDecisionSchema)
  approveWithdrawal(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(journalDecisionSchema)) body: z.infer<typeof journalDecisionSchema>) {
    return this.withdrawals.approve(ctx, id, body.note);
  }

  @Post('withdrawals/:id/reject')
  @Perms(P.CASH_APPROVE)
  @ApiZodBody(journalRejectSchema)
  rejectWithdrawal(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(journalRejectSchema)) body: z.infer<typeof journalRejectSchema>) {
    return this.withdrawals.reject(ctx, id, body);
  }

  /** The requester may cancel while the withdrawal is pending. */
  @Post('withdrawals/:id/cancel')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(journalDecisionSchema)
  cancelWithdrawal(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(journalDecisionSchema)) body: z.infer<typeof journalDecisionSchema>) {
    return this.withdrawals.cancel(ctx, id, body.note);
  }

  // ── bank statements ───────────────────────────────────────────────────────
  /** Import a statement from CSV text (date, description, reference, amount). Any error rejects the whole file with line-numbered messages. */
  @Post('statements')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(importStatementSchema)
  importStatement(@Ctx() ctx: RequestContext, @Body(new ZodPipe(importStatementSchema)) body: z.infer<typeof importStatementSchema>) {
    return this.statements.import(ctx, body);
  }

  @Get('statements/:id')
  @Perms(P.CASH_READ)
  statement(@Param('id') id: string) {
    return this.statements.detail(id);
  }

  @Post('statement-lines/:id/match')
  @Perms(P.CASH_MANAGE)
  @ApiZodBody(matchStatementLineSchema)
  matchLine(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(new ZodPipe(matchStatementLineSchema)) body: z.infer<typeof matchStatementLineSchema>) {
    return this.statements.match(ctx, id, body);
  }

  @Post('statement-lines/:id/ignore')
  @Perms(P.CASH_MANAGE)
  ignoreLine(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.statements.ignore(ctx, id);
  }
}
