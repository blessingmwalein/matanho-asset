import { Prisma } from '@prisma/client';
import type { LimitEvaluation, LimitState } from '@nexus/shared';
import { D, sum } from '../../common/decimal';
import { aggregateSeries, buildSeries, type SeriesPoint } from '../portfolios/valuation';

/**
 * Shared, pure helpers for the Investment OS dashboard and Whole Portfolio pages.
 * Amounts stay Decimal; percentages are display numbers derived from them.
 */

export const SCOPES = ['whole', 'listed', 'fixed', 'private', 'liquidity'] as const;
export type Scope = (typeof SCOPES)[number];
export const parseScope = (raw: string | undefined): Scope => ((SCOPES as readonly string[]).includes(raw ?? '') ? (raw as Scope) : 'whole');

export const SCOPE_LABEL: Record<Scope, string> = {
  whole: 'Whole portfolio',
  listed: 'Listed equity',
  fixed: 'Fixed income',
  private: 'Private markets',
  liquidity: 'Liquidity',
};

/** Which asset classes belong to each sleeve (private markets also includes fund NAV, added by the caller). */
export function inScope(scope: Scope, assetClass: string): boolean {
  switch (scope) {
    case 'whole':
      return true;
    case 'listed':
      return assetClass === 'EQUITY';
    case 'fixed':
      return assetClass === 'FIXED_INCOME';
    case 'private':
      return assetClass === 'PRIVATE_EQUITY' || assetClass === 'PRIVATE_CREDIT' || assetClass === 'REAL_ESTATE';
    case 'liquidity':
      return assetClass === 'CASH';
  }
}

/* ── inputs (a subset of the Prisma payloads) ─────────────────────────────── */
export interface HoldingInput {
  portfolioId: string;
  marketValue: Prisma.Decimal;
  security: { id: string; ticker: string; name: string; assetClass: string; exchange: string | null };
}
export interface PortfolioInput {
  id: string;
  ref: string;
  name: string;
  type: string;
  baseCurrency: string;
  status: string;
  benchmark: string | null;
  manager: { name: string } | null;
  investor: { id: string; legalName: string };
}
export interface ValuationInput {
  portfolioId: string;
  asOf: Date;
  nav: Prisma.Decimal;
  benchmarkIndex: Prisma.Decimal | null;
}

/* ── series maths ─────────────────────────────────────────────────────────── */
const pct = (a: number, b: number): number | null => (a && b ? (b / a - 1) * 100 : null);

/** Same window as the web chart's YTD: from the first point of the latest point's calendar year. */
export function ytdReturns(points: SeriesPoint[]): { composite: number | null; benchmark: number | null; active: number | null } {
  if (points.length < 2) return { composite: null, benchmark: null, active: null };
  const last = points[points.length - 1]!;
  const yearStart = `${last.date.slice(0, 4)}-01-01`;
  let w = points.filter((p) => p.date >= yearStart);
  if (w.length < 2) w = points.slice(-2);
  const first = w[0]!;
  const composite = pct(first.value, last.value);
  const benchmark = first.benchmark && last.benchmark ? pct(first.benchmark, last.benchmark) : null;
  return { composite, benchmark, active: composite !== null && benchmark !== null ? composite - benchmark : null };
}

/** Month-to-date change vs the last point of the previous month (null when there is none). */
export function mtdPct(points: SeriesPoint[]): number | null {
  if (points.length < 2) return null;
  const last = points[points.length - 1]!;
  const monthStart = `${last.date.slice(0, 7)}-01`;
  const base = [...points].reverse().find((p) => p.date < monthStart);
  return base ? pct(base.value, last.value) : null;
}

/** Standard deviation of period returns (fraction) over the last `n` points. */
export function returnsSd(points: SeriesPoint[], n = 13): number | null {
  const w = points.slice(-n);
  if (w.length < 4) return null;
  const rets: number[] = [];
  for (let i = 1; i < w.length; i++) if (w[i - 1]!.value) rets.push(w[i]!.value / w[i - 1]!.value - 1);
  if (rets.length < 3) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  return Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
}

