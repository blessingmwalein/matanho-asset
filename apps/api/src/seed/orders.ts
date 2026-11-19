import { Prisma } from '@prisma/client';
import { formatQuantity, type OrderStatus, type PreTradeResult } from '@nexus/shared';
import { LimitEngine } from '../modules/limits/limit-engine.service';
import type { SeedContext } from './seed-context';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ROLE: Record<string, string> = { 'admin@matanho.example': 'ADMIN', 'am@matanho.example': 'ASSET_MANAGER', 'compliance@matanho.example': 'COMPLIANCE', 'ops@matanho.example': 'OPERATIONS' };

interface OrderSeed {
  portfolio: string; // portfolio ref
  ticker: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT';
  quantity: string;
  limitPrice?: string;
  tif: 'DAY' | 'GTC';
  status: OrderStatus;
  maker: string; // email
  checker?: string; // email: who approved / rejected
  desk?: string; // email: who filled / cancelled
  /** days ago the order was created (later events follow it) */
  ago: number;
  note?: string;
  decisionNote?: string;
  cancelReason?: string;
  /** link the fill(s) to an existing, already-posted seeded TRADE (balances must not change) */
  fillFromTradeRef?: string;
}

const ORDERS: OrderSeed[] = [
  // chronological: oldest first so references read in order
  { portfolio: 'BGF-001', ticker: 'DLTA.ZW', side: 'BUY', orderType: 'LIMIT', quantity: '150000', limitPrice: '0.180', tif: 'GTC', status: 'FILLED', maker: 'am@matanho.example', checker: 'compliance@matanho.example', desk: 'ops@matanho.example', ago: 56, note: 'Add to Delta on weakness', fillFromTradeRef: 'TRD-SEED-1003' },
  { portfolio: 'ARF-001', ticker: 'ACWI', side: 'BUY', orderType: 'LIMIT', quantity: '1000', limitPrice: '129.00', tif: 'GTC', status: 'PARTIALLY_FILLED', maker: 'am@matanho.example', checker: 'compliance@matanho.example', desk: 'am@matanho.example', ago: 59, note: 'Build global equity sleeve in two clips', fillFromTradeRef: 'TRD-SEED-2001' },
  { portfolio: 'INC-001', ticker: 'OMU.ZW', side: 'BUY', orderType: 'MARKET', quantity: '100000', tif: 'DAY', status: 'CANCELLED', maker: 'am@matanho.example', checker: 'compliance@matanho.example', desk: 'ops@matanho.example', ago: 14, note: 'Income top-up', decisionNote: 'Approved for execution today.', cancelReason: 'Superseded by the revised income allocation.' },
  { portfolio: 'BGF-001', ticker: 'ECO.ZW', side: 'BUY', orderType: 'MARKET', quantity: '5000000', tif: 'DAY', status: 'REJECTED', maker: 'am@matanho.example', checker: 'compliance@matanho.example', ago: 6, note: 'Increase Econet weight', decisionNote: 'Position size is too large for the available market liquidity. Resubmit in smaller clips.' },
  { portfolio: 'ARF-001', ticker: 'ANG.JO', side: 'BUY', orderType: 'LIMIT', quantity: '400', limitPrice: '34.50', tif: 'DAY', status: 'APPROVED', maker: 'am@matanho.example', checker: 'compliance@matanho.example', ago: 2, note: 'Gold exposure ahead of the Q4 review', decisionNote: 'Within mandate. Approved.' },
  { portfolio: 'BGF-001', ticker: 'VOO', side: 'BUY', orderType: 'LIMIT', quantity: '300', limitPrice: '610.00', tif: 'DAY', status: 'PENDING_APPROVAL', maker: 'am@matanho.example', ago: 1, note: 'Increase US index allocation' },
  { portfolio: 'CED-001', ticker: 'DLTA.ZW', side: 'SELL', orderType: 'MARKET', quantity: '400000', tif: 'DAY', status: 'PENDING_APPROVAL', maker: 'admin@matanho.example', ago: 0, note: 'Reduce single-name equity exposure' },
  { portfolio: 'INC-001', ticker: 'RSA-R186', side: 'BUY', orderType: 'LIMIT', quantity: '60000', limitPrice: '1.010', tif: 'GTC', status: 'DRAFT', maker: 'am@matanho.example', ago: 0, note: 'Draft: lengthen duration (not yet submitted)' },
];

