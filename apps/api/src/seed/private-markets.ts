import type { FundType, PacingProfile } from '@nexus/shared';
import { fundRefFromName, uniqueFundRef } from '../modules/private-markets/call-schedule';
import { HOUSE_NAME, ensureHouseInvestor } from '../modules/private-markets/house-account';
import { lastQuarterEnd } from './capital';
import type { SeedContext } from './seed-context';

interface VehicleSeed {
  name: string;
  type: FundType;
  pacing: PacingProfile;
  description: string;
  /** years before the current year */
  vintageAgo: number;
  commitment: number;
  called: number;
  distributed: number;
  nav: number;
  irr: number;
  /** valuation date: days before today (null = the last quarter end, like the client funds) */
  asOfDaysAgo: number | null;
}

/**
 * The firm's own private-market vehicles, held through the house account. They replace the four sample vehicles that used to be
 * hard-coded in the Private Markets page. Sized so firm-wide illiquid exposure stays comfortably inside the 25% house limit:
 * 1.98m of NAV on top of the two client funds (2.84m) is about 19% of the 25.6m firm-wide book (limit 25%, amber from 21.25%).
 * IRR / TVPI / DPI are seeded demo values, like the client funds. Africa Digital Ventures III is valued 74 days ago on purpose, so
 * the stale-valuation exception is a real computed finding.
 */
const VEHICLES: VehicleSeed[] = [
  { name: 'Infrastructure Fund II', type: 'INFRASTRUCTURE', pacing: 'LINEAR', description: 'Closed-ended infrastructure fund: renewable energy and transport assets in Southern Africa.', vintageAgo: 2, commitment: 750_000, called: 450_000, distributed: 40_000, nav: 570_000, irr: 15.3, asOfDaysAgo: null },
  { name: 'Africa Digital Ventures III', type: 'VENTURE', pacing: 'BACK', description: 'Venture fund investing in pan-African digital infrastructure and fintech.', vintageAgo: 1, commitment: 280_000, called: 205_000, distributed: 0, nav: 295_000, irr: 11.8, asOfDaysAgo: 74 },
  { name: 'Eastgate Logistics Park', type: 'REAL_ESTATE', pacing: 'LINEAR', description: 'Direct investment in a logistics and warehousing park (fully called).', vintageAgo: 4, commitment: 500_000, called: 500_000, distributed: 85_000, nav: 630_000, irr: 17.6, asOfDaysAgo: null },
  { name: 'Solar Platform II', type: 'CO_INVESTMENT', pacing: 'FRONT', description: 'Co-investment alongside the sponsor in a utility-scale solar platform.', vintageAgo: 1, commitment: 440_000, called: 300_000, distributed: 25_000, nav: 485_000, irr: 19.4, asOfDaysAgo: null },
];

/**
 * House account and its private vehicles (Phase 3 · Wave C). Idempotent: the house investor is created once and each vehicle only
 * when no fund of that name exists. Run on its own with `node dist/seed/index.js --only=private-markets`. The vehicles carry no
 * capital-call notices (so no client queue or call register changes); their future calls are forecast items (`--only=liquidity`).
 */
export async function seedPrivateMarkets(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  const house = await prisma.$transaction((tx) => ensureHouseInvestor(tx));
  ctx.log(`house account: ${house.created ? 'created' : 'already present'} (${HOUSE_NAME}, no users, excluded from client registers)`);
  const am = await prisma.user.findUnique({ where: { email: 'am@matanho.example' }, select: { id: true, email: true } });
  const year = ctx.today.getUTCFullYear();
  const quarterEnd = lastQuarterEnd(ctx.today);

  let created = 0;
  for (const v of VEHICLES) {
    const exists = await prisma.fund.findFirst({ where: { name: { equals: v.name, mode: 'insensitive' } }, select: { id: true } });
    if (exists) continue;
    const taken = new Set((await prisma.fund.findMany({ select: { ref: true } })).map((f) => f.ref));
    const ref = uniqueFundRef(fundRefFromName(v.name), taken);
    const asOf = v.asOfDaysAgo === null ? quarterEnd : ctx.daysAgo(v.asOfDaysAgo);
    const tvpi = v.called > 0 ? Math.round(((v.nav + v.distributed) / v.called) * 100) / 100 : null;
    const dpi = v.called > 0 ? Math.round((v.distributed / v.called) * 100) / 100 : null;
    const fund = await prisma.fund.create({ data: { ref, name: v.name, type: v.type, currency: 'USD', vintage: year - v.vintageAgo, description: v.description, pacingProfile: v.pacing } });
    const commitment = await prisma.commitment.create({
      data: { fundId: fund.id, investorId: house.id, amount: v.commitment, calledAmount: v.called, distributedAmount: v.distributed, nav: v.nav, irr: v.irr, tvpi, dpi, asOf },
    });
    await prisma.auditEvent.create({
      data: {
        actorId: am?.id ?? null,
        actorEmail: am?.email ?? null,
        actorRole: 'ASSET_MANAGER',
        entityType: 'Fund',
        entityId: fund.id,
        action: 'PRIVATE_INVESTMENT_CREATED',
        after: { ref, name: v.name, type: v.type, commitment: v.commitment, called: v.called, nav: v.nav, pacingProfile: v.pacing, holder: 'house account', commitmentId: commitment.id, seeded: true },
      },
    });
    created += 1;
  }
  ctx.log(`private vehicles held by the house account: ${created} created, ${VEHICLES.length - created} already present (seeded NAV ${VEHICLES.reduce((a, v) => a + v.nav, 0).toLocaleString('en-US')})`);
}
