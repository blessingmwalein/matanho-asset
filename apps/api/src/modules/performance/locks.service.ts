import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type PerformanceLock } from '@prisma/client';
import { LOCK_STATUS_LABELS, type LockStatus, type PerformanceCheck, type PrepareLockInput } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { dateOnly, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { SettingsService } from '../settings/settings.service';
import { PerformanceEngine, type Analysis } from './performance.engine';

type LockRow = PerformanceLock & { portfolio: { id: string; ref: string; name: string; baseCurrency: string } };
const INCLUDE = { portfolio: { select: { id: true, ref: true, name: true, baseCurrency: true } } } satisfies Prisma.PerformanceLockInclude;
/** returns are stored as percent with 6 decimals; two recomputations agree when they differ by less than this (percent points) */
const DRIFT_TOLERANCE = 0.00001;

const pct6 = (frac: Prisma.Decimal | null): Prisma.Decimal | null => (frac ? frac.mul(100).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP) : null);
const asChecks = (json: Prisma.JsonValue): PerformanceCheck[] => (Array.isArray(json) ? (json as unknown as PerformanceCheck[]) : []);

/**
 * Official-return lock with maker-checker: PENDING_APPROVAL -> LOCKED (or REJECTED). Preparing computes the time-weighted
 * return, the benchmark and active return and the governance checks and stores them; approving recomputes them against the
 * current records (a failed check blocks the lock, a changed input asks for a fresh preparation) and supersedes any earlier
 * LOCKED row for the same portfolio and period in the same transaction. The "official return" exists only on a LOCKED row.
 */
