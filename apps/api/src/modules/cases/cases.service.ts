import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { CaseSeverity, CaseStatus, ComplianceCase, Prisma } from '@prisma/client';
import { z } from 'zod';
import { CASE_SEVERITIES, CASE_STATUSES, CASE_STATUS_LABELS, CASE_TYPES, CASE_TYPE_LABELS, type CreateCaseInput, type UpdateCaseInput } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { dateOnly, toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CaseGenerator, OPEN_CASE } from './case-generator.service';

/**  (comma separated) or a single value. */
const split = (s: string | undefined) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined);
const statusFilter = z.string().optional().transform(split).pipe(z.array(z.enum(CASE_STATUSES)).optional());
const severityFilter = z.string().optional().transform(split).pipe(z.array(z.enum(CASE_SEVERITIES)).optional());
const typeFilter = z.string().optional().transform(split).pipe(z.array(z.enum(CASE_TYPES)).optional());

export const caseListSchema = z.object({
  status: statusFilter,
  severity: severityFilter,
  type: typeFilter,
  /** a user id, `me`, or `none` (unassigned) */
  ownerId: z.string().optional(),
  q: z.string().trim().max(100).optional(),
});
export type CaseListQuery = z.infer<typeof caseListSchema>;

const TX = { maxWait: 10_000, timeout: 30_000 } as const;
const fail = (message: string, errors?: Record<string, string>) => new UnprocessableEntityException({ message, ...(errors ? { errors } : {}) });

function hrefOf(c: Pick<ComplianceCase, 'entityType' | 'entityId'>): string | null {
  if (c.entityType === 'LimitDefinition') return '/internal/risk';
  if (c.entityType === 'Investor' && c.entityId) return `/internal/investors/${c.entityId}`;
  return null;
}

/**
 * Compliance cases (CASE-####): opened by people or by the generator (limit breach, overdue KYC), worked through OPEN, IN_REVIEW and
 * ESCALATED, and closed with a resolution. Closed is final (409 on any further change). Every transition is audited in its transaction.
 */
