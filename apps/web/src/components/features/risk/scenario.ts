import type { SavedItem } from '@/lib/saved-items';
import type { RiskModel, ScenarioExposure } from './types';

/** Inputs of the Scenario Lab (shocks are signed: negative = loss). */
export interface ScenarioInputs {
  equityShockPct: number;
  zwgShockPct: number;
  ratesBps: number;
  redemptionPct: number;
}

export type DecisionState = 'Within' | 'Review' | 'Breach';

/**
 * A request to load (and optionally run) a focused stress in the scenario lab, parsed from the risk page's query string
 * (`?tab=scenarios&eq=-20&zwg=0&rates=0&red=0&from=Growth × Listed equity&run=1`, written by the cell drill-through).
 */
export interface StressFocus {
  /** changes on every request, so asking for the same shocks twice still fires */
  nonce: number;
  label: string | null;
  inputs: ScenarioInputs | null;
  run: boolean;
}

/** Read a StressFocus from the page's search params; null when the URL does not ask for the scenarios view. */
export function parseStressFocus(get: (key: string) => string | null): StressFocus | null {
  if (get('tab') !== 'scenarios') return null;
  const read = (k: string): number | null => {
    const raw = get(k);
    if (raw === null || raw.trim() === '') return null;
    const v = Number(raw);
    return Number.isFinite(v) ? v : null;
  };
  const eq = read('eq');
  const zwg = read('zwg');
  const rates = read('rates');
  const red = read('red');
  const inputs = eq === null && zwg === null && rates === null && red === null ? null : { equityShockPct: eq ?? 0, zwgShockPct: zwg ?? 0, ratesBps: rates ?? 0, redemptionPct: red ?? 0 };
  return { nonce: Date.now(), label: get('from'), inputs, run: get('run') === '1' };
}

export interface ScenarioResult {
  /** signed contribution to portfolio return, in % of NAV */
  drivers: { equity: number; fx: number; rates: number; redemptions: number };
  impactPct: number;
  impactUsd: number;
  redemptionUsd: number;
  cashAfterUsd: number;
  liquidAfterUsd: number;
  coverAfter: number;
  state: DecisionState;
  note: string;
}

/**
 * Same formula as the API (risk.service.ts `scenarioImpact`): REAL exposures x INDICATIVE sensitivities.
 *  - equity driver  = (listed equity weight + private beta x private weight) x equity shock
 *  - FX driver      = ZWG-linked weight x ZWG shock
 *  - rates driver   = - fixed income weight x duration proxy x rates shock
 *  - redemptions    = - redemption x blended liquidation cost of a pro-rata sale
 * Liquidity cover after redemption = (cash + liquidity factor x fixed income after the rates move) / (calls due in 30 days + redemption).
 */
export function runScenario(e: ScenarioExposure, m: RiskModel, s: ScenarioInputs): ScenarioResult {
  const equity = ((e.equityPct + m.privateAssetBeta * e.privatePct) / 100) * s.equityShockPct;
  const fx = (e.fxLinkedPct / 100) * s.zwgShockPct;
  const fiMovePct = -m.fixedIncomeDurationYears * (s.ratesBps / 100);
  const rates = (e.fixedIncomePct / 100) * fiMovePct;
  const liquidWeight = e.equityPct + e.fixedIncomePct + e.cashPct;
  const blended = liquidWeight > 0 ? (e.fixedIncomePct * m.liquidationCostPct.fixedIncome + e.equityPct * m.liquidationCostPct.equity) / liquidWeight : 0;
  const redemptions = -(s.redemptionPct / 100) * blended;
  const impactPct = equity + fx + rates + redemptions;

  const redemptionUsd = (s.redemptionPct / 100) * e.navUsd;
  const cashAfterUsd = e.cashUsd - redemptionUsd;
  const liquidAfterUsd = e.cashUsd + e.fixedIncomeUsd * m.fixedIncomeLiquidityFactor * (1 + fiMovePct / 100);
  const outflow = e.callsDue30dUsd + redemptionUsd;
  const coverAfter = outflow > 0 ? liquidAfterUsd / outflow : 99;

  const floor = m.policy.minLiquidityCover;
  const reviewBand = floor / m.policy.nearLimitFraction;
  let state: DecisionState = 'Within';
  let note = 'Within appetite';
  if (coverAfter < floor) {
    state = 'Breach';
    note = 'Escalate before acting';
  } else if (coverAfter < reviewBand || cashAfterUsd < 0 || impactPct <= -5) {
    state = 'Review';
    note = 'Human judgement';
  }
  return { drivers: { equity, fx, rates, redemptions }, impactPct, impactUsd: (impactPct / 100) * e.navUsd, redemptionUsd, cashAfterUsd, liquidAfterUsd, coverAfter, state, note };
}

export const PRESETS: Array<{ key: string; label: string; values: ScenarioInputs }> = [
  { key: 'mild', label: 'Mild', values: { equityShockPct: -10, zwgShockPct: -5, ratesBps: 50, redemptionPct: 5 } },
  { key: 'severe', label: 'Severe', values: { equityShockPct: -20, zwgShockPct: -15, ratesBps: 150, redemptionPct: 10 } },
  { key: 'extreme', label: 'Extreme', values: { equityShockPct: -35, zwgShockPct: -30, ratesBps: 300, redemptionPct: 20 } },
];

/* ── saved scenarios: stored per user on the server (/saved-items, kind SCENARIO, scope "risk") ───────── */
export interface SavedScenario {
  id: string;
  name: string;
  savedAt: string;
  inputs: ScenarioInputs;
  impactPct: number;
  coverAfter: number;
  state: DecisionState;
}

export const SCENARIO_SCOPE = 'risk';

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Payload stored with a saved scenario (the name lives on the saved item itself). */
export function scenarioPayload(inputs: ScenarioInputs, res: Pick<ScenarioResult, 'impactPct' | 'coverAfter' | 'state'>): Record<string, unknown> {
  return { inputs, impactPct: res.impactPct, coverAfter: res.coverAfter, state: res.state };
}

/** Read a saved item back into a scenario row; returns null for a payload that is not a scenario. */
export function scenarioFromItem(item: Pick<SavedItem, 'id' | 'name' | 'payload' | 'updatedAt'>): SavedScenario | null {
  const p = item.payload as { inputs?: Partial<ScenarioInputs>; impactPct?: unknown; coverAfter?: unknown; state?: unknown };
  const i = p?.inputs;
  if (!i || !num(i.equityShockPct) || !num(i.zwgShockPct) || !num(i.ratesBps) || !num(i.redemptionPct)) return null;
  const state: DecisionState = p.state === 'Breach' || p.state === 'Review' ? p.state : 'Within';
  return {
    id: item.id,
    name: item.name,
    savedAt: item.updatedAt,
    inputs: { equityShockPct: i.equityShockPct, zwgShockPct: i.zwgShockPct, ratesBps: i.ratesBps, redemptionPct: i.redemptionPct },
    impactPct: num(p.impactPct) ? p.impactPct : 0,
    coverAfter: num(p.coverAfter) ? p.coverAfter : 0,
    state,
  };
}
