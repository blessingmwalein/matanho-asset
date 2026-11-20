import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { FORECAST_KINDS, FORECAST_SCENARIOS, FORECAST_STATUSES, FUND_TYPE_LABELS, type CreateInvestmentInput, type ForecastItemInput, type LiquiditySourceInput, type UpdateForecastItemInput } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { buildCallSchedule, fundRefFromName, uniqueFundRef } from './call-schedule';
import { ensureHouseInvestor } from './house-account';

export const forecastListSchema = z.object({
  scenario: z.enum(FORECAST_SCENARIOS).optional(),
  status: z.enum(FORECAST_STATUSES).optional(),
  kind: z.enum(FORECAST_KINDS).optional(),
  fundId: z.string().optional(),
});
export type ForecastListQuery = z.infer<typeof forecastListSchema>;

const FORECAST_INCLUDE = { fund: { select: { id: true, ref: true, name: true } } } satisfies Prisma.CashflowForecastItemInclude;
type ForecastRow = Prisma.CashflowForecastItemGetPayload<{ include: typeof FORECAST_INCLUDE }>;

const forecastDto = (r: ForecastRow) => ({
  id: r.id,
  fundId: r.fundId,
  fundRef: r.fund?.ref ?? null,
  fundName: r.fund?.name ?? null,
  portfolioId: r.portfolioId,
  kind: r.kind,
  scenario: r.scenario,
  expectedDate: toISODate(r.expectedDate),
  amount: r.amount.toFixed(2),
  currency: r.currency,
  probability: r.probability.toNumber(),
  status: r.status,
  label: r.label,
  capitalCallId: r.capitalCallId,
  createdAt: r.createdAt,
});
export type ForecastItemDto = ReturnType<typeof forecastDto>;

type SourceRow = Prisma.LiquiditySourceGetPayload<object>;
const sourceDto = (r: SourceRow) => ({ id: r.id, kind: r.kind, name: r.name, amount: r.amount.toFixed(2), currency: r.currency, asOf: toISODate(r.asOf), note: r.note, isActive: r.isActive, updatedAt: r.updatedAt });

const LOCKED_ITEM = new Set(['ISSUED', 'REALISED']);

/**
 * Private-market records the firm itself manages: new investments (a fund plus the house commitment plus a generated call
 * schedule), the cash-flow forecast items and the funding-plan liquidity sources. Every write is audited in the same transaction.
 * The numbers are consumed by LiquidityService (cover, curve) and the private-markets insights page.
 */