/**
 * Orders demo data (Phase 3 · Wave B). Idempotent: does nothing if any order exists. Posts NO transactions: the FILLED and
 * PARTIALLY_FILLED orders are linked to trades that the portfolio seed already booked, so holdings and cash are untouched.
 * Pre-trade checks stored on submitted orders come from the real LimitEngine (as at the day the seed runs).
 */
export async function seedOrders(ctx: SeedContext): Promise<void> {
  const { prisma } = ctx;
  if ((await prisma.order.count()) > 0) {
    ctx.log('orders already present: skipped');
    return;
  }
  const engine = ctx.app.get(LimitEngine, { strict: false });
  const am = await prisma.organisation.findFirst({ where: { type: 'ASSET_MANAGER' }, select: { id: true } });
  const ids = new Map<string, string>();
  const user = async (email: string) => {
    const cached = ids.get(email);
    if (cached) return cached;
    const u = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!u) throw new Error(`Seed user ${email} not found (run the core demo seed first)`);
    ids.set(email, u.id);
    return u.id;
  };
  const at = (daysAgo: number, hours = 10) => new Date(ctx.daysAgo(daysAgo).getTime() + hours * 3_600_000);
  const event = (email: string, orderId: string, action: string, when: Date, after: unknown, metadata?: Record<string, unknown>, before?: unknown) =>
    prisma.auditEvent.create({ data: { actorId: ids.get(email) ?? null, actorEmail: email, actorRole: ROLE[email] ?? null, entityType: 'Order', entityId: orderId, action, before: before as never, after: after as never, metadata: metadata as never, createdAt: when } });

  let created = 0;
  for (const s of ORDERS) {
    const portfolio = await prisma.portfolio.findUnique({ where: { ref: s.portfolio }, select: { id: true, ref: true, baseCurrency: true } });
    const security = await prisma.security.findUnique({ where: { ticker: s.ticker }, select: { id: true, ticker: true, lastPrice: true } });
    if (!portfolio || !security) {
      ctx.log(`order skipped: ${s.portfolio} / ${s.ticker} not found`);
      continue;
    }
    // a linked fill needs its existing, completed seeded trade; skip the order if it is not there
    let linked: { id: string; ref: string; quantity: Prisma.Decimal; price: Prisma.Decimal; tradeDate: Date } | null = null;
    if (s.fillFromTradeRef) {
      const t = await prisma.investmentTransaction.findUnique({
        where: { portfolioId_tradeReference: { portfolioId: portfolio.id, tradeReference: s.fillFromTradeRef } },
        select: { id: true, ref: true, quantity: true, price: true, tradeDate: true, status: true, type: true, orderFill: { select: { id: true } } },
      });
      if (!t || t.type !== 'TRADE' || t.status !== 'COMPLETED' || t.orderFill) {
        ctx.log(`order skipped: trade ${s.fillFromTradeRef} is not available to link`);
        continue;
      }
      linked = t;
    }

    const makerId = await user(s.maker);
    const checkerId = s.checker ? await user(s.checker) : null;
    const deskId = s.desk ? await user(s.desk) : null;
    const submitted = s.status !== 'DRAFT';
    const est = s.limitPrice ? D(s.limitPrice) : security.lastPrice;
    const pre: PreTradeResult | null = submitted ? await engine.preTrade({ portfolioId: portfolio.id, securityId: security.id, side: s.side, quantity: Number(s.quantity), price: est.toNumber() }) : null;
    // seeded orders never carry a BLOCK (that order could not have been submitted); show it as an approval-level result instead
    const outcome = pre ? (pre.outcome === 'BLOCK' ? 'APPROVAL' : pre.outcome) : null;

    const created0 = at(s.ago, 9);
    const submittedAt = submitted ? at(s.ago, 10) : null;
    const decidedAt = checkerId && s.status !== 'PENDING_APPROVAL' && s.status !== 'DRAFT' ? at(s.ago, 11) : null;
    const fillQty = linked ? linked.quantity : D(0);
    const filledQuantity = s.status === 'FILLED' ? D(s.quantity) : s.status === 'PARTIALLY_FILLED' ? fillQty : D(0);
    const cancelledAt = s.status === 'CANCELLED' ? at(Math.max(s.ago - 1, 0), 14) : null;

    const ref = await ctx.refs.generic('ORD', 6);
    const order = await prisma.order.create({
      data: {
        ref,
        portfolioId: portfolio.id,
        securityId: security.id,
        side: s.side,
        orderType: s.orderType,
        quantity: D(s.quantity),
        limitPrice: s.limitPrice ? D(s.limitPrice) : null,
        tif: s.tif,
        status: s.status,
        estPrice: submitted ? est : null,
        limitOutcome: outcome,
        limitChecks: pre ? (pre.checks as unknown as Prisma.InputJsonValue) : undefined,
        note: s.note ?? null,
        filledQuantity,
        avgFillPrice: linked ? linked.price : null,
        createdById: makerId,
        submittedById: submitted ? makerId : null,
        submittedAt,
        decidedById: decidedAt ? checkerId : null,
        decidedAt,
        decisionNote: s.decisionNote ?? (decidedAt ? 'Approved.' : null),
        cancelledAt,
        createdAt: created0,
      },
    });

    const qtyLabel = `${s.side === 'BUY' ? 'Buy' : 'Sell'} ${formatQuantity(s.quantity)} ${security.ticker}`;
    await event(s.maker, order.id, 'ORDER_CREATED', created0, { ref, portfolio: portfolio.ref, ticker: security.ticker, side: s.side, orderType: s.orderType, quantity: s.quantity, limitPrice: s.limitPrice ?? null, status: 'DRAFT' });
    if (submitted) await event(s.maker, order.id, 'ORDER_SUBMITTED', submittedAt!, { status: 'PENDING_APPROVAL', estPrice: est.toString(), limitOutcome: outcome }, { messages: pre?.messages ?? [], needsApproval: true }, { status: 'DRAFT' });
    if (s.status === 'REJECTED') await event(s.checker!, order.id, 'ORDER_REJECTED', decidedAt!, { status: 'REJECTED', ref }, { reason: s.decisionNote }, { status: 'PENDING_APPROVAL' });
    else if (decidedAt) await event(s.checker!, order.id, 'ORDER_APPROVED', decidedAt, { status: 'APPROVED', ref }, { note: s.decisionNote ?? 'Approved.' }, { status: 'PENDING_APPROVAL' });
    if (linked) {
      const execAt = new Date(linked.tradeDate.getTime() + 12 * 3_600_000);
      await prisma.orderFill.create({ data: { orderId: order.id, quantity: linked.quantity, price: linked.price, executedAt: execAt, transactionId: linked.id, recordedById: deskId!, createdAt: execAt } });
      await event(s.desk!, order.id, s.status === 'FILLED' ? 'ORDER_FILLED' : 'ORDER_PARTIALLY_FILLED', execAt, { status: s.status, filledQuantity: filledQuantity.toString(), avgFillPrice: linked.price.toString(), fill: { seq: 1, quantity: linked.quantity.toString(), price: linked.price.toString(), transaction: linked.ref } }, { linkedExistingTrade: true });
    }
    if (s.status === 'CANCELLED') await event(s.desk!, order.id, 'ORDER_CANCELLED', cancelledAt!, { status: 'CANCELLED', cancelledQuantity: D(s.quantity).sub(filledQuantity).toString() }, { reason: s.cancelReason }, { status: 'APPROVED' });
    if (s.status === 'PENDING_APPROVAL' && am) {
      await prisma.notification.create({ data: { organisationId: am.id, type: 'ORDER_PENDING_APPROVAL', title: `Order ${ref} awaiting approval`, body: `${qtyLabel} in ${portfolio.ref}. Pre-trade check: ${outcome}.`, link: '/internal/orders', entityType: 'Order', entityId: order.id, createdAt: submittedAt! } });
    }
    created++;
  }
  ctx.log(`orders: ${created} demo orders (draft, 2 pending approval, approved, partly filled and filled linked to existing trades, rejected, cancelled)`);
}
