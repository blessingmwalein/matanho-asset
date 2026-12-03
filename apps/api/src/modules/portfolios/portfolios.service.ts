import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  ASSET_CLASSES,
  ORDER_OPEN_STATUSES,
  PORTFOLIO_STATUSES,
  PORTFOLIO_TYPES,
  formatQuantity,
  listQuerySchema,
  type CreatePortfolioInput,
  type CreateSecurityInput,
  type UpdatePortfolioInput,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, sum } from '../../common/decimal';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { CashAccountsService } from '../cash/cash-accounts.service';
import { buildAllocation, buildSeries } from './valuation';

export const portfolioListSchema = listQuerySchema.extend({
  investorId: z.string().optional(),
  status: z.enum(PORTFOLIO_STATUSES).optional(),
  type: z.enum(PORTFOLIO_TYPES).optional(),
  /** base currency (the register's Base CCY filter, which its export carries) */
  currency: z.string().trim().optional(),
  /** the register hides closed portfolios until a status is chosen: `true` does the same here (ignored when `status` is set) */
  excludeClosed: z.enum(['true', 'false']).optional(),
});
export type PortfolioListQuery = z.infer<typeof portfolioListSchema>;

/** Exchanges the Zimbabwean mandate trades locally. `local` is ZSE and VFEX together; `other` is every other exchange (and securities with none). */
export const LOCAL_EXCHANGES = ['ZSE', 'VFEX'] as const;
export const SECURITY_EXCHANGE_FILTERS = ['ZSE', 'VFEX', 'local', 'other', 'all'] as const;

export const securityListSchema = z.object({
  /** ticker, name or ISIN (server-side, case-insensitive) */
  q: z.string().trim().optional(),
  assetClass: z.enum(ASSET_CLASSES).optional(),
  /** ZSE, VFEX, local (both), other, all. Omitted = all exchanges, ordered ZSE / VFEX equities first, then ZSE / VFEX other instruments, then the rest. */
  exchange: z.enum(SECURITY_EXCHANGE_FILTERS).optional(),
  /** `true` leaves out cash lines (what a ticket can trade) */
  tradable: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
  /** rows to skip, so a picker can page through a long list instead of silently stopping at `limit` */
  offset: z.coerce.number().int().min(0).default(0),
});
export type SecurityListQuery = z.infer<typeof securityListSchema>;

/** `/securities/counts`: the same filters without paging or the exchange. */
export const securityCountsSchema = securityListSchema.pick({ q: true, assetClass: true, tradable: true });
export type SecurityCountsQuery = z.infer<typeof securityCountsSchema>;

/** Row shape shared by the holdings register and the portfolio detail page. */
type HoldingWithSecurity = Prisma.HoldingGetPayload<{ include: { security: true } }> & { portfolio?: { id: string; ref: string; name: string } | null };

export function mapHolding(h: HoldingWithSecurity, portfolioTotal: Prisma.Decimal) {
  return {
    id: h.id,
    portfolioId: h.portfolioId,
    portfolio: h.portfolio ?? null,
    security: { id: h.security.id, ticker: h.security.ticker, name: h.security.name, assetClass: h.security.assetClass, exchange: h.security.exchange },
    quantity: h.quantity.toString(),
    averageCost: h.averageCost.toString(),
    currentPrice: h.currentPrice.toString(),
    currency: h.currency,
    marketValue: h.marketValue.toFixed(2),
    allocationPct: portfolioTotal.isZero() ? '0.00' : h.marketValue.div(portfolioTotal).mul(100).toFixed(2),
    valuationDate: h.valuationDate,
    source: h.source,
    priceSource: h.priceSource,
    status: h.status,
    updatedAt: h.updatedAt,
  };
}

const slugPrefix = (name: string): string => {
  const words = name.replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let letters = words
    .slice(0, 3)
    .map((w) => w[0]!)
    .join('')
    .toUpperCase();
  const head = (words[0] ?? 'PFL').toUpperCase();
  let i = 1;
  while (letters.length < 3 && i < head.length) letters += head[i++];
  return (letters || 'PFL').padEnd(3, 'X');
};

