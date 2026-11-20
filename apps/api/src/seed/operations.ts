import type { PrismaClient } from '@prisma/client';
import type { CorporateActionInput } from '@nexus/shared';
import type { RequestContext } from '../common/auth/request-context';
import { toISODate } from '../common/decimal';
import { CorporateActionsService } from '../modules/operations/corporate-actions.service';
import { addBusinessDays } from '../modules/operations/business-days';
import { TaskGenerator } from '../modules/operations/task-generator.service';
import { TasksService } from '../modules/operations/tasks.service';
import { SettingsService } from '../modules/settings/settings.service';
import type { SeedContext } from './seed-context';

/** A request context for a seeded staff user, so seeds can call the same services the API uses (audit trail included). */
export async function staffContext(prisma: PrismaClient, email: string): Promise<RequestContext | null> {
  const u = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, memberships: { where: { isPrimary: true }, take: 1, select: { organisation: { select: { id: true, name: true, type: true } }, role: { select: { key: true, name: true, permissions: true } } } } },
  });
  const m = u?.memberships[0];
  if (!u || !m) return null;
  return { userId: u.id, email: u.email, name: u.name, orgId: m.organisation.id, orgType: m.organisation.type, orgName: m.organisation.name, roleKey: m.role.key, roleName: m.role.name, permissions: m.role.permissions };
}

/**
 * Operations seed (idempotent, additive): settlements for existing completed trades, a few corporate actions, a few manual tasks, then one
 * run of the task generator. Settlement dates use the `operations.settlementLag` setting; trades whose date has passed are SETTLED, a trade
 * settling within a business day is INSTRUCTED, later ones PENDING.
 */