@Injectable()
export class LocksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly settings: SettingsService,
    private readonly engine: PerformanceEngine,
  ) {}

  private async view(rows: LockRow[]) {
    const ids = Array.from(new Set(rows.flatMap((r) => [r.preparedById, r.decidedById]).filter((x): x is string => !!x)));
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const name = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => {
      const checks = asChecks(r.checks);
      return {
        id: r.id,
        ref: r.ref,
        portfolioId: r.portfolioId,
        portfolioRef: r.portfolio.ref,
        portfolioName: r.portfolio.name,
        periodStart: toISODate(r.periodStart),
        periodEnd: toISODate(r.periodEnd),
        /** percent, e.g. 4.123456 = 4.123456% */
        twr: r.twr.toNumber(),
        benchmarkReturn: r.benchmarkReturn ? r.benchmarkReturn.toNumber() : null,
        activeReturn: r.activeReturn ? r.activeReturn.toNumber() : null,
        checks,
        failing: checks.filter((c) => c.state === 'fail').length,
        warnings: checks.filter((c) => c.state === 'warn').length,
        status: r.status as LockStatus,
        statusLabel: LOCK_STATUS_LABELS[r.status as LockStatus],
        preparedBy: name.get(r.preparedById) ?? null,
        preparedById: r.preparedById,
        preparedAt: r.preparedAt,
        decidedBy: r.decidedById ? (name.get(r.decidedById) ?? null) : null,
        decidedAt: r.decidedAt,
        decisionNote: r.decisionNote,
      };
    });
  }

  async list(q: { portfolioId?: string; status?: LockStatus }) {
    const rows = await this.prisma.performanceLock.findMany({
      where: { ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}), ...(q.status ? { status: q.status } : {}) },
      include: INCLUDE,
      orderBy: [{ preparedAt: 'desc' }, { ref: 'desc' }],
      take: 200,
    });
    return { data: await this.view(rows) };
  }

  private async load(id: string): Promise<LockRow> {
    const l = await this.prisma.performanceLock.findUnique({ where: { id }, include: INCLUDE });
    if (!l) throw new NotFoundException('Performance lock not found');
    return l;
  }

  /** Computed figures and checks for a candidate period; nothing is stored. */
  async preview(portfolioId: string, periodStart: string, periodEnd: string) {
    const base = await this.engine.load(portfolioId);
    const a = await this.engine.analyse(base, periodStart, periodEnd);
    const [pending, locked] = await Promise.all([
      this.prisma.performanceLock.findFirst({ where: { portfolioId, periodStart: dateOnly(periodStart), periodEnd: dateOnly(periodEnd), status: 'PENDING_APPROVAL' }, select: { ref: true } }),
      this.prisma.performanceLock.findFirst({ where: { portfolioId, periodStart: dateOnly(periodStart), periodEnd: dateOnly(periodEnd), status: 'LOCKED' }, select: { ref: true } }),
    ]);
    return {
      portfolio: { id: base.portfolio.id, ref: base.portfolio.ref, name: base.portfolio.name, baseCurrency: base.portfolio.baseCurrency },
      periodStart,
      periodEnd,
      valuationDates: base.points.map((p) => p.date),
      twr: { pct: a.twr.pct, reason: a.twr.reason, simplePct: a.twr.simplePct, subPeriods: a.twr.subPeriods },
      benchmark: { assigned: a.benchmark.assigned, pct: a.benchmark.pct, reason: a.benchmark.reason, startStaleDays: a.benchmark.startStaleDays, endStaleDays: a.benchmark.endStaleDays },
      activeReturn: a.activePct,
      checks: a.checks,
      failing: a.checks.filter((c) => c.state === 'fail').length,
      warnings: a.checks.filter((c) => c.state === 'warn').length,
      canPrepare: a.twr.fraction !== null && !pending,
      blockedReason: a.twr.fraction === null ? a.twr.reason : pending ? `${pending.ref} is already waiting for approval for this period.` : null,
      existing: { pending: pending?.ref ?? null, locked: locked?.ref ?? null },
    };
  }

  async prepare(ctx: RequestContext, input: PrepareLockInput) {
    const base = await this.engine.load(input.portfolioId);
    const a = await this.engine.analyse(base, input.periodStart, input.periodEnd);
    if (!a.window || !a.twr.fraction) {
      const dates = base.points.map((p) => p.date);
      const errors: Record<string, string> = {};
      if (!dates.includes(input.periodStart)) errors.periodStart = 'Choose a date with a stored valuation point';
      if (!dates.includes(input.periodEnd)) errors.periodEnd = 'Choose a date with a stored valuation point';
      throw new UnprocessableEntityException({ message: `A return cannot be computed for ${base.portfolio.ref} from ${input.periodStart} to ${input.periodEnd}: ${a.twr.reason ?? 'the data is incomplete'}`, ...(Object.keys(errors).length ? { errors } : {}) });
    }
    const dup = await this.prisma.performanceLock.findFirst({ where: { portfolioId: input.portfolioId, periodStart: dateOnly(input.periodStart), periodEnd: dateOnly(input.periodEnd), status: 'PENDING_APPROVAL' }, select: { ref: true } });
    if (dup) throw new ConflictException(`${dup.ref} is already waiting for approval for this portfolio and period.`);

    const twr = pct6(a.twr.fraction)!;
    const bench = pct6(a.benchmark.fraction);
    const active = pct6(a.activeFraction);
    const ref = await this.refs.generic('PL', 3);
    const row = await this.prisma.$transaction(async (tx) => {
      const l = await tx.performanceLock.create({
        data: {
          ref,
          portfolioId: input.portfolioId,
          periodStart: dateOnly(input.periodStart),
          periodEnd: dateOnly(input.periodEnd),
          twr,
          benchmarkReturn: bench,
          activeReturn: active,
          checks: a.checks as unknown as Prisma.InputJsonValue,
          status: 'PENDING_APPROVAL',
          preparedById: ctx.userId,
          decisionNote: input.note ? `Prepared: ${input.note}` : null,
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'PerformanceLock',
          entityId: l.id,
          action: 'PERFORMANCE_LOCK_PREPARED',
          after: {
            ref,
            portfolio: base.portfolio.ref,
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            twrPct: twr.toString(),
            benchmarkPct: bench?.toString() ?? null,
            activePct: active?.toString() ?? null,
            benchmark: a.benchmark.assigned?.key ?? null,
            subPeriods: a.twr.subPeriods.length,
            failing: a.checks.filter((c) => c.state === 'fail').length,
            warnings: a.checks.filter((c) => c.state === 'warn').length,
          },
          metadata: { note: input.note ?? null, checks: a.checks.map((c) => `${c.key}:${c.state}`) },
        },
        tx,
      );
      return l;
    });
    return (await this.view([row]))[0];
  }

  async approve(ctx: RequestContext, id: string, note?: string) {
    const l = await this.load(id);
    if (l.status !== 'PENDING_APPROVAL') throw new ConflictException(`Only a return waiting for approval can be locked (current status: ${LOCK_STATUS_LABELS[l.status as LockStatus]}).`);
    if (await this.settings.makerChecker('performanceLock')) {
      if (l.preparedById === ctx.userId) throw new ForbiddenException('Independent approval required: you prepared this return and cannot approve it.');
    }

    // recompute against today's records: the lock must still describe what the books say
    const base = await this.engine.load(l.portfolioId);
    const start = toISODate(l.periodStart);
    const end = toISODate(l.periodEnd);
    const a: Analysis = await this.engine.analyse(base, start, end);
    const failed = a.checks.filter((c) => c.state === 'fail');
    if (failed.length) {
      throw new UnprocessableEntityException({
        message: `${l.ref} cannot be locked: ${failed.length} governance check${failed.length === 1 ? '' : 's'} failed (${failed.map((c) => c.label).join('; ')}). Resolve ${failed.length === 1 ? 'it' : 'them'}, then prepare the return again.`,
        checks: a.checks,
      });
    }
    const twr = pct6(a.twr.fraction);
    const bench = pct6(a.benchmark.fraction);
    const differs = (x: Prisma.Decimal | null, y: Prisma.Decimal | null) => (x === null) !== (y === null) || (x !== null && y !== null && x.sub(y).abs().gt(DRIFT_TOLERANCE));
    if (differs(twr, l.twr) || differs(bench, l.benchmarkReturn)) {
      throw new ConflictException(`The inputs behind ${l.ref} have changed since it was prepared (return now ${twr?.toString() ?? 'not computable'}% against ${l.twr.toString()}% stored). Return it and prepare the return again.`);
    }

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "PerformanceLock" WHERE id = ${id} FOR UPDATE`;
        const cur = await tx.performanceLock.findUnique({ where: { id }, select: { status: true } });
        if (!cur || cur.status !== 'PENDING_APPROVAL') throw new ConflictException('This return was already decided.');
        const earlier = await tx.performanceLock.findMany({ where: { portfolioId: l.portfolioId, periodStart: l.periodStart, periodEnd: l.periodEnd, status: 'LOCKED', id: { not: id } }, select: { id: true, ref: true, twr: true } });
        if (earlier.length) await tx.performanceLock.updateMany({ where: { id: { in: earlier.map((e) => e.id) } }, data: { status: 'SUPERSEDED' } });
        const u = await tx.performanceLock.update({
          where: { id },
          data: { status: 'LOCKED', decidedById: ctx.userId, decidedAt: new Date(), decisionNote: note ? `${l.decisionNote ? `${l.decisionNote}\n` : ''}Approved: ${note}` : l.decisionNote },
          include: INCLUDE,
        });
        for (const e of earlier) {
          await this.audit.record({ ctx, entityType: 'PerformanceLock', entityId: e.id, action: 'PERFORMANCE_LOCK_SUPERSEDED', before: { status: 'LOCKED', ref: e.ref, twrPct: e.twr.toString() }, after: { status: 'SUPERSEDED', supersededBy: l.ref } }, tx);
        }
        await this.audit.record(
          {
            ctx,
            entityType: 'PerformanceLock',
            entityId: id,
            action: 'PERFORMANCE_LOCKED',
            before: { status: l.status },
            after: { status: u.status, ref: u.ref, portfolio: l.portfolio.ref, periodStart: start, periodEnd: end, twrPct: u.twr.toString(), benchmarkPct: u.benchmarkReturn?.toString() ?? null, activePct: u.activeReturn?.toString() ?? null },
            metadata: { note: note ?? null, supersededPrevious: earlier.map((e) => e.ref), checksAtApproval: a.checks.map((c) => `${c.key}:${c.state}`) },
          },
          tx,
        );
        return u;
      });
      return (await this.view([row]))[0];
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Another return was locked for this portfolio and period at the same time. Refresh and try again.');
      throw e;
    }
  }

  /** The checker returns a prepared return to the maker with a reason. */
  async reject(ctx: RequestContext, id: string, reason: string) {
    const l = await this.load(id);
    if (l.status !== 'PENDING_APPROVAL') throw new ConflictException(`Only a return waiting for approval can be returned (current status: ${LOCK_STATUS_LABELS[l.status as LockStatus]}).`);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PerformanceLock" WHERE id = ${id} FOR UPDATE`;
      const cur = await tx.performanceLock.findUnique({ where: { id }, select: { status: true } });
      if (!cur || cur.status !== 'PENDING_APPROVAL') throw new ConflictException('This return was already decided.');
      const u = await tx.performanceLock.update({
        where: { id },
        data: { status: 'REJECTED', decidedById: ctx.userId, decidedAt: new Date(), decisionNote: `${l.decisionNote ? `${l.decisionNote}\n` : ''}Returned: ${reason.trim()}` },
        include: INCLUDE,
      });
      await this.audit.record({ ctx, entityType: 'PerformanceLock', entityId: id, action: 'PERFORMANCE_LOCK_RETURNED', before: { status: l.status }, after: { status: u.status, ref: u.ref }, metadata: { reason } }, tx);
      return u;
    });
    return (await this.view([row]))[0];
  }
}
