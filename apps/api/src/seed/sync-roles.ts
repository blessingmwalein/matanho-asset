import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PHASE3_PERMISSIONS, ROLE_DEFINITIONS } from '@nexus/shared';

/**
 * `npm run roles:sync`: merges the permissions introduced in Phase 3 into the EXISTING database roles.
 * - only adds, never removes (administrator edits to older permissions are untouched)
 * - only the Phase 3 permissions that the default role definition grants
 * - safe to run repeatedly (also runs after `prisma migrate deploy` in the start script)
 */
async function main() {
  const prisma = new PrismaClient();
  try {
    let changed = 0;
    for (const def of ROLE_DEFINITIONS) {
      const role = await prisma.role.findUnique({ where: { key: def.key } });
      if (!role) continue;
      const wanted = def.permissions.filter((p) => PHASE3_PERMISSIONS.includes(p));
      const missing = wanted.filter((p) => !role.permissions.includes(p));
      if (!missing.length) continue;
      await prisma.role.update({ where: { id: role.id }, data: { permissions: Array.from(new Set([...role.permissions, ...missing])).sort() } });
      changed++;
      // eslint-disable-next-line no-console
      console.log(`  • ${def.key}: +${missing.length} (${missing.join(', ')})`);
    }
    // eslint-disable-next-line no-console
    console.log(changed ? `Roles synced (${changed} updated).` : 'Roles already up to date.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});
