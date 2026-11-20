import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { FUND_TYPE_LABELS, PACING_PROFILE_LABELS, certificateStatus, type ForecastScenario, type PacingProfile } from '@nexus/shared';
import { D, sum, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { LiquidityService } from '../liquidity/liquidity.service';
import { liquidityFloor } from './limit-view';

export const SCENARIOS = ['base', 'downside', 'upside'] as const;
export const HORIZONS = ['90D', '6M', '12M'] as const;
export type Scenario = (typeof SCENARIOS)[number];
export type Horizon = (typeof HORIZONS)[number];

export const privateMarketsQuerySchema = z.object({
  scenario: z.enum(SCENARIOS).default('base'),
  horizon: z.enum(HORIZONS).default('6M'),
});
export type PrivateMarketsQuery = z.infer<typeof privateMarketsQuerySchema>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HORIZON_MONTHS: Record<Horizon, number> = { '90D': 3, '6M': 6, '12M': 12 };
const FORECAST_MONTHS = 12;
const STALE_DAYS = 60;
/** The headline cover and the 90-day net cash flow always use this window, whichever chart horizon is selected. */
const COVER_DAYS = 90;
const SCENARIO_LABEL: Record<ForecastScenario, string> = { BASE: 'Base case', DOWNSIDE: 'Downside', UPSIDE: 'Upside' };

const daysBetween = (a: Date, b: Date): number => Math.round((b.getTime() - a.getTime()) / 86400000);
const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const dec = (v: Prisma.Decimal): string => v.toFixed(2);
const monthName = (d: Date): string => MONTHS[d.getUTCMonth()]!;

interface MonthRow {
  key: string;
  label: string;
  fullLabel: string;
  callsReal: number;
  /** kept for response compatibility: always 0 now that forecast items are stored data (see callsForecast) */
  callsIndicative: number;
  callsForecast: number;
  calls: number;
  distReal: number;
  distIndicative: number;
  distForecast: number;
  dist: number;
  fees: number;
  net: number;
  closing: number;
}

/**
 * Private Markets page. Everything here is computed from stored records: commitments and capital-call notices, the forecast items
 * (CashflowForecastItem), the funding-plan sources (LiquiditySource) and the scenario multipliers (setting liquidity.scenarios).
 * The liquidity cover is not calculated here: it comes from LiquidityService, the same engine the limit book, the dashboard and the
 * risk page use, so every page shows one number.
 */
@Injectable()
export class PrivateMarketsInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly limits: LimitEngine,
    private readonly liquidity: LiquidityService,
  ) {}

  async overview(q: PrivateMarketsQuery) {
    const today = todayUtc();
    const scenario = q.scenario.toUpperCase() as ForecastScenario;
    const nMonths = HORIZON_MONTHS[q.horizon];

    const [commitments, events, openQuestions, certValues, activeLimits, inputs, forecastByFund] = await Promise.all([
      this.prisma.commitment.findMany({
        include: { fund: true, investor: { select: { id: true, ref: true, legalName: true, isHouse: true } } },
        orderBy: [{ fund: { name: 'asc' } }, { createdAt: 'asc' }],
      }),
      this.prisma.capitalCall.findMany({
        include: { commitment: { select: { fund: { select: { id: true, ref: true, name: true } }, investor: { select: { legalName: true } } } } },
        orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.companyReportingQuestion.findMany({
        where: { status: 'OPEN' },
        select: { id: true, question: true, createdAt: true, submission: { select: { company: { select: { id: true, name: true } }, period: { select: { label: true } } } } },
        orderBy: { createdAt: 'asc' },
        take: 20,
      }),
      this.prisma.companyReportingValue.findMany({
        where: { key: 'certificates' },
        select: { valueJson: true, updatedAt: true, submission: { select: { company: { select: { id: true, name: true } }, period: { select: { label: true } } } } },
        orderBy: { updatedAt: 'desc' },
        take: 60,
      }),
      this.limits.activeLimits(),
      this.liquidity.load(),
      this.prisma.cashflowForecastItem.groupBy({ by: ['fundId'], where: { status: 'FORECAST', kind: 'CALL', scenario: 'BASE' }, _sum: { amount: true }, _count: { _all: true } }),
    ]);
    // the house liquidity-cover floor is the ACTIVE liquidity-cover limit (maker-checked), not a constant
    const floor = liquidityFloor(activeLimits);

    // one engine, two views of the same inputs: the 90-day cover / flows, and a year of events for the monthly chart
    const h = this.liquidity.compute(inputs, { days: COVER_DAYS, scenario, step: 0 });
    const hLong = this.liquidity.compute(inputs, { days: 366, scenario, step: 0 });
    const res = h.resources;

    /* ── headline numbers (stored data) ───────────────────────────────────── */
    const privateNav = sum(commitments.map((c) => c.nav));
    const unfunded = commitments.reduce((a, c) => a.add(Prisma.Decimal.max(D(0), D(c.amount).sub(D(c.calledAmount)))), D(0));
    const holdingsTotal = inputs.book.total;
    const totalAum = holdingsTotal.add(privateNav);
    const pctOfWhole = totalAum.isZero() ? 0 : r1(privateNav.div(totalAum).mul(100).toNumber());
    const vehicleCount = new Set(commitments.map((c) => c.fundId)).size;

    /* ── monthly plan: issued notices plus stored forecast items (scenario-adjusted) ── */
    const opening = res.total;
    const idxOf = (d: Date): number => (d.getUTCFullYear() - today.getUTCFullYear()) * 12 + d.getUTCMonth() - today.getUTCMonth();
    const rows: MonthRow[] = Array.from({ length: FORECAST_MONTHS }, (_, i) => {
      const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + i, 1));
      return { key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`, label: monthName(d), fullLabel: `${monthName(d)} ${d.getUTCFullYear()}`, callsReal: 0, callsIndicative: 0, callsForecast: 0, calls: 0, distReal: 0, distIndicative: 0, distForecast: 0, dist: 0, fees: 0, net: 0, closing: 0 };
    });
    for (const e of hLong.events) {
      const i = idxOf(dateOf(e.date));
      if (i < 0 || i >= FORECAST_MONTHS) continue;
      const m = rows[i]!;
      if (e.kind === 'CALL') {
        if (e.source === 'NOTICE') m.callsReal += e.amount;
        else m.callsForecast += e.amount;
      } else if (e.kind === 'DISTRIBUTION') {
        if (e.source === 'NOTICE') m.distReal += e.amount;
        else m.distForecast += e.amount;
      } else m.fees += e.amount;
    }
    let closing = opening;
    for (const m of rows) {
      m.callsReal = r2(m.callsReal);
      m.callsForecast = r2(m.callsForecast);
      m.distReal = r2(m.distReal);
      m.distForecast = r2(m.distForecast);
      m.fees = r2(m.fees);
      m.calls = r2(m.callsReal + m.callsForecast);
      m.dist = r2(m.distReal + m.distForecast);
      m.net = r2(m.dist - m.calls - m.fees);
      closing += m.net;
      m.closing = Math.round(closing);
    }
    const slice = rows.slice(0, nMonths);
    const projectedCalls = slice.reduce((a, m) => a + m.calls, 0);
    const projectedDist = slice.reduce((a, m) => a + m.dist, 0);
    const projectedFees = slice.reduce((a, m) => a + m.fees, 0);
    const worstMonth = [...slice].filter((m) => m.net < 0).sort((a, b) => a.net - b.net)[0];
    // 90-day net cash flow of private-market events only (distributions less calls, fees and other outflows)
    const net90 = h.events.filter((e) => e.day <= COVER_DAYS).reduce((a, e) => a + (e.inflow ? e.amount : -e.amount), 0);
    // resources needed to keep the 30-day cover at the floor, given what falls due in the next 30 days
    const houseFloor = Math.round((floor.threshold * h.outflows30.total) / 1000) * 1000;
    const cover = h.cover30;

    /* ── next material cash events: notices and stored forecast items ─────── */
    const nextEvents = hLong.events
      .filter((e) => e.kind === 'CALL' || e.kind === 'DISTRIBUTION')
      .slice(0, 4)
      .map((e) => {
        const date = dateOf(e.date);
        const pct = Math.round(e.probability * 100);
        return {
          id: e.key,
          date: e.date,
          confidence: e.source === 'FORECAST' ? pct : null,
          confidenceLabel: e.source === 'NOTICE' ? (e.status === 'OVERDUE' ? 'Overdue notice' : e.kind === 'CALL' ? 'Issued notice' : 'Announced') : `${pct}% probability`,
          title: `${e.fund?.name ?? e.label ?? 'Firm'} · ${e.kind === 'CALL' ? 'capital call' : 'distribution'}`,
          plan: `${monthName(date)} liquidity plan`,
          net: r2((e.inflow ? 1 : -1) * e.amount),
          kind: e.kind,
          source: 'real' as const,
        };
      });

    /* ── inventory: every fund with a commitment ───────────────────────────── */
    const byFund = new Map<string, typeof commitments>();
    for (const c of commitments) byFund.set(c.fundId, [...(byFund.get(c.fundId) ?? []), c]);
    const forecastFor = new Map(forecastByFund.filter((g) => g.fundId).map((g) => [g.fundId!, { amount: D(g._sum.amount ?? 0), count: g._count._all }]));
    const realRows = Array.from(byFund.values()).map((cs) => {
      const fund = cs[0]!.fund;
      const commitment = sum(cs.map((c) => c.amount));
      const called = sum(cs.map((c) => c.calledAmount));
      const distributed = sum(cs.map((c) => c.distributedAmount));
      const nav = sum(cs.map((c) => c.nav));
      const weightBase = nav.gt(0) ? (c: (typeof cs)[number]) => D(c.nav) : (c: (typeof cs)[number]) => D(c.amount);
      const wavg = (pick: (c: (typeof cs)[number]) => Prisma.Decimal | null): number | null => {
        const have = cs.filter((c) => pick(c) !== null);
        const w = sum(have.map(weightBase));
        if (!have.length || w.isZero()) return null;
        return r1(have.reduce((a, c) => a.add(D(pick(c)).mul(weightBase(c))), D(0)).div(w).toNumber());
      };
      const fundEvents = events.filter((e) => e.commitment.fund.id === fund.id);
      const fc = forecastFor.get(fund.id);
      return {
        key: fund.id,
        kind: 'real' as const,
        name: fund.name,
        ref: fund.ref,
        typeKey: fund.type,
        type: FUND_TYPE_LABELS[fund.type] ?? fund.type,
        vintage: fund.vintage,
        commitment: dec(commitment),
        called: dec(called),
        distributed: dec(distributed),
        nav: dec(nav),
        unfunded: dec(Prisma.Decimal.max(D(0), commitment.sub(called))),
        irr: wavg((c) => c.irr),
        tvpi: wavg((c) => c.tvpi),
        dpi: wavg((c) => c.dpi),
        asOf: toISODate(cs.reduce((a, c) => (c.asOf < a ? c.asOf : a), cs[0]!.asOf)),
        // additive
        holder: cs.every((c) => c.investor.isHouse) ? ('house' as const) : cs.some((c) => c.investor.isHouse) ? ('mixed' as const) : ('clients' as const),
        pacingProfile: (fund.pacingProfile as PacingProfile | null) ?? null,
        pacingLabel: fund.pacingProfile ? (PACING_PROFILE_LABELS[fund.pacingProfile as PacingProfile] ?? fund.pacingProfile) : null,
        forecastCalls: dec(fc?.amount ?? D(0)),
        forecastCallItems: fc?.count ?? 0,
        commitments: cs.map((c) => ({
          id: c.id,
          investor: c.investor.legalName,
          investorRef: c.investor.ref,
          isHouse: c.investor.isHouse,
          amount: dec(D(c.amount)),
          called: dec(D(c.calledAmount)),
          distributed: dec(D(c.distributedAmount)),
          nav: dec(D(c.nav)),
          unfunded: dec(Prisma.Decimal.max(D(0), D(c.amount).sub(D(c.calledAmount)))),
          irr: c.irr === null ? null : r1(D(c.irr).toNumber()),
          tvpi: c.tvpi === null ? null : D(c.tvpi).toDecimalPlaces(2).toNumber(),
          dpi: c.dpi === null ? null : D(c.dpi).toDecimalPlaces(2).toNumber(),
          asOf: toISODate(c.asOf),
        })),
        events: fundEvents.map((e) => ({
          ref: e.ref,
          kind: e.kind,
          amount: dec(D(e.amount)),
          issueDate: toISODate(e.issueDate),
          dueDate: e.dueDate ? toISODate(e.dueDate) : null,
          status: e.status,
          investor: e.commitment.investor.legalName,
        })),
      };
    });

    /* ── exceptions: all computed from records ─────────────────────────────── */
    type Exc = { id: string; severity: 'red' | 'amber' | 'blue'; title: string; detail: string; action: string; target: { kind: 'vehicle' | 'link' | 'model' | 'info'; ref?: string; href?: string }; indicative: boolean };
    const exceptions: Exc[] = [];
    if (cover !== null && cover < floor.threshold) {
      exceptions.push({ id: 'cover-below-floor', severity: 'red', title: 'Liquidity cover below the house floor', detail: `${cover.toFixed(2)}× against a ${floor.threshold.toFixed(2)}× floor${floor.ref ? ` (${floor.ref})` : ''} · ${SCENARIO_LABEL[scenario].toLowerCase()}`, action: 'Model', target: { kind: 'model' }, indicative: false });
    }
    for (const row of realRows) {
      const age = daysBetween(dateOf(row.asOf), today);
      if (age > STALE_DAYS) {
        exceptions.push({ id: `stale-${row.key}`, severity: 'red', title: `${row.name} valuation stale`, detail: `${age} days since valuation · ${compactUsd(Number(row.nav))} NAV`, action: 'Review', target: { kind: 'vehicle', ref: row.key }, indicative: false });
      }
      if (row.holder !== 'clients' && Number(row.unfunded) > 0 && row.forecastCallItems === 0) {
        exceptions.push({ id: `nosched-${row.key}`, severity: 'amber', title: `${row.name} has no forecast calls`, detail: `${compactUsd(Number(row.unfunded))} unfunded and no capital calls in the forecast`, action: 'Model', target: { kind: 'vehicle', ref: row.key }, indicative: false });
      }
    }
    if (h.excluded.pastDueForecast > 0) {
      exceptions.push({ id: 'forecast-past-due', severity: 'amber', title: `${h.excluded.pastDueForecast} forecast item${h.excluded.pastDueForecast === 1 ? ' is' : 's are'} past their date`, detail: 'Still marked Forecast, so they count as due today. Mark them realised or move the date.', action: 'Model', target: { kind: 'model' }, indicative: false });
    }
    const seenCert = new Set<string>();
    for (const v of certValues) {
      const company = v.submission.company;
      if (seenCert.has(company.id)) continue;
      seenCert.add(company.id);
      const st = certificateStatus(v.valueJson);
      if (st.expired > 0) {
        exceptions.push({ id: `cert-expired-${company.id}`, severity: 'red', title: `${company.name} certificate expired`, detail: `${st.expired} compliance certificate${st.expired === 1 ? '' : 's'} past expiry · ${v.submission.period.label} pack`, action: 'Today', target: { kind: 'link', href: '/internal/companies/submissions' }, indicative: false });
      } else if (st.expiring > 0) {
        const days = soonestExpiryDays(v.valueJson, today);
        exceptions.push({ id: `cert-expiring-${company.id}`, severity: 'amber', title: `${company.name} certificate expiring`, detail: `${st.expiring} compliance certificate${st.expiring === 1 ? '' : 's'} expire within 60 days · ${v.submission.period.label} pack`, action: days === null ? 'Review' : days <= 0 ? 'Today' : `${days}d`, target: { kind: 'link', href: '/internal/companies/submissions' }, indicative: false });
      }
    }
    const qByCompany = new Map<string, { name: string; n: number; oldest: Date }>();
    for (const qn of openQuestions) {
      const c = qn.submission.company;
      const cur = qByCompany.get(c.id);
      qByCompany.set(c.id, { name: c.name, n: (cur?.n ?? 0) + 1, oldest: cur ? (qn.createdAt < cur.oldest ? qn.createdAt : cur.oldest) : qn.createdAt });
    }
    for (const [id, v] of qByCompany) {
      exceptions.push({ id: `questions-${id}`, severity: 'amber', title: `${v.name} reporting query open`, detail: `${v.n} open question${v.n === 1 ? '' : 's'} on the company pack · oldest ${daysBetween(v.oldest, today)}d`, action: 'Review', target: { kind: 'link', href: '/internal/companies/submissions' }, indicative: false });
    }
    if (worstMonth) {
      exceptions.push({
        id: 'calls-exceed-distributions',
        severity: 'blue',
        title: `${MONTHS[Number(worstMonth.key.slice(5)) - 1]} calls exceed distributions`,
        detail: `${compactUsd(Math.abs(worstMonth.net))} projected net outflow · ${SCENARIO_LABEL[scenario].toLowerCase()}`,
        action: 'Model',
        target: { kind: 'model' },
        indicative: false,
      });
    }
    const sevOrder = { red: 0, amber: 1, blue: 2 } as const;
    exceptions.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);

    /* ── lineage: where each number comes from (all stored; nothing here is sample data) ── */
    const lineage = [
      { item: 'Private NAV, unfunded commitments, vehicle count', source: 'real', basis: `${commitments.length} commitment row${commitments.length === 1 ? '' : 's'} across ${vehicleCount} fund${vehicleCount === 1 ? '' : 's'}, including the firm's own house account. NAV is administrator-reported (Commitment.nav); unfunded = commitment less called.` },
      { item: '% of whole portfolio', source: 'real', basis: 'Private NAV divided by the holdings of active portfolios plus private NAV.' },
      { item: 'Opening liquidity, funding waterfall', source: 'real', basis: `Portfolio cash plus ${Math.round(res.fixedIncomeFactor * 100)}% of fixed income (setting risk.params) plus the active funding-plan sources: cash, T-bills / money-market and committed lines add, reserved amounts subtract.` },
      { item: 'Issued capital calls and distributions', source: 'real', basis: 'CapitalCall rows with status Issued or Overdue sit on their due date, as entered (not flexed by the scenario).' },
      { item: 'Forecast calls, distributions and fees', source: 'real', basis: `Stored forecast items (private-markets forecast editor), weighted by their probability. The ${SCENARIO_LABEL[scenario].toLowerCase()} scenario multiplies base calls and fees by ${h.scenarioParams.callMultiplier}, base distributions by ${h.scenarioParams.distributionMultiplier} and delays them ${h.scenarioParams.distributionDelayDays} days (setting liquidity.scenarios). Generated call schedules follow each fund's pacing profile.` },
      { item: 'Liquidity cover, house floor', source: 'real', basis: `One engine (LiquidityService) for the limit book, dashboard, risk page and this page: resources divided by the next 30 days of issued calls, forecast outflows and a ${h.baseline.pct}% of book value baseline outflow. Distributions are not counted. The floor is ${floor.ref ? `the active liquidity-cover limit (${floor.ref}, ${floor.threshold}×)` : `a default of ${floor.threshold}× because no liquidity-cover limit is active`}.` },
      { item: 'Investment inventory, valuation staleness, company reporting items', source: 'real', basis: `Commitments summed across investors (IRR is NAV-weighted administrator-reported IRR); Commitment.asOf older than ${STALE_DAYS} days is flagged; open company questions and certificate expiry come from company reporting packs.` },
    ];

    const { points: _p, events: _e, ...liquiditySummary } = h;

    return {
      asOf: toISODate(today),
      currency: 'USD',
      scenario: q.scenario,
      scenarioLabel: SCENARIO_LABEL[scenario],
      horizon: q.horizon,
      kpis: {
        privateNav: dec(privateNav),
        pctOfWhole,
        totalAum: dec(totalAum),
        unfunded: dec(unfunded),
        vehicles: vehicleCount,
        netCashflow90d: { value: r2(net90), scenarioLabel: SCENARIO_LABEL[scenario] },
      },
      openingLiquidity: {
        value: dec(D(opening)),
        cash: dec(D(res.bookCash + res.houseCash)),
        shortTerm: dec(D(res.bookFixedLiquid + res.tbillMmf)),
        basis: 'Cash, liquid fixed income and funding-plan sources, net of reserved',
        // additive
        committedLine: dec(D(res.committedLine)),
        reserved: dec(D(res.reserved)),
      },
      forecast: {
        months: slice,
        projectedCalls: r2(projectedCalls),
        projectedDistributions: r2(projectedDist),
        netTotal: r2(projectedDist - projectedCalls - projectedFees),
        openingLiquidity: opening,
        houseFloor,
        cover,
        minCover: floor.threshold,
        minCoverRef: floor.ref,
        coverState: cover === null ? ('none' as const) : cover >= floor.threshold ? ('above' as const) : ('below' as const),
        realCallsInWindow: r2(slice.reduce((a, m) => a + m.callsReal, 0)),
        // additive
        coverHorizon: h.coverHorizon,
        horizonDays: COVER_DAYS,
        basis: h.basis,
      },
      // additive: the engine summary behind every cover figure, and the scenario levers from the settings
      liquidity: liquiditySummary,
      scenarios: inputs.scenarios,
      waterfall: [
        { key: 'cash', label: 'Portfolio cash (confirmed holdings)', value: res.bookCash, source: 'real' as const },
        { key: 'fixed', label: `Fixed income at ${Math.round(res.fixedIncomeFactor * 100)}% liquidity`, value: res.bookFixedLiquid, source: 'real' as const },
        { key: 'housecash', label: 'House cash (funding plan)', value: res.houseCash, source: 'real' as const },
        { key: 'tbills', label: 'T-bills / money-market (funding plan)', value: res.tbillMmf, source: 'real' as const },
        { key: 'line', label: 'Committed liquidity line', value: res.committedLine, source: 'real' as const },
        { key: 'reserved', label: 'Reserved for settlement / margin', value: res.reserved, source: 'real' as const },
      ],
      nextEvents,
      exceptions,
      inventory: { real: realRows, samples: { rows: [] as never[] } },
      valuations: commitments.map((c) => {
        const age = daysBetween(c.asOf, today);
        return { id: c.id, fund: c.fund.name, fundRef: c.fund.ref, investor: c.investor.legalName, nav: dec(D(c.nav)), asOf: toISODate(c.asOf), ageDays: age, stale: age > STALE_DAYS };
      }),
      capitalCalls: events.slice(0, 14).map((e) => ({
        ref: e.ref,
        kind: e.kind,
        amount: dec(D(e.amount)),
        issueDate: toISODate(e.issueDate),
        dueDate: e.dueDate ? toISODate(e.dueDate) : null,
        status: e.status,
        fund: e.commitment.fund.name,
        investor: e.commitment.investor.legalName,
      })),
      lineage,
    };
  }
}

function dateOf(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function compactUsd(n: number): string {
  const abs = Math.abs(n);
  const s = abs >= 1e6 ? `${(abs / 1e6).toFixed(2)}M` : abs >= 1e3 ? `${(abs / 1e3).toFixed(0)}k` : abs.toFixed(0);
  return `${n < 0 ? '-' : ''}US$ ${s}`;
}

/** Days until the soonest certificate expiry that is still in the future (null if none readable). */
function soonestExpiryDays(json: unknown, today: Date): number | null {
  const rows = Array.isArray(json) ? (json as Array<Record<string, unknown>>) : [];
  let best: number | null = null;
  for (const r of rows) {
    const t = typeof r.expiry_date === 'string' ? Date.parse(r.expiry_date) : NaN;
    if (Number.isNaN(t)) continue;
    const d = Math.round((t - today.getTime()) / 86400000);
    if (d >= 0 && (best === null || d < best)) best = d;
  }
  return best;
}
