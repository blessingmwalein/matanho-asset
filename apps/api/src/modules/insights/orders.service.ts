import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { D, money, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { defaultSector, kindOf } from '../market-data/synthetic-bars';
import { PriceService, type PricePoint } from '../market-data/price.service';
import { indicative, seeded } from './sample-data';

/**
 * Insights: Orders & Execution.
 *  - REAL: the securities master (ticker, issuer, exchange, sector, last price + price date), the stored daily price history
 *    (candles with 20-day average and 9-day EMA, sparklines, day change; all from `SecurityPrice` through `PriceService`),
 *    and a security's holdings. A security with no stored history shows none (`hasHistory: false`) instead of a made-up series.
 *  - INDICATIVE: the research note (rating, reference price, bullets). There is no research provider.
 */

export type CandleRange = '1M' | '3M' | '1Y';
const RANGE_BARS: Record<CandleRange, number> = { '1M': 22, '3M': 65, '1Y': 260 };
/** Bars read for the candle chart: the longest range plus 30 bars of indicator warm-up. */
const SERIES_BARS = 290;
const SPARK_BARS = 30;

const EXCHANGE_NAMES: Record<string, string> = {
  ZSE: 'Zimbabwe Stock Exchange',
  VFEX: 'Victoria Falls Stock Exchange',
  JSE: 'Johannesburg Stock Exchange',
  'NYSE Arca': 'NYSE Arca',
  NASDAQ: 'Nasdaq',
  OTC: 'Over the counter',
};

export interface Bar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  ma20: number | null;
  ema9: number;
  /** no new price was stored for this trading day: the previous close is carried (flat bar, no volume) */
  carried?: true;
  /** drawn close-to-close: the open is the previous trading day's close, not the day's first trade (the day has no stored range) */
  derived?: true;
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const pct2 = (last: number, prev: number) => Math.round((last / prev - 1) * 1e4) / 1e2;

type FilledPoint = PricePoint & { carried?: true; derived?: true };
const DAY_MS = 86_400_000;
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/**
 * A price for every trading day. The exchange feeds publish only today's price, and a thinly traded security may print nothing on a day
 * (AAU.VX has 11 and 15 Dec but nothing on Monday 14 Dec). A weekday without a stored bar carries the previous close as a flat bar with no
 * volume (`carried`), which is what an unchanged price means; weekends are skipped. Nothing is written: this is a view over the stored bars.
 * Days after the last stored bar, up to `until` (the newest price date in the market), are filled only while the security is current (its last
 * bar within 7 days of `until`), so one that stopped pricing weeks ago ends at its last real bar instead of drawing a long flat tail.
 */
export function fillTradingDays(points: PricePoint[], until: string | null): FilledPoint[] {
  if (points.length === 0) return [];
  const out: FilledPoint[] = [];
  const carryTo = (endMs: number) => {
    const prev = out[out.length - 1]!;
    for (let d = dayMs(prev.date) + DAY_MS; d <= endMs; d += DAY_MS) {
      const dow = new Date(d).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      out.push({ date: new Date(d).toISOString().slice(0, 10), open: prev.close, high: prev.close, low: prev.close, close: prev.close, volume: 0, source: prev.source, carried: true });
    }
  };
  for (const p of points) {
    if (out.length) carryTo(dayMs(p.date) - DAY_MS);
    out.push(p);
  }
  const lastDate = points[points.length - 1]!.date;
  if (until && until > lastDate && dayMs(until) - dayMs(lastDate) <= 7 * DAY_MS) carryTo(dayMs(until));
  return out;
}

/**
 * Candles for days that only have a price. The feeds give one price a day, and the intraday job builds a range only when the price moves during
 * the day, so a stored bar is often flat (open = high = low = close). Such a bar is drawn from the previous trading day's close to its own close
 * (high and low are those two), flagged `derived`, so a day with a price move shows as a candle. A day with its own stored range, a carried day
 * and the first bar are left as they are. The open of a derived candle is yesterday's close, not the day's first trade; the screen says so.
 */
export function closeToClose(points: FilledPoint[]): FilledPoint[] {
  return points.map((p, i) => {
    const prev = points[i - 1];
    const flat = p.open === p.close && p.high === p.low && p.high === p.close;
    if (!prev || p.carried || !flat || prev.close === p.close) return p;
    return { ...p, open: prev.close, high: Math.max(prev.close, p.close), low: Math.min(prev.close, p.close), derived: true };
  });
}

/** Candles with the 20-day simple average and the 9-day EMA computed from the stored closes (EMA seeded with the first close). */
function withIndicators(points: FilledPoint[]): Bar[] {
  let ema = points[0]?.close ?? 0;
  return points.map((p, i) => {
    ema = i === 0 ? p.close : p.close * (2 / 10) + ema * (1 - 2 / 10);
    let ma: number | null = null;
    if (i >= 19) {
      let s = 0;
      for (let k = i - 19; k <= i; k++) s += points[k]!.close;
      ma = s / 20;
    }
    return { t: p.date, o: r6(p.open), h: r6(p.high), l: r6(p.low), c: r6(p.close), v: Math.round(p.volume), ma20: ma === null ? null : r6(ma), ema9: r6(ema), ...(p.carried ? { carried: true as const } : {}), ...(p.derived ? { derived: true as const } : {}) };
  });
}

@Injectable()
export class OrdersInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly prices: PriceService,
  ) {}

  /**
   * Tradeable ZSE and VFEX securities (cash lines excluded, no row cap) with sector, sparkline and day change from the stored price history.
   * Securities on any other exchange are not listed here (they stay reachable from the order ticket's "Other exchanges" filter); how many
   * each exchange holds comes from `GET /securities/counts`, so the screen can show "ZSE 62 · VFEX 9" and never hides a gap silently.
   */
  async securities() {
    const rows = await this.prisma.security.findMany({
      where: { isActive: true, assetClass: { not: 'CASH' }, exchange: { in: ['ZSE', 'VFEX'] } },
      orderBy: [{ exchange: 'asc' }, { ticker: 'asc' }],
    });
    const securities = rows.map((s) => ({
      id: s.id,
      ticker: s.ticker,
      name: s.name,
      isin: s.isin,
      assetClass: s.assetClass,
      kind: kindOf(s.assetClass, s.name),
      currency: s.currency,
      exchange: s.exchange,
      exchangeName: s.exchange ? (EXCHANGE_NAMES[s.exchange] ?? s.exchange) : null,
      lastPrice: s.lastPrice.toFixed(),
      priceDate: toISODate(s.priceDate),
      priceSource: s.priceSource,
    }));
    const [bars, until] = await Promise.all([
      this.prices.barsMany(
        rows.map((s) => s.id),
        SPARK_BARS,
      ),
      this.newestPriceDate(),
    ]);
    const sources = new Set<string>();
    const market: Record<string, { sector: string; dayChangePct: number | null; spark: number[]; hasHistory: boolean; lastBar: string | null; source: string | null }> = {};
    for (const s of rows) {
      const b = bars.get(s.id) ?? [];
      const last = b[b.length - 1];
      const prev = b[b.length - 2];
      if (last) sources.add(last.source);
      market[s.ticker] = {
        sector: s.sector ?? defaultSector(s.ticker, s.assetClass, s.name),
        // null (shown as a dash) until two daily bars exist: 0 would read as "unchanged today"
        dayChangePct: last && prev && prev.close > 0 ? pct2(last.close, prev.close) : null,
        spark: fillTradingDays(b, until).map((x) => x.close),
        hasHistory: b.length > 0,
        lastBar: last?.date ?? null,
        source: last?.source ?? null,
      };
    }
    const without = Object.values(market).filter((m) => !m.hasHistory).length;
    return {
      securities,
      market: {
        note: `${rows.length ? 'Universe: active ZSE and VFEX securities. ' : 'No active ZSE or VFEX securities are loaded yet. '}Sparklines and day change come from stored daily closes${sources.size ? ` (${[...sources].sort().join(', ')})` : ''}; ${without ? `${without} security${without === 1 ? ' has' : ' have'} no price history yet and shows none. ` : ''}Last price and price date come from the securities master.`,
        sources: [...sources].sort(),
        bySecurity: market,
      },
    };
  }

  /** Newest price date across the listed ZSE/VFEX securities: the day up to which a current security's gaps are carried forward. */
  private async newestPriceDate(): Promise<string | null> {
    const r = await this.prisma.security.aggregate({ _max: { priceDate: true }, where: { exchange: { in: ['ZSE', 'VFEX'] } } });
    return r._max.priceDate ? toISODate(r._max.priceDate) : null;
  }

  private async mustFind(ticker: string) {
    const sec = await this.prisma.security.findUnique({ where: { ticker } });
    if (!sec) throw new NotFoundException('Security not found');
    return sec;
  }

  /** OHLCV candles (+ MA 20 / EMA 9) from the stored history, with an indicative research note. */
  async candles(ticker: string, rangeRaw: string | undefined) {
    const range = (rangeRaw ?? '3M').toUpperCase() as CandleRange;
    if (!(range in RANGE_BARS)) throw new BadRequestException('range must be 1M, 3M or 1Y');
    const sec = await this.mustFind(ticker);
    const points = await this.prices.bars(sec.id, SERIES_BARS);
    const bars = withIndicators(closeToClose(fillTradingDays(points, await this.newestPriceDate())));
    const realLast = points[points.length - 1];
    const realPrev = points[points.length - 2];
    const slice = bars.slice(-RANGE_BARS[range]);
    const last = bars[bars.length - 1];
    const year = bars.slice(-260);
    const lastPx = Number(sec.lastPrice);
    const hi = year.length ? Math.max(...year.map((b) => b.h)) : lastPx;
    const lo = year.length ? Math.min(...year.map((b) => b.l)) : lastPx;
    const kind = kindOf(sec.assetClass, sec.name);
    const rnd = seeded(`${sec.ticker}:research`);
    const ratings = ['Overweight', 'Neutral', 'Neutral', 'Underweight'] as const;
    const rating = ratings[Math.floor(rnd() * ratings.length)]!;
    const upside = rating === 'Overweight' ? 0.08 + rnd() * 0.1 : rating === 'Underweight' ? -(0.04 + rnd() * 0.06) : -0.02 + rnd() * 0.06;
    const ma = last?.ma20 ?? lastPx;
    const trend = (last?.c ?? lastPx) >= ma ? 'above' : 'below';
    const bullets =
      kind === 'FIXED_INCOME'
        ? ['Carry is the main return driver; price moves are small and rate-led.', 'Check settlement cycle and counterparty limits before sizing.', 'Hold-to-maturity cash flows are not modelled in the MVP.']
        : kind === 'ETF'
          ? ['Diversified exposure: single-issuer limits look through to the fund, not the wrapper.', 'Liquidity depends on the primary listing; confirm trading hours.', 'Tracking difference is not measured in the MVP.']
          : ['Liquidity on local boards can be thin: size orders against average daily volume.', 'Check single-issuer and sector limits before adding to an existing position.', 'Corporate actions and dividend dates are not loaded in the MVP.'];
    return {
      ticker: sec.ticker,
      range,
      currency: sec.currency,
      lastPrice: sec.lastPrice.toFixed(),
      priceDate: toISODate(sec.priceDate),
      // from the two newest STORED closes: a carried day is not a price move
      dayChangePct: realLast && realPrev && realPrev.close > 0 ? pct2(realLast.close, realPrev.close) : null,
      candles: slice,
      // additive: where the history comes from and how much of it there is
      hasHistory: bars.length > 0,
      /** days with a stored price; `seriesBars` also counts the carried days that fill the gaps */
      historyBars: points.length,
      seriesBars: bars.length,
      /** date of the oldest stored bar (the chart tells the user since when the history builds) */
      firstBar: bars[0]?.t ?? null,
      source: points[points.length - 1]?.source ?? null,
      // the research note is the only sample block left on this response
      research: indicative({
        rating,
        targetPrice: r6(lastPx * (1 + upside)),
        range52w: { low: r6(lo), high: r6(hi) },
        range52wBars: year.length,
        summary: bars.length
          ? `${sec.name} is trading ${trend} its 20-day average. The sample view is ${rating.toLowerCase()} with an indicative 12-month reference price shown below.`
          : `No price history is stored for ${sec.name} yet. Import prices under Operations, Market data. The sample view is ${rating.toLowerCase()}.`,
        bullets,
        disclaimer: 'Sample research note for demonstration. Not investment advice and not sourced from a research provider.',
      }),
    };
  }

  /** REAL: holdings of the security across active portfolios. */
  async position(ticker: string) {
    const sec = await this.mustFind(ticker);
    const holdings = await this.prisma.holding.findMany({
      where: { securityId: sec.id, portfolio: { status: { not: 'CLOSED' } } },
      include: { portfolio: { select: { id: true, ref: true, name: true, investor: { select: { legalName: true } } } } },
      orderBy: { marketValue: 'desc' },
    });
    const portfolioIds = holdings.map((h) => h.portfolioId);
    const [navs, held, nav] = await Promise.all([
      portfolioIds.length ? this.prisma.holding.groupBy({ by: ['portfolioId'], where: { portfolioId: { in: portfolioIds } }, _sum: { marketValue: true } }) : Promise.resolve([]),
      this.prisma.holding.aggregate({ where: { portfolio: { status: { not: 'CLOSED' } } }, _sum: { marketValue: true } }),
      this.prisma.commitment.aggregate({ where: { status: 'ACTIVE' }, _sum: { nav: true } }),
    ]);
    const navOf = new Map(navs.map((n) => [n.portfolioId, D(n._sum.marketValue)]));
    const aum = D(held._sum.marketValue).add(D(nav._sum.nav));

    let qty = D(0);
    let mv = D(0);
    let cost = D(0);
    const rows = holdings.map((h) => {
      const c = money(D(h.quantity).mul(D(h.averageCost)));
      const pnl = money(D(h.marketValue).sub(c));
      const pn = navOf.get(h.portfolioId) ?? D(0);
      qty = qty.add(D(h.quantity));
      mv = mv.add(D(h.marketValue));
      cost = cost.add(c);
      return {
        id: h.id,
        portfolio: { id: h.portfolio.id, ref: h.portfolio.ref, name: h.portfolio.name, investorName: h.portfolio.investor.legalName },
        quantity: h.quantity.toFixed(),
        averageCost: h.averageCost.toFixed(),
        currentPrice: h.currentPrice.toFixed(),
        currency: h.currency,
        marketValue: h.marketValue.toFixed(2),
        costBasis: c.toFixed(2),
        weightPct: pn.isZero() ? 0 : D(h.marketValue).div(pn).mul(100).toDecimalPlaces(2).toNumber(),
        unrealisedPnl: pnl.toFixed(2),
        unrealisedPct: c.isZero() ? 0 : pnl.div(c).mul(100).toDecimalPlaces(2).toNumber(),
        valuationDate: toISODate(h.valuationDate),
        status: h.status,
      };
    });
    const pnl = money(mv.sub(cost));
    return {
      security: { id: sec.id, ticker: sec.ticker, name: sec.name, currency: sec.currency, lastPrice: sec.lastPrice.toFixed(), priceDate: toISODate(sec.priceDate), priceSource: sec.priceSource },
      holdings: rows,
      totals: {
        portfolios: rows.length,
        quantity: qty.toFixed(),
        marketValue: money(mv).toFixed(2),
        costBasis: cost.toFixed(2),
        unrealisedPnl: pnl.toFixed(2),
        unrealisedPct: cost.isZero() ? 0 : pnl.div(cost).mul(100).toDecimalPlaces(2).toNumber(),
        weightOfAumPct: aum.isZero() ? 0 : mv.div(aum).mul(100).toDecimalPlaces(2).toNumber(),
      },
    };
  }
}