export function seriesByPortfolio(valuations: ValuationInput[]): Map<string, SeriesPoint[]> {
  const grouped = new Map<string, ValuationInput[]>();
  for (const v of valuations) grouped.set(v.portfolioId, [...(grouped.get(v.portfolioId) ?? []), v]);
  return new Map(Array.from(grouped.entries()).map(([id, rows]) => [id, buildSeries(rows)]));
}

export const aggregate = (perPortfolio: Map<string, SeriesPoint[]>): SeriesPoint[] => aggregateSeries(Array.from(perPortfolio.values()));

/* ── exposures ────────────────────────────────────────────────────────────── */
export type GroupKey = 'zw-equity' | 'fixed' | 'usd-equity' | 'private' | 'cash' | 'other';
export const GROUP_LABEL: Record<GroupKey, string> = {
  'zw-equity': 'Zimbabwe equities',
  fixed: 'Fixed income',
  'usd-equity': 'USD equities',
  private: 'Private / property',
  cash: 'Cash & money market',
  other: 'Other',
};
export const GROUP_ORDER: GroupKey[] = ['zw-equity', 'fixed', 'usd-equity', 'private', 'cash', 'other'];

export function groupOf(h: { assetClass: string; exchange: string | null; ticker: string }): GroupKey {
  switch (h.assetClass) {
    case 'EQUITY':
      return h.exchange === 'ZSE' || h.ticker.endsWith('.ZW') ? 'zw-equity' : 'usd-equity';
    case 'FIXED_INCOME':
      return 'fixed';
    case 'PRIVATE_EQUITY':
    case 'PRIVATE_CREDIT':
    case 'REAL_ESTATE':
      return 'private';
    case 'CASH':
      return 'cash';
    default:
      return 'other';
  }
}

/** Funds, ETFs and indices diversify issuer risk, so they are excluded from single-issuer concentration. */
const isSingleName = (assetClass: string, name: string) => assetClass === 'EQUITY' && !/\b(etf|fund|index|trust)\b/i.test(name);

export interface Exposure {
  total: Prisma.Decimal;
  groups: Record<GroupKey, Prisma.Decimal>;
  equities: Prisma.Decimal;
  fixed: Prisma.Decimal;
  cash: Prisma.Decimal;
  /** value outside Zimbabwe-listed equity (hard-currency / offshore proxy), including private fund NAV */
  usd: Prisma.Decimal;
  illiquid: Prisma.Decimal;
  topIssuer: { ticker: string; name: string; value: Prisma.Decimal; pct: number } | null;
  topHoldings: Array<{ ticker: string; name: string; group: GroupKey; value: Prisma.Decimal; pct: number }>;
}

export function exposure(holdings: HoldingInput[], fundNav: Prisma.Decimal.Value = 0): Exposure {
  const groups = Object.fromEntries(GROUP_ORDER.map((g) => [g, D(0)])) as Record<GroupKey, Prisma.Decimal>;
  const bySecurity = new Map<string, { ticker: string; name: string; assetClass: string; group: GroupKey; value: Prisma.Decimal }>();
  for (const h of holdings) {
    const g = groupOf({ assetClass: h.security.assetClass, exchange: h.security.exchange, ticker: h.security.ticker });
    groups[g] = groups[g].add(h.marketValue);
    const cur = bySecurity.get(h.security.id);
    bySecurity.set(h.security.id, { ticker: h.security.ticker, name: h.security.name, assetClass: h.security.assetClass, group: g, value: (cur?.value ?? D(0)).add(h.marketValue) });
  }
  const nav = D(fundNav);
  groups.private = groups.private.add(nav);
  const total = sum(Object.values(groups));
  const zwValue = groups['zw-equity'];
  const rank = Array.from(bySecurity.values()).sort((a, b) => b.value.comparedTo(a.value));
  const ratio = (v: Prisma.Decimal) => (total.isZero() ? 0 : v.div(total).mul(100).toNumber());
  const single = rank.find((r) => isSingleName(r.assetClass, r.name));
  return {
    total,
    groups,
    equities: groups['zw-equity'].add(groups['usd-equity']),
    fixed: groups.fixed,
    cash: groups.cash,
    usd: total.sub(zwValue),
    illiquid: groups.private,
    topIssuer: single ? { ticker: single.ticker, name: single.name, value: single.value, pct: ratio(single.value) } : null,
    topHoldings: rank
      .filter((r) => r.assetClass !== 'CASH')
      .slice(0, 8)
      .map((r) => ({ ticker: r.ticker, name: r.name, group: r.group, value: r.value, pct: ratio(r.value) })),
  };
}

