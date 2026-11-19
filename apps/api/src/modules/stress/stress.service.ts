import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RunStressInput, SaveStressScenarioInput, StressParams } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { liquidityFloor } from '../insights/limit-view';
import { bookExposure } from '../insights/risk-calc';
import { RISK_MODEL, scenarioImpact } from '../insights/risk.service';
import { LimitEngine } from '../limits/limit-engine.service';

const DAY = 86400000;
const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

export interface StressExposure {
  navUsd: number;
  cashUsd: number;
  fixedIncomeUsd: number;
  callsDue30dUsd: number;
  equityPct: number;
  fixedIncomePct: number;
  privatePct: number;
  cashPct: number;
  fxLinkedPct: number;
}

export type StressState = 'Within' | 'Review' | 'Breach';

/**
 * The Scenario Lab formula (apps/web components/features/risk/scenario.ts `runScenario`): real exposures x the indicative
 * sensitivities in `RISK_MODEL`. The four drivers come from `scenarioImpact` (risk.service.ts); cash, cover and state follow
 * the lab's rules, with the floor taken from the active liquidity-cover limit.
 */
export function runStress(e: StressExposure, s: StressParams, floor: { threshold: number; warnFraction: number }) {
  const m = RISK_MODEL;
  const drivers = scenarioImpact(e, s);
  const fiMovePct = -m.fixedIncomeDurationYears * (s.ratesBps / 100);
  const redemptionUsd = (s.redemptionPct / 100) * e.navUsd;
  const cashAfterUsd = e.cashUsd - redemptionUsd;
  const liquidAfterUsd = e.cashUsd + e.fixedIncomeUsd * m.fixedIncomeLiquidityFactor * (1 + fiMovePct / 100);
  const outflow = e.callsDue30dUsd + redemptionUsd;
  // 99 = "no outflow to cover" (the lab's convention)
  const coverAfter = outflow > 0 ? liquidAfterUsd / outflow : 99;
  const reviewBand = floor.threshold / floor.warnFraction;
  let state: StressState = 'Within';
  let note = 'Within appetite';
  if (coverAfter < floor.threshold) {
    state = 'Breach';
    note = 'Escalate before acting';
  } else if (coverAfter < reviewBand || cashAfterUsd < 0 || drivers.total <= -5) {
    state = 'Review';
    note = 'Human judgement';
  }
  return {
    drivers: { equity: round(drivers.equity, 4), fx: round(drivers.fx, 4), rates: round(drivers.rates, 4), redemptions: round(drivers.redemptions, 4) },
    impactPct: round(drivers.total, 4),
    impactUsd: round((drivers.total / 100) * e.navUsd, 2),
    redemptionUsd: round(redemptionUsd, 2),
    cashAfterUsd: round(cashAfterUsd, 2),
    liquidAfterUsd: round(liquidAfterUsd, 2),
    coverAfter: round(coverAfter, 4),
    state,
    note,
  };
}

