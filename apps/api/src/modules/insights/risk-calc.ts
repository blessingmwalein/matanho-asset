import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AssetClass } from '@nexus/shared';
import { D } from '../../common/decimal';
import { PriceService, type ReturnSeries } from '../market-data/price.service';
import { SettingsService } from '../settings/settings.service';

/**
 * Real risk measures computed from stored data.
 *
 *  - `bookExposure`: weights by sleeve, FX-linked share, cash (shared by the Risk page and the stress runs).
 *  - `historicalVar`: historical-simulation 1-day VaR and expected shortfall from stored price returns x current holdings.
 *
 * Method (the same text is returned to the UI as `model`):
 *  1. Portfolio return on each date = sum of weight x security return over the dates every priced holding has in common.
 *     Weights are market value / total value in scope. Cash has zero return. Holdings without a usable price series
 *     (private and appraisal-valued assets, fund NAV, securities with too little history) contribute zero variance, and
 *     their share is reported (`unpricedPct`), so the figure is never presented as covering them.
 *  2. VaR at confidence c = the loss at the k-th worst of the n most recent observations, k = ceil(n x (1 - c)).
 *     Expected shortfall = the average of the k worst losses. Both are in percent of the value in scope.
 *  3. At least MIN_OBSERVATIONS common observations are required; otherwise nothing is returned (`available: false` + reason).
 */

export const MIN_OBSERVATIONS = 30;
export const LOCAL_EXCHANGES = ['ZSE', 'VFEX'];

