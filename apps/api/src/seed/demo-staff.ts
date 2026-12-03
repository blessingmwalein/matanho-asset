import * as bcrypt from 'bcryptjs';
import { env } from '../common/config/env';
import { V1_DEMO_STAFF } from './identity';
import type { SeedContext } from './seed-context';

/**
 * NAV & Valuation maker and checker logins: a Fund Accountant Maker (nav.manage: calculates runs, drafts fee policies) and a NAV Checker
 * (nav.approve: releases runs, decides fee policies and overrides). Different people, so maker-checker can be walked through end to end.
 */
export const NAV_DEMO_STAFF: Array<{ key: string; name: string; email: string; role: string }> = [
  { key: 'fundaccountant', name: 'Tapiwa Gumede', email: 'fundaccountant@matanho.example', role: 'FUND_ACCOUNTANT_MAKER' },
  { key: 'navchecker', name: 'Nokuthula Dlamini', email: 'navchecker@matanho.example', role: 'NAV_CHECKER' },
];
const DEMO_STAFF = [...V1_DEMO_STAFF, ...NAV_DEMO_STAFF];

/**
 * Module seed `demo-staff`: the maker-checker demo logins (Portfolio Manager, Dealer, Order Checker, Operations Maker,
 * Operations Checker, Compliance Checker, Investment Director, Fund Accountant Maker, NAV Checker) for a database that is already seeded.
 *   node dist/seed/index.js --only=demo-staff        (after `npm run roles:apply-defaults`, which creates their roles)
 * Idempotent: users that exist are skipped, nothing is updated or deleted. Needs SEED_DEMO_USERS=true like the core demo
 * seed. The password is the shared demo password (DEMO_PASSWORD or the documented default); it is never printed.
 */
export async function seedDemoStaff(ctx: SeedContext) {
  const { prisma } = ctx;
  if (!env.SEED_DEMO_USERS) {
    ctx.log('demo-staff: SEED_DEMO_USERS is not "true", skipped');
    return;
  }
  const org = await prisma.organisation.findFirst({ where: { type: 'ASSET_MANAGER' }, orderBy: { createdAt: 'asc' } });
  if (!org) {
    ctx.log('demo-staff: no Matanho staff organisation yet, skipped');
    return;
  }
  const [roles, existing] = await Promise.all([
    prisma.role.findMany({ where: { key: { in: DEMO_STAFF.map((u) => u.role) } }, select: { id: true, key: true } }),
    prisma.user.findMany({ where: { email: { in: DEMO_STAFF.map((u) => u.email) } }, select: { email: true } }),
  ]);
  const roleId = new Map(roles.map((r) => [r.key, r.id]));
  const have = new Set(existing.map((u) => u.email));
  const todo = DEMO_STAFF.filter((u) => !have.has(u.email));
  if (!todo.length) {
    ctx.log('demo-staff: all demo staff already exist');
    return;
  }
  const passwordHash = ctx.passwordHash || (await bcrypt.hash(ctx.demoPassword || env.DEMO_PASSWORD || 'Matanho#Demo2026', 10));
  let created = 0;
  for (const u of todo) {
    const rid = roleId.get(u.role);
    if (!rid) {
      ctx.log(`demo-staff: role ${u.role} does not exist yet (run roles:apply-defaults first); skipped ${u.email}`);
      continue;
    }
    const user = await prisma.user.create({ data: { email: u.email, name: u.name, passwordHash, status: 'ACTIVE' } });
    await prisma.organisationMembership.create({ data: { userId: user.id, organisationId: org.id, roleId: rid, isPrimary: true } });
    ctx.set(`user.${u.key}`, user.id);
    created++;
  }
  ctx.log(`demo-staff: ${created} user${created === 1 ? '' : 's'} created`);
}
