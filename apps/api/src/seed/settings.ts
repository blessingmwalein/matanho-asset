import { Prisma } from '@prisma/client';
import { SETTING_DEFINITIONS, SETTING_KEYS } from '@nexus/shared';
import type { SeedContext } from './seed-context';

/** Writes default values for every registered setting that has no row yet (never overwrites edits). */
export async function seedSettings(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  let created = 0;
  for (const key of SETTING_KEYS) {
    const exists = await prisma.systemSetting.findUnique({ where: { key } });
    if (exists) continue;
    await prisma.systemSetting.create({ data: { key, value: SETTING_DEFINITIONS[key].defaults as unknown as Prisma.InputJsonValue } });
    created++;
  }
  ctx.log(`system settings: ${created} default(s) written, ${SETTING_KEYS.length - created} already present`);
}
