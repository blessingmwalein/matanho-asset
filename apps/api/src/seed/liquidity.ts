import type { ForecastKind, PacingProfile } from '@nexus/shared';
import { dateOnly } from '../common/decimal';
import { buildCallSchedule } from '../modules/private-markets/call-schedule';
import type { SeedContext } from './seed-context';

/** Funding-plan sources: the firm's own resources outside the client portfolios (so nothing is counted twice with portfolio cash). */
const SOURCES = [
  { kind: 'CASH', name: 'House operating account (firm cash)', amount: 250_000, note: 'Firm cash held outside client portfolios.' },
  { kind: 'TBILL_MMF', name: 'House treasury bills and money-market holding', amount: 500_000, note: 'Same-day liquid paper held by the firm.' },
  { kind: 'COMMITTED_LINE', name: 'Committed bank liquidity line (undrawn)', amount: 1_000_000, note: 'Undrawn committed facility.' },
  { kind: 'RESERVED', name: 'Reserved for settlement and margin', amount: 400_000, note: 'Held back for settlement and margin calls; subtracts from what is available.' },
] as const;

interface ItemSeed {
  fund: string | null;
  kind: ForecastKind;
  offsetDays: number;
  amount: number;
  probability: number;
  label: string;
}

/** Forecast cash events for the house vehicles (days from the day the seed runs). Calls stay below each fund's unfunded amount. */
const ITEMS: ItemSeed[] = [
  { fund: 'Infrastructure Fund II', kind: 'CALL', offsetDays: 21, amount: 80_000, probability: 0.85, label: 'Capex draw (manager indication)' },
  { fund: 'Africa Digital Ventures III', kind: 'DISTRIBUTION', offsetDays: 44, amount: 50_000, probability: 0.7, label: 'Partial exit proceeds' },
  { fund: 'Solar Platform II', kind: 'CALL', offsetDays: 76, amount: 58_000, probability: 0.75, label: 'Construction draw (sponsor to confirm date)' },
  { fund: 'Eastgate Logistics Park', kind: 'DISTRIBUTION', offsetDays: 112, amount: 38_000, probability: 0.65, label: 'Rental distribution' },
  { fund: 'Infrastructure Fund II', kind: 'CALL', offsetDays: 158, amount: 70_000, probability: 0.6, label: 'Second capex draw' },
  { fund: 'Solar Platform II', kind: 'CALL', offsetDays: 204, amount: 43_000, probability: 0.55, label: 'Commissioning draw' },
  { fund: 'Africa Digital Ventures III', kind: 'DISTRIBUTION', offsetDays: 247, amount: 34_000, probability: 0.55, label: 'Portfolio company dividend' },
  { fund: 'Eastgate Logistics Park', kind: 'DISTRIBUTION', offsetDays: 301, amount: 53_000, probability: 0.5, label: 'Refinancing distribution' },
  { fund: null, kind: 'FEE', offsetDays: 28, amount: 18_000, probability: 1, label: 'Quarterly fund administration and custody fees' },
  { fund: null, kind: 'FEE', offsetDays: 119, amount: 18_000, probability: 1, label: 'Quarterly fund administration and custody fees' },
];

/** Africa Digital Ventures III draws its remaining commitment on a generated schedule (the same generator the new-investment form uses). */
const GENERATED: Array<{ fund: string; profile: PacingProfile; months: number }> = [{ fund: 'Africa Digital Ventures III', profile: 'BACK', months: 18 }];

/**
 * Liquidity funding plan and cash-flow forecast for the demo (Phase 3 · Wave C). Idempotent: sources are skipped when any exist,
 * forecast items when any exist. Fund-linked items need the house vehicles (`--only=private-markets`); missing funds are skipped.
 * Run on its own with `node dist/seed/index.js --only=liquidity`. Dates are relative to the day the seed runs.
 */
export async function seedLiquidity(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  const am = await prisma.user.findUnique({ where: { email: 'am@matanho.example' }, select: { id: true, email: true } });
  const actor = { actorId: am?.id ?? null, actorEmail: am?.email ?? null, actorRole: 'ASSET_MANAGER' };

  if ((await prisma.liquiditySource.count()) > 0) {
    ctx.log('liquidity sources already present: skipped');
  } else {
    for (const s of SOURCES) {
      const row = await prisma.liquiditySource.create({ data: { kind: s.kind, name: s.name, amount: s.amount, currency: 'USD', asOf: ctx.today, note: s.note, isActive: true, createdById: am?.id ?? null } });
      await prisma.auditEvent.create({ data: { ...actor, entityType: 'LiquiditySource', entityId: row.id, action: 'LIQUIDITY_SOURCE_CREATED', after: { kind: s.kind, name: s.name, amount: s.amount, seeded: true } } });
    }
    ctx.log(`liquidity sources: ${SOURCES.length} (cash, T-bills / money-market, committed line, reserved margin)`);
  }

  if ((await prisma.cashflowForecastItem.count()) > 0) {
    ctx.log('forecast items already present: skipped');
    return;
  }
  const funds = await prisma.fund.findMany({ select: { id: true, name: true } });
  const idOf = (name: string) => funds.find((f) => f.name.toLowerCase() === name.toLowerCase())?.id ?? null;
  const rows: Array<{ fundId: string | null; kind: ForecastKind; expectedDate: Date; amount: number | string; probability: number; label: string }> = [];
  let skipped = 0;
  for (const it of ITEMS) {
    const fundId = it.fund ? idOf(it.fund) : null;
    if (it.fund && !fundId) {
      skipped += 1;
      continue;
    }
    rows.push({ fundId, kind: it.kind, expectedDate: ctx.daysFromNow(it.offsetDays), amount: it.amount, probability: it.probability, label: it.label });
  }
  for (const g of GENERATED) {
    const fund = await prisma.fund.findFirst({ where: { name: { equals: g.fund, mode: 'insensitive' } }, include: { commitments: { select: { amount: true, calledAmount: true } } } });
    if (!fund) {
      skipped += 1;
      continue;
    }
    const uncalled = fund.commitments.reduce((a, c) => a + Number(c.amount) - Number(c.calledAmount), 0);
    for (const s of buildCallSchedule({ uncalled, profile: g.profile, drawdownMonths: g.months, start: ctx.today, name: fund.name })) {
      rows.push({ fundId: fund.id, kind: 'CALL', expectedDate: dateOnly(s.date), amount: s.amount, probability: 1, label: s.label });
    }
  }
  if (rows.length) {
    await prisma.cashflowForecastItem.createMany({ data: rows.map((r) => ({ ...r, scenario: 'BASE' as const, currency: 'USD', createdById: am?.id ?? null })) });
    await prisma.auditEvent.create({ data: { ...actor, entityType: 'CashflowForecastItem', entityId: null, action: 'FORECAST_ITEMS_SEEDED', after: { count: rows.length, scenario: 'BASE', seeded: true } } });
  }
  ctx.log(`forecast items: ${rows.length} created (BASE scenario)${skipped ? `, ${skipped} skipped because their fund is missing (run --only=private-markets first)` : ''}`);
}
