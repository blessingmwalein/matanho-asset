import { z } from 'zod';
import { CURRENCIES, PORTFOLIO_TYPES, type AssetClass, type LimitMetric } from '../enums';

/**
 * Controlled portfolio setup (the five-step "Create portfolio" form, cloned from the V1 reference screens in docs/reference/ui).
 * The API stores the sections in PortfolioSetup (JSON) and opens one PortfolioActivationGate per gate.
 * A portfolio created this way has status SETUP (non-tradable) until every gate is approved and it is activated.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');
const pct = (label: string, max = 100) => z.number({ error: `${label} is required` }).min(0, `${label} cannot be negative`).max(max, `${label} cannot exceed ${max}`);

// ── option lists (labels are the reference-screen wording) ──────────────────
export const BENCHMARK_SOURCES = ['Licensed market feed', 'Exchange index', 'Custom composite', 'Manual entry'] as const;
export const RISK_PROFILES = ['Conservative', 'Balanced', 'Growth', 'Aggressive'] as const;
export const LIQUIDITY_REQUIREMENTS = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Annual'] as const;
export const REPORTING_FREQUENCIES = ['Weekly', 'Monthly', 'Quarterly'] as const;

export const PERMITTED_ASSET_CLASSES = [
  { key: 'ZSE_EQUITY', label: 'ZSE listed equity' },
  { key: 'VFEX_EQUITY', label: 'VFEX listed equity' },
  { key: 'GOVERNMENT_BONDS', label: 'Government bonds' },
  { key: 'MONEY_MARKET', label: 'Money market' },
  { key: 'CORPORATE_DEBT', label: 'Corporate debt' },
  { key: 'PRIVATE_EQUITY', label: 'Private equity' },
  { key: 'PROPERTY_REIT', label: 'Property / REIT' },
  { key: 'OFFSHORE', label: 'Offshore securities' },
  { key: 'DERIVATIVES_HEDGING', label: 'Derivatives for hedging' },
] as const;
export const PERMITTED_ASSET_CLASS_KEYS = PERMITTED_ASSET_CLASSES.map((a) => a.key) as [string, ...string[]];
export const DEFAULT_PERMITTED_ASSET_CLASSES = ['ZSE_EQUITY', 'VFEX_EQUITY', 'GOVERNMENT_BONDS', 'MONEY_MARKET', 'CORPORATE_DEBT'];

export const PERMISSION_STANCES = ['NOT_PERMITTED', 'PERMITTED'] as const;
export const DERIVATIVES_STANCES = ['NOT_PERMITTED', 'HEDGING_ONLY', 'PERMITTED'] as const;
export const STANCE_LABELS: Record<string, string> = { NOT_PERMITTED: 'Not permitted', PERMITTED: 'Permitted', HEDGING_ONLY: 'Hedging only' };

export const SETTLEMENT_CYCLES = ['T+0', 'T+1', 'T+2', 'T+3'] as const;
export const VALUATION_FREQUENCIES = ['Daily', 'Weekly', 'Monthly'] as const;
export const PRICING_HIERARCHIES = ['Exchange → broker → approved override', 'Exchange → approved override', 'Broker → approved override'] as const;

// ── the five sections ───────────────────────────────────────────────────────
export const setupIdentitySchema = z.object({
  /** "Legal vehicle / client": the investor that owns the portfolio. */
  investorId: z.string().min(1, 'Select the client'),
  name: z.string().trim().min(2, 'Portfolio name is required'),
  code: z
    .string()
    .trim()
    .min(3, 'Portfolio code is required')
    .max(24)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Use letters, digits, dot, dash or underscore')
    .transform((s) => s.toUpperCase()),
  type: z.enum(PORTFOLIO_TYPES).default('SEGREGATED_MANDATE'),
  baseCurrency: z.enum(CURRENCIES).default('USD'),
  inceptionDate: isoDate,
  managerId: z.string().min(1, 'Select the accountable portfolio manager'),
  investmentTeam: z.string().trim().max(80).optional(),
  accountingEntity: z.string().trim().max(120).optional(),
});

