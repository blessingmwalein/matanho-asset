import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FORECAST_INFLOW, type ForecastKind, type ForecastScenario, type LiquidityScenarios, type LiquiditySourceKind, type RiskParams } from '@nexus/shared';
import { D, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

/**
 * LiquidityService: the single source of truth for firm liquidity.
 *
 * RESOURCES (day 0) = book cash (confirmed holdings of ACTIVE portfolios, CASH asset class)
 *                   + liquidityFixedIncomeFactor x book fixed income                  (setting risk.params)
 *                   + active LiquiditySource rows: CASH, TBILL_MMF, COMMITTED_LINE add, RESERVED subtracts (USD only)
 * OUTFLOWS          = issued / overdue CapitalCall notices (kind CALL), counted as entered, on their due date
 *                   + FORECAST items of kind CALL / FEE / OTHER x probability x the scenario callMultiplier (BASE-tagged items)
 *                   + the baseline outflow: baselineOutflowPct % of the book total per 30 days, spread evenly   (setting risk.params)
 * INFLOWS           = DISTRIBUTION forecast items x probability x distributionMultiplier, shifted by distributionDelayDays,
 *                     plus issued distribution notices as entered. They are drawn on the curve but are NEVER counted in the
 *                     cover figures (conservative).
 * COVER(d)          = max(0, resources - outflows before day d) / (outflows on days d..d+30, including 30 days of baseline).
 *                     cover30 = COVER(0). coverHorizon = resources / all outflows over the horizon (baseline pro rata).
 *
 * Scenario rule: scenario S uses the BASE-tagged items flexed by the S multipliers (setting liquidity.scenarios), plus the items
 * tagged S itself, which are taken as entered. Forecast items and sources in a currency other than USD are excluded (and counted
 * in `excluded`): there is no FX conversion in the liquidity engine. Past-dated FORECAST items are treated as due on day 0.
 */

const DAY = 86400000;
export const COVER_WINDOW_DAYS = 30;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface LiquidityBook {
  cash: Prisma.Decimal;
  fixed: Prisma.Decimal;
  total: Prisma.Decimal;
}

interface FundRef {
  id: string;
  ref: string;
  name: string;
}

export interface LiquidityInputs {
  asOf: Date;
  book: LiquidityBook;
  params: Pick<RiskParams, 'baselineOutflowPct' | 'liquidityFixedIncomeFactor'>;
  scenarios: LiquidityScenarios;
  notices: Array<{ id: string; ref: string; kind: 'CALL' | 'DISTRIBUTION'; status: string; amount: Prisma.Decimal; issueDate: Date; dueDate: Date | null; fund: FundRef }>;
  items: Array<{ id: string; kind: ForecastKind; scenario: ForecastScenario; expectedDate: Date; amount: Prisma.Decimal; currency: string; probability: Prisma.Decimal; label: string | null; fund: FundRef | null; portfolioId: string | null }>;
  sources: Array<{ id: string; kind: LiquiditySourceKind; name: string; amount: Prisma.Decimal; currency: string; asOf: Date; note: string | null }>;
}

type Flows = Omit<LiquidityInputs, 'book'>;

export interface LiquidityEvent {
  key: string;
  /** effective date (scenario shift applied) */
  date: string;
  day: number;
  originalDate: string;
  kind: ForecastKind;
  inflow: boolean;
  /** effective amount in the scenario (probability and multiplier applied) */
  amount: number;
  /** amount as entered */
  entered: number;
  probability: number;
  multiplier: number;
  source: 'NOTICE' | 'FORECAST';
  status: string;
  /** capital-call reference or the forecast label */
  ref: string | null;
  label: string | null;
  itemId: string | null;
  fund: FundRef | null;
}

export interface LiquidityPoint {
  day: number;
  date: string;
  label: string;
  /** cumulative outflows through the end of the day (flows plus baseline) */
  cumulativeOutflows: number;
  /** cumulative inflows through the end of the day (not counted in cover) */
  cumulativeInflows: number;
  /** resources plus cumulative inflows less cumulative outflows, at the end of the day */
  liquidity: number;
  /** conservative cover at the start of the day (no inflows counted); null when nothing falls due in its window */
  cover: number | null;
}

export interface LiquidityHorizon {
  asOf: string;
  scenario: ForecastScenario;
  days: number;
  scenarioParams: LiquidityScenarios[ForecastScenario];
  resources: {
    total: number;
    bookCash: number;
    bookFixedIncome: number;
    fixedIncomeFactor: number;
    bookFixedLiquid: number;
    houseCash: number;
    tbillMmf: number;
    committedLine: number;
    reserved: number;
    sourceRows: Array<{ id: string; kind: LiquiditySourceKind; name: string; amount: number; asOf: string; note: string | null }>;
  };
  baseline: { pct: number; bookTotal: number; amount30: number };
  /** the next 30 days (days 0..30), as counted in cover30 */
  outflows30: { issuedCalls: number; forecastCalls: number; forecastOther: number; baseline: number; total: number };
  inflows30: number;
  cover30: number | null;
  coverHorizon: number | null;
  outflowHorizon: number;
  inflowHorizon: number;
  inflowsCounted: false;
  points: LiquidityPoint[];
  events: LiquidityEvent[];
  excluded: { forecastItems: number; sources: number; pastDueForecast: number };
  basis: string;
}

export interface ComputeOptions {
  days?: number;
  scenario?: ForecastScenario;
  /** pre-trade override: the book total is held fixed and cash (and, for bonds, fixed income) moves */
  cashDelta?: number;
  fixedDelta?: number;
  /** emit a point every `step` days (default 1); 0 emits none */
  step?: number;
}

const dayIndex = (asOf: Date, d: Date): number => Math.round((d.getTime() - asOf.getTime()) / DAY);

/** Pure engine: no database access. Exported so callers that already hold the inputs can compute several views without re-reading. */
export function computeHorizon(inputs: LiquidityInputs, opts: ComputeOptions = {}): LiquidityHorizon {
  const days = Math.max(1, Math.min(opts.days ?? 90, 800));
  const scenario: ForecastScenario = opts.scenario ?? 'BASE';
  const step = opts.step ?? 1;
  const sp = inputs.scenarios[scenario];
  const base = inputs.scenarios.BASE;
  const { asOf } = inputs;
  const span = days + COVER_WINDOW_DAYS; // last day index we keep
  const outArr: Prisma.Decimal[] = Array.from({ length: span + 1 }, () => D(0));
  const inArr: Prisma.Decimal[] = Array.from({ length: span + 1 }, () => D(0));
  const events: LiquidityEvent[] = [];
  let pastDue = 0;
  let excludedItems = 0;
  let excludedSources = 0;

  const place = (e: Omit<LiquidityEvent, 'day' | 'date'> & { effective: Date; amountDec: Prisma.Decimal }): void => {
    const raw = dayIndex(asOf, e.effective);
    const day = Math.max(0, raw);
    if (day > span) return;
    const { effective, amountDec, ...rest } = e;
    if (e.inflow) inArr[day] = inArr[day]!.add(amountDec);
    else outArr[day] = outArr[day]!.add(amountDec);
    events.push({ ...rest, day, date: toISODate(day === raw ? effective : asOf) });
  };

  // issued / overdue notices: real, as entered, on their due date (overdue ones are owed now)
  for (const n of inputs.notices) {
    const due = n.dueDate ?? n.issueDate;
    place({
      key: `notice-${n.id}`,
      originalDate: toISODate(due),
      kind: n.kind === 'CALL' ? 'CALL' : 'DISTRIBUTION',
      inflow: n.kind !== 'CALL',
      amount: n.amount.toNumber(),
      entered: n.amount.toNumber(),
      probability: 1,
      multiplier: 1,
      source: 'NOTICE',
      status: n.status,
      ref: n.ref,
      label: null,
      itemId: null,
      fund: n.fund,
      effective: due,
      amountDec: n.amount,
    });
  }

  // forecast items: BASE-tagged items are flexed by the scenario; items tagged with the scenario itself are taken as entered
  for (const it of inputs.items) {
    if (it.scenario !== 'BASE' && it.scenario !== scenario) continue;
    if (it.currency !== 'USD') {
      excludedItems += 1;
      continue;
    }
    const flexed = it.scenario === 'BASE';
    const inflow = FORECAST_INFLOW[it.kind];
    const multiplier = flexed ? (inflow ? sp.distributionMultiplier : sp.callMultiplier) : 1;
    const shift = flexed && inflow ? sp.distributionDelayDays : 0;
    const effective = new Date(it.expectedDate.getTime() + shift * DAY);
    if (dayIndex(asOf, it.expectedDate) < 0) pastDue += 1;
    const amountDec = it.amount.mul(it.probability).mul(multiplier);
    place({
      key: `item-${it.id}`,
      originalDate: toISODate(it.expectedDate),
      kind: it.kind,
      inflow,
      amount: amountDec.toNumber(),
      entered: it.amount.toNumber(),
      probability: it.probability.toNumber(),
      multiplier,
      source: 'FORECAST',
      status: 'FORECAST',
      ref: null,
      label: it.label,
      itemId: it.id,
      fund: it.fund,
      effective,
      amountDec,
    });
  }
  events.sort((a, b) => a.day - b.day || a.key.localeCompare(b.key));

  // resources
  const book = { ...inputs.book };
  let bookCash = book.cash;
  let bookFixed = book.fixed;
  if (opts.cashDelta) bookCash = Prisma.Decimal.max(D(0), bookCash.add(opts.cashDelta));
  if (opts.fixedDelta) bookFixed = Prisma.Decimal.max(D(0), bookFixed.add(opts.fixedDelta));
  const factor = inputs.params.liquidityFixedIncomeFactor;
  const bookFixedLiquid = bookFixed.mul(factor);
  const bySource: Record<LiquiditySourceKind, Prisma.Decimal> = { CASH: D(0), TBILL_MMF: D(0), COMMITTED_LINE: D(0), RESERVED: D(0) };
  const sourceRows: LiquidityHorizon['resources']['sourceRows'] = [];
  for (const s of inputs.sources) {
    if (s.currency !== 'USD') {
      excludedSources += 1;
      continue;
    }
    bySource[s.kind] = bySource[s.kind].add(s.amount);
    sourceRows.push({ id: s.id, kind: s.kind, name: s.name, amount: s.amount.toNumber(), asOf: toISODate(s.asOf), note: s.note });
  }
  const resources = bookCash.add(bookFixedLiquid).add(bySource.CASH).add(bySource.TBILL_MMF).add(bySource.COMMITTED_LINE).sub(bySource.RESERVED);

  // baseline outflow: pct of the book total per 30 days, spread evenly
  const baseline30 = book.total.mul(inputs.params.baselineOutflowPct).div(100);
  const baselineDaily = baseline30.div(COVER_WINDOW_DAYS);

  // prefix sums of flow outflows / inflows: prefOut[i] = sum of out[0..i-1]
  const prefOut: Prisma.Decimal[] = [D(0)];
  const prefIn: Prisma.Decimal[] = [D(0)];
  for (let i = 0; i <= span; i++) {
    prefOut.push(prefOut[i]!.add(outArr[i]!));
    prefIn.push(prefIn[i]!.add(inArr[i]!));
  }
  const windowOut = (d: number): Prisma.Decimal => prefOut[d + COVER_WINDOW_DAYS + 1]!.sub(prefOut[d]!).add(baseline30);
  const coverAt = (d: number): number | null => {
    const denom = windowOut(d);
    if (denom.lte(0)) return null;
    const startRes = Prisma.Decimal.max(D(0), resources.sub(prefOut[d]!).sub(baselineDaily.mul(d)));
    return round2(startRes.div(denom).toNumber());
  };

  const points: LiquidityPoint[] = [];
  if (step > 0) {
    for (let d = 0; d <= days; d += step) {
      const cumOut = prefOut[d + 1]!.add(baselineDaily.mul(d + 1));
      const cumIn = prefIn[d + 1]!;
      points.push({
        day: d,
        date: toISODate(new Date(asOf.getTime() + d * DAY)),
        label: d === 0 ? 'Now' : `D${d}`,
        cumulativeOutflows: round2(cumOut.toNumber()),
        cumulativeInflows: round2(cumIn.toNumber()),
        liquidity: round2(resources.add(cumIn).sub(cumOut).toNumber()),
        cover: coverAt(d),
      });
    }
  }

  // 30-day breakdown (days 0..30) as counted in cover30
  const ev30 = events.filter((e) => e.day <= COVER_WINDOW_DAYS);
  const sumEv = (f: (e: LiquidityEvent) => boolean): number => round2(ev30.filter(f).reduce((a, e) => a + e.amount, 0));
  const issuedCalls = sumEv((e) => e.source === 'NOTICE' && !e.inflow);
  const forecastCalls = sumEv((e) => e.source === 'FORECAST' && e.kind === 'CALL');
  const forecastOther = sumEv((e) => e.source === 'FORECAST' && !e.inflow && e.kind !== 'CALL');
  const outflow30Total = windowOut(0);

  const outflowHorizon = prefOut[days + 1]!.add(baselineDaily.mul(days));
  const coverHorizon = outflowHorizon.gt(0) ? round2(Prisma.Decimal.max(D(0), resources).div(outflowHorizon).toNumber()) : null;

  const pct = inputs.params.baselineOutflowPct;
  return {
    asOf: toISODate(asOf),
    scenario,
    days,
    scenarioParams: sp,
    resources: {
      total: round2(resources.toNumber()),
      bookCash: round2(bookCash.toNumber()),
      bookFixedIncome: round2(bookFixed.toNumber()),
      fixedIncomeFactor: factor,
      bookFixedLiquid: round2(bookFixedLiquid.toNumber()),
      houseCash: round2(bySource.CASH.toNumber()),
      tbillMmf: round2(bySource.TBILL_MMF.toNumber()),
      committedLine: round2(bySource.COMMITTED_LINE.toNumber()),
      reserved: round2(bySource.RESERVED.toNumber()),
      sourceRows,
    },
    baseline: { pct, bookTotal: round2(book.total.toNumber()), amount30: round2(baseline30.toNumber()) },
    outflows30: { issuedCalls, forecastCalls, forecastOther, baseline: round2(baseline30.toNumber()), total: round2(outflow30Total.toNumber()) },
    inflows30: round2(prefIn[COVER_WINDOW_DAYS + 1]!.toNumber()),
    cover30: coverAt(0),
    coverHorizon,
    outflowHorizon: round2(outflowHorizon.toNumber()),
    inflowHorizon: round2(prefIn[days + 1]!.toNumber()),
    inflowsCounted: false,
    points,
    events: events.filter((e) => e.day <= span),
    excluded: { forecastItems: excludedItems, sources: excludedSources, pastDueForecast: pastDue },
    basis:
      `Resources: portfolio cash plus ${Math.round(factor * 100)}% of fixed income plus the active funding-plan sources (cash, T-bills / money-market and committed lines add; reserved amounts subtract). ` +
      `Outflows: issued capital-call notices, probability-weighted forecast calls and fees (${sp.callMultiplier}x in the ${scenario.toLowerCase()} scenario) and a ${pct}% of book value baseline per 30 days. ` +
      'Distributions are shown on the curve but are not counted in the cover.',
  };
}

/**
 * Loads the stored inputs (book totals, capital-call notices, forecast items, funding-plan sources, settings) and exposes the
 * engine. Concurrent callers share one database read, so a page that asks for several views pays for the inputs once.
 */
@Injectable()
export class LiquidityService {
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  private coalesce<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.inflight.get(key);
    if (hit) return hit as Promise<T>;
    const p = fn().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private loadFlows(): Promise<Flows> {
    return this.coalesce('flows', async () => {
      const [params, scenarios, notices, items, sources] = await Promise.all([
        this.settings.get('risk.params'),
        this.settings.get('liquidity.scenarios'),
        this.prisma.capitalCall.findMany({
          where: { status: { in: ['ISSUED', 'OVERDUE'] } },
          select: { id: true, ref: true, kind: true, status: true, amount: true, issueDate: true, dueDate: true, commitment: { select: { fund: { select: { id: true, ref: true, name: true } } } } },
        }),
        this.prisma.cashflowForecastItem.findMany({
          where: { status: 'FORECAST' },
          orderBy: [{ expectedDate: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, kind: true, scenario: true, expectedDate: true, amount: true, currency: true, probability: true, label: true, portfolioId: true, fund: { select: { id: true, ref: true, name: true } } },
        }),
        this.prisma.liquiditySource.findMany({ where: { isActive: true }, orderBy: [{ kind: 'asc' }, { name: 'asc' }], select: { id: true, kind: true, name: true, amount: true, currency: true, asOf: true, note: true } }),
      ]);
      return {
        asOf: todayUtc(),
        params,
        scenarios,
        notices: notices.map((n) => ({ id: n.id, ref: n.ref, kind: n.kind, status: n.status, amount: n.amount, issueDate: n.issueDate, dueDate: n.dueDate, fund: n.commitment.fund })),
        items,
        sources,
      };
    });
  }

  /** Cash, fixed income and total of the confirmed book (holdings of ACTIVE portfolios): the same book the limit engine measures. */
  private loadBook(): Promise<LiquidityBook> {
    return this.coalesce('book', async () => {
      const holdings = await this.prisma.holding.findMany({ where: { portfolio: { status: 'ACTIVE' } }, select: { marketValue: true, security: { select: { assetClass: true } } } });
      let cash = D(0);
      let fixed = D(0);
      let total = D(0);
      for (const h of holdings) {
        total = total.add(h.marketValue);
        if (h.security.assetClass === 'CASH') cash = cash.add(h.marketValue);
        else if (h.security.assetClass === 'FIXED_INCOME') fixed = fixed.add(h.marketValue);
      }
      return { cash, fixed, total };
    });
  }

  /** Read everything the engine needs. Pass `book` when the caller already holds the book totals (the limit engine does). */
  async load(book?: LiquidityBook): Promise<LiquidityInputs> {
    const [flows, b] = await Promise.all([this.loadFlows(), book ? Promise.resolve(book) : this.loadBook()]);
    return { ...flows, book: b };
  }

  compute(inputs: LiquidityInputs, opts?: ComputeOptions): LiquidityHorizon {
    return computeHorizon(inputs, opts);
  }

  /** Dated cumulative liquidity curve plus cover30 and coverHorizon for one scenario. */
  async horizon(days = 90, scenario: ForecastScenario = 'BASE', opts: Omit<ComputeOptions, 'days' | 'scenario'> & { book?: LiquidityBook } = {}): Promise<LiquidityHorizon> {
    const { book, ...rest } = opts;
    return computeHorizon(await this.load(book), { ...rest, days, scenario });
  }

  /**
   * 30-day cover (BASE scenario) of ONE portfolio, for a portfolio-scoped LIQUIDITY_COVER_MIN limit. Same formula as the firm figure, restricted
   * to what belongs to the portfolio: its own cash and fixed income as resources, the baseline outflow on its own value, and only the forecast
   * items tagged to it (CashflowForecastItem.portfolioId). Issued capital-call notices and the house liquidity sources are firm-level (they hang
   * on commitments and the house account, not on a portfolio), so they are not part of a portfolio's cover.
   */
  async cover30ForPortfolio(portfolioId: string, book: LiquidityBook): Promise<number | null> {
    const flows = await this.loadFlows();
    const inputs: LiquidityInputs = { ...flows, notices: [], sources: [], items: flows.items.filter((i) => i.portfolioId === portfolioId), book };
    return computeHorizon(inputs, { days: COVER_WINDOW_DAYS, scenario: 'BASE', step: 0 }).cover30;
  }

  /** 30-day cover (BASE scenario) or null when nothing falls due. */
  async cover30(opts: { book?: LiquidityBook; cashDelta?: number; fixedDelta?: number; scenario?: ForecastScenario } = {}): Promise<number | null> {
    const { book, scenario, ...rest } = opts;
    return computeHorizon(await this.load(book), { ...rest, days: COVER_WINDOW_DAYS, scenario: scenario ?? 'BASE', step: 0 }).cover30;
  }
}
