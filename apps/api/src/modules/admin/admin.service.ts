import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { ADMIN_LOCKED_PERMISSIONS, ALL_PERMISSIONS, ROLE_KEYS, roleKeyFromName, type ListQuery, type createRoleSchema, type updateRoleSchema } from '@nexus/shared';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { env } from '../../common/config/env';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { AuthService } from '../auth/auth.service';
import { SettingsService } from '../settings/settings.service';

/** Permissions the Administrator role may never lose (prevents locking everyone out). */
export const ADMIN_LOCKED: string[] = [...ADMIN_LOCKED_PERMISSIONS];

type RoleWithCount = Prisma.RoleGetPayload<{ include: { _count: { select: { memberships: true } } } }>;
const roleRow = (r: RoleWithCount) => ({ id: r.id, key: r.key, name: r.name, description: r.description, orgType: r.orgType, permissions: r.permissions, userCount: r._count.memberships, isSystem: r.isSystem });
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((p) => b.includes(p));

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly appSettings: SettingsService,
    private readonly auth: AuthService,
  ) {}

  // ── users ────────────────────────────────────────────────────────────────
  async listUsers(q: ListQuery & { orgType?: string; status?: string }) {
    const where: Prisma.UserWhereInput = {
      ...(q.status ? { status: q.status as 'ACTIVE' | 'DISABLED' | 'INVITED' } : {}),
      ...(q.orgType ? { memberships: { some: { organisation: { type: q.orgType as never } } } } : {}),
      ...(q.q
        ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }, { memberships: { some: { organisation: { name: { contains: q.q, mode: 'insensitive' } } } } }] }
        : {}),
    };
    const orderBy = buildOrderBy<Prisma.UserOrderByWithRelationInput>(
      q,
      { name: (d) => ({ name: d }), email: (d) => ({ email: d }), status: (d) => ({ status: d }), lastLoginAt: (d) => ({ lastLoginAt: d }) },
      { createdAt: 'desc' },
    );
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy,
        ...pageArgs(q),
        include: { memberships: { where: { isPrimary: true }, include: { organisation: { select: { id: true, name: true, type: true } }, role: { select: { id: true, key: true, name: true } } } } },
      }),
      this.prisma.user.count({ where }),
    ]);
    return paged(
      rows.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        status: u.status,
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
        organisation: u.memberships[0]?.organisation ?? null,
        role: u.memberships[0]?.role ?? null,
      })),
      total,
      q,
    );
  }

  async createUser(ctx: RequestContext, body: { email: string; name: string; organisationId: string; roleKey: string; password: string }) {
    const [org, role] = await Promise.all([
      this.prisma.organisation.findUnique({ where: { id: body.organisationId } }),
      this.prisma.role.findUnique({ where: { key: body.roleKey } }),
    ]);
    if (!org) throw new NotFoundException('Organisation not found');
    if (!role) throw new NotFoundException('Role not found');
    if (role.orgType !== org.type) throw new BadRequestException(`The ${role.name} role cannot be assigned to a ${org.type.toLowerCase().replace('_', ' ')} organisation.`);
    const email = body.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('A user with this email already exists');

    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { email, name: body.name, passwordHash: await bcrypt.hash(body.password, 10), status: 'ACTIVE' } });
      await tx.organisationMembership.create({ data: { userId: u.id, organisationId: org.id, roleId: role.id, isPrimary: true } });
      await this.audit.record({ ctx, entityType: 'User', entityId: u.id, action: 'USER_CREATED', after: { email, name: body.name, organisation: org.name, role: role.key } }, tx);
      return u;
    });
    return { id: user.id, email: user.email };
  }

  async updateUser(ctx: RequestContext, id: string, body: { name?: string; status?: 'ACTIVE' | 'DISABLED'; roleKey?: string; password?: string }) {
    const user = await this.prisma.user.findUnique({ where: { id }, include: { memberships: { where: { isPrimary: true }, include: { role: true, organisation: true } } } });
    if (!user) throw new NotFoundException('User not found');
    const m = user.memberships[0];
    if (id === ctx.userId && (body.status === 'DISABLED' || (body.roleKey && body.roleKey !== m?.role.key))) {
      throw new ForbiddenException('You cannot disable or change the role of your own account.');
    }
    const nextRoleKey = body.roleKey;
    const roleChanged = !!nextRoleKey && !!m && nextRoleKey !== m.role.key;
    const statusChangedToDisabled = body.status === 'DISABLED' && user.status !== 'DISABLED';
    const passwordChanged = !!body.password;
    const sessionRevokeReasons: string[] = [];
    if (passwordChanged) sessionRevokeReasons.push('PASSWORD_RESET');
    if (statusChangedToDisabled) sessionRevokeReasons.push('USER_DISABLED');
    if (roleChanged) sessionRevokeReasons.push('ROLE_CHANGED');

    const before = { name: user.name, status: user.status, role: m?.role.key };
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { ...(body.name ? { name: body.name } : {}), ...(body.status ? { status: body.status } : {}), ...(body.password ? { passwordHash: await bcrypt.hash(body.password, 10) } : {}) },
      });
      if (roleChanged && m) {
        const role = await tx.role.findUnique({ where: { key: nextRoleKey! } });
        if (!role) throw new NotFoundException('Role not found');
        if (role.orgType !== m.organisation.type) throw new BadRequestException('That role does not apply to this organisation type');
        await tx.organisationMembership.update({ where: { id: m.id }, data: { roleId: role.id } });
      }
      if (sessionRevokeReasons.length) {
        await this.auth.revokeUserSessions(id, `ADMIN_UPDATE:${sessionRevokeReasons.join('+')}`, tx);
      }
      await this.audit.record(
        { ctx, entityType: 'User', entityId: id, action: body.password ? 'USER_PASSWORD_RESET' : 'USER_UPDATED', before, after: { name: body.name ?? user.name, status: body.status ?? user.status, role: body.roleKey ?? m?.role.key }, metadata: body.password ? { passwordChanged: true } : undefined },
        tx,
      );
    });
    return { ok: true };
  }

  async revokeUserSessions(ctx: RequestContext, userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('User not found');
    const revokedSessions = await this.auth.revokeUserSessions(userId, 'ADMIN_REVOKE_ALL_SESSIONS');
    await this.audit.recordBestEffort({
      ctx,
      entityType: 'User',
      entityId: userId,
      action: 'USER_SESSIONS_REVOKED',
      metadata: { revokedSessions },
    });
    return { ok: true, revokedSessions };
  }

  organisations() {
    return this.prisma.organisation.findMany({ select: { id: true, name: true, type: true }, orderBy: [{ type: 'asc' }, { name: 'asc' }] });
  }

  // ── roles ────────────────────────────────────────────────────────────────
  async listRoles() {
    const roles = await this.prisma.role.findMany({ include: { _count: { select: { memberships: true } } }, orderBy: [{ orgType: 'asc' }, { name: 'asc' }] });
    return roles.map(roleRow);
  }

  private assertKnownPermissions(permissions: string[]) {
    const unknown = permissions.filter((p) => !(ALL_PERMISSIONS as string[]).includes(p));
    if (unknown.length) throw new BadRequestException(`Unknown permission(s): ${unknown.join(', ')}`);
  }

  /** 400 in the same shape the zod pipe uses, so the form shows it under the field. */
  private fieldError(field: string, message: string): never {
    throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors: { [field]: message } });
  }

  /** Custom roles are for Matanho staff only: the key is slugged from the name and must be unique. */
  async createRole(ctx: RequestContext, body: z.infer<typeof createRoleSchema>) {
    const key = roleKeyFromName(body.name);
    if (key.length < 3) this.fieldError('name', 'Use at least three letters or digits in the name');
    if ((ROLE_KEYS as readonly string[]).includes(key)) throw new ConflictException(`"${body.name}" is reserved for a system role. Choose a different name.`);
    const [byKey, byName, clone] = await Promise.all([
      this.prisma.role.findUnique({ where: { key } }),
      this.prisma.role.findFirst({ where: { name: { equals: body.name, mode: 'insensitive' } } }),
      body.cloneFromId ? this.prisma.role.findUnique({ where: { id: body.cloneFromId } }) : Promise.resolve(null),
    ]);
    if (byKey || byName) throw new ConflictException(`A role named "${(byName ?? byKey)!.name}" already exists. Choose a different name.`);
    if (body.cloneFromId && !clone) throw new NotFoundException('The role to copy was not found');
    if (clone && clone.orgType !== 'ASSET_MANAGER') throw new BadRequestException('Only staff roles can be copied.');

    const permissions = Array.from(new Set(body.permissions ?? clone?.permissions ?? [])).sort();
    this.assertKnownPermissions(permissions);
    if (permissions.some((p) => p.startsWith('portal.'))) throw new BadRequestException('Custom staff roles cannot hold portal permissions.');

    const role = await this.prisma.$transaction(async (tx) => {
      const created = await tx.role.create({
        data: { key, name: body.name, description: body.description || null, orgType: 'ASSET_MANAGER', permissions, isSystem: false },
        include: { _count: { select: { memberships: true } } },
      });
      await this.audit.record(
        { ctx, entityType: 'Role', entityId: created.id, action: 'ROLE_CREATED', after: { key, name: body.name, description: body.description ?? null, permissions }, metadata: { custom: true, ...(clone ? { clonedFrom: clone.key } : {}) } },
        tx,
      );
      return created;
    });
    return roleRow(role);
  }

  /** Name, description and permissions. The key never changes. Takes effect on the affected users' next request. */
  async updateRole(ctx: RequestContext, id: string, body: z.infer<typeof updateRoleSchema>) {
    const role = await this.prisma.role.findUnique({ where: { id }, include: { _count: { select: { memberships: true } } } });
    if (!role) throw new NotFoundException('Role not found');

    let permissions: string[] | undefined;
    if (body.permissions !== undefined) {
      this.assertKnownPermissions(body.permissions);
      if (role.key === 'ADMIN') {
        const missing = ADMIN_LOCKED.filter((p) => !body.permissions!.includes(p));
        if (missing.length) throw new ForbiddenException(`The Administrator role must keep: ${missing.join(', ')}`);
      }
      // external roles may only hold their own portal permission
      if (role.orgType !== 'ASSET_MANAGER' && body.permissions.some((p) => !p.startsWith('portal.'))) {
        throw new BadRequestException('External roles can only hold portal permissions.');
      }
      permissions = Array.from(new Set(body.permissions)).sort();
    }

    const nameChanged = body.name !== undefined && body.name !== role.name;
    if (nameChanged) {
      const clash = await this.prisma.role.findFirst({ where: { id: { not: id }, name: { equals: body.name, mode: 'insensitive' } } });
      if (clash) throw new ConflictException(`A role named "${clash.name}" already exists.`);
    }
    const descriptionChanged = body.description !== undefined && (body.description || null) !== (role.description ?? null);
    const permissionsChanged = permissions !== undefined && !sameSet(permissions, role.permissions);
    if (!nameChanged && !descriptionChanged && !permissionsChanged) return { ok: true, changed: false, role: roleRow(role) };

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.role.update({
        where: { id },
        data: {
          ...(permissionsChanged ? { permissions } : {}),
          ...(nameChanged ? { name: body.name } : {}),
          ...(descriptionChanged ? { description: body.description || null } : {}),
        },
        include: { _count: { select: { memberships: true } } },
      });
      if (permissionsChanged) {
        await this.audit.record(
          {
            ctx,
            entityType: 'Role',
            entityId: id,
            action: 'ROLE_PERMISSIONS_CHANGED',
            before: { permissions: role.permissions },
            after: { permissions },
            metadata: { role: role.key, usersAffected: role._count.memberships, added: permissions!.filter((p) => !role.permissions.includes(p)), removed: role.permissions.filter((p) => !permissions!.includes(p)) },
          },
          tx,
        );
      }
      if (nameChanged || descriptionChanged) {
        await this.audit.record(
          { ctx, entityType: 'Role', entityId: id, action: 'ROLE_UPDATED', before: { name: role.name, description: role.description }, after: { name: next.name, description: next.description }, metadata: { role: role.key } },
          tx,
        );
      }
      return next;
    });
    return { ok: true, changed: true, role: roleRow(updated) };
  }

  /** Custom roles only, and only when nobody holds them. System roles are edited, never deleted. */
  async deleteRole(ctx: RequestContext, id: string) {
    const role = await this.prisma.role.findUnique({ where: { id }, include: { _count: { select: { memberships: true } } } });
    if (!role) throw new NotFoundException('Role not found');
    if (role.isSystem) throw new ForbiddenException('System roles cannot be deleted. Remove their permissions instead.');
    const holders = role._count.memberships;
    if (holders > 0) throw new ConflictException(`${holders} user${holders === 1 ? '' : 's'} still hold the ${role.name} role. Move them to another role first.`);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.role.delete({ where: { id } });
        await this.audit.record({ ctx, entityType: 'Role', entityId: id, action: 'ROLE_DELETED', before: { key: role.key, name: role.name, description: role.description, permissions: role.permissions }, metadata: { custom: true } }, tx);
      });
    } catch (e) {
      // a user was given the role between the check and the delete
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') throw new ConflictException('A user was just given this role. Move them to another role first.');
      throw e;
    }
    return { ok: true };
  }

  /** Catalogue grouped by area for the permission editor. */
  permissionCatalogue() {
    const groups = new Map<string, string[]>();
    for (const p of ALL_PERMISSIONS) {
      const area = p.split('.')[0]!;
      groups.set(area, [...(groups.get(area) ?? []), p]);
    }
    return Array.from(groups, ([area, permissions]) => ({ area, permissions }));
  }

  // ── audit viewer ─────────────────────────────────────────────────────────
  async listAudit(q: ListQuery & { entityType?: string; action?: string; actorId?: string; from?: string; to?: string }) {
    const where: Prisma.AuditEventWhereInput = {
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.action ? { action: { contains: q.action, mode: 'insensitive' } } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(`${q.to}T23:59:59.999Z`) } : {}) } } : {}),
      ...(q.q ? { OR: [{ action: { contains: q.q, mode: 'insensitive' } }, { actorEmail: { contains: q.q, mode: 'insensitive' } }, { entityId: { contains: q.q, mode: 'insensitive' } }, { entityType: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditEvent.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
      this.prisma.auditEvent.count({ where }),
    ]);
    return paged(rows, total, q);
  }

  async auditEntityTypes() {
    const rows = await this.prisma.auditEvent.groupBy({ by: ['entityType'], _count: { _all: true }, orderBy: { entityType: 'asc' } });
    return rows.map((r) => ({ entityType: r.entityType, count: r._count._all }));
  }

  // ── settings (read-only system overview) ─────────────────────────────────
  async settings() {
    let database = 'up';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }
    const [users, organisations, investors, portfolios, documents, auditEvents, presentationFx, sessionMinutes] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.organisation.count(),
      this.prisma.investor.count({ where: { isHouse: false } }),
      this.prisma.portfolio.count(),
      this.prisma.document.count(),
      this.prisma.auditEvent.count(),
      this.appSettings.get('fx.presentation'),
      this.appSettings.get('security.sessionMinutes'),
    ]);
    return {
      environment: env.NODE_ENV,
      version: '0.1.0-mvp',
      database,
      storageDriver: this.storage.activeDriver,
      jwtExpiresIn: env.JWT_EXPIRES_IN,
      sessionMinutes,
      presentationFx,
      counts: { users, organisations, investors, portfolios, documents, auditEvents },
      notes: [
        'Valuation model is simplified: market value = quantity × price. No accruals, fees, FX translation or time-weighted returns.',
        'FX rates shown to investors are indicative presentation rates only and are not used in any valuation.',
        'Email delivery, scheduled reports, external screening and broker integrations are out of MVP scope.',
      ],
    };
  }
}
