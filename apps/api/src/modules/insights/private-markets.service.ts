import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { certificateStatus } from '@nexus/shared';
import { D, sum, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { liquidityFloor } from './limit-view';
import { indicative, seeded } from './sample-data';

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

/** Scenario levers (INDICATIVE): multipliers on pacing and timing shifts (days) of sample events. */
const SCENARIO: Record<Scenario, { label: string; calls: number; dist: number; shiftCall: number; shiftDist: number }> = {
  base: { label: 'Base case', calls: 1, dist: 1, shiftCall: 0, shiftDist: 0 },
  downside: { label: 'Downside', calls: 1.3, dist: 0.5, shiftCall: -10, shiftDist: 30 },
  upside: { label: 'Upside', calls: 0.85, dist: 1.4, shiftCall: 7, shiftDist: -10 },
};

/** Sample vehicles (INDICATIVE): no schema for them in the MVP. */
const SAMPLE_VEHICLES = [
  { key: 'sample-inf-ii', name: 'Infrastructure Fund II', ref: 'INF-014', typeKey: 'INFRASTRUCTURE', type: 'Infrastructure fund', commitment: 3_100_000, nav: 2_380_000, unfunded: 1_240_000, irr: 15.3 },
  { key: 'sample-vc-iii', name: 'Africa Digital Ventures III', ref: 'VC-023', typeKey: 'VC', type: 'VC fund', commitment: 1_150_000, nav: 1_220_000, unfunded: 310_000, irr: 11.8 },
  { key: 'sample-re-007', name: 'Eastgate Logistics Park', ref: 'RE-007', typeKey: 'REAL_ESTATE', type: 'Direct real estate', commitment: 2_100_000, nav: 2_640_000, unfunded: null, irr: 17.6 },
  { key: 'sample-inf-011', name: 'Solar Platform II', ref: 'INF-011', typeKey: 'CO_INVEST', type: 'Co-investment', commitment: 1_840_000, nav: 2_030_000, unfunded: 580_000, irr: 19.4 },
] as const;

/** Sample cash events (INDICATIVE): days from today, confidence %, base amount. */
const SAMPLE_EVENTS = [
  { vehicle: 'Infrastructure Fund II', ref: 'INF-014', kind: 'CALL', offset: 21, confidence: 85, amount: 340_000 },
  { vehicle: 'Africa Digital Ventures III', ref: 'VC-023', kind: 'DISTRIBUTION', offset: 44, confidence: 70, amount: 210_000 },
  { vehicle: 'Solar Platform II', ref: 'INF-011', kind: 'CALL', offset: 76, confidence: 75, amount: 240_000 },
  { vehicle: 'Eastgate Logistics Park', ref: 'RE-007', kind: 'DISTRIBUTION', offset: 112, confidence: 65, amount: 160_000 },
  { vehicle: 'Infrastructure Fund II', ref: 'INF-014', kind: 'CALL', offset: 158, confidence: 60, amount: 290_000 },
  { vehicle: 'Solar Platform II', ref: 'INF-011', kind: 'CALL', offset: 204, confidence: 55, amount: 180_000 },
  { vehicle: 'Africa Digital Ventures III', ref: 'VC-023', kind: 'DISTRIBUTION', offset: 247, confidence: 55, amount: 140_000 },
  { vehicle: 'Eastgate Logistics Park', ref: 'RE-007', kind: 'DISTRIBUTION', offset: 301, confidence: 50, amount: 220_000 },
] as const;

const TYPE_LABEL: Record<string, string> = { PRIVATE_EQUITY: 'PE fund', PRIVATE_CREDIT: 'Credit fund' };

const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * 86400000);
const daysBetween = (a: Date, b: Date): number => Math.round((b.getTime() - a.getTime()) / 86400000);
const r100 = (n: number): number => Math.round(n / 100) * 100;
const r1 = (n: number): number => Math.round(n * 10) / 10;
const dec = (v: Prisma.Decimal): string => v.toFixed(2);
const monthName = (d: Date): string => MONTHS[d.getUTCMonth()]!;

/** Short-term fixed income that can be turned into same-day cash (T-bills / money-market style paper). */
const isShortTerm = (ticker: string, name: string): boolean => /-TB-|TBILL|MMF/i.test(ticker) || /treasury bill|t-bill|money market/i.test(name);

