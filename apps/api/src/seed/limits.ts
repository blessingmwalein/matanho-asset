import type { SeedContext } from './seed-context';

/**
 * Default limit book (Phase 3, group A). Idempotent: does nothing if any limit already exists.
 * Mirrors the former hard-coded POLICY_LIMITS, now as real, versioned, maker-checked records:
 * authored by the Administrator / Asset Manager and approved by the Compliance Reviewer.
 */
export async function seedLimits(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  if ((await prisma.limitDefinition.count()) > 0) {
    ctx.log('limits already present: skipped');
    return;
  }
  const user = async (email: string) => (await prisma.user.findUnique({ where: { email }, select: { id: true } }))?.id ?? null;
  const [admin, am, compliance] = await Promise.all([user('admin@matanho.example'), user('am@matanho.example'), user('compliance@matanho.example')]);
  const arf = await prisma.portfolio.findUnique({ where: { ref: 'ARF-001' }, select: { id: true } });
  const effective = ctx.daysAgo(60);

  const house = [
    { name: 'Single issuer', metric: 'SINGLE_ISSUER', threshold: 10, action: 'APPROVAL', note: 'No single issuer above 10% of a portfolio without approval.' },
    { name: 'Total equities', metric: 'ASSET_CLASS_MAX', assetClass: 'EQUITY', threshold: 65, action: 'APPROVAL', note: 'House ceiling on listed equity in any one portfolio (growth mandates run up to about 60%).' },
    { name: 'USD exposure', metric: 'USD_EXPOSURE', threshold: 90, action: 'WARN', note: 'Share of a portfolio exposed to USD (everything outside Zimbabwe-listed equity).' },
    { name: 'Illiquid assets', metric: 'ILLIQUID', threshold: 25, action: 'BLOCK', note: 'Firm-wide: private equity, private credit and real estate, including private-fund NAV held through commitments.' },
    { name: '30-day liquidity cover', metric: 'LIQUIDITY_COVER_MIN', threshold: 1.25, action: 'BLOCK', note: 'Minimum stressed 30-day liquidity cover (house floor).' },
  ] as const;

  const mk = async (data: {
    name: string;
    metric: 'SINGLE_ISSUER' | 'ASSET_CLASS_MAX' | 'USD_EXPOSURE' | 'ILLIQUID' | 'LIQUIDITY_COVER_MIN';
    assetClass?: 'EQUITY' | 'PRIVATE_CREDIT';
    threshold: number;
    action: 'WARN' | 'APPROVAL' | 'BLOCK';
    note: string;
    scope?: 'HOUSE' | 'PORTFOLIO';
    portfolioId?: string | null;
    status: 'ACTIVE' | 'PENDING_APPROVAL';
    createdById: string | null;
    approvedById?: string | null;
  }) => {
    const ref = await ctx.refs.generic('LIM', 3);
    const row = await prisma.limitDefinition.create({
      data: {
        ref,
        name: data.name,
        scope: data.scope ?? 'HOUSE',
        portfolioId: data.portfolioId ?? null,
        metric: data.metric,
        assetClass: data.assetClass ?? null,
        threshold: data.threshold,
        warnFraction: 0.85,
        action: data.action,
        status: data.status,
        version: 1,
        effectiveFrom: effective,
        note: data.note,
        createdById: data.createdById,
        submittedById: data.createdById,
        submittedAt: effective,
        approvedById: data.status === 'ACTIVE' ? (data.approvedById ?? null) : null,
        approvedAt: data.status === 'ACTIVE' ? effective : null,
      },
    });
    await prisma.auditEvent.create({
      data: {
        actorId: data.createdById,
        actorEmail: data.createdById === admin ? 'admin@matanho.example' : 'am@matanho.example',
        actorRole: data.createdById === admin ? 'ADMIN' : 'ASSET_MANAGER',
        entityType: 'LimitDefinition',
        entityId: row.id,
        action: data.status === 'ACTIVE' ? 'LIMIT_APPROVED' : 'LIMIT_SUBMITTED',
        after: { ref, name: data.name, threshold: data.threshold, action: data.action, status: data.status },
        createdAt: effective,
      },
    });
    return row;
  };

  for (const h of house) {
    await mk({ ...h, assetClass: 'assetClass' in h ? h.assetClass : undefined, status: 'ACTIVE', createdById: admin, approvedById: compliance });
  }
  if (arf) {
    await mk({
      name: 'Single issuer · Absolute Return',
      metric: 'SINGLE_ISSUER',
      threshold: 12,
      action: 'WARN',
      note: 'Mandate allows a higher single-issuer weight for ARF-001 (IC decision), warn only.',
      scope: 'PORTFOLIO',
      portfolioId: arf.id,
      status: 'ACTIVE',
      createdById: am,
      approvedById: compliance,
    });
  }
  // a draft waiting for independent approval, to demonstrate the maker-checker flow
  await mk({
    name: 'Private credit ceiling',
    metric: 'ASSET_CLASS_MAX',
    assetClass: 'PRIVATE_CREDIT',
    threshold: 10,
    action: 'APPROVAL',
    note: 'Proposed ceiling on private credit across a portfolio. Awaiting approval.',
    status: 'PENDING_APPROVAL',
    createdById: am,
  });
  ctx.log(`limit book: ${house.length} house limits, ${arf ? 1 : 0} portfolio override, 1 pending approval`);
}