export const setupMandateSchema = z.object({
  objective: z.string().trim().min(5, 'Describe the investment objective'),
  benchmark: z.string().trim().min(2, 'Approved benchmark is required'),
  benchmarkSource: z.enum(BENCHMARK_SOURCES).default('Licensed market feed'),
  riskProfile: z.enum(RISK_PROFILES).default('Balanced'),
  liquidityRequirement: z.enum(LIQUIDITY_REQUIREMENTS).default('Quarterly'),
  targetCashPct: pct('Target cash %').default(8),
  reportingFrequency: z.enum(REPORTING_FREQUENCIES).default('Monthly'),
  permittedAssetClasses: z.array(z.enum(PERMITTED_ASSET_CLASS_KEYS)).min(1, 'Permit at least one asset class').default(DEFAULT_PERMITTED_ASSET_CLASSES),
});

export const setupRiskControlsSchema = z
  .object({
    singleIssuerMaxPct: pct('Single issuer maximum').default(10),
    equityMinPct: pct('Equity minimum').default(30),
    equityMaxPct: pct('Equity maximum').default(65),
    privateAssetsMaxPct: pct('Private assets maximum').default(20),
    fxExposureMaxPct: pct('Foreign currency exposure maximum').default(40),
    trackingErrorMaxPct: pct('Tracking error maximum').default(6),
    monthlyTurnoverMaxPct: pct('Monthly turnover maximum').default(15),
    drawdownWarningPct: pct('Drawdown warning').default(10),
    minLiquidityCover: z.number().min(0).max(100).default(1.25),
    leverage: z.enum(PERMISSION_STANCES).default('NOT_PERMITTED'),
    shortSelling: z.enum(PERMISSION_STANCES).default('NOT_PERMITTED'),
    derivatives: z.enum(DERIVATIVES_STANCES).default('HEDGING_ONLY'),
  })
  .refine((v) => v.equityMinPct <= v.equityMaxPct, { path: ['equityMinPct'], message: 'Equity minimum cannot exceed the maximum' });

export const setupOperationsSchema = z.object({
  primaryCustodian: z.string().trim().min(2, 'Primary custodian is required'),
  /** Free text list separated by ";" as on the reference form. */
  approvedBrokers: z.string().trim().max(300).optional(),
  settlementCycle: z.enum(SETTLEMENT_CYCLES).default('T+3'),
  primaryCashAccount: z.string().trim().min(2, 'Primary cash account is required'),
  iborBookCode: z.string().trim().max(40).optional(),
  aborGlCode: z.string().trim().max(40).optional(),
  valuationFrequency: z.enum(VALUATION_FREQUENCIES).default('Daily'),
  valuationCutoff: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').default('16:30'),
  pricingHierarchy: z.enum(PRICING_HIERARCHIES).default('Exchange → broker → approved override'),
  managementFeePct: pct('Management fee', 10).default(1),
  performanceFeePct: pct('Performance fee', 50).default(0),
  feeBasis: z.string().trim().max(80).default('NAV · monthly accrual'),
});

export const setupGovernanceSchema = z.object({
  mandateReference: z.string().trim().min(3, 'Mandate / IPS reference is required'),
  mandateEffectiveDate: isoDate.optional(),
  /** Role (Role.key) designated to approve each gate; empty = any holder of `portfolios.approve` other than the creator. */
  riskApproverRoleKey: z.string().trim().optional(),
  operationsApproverRoleKey: z.string().trim().optional(),
  accountingApproverRoleKey: z.string().trim().optional(),
  activationAuthorityRoleKey: z.string().trim().optional(),
  setupNote: z.string().trim().max(2000).optional(),
});

/** Body of POST /portfolios/setup (the evidence file is uploaded separately and linked by id). */
export const createPortfolioSetupSchema = z.object({
  identity: setupIdentitySchema,
  mandate: setupMandateSchema,
  riskControls: setupRiskControlsSchema,
  operations: setupOperationsSchema,
  governance: setupGovernanceSchema,
  evidenceDocumentId: z.string().optional(),
});
export type CreatePortfolioSetupInput = z.infer<typeof createPortfolioSetupSchema>;
export type PortfolioSetupSections = Pick<CreatePortfolioSetupInput, 'mandate' | 'riskControls' | 'operations' | 'governance'>;

export const gateDecisionSchema = z.object({ note: z.string().trim().max(1000).optional() });
export const gateRejectSchema = z.object({ note: z.string().trim().min(3, 'Give a reason').max(1000) });

