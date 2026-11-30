import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { ADMIN_WITHHELD_PERMISSIONS, ROLE_DEFINITIONS } from '@nexus/shared';
import { printChanges, syncRoles } from './role-defaults';

/**
 * `npm run roles:apply-defaults [-- --dry-run]`: explicit, idempotent and audited. Brings an EXISTING database in line
 * with the Consolidation Wave 1 role model (client ruling C11, no implicit administrator approval):
 *   1. creates every system role from the shared definitions that is missing (the V1 vocabulary: Portfolio Manager,
 *      Dealer, Order Checker, Operations Maker/Checker, Compliance Checker, ...);
 *   2. tops up newly introduced permissions on existing system roles (additive, as `roles:sync` does);
 *   3. REMOVES from the existing Administrator role the six approval permissions and the three business-making
 *      permissions that make administration a blocking segregation-of-duties conflict (the exact list is printed).
 * Nothing else is removed, no user or custom role is touched, and a second run changes nothing. Every change writes an
 * audit event (actor SYSTEM, source `roles:apply-defaults`). `--dry-run` prints the plan and writes nothing.
 */
async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const prisma = new PrismaClient();
  try {
    // eslint-disable-next-line no-console
    console.log(`${dryRun ? 'DRY RUN - nothing will be written. ' : ''}Applying default roles (${ROLE_DEFINITIONS.length} system roles defined).`);
    // eslint-disable-next-line no-console
    console.log(`Administrator is stripped of: ${ADMIN_WITHHELD_PERMISSIONS.join(', ')}`);
    const changes = await syncRoles(prisma, { demoteAdmin: true, dryRun, source: 'roles:apply-defaults' });
    printChanges(changes, dryRun);
    // eslint-disable-next-line no-console
    console.log(changes.length ? `${dryRun ? 'Would apply' : 'Applied'} ${changes.length} change${changes.length === 1 ? '' : 's'}.` : 'Roles already match the defaults. Nothing to do.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});