export const ratioPct = (part: Prisma.Decimal, whole: Prisma.Decimal): number => (whole.isZero() ? 0 : part.div(whole).mul(100).toNumber());

/** Display name for "Delta Corporation Limited" → "Delta" (first word) used in issuer labels. */
export const shortName = (name: string): string => name.split(/[\s(]/)[0] ?? name;

/* ── per-portfolio metrics + limit-book status ────────────────────────────── */
export type RiskState = LimitState;
const RANK: Record<RiskState, number> = { within: 0, amber: 1, breach: 2 };

const fmtLimitValue = (n: number, unit: '%' | '×') => (unit === '%' ? `${n.toFixed(1)}%` : `${n.toFixed(2)}×`);

/** One-line explanation of why an evaluated limit is not "within". */
function limitReason(r: LimitEvaluation): string {
  const cur = fmtLimitValue(r.current, r.unit);
  const thr = fmtLimitValue(r.threshold, r.unit);
  if (r.metric === 'SINGLE_ISSUER' && r.driver) return `${r.driver} is ${cur} of the portfolio against the ${thr} single-issuer limit (${r.ref})`;
  return `${r.name} is ${cur} against the ${thr} limit (${r.ref})`;
}

export interface PortfolioMetric {
  id: string;
  ref: string;
  name: string;
  type: string;
  baseCurrency: string;
  status: string;
  benchmark: string | null;
  manager: string | null;
  investor: { id: string; legalName: string };
  aum: string;
  cash: string;
  cashPct: number;
  ytd: number | null;
  benchmarkYtd: number | null;
  active: number | null;
  risk: { status: RiskState; reasons: string[] };
}

/**
 * `limitRows` are the evaluated (limit × portfolio) rows from `LimitEngine.evaluate().rows`; a portfolio's risk status is
 * the worst state among its own rows (portfolio overrides already replace house limits inside the engine).
 */
export function portfolioMetrics(portfolios: PortfolioInput[], holdings: HoldingInput[], series: Map<string, SeriesPoint[]>, limitRows: LimitEvaluation[] = []): PortfolioMetric[] {
  const byPortfolio = new Map<string, HoldingInput[]>();
  for (const h of holdings) byPortfolio.set(h.portfolioId, [...(byPortfolio.get(h.portfolioId) ?? []), h]);
  const limitsByPortfolio = new Map<string, LimitEvaluation[]>();
  for (const r of limitRows) if (r.portfolioId) limitsByPortfolio.set(r.portfolioId, [...(limitsByPortfolio.get(r.portfolioId) ?? []), r]);

  return portfolios.map((p) => {
    const hs = byPortfolio.get(p.id) ?? [];
    const exp = exposure(hs);
    const ret = ytdReturns(series.get(p.id) ?? []);
    const reasons: string[] = [];
    let status: RiskState = 'within';
    for (const r of [...(limitsByPortfolio.get(p.id) ?? [])].sort((a, b) => RANK[b.state] - RANK[a.state] || b.usedPct - a.usedPct)) {
      if (RANK[r.state] > RANK[status]) status = r.state;
      if (r.state !== 'within') reasons.push(limitReason(r));
    }
    return {
      id: p.id,
      ref: p.ref,
      name: p.name,
      type: p.type,
      baseCurrency: p.baseCurrency,
      status: p.status,
      benchmark: p.benchmark,
      manager: p.manager?.name ?? null,
      investor: p.investor,
      aum: exp.total.toFixed(2),
      cash: exp.cash.toFixed(2),
      cashPct: ratioPct(exp.cash, exp.total),
      ytd: ret.composite,
      benchmarkYtd: ret.benchmark,
      active: ret.active,
      risk: { status, reasons },
    };
  });
}
