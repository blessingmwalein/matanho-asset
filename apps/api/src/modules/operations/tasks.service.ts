import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma, OperationsTask, OpsTaskStatus } from '@prisma/client';
import { z } from 'zod';
import { OPS_CATEGORIES, OPS_CATEGORY_LABELS, OPS_TASK_STATUSES, OPS_TASK_STATUS_LABELS, type CreateTaskInput, type UpdateTaskInput } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { dateOnly, toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { OPEN_TASK, TaskGenerator } from './task-generator.service';

/** `status=OPEN,IN_PROGRESS` (comma separated) or a single status. */
const statusFilter = z
  .string()
  .optional()
  .transform((s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
  .pipe(z.array(z.enum(OPS_TASK_STATUSES)).optional());

export const taskListSchema = z.object({
  status: statusFilter,
  category: z.enum(OPS_CATEGORIES).optional(),
  /** a user id, `me`, or `none` (unassigned) */
  ownerId: z.string().optional(),
  q: z.string().trim().max(100).optional(),
  source: z.enum(['generated', 'manual']).optional(),
});
export type TaskListQuery = z.infer<typeof taskListSchema>;

const TASK_INCLUDE = { dependsOn: { select: { id: true, ref: true, title: true, status: true } } } satisfies Prisma.OperationsTaskInclude;
type TaskRow = Prisma.OperationsTaskGetPayload<{ include: typeof TASK_INCLUDE }>;

const BLOCK_LINE = /^Blocked: .*$/m;
const withoutBlock = (d: string | null) => (d ?? '').replace(BLOCK_LINE, '').replace(/\n{2,}/g, '\n').trim();
const withBlock = (d: string | null, reason: string) => [withoutBlock(d), `Blocked: ${reason}`].filter(Boolean).join('\n');

const FINAL: OpsTaskStatus[] = ['DONE', 'CANCELLED'];
const TX = { maxWait: 10_000, timeout: 30_000 } as const;
const fail = (message: string, errors?: Record<string, string>) => new UnprocessableEntityException({ message, ...(errors ? { errors } : {}) });

/** Where a generated task's underlying work lives (deep link shown on the row). */
function hrefOf(t: Pick<OperationsTask, 'sourceType' | 'sourceId'>): string | null {
  switch (t.sourceType) {
    case 'ReconciliationException':
      return '/internal/operations/reconciliation';
    case 'Settlement':
      return '/internal/operations?tab=settlements';
    case 'CorporateAction':
      return '/internal/operations?tab=actions';
    case 'CapitalCall':
      return '/internal/private-markets';
    case 'Document':
      return t.sourceId ? `/internal/documents?doc=${t.sourceId}` : '/internal/documents';
    case 'Investor':
      return t.sourceId ? `/internal/investors/${t.sourceId}` : '/internal/investors';
    case 'Security':
      return '/internal/operations/market-data';
    default:
      return null;
  }
}

/**
 * Operations tasks (OPS-####): manual tasks plus the tasks the generator derives from live conditions. A task cannot be completed
 * while the task it depends on is not DONE. Every transition is guarded (409 from the wrong state) and audited in its transaction.
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly generator: TaskGenerator,
  ) {}

  // ── views ───────────────────────────────────────────────────────────────────
  private async names(ids: Array<string | null | undefined>) {
    const unique = Array.from(new Set(ids.filter((x): x is string => !!x)));
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private view(t: TaskRow, names: Map<string, string>) {
    const today = todayUtc();
    const blocked = t.description?.match(BLOCK_LINE)?.[0]?.slice('Blocked: '.length) ?? null;
    return {
      id: t.id,
      ref: t.ref,
      title: t.title,
      description: withoutBlock(t.description) || null,
      blockedReason: t.status === 'BLOCKED' ? blocked : null,
      category: t.category,
      categoryLabel: OPS_CATEGORY_LABELS[t.category],
      priority: t.priority,
      status: t.status,
      dueAt: t.dueAt ? toISODate(t.dueAt) : null,
      overdue: !!t.dueAt && t.dueAt < today && OPEN_TASK.includes(t.status),
      ownerId: t.ownerId,
      ownerName: t.ownerId ? (names.get(t.ownerId) ?? null) : null,
      dependsOn: t.dependsOn,
      generated: t.sourceKey !== null,
      sourceKey: t.sourceKey,
      href: hrefOf(t),
      completedAt: t.completedAt,
      createdBy: t.createdById ? (names.get(t.createdById) ?? null) : null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  }

  private async load(id: string): Promise<TaskRow> {
    const t = await this.prisma.operationsTask.findUnique({ where: { id }, include: TASK_INCLUDE });
    if (!t) throw new NotFoundException('Task not found');
    return t;
  }

  private async one(id: string) {
    const t = await this.load(id);
    return this.view(t, await this.names([t.ownerId, t.createdById]));
  }

  /** Active staff (asset-manager organisation) who can own a task or a case. */
  async owners() {
    const users = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', memberships: { some: { organisation: { type: 'ASSET_MANAGER' } } } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, memberships: { where: { isPrimary: true }, select: { role: { select: { name: true } } }, take: 1 } },
    });
    return { data: users.map((u) => ({ id: u.id, name: u.name, role: u.memberships[0]?.role.name ?? null })) };
  }

  // ── reads ───────────────────────────────────────────────────────────────────
  /** `opts.limit` replaces the page's cap of 500 rows (an export asks for the whole filtered result). */
  async list(ctx: RequestContext, q: TaskListQuery, opts?: { limit?: number }) {
    await this.generator.syncThrottled();
    const today = todayUtc();
    const owner = q.ownerId === 'me' ? ctx.userId : q.ownerId === 'none' ? null : q.ownerId;
    const where: Prisma.OperationsTaskWhereInput = {
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.ownerId ? { ownerId: owner } : {}),
      ...(q.source === 'generated' ? { sourceKey: { not: null } } : q.source === 'manual' ? { sourceKey: null } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { ref: { contains: q.q, mode: 'insensitive' } }, { description: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, grouped, overdue, unassigned] = await Promise.all([
      this.prisma.operationsTask.findMany({ where, include: TASK_INCLUDE, orderBy: [{ status: 'asc' }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], take: opts?.limit ?? 500 }),
      this.prisma.operationsTask.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.operationsTask.count({ where: { status: { in: OPEN_TASK }, dueAt: { lt: today } } }),
      this.prisma.operationsTask.count({ where: { status: { in: OPEN_TASK }, ownerId: null } }),
    ]);
    const names = await this.names(rows.flatMap((t) => [t.ownerId, t.createdById]));
    const n = (s: OpsTaskStatus) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    return {
      data: rows.map((t) => this.view(t, names)),
      counts: { open: n('OPEN'), inProgress: n('IN_PROGRESS'), blocked: n('BLOCKED'), done: n('DONE'), cancelled: n('CANCELLED'), overdue, unassigned },
      note: 'Generated tasks come from live conditions (reconciliation exceptions, settlements, dividends, capital calls, statements, KYC reviews, stale prices) and close themselves when the condition clears.',
    };
  }

  sync(ctx: RequestContext) {
    return this.generator.sync(ctx);
  }

  // ── writes ──────────────────────────────────────────────────────────────────
  private async assertOwner(ownerId: string) {
    const u = await this.prisma.user.findFirst({ where: { id: ownerId, status: 'ACTIVE', memberships: { some: { organisation: { type: 'ASSET_MANAGER' } } } }, select: { id: true } });
    if (!u) throw fail('Owner must be an active member of staff', { ownerId: 'Select an active staff member' });
  }

  /** The task a new dependency would point at must exist and must not lead back to `id` (no cycles). */
  private async assertDependency(dependsOnId: string, id?: string) {
    let cursor: string | null = dependsOnId;
    for (let i = 0; i < 25 && cursor; i += 1) {
      if (id && cursor === id) throw fail('A task cannot depend on itself or on a task that depends on it', { dependsOnId: 'This would create a circular dependency' });
      const row: { id: string; dependsOnId: string | null } | null = await this.prisma.operationsTask.findUnique({ where: { id: cursor }, select: { id: true, dependsOnId: true } });
      if (!row) throw fail('Dependency task not found', { dependsOnId: 'Select an existing task' });
      cursor = row.dependsOnId;
    }
  }

  async create(ctx: RequestContext, input: CreateTaskInput) {
    if (input.ownerId) await this.assertOwner(input.ownerId);
    if (input.dependsOnId) await this.assertDependency(input.dependsOnId);
    const ref = await this.refs.generic('OPS', 4);
    const row = await this.prisma.$transaction(async (tx) => {
      const t = await tx.operationsTask.create({
        data: {
          ref,
          title: input.title,
          description: input.description ?? null,
          category: input.category,
          priority: input.priority,
          dueAt: input.dueAt ? dateOnly(input.dueAt) : null,
          ownerId: input.ownerId ?? null,
          dependsOnId: input.dependsOnId ?? null,
          createdById: ctx.userId,
        },
        include: TASK_INCLUDE,
      });
      await this.audit.record({ ctx, entityType: 'OperationsTask', entityId: t.id, action: 'OPS_TASK_CREATED', after: { ref, title: t.title, category: t.category, priority: t.priority, ownerId: t.ownerId, dueAt: input.dueAt ?? null, dependsOn: t.dependsOn?.ref ?? null } }, tx);
      return t;
    }, TX);
    return this.view(row, await this.names([row.ownerId, row.createdById]));
  }

  /** Only the keys present in the body are applied (the update schema has no defaults, so an absent key never resets a stored value). */
  async update(ctx: RequestContext, id: string, input: UpdateTaskInput) {
    const t = await this.load(id);
    if (FINAL.includes(t.status)) throw new ConflictException(`Task ${t.ref} is ${OPS_TASK_STATUS_LABELS[t.status].toLowerCase()} and can no longer be edited.`);
    if (input.ownerId) await this.assertOwner(input.ownerId);
    if (input.dependsOnId) await this.assertDependency(input.dependsOnId, id);

    const data: Prisma.OperationsTaskUncheckedUpdateManyInput = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.category !== undefined) data.category = input.category;
    if (input.priority !== undefined) data.priority = input.priority;
    if (input.dueAt !== undefined) data.dueAt = input.dueAt ? dateOnly(input.dueAt) : null;
    if (input.ownerId !== undefined) data.ownerId = input.ownerId;
    if (input.dependsOnId !== undefined) data.dependsOnId = input.dependsOnId;
    if (input.description !== undefined) {
      const reason = t.status === 'BLOCKED' ? t.description?.match(BLOCK_LINE)?.[0]?.slice('Blocked: '.length) : undefined;
      data.description = (reason ? withBlock(input.description, reason) : input.description.trim()) || null;
    }
    const from = t.status;
    let to: OpsTaskStatus = t.status;
    if (input.status !== undefined && input.status !== t.status) {
      to = input.status;
      if (to === 'BLOCKED') throw fail('Use the block action and give a reason', { status: 'Blocking a task needs a reason' });
      const allowedFrom: Record<'OPEN' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED', OpsTaskStatus[]> = { OPEN: ['IN_PROGRESS', 'BLOCKED'], IN_PROGRESS: ['OPEN', 'BLOCKED'], DONE: ['OPEN', 'IN_PROGRESS'], CANCELLED: OPEN_TASK };
      if (!allowedFrom[to as keyof typeof allowedFrom].includes(from)) throw new ConflictException(`Task ${t.ref} is ${OPS_TASK_STATUS_LABELS[from].toLowerCase()}; it cannot move to ${OPS_TASK_STATUS_LABELS[to].toLowerCase()}.`);
      if (to === 'DONE') this.assertDependencyDone(t);
      data.status = to;
      if (to === 'DONE') data.completedAt = new Date();
      if (from === 'BLOCKED') data.description = withoutBlock(typeof data.description === 'string' ? data.description : t.description) || null;
    }
    if (Object.keys(data).length === 0) return this.view(t, await this.names([t.ownerId, t.createdById]));

    const row = await this.prisma.$transaction(async (tx) => {
      const res = await tx.operationsTask.updateMany({ where: { id, status: from }, data });
      if (res.count === 0) throw new ConflictException(`Task ${t.ref} changed while you were editing it. Reload and try again.`);
      const u = await tx.operationsTask.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE });
      await this.audit.record(
        {
          ctx,
          entityType: 'OperationsTask',
          entityId: id,
          action: to !== from ? 'OPS_TASK_STATUS_CHANGED' : 'OPS_TASK_UPDATED',
          before: { status: from, title: t.title, priority: t.priority, ownerId: t.ownerId, dueAt: t.dueAt ? toISODate(t.dueAt) : null, dependsOnId: t.dependsOnId },
          after: { status: u.status, title: u.title, priority: u.priority, ownerId: u.ownerId, dueAt: u.dueAt ? toISODate(u.dueAt) : null, dependsOnId: u.dependsOnId },
          metadata: { fields: Object.keys(input) },
        },
        tx,
      );
      return u;
    }, TX);
    return this.view(row, await this.names([row.ownerId, row.createdById]));
  }

  private assertDependencyDone(t: TaskRow) {
    if (t.dependsOn && t.dependsOn.status !== 'DONE') {
      throw new ConflictException(`Task ${t.ref} depends on ${t.dependsOn.ref} (${t.dependsOn.title}), which is ${OPS_TASK_STATUS_LABELS[t.dependsOn.status].toLowerCase()}. Complete that task first.`);
    }
  }

  private async move(ctx: RequestContext, id: string, action: 'start' | 'block' | 'complete' | 'cancel', reason?: string) {
    const t = await this.load(id);
    const rules = {
      start: { from: ['OPEN', 'BLOCKED'] as OpsTaskStatus[], to: 'IN_PROGRESS' as const, verb: 'started', audit: 'OPS_TASK_STARTED' },
      block: { from: ['OPEN', 'IN_PROGRESS'] as OpsTaskStatus[], to: 'BLOCKED' as const, verb: 'blocked', audit: 'OPS_TASK_BLOCKED' },
      complete: { from: ['OPEN', 'IN_PROGRESS'] as OpsTaskStatus[], to: 'DONE' as const, verb: 'completed', audit: 'OPS_TASK_COMPLETED' },
      cancel: { from: OPEN_TASK, to: 'CANCELLED' as const, verb: 'cancelled', audit: 'OPS_TASK_CANCELLED' },
    }[action];
    if (!rules.from.includes(t.status)) throw new ConflictException(`Task ${t.ref} is ${OPS_TASK_STATUS_LABELS[t.status].toLowerCase()}; it cannot be ${rules.verb}.`);
    if (action === 'complete') this.assertDependencyDone(t);
    const data: Prisma.OperationsTaskUncheckedUpdateManyInput = { status: rules.to };
    if (action === 'block') data.description = withBlock(t.description, reason ?? '');
    if (action === 'start' || action === 'complete') data.description = withoutBlock(t.description) || null;
    if (action === 'complete') data.completedAt = new Date();

    const row = await this.prisma.$transaction(async (tx) => {
      const res = await tx.operationsTask.updateMany({ where: { id, status: t.status }, data });
      if (res.count === 0) throw new ConflictException(`Task ${t.ref} changed while you were working on it. Reload and try again.`);
      const u = await tx.operationsTask.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE });
      await this.audit.record({ ctx, entityType: 'OperationsTask', entityId: id, action: rules.audit, before: { status: t.status }, after: { status: u.status, ref: u.ref }, metadata: { ...(reason ? { reason } : {}), generated: t.sourceKey !== null } }, tx);
      return u;
    }, TX);
    return this.view(row, await this.names([row.ownerId, row.createdById]));
  }

  start(ctx: RequestContext, id: string) {
    return this.move(ctx, id, 'start');
  }
  block(ctx: RequestContext, id: string, reason: string) {
    return this.move(ctx, id, 'block', reason);
  }
  complete(ctx: RequestContext, id: string) {
    return this.move(ctx, id, 'complete');
  }
  cancel(ctx: RequestContext, id: string) {
    return this.move(ctx, id, 'cancel');
  }

  /** Detail with the audit trail (used by the task drawer). */
  async get(id: string) {
    const [task, events] = await Promise.all([this.one(id), this.prisma.auditEvent.findMany({ where: { entityType: 'OperationsTask', entityId: id }, orderBy: { createdAt: 'desc' }, take: 30 })]);
    return { ...task, history: events.map((e) => ({ id: e.id, action: e.action, actor: e.actorEmail ?? 'System', at: e.createdAt })) };
  }
}
