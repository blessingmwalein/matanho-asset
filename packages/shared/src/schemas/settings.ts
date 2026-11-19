import { z } from 'zod';
import { PRESENTATION_FX } from '../constants';

/**
 * Typed system-settings registry (stored in the SystemSetting table as JSON, validated per key).
 * Every key has a zod schema AND a default, so the app works on a database that has no rows yet.
 * To add a setting: add a key here (schema + default + label), read it with SettingsService.get(key),
 * and (if editable in the UI) render a form in Settings.
 */

export const marketHoursSchema = z.object({
  label: z.string().trim().min(1).default('ZSE'),
  /** IANA timezone used to evaluate "open / closed" */
  timezone: z.string().trim().min(3).default('Africa/Harare'),
  /** minutes after midnight in `timezone` */
  openMinutes: z.number().int().min(0).max(1439).default(9 * 60),
  closeMinutes: z.number().int().min(1).max(1440).default(16 * 60),
  /** 0 = Sunday … 6 = Saturday */
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).default([1, 2, 3, 4, 5]),
});

export const makerCheckerSchema = z.object({
  /** statement / report publication: approver must differ from the generator */
  reports: z.boolean().default(true),
  /** reviewer who started the review cannot also approve it (off by default: one compliance officer may do both) */
  onboarding: z.boolean().default(false),
  limits: z.boolean().default(true),
  orders: z.boolean().default(true),
  performanceLock: z.boolean().default(true),
});

export const riskParamsSchema = z.object({
  varConfidence: z.number().min(90).max(99.9).default(99),
  /** trading days of price history used by historical-simulation VaR */
  varWindowDays: z.number().int().min(20).max(1000).default(250),
  /** share of fixed income counted as same-day liquid */
  liquidityFixedIncomeFactor: z.number().min(0).max(1).default(0.5),
  /** baseline 30-day outflow assumption as % of NAV */
  baselineOutflowPct: z.number().min(0).max(50).default(6),
  /** modified duration (years) applied to fixed income for rate shocks */
  durationYears: z.number().min(0).max(30).default(4.5),
  /** default inputs of the scenario lab */
  stressDefaults: z
    .object({
      equityShockPct: z.number().default(-20),
      fxShockPct: z.number().default(-15),
      ratesShockBps: z.number().default(150),
      redemptionPct: z.number().default(10),
    })
    .default({ equityShockPct: -20, fxShockPct: -15, ratesShockBps: 150, redemptionPct: 10 }),
  /** passthrough of shocks into P&L (1 = full) */
  sensitivities: z
    .object({
      equityBeta: z.number().default(1),
      fxPassThrough: z.number().default(1),
      privateEquityBeta: z.number().default(0.7),
    })
    .default({ equityBeta: 1, fxPassThrough: 1, privateEquityBeta: 0.7 }),
  modelVersion: z.string().default('RM-1'),
});

const scenarioShape = z.object({
  /** multiplies forecast capital calls / fees (1 = as forecast) */
  callMultiplier: z.number().min(0).max(5),
  /** multiplies forecast distributions (0.5 = half as much comes in) */
  distributionMultiplier: z.number().min(0).max(5),
  /** pushes inflows later by this many days (distributions arrive late in a downside) */
  distributionDelayDays: z.number().int().min(0).max(365),
});
export const liquidityScenariosSchema = z.object({
  BASE: scenarioShape.default({ callMultiplier: 1, distributionMultiplier: 1, distributionDelayDays: 0 }),
  DOWNSIDE: scenarioShape.default({ callMultiplier: 1.25, distributionMultiplier: 0.5, distributionDelayDays: 30 }),
  UPSIDE: scenarioShape.default({ callMultiplier: 0.9, distributionMultiplier: 1.2, distributionDelayDays: 0 }),
});

