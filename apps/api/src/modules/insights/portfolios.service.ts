import { Injectable } from '@nestjs/common';
import { sum, toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { latestEffective } from './limit-view';
import { aggregate, mtdPct, portfolioMetrics, seriesByPortfolio, ytdReturns } from './portfolio-metrics';

/** Insights: Whole Portfolio register (real values; risk status is evaluated against the ACTIVE limit book). */
@Injectable()
export class PortfoliosInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly limits: LimitEngine,
  ) {}

  async register() {
    // every portfolio is listed (closed ones only when the status filter asks for them); KPIs cover the open book
    const [portfolios, holdings, valuations, evaluation, activeLimits] = await Promise.all([
      this.prisma.portfolio.findMany({
        orderBy: { ref: 'asc' },
        select: { id: true, ref: true, name: true, type: true, baseCurrency: true, status: true, benchmark: true, manager: { select: { name: true } }, investor: { select: { id: true, legalName: true } } },
      }),
      this.prisma.holding.findMany({
        select: { portfolioId: true, marketValue: true, security: { select: { id: true, ticker: true, name: true, assetClass: true, exchange: true } } },
      }),
      this.prisma.portfolioValuation.findMany({ orderBy: { asOf: 'asc' }, select: { portfolioId: true, asOf: true, nav: true, benchmarkIndex: true } }),
      this.limits.evaluate(),
      this.limits.activeLimits(),
    ]);

    const series = seriesByPortfolio(valuations);
    const rows = portfolioMetrics(portfolios, holdings, series, evaluation.rows);
    const openRows = rows.filter((r) => r.status !== 'CLOSED');
    const openSeries = new Map(Array.from(series.entries()).filter(([id]) => openRows.some((r) => r.id === id)));
    const whole = aggregate(openSeries);
    const ret = ytdReturns(whole);
    const totalAum = sum(openRows.map((r) => r.aum));
    const cash = sum(openRows.map((r) => r.cash));
    const open_ = openRows.filter((r) => r.risk.status !== 'within');
    const hard = openRows.filter((r) => r.risk.status === 'breach');
    const mtd = mtdPct(whole);

    // headline thresholds of the house limits the register has always shown (kept for the existing UI; absent when retired)
    const house = (metric: string) => activeLimits.find((l) => l.scope === 'HOUSE' && l.metric === metric);
    const issuerLimit = house('SINGLE_ISSUER');
    const illiquidLimit = house('ILLIQUID');
    const warn = issuerLimit?.warnFraction ?? illiquidLimit?.warnFraction;

    return {
      asOf: toISODate(todayUtc()),
      currency: 'USD',
      kpis: {
        totalAum: totalAum.toFixed(2),
        aumMtdPct: mtd,
        cash: cash.toFixed(2),
        cashPct: totalAum.isZero() ? 0 : cash.div(totalAum).mul(100).toNumber(),
        weightedReturn: ret.composite,
        benchmarkReturn: ret.benchmark,
        activeReturn: ret.active,
        activeCount: openRows.filter((r) => r.status === 'ACTIVE').length,
      },
      portfolios: rows,
      // Risk status comes from the evaluated limit book (real limits, versions and maker-checker approvals).
      policy: {
        openBreaches: open_.length,
        hardBreaches: hard.length,
        limits: {
          ...(issuerLimit ? { singleIssuerPct: issuerLimit.threshold.toNumber() } : {}),
          ...(illiquidLimit ? { illiquidPct: illiquidLimit.threshold.toNumber() } : {}),
          ...(warn ? { nearLimitFraction: warn.toNumber() } : {}),
        },
        activeLimits: activeLimits.length,
        effectiveFrom: latestEffective(activeLimits),
        note: `Risk status compares calculated exposures with the ${activeLimits.length} active limit${activeLimits.length === 1 ? '' : 's'} in the limit book. A portfolio limit overrides the house limit for the same measure.`,
      },
      /** filter options for the register */
      options: {
        currencies: Array.from(new Set(rows.map((r) => r.baseCurrency))).sort(),
        investors: Array.from(new Map(rows.map((r) => [r.investor.id, r.investor.legalName])).entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      },
    };
  }
}
