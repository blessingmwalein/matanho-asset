import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { printChanges, syncRoles } from './role-defaults';

/**
 * `npm run roles:sync` (also runs after `prisma migrate deploy` in the start script):
 * - creates any system role that is missing from the database (never changes an existing one)
 * - merges the permissions introduced since (Phase 3, Wave 1) into the EXISTING roles, only where the default
 *   role definition grants them
 * - only adds, never removes; a permission an administrator already removed from a role (per the audit trail) is not re-granted
 * - safe to run repeatedly
 * Taking approval authority away from the Administrator is a separate, explicit command: `npm run roles:apply-defaults`.
 */
async function main() {
  const prisma = new PrismaClient();
  try {
    const changes = await syncRoles(prisma, { demoteAdmin: false, dryRun: false, source: 'roles:sync' });
    printChanges(changes, false);
    // eslint-disable-next-line no-console
    console.log(changes.length ? `Roles synced (${changes.length} change${changes.length === 1 ? '' : 's'}).` : 'Roles already up to date.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});
