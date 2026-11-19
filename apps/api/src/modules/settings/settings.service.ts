import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PUBLIC_SETTING_KEYS, SETTING_DEFINITIONS, SETTING_KEYS, type MakerCheckerPolicy, type SettingKey, type SettingValue } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { PrismaService } from '../../common/prisma/prisma.service';

const TTL_MS = 30_000;

/**
 * Typed system settings (SystemSetting table). Every key is validated by its zod schema and falls back to its
 * default, so a database with no rows still works. Values are cached for 30s (and invalidated on write).
 */
@Injectable()
export class SettingsService {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  isKey(key: string): key is SettingKey {
    return (SETTING_KEYS as string[]).includes(key);
  }

  private parse<K extends SettingKey>(key: K, raw: unknown): SettingValue<K> {
    const def = SETTING_DEFINITIONS[key];
    const result = (def.schema as { safeParse: (v: unknown) => { success: boolean; data?: unknown } }).safeParse(raw);
    return (result.success ? result.data : def.defaults) as SettingValue<K>;
  }

  async get<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as SettingValue<K>;
    const row = await this.prisma.systemSetting.findUnique({ where: { key } });
    const value = row ? this.parse(key, row.value) : (SETTING_DEFINITIONS[key].defaults as SettingValue<K>);
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  /** True when the maker-checker policy requires an independent approver for the given area. */
  async makerChecker(area: keyof MakerCheckerPolicy): Promise<boolean> {
    const policy = await this.get('policy.makerChecker');
    return policy[area] === true;
  }

  /** Every setting with its definition, current value and who last changed it (admin screen). */
  async all() {
    const rows = await this.prisma.systemSetting.findMany();
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.updatedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return SETTING_KEYS.map((key) => {
      const row = byKey.get(key);
      const def = SETTING_DEFINITIONS[key];
      return {
        key,
        label: def.label,
        description: def.description,
        value: row ? this.parse(key, row.value) : def.defaults,
        defaults: def.defaults,
        isDefault: !row,
        updatedAt: row?.updatedAt ?? null,
        updatedBy: row?.updatedById ? (names.get(row.updatedById) ?? null) : null,
      };
    });
  }

  /** Settings every signed-in user may read (FX rates, market hours). */
  async publicSettings() {
    const out: Record<string, unknown> = {};
    for (const key of PUBLIC_SETTING_KEYS) out[key] = await this.get(key);
    return out;
  }

  async put(ctx: RequestContext, key: string, value: unknown) {
    if (!this.isKey(key)) throw new NotFoundException(`Unknown setting "${key}"`);
    const def = SETTING_DEFINITIONS[key];
    const parsed = (def.schema as { safeParse: (v: unknown) => { success: boolean; data?: unknown; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }).safeParse(value);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const i of parsed.error?.issues ?? []) errors[i.path.join('.') || '_'] ??= i.message;
      throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors });
    }
    const before = await this.get(key);
    const json = parsed.data as Prisma.InputJsonValue;
    await this.prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({ where: { key }, create: { key, value: json, updatedById: ctx.userId }, update: { value: json, updatedById: ctx.userId } });
      await this.audit.record({ ctx, entityType: 'SystemSetting', entityId: key, action: 'SETTING_CHANGED', before: { value: before }, after: { value: parsed.data }, metadata: { label: def.label } }, tx);
    });
    this.cache.delete(key);
    return { key, value: parsed.data };
  }
}