/* ── exposure by sleeve ───────────────────────────────────────────────────── */
export type Sleeve = 'listed' | 'fixed' | 'private' | 'real' | 'cash';
export const SLEEVES: Array<{ key: Sleeve; label: string; short: string }> = [
  { key: 'listed', label: 'Listed equity', short: 'Listed' },
  { key: 'fixed', label: 'Fixed income', short: 'Fixed' },
  { key: 'private', label: 'Private markets', short: 'Private' },
  { key: 'real', label: 'Real assets and other', short: 'Real assets' },
  { key: 'cash', label: 'Cash', short: 'Cash' },
];
export const sleeveOf = (a: AssetClass): Sleeve => {
  if (a === 'EQUITY') return 'listed';
  if (a === 'FIXED_INCOME') return 'fixed';
  if (a === 'PRIVATE_EQUITY' || a === 'PRIVATE_CREDIT') return 'private';
  if (a === 'CASH') return 'cash';
  return 'real';
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

export interface ExposureHolding {
  portfolioId: string;
  marketValue: Prisma.Decimal;
  currency: string;
  security: { assetClass: AssetClass; exchange: string | null };
}

/** Weights by sleeve over holdings plus private-fund NAV (which sits with investors, not in a portfolio). */
export function bookExposure(holdings: ExposureHolding[], commitmentNav: Prisma.Decimal.Value) {
  const bySleeve = new Map<Sleeve, Prisma.Decimal>(SLEEVES.map((s) => [s.key, D(0)]));
  let holdingsValue = D(0);
  let fxLinked = D(0);
  let cashValue = D(0);
  const portfolioNav = new Map<string, Prisma.Decimal>();
  for (const h of holdings) {
    const mv = D(h.marketValue);
    holdingsValue = holdingsValue.add(mv);
    const sl = sleeveOf(h.security.assetClass);
    bySleeve.set(sl, bySleeve.get(sl)!.add(mv));
    if (sl === 'cash') cashValue = cashValue.add(mv);
    if (h.currency !== 'USD' || (h.security.exchange && LOCAL_EXCHANGES.includes(h.security.exchange))) fxLinked = fxLinked.add(mv);
    portfolioNav.set(h.portfolioId, (portfolioNav.get(h.portfolioId) ?? D(0)).add(mv));
  }
  const nav = D(commitmentNav);
  bySleeve.set('private', bySleeve.get('private')!.add(nav));
  const total = holdingsValue.add(nav);
  const totalN = total.toNumber();
  const w = (s: Sleeve) => ratio(bySleeve.get(s)!.toNumber(), totalN) * 100;
  const exposure = {
    equityPct: round2(w('listed')),
    fixedIncomePct: round2(w('fixed')),
    privatePct: round2(w('private')),
    realPct: round2(w('real')),
    cashPct: round2(w('cash')),
    fxLinkedPct: round2(ratio(fxLinked.toNumber(), totalN) * 100),
    usdPct: round2(100 - ratio(fxLinked.toNumber(), totalN) * 100),
    illiquidPct: round2(w('private') + w('real')),
  };
  return { bySleeve, portfolioNav, holdingsValue, commitmentNav: nav, total, totalN, cashValue, fxLinked, exposure, w };
}

/* ── historical-simulation VaR ────────────────────────────────────────────── */
export interface VarPosition {
  /** security id when the position has a price series, otherwise null */
  securityId: string | null;
  label: string;
  assetClass: AssetClass | 'FUND_NAV';
  value: number;
}

export interface VarBook {
  key: string;
  positions: VarPosition[];
}

export interface VarOutcome {
  available: boolean;
  reason: string | null;
  confidence: number;
  windowDays: number;
  observations: number;
  from: string | null;
  to: string | null;
  var1dPct: number | null;
  esPct: number | null;
  var1dUsd: number | null;
  esUsd: number | null;
  /** change in VaR (bps of value) against the same holdings one observation earlier; null when that window is too short */
  varDeltaBps: number | null;
  totalValue: number;
  pricedPct: number;
  cashPct: number;
  unpricedPct: number;
  /** holdings counted as zero-variance because they have no usable price series (largest first, at most 8) */
  unpriced: string[];
  priceSources: string[];
  /** "Historical simulation · 99% · 250d window · 249 obs" */
  model: string;
}

/** Loss quantile and expected shortfall (both as positive fractions) of a return sample. */
export function lossMeasures(returns: number[], confidence: number): { var: number; es: number } {
  const sorted = [...returns].sort((a, b) => a - b);
  const k = Math.max(1, Math.ceil(sorted.length * (1 - confidence / 100) - 1e-9));
  const worst = sorted.slice(0, k);
  return { var: Math.max(0, -sorted[k - 1]!), es: Math.max(0, -worst.reduce((a, b) => a + b, 0) / worst.length) };
}

const modelText = (confidence: number, windowDays: number, obs: number) => `Historical simulation · ${confidence}% · ${windowDays}d window · ${obs} obs`;

/** Pure: one book's VaR from per-security return series. `series` is keyed by security id. */
export function historicalVar(book: VarBook, series: Map<string, ReturnSeries>, opts: { confidence: number; windowDays: number }): VarOutcome {
  const { confidence, windowDays } = opts;
  const total = book.positions.reduce((a, p) => a + p.value, 0);
  const base = { confidence, windowDays, from: null, to: null, var1dPct: null, esPct: null, var1dUsd: null, esUsd: null, varDeltaBps: null, totalValue: total, priceSources: [] as string[] };
  const none = (reason: string, extra: Partial<VarOutcome> = {}): VarOutcome => ({ available: false, reason, observations: 0, pricedPct: 0, cashPct: 0, unpricedPct: 0, unpriced: [], model: 'Historical simulation · not available', ...base, ...extra });
  if (!(total > 0)) return none('No holdings in scope.');

  // value per security (a security can sit in several portfolios)
  const priced = new Map<string, { label: string; value: number; s: ReturnSeries }>();
  let cash = 0;
  const unpricedPositions: Array<{ label: string; value: number }> = [];
  for (const p of book.positions) {
    if (p.assetClass === 'CASH') {
      cash += p.value;
      continue;
    }
    const s = p.securityId ? series.get(p.securityId) : undefined;
    if (!p.securityId || !s || s.returns.length < MIN_OBSERVATIONS) {
      unpricedPositions.push({ label: p.label, value: p.value });
      continue;
    }
    const cur = priced.get(p.securityId);
    priced.set(p.securityId, { label: p.label, value: (cur?.value ?? 0) + p.value, s });
  }
  const pricedValue = Array.from(priced.values()).reduce((a, p) => a + p.value, 0);
  const unpricedValue = unpricedPositions.reduce((a, p) => a + p.value, 0);
  const shares = {
    pricedPct: round2((pricedValue / total) * 100),
    cashPct: round2((cash / total) * 100),
    unpricedPct: round2((unpricedValue / total) * 100),
    unpriced: Array.from(
      unpricedPositions.reduce((m, p) => m.set(p.label, (m.get(p.label) ?? 0) + p.value), new Map<string, number>()),
    )
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([l]) => l),
  };

  if (!priced.size) {
    // only cash: no market risk by definition; otherwise there is nothing to measure the unpriced holdings with
    if (unpricedValue === 0) return { ...none('', {}), available: true, reason: null, var1dPct: 0, esPct: 0, var1dUsd: 0, esUsd: 0, varDeltaBps: 0, model: 'Cash only · no market risk', ...shares };
    return none(`No holding in scope has at least ${MIN_OBSERVATIONS} stored price observations (${shares.unpriced.join(', ')}). These assets are valued by appraisal or NAV statements, or their price history has not been loaded.`, shares);
  }

  // common dates across every priced holding
  const all = Array.from(priced.values());
  let common = new Set(all[0]!.s.dates);
  for (const p of all.slice(1)) {
    const d = new Set(p.s.dates);
    common = new Set([...common].filter((x) => d.has(x)));
  }
  const dates = [...common].sort();
  if (dates.length < MIN_OBSERVATIONS) {
    return none(`Only ${dates.length} dates are common to all priced holdings; ${MIN_OBSERVATIONS} are needed. Load more price history (Operations, Market data).`, shares);
  }
  const index = all.map((p) => new Map(p.s.dates.map((d, i) => [d, p.s.returns[i]!])));
  const portfolioReturns = dates.map((d) => all.reduce((a, p, i) => a + (p.value / total) * index[i]!.get(d)!, 0));

  const window = portfolioReturns.slice(-windowDays);
  const obs = window.length;
  const m = lossMeasures(window, confidence);
  // the same holdings one observation earlier, for the "vs prior close" movement
  const prior = portfolioReturns.slice(0, -1).slice(-windowDays);
  const varDeltaBps = prior.length >= MIN_OBSERVATIONS ? Math.round((m.var - lossMeasures(prior, confidence).var) * 1e4) : null;
  const sources = new Set<string>();
  for (const p of all) for (const s of p.s.sources) sources.add(s);

  return {
    available: true,
    reason: null,
    confidence,
    windowDays,
    observations: obs,
    from: dates[dates.length - obs] ?? null,
    to: dates[dates.length - 1] ?? null,
    var1dPct: round2(m.var * 100),
    esPct: round2(m.es * 100),
    var1dUsd: Math.round(m.var * total * 100) / 100,
    esUsd: Math.round(m.es * total * 100) / 100,
    varDeltaBps,
    totalValue: total,
    ...shares,
    priceSources: [...sources].sort(),
    model: modelText(confidence, windowDays, obs),
  };
}

/** Loads the settings and stored returns once and measures any number of books (whole book, portfolios, dashboard scopes). */
@Injectable()
export class RiskCalcService {
  constructor(
    private readonly prices: PriceService,
    private readonly settings: SettingsService,
  ) {}

  /** The stored return series for the given securities (window from the `risk.params` setting), loaded once so VaR and the factor loadings share one query. */
  async loadReturns(securityIds: string[]): Promise<{ series: Map<string, ReturnSeries>; opts: { confidence: number; windowDays: number } }> {
    const params = await this.settings.get('risk.params');
    const opts = { confidence: params.varConfidence, windowDays: params.varWindowDays };
    const ids = Array.from(new Set(securityIds));
    return { series: await this.prices.returnsMany(ids, opts.windowDays), opts };
  }

  async varFor(books: VarBook[], loaded?: Awaited<ReturnType<RiskCalcService['loadReturns']>>): Promise<Map<string, VarOutcome>> {
    const ids = Array.from(new Set(books.flatMap((b) => b.positions.map((p) => p.securityId).filter((x): x is string => !!x))));
    const { series, opts } = loaded ?? (await this.loadReturns(ids));
    return new Map(books.map((b) => [b.key, historicalVar(b, series, opts)]));
  }
}