@Injectable()
export class PortfoliosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly cashAccounts: CashAccountsService,
  ) {}

  /** Sum of holdings.marketValue per portfolio id. */
  async valueByPortfolio(portfolioIds?: string[]): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.prisma.holding.groupBy({
      by: ['portfolioId'],
      ...(portfolioIds ? { where: { portfolioId: { in: portfolioIds } } } : {}),
      _sum: { marketValue: true },
    });
    return new Map(rows.map((r) => [r.portfolioId, D(r._sum.marketValue)]));
  }

  async list(q: PortfolioListQuery) {
    const where: Prisma.PortfolioWhereInput = {
      ...(q.investorId ? { investorId: q.investorId } : {}),
      ...(q.status ? { status: q.status } : q.excludeClosed === 'true' ? { status: { not: 'CLOSED' as const } } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.currency ? { baseCurrency: q.currency } : {}),
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              { ref: { contains: q.q, mode: 'insensitive' } },
              { benchmark: { contains: q.q, mode: 'insensitive' } },
              { investor: { legalName: { contains: q.q, mode: 'insensitive' } } },
              { manager: { name: { contains: q.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const orderBy = buildOrderBy<Prisma.PortfolioOrderByWithRelationInput>(
      q,
      {
        name: (d) => ({ name: d }),
        ref: (d) => ({ ref: d }),
        investor: (d) => ({ investor: { legalName: d } }),
        type: (d) => ({ type: d }),
        inceptionDate: (d) => ({ inceptionDate: d }),
        status: (d) => ({ status: d }),
        createdAt: (d) => ({ createdAt: d }),
      },
      { createdAt: 'desc' },
    );
    const [rows, total] = await Promise.all([
      this.prisma.portfolio.findMany({
        where,
        orderBy,
        ...pageArgs(q),
        include: { investor: { select: { id: true, ref: true, legalName: true } }, manager: { select: { id: true, name: true } } },
      }),
      this.prisma.portfolio.count({ where }),
    ]);
    const values = await this.valueByPortfolio(rows.map((r) => r.id));
    const data = rows.map((p) => ({
      id: p.id,
      ref: p.ref,
      name: p.name,
      investor: p.investor,
      type: p.type,
      baseCurrency: p.baseCurrency,
      manager: p.manager?.name ?? null,
      benchmark: p.benchmark,
      inceptionDate: p.inceptionDate,
      status: p.status,
      currentValue: (values.get(p.id) ?? D(0)).toFixed(2),
    }));
    return paged(data, total, q);
  }

  /** Slim list for portfolio pickers. */
  async options() {
    const rows = await this.prisma.portfolio.findMany({
      where: { status: { not: 'CLOSED' } },
      orderBy: { ref: 'asc' },
      select: { id: true, ref: true, name: true, baseCurrency: true, status: true, investor: { select: { id: true, legalName: true } } },
    });
    return rows.map((r) => ({ id: r.id, ref: r.ref, name: r.name, baseCurrency: r.baseCurrency, status: r.status, investorId: r.investor.id, investorName: r.investor.legalName }));
  }

  async detail(id: string) {
    const p = await this.prisma.portfolio.findUnique({
      where: { id },
      include: {
        investor: { select: { id: true, ref: true, legalName: true } },
        manager: { select: { id: true, name: true } },
        account: { select: { id: true, ref: true, name: true } },
        setup: { select: { id: true } },
      },
    });
    if (!p) throw new NotFoundException('Portfolio not found');

    const [holdings, valuations, txns, docs] = await Promise.all([
      this.prisma.holding.findMany({ where: { portfolioId: id }, include: { security: true }, orderBy: { marketValue: 'desc' } }),
      this.prisma.portfolioValuation.findMany({ where: { portfolioId: id }, orderBy: { asOf: 'asc' } }),
      this.prisma.investmentTransaction.findMany({
        where: { portfolioId: id },
        orderBy: [{ tradeDate: 'desc' }, { createdAt: 'desc' }],
        take: 10,
        include: { security: { select: { id: true, ticker: true, name: true } } },
      }),
      this.prisma.document.findMany({
        where: { portfolioId: id },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } },
      }),
    ]);

    const total = sum(holdings.map((h) => h.marketValue));
    const latestValuation = holdings.reduce<Date | null>((a, h) => (!a || h.valuationDate > a ? h.valuationDate : a), null);

    return {
      id: p.id,
      ref: p.ref,
      name: p.name,
      code: p.code,
      investmentTeam: p.investmentTeam,
      accountingEntity: p.accountingEntity,
      /** true when the portfolio was created through the controlled setup (mandate, risk controls and activation gates exist) */
      hasSetup: !!p.setup,
      description: p.description,
      investor: p.investor,
      account: p.account,
      manager: p.manager,
      type: p.type,
      baseCurrency: p.baseCurrency,
      benchmark: p.benchmark,
      inceptionDate: p.inceptionDate,
      status: p.status,
      createdAt: p.createdAt,
      currentValue: total.toFixed(2),
      holdingsCount: holdings.length,
      valuationDate: latestValuation,
      draftHoldings: holdings.filter((h) => h.status === 'DRAFT').length,
      performance: buildSeries(valuations),
      allocation: buildAllocation(holdings.map((h) => ({ assetClass: h.security.assetClass, value: h.marketValue }))),
      holdings: holdings.map((h) => mapHolding(h, total)),
      recentTransactions: txns.map((t) => ({
        id: t.id,
        ref: t.ref,
        tradeReference: t.tradeReference,
        type: t.type,
        side: t.side,
        security: t.security,
        quantity: t.quantity.toString(),
        price: t.price.toString(),
        amount: t.amount.toFixed(2),
        currency: t.currency,
        tradeDate: t.tradeDate,
        status: t.status,
        notes: t.notes,
      })),
      documents: docs.map((d) => ({
        id: d.id,
        ref: d.ref,
        title: d.title,
        category: d.category,
        status: d.status,
        audience: d.audience,
        reportDate: d.reportDate,
        createdAt: d.createdAt,
        file: d.versions[0] ? { fileName: d.versions[0].fileName, mimeType: d.versions[0].mimeType, sizeBytes: d.versions[0].sizeBytes } : null,
      })),
    };
  }

  private async assertManager(managerId: string | undefined | null) {
    if (!managerId) return;
    const m = await this.prisma.user.findFirst({
      where: { id: managerId, status: 'ACTIVE', memberships: { some: { organisation: { type: 'ASSET_MANAGER' } } } },
      select: { id: true },
    });
    if (!m) throw new UnprocessableEntityException({ message: 'Portfolio manager must be an active internal user', errors: { managerId: 'Select an active internal user' } });
  }

  /**
   * The investment account a new portfolio sits under: the one the caller named (must belong to the investor), else the investor's
   * first active MANDATE account, else a new "Main investment account". Shared by `create` and the controlled setup.
   */
  async resolveAccountId(tx: Prisma.TransactionClient, a: { investorId: string; baseCurrency: string; accountId?: string | null; createdById: string }): Promise<string> {
    if (a.accountId) {
      const acct = await tx.investmentAccount.findUnique({ where: { id: a.accountId } });
      if (!acct || acct.investorId !== a.investorId) throw new UnprocessableEntityException({ message: 'Account does not belong to this investor', errors: { accountId: 'Select one of the investor’s accounts' } });
      return acct.id;
    }
    const existing = await tx.investmentAccount.findFirst({ where: { investorId: a.investorId, type: 'MANDATE', status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } });
    if (existing) return existing.id;
    const created = await tx.investmentAccount.create({
      data: { ref: await this.refs.generic('ACC', 4, tx), investorId: a.investorId, name: 'Main investment account', type: 'MANDATE', baseCurrency: a.baseCurrency, createdById: a.createdById },
    });
    return created.id;
  }

  /** Next free portfolio reference (`BGF-001` style, prefix from the name). */
  async nextRef(tx: Prisma.TransactionClient, name: string): Promise<string> {
    const prefix = slugPrefix(name);
    let ref = '';
    for (let i = 0; i < 50; i++) {
      ref = await this.refs.generic(prefix, 3, tx);
      if (!(await tx.portfolio.findUnique({ where: { ref }, select: { id: true } }))) break;
    }
    return ref;
  }

  async create(ctx: RequestContext, input: CreatePortfolioInput) {
    const investor = await this.prisma.investor.findUnique({ where: { id: input.investorId } });
    if (!investor) throw new UnprocessableEntityException({ message: 'Investor not found', errors: { investorId: 'Select an investor' } });
    if (investor.status === 'CLOSED') throw new ConflictException('This investor relationship is closed.');
    await this.assertManager(input.managerId);

    return this.prisma.$transaction(
      async (tx) => {
        const accountId = await this.resolveAccountId(tx, { investorId: investor.id, baseCurrency: input.baseCurrency, accountId: input.accountId, createdById: ctx.userId });
        const ref = await this.nextRef(tx, input.name);

        const portfolio = await tx.portfolio.create({
          data: {
            ref,
            name: input.name,
            investorId: investor.id,
            accountId,
            type: input.type,
            baseCurrency: input.baseCurrency,
            managerId: input.managerId ?? null,
            benchmark: input.benchmark || null,
            inceptionDate: dateOnly(input.inceptionDate),
            description: input.description || null,
            status: 'ACTIVE',
            createdById: ctx.userId,
          },
        });
        // every portfolio gets its cash account (zero opening) in the same transaction
        await this.cashAccounts.ensureAccount(tx, portfolio, ctx);
        await this.audit.record(
          {
            ctx,
            entityType: 'Portfolio',
            entityId: portfolio.id,
            action: 'PORTFOLIO_CREATED',
            after: { ref: portfolio.ref, name: portfolio.name, investorId: investor.id, type: portfolio.type, baseCurrency: portfolio.baseCurrency, accountId },
          },
          tx,
        );
        return { id: portfolio.id, ref: portfolio.ref, name: portfolio.name };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
  }

  async update(ctx: RequestContext, id: string, input: UpdatePortfolioInput) {
    const before = await this.prisma.portfolio.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Portfolio not found');
    if (input.managerId !== undefined) await this.assertManager(input.managerId);
    if (before.status === 'SETUP' && input.status !== undefined) {
      throw new ConflictException('A portfolio in setup becomes active only through its activation gates (approve each gate, then activate).');
    }
    if (input.status !== undefined && input.status !== before.status && (input.status === 'CLOSED' || input.status === 'ON_HOLD')) {
      await this.assertCanLeaveActive(before, input.status);
    }
    const snap = (p: typeof before) => ({ name: p.name, managerId: p.managerId, benchmark: p.benchmark, description: p.description, status: p.status });
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.portfolio.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.managerId !== undefined ? { managerId: input.managerId || null } : {}),
          ...(input.benchmark !== undefined ? { benchmark: input.benchmark || null } : {}),
          ...(input.description !== undefined ? { description: input.description || null } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'Portfolio',
          entityId: id,
          action: input.status && input.status !== before.status ? 'PORTFOLIO_STATUS_CHANGED' : 'PORTFOLIO_UPDATED',
          before: snap(before),
          after: snap(u),
          metadata: { ref: before.ref },
        },
        tx,
      );
      return { id: u.id, ref: u.ref, name: u.name, status: u.status };
    });
  }

  /**
   * Closing or holding a portfolio is refused (409) while work is still open (consolidation defect D16 / UAT POR-005):
   *   CLOSED   : open orders (draft, pending approval, approved, part filled), unsettled trades (settlement pending, instructed or failed,
   *              or a pending transaction) and any remaining holding, cash included.
   *   ON_HOLD  : open orders only. A hold freezes new activity (the order controls already refuse every step on a non-active portfolio, so an
   *              open order would be stuck); settlements keep running and positions may remain, so neither blocks a hold.
   * The response lists what blocks, in the message and as `blockers`.
   */
  private async assertCanLeaveActive(p: { id: string; ref: string }, to: 'CLOSED' | 'ON_HOLD') {
    const closing = to === 'CLOSED';
    const [orders, settlements, pendingTxns, holdings] = await Promise.all([
      this.prisma.order.findMany({ where: { portfolioId: p.id, status: { in: ORDER_OPEN_STATUSES } }, select: { ref: true, status: true }, orderBy: { ref: 'asc' }, take: 50 }),
      closing ? this.prisma.settlement.findMany({ where: { portfolioId: p.id, status: { not: 'SETTLED' } }, select: { status: true, transaction: { select: { ref: true } } }, take: 50 }) : Promise.resolve([]),
      closing ? this.prisma.investmentTransaction.findMany({ where: { portfolioId: p.id, status: 'PENDING' }, select: { ref: true }, take: 50 }) : Promise.resolve([]),
      closing ? this.prisma.holding.findMany({ where: { portfolioId: p.id, quantity: { gt: 0 } }, select: { quantity: true, security: { select: { ticker: true } } }, take: 50 }) : Promise.resolve([]),
    ]);
    const blockers = {
      openOrders: orders.map((o) => ({ ref: o.ref, status: o.status })),
      unsettledTrades: [
        ...settlements.map((s) => ({ ref: s.transaction.ref, status: s.status })),
        ...pendingTxns.map((t) => ({ ref: t.ref, status: 'PENDING' })),
      ],
      holdings: holdings.map((h) => ({ ticker: h.security.ticker, quantity: h.quantity.toString() })),
    };
    const parts: string[] = [];
    const list = (xs: string[]) => (xs.length > 4 ? `${xs.slice(0, 4).join(', ')} and ${xs.length - 4} more` : xs.join(', '));
    if (blockers.openOrders.length) parts.push(`${blockers.openOrders.length} open order${blockers.openOrders.length === 1 ? '' : 's'} (${list(blockers.openOrders.map((o) => `${o.ref} ${o.status.toLowerCase().replace(/_/g, ' ')}`))}): cancel or reject ${blockers.openOrders.length === 1 ? 'it' : 'them'}`);
    if (blockers.unsettledTrades.length) parts.push(`${blockers.unsettledTrades.length} unsettled trade${blockers.unsettledTrades.length === 1 ? '' : 's'} (${list(blockers.unsettledTrades.map((t) => `${t.ref} ${t.status.toLowerCase()}`))}): settle or resolve ${blockers.unsettledTrades.length === 1 ? 'it' : 'them'}`);
    if (blockers.holdings.length) parts.push(`${blockers.holdings.length} holding${blockers.holdings.length === 1 ? '' : 's'} remain (${list(blockers.holdings.map((h) => `${h.ticker} ${formatQuantity(h.quantity)}`))}): sell, transfer or withdraw ${blockers.holdings.length === 1 ? 'it' : 'them'}`);
    if (parts.length) {
      throw new ConflictException({ statusCode: 409, message: `${p.ref} cannot be ${closing ? 'closed' : 'put on hold'}: ${parts.join('; ')}.`, blockers });
    }
  }

  // ── securities ────────────────────────────────────────────────────────────
  /** Active securities matching the search, asset class and tradable filters (the exchange is applied separately). */
  private securityBase(q: Pick<SecurityCountsQuery, 'q' | 'assetClass' | 'tradable'>): Prisma.SecurityWhereInput {
    const term = q.q?.trim();
    return {
      isActive: true,
      ...(q.assetClass ? { assetClass: q.assetClass } : q.tradable === 'true' ? { assetClass: { not: 'CASH' as const } } : {}),
      ...(term ? { OR: [{ ticker: { contains: term, mode: 'insensitive' } }, { name: { contains: term, mode: 'insensitive' } }, { isin: { contains: term, mode: 'insensitive' } }] } : {}),
    };
  }

  private exchangeWhere(x: SecurityListQuery['exchange']): Prisma.SecurityWhereInput {
    switch (x) {
      case 'ZSE':
        return { exchange: 'ZSE' };
      case 'VFEX':
        return { exchange: 'VFEX' };
      case 'local':
        return { exchange: { in: [...LOCAL_EXCHANGES] } };
      case 'other':
        return { OR: [{ exchange: null }, { exchange: { notIn: [...LOCAL_EXCHANGES] } }] };
      default:
        return {};
    }
  }

  /**
   * The securities master for pickers and registers. No hidden cap: `limit` and `offset` page through the whole list and `GET /securities/counts`
   * gives the total, so a caller always knows when it has not seen everything. Order: ZSE / VFEX equities first (by ticker), then the other ZSE / VFEX
   * instruments, then every other exchange.
   */
  async listSecurities(q: SecurityListQuery) {
    const base = { AND: [this.securityBase(q), this.exchangeWhere(q.exchange)] } satisfies Prisma.SecurityWhereInput;
    const otherLocal: Prisma.SecurityWhereInput = { OR: [{ exchange: null }, { exchange: { notIn: [...LOCAL_EXCHANGES] } }] };
    const segments: Array<{ where: Prisma.SecurityWhereInput; orderBy: Prisma.SecurityOrderByWithRelationInput[] }> = [
      { where: { AND: [base, { exchange: { in: [...LOCAL_EXCHANGES] }, assetClass: 'EQUITY' }] }, orderBy: [{ exchange: 'asc' }, { ticker: 'asc' }] },
      { where: { AND: [base, { exchange: { in: [...LOCAL_EXCHANGES] }, assetClass: { not: 'EQUITY' } }] }, orderBy: [{ exchange: 'asc' }, { assetClass: 'asc' }, { ticker: 'asc' }] },
      { where: { AND: [base, otherLocal] }, orderBy: [{ exchange: 'asc' }, { assetClass: 'asc' }, { ticker: 'asc' }] },
    ];
    const sizes = await Promise.all(segments.map((s) => this.prisma.security.count({ where: s.where })));
    let skip = q.offset;
    let take = q.limit;
    const parts: Array<Promise<Prisma.SecurityGetPayload<object>[]>> = [];
    segments.forEach((seg, i) => {
      const size = sizes[i]!;
      if (take <= 0) return;
      if (skip >= size) {
        skip -= size;
        return;
      }
      const n = Math.min(take, size - skip);
      parts.push(this.prisma.security.findMany({ where: seg.where, orderBy: seg.orderBy, skip, take: n }));
      skip = 0;
      take -= n;
    });
    const rows = (await Promise.all(parts)).flat();
    return rows.map((s) => ({
      id: s.id,
      ticker: s.ticker,
      name: s.name,
      isin: s.isin,
      assetClass: s.assetClass,
      currency: s.currency,
      exchange: s.exchange,
      lastPrice: s.lastPrice.toString(),
      priceDate: s.priceDate,
    }));
  }

  /** How many active securities each exchange group holds for the same search: `{ ZSE, VFEX, other, total }` (`other` includes securities with no exchange). */
  async securityCounts(q: SecurityCountsQuery) {
    const grouped = await this.prisma.security.groupBy({ by: ['exchange'], where: this.securityBase(q), _count: { _all: true } });
    let zse = 0;
    let vfex = 0;
    let other = 0;
    for (const g of grouped) {
      if (g.exchange === 'ZSE') zse += g._count._all;
      else if (g.exchange === 'VFEX') vfex += g._count._all;
      else other += g._count._all;
    }
    return { ZSE: zse, VFEX: vfex, local: zse + vfex, other, total: zse + vfex + other };
  }

  async createSecurity(ctx: RequestContext, input: CreateSecurityInput) {
    const dup = await this.prisma.security.findUnique({ where: { ticker: input.ticker }, select: { id: true } });
    if (dup) throw new ConflictException(`A security with ticker ${input.ticker} already exists.`);
    const s = await this.prisma.$transaction(async (tx) => {
      const created = await tx.security.create({
        data: {
          ticker: input.ticker,
          name: input.name,
          assetClass: input.assetClass,
          currency: input.currency,
          lastPrice: input.lastPrice,
          isin: input.isin || null,
          exchange: input.exchange || null,
          priceSource: 'Manual entry',
        },
      });
      await this.audit.record(
        { ctx, entityType: 'Security', entityId: created.id, action: 'SECURITY_CREATED', after: { ticker: created.ticker, name: created.name, assetClass: created.assetClass, currency: created.currency } },
        tx,
      );
      return created;
    });
    return {
      id: s.id,
      ticker: s.ticker,
      name: s.name,
      isin: s.isin,
      assetClass: s.assetClass,
      currency: s.currency,
      exchange: s.exchange,
      lastPrice: s.lastPrice.toString(),
      priceDate: s.priceDate,
    };
  }
}
