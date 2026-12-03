import { Injectable, NotFoundException } from '@nestjs/common';
import { ASSET_CLASS_LABELS, PORTFOLIO_TYPE_LABELS, SIMPLIFIED_VALUATION_NOTICE, formatDate, formatQuantity, formatPrice } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, sum, toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { DocumentsService } from '../documents/documents.service';
import { PerformanceEngine, TWR_METHOD_LABEL } from '../performance/performance.engine';
import { toPct } from '../performance/performance-math';
import { renderStatementHtml } from '../investor-portal/statement-html';
import { collectStatementFees } from './statement-fees';

/**
 * Generates a printable investor statement from STORED portfolio records and freezes it as a
 * document version (so download/print always return exactly the approved content, RPT-009).
 * The document starts as DRAFT: an independent approver must approve it (RPT-004) before it can be
 * published to the investor.
 */
@Injectable()
export class StatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docs: DocumentsService,
    private readonly refs: ReferenceService,
    private readonly audit: AuditService,
    private readonly engine: PerformanceEngine,
  ) {}

  async generate(ctx: RequestContext, input: { portfolioId: string; asOf: string; periodStart?: string }) {
    const portfolio = await this.prisma.portfolio.findUnique({
      where: { id: input.portfolioId },
      include: {
        investor: true,
        manager: { select: { name: true } },
        holdings: { include: { security: true }, orderBy: { marketValue: 'desc' } },
      },
    });
    if (!portfolio) throw new NotFoundException('Portfolio not found');

    const asOf = dateOnly(input.asOf);
    const today = todayUtc();
    const periodStart = input.periodStart ? dateOnly(input.periodStart) : new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), 1));

    // Valuation points: nearest at/before the period start and the statement date.
    const [openPoint, closePoint, txns, fees] = await Promise.all([
      this.prisma.portfolioValuation.findFirst({ where: { portfolioId: portfolio.id, asOf: { lte: periodStart } }, orderBy: { asOf: 'desc' } }),
      this.prisma.portfolioValuation.findFirst({ where: { portfolioId: portfolio.id, asOf: { lte: asOf } }, orderBy: { asOf: 'desc' } }),
      this.prisma.investmentTransaction.findMany({
        where: { portfolioId: portfolio.id, status: 'COMPLETED', tradeDate: { gte: periodStart, lte: asOf } },
        include: { security: { select: { ticker: true } } },
        orderBy: { tradeDate: 'asc' },
      }),
      // fees charged: RELEASED NAV runs plus completed FEE transactions (NX-014; definitions in statement-fees.ts)
      collectStatementFees(this.prisma, portfolio, periodStart, asOf),
    ]);

    // Period return: ALWAYS the engine's time-weighted return between the stored valuation points that bracket the period (contributions and
    // withdrawals neutralised), or the locked official return for exactly that window. Never the simple closing / opening ratio, which counts
    // subscriptions as gains. When it cannot be measured the statement says why instead of showing a different figure.
    const window = openPoint && closePoint && closePoint.asOf.getTime() > openPoint.asOf.getTime() ? { start: toISODate(openPoint.asOf), end: toISODate(closePoint.asOf) } : null;
    let periodReturn: number | null = null;
    let benchmarkReturn: number | null = null;
    let returnNote: string | undefined;
    let officialRef: string | null = null;
    if (!window) {
      returnNote = 'Return not available: fewer than two stored valuation points bracket this period.';
    } else {
      const [base, lock] = await Promise.all([
        this.engine.load(portfolio.id),
        this.prisma.performanceLock.findFirst({ where: { portfolioId: portfolio.id, status: 'LOCKED', periodStart: dateOnly(window.start), periodEnd: dateOnly(window.end) }, select: { ref: true, twr: true, benchmarkReturn: true } }),
      ]);
      const q = this.engine.quickReturn(base, window.start, window.end);
      if (lock) {
        officialRef = lock.ref;
        periodReturn = lock.twr.toDecimalPlaces(2).toNumber();
        benchmarkReturn = lock.benchmarkReturn ? lock.benchmarkReturn.toDecimalPlaces(2).toNumber() : toPct(q.benchmark, 2);
      } else {
        periodReturn = toPct(q.twr, 2);
        benchmarkReturn = toPct(q.benchmark, 2);
        if (periodReturn === null) returnNote = `Return not available: ${q.reason ?? 'the data is incomplete'}`;
      }
    }

    const holdingsTotal = sum(portfolio.holdings.map((h) => h.marketValue));
    // Statement date in the past → valuation series; today or later → current holdings (MVP model).
    const closing = asOf >= today || !closePoint ? holdingsTotal : closePoint.nav;
    const opening = openPoint?.nav;
    const pct = (a: ReturnType<typeof D>, b?: ReturnType<typeof D> | null) => (b && !b.isZero() ? a.sub(b).div(b).mul(100).toDecimalPlaces(2).toString() : undefined);
    // benchmark: the engine's benchmark return when the portfolio has an assigned benchmark, else the ratio of the stored benchmark index (a price index, no flows in it)
    const bench = benchmarkReturn !== null ? String(benchmarkReturn) : openPoint?.benchmarkIndex && closePoint?.benchmarkIndex ? pct(closePoint.benchmarkIndex, openPoint.benchmarkIndex) : undefined;

    const total = holdingsTotal.isZero() ? D(1) : holdingsTotal;
    const reference = await this.refs.generic('STM', 4);
    const notes = [SIMPLIFIED_VALUATION_NOTICE];
    if (asOf < today) notes.push(`Holdings are current positions at generation time; the closing value for ${formatDate(asOf)} is taken from the stored valuation series.`);

    const html = renderStatementHtml({
      reference: `${reference}-${portfolio.ref}-${toISODate(asOf)}`,
      title: `Investor Statement: ${portfolio.name}`,
      investor: {
        name: portfolio.investor.legalName,
        ref: portfolio.investor.ref,
        registrationNumber: portfolio.investor.registrationNumber,
        contactName: portfolio.investor.contactName,
        address: portfolio.investor.registeredAddress,
      },
      reportingDate: toISODate(asOf),
      periodStart: toISODate(periodStart),
      currency: portfolio.baseCurrency,
      generatedAt: new Date(),
      preparedBy: ctx.name,
      returnMethod: `${officialRef ? `Time-weighted return; official locked figure ${officialRef}. ` : ''}${TWR_METHOD_LABEL}. Measured between the stored valuation points shown beside each return; the closing value above may be a later live valuation.`,
      portfolios: [
        {
          ref: portfolio.ref,
          name: portfolio.name,
          type: PORTFOLIO_TYPE_LABELS[portfolio.type],
          openingValue: opening?.toString(),
          closingValue: closing.toString(),
          periodReturnPct: periodReturn !== null ? String(periodReturn) : undefined,
          returnWindow: window ? `${formatDate(window.start)} to ${formatDate(window.end)}` : undefined,
          returnNote,
          benchmarkReturnPct: bench,
        },
      ],
      holdings: portfolio.holdings.map((h) => ({
        portfolio: portfolio.ref,
        ticker: h.security.ticker,
        name: h.security.name,
        assetClass: ASSET_CLASS_LABELS[h.security.assetClass],
        quantity: h.quantity.toString(),
        price: h.currentPrice.toString(),
        marketValue: h.marketValue.toString(),
        weightPct: h.marketValue.div(total).mul(100).toDecimalPlaces(2).toString(),
      })),
      activity: txns.map((t) => ({
        date: toISODate(t.tradeDate),
        portfolio: portfolio.ref,
        description:
          t.type === 'TRADE' && t.security
            ? `${t.side === 'BUY' ? 'Buy' : 'Sell'} ${formatQuantity(t.quantity.toString())} ${t.security.ticker} @ ${formatPrice(t.price.toString())} (${t.ref})`
            : `${t.type.replace('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} (${t.ref})`,
        amount: t.amount.toString(),
      })),
      fees: [fees],
      totalValue: closing.toString(),
      notes,
    });

    const buffer = Buffer.from(html, 'utf8');
    const doc = await this.docs.create(
      { buffer, originalname: `statement-${portfolio.ref}-${toISODate(asOf)}.html`, mimetype: 'text/html', size: buffer.length },
      {
        title: `Investor Statement: ${portfolio.name} (${formatDate(asOf)})`,
        category: 'STATEMENT',
        status: 'DRAFT',
        audience: 'INTERNAL',
        investorId: portfolio.investorId,
        portfolioId: portfolio.id,
        reportDate: asOf,
      },
      { ctx },
    );
    await this.audit.record({
      ctx,
      entityType: 'Document',
      entityId: doc.id,
      action: 'STATEMENT_GENERATED',
      after: { ref: doc.ref, portfolio: portfolio.ref, asOf: toISODate(asOf), closingValue: closing.toString() },
      metadata: { fees: { currency: fees.currency, releasedNavRuns: fees.runs.map((r) => r.ref), totalPeriod: fees.totalPeriod, sinceInception: fees.sinceInception.total, flags: fees.flags } },
    });
    return doc;
  }
}
