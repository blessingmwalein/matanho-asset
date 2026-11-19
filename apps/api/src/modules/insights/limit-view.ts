import type { LimitDefinition } from '@prisma/client';
import type { LimitEvaluation, LimitMetric } from '@nexus/shared';
import { shortName } from './portfolio-metrics';

/**
 * Presentation helpers that turn evaluated limits (LimitEngine) into the rows the Investment OS pages show.
 * Pure functions only: the numbers, thresholds and states always come from the limit book, never from constants here.
 */

/**
 * Used ONLY when the book has no ACTIVE house liquidity-cover limit (for example it was retired without a replacement),
 * so the pages that draw a floor line still have something to render. Callers expose `ref: null` in that case.
 */
export const FALLBACK_LIQUIDITY_FLOOR = 1.25;
export const FALLBACK_WARN_FRACTION = 0.85;

export interface LiquidityFloor {
  threshold: number;
  warnFraction: number;
  /** reference of the limit that supplies the floor; null when the fallback is in use */
  ref: string | null;
}

type LimitLike = Pick<LimitDefinition, 'ref' | 'metric' | 'scope' | 'threshold' | 'warnFraction'>;

/** The effective house liquidity-cover floor: the strictest ACTIVE LIQUIDITY_COVER_MIN house limit. */
export function liquidityFloor(active: LimitLike[]): LiquidityFloor {
  const l = active.filter((x) => x.metric === 'LIQUIDITY_COVER_MIN' && x.scope === 'HOUSE').sort((a, b) => b.threshold.comparedTo(a.threshold))[0];
  return l ? { threshold: l.threshold.toNumber(), warnFraction: l.warnFraction.toNumber(), ref: l.ref } : { threshold: FALLBACK_LIQUIDITY_FLOOR, warnFraction: FALLBACK_WARN_FRACTION, ref: null };
}

/**
 * Stable row key. House limits keep the keys the pages already use (issuer / equities / usd / illiquid / liquidity);
 * anything else (portfolio overrides, other asset classes, drafts) is keyed by its unique limit reference.
 */
export function limitKey(e: Pick<LimitEvaluation, 'scope' | 'metric' | 'assetClass' | 'ref'>, issuerKey: string): string {
  if (e.scope === 'HOUSE') {
    if (e.metric === 'SINGLE_ISSUER') return issuerKey;
    if (e.metric === 'ASSET_CLASS_MAX' && e.assetClass === 'EQUITY') return 'equities';
    if (e.metric === 'USD_EXPOSURE') return 'usd';
    if (e.metric === 'ILLIQUID') return 'illiquid';
    if (e.metric === 'LIQUIDITY_COVER_MIN') return 'liquidity';
  }
  return e.ref.toLowerCase();
}

/** "Old Mutual Limited (ZSE listing)" → "Old Mutual", "Delta Corporation Limited" → "Delta" (drops the listing note and the legal suffix). */
export function issuerShortName(name: string): string {
  const base = name.replace(/\s*\(.*?\)\s*/g, ' ').trim().replace(/\s+(limited|ltd|corporation|corp|plc|holdings|group)\b.*$/i, '').trim();
  return base || shortName(name);
}

/** Display label: the limit name, with the issuer that drives a single-issuer headline ("Single issuer · Delta"). */
export function limitLabel(e: Pick<LimitEvaluation, 'name' | 'metric' | 'driver'>): string {
  return e.metric === 'SINGLE_ISSUER' && e.driver && !e.name.includes('·') ? `${e.name} · ${issuerShortName(e.driver)}` : e.name;
}

const METRIC_RANK: Record<LimitMetric, number> = { SINGLE_ISSUER: 0, ASSET_CLASS_MAX: 1, USD_EXPOSURE: 2, ILLIQUID: 3, LIQUIDITY_COVER_MIN: 4 };

/** Fixed display order: by metric, house limits before portfolio overrides, then by reference. */
export function compareLimits(a: Pick<LimitEvaluation, 'metric' | 'scope' | 'ref'>, b: Pick<LimitEvaluation, 'metric' | 'scope' | 'ref'>): number {
  return METRIC_RANK[a.metric] - METRIC_RANK[b.metric] || (a.scope === b.scope ? 0 : a.scope === 'HOUSE' ? -1 : 1) || a.ref.localeCompare(b.ref);
}

export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

/** Latest effective date across a set of limits (null when there are none). */
export function latestEffective(limits: Array<Pick<LimitDefinition, 'effectiveFrom'>>): string | null {
  const latest = limits.reduce<Date | null>((a, l) => (!a || l.effectiveFrom > a ? l.effectiveFrom : a), null);
  return latest ? isoDate(latest) : null;
}