interface MonthRow {
  key: string;
  label: string;
  fullLabel: string;
  callsReal: number;
  callsIndicative: number;
  calls: number;
  distReal: number;
  distIndicative: number;
  dist: number;
  fees: number;
  net: number;
  closing: number;
}

@Injectable()
export class PrivateMarketsInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly limits: LimitEngine,
  ) {}

  async overview(q: PrivateMarketsQuery) {
    const today = todayUtc();
    const scen = SCENARIO[q.scenario];
    const nMonths = HORIZON_MONTHS[q.horizon];

    const [commitments, events, holdings, openQuestions, certValues, activeLimits] = await Promise.all([
      this.prisma.commitment.findMany({
        include: { fund: true, investor: { select: { id: true, ref: true, legalName: true } } },
        orderBy: [{ fund: { name: 'asc' } }, { createdAt: 'asc' }],
      }),
      this.prisma.capitalCall.findMany({
        include: { commitment: { select: { fund: { select: { id: true, ref: true, name: true } }, investor: { select: { legalName: true } } } } },
        orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.holding.findMany({
        where: { status: 'CONFIRMED', portfolio: { status: 'ACTIVE' } },
        select: { marketValue: true, security: { select: { ticker: true, name: true, assetClass: true } } },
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
    ]);
    // the house liquidity-cover floor is the ACTIVE liquidity-cover limit (maker-checked), not a constant
    const floor = liquidityFloor(activeLimits);

    /* ── REAL: headline numbers ───────────────────────────────────────────── */
    const privateNav = sum(commitments.map((c) => c.nav));
    const unfunded = commitments.reduce((a, c) => a.add(Prisma.Decimal.max(D(0), D(c.amount).sub(D(c.calledAmount)))), D(0));
    const holdingsTotal = sum(holdings.map((h) => h.marketValue));
    const totalAum = holdingsTotal.add(privateNav);
    const pctOfWhole = totalAum.isZero() ? 0 : r1(privateNav.div(totalAum).mul(100).toNumber());
    const vehicleCount = new Set(commitments.map((c) => c.fundId)).size;

    /* ── REAL: liquidity sources ──────────────────────────────────────────── */
    const freeCash = sum(holdings.filter((h) => h.security.assetClass === 'CASH').map((h) => h.marketValue));
    const shortTermReal = sum(holdings.filter((h) => h.security.assetClass === 'FIXED_INCOME' && isShortTerm(h.security.ticker, h.security.name)).map((h) => h.marketValue));
    const shortTermIsReal = shortTermReal.gt(0);
    const cashNum = freeCash.toNumber();
    const tbills = shortTermIsReal ? shortTermReal.toNumber() : r100(cashNum * 0.35);
    const opening = cashNum + (shortTermIsReal ? tbills : 0);
    const committedLine = Math.round((cashNum * 0.45) / 10_000) * 10_000;
    const reserved = Math.round((cashNum * 0.12) / 10_000) * 10_000;

    /* ── Monthly forecast: real issued items + INDICATIVE pacing ───────────── */
    const rows = this.buildMonths({ today, scen, opening, privateNav: privateNav.toNumber(), unfunded: unfunded.toNumber(), events });
    const slice = rows.slice(0, nMonths);
    const outflows = slice.reduce((a, m) => a + m.calls + m.fees, 0);
    const available = opening + committedLine - reserved;
    const cover = outflows > 0 ? r1(available / outflows) : null;
    const avgOut = nMonths ? outflows / nMonths : 0;
    const houseFloor = Math.round((reserved + floor.threshold * avgOut * 3) / 1000) * 1000;
    const projectedCalls = slice.reduce((a, m) => a + m.calls, 0);
    const projectedDist = slice.reduce((a, m) => a + m.dist, 0);
    const net90 = rows.slice(0, 3).reduce((a, m) => a + m.net, 0);
    const worstMonth = [...slice].filter((m) => m.net < 0).sort((a, b) => a.net - b.net)[0];

    /* ── Next material cash events: real upcoming first, indicative fill ───── */
    const upcomingReal = events
      .filter((e) => e.status === 'ISSUED' || e.status === 'OVERDUE')
      .map((e) => {
        const due = e.dueDate ?? e.issueDate;
        return { e, date: due < today ? today : due };
      })
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .slice(0, 4);
    const eventCards: Array<{ id: string; date: string; confidence: number | null; confidenceLabel: string; title: string; plan: string; net: number; kind: string; source: 'real' | 'indicative' }> = upcomingReal.map(({ e, date }) => ({
      id: e.ref,
      date: toISODate(date),
      confidence: null,
      confidenceLabel: e.status === 'OVERDUE' ? 'Overdue notice' : e.kind === 'CALL' ? 'Issued notice' : 'Announced',
      title: `${e.commitment.fund.name} · ${e.kind === 'CALL' ? 'capital call' : 'distribution'}`,
      plan: `${monthName(date)} liquidity plan`,
      net: (e.kind === 'CALL' ? -1 : 1) * D(e.amount).toNumber(),
      kind: e.kind,
      source: 'real' as const,
    }));
    const sampleEvents = SAMPLE_EVENTS.map((s, i) => {
      const shift = s.kind === 'CALL' ? scen.shiftCall : scen.shiftDist;
      const date = addDays(today, Math.max(1, s.offset + shift));
      const amount = r100(s.amount * (s.kind === 'CALL' ? scen.calls : scen.dist));
      return {
        id: `sample-event-${i}`,
        date: toISODate(date),
        confidence: s.confidence,
        confidenceLabel: `${s.confidence}% confidence`,
        title: `${s.vehicle} · ${s.kind === 'CALL' ? 'call' : 'distribution'}`,
        plan: `${monthName(date)} liquidity plan`,
        net: (s.kind === 'CALL' ? -1 : 1) * amount,
        kind: s.kind,
        source: 'indicative' as const,
      };
    }).sort((a, b) => a.date.localeCompare(b.date));
    const nextEvents = [...eventCards, ...sampleEvents.slice(0, Math.max(0, 4 - eventCards.length))].sort((a, b) => a.date.localeCompare(b.date));

    /* ── Inventory: real fund rows + 4 indicative vehicles ─────────────────── */
    const byFund = new Map<string, typeof commitments>();
    for (const c of commitments) byFund.set(c.fundId, [...(byFund.get(c.fundId) ?? []), c]);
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
      return {
        key: fund.id,
        kind: 'real' as const,
        name: fund.name,
        ref: fund.ref,
        typeKey: fund.type,
        type: TYPE_LABEL[fund.type] ?? fund.type,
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
        commitments: cs.map((c) => ({
          id: c.id,
          investor: c.investor.legalName,
          investorRef: c.investor.ref,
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
    const sampleRows = SAMPLE_VEHICLES.map((v) => ({
      key: v.key,
      kind: 'indicative' as const,
      name: v.name,
      ref: v.ref,
      typeKey: v.typeKey,
      type: v.type,
      commitment: String(v.commitment),
      nav: String(v.nav),
      unfunded: v.unfunded === null ? null : String(v.unfunded),
      irr: v.irr,
    }));

    /* ── Exceptions: real first, indicative top-up ─────────────────────────── */
    type Exc = { id: string; severity: 'red' | 'amber' | 'blue'; title: string; detail: string; action: string; target: { kind: 'vehicle' | 'link' | 'model' | 'info'; ref?: string; href?: string }; indicative: boolean };
    const exceptions: Exc[] = [];
    for (const row of realRows) {
      const age = daysBetween(dateOf(row.asOf), today);
      if (age > STALE_DAYS) {
        exceptions.push({ id: `stale-${row.key}`, severity: 'red', title: `${row.name} valuation stale`, detail: `${age} days since valuation · ${compactUsd(Number(row.nav))} NAV`, action: 'Review', target: { kind: 'vehicle', ref: row.key }, indicative: false });
      }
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
        detail: `${compactUsd(Math.abs(worstMonth.net))} projected net outflow · ${scen.label.toLowerCase()}`,
        action: 'Model',
        target: { kind: 'model' },
        indicative: worstMonth.callsIndicative > 0 || worstMonth.fees > 0,
      });
    }
    const sampleExceptions: Exc[] = [
      { id: 'sample-eastgate', severity: 'amber', title: 'Eastgate Logistics Park cap-rate evidence', detail: 'Independent valuation evidence incomplete', action: '2d', target: { kind: 'info' }, indicative: true },
      { id: 'sample-adv', severity: 'amber', title: 'Africa Digital Ventures III valuation stale', detail: `74 days · ${compactUsd(1_220_000)} NAV`, action: 'Review', target: { kind: 'info' }, indicative: true },
      { id: 'sample-solar', severity: 'blue', title: 'Solar Platform II capex draw timing', detail: 'Sponsor has not confirmed the draw date', action: 'Model', target: { kind: 'model' }, indicative: true },
    ];
    for (const s of sampleExceptions) if (exceptions.length < 4) exceptions.push(s);
    const sevOrder = { red: 0, amber: 1, blue: 2 } as const;
    exceptions.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);

    /* ── Lineage: which numbers are real vs indicative ─────────────────────── */
    const lineage = [
      { item: 'Private NAV, unfunded commitments, vehicle count', source: 'real', basis: `${commitments.length} commitment row${commitments.length === 1 ? '' : 's'} across ${vehicleCount} fund${vehicleCount === 1 ? '' : 's'}. NAV is administrator-reported (Commitment.nav); unfunded = commitment less called.` },
      { item: '% of whole portfolio', source: 'real', basis: 'Private NAV divided by confirmed holdings of active portfolios plus private NAV.' },
      { item: 'Opening liquidity', source: 'real', basis: `Cash holdings plus ${shortTermIsReal ? 'short-term fixed income (T-bill style paper)' : 'short-term fixed income (none found, so excluded)'} across active portfolios (confirmed holdings, simplified MVP valuation).` },
      { item: 'Issued capital calls and distributions', source: 'real', basis: 'CapitalCall rows with status Issued or Overdue are placed in the month they fall due.' },
      { item: 'Investment inventory (Matanho Growth Fund I, Private Credit Fund I)', source: 'real', basis: 'Commitments summed across investors; IRR is NAV-weighted administrator-reported IRR.' },
      { item: 'Valuation staleness and company reporting items', source: 'real', basis: `Commitment.asOf older than ${STALE_DAYS} days; open company questions and certificate expiry dates from company reporting packs.` },
      { item: 'Future call pacing, distributions and fees', source: 'indicative', basis: 'Deterministic pacing model on real unfunded commitments and NAV, scaled by the selected scenario. Not a manager forecast.' },
      { item: 'Committed liquidity line, reserved margin, house floor, liquidity cover', source: 'indicative', basis: `Sample values derived from cash. House floor = reserved margin plus ${floor.threshold}x three months of projected outflows; the multiple is ${floor.ref ? `the active liquidity-cover limit (${floor.ref})` : 'a default because no liquidity-cover limit is active'}.` },
      ...(shortTermIsReal ? [] : [{ item: 'T-bills / MMF same-day line', source: 'indicative', basis: 'No short-term fixed income found, so a sample amount is shown in the funding waterfall only.' }]),
      { item: 'Four sample vehicles, their events and exceptions', source: 'indicative', basis: 'Infrastructure Fund II, Africa Digital Ventures III, Eastgate Logistics Park and Solar Platform II are demonstration rows. They are not in the KPI strip.' },
    ];

    return {
      asOf: toISODate(today),
      currency: 'USD',
      scenario: q.scenario,
      scenarioLabel: scen.label,
      horizon: q.horizon,
      kpis: {
        privateNav: dec(privateNav),
        pctOfWhole,
        totalAum: dec(totalAum),
        unfunded: dec(unfunded),
        vehicles: vehicleCount,
        // 90-day net cashflow mixes real issued items with indicative pacing, so the cell is flagged
        netCashflow90d: indicative({ value: net90, scenarioLabel: scen.label }),
      },
      openingLiquidity: { value: dec(D(opening)), cash: dec(freeCash), shortTerm: dec(D(shortTermIsReal ? tbills : 0)), basis: 'Cash + eligible short term' },
      forecast: indicative({
        months: slice,
        projectedCalls,
        projectedDistributions: projectedDist,
        netTotal: projectedDist - projectedCalls - slice.reduce((a, m) => a + m.fees, 0),
        openingLiquidity: opening,
        houseFloor,
        cover,
        minCover: floor.threshold,
        minCoverRef: floor.ref,
        coverState: cover === null ? 'none' : cover >= floor.threshold ? 'above' : 'below',
        realCallsInWindow: slice.reduce((a, m) => a + m.callsReal, 0),
      }),
      waterfall: [
        { key: 'cash', label: 'Free USD operating cash', value: cashNum, source: 'real' },
        { key: 'tbills', label: 'T-bills / MMF same-day', value: tbills, source: shortTermIsReal ? 'real' : 'indicative' },
        { key: 'line', label: 'Committed liquidity line', value: committedLine, source: 'indicative' },
        { key: 'reserved', label: 'Reserved for settlement / margin', value: reserved, source: 'indicative' },
      ],
      nextEvents,
      exceptions,
      inventory: { real: realRows, samples: indicative({ rows: sampleRows }) },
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

  /** 12 month buckets starting at the current month. Real issued items land in their due month; the rest is pacing. */
  private buildMonths(a: {
    today: Date;
    scen: (typeof SCENARIO)[Scenario];
    opening: number;
    privateNav: number;
    unfunded: number;
    events: Array<{ kind: string; status: string; amount: Prisma.Decimal; issueDate: Date; dueDate: Date | null }>;
  }): MonthRow[] {
    const { today, scen } = a;
    const idxOf = (d: Date): number => (d.getUTCFullYear() - today.getUTCFullYear()) * 12 + d.getUTCMonth() - today.getUTCMonth();
    const shape = seeded('private-markets:pacing');
    const rows: MonthRow[] = [];
    for (let i = 0; i < FORECAST_MONTHS; i++) {
      const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + i, 1));
      rows.push({ key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`, label: monthName(d), fullLabel: `${monthName(d)} ${d.getUTCFullYear()}`, callsReal: 0, callsIndicative: 0, calls: 0, distReal: 0, distIndicative: 0, dist: 0, fees: 0, net: 0, closing: 0 });
    }

    // REAL: issued / overdue notices
    for (const e of a.events) {
      if (e.status !== 'ISSUED' && e.status !== 'OVERDUE') continue;
      const due = e.dueDate ?? e.issueDate;
      const eff = due < today ? today : due;
      const i = idxOf(eff);
      if (i < 0 || i >= FORECAST_MONTHS) continue;
      if (e.kind === 'CALL') rows[i]!.callsReal += D(e.amount).toNumber();
      else rows[i]!.distReal += D(e.amount).toNumber();
    }

    // INDICATIVE: sample vehicle events, scenario-adjusted
    for (const s of SAMPLE_EVENTS) {
      const shift = s.kind === 'CALL' ? scen.shiftCall : scen.shiftDist;
      const i = idxOf(addDays(today, Math.max(1, s.offset + shift)));
      if (i < 0 || i >= FORECAST_MONTHS) continue;
      const amount = r100(s.amount * (s.kind === 'CALL' ? scen.calls : scen.dist));
      if (s.kind === 'CALL') rows[i]!.callsIndicative += amount;
      else rows[i]!.distIndicative += amount;
    }

    // INDICATIVE: pacing on real unfunded commitments / NAV, and fee drag on real NAV
    const dim = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();
    const frac0 = Math.min(1, Math.max(0.25, (dim - today.getUTCDate() + 1) / dim));
    let closing = a.opening;
    rows.forEach((m, i) => {
      const f = i === 0 ? frac0 : 1;
      const sc = 0.55 + shape() * 0.9;
      const sd = 0.55 + shape() * 0.9;
      m.callsIndicative += r100(a.unfunded * 0.032 * sc * scen.calls * f);
      m.distIndicative += r100(a.privateNav * 0.011 * sd * scen.dist * f);
      m.fees = r100(Math.max(8_000, a.privateNav * 0.0035) * f);
      m.calls = m.callsReal + m.callsIndicative;
      m.dist = m.distReal + m.distIndicative;
      m.net = m.dist - m.calls - m.fees;
      closing += m.net;
      m.closing = Math.round(closing);
    });
    return rows;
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