@Injectable()
export class CasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly generator: CaseGenerator,
    private readonly notifications: NotificationsService,
  ) {}

  private async names(ids: Array<string | null | undefined>) {
    const unique = Array.from(new Set(ids.filter((x): x is string => !!x)));
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private view(c: ComplianceCase, names: Map<string, string>) {
    const today = todayUtc();
    return {
      id: c.id,
      ref: c.ref,
      type: c.type,
      typeLabel: CASE_TYPE_LABELS[c.type],
      severity: c.severity,
      status: c.status,
      subject: c.subject,
      detail: c.detail,
      ownerId: c.ownerId,
      ownerName: c.ownerId ? (names.get(c.ownerId) ?? null) : null,
      dueAt: c.dueAt ? toISODate(c.dueAt) : null,
      overdue: !!c.dueAt && c.dueAt < today && OPEN_CASE.includes(c.status),
      resolution: c.resolution,
      closedAt: c.closedAt,
      closedBy: c.closedById ? (names.get(c.closedById) ?? null) : c.status === 'CLOSED' && c.sourceKey ? 'System (condition cleared)' : null,
      auto: c.sourceKey !== null,
      sourceKey: c.sourceKey,
      entityType: c.entityType,
      entityId: c.entityId,
      href: hrefOf(c),
      ageDays: Math.max(0, Math.round(((c.closedAt ?? new Date()).getTime() - c.createdAt.getTime()) / 86_400_000)),
      createdBy: c.createdById ? (names.get(c.createdById) ?? null) : c.sourceKey ? 'System' : null,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }

  private async load(id: string): Promise<ComplianceCase> {
    const c = await this.prisma.complianceCase.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Case not found');
    return c;
  }

  private async one(c: ComplianceCase) {
    return this.view(c, await this.names([c.ownerId, c.createdById, c.closedById]));
  }

  async owners() {
    const users = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', memberships: { some: { organisation: { type: 'ASSET_MANAGER' } } } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, memberships: { where: { isPrimary: true }, select: { role: { select: { name: true } } }, take: 1 } },
    });
    return { data: users.map((u) => ({ id: u.id, name: u.name, role: u.memberships[0]?.role.name ?? null })) };
  }

  async list(ctx: RequestContext, q: CaseListQuery) {
    await this.generator.syncThrottled();
    const today = todayUtc();
    const owner = q.ownerId === 'me' ? ctx.userId : q.ownerId === 'none' ? null : q.ownerId;
    const where: Prisma.ComplianceCaseWhereInput = {
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.severity?.length ? { severity: { in: q.severity } } : {}),
      ...(q.type?.length ? { type: { in: q.type } } : {}),
      ...(q.ownerId ? { ownerId: owner } : {}),
      ...(q.q ? { OR: [{ subject: { contains: q.q, mode: 'insensitive' } }, { ref: { contains: q.q, mode: 'insensitive' } }, { detail: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, byStatus, openBySeverity, overdue] = await Promise.all([
      this.prisma.complianceCase.findMany({ where, orderBy: [{ status: 'asc' }, { severity: 'desc' }, { createdAt: 'desc' }], take: 500 }),
      this.prisma.complianceCase.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.complianceCase.groupBy({ by: ['severity'], where: { status: { in: OPEN_CASE } }, _count: { _all: true } }),
      this.prisma.complianceCase.count({ where: { status: { in: OPEN_CASE }, dueAt: { lt: today } } }),
    ]);
    const names = await this.names(rows.flatMap((c) => [c.ownerId, c.createdById, c.closedById]));
    const n = (s: CaseStatus) => byStatus.find((g) => g.status === s)?._count._all ?? 0;
    const sev = (s: CaseSeverity) => openBySeverity.find((g) => g.severity === s)?._count._all ?? 0;
    return {
      data: rows.map((c) => this.view(c, names)),
      counts: { open: n('OPEN'), inReview: n('IN_REVIEW'), escalated: n('ESCALATED'), closed: n('CLOSED'), active: n('OPEN') + n('IN_REVIEW') + n('ESCALATED'), overdue, critical: sev('CRITICAL'), high: sev('HIGH'), medium: sev('MEDIUM'), low: sev('LOW') },
      note: 'Limit-breach and overdue-KYC cases open automatically and close themselves when the condition clears. A case that a person closes stays closed.',
    };
  }

  sync(ctx: RequestContext) {
    return this.generator.sync(ctx);
  }

  async get(id: string) {
    const c = await this.load(id);
    const events = await this.prisma.auditEvent.findMany({ where: { entityType: 'ComplianceCase', entityId: id }, orderBy: { createdAt: 'desc' }, take: 30 });
    return { ...(await this.one(c)), history: events.map((e) => ({ id: e.id, action: e.action, actor: e.actorEmail ?? 'System', at: e.createdAt })) };
  }

  private async assertOwner(ownerId: string) {
    const u = await this.prisma.user.findFirst({ where: { id: ownerId, status: 'ACTIVE', memberships: { some: { organisation: { type: 'ASSET_MANAGER' } } } }, select: { id: true } });
    if (!u) throw fail('Owner must be an active member of staff', { ownerId: 'Select an active staff member' });
  }

  async create(ctx: RequestContext, input: CreateCaseInput) {
    if (input.ownerId) await this.assertOwner(input.ownerId);
    const ref = await this.refs.generic('CASE', 4);
    const row = await this.prisma.$transaction(async (tx) => {
      const c = await tx.complianceCase.create({
        data: { ref, type: input.type, severity: input.severity, status: 'OPEN', subject: input.subject, detail: input.detail ?? null, ownerId: input.ownerId ?? null, dueAt: input.dueAt ? dateOnly(input.dueAt) : null, createdById: ctx.userId },
      });
      await this.audit.record({ ctx, entityType: 'ComplianceCase', entityId: c.id, action: 'CASE_OPENED', after: { ref, type: c.type, severity: c.severity, subject: c.subject, ownerId: c.ownerId, dueAt: input.dueAt ?? null } }, tx);
      if (c.severity === 'CRITICAL' || c.severity === 'HIGH') {
        await this.notifications.notifyStaff({ type: 'COMPLIANCE_CASE', title: `${ref}: ${c.subject}`, body: c.detail?.slice(0, 240), link: '/internal/risk?tab=cases', entityType: 'ComplianceCase', entityId: c.id }, tx);
      }
      return c;
    }, TX);
    return this.one(row);
  }

  /** Only the keys present in the body are applied (the update schema has no defaults). A note is appended to the case detail with the author and date. */
  async update(ctx: RequestContext, id: string, input: UpdateCaseInput) {
    const c = await this.load(id);
    if (c.status === 'CLOSED') throw new ConflictException(`${c.ref} is closed and can no longer be changed.`);
    if (input.ownerId) await this.assertOwner(input.ownerId);
    const data: Prisma.ComplianceCaseUncheckedUpdateManyInput = {};
    if (input.status !== undefined) data.status = input.status;
    if (input.severity !== undefined) data.severity = input.severity;
    if (input.ownerId !== undefined) data.ownerId = input.ownerId;
    if (input.dueAt !== undefined) data.dueAt = input.dueAt ? dateOnly(input.dueAt) : null;
    if (input.note) data.detail = [c.detail, `[${toISODate(new Date())} · ${ctx.name}] ${input.note}`].filter(Boolean).join('\n');
    if (Object.keys(data).length === 0) return this.one(c);

    const row = await this.prisma.$transaction(async (tx) => {
      const res = await tx.complianceCase.updateMany({ where: { id, status: { not: 'CLOSED' } }, data });
      if (res.count === 0) throw new ConflictException(`${c.ref} was closed by someone else. Reload to see its resolution.`);
      const u = await tx.complianceCase.findUniqueOrThrow({ where: { id } });
      await this.audit.record(
        {
          ctx,
          entityType: 'ComplianceCase',
          entityId: id,
          action: input.status !== undefined && input.status !== c.status ? 'CASE_STATUS_CHANGED' : 'CASE_UPDATED',
          before: { status: c.status, severity: c.severity, ownerId: c.ownerId, dueAt: c.dueAt ? toISODate(c.dueAt) : null },
          after: { status: u.status, severity: u.severity, ownerId: u.ownerId, dueAt: u.dueAt ? toISODate(u.dueAt) : null },
          metadata: { fields: Object.keys(input), ...(input.note ? { note: input.note } : {}) },
        },
        tx,
      );
      if (input.status === 'ESCALATED' && c.status !== 'ESCALATED') {
        await this.notifications.notifyStaff({ type: 'COMPLIANCE_CASE', title: `${c.ref} escalated`, body: c.subject, link: '/internal/risk?tab=cases', entityType: 'ComplianceCase', entityId: id }, tx);
      }
      return u;
    }, TX);
    return this.one(row);
  }

  async close(ctx: RequestContext, id: string, resolution: string) {
    const c = await this.load(id);
    if (c.status === 'CLOSED') throw new ConflictException(`${c.ref} is already closed.`);
    const row = await this.prisma.$transaction(async (tx) => {
      const res = await tx.complianceCase.updateMany({ where: { id, status: { not: 'CLOSED' } }, data: { status: 'CLOSED', resolution, closedAt: new Date(), closedById: ctx.userId } });
      if (res.count === 0) throw new ConflictException(`${c.ref} was closed by someone else. Reload to see its resolution.`);
      const u = await tx.complianceCase.findUniqueOrThrow({ where: { id } });
      await this.audit.record({ ctx, entityType: 'ComplianceCase', entityId: id, action: 'CASE_CLOSED', before: { status: c.status }, after: { status: 'CLOSED', ref: c.ref, resolution }, metadata: { auto: c.sourceKey !== null, statusLabel: CASE_STATUS_LABELS[c.status] } }, tx);
      return u;
    }, TX);
    return this.one(row);
  }
}