/** Hours until an investor request is due, by priority (drives the SLA clock on the service desk). */
export const slaHoursSchema = z.object({
  LOW: z.number().int().min(1).max(720).default(120),
  NORMAL: z.number().int().min(1).max(720).default(48),
  HIGH: z.number().int().min(1).max(720).default(24),
  URGENT: z.number().int().min(1).max(720).default(4),
});
/** Business-day lag between trade date and settlement date, by asset class. */
export const settlementLagSchema = z.object({
  EQUITY: z.number().int().min(0).max(10).default(3),
  FIXED_INCOME: z.number().int().min(0).max(10).default(2),
  PRIVATE_EQUITY: z.number().int().min(0).max(30).default(5),
  PRIVATE_CREDIT: z.number().int().min(0).max(30).default(5),
  REAL_ESTATE: z.number().int().min(0).max(30).default(5),
  CASH: z.number().int().min(0).max(10).default(0),
  OTHER: z.number().int().min(0).max(30).default(2),
});

export const SETTING_DEFINITIONS = {
  'servicedesk.sla': {
    label: 'Service desk SLA (hours)',
    description: 'How long the team has to respond to an investor request, by priority.',
    schema: slaHoursSchema,
    defaults: slaHoursSchema.parse({}),
  },
  'operations.settlementLag': {
    label: 'Settlement lag (business days)',
    description: 'Days between trade date and settlement date, by asset class. Applied when a trade is recorded.',
    schema: settlementLagSchema,
    defaults: settlementLagSchema.parse({}),
  },
  'liquidity.scenarios': {
    label: 'Liquidity scenarios',
    description: 'How the base forecast of calls and distributions is flexed for the downside and upside views of the liquidity horizon.',
    schema: liquidityScenariosSchema,
    defaults: liquidityScenariosSchema.parse({}),
  },
  'fx.presentation': {
    label: 'Presentation FX rates',
    description: 'Indicative USD→currency rates used only to DISPLAY investor values in another currency. Not used in any valuation.',
    schema: z.record(z.string().min(3).max(3), z.number().positive()),
    defaults: PRESENTATION_FX as Record<string, number>,
  },
  'market.hours': {
    label: 'Market hours',
    description: 'Trading window used by the top-bar market status.',
    schema: marketHoursSchema,
    defaults: marketHoursSchema.parse({}),
  },
  'security.sessionMinutes': {
    label: 'Session length (minutes)',
    description: 'How long a sign-in stays valid. Applies to new sign-ins.',
    schema: z.number().int().min(5).max(1440),
    defaults: 480 as number,
  },
  'policy.makerChecker': {
    label: 'Maker-checker policy',
    description: 'Where an independent approver (different from the author) is required. Enforced by the API.',
    schema: makerCheckerSchema,
    defaults: makerCheckerSchema.parse({}),
  },
  'risk.params': {
    label: 'Risk model parameters',
    description: 'Assumptions used by the VaR, liquidity and stress calculations.',
    schema: riskParamsSchema,
    defaults: riskParamsSchema.parse({}),
  },
} as const;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;
export const SETTING_KEYS = Object.keys(SETTING_DEFINITIONS) as SettingKey[];
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTING_DEFINITIONS)[K]['schema']>;
export type MarketHours = z.infer<typeof marketHoursSchema>;
export type MakerCheckerPolicy = z.infer<typeof makerCheckerSchema>;
export type RiskParams = z.infer<typeof riskParamsSchema>;
export type LiquidityScenarios = z.infer<typeof liquidityScenariosSchema>;
export type SlaHours = z.infer<typeof slaHoursSchema>;
export type SettlementLag = z.infer<typeof settlementLagSchema>;

/** Settings every signed-in user may read (the shell needs them). */
export const PUBLIC_SETTING_KEYS: SettingKey[] = ['fx.presentation', 'market.hours'];

/** Evaluate "is the market open now" for a MarketHours config (pure; used by shell and API). */
export function isMarketOpen(h: MarketHours, now: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: h.timezone, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const minutes = (Number(get('hour')) % 24) * 60 + Number(get('minute'));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return h.weekdays.includes(wd) && minutes >= h.openMinutes && minutes < h.closeMinutes;
}
