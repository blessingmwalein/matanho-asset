import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { homePathFor, type OrgType } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { RateLimitedLog } from '../../common/filters/rate-limited-log';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  organisation: { id: string; name: string; type: OrgType };
  role: { key: string; name: string };
  permissions: string[];
  homePath: string;
  investorId?: string;
  companyId?: string;
}

export function toSessionUser(ctx: RequestContext): SessionUser {
  return {
    id: ctx.userId,
    name: ctx.name,
    email: ctx.email,
    organisation: { id: ctx.orgId, name: ctx.orgName, type: ctx.orgType },
    role: { key: String(ctx.roleKey), name: ctx.roleName },
    permissions: ctx.permissions,
    homePath: homePathFor(ctx.orgType),
    investorId: ctx.investorId,
    companyId: ctx.companyId,
  };
}

// A real bcrypt hash of a random string, used so unknown emails take the same time as wrong passwords.
const DUMMY_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKcEeO6x4kY9w0m6m8lq3m9Yb0n1o5kqk8q8e';

@Injectable()
export class AuthService {
  // sign-ins for an email nobody owns are anonymous noise: application log, rate limited, never the audit table (audit defect D10)
  private readonly unknownLoginLog = new RateLimitedLog(new Logger('Auth'));

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async login(email: string, password: string, ip?: string, userAgent?: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: {
        memberships: {
          where: { isPrimary: true },
          include: {
            role: true,
            organisation: { include: { investor: { select: { id: true } }, company: { select: { id: true } } } },
          },
          take: 1,
        },
      },
    });

    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    const membership = user?.memberships[0];
    if (!user || !ok || !membership || user.status !== 'ACTIVE') {
      if (user) {
        // a failed sign-in that names a known user is audited (best effort: the caller is refused either way)
        await this.audit.recordBestEffort({ entityType: 'User', entityId: user.id, action: 'LOGIN_FAILED', metadata: { email }, ip });
      } else {
        this.unknownLoginLog.warn(`login|${ip ?? 'unknown'}`, `Failed sign-in for an unknown account from ${ip ?? 'unknown ip'}`);
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    // Session length is a system setting (Admin → Settings); it applies to new sign-ins.
    const expiresInSeconds = (await this.settings.get('security.sessionMinutes')) * 60;
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
        ip: ip ?? null,
        userAgent: userAgent ?? null,
      },
      select: { id: true },
    });
    const accessToken = await this.jwt.signAsync({ sub: user.id, oid: membership.organisationId, sid: session.id }, { expiresIn: expiresInSeconds });

    const ctx: RequestContext = {
      userId: user.id,
      sessionId: session.id,
      email: user.email,
      name: user.name,
      orgId: membership.organisation.id,
      orgType: membership.organisation.type,
      orgName: membership.organisation.name,
      roleKey: membership.role.key,
      roleName: membership.role.name,
      permissions: membership.role.permissions,
      investorId: membership.organisation.investor?.id,
      companyId: membership.organisation.company?.id,
      ip,
    };
    await this.audit.recordBestEffort({ ctx, entityType: 'User', entityId: user.id, action: 'LOGIN', metadata: { sessionId: session.id } });
    return { accessToken, expiresInSeconds, user: toSessionUser(ctx) };
  }

  async logout(ctx: RequestContext) {
    if (ctx.sessionId) {
      await this.prisma.session.updateMany({
        where: { id: ctx.sessionId, userId: ctx.userId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'LOGOUT' },
      });
    }
    await this.audit.recordBestEffort({ ctx, entityType: 'User', entityId: ctx.userId, action: 'LOGOUT', metadata: { sessionId: ctx.sessionId ?? null } });
    return { ok: true };
  }

  async logoutEverywhere(ctx: RequestContext) {
    const revokedSessions = await this.revokeUserSessions(ctx.userId, 'LOGOUT_ALL_BY_USER');
    await this.audit.recordBestEffort({ ctx, entityType: 'User', entityId: ctx.userId, action: 'LOGOUT_ALL', metadata: { revokedSessions } });
    return { ok: true, revokedSessions };
  }

  async revokeUserSessions(userId: string, reason: string, tx?: Prisma.TransactionClient): Promise<number> {
    const db = tx ?? this.prisma;
    const revoked = await db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return revoked.count;
  }
}