const RUN_INCLUDE = {
  scenario: { select: { id: true, name: true } },
  portfolio: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.StressRunInclude;
type RunRow = Prisma.StressRunGetPayload<{ include: typeof RUN_INCLUDE }>;

/** Shared stress scenarios and stored stress runs. Personal drafts stay in saved items (kind SCENARIO). */
@Injectable()
export class StressService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly limits: LimitEngine,
  ) {}

  private async names(ids: Array<string | null>): Promise<Map<string, string>> {
    const unique = Array.from(new Set(ids.filter((x): x is string => !!x)));
    if (!unique.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  // ── shared scenarios ──────────────────────────────────────────────────────

  async listScenarios() {
    const rows = await this.prisma.stressScenario.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { runs: true } } } });
    const names = await this.names(rows.map((r) => r.createdById));
    return {
      data: rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        params: r.params as unknown as StressParams,
        createdBy: names.get(r.createdById) ?? null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        runCount: r._count.runs,
      })),
    };
  }

  async saveScenario(ctx: RequestContext, input: SaveStressScenarioInput) {
    const clash = await this.prisma.stressScenario.findFirst({ where: { name: { equals: input.name, mode: 'insensitive' } }, select: { name: true } });
    if (clash) throw new ConflictException(`A shared scenario named "${clash.name}" already exists. Choose another name.`);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.stressScenario.create({ data: { name: input.name, description: input.description ?? null, params: input.params as Prisma.InputJsonValue, createdById: ctx.userId } });
      await this.audit.record({ ctx, entityType: 'StressScenario', entityId: created.id, action: 'STRESS_SCENARIO_SAVED', after: { name: created.name, description: created.description, params: input.params } }, tx);
      return created;
    });
    return { id: row.id, name: row.name, description: row.description, params: input.params, createdBy: ctx.name, createdAt: row.createdAt, updatedAt: row.updatedAt, runCount: 0 };
  }

  async deleteScenario(ctx: RequestContext, id: string) {
    const row = await this.prisma.stressScenario.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Scenario not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.stressScenario.delete({ where: { id } });
      await this.audit.record({ ctx, entityType: 'StressScenario', entityId: id, action: 'STRESS_SCENARIO_DELETED', before: { name: row.name, description: row.description, params: row.params }, metadata: { note: 'Stored runs are kept.' } }, tx);
    });
    return { ok: true };
  }

  // ── runs ──────────────────────────────────────────────────────────────────

  private runView(r: RunRow, names: Map<string, string>) {
    return {
      id: r.id,
      label: r.label,
      scenarioId: r.scenarioId,
      scenarioName: r.scenario?.name ?? null,
      portfolioId: r.portfolioId,
      portfolioRef: r.portfolio?.ref ?? null,
      portfolioName: r.portfolio?.name ?? null,
      params: r.params as unknown as StressParams,
      results: r.results as Record<string, unknown>,
      runBy: names.get(r.runById) ?? null,
      createdAt: r.createdAt,
    };
  }

  async listRuns(q: { portfolioId?: string; limit: number }) {
    const rows = await this.prisma.stressRun.findMany({ where: q.portfolioId ? { portfolioId: q.portfolioId } : {}, orderBy: { createdAt: 'desc' }, take: q.limit, include: RUN_INCLUDE });
    const names = await this.names(rows.map((r) => r.runById));
    return { data: rows.map((r) => this.runView(r, names)) };
  }

  /** Compute a stress against the whole book or one portfolio and store it with its inputs and results. */
  async run(ctx: RequestContext, input: RunStressInput) {
    const scenario = input.scenarioId ? await this.prisma.stressScenario.findUnique({ where: { id: input.scenarioId }, select: { id: true, name: true } }) : null;
    if (input.scenarioId && !scenario) throw new NotFoundException('Scenario not found');
    const portfolio = input.portfolioId ? await this.prisma.portfolio.findUnique({ where: { id: input.portfolioId }, select: { id: true, ref: true, name: true } }) : null;
    if (input.portfolioId && !portfolio) throw new NotFoundException('Portfolio not found');

    const today = todayUtc();
    const whole = !portfolio;
    const [holdings, commitments, calls, activeLimits] = await Promise.all([
      this.prisma.holding.findMany({
        where: portfolio ? { portfolioId: portfolio.id } : { portfolio: { status: { not: 'CLOSED' } } },
        select: { portfolioId: true, marketValue: true, currency: true, security: { select: { assetClass: true, exchange: true } } },
      }),
      // private-fund NAV and capital calls sit with investors, so they belong to the whole-book view only
      whole ? this.prisma.commitment.aggregate({ where: { status: 'ACTIVE' }, _sum: { nav: true } }) : Promise.resolve(null),
      whole
        ? this.prisma.capitalCall.findMany({ where: { kind: 'CALL', status: { in: ['ISSUED', 'OVERDUE'] }, dueDate: { lte: new Date(today.getTime() + 30 * DAY) } }, select: { amount: true } })
        : Promise.resolve([] as Array<{ amount: Prisma.Decimal }>),
      this.limits.activeLimits(),
    ]);
    const book = bookExposure(holdings, D(commitments?._sum.nav ?? 0));
    if (!(book.totalN > 0)) throw new UnprocessableEntityException(whole ? 'There are no holdings to stress.' : `${portfolio!.ref} has no holdings to stress.`);

    const e: StressExposure = {
      navUsd: book.totalN,
      cashUsd: book.cashValue.toNumber(),
      fixedIncomeUsd: book.bySleeve.get('fixed')!.toNumber(),
      callsDue30dUsd: calls.reduce((a, c) => a + c.amount.toNumber(), 0),
      equityPct: book.exposure.equityPct,
      fixedIncomePct: book.exposure.fixedIncomePct,
      privatePct: book.exposure.privatePct,
      cashPct: book.exposure.cashPct,
      fxLinkedPct: book.exposure.fxLinkedPct,
    };
    const floor = liquidityFloor(activeLimits);
    const results = {
      scope: whole ? 'WHOLE_BOOK' : 'PORTFOLIO',
      scopeLabel: whole ? 'Whole book' : `${portfolio!.ref} · ${portfolio!.name}`,
      asOf: toISODate(today),
      exposure: e,
      ...runStress(e, input.params, floor),
      floor: { threshold: floor.threshold, ref: floor.ref },
      callsIncluded: whole,
      model: { version: RISK_MODEL.version, indicative: true, note: 'Exposures come from real holdings. The sensitivities (duration, private-asset beta, liquidation costs) are indicative constants, not a calibrated model.' },
    };
    const label = input.label?.trim() || scenario?.name || (whole ? 'Whole-book stress' : `${portfolio!.ref} stress`);

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.stressRun.create({
        data: { scenarioId: scenario?.id ?? null, portfolioId: portfolio?.id ?? null, label, params: input.params as Prisma.InputJsonValue, results: results as unknown as Prisma.InputJsonValue, runById: ctx.userId },
        include: RUN_INCLUDE,
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'StressRun',
          entityId: created.id,
          action: 'STRESS_RUN',
          after: { label, scope: results.scope, scenario: scenario?.name ?? null, params: input.params, impactPct: results.impactPct, coverAfter: results.coverAfter, state: results.state },
        },
        tx,
      );
      return created;
    });
    return this.runView(row, new Map([[ctx.userId, ctx.name]]));
  }
}