export async function seedOperations(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  const settings = ctx.app.get(SettingsService);
  const lag = await settings.get('operations.settlementLag');

  // ── settlements for existing trades ────────────────────────────────────────
  const trades = await prisma.investmentTransaction.findMany({
    where: { type: 'TRADE', status: 'COMPLETED', securityId: { not: null }, settlement: { is: null } },
    select: { id: true, portfolioId: true, securityId: true, side: true, tradeDate: true, amount: true, currency: true, broker: true, security: { select: { assetClass: true } } },
  });
  if (trades.length) {
    const nextBusinessDay = addBusinessDays(ctx.today, 1);
    const rows = trades.map((t) => {
      const days = lag[(t.security?.assetClass ?? 'OTHER') as keyof typeof lag] ?? lag.OTHER;
      const settlementDate = addBusinessDays(t.tradeDate, days);
      const status = settlementDate <= ctx.today ? ('SETTLED' as const) : settlementDate <= nextBusinessDay ? ('INSTRUCTED' as const) : ('PENDING' as const);
      return {
        transactionId: t.id,
        portfolioId: t.portfolioId,
        securityId: t.securityId,
        side: t.side,
        tradeDate: t.tradeDate,
        settlementDate,
        amount: t.amount,
        currency: t.currency,
        status,
        counterparty: t.broker,
        instructedAt: status === 'PENDING' ? null : new Date(t.tradeDate.getTime() + 12 * 3_600_000),
        settledAt: status === 'SETTLED' ? new Date(settlementDate.getTime() + 15 * 3_600_000) : null,
      };
    });
    const made = await prisma.settlement.createMany({ data: rows, skipDuplicates: true });
    const created = await prisma.settlement.findMany({ where: { transactionId: { in: trades.map((t) => t.id) } }, select: { id: true, status: true, settlementDate: true, transaction: { select: { ref: true } } } });
    await prisma.auditEvent.createMany({
      data: created.map((s) => ({ actorRole: 'SYSTEM', entityType: 'Settlement', entityId: s.id, action: 'SETTLEMENT_CREATED', after: { transaction: s.transaction.ref, status: s.status, settlementDate: toISODate(s.settlementDate) }, metadata: { backfill: true } })),
    });
    const by = (s: string) => rows.filter((r) => r.status === s).length;
    ctx.log(`${made.count} settlements for existing trades (${by('SETTLED')} settled, ${by('INSTRUCTED')} instructed, ${by('PENDING')} pending)`);
  } else {
    ctx.log('settlements already present for every completed trade: skipped');
  }

  const ops = await staffContext(prisma, 'ops@matanho.example');
  if (!ops) {
    ctx.log('ops@matanho.example not found: corporate actions and manual tasks skipped');
  } else {
    // ── corporate actions (synthetic, dated relative to today) ───────────────
    if ((await prisma.corporateAction.count()) === 0) {
      const actions = ctx.app.get(CorporateActionsService);
      const sec = async (ticker: string) => (await prisma.security.findUnique({ where: { ticker }, select: { id: true } }))?.id;
      const [dlta, omu, inn, eco] = await Promise.all([sec('DLTA.ZW'), sec('OMU.ZW'), sec('INN.ZW'), sec('ECO.ZW')]);
      const d = (n: number) => toISODate(ctx.daysFromNow(n));
      const plan: CorporateActionInput[] = [];
      if (dlta) plan.push({ securityId: dlta, type: 'DIVIDEND', exDate: d(-14), recordDate: d(-12), payDate: d(0), ratePerShare: 0.0055, currency: 'USD', description: 'DLTA interim dividend (synthetic demo action). Payable today: process it from this tab.' });
      if (omu) plan.push({ securityId: omu, type: 'DIVIDEND', exDate: d(8), recordDate: d(10), payDate: d(24), ratePerShare: 0.012, currency: 'USD', description: 'OMU final dividend (synthetic demo action). Not payable until its pay date.' });
      if (inn) plan.push({ securityId: inn, type: 'SPLIT', exDate: d(15), currency: 'USD', description: '2-for-1 share split (synthetic demo action). Tracked only: position changes are not calculated.' });
      if (eco) plan.push({ securityId: eco, type: 'RIGHTS', exDate: d(20), recordDate: d(22), payDate: d(40), currency: 'USD', description: 'Rights issue, 1 new share for every 10 held (synthetic demo action). Tracked only.' });
      for (const a of plan) await actions.create(ops, a);
      ctx.log(`${plan.length} corporate actions (2 dividends with entitlements from current holdings, 1 split, 1 rights issue)`);
    } else {
      ctx.log('corporate actions already present: skipped');
    }

    // ── manual tasks ──────────────────────────────────────────────────────────
    if ((await prisma.operationsTask.count({ where: { sourceKey: null } })) === 0) {
      const tasks = ctx.app.get(TasksService);
      const first = await tasks.create(ops, { title: 'Confirm month-end cut-off times with both custodians', description: 'Agree the file cut-off and the contact for late submissions before the close.', category: 'RECONCILIATION', priority: 'NORMAL', dueAt: toISODate(ctx.daysFromNow(3)), ownerId: ops.userId });
      await tasks.create(ops, { title: 'Chase broker confirmations for this week\'s ZSE trades', description: 'Match confirmations to the settlement instructions on the Settlements tab.', category: 'SETTLEMENT', priority: 'HIGH', dueAt: toISODate(ctx.daysFromNow(1)), ownerId: ops.userId });
      await tasks.create(ops, { title: 'Prepare the month-end close checklist', description: 'Starts once the custodian cut-off times are agreed.', category: 'ACCOUNTING', priority: 'NORMAL', dueAt: toISODate(ctx.daysFromNow(7)), dependsOnId: first.id });
      ctx.log('3 manual operations tasks (one depends on another)');
    } else {
      ctx.log('manual operations tasks already present: skipped');
    }
  }

  // ── generated tasks (idempotent by sourceKey) ───────────────────────────────
  const r = await ctx.app.get(TaskGenerator).sync();
  ctx.log(`task generator: ${r.created} created, ${r.reopened} reopened, ${r.closed} cleared`);
}
