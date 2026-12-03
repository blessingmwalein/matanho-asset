import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { LimitDefinition, Portfolio, Prisma } from '@prisma/client';
import { LIMIT_METRIC_LABELS, LIMIT_METRIC_UNITS, type CreateLimitInput, type UpdateLimitInput } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { dateOnly, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { SettingsService } from '../settings/settings.service';

type LimitRow = LimitDefinition & { portfolio: Pick<Portfolio, 'id' | 'ref' | 'name'> | null };

/**
 * Limit lifecycle with maker-checker: DRAFT → PENDING_APPROVAL → ACTIVE → RETIRED.
 * Editing an ACTIVE limit creates a new DRAFT version (`revise`); approving it retires the version it supersedes.
 * When `policy.makerChecker.limits` is on, the approver must differ from the author and the submitter.
 */
@Injectable()
export class LimitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly settings: SettingsService,
  ) {}

  private static readonly include = { portfolio: { select: { id: true, ref: true, name: true } } } satisfies Prisma.LimitDefinitionInclude;

  private async view(rows: LimitRow[]) {
    const ids = Array.from(new Set(rows.flatMap((r) => [r.createdById, r.submittedById, r.approvedById]).filter((x): x is string => !!x)));
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const name = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      id: r.id,
      ref: r.ref,
      name: r.name,
      scope: r.scope,
      portfolioId: r.portfolioId,
      portfolioName: r.portfolio?.name ?? null,
      portfolioRef: r.portfolio?.ref ?? null,
      metric: r.metric,
      metricLabel: LIMIT_METRIC_LABELS[r.metric],
      assetClass: r.assetClass,
      unit: LIMIT_METRIC_UNITS[r.metric],
      threshold: r.threshold.toNumber(),
      warnFraction: r.warnFraction.toNumber(),
      action: r.action,
      status: r.status,
      version: r.version,
      supersedesId: r.supersedesId,
      effectiveFrom: r.effectiveFrom,
      note: r.note,
      createdById: r.createdById,
      createdBy: r.createdById ? (name.get(r.createdById) ?? null) : null,
      submittedById: r.submittedById,
      submittedBy: r.submittedById ? (name.get(r.submittedById) ?? null) : null,
      submittedAt: r.submittedAt,
      approvedBy: r.approvedById ? (name.get(r.approvedById) ?? null) : null,
      approvedAt: r.approvedAt,
      retiredAt: r.retiredAt,
      createdAt: r.createdAt,
    }));
  }

  async list(q: { status?: string; scope?: string; portfolioId?: string }) {
    const rows = await this.prisma.limitDefinition.findMany({
      where: { ...(q.status ? { status: q.status as never } : {}), ...(q.scope ? { scope: q.scope as never } : {}), ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}) },
      include: LimitsService.include,
      orderBy: [{ status: 'asc' }, { ref: 'asc' }],
    });
    return { data: await this.view(rows) };
  }

  private async load(id: string): Promise<LimitRow> {
    const l = await this.prisma.limitDefinition.findUnique({ where: { id }, include: LimitsService.include });
    if (!l) throw new NotFoundException('Limit not found');
    return l;
  }

  async get(id: string) {
    const [v] = await this.view([await this.load(id)]);
    return v;
  }

  async create(ctx: RequestContext, input: CreateLimitInput) {
    if (input.portfolioId && !(await this.prisma.portfolio.findUnique({ where: { id: input.portfolioId }, select: { id: true } }))) throw new NotFoundException('Portfolio not found');
    const ref = await this.refs.generic('LIM', 3);
    const row = await this.prisma.$transaction(async (tx) => {
      const l = await tx.limitDefinition.create({
        data: {
          ref,
          name: input.name,
          scope: input.scope,
          portfolioId: input.portfolioId ?? null,
          metric: input.metric,
          assetClass: input.assetClass ?? null,
          threshold: input.threshold,
          warnFraction: input.warnFraction,
          action: input.action,
          status: 'DRAFT',
          effectiveFrom: dateOnly(input.effectiveFrom),
          note: input.note ?? null,
          createdById: ctx.userId,
        },
        include: LimitsService.include,
      });
      await this.audit.record({ ctx, entityType: 'LimitDefinition', entityId: l.id, action: 'LIMIT_DRAFTED', after: { ref, name: l.name, metric: l.metric, threshold: input.threshold, action: l.action } }, tx);
      return l;
    });
    return (await this.view([row]))[0];
  }

  async update(ctx: RequestContext, id: string, input: UpdateLimitInput) {
    const l = await this.load(id);
    if (l.status !== 'DRAFT') throw new ConflictException('Only a draft limit can be edited. Use "revise" to change an active limit.');
    const data: Prisma.LimitDefinitionUpdateInput = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.threshold !== undefined ? { threshold: input.threshold } : {}),
      ...(input.warnFraction !== undefined ? { warnFraction: input.warnFraction } : {}),
      ...(input.action !== undefined ? { action: input.action } : {}),
      ...(input.effectiveFrom !== undefined ? { effectiveFrom: dateOnly(input.effectiveFrom) } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
    };
    const row = await this.prisma.$transaction(async (tx) => {
      const u = await tx.limitDefinition.update({ where: { id }, data, include: LimitsService.include });
      await this.audit.record({ ctx, entityType: 'LimitDefinition', entityId: id, action: 'LIMIT_EDITED', before: { threshold: l.threshold.toNumber(), action: l.action }, after: { threshold: u.threshold.toNumber(), action: u.action } }, tx);
      return u;
    });
    return (await this.view([row]))[0];
  }

  /** New DRAFT version of an ACTIVE limit; the active one stays in force until the draft is approved. */
  async revise(ctx: RequestContext, id: string, input: UpdateLimitInput) {
    const l = await this.load(id);
    if (l.status !== 'ACTIVE') throw new ConflictException('Only an active limit can be revised.');
    const existing = await this.prisma.limitDefinition.findFirst({ where: { supersedesId: id, status: { in: ['DRAFT', 'PENDING_APPROVAL'] } } });
    if (existing) throw new ConflictException(`A revision (${existing.ref}) is already in progress for this limit.`);
    const ref = await this.refs.generic('LIM', 3);
    const row = await this.prisma.$transaction(async (tx) => {
      const n = await tx.limitDefinition.create({
        data: {
          ref,
          name: input.name ?? l.name,
          scope: l.scope,
          portfolioId: l.portfolioId,
          metric: l.metric,
          assetClass: l.assetClass,
          threshold: input.threshold ?? l.threshold,
          warnFraction: input.warnFraction ?? l.warnFraction,
          action: input.action ?? l.action,
          status: 'DRAFT',
          version: l.version + 1,
          supersedesId: l.id,
          effectiveFrom: input.effectiveFrom ? dateOnly(input.effectiveFrom) : todayUtc(),
          note: input.note ?? l.note,
          createdById: ctx.userId,
        },
        include: LimitsService.include,
      });
      await this.audit.record({ ctx, entityType: 'LimitDefinition', entityId: n.id, action: 'LIMIT_REVISION_DRAFTED', before: { ref: l.ref, threshold: l.threshold.toNumber(), action: l.action }, after: { ref, threshold: n.threshold.toNumber(), action: n.action, supersedes: l.ref } }, tx);
      return n;
    });
    return (await this.view([row]))[0];
  }

  async submit(ctx: RequestContext, id: string) {
    const l = await this.load(id);
    if (l.status !== 'DRAFT') throw new ConflictException(`Only a draft can be submitted (current status: ${l.status}).`);
    const row = await this.prisma.$transaction(async (tx) => {
      const u = await tx.limitDefinition.update({ where: { id }, data: { status: 'PENDING_APPROVAL', submittedById: ctx.userId, submittedAt: new Date() }, include: LimitsService.include });
      await this.audit.record({ ctx, entityType: 'LimitDefinition', entityId: id, action: 'LIMIT_SUBMITTED', before: { status: l.status }, after: { status: u.status, ref: u.ref } }, tx);
      return u;
    });
    return (await this.view([row]))[0];
  }

  async approve(ctx: RequestContext, id: string, note?: string) {
    const l = await this.load(id);
    if (l.status !== 'PENDING_APPROVAL') throw new ConflictException(`Only a limit pending approval can be approved (current status: ${l.status}).`);
    if (await this.settings.makerChecker('limits')) {
      if (l.createdById === ctx.userId || l.submittedById === ctx.userId) {
        throw new ForbiddenException('Independent approval required: you authored or submitted this limit and cannot approve it.');
      }
    }
    const row = await this.prisma.$transaction(async (tx) => {
      // retire the version in force for the same key (supersedes chain or any other active row)
      const retired = await tx.limitDefinition.updateMany({
        where: { status: 'ACTIVE', scope: l.scope, portfolioId: l.portfolioId, metric: l.metric, assetClass: l.assetClass, id: { not: id } },
        data: { status: 'RETIRED', retiredAt: new Date() },
      });
      const eff = l.effectiveFrom > todayUtc() ? l.effectiveFrom : todayUtc();
      const u = await tx.limitDefinition.update({ where: { id }, data: { status: 'ACTIVE', approvedById: ctx.userId, approvedAt: new Date(), effectiveFrom: eff, note: note ? `${l.note ? `${l.note}\n` : ''}Approver: ${note}` : l.note }, include: LimitsService.include });
      await this.audit.record({ ctx, entityType: 'LimitDefinition', entityId: id, action: 'LIMIT_APPROVED', before: { status: l.status }, after: { status: u.status, ref: u.ref, threshold: u.threshold.toNumber(), action: u.action }, metadata: { retiredPrevious: retired.count, note } }, tx);
      return u;
    });
    return (await this.view([row]))[0];
  }

  /** Approver sends a submitted limit back to draft with a reason. */
  async reject(ctx: RequestContext, id: string, reason: string) {
    const l = await this.load(id);
    if (l.status !== 'PENDING_APPROVAL') throw new ConflictException(`Only a limit pending approval can be returned (current status: ${l.status}).`);
    if (!reason || reason.trim().length < 3) throw new BadRequestException('A reason is required');
    const row = await this.prisma.$transaction(async (tx) => {
      const u = await tx.limitDefinition.update({ where: { id }, data: { status: 'DRAFT', note: `${l.note ? `${l.note}\n` : ''}Returned: ${reason.trim()}` }, include: LimitsService.include });
      await this.audit.record({ ctx, entityType: 'LimitDefinition', entityId: id, action: 'LIMIT_RETURNED', before: { status: l.status }, after: { status: u.status }, metadata: { reason } }, tx);
      return u;
    });
    return (await this.view([row]))[0];
  }

  async retire(ctx: RequestContext, id: string, reason: string) {
    const l = await this.load(id);
    if (l.status !== 'ACTIVE') throw new ConflictException(`Only an active limit can be retired (current status: ${l.status}).`);
    const row = await this.prisma.$transaction(async (tx) => {
      const u = await tx.limitDefinition.update({ where: { id }, data: { status: 'RETIRED', retiredAt: new Date(), note: `${l.note ? `${l.note}\n` : ''}Retired: ${reason}` }, include: LimitsService.include });
      await this.audit.record({ ctx, entityType: 'LimitDefinition', entityId: id, action: 'LIMIT_RETIRED', before: { status: l.status }, after: { status: u.status, ref: u.ref }, metadata: { reason } }, tx);
      return u;
    });
    return (await this.view([row]))[0];
  }

  /** Discard a draft that was never approved. */
  async remove(ctx: RequestContext, id: string) {
    const l = await this.load(id);
    if (l.status !== 'DRAFT') throw new ConflictException('Only a draft limit can be deleted.');
    await this.prisma.$transaction(async (tx) => {
      await tx.limitDefinition.delete({ where: { id } });
      await this.audit.record({ ctx, entityType: 'LimitDefinition', entityId: id, action: 'LIMIT_DRAFT_DELETED', before: { ref: l.ref, name: l.name } }, tx);
    });
    return { ok: true };
  }
}
