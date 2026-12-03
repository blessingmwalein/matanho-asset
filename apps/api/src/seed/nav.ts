import { Prisma } from '@prisma/client';
import { setupManagementFeePct } from '../modules/nav/nav-fees';
import { SettingsService } from '../modules/settings/settings.service';
import type { SeedContext } from './seed-context';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const toISODate = (d: Date) => d.toISOString().slice(0, 10);

/** Marker of the seed's policies: the system actor (`system:<name>` is the convention of the report scheduler too) and the note. */
export const NAV_SEED_ACTOR = 'system:nav-seed';
export const NAV_SEED_POLICY_NOTE = 'Seeded default policy, review before first release';

/**
 * Module seed `nav` (NAV & Valuation, fee accrual). Idempotent and additive: it never resets or deletes anything and never creates a NAV
 * run, so it is safe to run on the shared database with `--only=nav`. The first Calculate belongs to a person in the NAV screen.
 *   1. A unit register row for every ACTIVE portfolio that has none: opening units = round6(current value of the holdings / the NAV policy
 *      unit issue price) (0 for a portfolio with no holdings), no last run. The units change afterwards only when a NAV run is released.
 *   2. An APPROVED fee policy (version 1) for every ACTIVE portfolio that has no fee policy at all: management fee from the portfolio
 *      setup (operations step) where one exists, else the NAV policy default; effective from the portfolio inception; created and approved by
 *      the system actor `system:nav-seed` with the note "Seeded default policy, review before first release". A maker drafts a change and
 *      a different checker approves it through the normal route, which supersedes this one.
 * Both write an audit row (actor role SYSTEM).
 */
export async function seedNav(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  const settings = ctx.app.get(SettingsService, { strict: false });
  const navPolicy = await settings.get('nav.policy');
  const issuePrice = D(navPolicy.unitIssuePrice);
  const defaultPct = D(navPolicy.defaultManagementFeePct).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

  const portfolios = await prisma.portfolio.findMany({
    where: { status: 'ACTIVE' },
    select: {
      id: true,
      ref: true,
      inceptionDate: true,
      createdAt: true,
      setup: { select: { operations: true } },
      navUnitRegister: { select: { id: true } },
      holdings: { select: { marketValue: true } },
      _count: { select: { navFeePolicies: true } },
    },
    orderBy: { ref: 'asc' },
  });

  let registers = 0;
  let policies = 0;
  for (const p of portfolios) {
    if (!p.navUnitRegister) {
      const value = p.holdings.reduce((acc, h) => acc.add(h.marketValue), D(0));
      const units = value.div(issuePrice).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
      await prisma.$transaction(async (tx) => {
        const row = await tx.navUnitRegister.create({ data: { portfolioId: p.id, unitsOutstanding: units } });
        await tx.auditEvent.create({
          data: {
            actorRole: 'SYSTEM',
            entityType: 'NavUnitRegister',
            entityId: row.id,
            action: 'NAV_UNIT_REGISTER_SEEDED',
            after: { portfolio: p.ref, unitsOutstanding: units.toFixed(6), issuePrice: issuePrice.toString(), holdingsValue: value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) },
            metadata: { seed: 'nav' },
          },
        });
      });
      registers++;
    }

    if (p._count.navFeePolicies === 0) {
      const setupPct = setupManagementFeePct(p.setup?.operations);
      const pct = setupPct ?? defaultPct;
      const source = setupPct ? 'SETUP' : 'SETTING_DEFAULT';
      const effectiveFrom = p.inceptionDate < p.createdAt ? p.inceptionDate : new Date(Date.UTC(p.createdAt.getUTCFullYear(), p.createdAt.getUTCMonth(), p.createdAt.getUTCDate()));
      await prisma.$transaction(async (tx) => {
        const now = new Date();
        const row = await tx.navFeePolicy.create({
          data: {
            portfolioId: p.id,
            version: 1,
            status: 'APPROVED',
            managementFeePct: pct,
            performanceFeePct: 0,
            effectiveFrom,
            source,
            note: NAV_SEED_POLICY_NOTE,
            createdById: NAV_SEED_ACTOR,
            decidedById: NAV_SEED_ACTOR,
            decidedAt: now,
            decisionNote: NAV_SEED_POLICY_NOTE,
          },
        });
        await tx.auditEvent.create({
          data: {
            actorRole: 'SYSTEM',
            entityType: 'NavFeePolicy',
            entityId: row.id,
            action: 'NAV_FEE_POLICY_APPROVED',
            before: { status: 'DRAFT' },
            after: { status: 'APPROVED', portfolio: p.ref, version: 1, managementFeePct: pct.toFixed(4), source, effectiveFrom: toISODate(effectiveFrom) },
            metadata: { seed: 'nav', note: NAV_SEED_POLICY_NOTE },
          },
        });
      });
      policies++;
    }
  }
  ctx.log(`nav: ${registers} unit register${registers === 1 ? '' : 's'} and ${policies} approved fee polic${policies === 1 ? 'y' : 'ies'} created for ${portfolios.length} active portfolio${portfolios.length === 1 ? '' : 's'} (no NAV runs)`);
}
