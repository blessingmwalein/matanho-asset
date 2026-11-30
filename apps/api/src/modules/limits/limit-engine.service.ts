import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type LimitDefinition } from '@prisma/client';
import {
  ASSET_CLASS_LABELS,
  LIMIT_METRIC_DIRECTION,
  LIMIT_METRIC_LABELS,
  LIMIT_METRIC_UNITS,
  type LimitEvaluation,
  type LimitMetric,
  type LimitState,
  type PreTradeCheck,
  type PreTradeResult,
  type TradeOutcome,
} from '@nexus/shared';
import { D, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { exposure, ratioPct, type Exposure, type HoldingInput } from '../insights/portfolio-metrics';
import { LiquidityService } from '../liquidity/liquidity.service';

export type { PreTradeCheck, PreTradeResult, TradeOutcome };
const ACTION_RANK = { WARN: 1, APPROVAL: 2, BLOCK: 3 } as const;

export interface PreTradeInput {
  portfolioId: string;
  securityId: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  price: number;
}

type PortfolioLite = { id: string; ref: string; name: string };
type Book = { portfolios: PortfolioLite[]; byPortfolio: Map<string, HoldingInput[]> };

const keyOf = (l: Pick<LimitDefinition, 'metric' | 'assetClass'>) => `${l.metric}|${l.assetClass ?? ''}`;

/**
 * Evaluates the ACTIVE limit book against real holdings. A portfolio-scoped limit overrides the house limit with
 * the same metric (+ asset class) for that portfolio. Two HOUSE metrics are firm-wide and evaluated once for the whole
 * book: the liquidity-cover floor, and the illiquid-assets ceiling (which includes private-fund NAV held through
 * commitments, because that NAV sits with investors, not in any one portfolio).
 * Used by the limits screen, dashboard headroom, portfolio risk status, the risk limit book and pre-trade checks.
 */
@Injectable()
export class LimitEngine {
  constructor(
    private readonly prisma: PrismaService,
    private readonly liquidity: LiquidityService,
  ) {}

  /** ACTIVE limits whose effective date has arrived. */
  activeLimits() {
    return this.prisma.limitDefinition.findMany({ where: { status: 'ACTIVE', effectiveFrom: { lte: todayUtc() } }, orderBy: { ref: 'asc' } });
  }

  private async loadBook(portfolioId?: string): Promise<Book> {
    const portfolios = await this.prisma.portfolio.findMany({
      where: { status: 'ACTIVE', ...(portfolioId ? { id: portfolioId } : {}) },
      select: { id: true, ref: true, name: true },
      orderBy: { ref: 'asc' },
    });
    if (portfolioId && !portfolios.length) throw new NotFoundException('Portfolio not found');
    const holdings = await this.prisma.holding.findMany({
      where: { portfolioId: { in: portfolios.map((p) => p.id) } },
      select: { portfolioId: true, marketValue: true, security: { select: { id: true, ticker: true, name: true, assetClass: true, exchange: true } } },
    });
    const byPortfolio = new Map<string, HoldingInput[]>(portfolios.map((p) => [p.id, []]));
    for (const h of holdings) byPortfolio.get(h.portfolioId)?.push(h);
    return { portfolios, byPortfolio };
  }

  /** Current value of a metric for one portfolio's holdings (percent, or null when it cannot be measured). */
  private measure(metric: LimitMetric, assetClass: string | null, holdings: HoldingInput[], exp: Exposure): { current: number; driver: string | null } | null {
    if (exp.total.isZero()) return null;
    switch (metric) {
      case 'SINGLE_ISSUER':
        return { current: exp.topIssuer?.pct ?? 0, driver: exp.topIssuer?.name ?? null };
      case 'ASSET_CLASS_MAX': {
        const v = holdings.filter((h) => h.security.assetClass === assetClass).reduce((a, h) => a.add(h.marketValue), D(0));
        return { current: ratioPct(v, exp.total), driver: assetClass ? (ASSET_CLASS_LABELS[assetClass as keyof typeof ASSET_CLASS_LABELS] ?? assetClass) : null };
      }
      case 'USD_EXPOSURE':
        return { current: ratioPct(exp.usd, exp.total), driver: null };
      case 'ILLIQUID':
        return { current: ratioPct(exp.illiquid, exp.total), driver: null };
      default:
        return null;
    }
  }

  /** Private-fund NAV held through active commitments (counts towards firm-wide illiquid exposure). */
  private async commitmentNav(): Promise<Prisma.Decimal> {
    const a = await this.prisma.commitment.aggregate({ where: { status: 'ACTIVE' }, _sum: { nav: true } });
    return D(a._sum.nav ?? 0);
  }

  /** Firm-wide illiquid share (%), including commitment NAV in both numerator and denominator. */
  private bookIlliquid(lists: HoldingInput[][], nav: Prisma.Decimal): number | null {
    const e = exposure(lists.flat(), nav);
    return e.total.isZero() ? null : ratioPct(e.illiquid, e.total);
  }

  /**
   * 30-day liquidity cover for the whole book. The formula lives in LiquidityService (one number for the limit book, the dashboard,
   * the risk page and private markets): this method only hands it the book totals this evaluation already measured. The pre-trade
   * override keeps the book total fixed: cash moves by cashDelta and, for a bond trade, the fixed-income sleeve by fixedDelta.
   */
  async liquidityCover(book: Book, override?: { cashDelta?: number; fixedDelta?: number }): Promise<number | null> {
    let cash = D(0);
    let fixed = D(0);
    let total = D(0);
    for (const hs of book.byPortfolio.values()) {
      const e = exposure(hs, 0);
      cash = cash.add(e.cash);
      fixed = fixed.add(e.fixed);
      total = total.add(e.total);
    }
    if (total.isZero()) return null;
    return this.liquidity.cover30({ book: { cash, fixed, total }, cashDelta: override?.cashDelta, fixedDelta: override?.fixedDelta });
  }

  /**
   * 30-day liquidity cover of one portfolio's holdings (the portfolio-scoped LIQUIDITY_COVER_MIN limit). The formula and its inputs live in
   * LiquidityService.cover30ForPortfolio; this hands it the portfolio's measured cash, fixed income and total. Null when the portfolio is empty.
   */
  private async portfolioCover(portfolioId: string, holdings: HoldingInput[]): Promise<number | null> {
    const e = exposure(holdings, 0);
    if (e.total.isZero()) return null;
    return this.liquidity.cover30ForPortfolio(portfolioId, { cash: e.cash, fixed: e.fixed, total: e.total });
  }

  /** Public so previews of un-approved limits (risk limit book) use exactly the rule the engine applies. */
  static stateOf(metric: LimitMetric, current: number, threshold: number, warnFraction: number): { state: LimitState; headroom: number; usedPct: number } {
    if (LIMIT_METRIC_DIRECTION[metric] === 'MAX') {
      const state: LimitState = current > threshold ? 'breach' : current >= threshold * warnFraction ? 'amber' : 'within';
      return { state, headroom: round(threshold - current), usedPct: threshold ? round((current / threshold) * 100) : 0 };
    }
    // MIN: breached below the floor; amber when less than (1 / warnFraction) × floor
    const state: LimitState = current < threshold ? 'breach' : current < threshold / warnFraction ? 'amber' : 'within';
    return { state, headroom: round(current - threshold), usedPct: current ? round((threshold / current) * 100) : 0 };
  }

  private row(limit: LimitDefinition, scope: PortfolioLite | null, current: number, driver: string | null): LimitEvaluation {
    const threshold = limit.threshold.toNumber();
    const warnFraction = limit.warnFraction.toNumber();
    const s = LimitEngine.stateOf(limit.metric, current, threshold, warnFraction);
    return {
      limitId: limit.id,
      ref: limit.ref,
      name: limit.name,
      scope: limit.scope,
      portfolioId: scope?.id ?? null,
      portfolioName: scope?.name ?? null,
      metric: limit.metric,
      assetClass: limit.assetClass,
      unit: LIMIT_METRIC_UNITS[limit.metric],
      threshold,
      warnFraction,
      action: limit.action,
      current: round(current),
      headroom: s.headroom,
      usedPct: s.usedPct,
      state: s.state,
      driver,
    };
  }

  /** Effective limit per (metric, asset class) for one portfolio: portfolio override first, else house. */
  private effective(limits: LimitDefinition[], portfolioId: string): LimitDefinition[] {
    const map = new Map<string, LimitDefinition>();
    for (const l of limits) if (l.scope === 'HOUSE' && l.metric !== 'LIQUIDITY_COVER_MIN' && l.metric !== 'ILLIQUID') map.set(keyOf(l), l);
    for (const l of limits) if (l.scope === 'PORTFOLIO' && l.portfolioId === portfolioId) map.set(keyOf(l), l);
    return Array.from(map.values());
  }

  /** Evaluate the active limit book (optionally for one portfolio). */
  async evaluate(portfolioId?: string) {
    const [limits, book] = await Promise.all([this.activeLimits(), this.loadBook(portfolioId)]);
    const rows: LimitEvaluation[] = [];

    for (const p of book.portfolios) {
      const hs = book.byPortfolio.get(p.id) ?? [];
      const exp = exposure(hs, 0);
      for (const l of this.effective(limits, p.id)) {
        if (l.metric === 'LIQUIDITY_COVER_MIN') {
          // a portfolio-scoped cover floor (the house floor is firm-wide and evaluated below)
          const cover = await this.portfolioCover(p.id, hs);
          if (cover !== null) rows.push(this.row(l, p, cover, null));
          continue;
        }
        const m = this.measure(l.metric, l.assetClass, hs, exp);
        if (m) rows.push(this.row(l, p, m.current, m.driver));
      }
    }
    // firm-wide metrics (house limits only): liquidity cover and illiquid share incl. private-fund NAV
    if (!portfolioId) {
      const cover = await this.liquidityCover(book);
      if (cover !== null) for (const l of limits.filter((x) => x.metric === 'LIQUIDITY_COVER_MIN' && x.scope === 'HOUSE')) rows.push(this.row(l, null, cover, null));
      const illLimits = limits.filter((x) => x.metric === 'ILLIQUID' && x.scope === 'HOUSE');
      if (illLimits.length) {
        const ill = this.bookIlliquid(Array.from(book.byPortfolio.values()), await this.commitmentNav());
        if (ill !== null) for (const l of illLimits) rows.push(this.row(l, null, ill, 'Incl. private-fund NAV'));
      }
    }

    // one entry per limit definition: the tightest portfolio drives the headline
    const byLimit = new Map<string, { limit: LimitEvaluation; rows: LimitEvaluation[] }>();
    for (const r of rows) {
      const cur = byLimit.get(r.limitId);
      if (!cur) byLimit.set(r.limitId, { limit: r, rows: [r] });
      else {
        cur.rows.push(r);
        if (r.usedPct > cur.limit.usedPct) cur.limit = r;
      }
    }
    const worstFirst = Array.from(byLimit.values()).map((v) => ({ ...v.limit, portfolios: v.rows.length, rows: v.rows })).sort((a, b) => b.usedPct - a.usedPct);
    return {
      asOf: todayUtc().toISOString().slice(0, 10),
      rows,
      byLimit: worstFirst,
      summary: { breaches: rows.filter((r) => r.state === 'breach').length, amber: rows.filter((r) => r.state === 'amber').length, within: rows.filter((r) => r.state === 'within').length, limits: limits.length },
    };
  }

  /**
   * Pre-trade check: recomputes the metrics AFTER the proposed trade. A limit's action is triggered only when the
   * post-trade value breaches the limit AND the trade made it worse (a sale that reduces a breach is never blocked).
   */
  async preTrade(input: PreTradeInput): Promise<PreTradeResult> {
    // One round of parallel reads (the ticket runs this live): the active limits, the whole active book, the security and the committed
    // private-fund NAV. The traded portfolio's own book is cut out of the whole book instead of being loaded a second time.
    const [limits, full, security, commitmentNav] = await Promise.all([
      this.activeLimits(),
      this.loadBook(),
      this.prisma.security.findUnique({ where: { id: input.securityId }, select: { id: true, ticker: true, name: true, assetClass: true, exchange: true } }),
      this.commitmentNav(),
    ]);
    if (!security) throw new NotFoundException('Security not found');
    const p = full.portfolios.find((x) => x.id === input.portfolioId);
    if (!p) throw new NotFoundException('Portfolio not found');
    const book: Book = { portfolios: [p], byPortfolio: new Map([[p.id, full.byPortfolio.get(p.id) ?? []]]) };
    const before = book.byPortfolio.get(p.id) ?? [];
    const value = D(input.quantity).mul(D(input.price));
    const signed = input.side === 'BUY' ? value : value.neg();

    const after: HoldingInput[] = before.map((h) => ({ ...h }));
    const target = after.find((h) => h.security.id === security.id);
    if (target) target.marketValue = Prisma.Decimal.max(D(0), target.marketValue.add(signed));
    else after.push({ portfolioId: p.id, marketValue: Prisma.Decimal.max(D(0), signed), security });
    const cash = after.find((h) => h.security.assetClass === 'CASH');
    if (cash) cash.marketValue = Prisma.Decimal.max(D(0), cash.marketValue.sub(signed));

    const expBefore = exposure(before, 0);
    const expAfter = exposure(after, 0);
    const checks: PreTradeCheck[] = [];

    for (const l of this.effective(limits, p.id)) {
      if (l.metric === 'LIQUIDITY_COVER_MIN') {
        // portfolio-scoped cover floor: the portfolio's own cover before and after the trade (a purchase consumes its cash)
        const [cb, ca] = await Promise.all([this.portfolioCover(p.id, before), this.portfolioCover(p.id, after)]);
        if (ca !== null) {
          const r = this.row(l, p, ca, null);
          const worsened = ca < (cb ?? ca) - 1e-9;
          checks.push({ ...r, before: round(cb ?? ca), after: round(ca), worsened, triggered: r.state === 'breach' && worsened });
        }
        continue;
      }
      const b = this.measure(l.metric, l.assetClass, before, expBefore);
      const a = this.measure(l.metric, l.assetClass, after, expAfter);
      if (!a) continue;
      const bv = b?.current ?? 0;
      const worsened = LIMIT_METRIC_DIRECTION[l.metric] === 'MAX' ? a.current > bv + 1e-9 : a.current < bv - 1e-9;
      const r = this.row(l, p, a.current, a.driver);
      checks.push({ ...r, before: round(bv), after: round(a.current), worsened, triggered: r.state === 'breach' && worsened });
    }
    // firm-wide metrics need the whole book
    const coverLimits = limits.filter((l) => l.metric === 'LIQUIDITY_COVER_MIN' && l.scope === 'HOUSE');
    const illLimits = limits.filter((l) => l.metric === 'ILLIQUID' && l.scope === 'HOUSE');
    if (coverLimits.length || illLimits.length) {
      // liquidity cover: a purchase consumes cash
      if (coverLimits.length) {
        const fixedDelta = security.assetClass === 'FIXED_INCOME' ? signed.toNumber() : 0;
        const [cb, ca] = await Promise.all([this.liquidityCover(full), this.liquidityCover(full, { cashDelta: signed.neg().toNumber(), fixedDelta })]);
        if (ca !== null) {
          for (const l of coverLimits) {
            const r = this.row(l, null, ca, null);
            const worsened = ca < (cb ?? ca) - 1e-9;
            checks.push({ ...r, before: round(cb ?? ca), after: round(ca), worsened, triggered: r.state === 'breach' && worsened });
          }
        }
      }
      // illiquid share incl. private-fund NAV: the traded portfolio's holdings are swapped for their post-trade state
      if (illLimits.length) {
        const nav = commitmentNav;
        const beforeLists = Array.from(full.byPortfolio.values());
        const afterLists = Array.from(full.byPortfolio.entries()).map(([id, hs]) => (id === p.id ? after : hs));
        const ib = this.bookIlliquid(beforeLists, nav);
        const ia = this.bookIlliquid(afterLists, nav);
        if (ia !== null) {
          for (const l of illLimits) {
            const r = this.row(l, null, ia, 'Incl. private-fund NAV');
            const worsened = ia > (ib ?? ia) + 1e-9;
            checks.push({ ...r, before: round(ib ?? ia), after: round(ia), worsened, triggered: r.state === 'breach' && worsened });
          }
        }
      }
    }

    const triggered = checks.filter((c) => c.triggered);
    const top = triggered.reduce<keyof typeof ACTION_RANK | null>((acc, c) => (!acc || ACTION_RANK[c.action] > ACTION_RANK[acc] ? c.action : acc), null);
    const messages = triggered.map((c) => `${LIMIT_METRIC_LABELS[c.metric]}${c.portfolioName ? ` · ${c.portfolioName}` : ''}: ${fmt(c.after, c.unit)} against a ${fmt(c.threshold, c.unit)} ${LIMIT_METRIC_DIRECTION[c.metric] === 'MAX' ? 'maximum' : 'minimum'} (${c.action.toLowerCase()}).`);
    // A purchase larger than the portfolio's cash cannot settle: say so (the fill itself is refused for lack of cash).
    const cashBefore = expBefore.cash;
    if (input.side === 'BUY' && security.assetClass !== 'CASH' && value.gt(cashBefore)) {
      const money = (d: Prisma.Decimal) => d.toDecimalPlaces(0).toNumber().toLocaleString('en-US');
      messages.push(`Cash in ${p.name} (${money(cashBefore)}) is below the order value (${money(value)}): the fill will be rejected unless cash is added first.`);
      return { outcome: top ?? 'WARN', blocked: top === 'BLOCK', requiresApproval: top === 'APPROVAL', checks, messages };
    }
    return { outcome: top ?? 'OK', blocked: top === 'BLOCK', requiresApproval: top === 'APPROVAL', checks, messages };
  }
}

const round = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number, unit: '%' | '×') => (unit === '%' ? `${n.toFixed(1)}%` : `${n.toFixed(2)}×`);
