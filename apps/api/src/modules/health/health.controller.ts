import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/auth/decorators';
import { DEMO_EMAILS, DEMO_GROUPS, demoPassword, type DemoGroup } from '../../common/config/demo';
import { env, isDemoMode } from '../../common/config/env';
import { productionWarnings } from '../../common/config/production-guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';

/** What the sign-in page needs to know before anyone is signed in. `demo.groups` / `demo.password` exist only in demo mode. */
export interface PublicConfig {
  demo: { enabled: false } | { enabled: true; password: string; groups: DemoGroup[] };
}

@ApiTags('Health')
@Controller()
@SkipThrottle()
export class HealthController {
  private demoCache: { at: number; groups: DemoGroup[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Render health check: also verifies the database connection. `warnings` lists unsafe production settings in plain words
   * (never a secret value); it is empty outside production and when the environment is sound.
   */
  @Get('health')
  @Public()
  async health() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'degraded', database: 'down' });
    }
    return {
      status: 'ok',
      service: 'matanho-nexus-api',
      database: 'up',
      storage: this.storage.activeDriver,
      environment: env.NODE_ENV,
      warnings: productionWarnings,
      time: new Date().toISOString(),
    };
  }

  /**
   * Public configuration for the sign-in page. Demo accounts are offered only in demo mode (NODE_ENV is not production, or
   * DEMO_LOGINS=true) and only for users that exist. Outside demo mode the answer is `{ demo: { enabled: false } }` and carries nothing else.
   * In demo mode the shared demo password travels with the list so the one-click buttons work; it is never part of the web bundle.
   */
  @Get('public-config')
  @Public()
  async publicConfig(): Promise<PublicConfig> {
    if (!isDemoMode) return { demo: { enabled: false } };
    return { demo: { enabled: true, password: demoPassword(env.DEMO_PASSWORD), groups: await this.demoGroups() } };
  }

  /** Demo accounts that exist and are active, cached for a minute (the sign-in page is public). */
  private async demoGroups(): Promise<DemoGroup[]> {
    const now = Date.now();
    if (this.demoCache && now - this.demoCache.at < 60_000) return this.demoCache.groups;
    let groups: DemoGroup[] = [];
    try {
      const rows = await this.prisma.user.findMany({ where: { email: { in: DEMO_EMAILS }, status: 'ACTIVE' }, select: { email: true } });
      const present = new Set(rows.map((r) => r.email));
      groups = DEMO_GROUPS.map((g) => ({ ...g, users: g.users.filter((u) => present.has(u.email)) })).filter((g) => g.users.length > 0);
    } catch {
      // database unreachable: no demo list (the sign-in form still works)
    }
    this.demoCache = { at: now, groups };
    return groups;
  }

  @Get()
  @Public()
  root() {
    return { service: 'matanho-nexus-api', docs: '/docs', health: '/health' };
  }
}
