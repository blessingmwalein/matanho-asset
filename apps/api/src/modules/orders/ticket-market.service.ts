import { Injectable, NotFoundException } from '@nestjs/common';
import { type OrderMarketContext, type TicketPoint, type TicketRange } from '@nexus/shared';
import { toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PriceService } from '../market-data/price.service';

const EXCHANGE_NAMES: Record<string, string> = {
  ZSE: 'Zimbabwe Stock Exchange',
  VFEX: 'Victoria Falls Stock Exchange',
  JSE: 'Johannesburg Stock Exchange',
  'NYSE Arca': 'NYSE Arca',
  NASDAQ: 'Nasdaq',
  OTC: 'Over the counter',
};
/** Calendar days each chart range covers, counted back from the latest stored bar. 1D is the last two daily closes (no intraday data is stored). */
const RANGE_DAYS: Record<Exclude<TicketRange, '1D'>, number> = { '1M': 31, '3M': 92, '1Y': 365 };
const VOLUME_BARS = 20;
const round = (n: number, dp = 6) => Math.round(n * 10 ** dp) / 10 ** dp;
const shiftDays = (iso: string, days: number) => toISODate(new Date(new Date(`${iso}T00:00:00.000Z`).getTime() + days * 86_400_000));

/**
 * The order ticket's market context: security header, last price with day change, the price series for 1D / 1M / 3M / 1Y and
 * the stats grid. Everything comes from the securities master, the stored daily bars (`SecurityPrice`) and the corporate-actions
 * register. A statistic the data cannot support (market cap, P/E, P/B, a dividend yield with no dividends) is returned as null
 * with the reason, never as an invented number.
 */
@Injectable()
export class TicketMarketService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PriceService,
  ) {}

  async context(securityId: string): Promise<OrderMarketContext> {
    const sec = await this.prisma.security.findUnique({ where: { id: securityId } });
    if (!sec) throw new NotFoundException('Security not found');

    const since = shiftDays(toISODate(new Date()), -400);
    const [bars, dividends] = await Promise.all([
      this.prices.series(sec.id, 365),
      this.prisma.corporateAction.findMany({
        where: { securityId: sec.id, type: 'DIVIDEND', status: { not: 'CANCELLED' }, ratePerShare: { not: null }, OR: [{ exDate: { gte: new Date(`${since}T00:00:00.000Z`) } }, { exDate: null, payDate: { gte: new Date(`${since}T00:00:00.000Z`) } }] },
        select: { ratePerShare: true, currency: true, exDate: true, payDate: true },
      }),
    ]);

    const lastBar = bars[bars.length - 1];
    const prevBar = bars[bars.length - 2];
    const latestDate = lastBar?.date ?? toISODate(sec.priceDate);
    const lastPrice = Number(sec.lastPrice) > 0 ? Number(sec.lastPrice) : (lastBar?.close ?? 0);
    const change = lastBar && prevBar ? lastBar.close - prevBar.close : null;
    const changePct = lastBar && prevBar && prevBar.close > 0 ? Math.round((lastBar.close / prevBar.close - 1) * 1e4) / 1e2 : null;

    const point = (b: (typeof bars)[number]): TicketPoint => ({ t: b.date, c: round(b.close) });
    const within = (days: number) => {
      const from = shiftDays(latestDate, -days);
      return bars.filter((b) => b.date >= from).map(point);
    };
    const series: Record<TicketRange, TicketPoint[]> = {
      '1D': bars.slice(-2).map(point),
      '1M': within(RANGE_DAYS['1M']),
      '3M': within(RANGE_DAYS['3M']),
      '1Y': within(RANGE_DAYS['1Y']),
    };

    // 52-week range from the stored bars' highs and lows (says how many bars when the history is shorter than a year)
    const range52 = bars.length >= 2 ? { low: round(Math.min(...bars.map((b) => b.low))), high: round(Math.max(...bars.map((b) => b.high))) } : null;
    const days = bars.length >= 2 ? Math.round((new Date(`${latestDate}T00:00:00.000Z`).getTime() - new Date(`${bars[0]!.date}T00:00:00.000Z`).getTime()) / 86_400_000) : 0;

    const recent = bars.slice(-VOLUME_BARS);
    const volSum = recent.reduce((a, b) => a + b.volume, 0);
    const avgVolume = recent.length >= 5 && volSum > 0 ? Math.round(volSum / recent.length) : null;
    const lastVolume = lastBar && lastBar.volume > 0 ? Math.round(lastBar.volume) : null;

    // trailing 12-month cash dividends in the security's own currency, over the last price
    const horizon = shiftDays(latestDate, -365);
    const paid = dividends.filter((d) => d.currency === sec.currency && ((d.exDate ? toISODate(d.exDate) : d.payDate ? toISODate(d.payDate) : '') >= horizon));
    const perShare = paid.reduce((a, d) => a + Number(d.ratePerShare), 0);
    const dividendYield = paid.length && lastPrice > 0 ? Math.round((perShare / lastPrice) * 1e4) / 1e2 : null;

    return {
      security: {
        id: sec.id,
        ticker: sec.ticker,
        name: sec.name,
        isin: sec.isin,
        assetClass: sec.assetClass,
        currency: sec.currency,
        exchange: sec.exchange && sec.exchange !== 'n/a' ? sec.exchange : null,
        exchangeName: sec.exchange ? (EXCHANGE_NAMES[sec.exchange] ?? null) : null,
        sector: sec.sector,
        lastPrice: sec.lastPrice.toFixed(),
        priceDate: toISODate(sec.priceDate),
        priceSource: sec.priceSource,
        logoUrl: null,
      },
      quote: { last: lastPrice.toString(), changePct, change: change === null ? null : round(change), previousClose: prevBar ? round(prevBar.close).toString() : null, asOf: toISODate(sec.priceDate), caption: 'latest close' },
      history: { bars: bars.length, from: bars[0]?.date ?? null, to: lastBar?.date ?? null, source: lastBar?.source ?? null },
      series,
      stats: {
        marketCap: { value: null, note: 'Shares outstanding are not stored for this security.' },
        pe: { value: null, note: 'No fundamentals feed is connected.' },
        pb: { value: null, note: 'No fundamentals feed is connected.' },
        dividendYield: paid.length && dividendYield !== null ? { value: dividendYield, note: `Trailing 12 months of cash dividends in the corporate-actions register (${paid.length} payment${paid.length === 1 ? '' : 's'}).` } : { value: null, note: 'No cash dividends in the corporate-actions register for the last 12 months.' },
        range52w: range52 ? { value: range52, note: days >= 350 ? 'Stored daily highs and lows, last 52 weeks.' : `Stored daily highs and lows over ${bars.length} sessions (${days} days of history).` } : { value: null, note: 'No price history is stored for this security.' },
        avgVolume: avgVolume !== null ? { value: avgVolume, note: `Average of the last ${recent.length} stored sessions.` } : { value: null, note: 'No traded volume in the stored price history.' },
        lastVolume: lastVolume !== null ? { value: lastVolume, note: `Session of ${lastBar!.date}.` } : { value: null, note: 'No traded volume in the latest stored session.' },
      },
    };
  }
}