// ── how each risk control is enforced ───────────────────────────────────────
/** Risk controls that map to a limit metric the engine evaluates today. Approving the RISK gate creates these as ACTIVE portfolio limits. */
export const RISK_CONTROL_ENFORCED = [
  { key: 'singleIssuerMaxPct', label: 'Single issuer maximum', unit: '%', metric: 'SINGLE_ISSUER' },
  { key: 'equityMaxPct', label: 'Equity maximum', unit: '%', metric: 'ASSET_CLASS_MAX', assetClass: 'EQUITY' },
  { key: 'privateAssetsMaxPct', label: 'Private assets maximum', unit: '%', metric: 'ILLIQUID' },
  { key: 'fxExposureMaxPct', label: 'Foreign currency exposure maximum', unit: '%', metric: 'USD_EXPOSURE' },
  { key: 'minLiquidityCover', label: 'Minimum liquidity cover', unit: '×', metric: 'LIQUIDITY_COVER_MIN' },
] as const satisfies ReadonlyArray<{ key: keyof z.infer<typeof setupRiskControlsSchema>; label: string; unit: '%' | '×'; metric: LimitMetric; assetClass?: AssetClass }>;

/** Controls with no limit metric yet: kept on the setup record and listed as "recorded, not yet enforced". */
export const RISK_CONTROL_RECORDED_ONLY = [
  { key: 'equityMinPct', label: 'Equity minimum', unit: '%' },
  { key: 'trackingErrorMaxPct', label: 'Tracking error maximum', unit: '%' },
  { key: 'monthlyTurnoverMaxPct', label: 'Monthly turnover maximum', unit: '%' },
  { key: 'drawdownWarningPct', label: 'Drawdown warning', unit: '%' },
  { key: 'leverage', label: 'Leverage', unit: 'stance' },
  { key: 'shortSelling', label: 'Short selling', unit: 'stance' },
  { key: 'derivatives', label: 'Derivatives', unit: 'stance' },
] as const satisfies ReadonlyArray<{ key: keyof z.infer<typeof setupRiskControlsSchema>; label: string; unit: '%' | 'stance' }>;

/** Numeric risk fields: the form requires each one to be filled (a blank would otherwise silently take its default). */
export const RISK_NUMBER_KEYS = ['singleIssuerMaxPct', 'equityMinPct', 'equityMaxPct', 'privateAssetsMaxPct', 'fxExposureMaxPct', 'trackingErrorMaxPct', 'monthlyTurnoverMaxPct', 'drawdownWarningPct', 'minLiquidityCover'] as const;

// ── readiness (the right-hand "Activation readiness" panel) ─────────────────
export const SETUP_SECTIONS = [
  { key: 'identity', label: 'Identity', hint: 'Name, code and accountable manager' },
  { key: 'mandate', label: 'Mandate', hint: 'Objective and benchmark' },
  { key: 'riskControls', label: 'Risk controls', hint: 'Hard limits captured' },
  { key: 'operations', label: 'Operations', hint: 'Custody and cash mapping' },
  { key: 'governance', label: 'Governance', hint: 'Mandate reference and approvals' },
] as const;
export type SetupSectionKey = (typeof SETUP_SECTIONS)[number]['key'];

/** Loose shape the form holds while the user is still typing (nothing validated yet). */
export type SetupDraft = {
  identity?: Partial<Record<string, unknown>>;
  mandate?: Partial<Record<string, unknown>>;
  riskControls?: Partial<Record<string, unknown>>;
  operations?: Partial<Record<string, unknown>>;
  governance?: Partial<Record<string, unknown>>;
};

const filled = (v: unknown) => (typeof v === 'string' ? v.trim().length > 0 : v !== undefined && v !== null);
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Ready / Open per section, from the same required fields the schemas enforce. Pure: used by the form and the API. */
export function computeSetupReadiness(d: SetupDraft): Record<SetupSectionKey, 'READY' | 'OPEN'> {
  const id = d.identity ?? {};
  const m = d.mandate ?? {};
  const r = d.riskControls ?? {};
  const o = d.operations ?? {};
  const g = d.governance ?? {};
  return {
    identity: filled(id.name) && filled(id.code) && filled(id.managerId) && filled(id.investorId) ? 'READY' : 'OPEN',
    mandate: filled(m.objective) && filled(m.benchmark) ? 'READY' : 'OPEN',
    riskControls: RISK_NUMBER_KEYS.every((k) => isNum(r[k])) && setupRiskControlsSchema.safeParse(r).success ? 'READY' : 'OPEN',
    operations: filled(o.primaryCustodian) && filled(o.primaryCashAccount) ? 'READY' : 'OPEN',
    governance: filled(g.mandateReference) ? 'READY' : 'OPEN',
  };
}