@Injectable()
export class PrivateMarketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* ── investments ───────────────────────────────────────────────────────── */
  private requireUsd(currency: string): void {
    if (currency !== 'USD') throw new UnprocessableEntityException('Only USD vehicles can be created while the liquidity and illiquid-limit figures are USD-only.');
  }

  /** The call schedule that creating this investment would store (no writes). Same function as the saved forecast. */
  async previewInvestment(input: CreateInvestmentInput) {
    this.requireUsd(input.currency);
    const today = todayUtc();
    const uncalled = Math.max(0, input.commitmentAmount - input.calledAmount);
    const start = input.asOf > toISODate(today) ? dateOnly(input.asOf) : today;
    const items = input.generateForecast ? buildCallSchedule({ uncalled, profile: input.pacingProfile, drawdownMonths: input.drawdownMonths, start, name: input.name }) : [];
    const refs = new Set((await this.prisma.fund.findMany({ select: { ref: true } })).map((f) => f.ref));
    return {
      fundRef: uniqueFundRef(fundRefFromName(input.name), refs),
      uncalled: uncalled.toFixed(2),
      profile: input.pacingProfile,
      drawdownMonths: input.drawdownMonths,
      generated: input.generateForecast,
      items,
      total: items.reduce((a, i) => a + Number(i.amount), 0).toFixed(2),
    };
  }

  async createInvestment(ctx: RequestContext, input: CreateInvestmentInput) {
    this.requireUsd(input.currency);
    const name = input.name.trim();
    const dup = await this.prisma.fund.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { ref: true } });
    if (dup) throw new ConflictException(`An investment named "${name}" already exists (${dup.ref}).`);
    const today = todayUtc();
    const uncalled = Math.max(0, input.commitmentAmount - input.calledAmount);
    const start = input.asOf > toISODate(today) ? dateOnly(input.asOf) : today;
    const schedule = input.generateForecast ? buildCallSchedule({ uncalled, profile: input.pacingProfile, drawdownMonths: input.drawdownMonths, start, name }) : [];

    const result = await this.prisma.$transaction(async (tx) => {
      const house = await ensureHouseInvestor(tx);
      const taken = new Set((await tx.fund.findMany({ select: { ref: true } })).map((f) => f.ref));
      const ref = uniqueFundRef(fundRefFromName(name), taken);
      const fund = await tx.fund.create({
        data: { ref, name, type: input.type, currency: input.currency, vintage: input.vintage ?? today.getUTCFullYear(), description: input.description ?? null, pacingProfile: input.pacingProfile },
      });
      const commitment = await tx.commitment.create({
        data: { fundId: fund.id, investorId: house.id, amount: input.commitmentAmount, calledAmount: input.calledAmount, nav: input.nav, asOf: dateOnly(input.asOf) },
      });
      if (schedule.length) {
        await tx.cashflowForecastItem.createMany({
          data: schedule.map((s) => ({ fundId: fund.id, kind: 'CALL' as const, scenario: 'BASE' as const, expectedDate: dateOnly(s.date), amount: s.amount, currency: input.currency, probability: 1, label: s.label, createdById: ctx.userId })),
        });
      }
      await this.audit.record(
        {
          ctx,
          entityType: 'Fund',
          entityId: fund.id,
          action: 'PRIVATE_INVESTMENT_CREATED',
          after: { ref, name, type: input.type, commitment: input.commitmentAmount, called: input.calledAmount, nav: input.nav, pacingProfile: input.pacingProfile, holder: 'house account' },
          metadata: { forecastItems: schedule.length, drawdownMonths: input.drawdownMonths },
        },
        tx,
      );
      return { fund, commitment };
    });
    return {
      fund: { id: result.fund.id, ref: result.fund.ref, name: result.fund.name, type: result.fund.type, typeLabel: FUND_TYPE_LABELS[result.fund.type] },
      commitment: { id: result.commitment.id, amount: result.commitment.amount.toFixed(2), called: result.commitment.calledAmount.toFixed(2), nav: result.commitment.nav.toFixed(2), unfunded: D(result.commitment.amount).sub(result.commitment.calledAmount).toFixed(2) },
      forecastItems: schedule.length,
    };
  }

  /* ── forecast items ────────────────────────────────────────────────────── */
  async listForecastItems(q: ForecastListQuery) {
    const rows = await this.prisma.cashflowForecastItem.findMany({
      where: { ...(q.scenario ? { scenario: q.scenario } : {}), ...(q.status ? { status: q.status } : {}), ...(q.kind ? { kind: q.kind } : {}), ...(q.fundId ? { fundId: q.fundId } : {}) },
      orderBy: [{ expectedDate: 'asc' }, { createdAt: 'asc' }],
      include: FORECAST_INCLUDE,
    });
    return { data: rows.map(forecastDto) };
  }

  private async checkRefs(input: { fundId?: string | null; portfolioId?: string | null }): Promise<void> {
    if (input.fundId) {
      const f = await this.prisma.fund.findUnique({ where: { id: input.fundId }, select: { id: true } });
      if (!f) throw new UnprocessableEntityException('Select a valid investment.');
    }
    if (input.portfolioId) {
      const p = await this.prisma.portfolio.findUnique({ where: { id: input.portfolioId }, select: { id: true } });
      if (!p) throw new UnprocessableEntityException('Select a valid portfolio.');
    }
  }

  async createForecastItem(ctx: RequestContext, input: ForecastItemInput) {
    await this.checkRefs(input);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.cashflowForecastItem.create({
        data: {
          fundId: input.fundId || null,
          portfolioId: input.portfolioId || null,
          kind: input.kind,
          scenario: input.scenario,
          expectedDate: dateOnly(input.expectedDate),
          amount: input.amount,
          currency: input.currency,
          probability: input.probability,
          label: input.label || null,
          createdById: ctx.userId,
        },
        include: FORECAST_INCLUDE,
      });
      await this.audit.record({ ctx, entityType: 'CashflowForecastItem', entityId: created.id, action: 'FORECAST_ITEM_CREATED', after: forecastDto(created) }, tx);
      return created;
    });
    return forecastDto(row);
  }

  async updateForecastItem(ctx: RequestContext, id: string, input: UpdateForecastItemInput) {
    const before = await this.prisma.cashflowForecastItem.findUnique({ where: { id }, include: FORECAST_INCLUDE });
    if (!before) throw new NotFoundException('Forecast item not found');
    const editsFields = ['fundId', 'portfolioId', 'kind', 'scenario', 'expectedDate', 'amount', 'currency', 'probability', 'label'].some((k) => (input as Record<string, unknown>)[k] !== undefined);
    if (LOCKED_ITEM.has(before.status) && editsFields) throw new ConflictException(`This item is ${before.status.toLowerCase()} (linked to a real capital event) and can no longer be edited.`);
    if (input.status === 'ISSUED' && before.status !== 'ISSUED') throw new UnprocessableEntityException('An item becomes Issued when the real capital call is issued; it cannot be set by hand.');
    await this.checkRefs(input);
    const data: Prisma.CashflowForecastItemUncheckedUpdateInput = {};
    if (input.fundId !== undefined) data.fundId = input.fundId || null;
    if (input.portfolioId !== undefined) data.portfolioId = input.portfolioId || null;
    if (input.kind !== undefined) data.kind = input.kind;
    if (input.scenario !== undefined) data.scenario = input.scenario;
    if (input.expectedDate !== undefined) data.expectedDate = dateOnly(input.expectedDate);
    if (input.amount !== undefined) data.amount = input.amount;
    if (input.currency !== undefined) data.currency = input.currency;
    if (input.probability !== undefined) data.probability = input.probability;
    if (input.label !== undefined) data.label = input.label || null;
    if (input.status !== undefined) data.status = input.status;
    if (!Object.keys(data).length) throw new UnprocessableEntityException('Nothing to update');
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.cashflowForecastItem.update({ where: { id }, data, include: FORECAST_INCLUDE });
      await this.audit.record({ ctx, entityType: 'CashflowForecastItem', entityId: id, action: input.status && input.status !== before.status ? `FORECAST_ITEM_${input.status}` : 'FORECAST_ITEM_UPDATED', before: forecastDto(before), after: forecastDto(updated) }, tx);
      return updated;
    });
    return forecastDto(row);
  }

  async deleteForecastItem(ctx: RequestContext, id: string) {
    const before = await this.prisma.cashflowForecastItem.findUnique({ where: { id }, include: FORECAST_INCLUDE });
    if (!before) throw new NotFoundException('Forecast item not found');
    if (LOCKED_ITEM.has(before.status)) throw new ConflictException(`This item is ${before.status.toLowerCase()} and is kept as a record. Cancel it instead of deleting it.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.cashflowForecastItem.delete({ where: { id } });
      await this.audit.record({ ctx, entityType: 'CashflowForecastItem', entityId: id, action: 'FORECAST_ITEM_DELETED', before: forecastDto(before) }, tx);
    });
    return { id, deleted: true };
  }

  /**
   * Call this inside the transaction that issues a real capital call: marks the nearest matching FORECAST call of the same fund
   * (amount within 1% and due within 45 days of the notice, scenario BASE) as ISSUED and links the notice, so the same cash is not
   * counted twice. Returns the item id, or null when nothing matches. (The API has no capital-call issuing route yet; notices are
   * issued by the fund administrator outside it, so nothing calls this today.)
   */
  async markIssued(tx: Prisma.TransactionClient, a: { fundId: string; amount: Prisma.Decimal.Value; dueDate: Date; capitalCallId: string }): Promise<string | null> {
    const amount = D(a.amount);
    const lo = new Date(a.dueDate.getTime() - 45 * 86400000);
    const hi = new Date(a.dueDate.getTime() + 45 * 86400000);
    const candidates = await tx.cashflowForecastItem.findMany({ where: { fundId: a.fundId, kind: 'CALL', scenario: 'BASE', status: 'FORECAST', expectedDate: { gte: lo, lte: hi } } });
    const near = candidates
      .filter((c) => amount.gt(0) && c.amount.sub(amount).abs().div(amount).lte(0.01))
      .sort((x, y) => Math.abs(x.expectedDate.getTime() - a.dueDate.getTime()) - Math.abs(y.expectedDate.getTime() - a.dueDate.getTime()))[0];
    if (!near) return null;
    await tx.cashflowForecastItem.update({ where: { id: near.id }, data: { status: 'ISSUED', capitalCallId: a.capitalCallId } });
    return near.id;
  }

  /* ── liquidity sources (funding plan) ──────────────────────────────────── */
  async listSources() {
    const rows = await this.prisma.liquiditySource.findMany({ orderBy: [{ isActive: 'desc' }, { kind: 'asc' }, { name: 'asc' }] });
    return { data: rows.map(sourceDto) };
  }

  async createSource(ctx: RequestContext, input: LiquiditySourceInput) {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.liquiditySource.create({
        data: { kind: input.kind, name: input.name, amount: input.amount, currency: input.currency, asOf: dateOnly(input.asOf), note: input.note || null, isActive: input.isActive, createdById: ctx.userId },
      });
      await this.audit.record({ ctx, entityType: 'LiquiditySource', entityId: created.id, action: 'LIQUIDITY_SOURCE_CREATED', after: sourceDto(created) }, tx);
      return created;
    });
    return sourceDto(row);
  }

  async updateSource(ctx: RequestContext, id: string, input: Partial<LiquiditySourceInput>) {
    const before = await this.prisma.liquiditySource.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Liquidity source not found');
    const data: Prisma.LiquiditySourceUncheckedUpdateInput = {};
    if (input.kind !== undefined) data.kind = input.kind;
    if (input.name !== undefined) data.name = input.name;
    if (input.amount !== undefined) data.amount = input.amount;
    if (input.currency !== undefined) data.currency = input.currency;
    if (input.asOf !== undefined) data.asOf = dateOnly(input.asOf);
    if (input.note !== undefined) data.note = input.note || null;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (!Object.keys(data).length) throw new UnprocessableEntityException('Nothing to update');
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.liquiditySource.update({ where: { id }, data });
      await this.audit.record({ ctx, entityType: 'LiquiditySource', entityId: id, action: 'LIQUIDITY_SOURCE_UPDATED', before: sourceDto(before), after: sourceDto(updated) }, tx);
      return updated;
    });
    return sourceDto(row);
  }

  async deleteSource(ctx: RequestContext, id: string) {
    const before = await this.prisma.liquiditySource.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Liquidity source not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.liquiditySource.delete({ where: { id } });
      await this.audit.record({ ctx, entityType: 'LiquiditySource', entityId: id, action: 'LIQUIDITY_SOURCE_DELETED', before: sourceDto(before) }, tx);
    });
    return { id, deleted: true };
  }
}
