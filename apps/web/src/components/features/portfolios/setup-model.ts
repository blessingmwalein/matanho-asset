import {
  BENCHMARK_SOURCES,
  CURRENCIES,
  DEFAULT_PERMITTED_ASSET_CLASSES,
  DERIVATIVES_STANCES,
  LIQUIDITY_REQUIREMENTS,
  PERMISSION_STANCES,
  PERMITTED_ASSET_CLASS_KEYS,
  PORTFOLIO_TYPES,
  PRICING_HIERARCHIES,
  REPORTING_FREQUENCIES,
  RISK_PROFILES,
  SETTLEMENT_CYCLES,
  VALUATION_FREQUENCIES,
  createPortfolioSetupSchema,
  setupGovernanceSchema,
  setupIdentitySchema,
  setupMandateSchema,
  setupOperationsSchema,
  setupRiskControlsSchema,
  type CreatePortfolioSetupInput,
  type SetupSectionKey,
} from '@nexus/shared';

/**
 * Form model of the five-step "Create portfolio" wizard (clone of docs/reference/ui/portfolio-create-*.png).
 * The form holds loose values while the user types (numbers may be blank, strings may be empty); validation reuses the shared
 * section schemas, so the browser and the API refuse the same things.
 */

export type StepKey = SetupSectionKey;

export const STEPS: ReadonlyArray<{ key: StepKey; no: string; label: string }> = [
  { key: 'identity', no: '01', label: 'Identity' },
  { key: 'mandate', no: '02', label: 'Mandate' },
  { key: 'riskControls', no: '03', label: 'Risk & dealing' },
  { key: 'operations', no: '04', label: 'Operations' },
  { key: 'governance', no: '05', label: 'Governance' },
];

type Num = number | undefined;

export interface WizardValues {
  identity: { investorId: string; name: string; code: string; type: string; baseCurrency: string; inceptionDate: string; managerId: string | undefined; investmentTeam: string; accountingEntity: string };
  mandate: { objective: string; benchmark: string; benchmarkSource: string; riskProfile: string; liquidityRequirement: string; targetCashPct: Num; reportingFrequency: string; permittedAssetClasses: string[] };
  riskControls: {
    singleIssuerMaxPct: Num;
    equityMinPct: Num;
    equityMaxPct: Num;
    privateAssetsMaxPct: Num;
    fxExposureMaxPct: Num;
    trackingErrorMaxPct: Num;
    monthlyTurnoverMaxPct: Num;
    drawdownWarningPct: Num;
    minLiquidityCover: Num;
    leverage: string;
    shortSelling: string;
    derivatives: string;
  };
  operations: {
    primaryCustodian: string;
    approvedBrokers: string;
    settlementCycle: string;
    primaryCashAccount: string;
    iborBookCode: string;
    aborGlCode: string;
    valuationFrequency: string;
    valuationCutoff: string;
    pricingHierarchy: string;
    managementFeePct: Num;
    performanceFeePct: Num;
    feeBasis: string;
  };
  governance: {
    mandateReference: string;
    mandateEffectiveDate: string;
    /** undefined = not chosen yet (the form pre-selects the default role once the role list has loaded); '' = any authorised approver */
    riskApproverRoleKey: string | undefined;
    operationsApproverRoleKey: string | undefined;
    accountingApproverRoleKey: string | undefined;
    activationAuthorityRoleKey: string | undefined;
    setupNote: string;
  };
}

/** Local calendar date as YYYY-MM-DD (the date input's format). */
export const localToday = () => new Date().toLocaleDateString('en-CA');

/** Defaults exactly as on the reference screens. */
export function defaultValues(investorId?: string): WizardValues {
  const today = localToday();
  return {
    identity: { investorId: investorId ?? '', name: '', code: '', type: 'SEGREGATED_MANDATE', baseCurrency: 'USD', inceptionDate: today, managerId: undefined, investmentTeam: 'Public Markets', accountingEntity: '' },
    mandate: { objective: '', benchmark: '', benchmarkSource: 'Licensed market feed', riskProfile: 'Balanced', liquidityRequirement: 'Quarterly', targetCashPct: 8, reportingFrequency: 'Monthly', permittedAssetClasses: [...DEFAULT_PERMITTED_ASSET_CLASSES] },
    riskControls: {
      singleIssuerMaxPct: 10,
      equityMinPct: 30,
      equityMaxPct: 65,
      privateAssetsMaxPct: 20,
      fxExposureMaxPct: 40,
      trackingErrorMaxPct: 6,
      monthlyTurnoverMaxPct: 15,
      drawdownWarningPct: 10,
      minLiquidityCover: 1.25,
      leverage: 'NOT_PERMITTED',
      shortSelling: 'NOT_PERMITTED',
      derivatives: 'HEDGING_ONLY',
    },
    operations: {
      primaryCustodian: '',
      approvedBrokers: 'ABC Securities; Morgan & Co',
      settlementCycle: 'T+3',
      primaryCashAccount: '',
      iborBookCode: '',
      aborGlCode: '',
      valuationFrequency: 'Daily',
      valuationCutoff: '16:30',
      pricingHierarchy: 'Exchange → broker → approved override',
      managementFeePct: 1,
      performanceFeePct: 0,
      feeBasis: 'NAV · monthly accrual',
    },
    governance: { mandateReference: '', mandateEffectiveDate: today, riskApproverRoleKey: undefined, operationsApproverRoleKey: undefined, accountingApproverRoleKey: undefined, activationAuthorityRoleKey: undefined, setupNote: '' },
  };
}

// ── validation ──────────────────────────────────────────────────────────────
const SECTION_SCHEMAS = {
  identity: setupIdentitySchema,
  mandate: setupMandateSchema,
  riskControls: setupRiskControlsSchema,
  operations: setupOperationsSchema,
  governance: setupGovernanceSchema,
} as const;

/** A blank number would silently take the schema default on the server, so every numeric field must be filled in the form. */
const REQUIRED_NUMBERS: Record<StepKey, Record<string, string>> = {
  identity: {},
  mandate: { targetCashPct: 'Target cash %' },
  riskControls: {
    singleIssuerMaxPct: 'Single issuer maximum',
    equityMinPct: 'Equity minimum',
    equityMaxPct: 'Equity maximum',
    privateAssetsMaxPct: 'Private assets maximum',
    fxExposureMaxPct: 'Foreign currency exposure maximum',
    trackingErrorMaxPct: 'Tracking error maximum',
    monthlyTurnoverMaxPct: 'Monthly turnover maximum',
    drawdownWarningPct: 'Drawdown warning',
    minLiquidityCover: 'Minimum liquidity cover',
  },
  operations: { managementFeePct: 'Management fee', performanceFeePct: 'Performance fee' },
  governance: {},
};

/** Empty optional strings are "not given" for the schemas (a blank date would fail the date pattern). */
function normalise(key: StepKey, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  if (key === 'identity') {
    if (!out.investmentTeam) delete out.investmentTeam;
    if (!out.accountingEntity) delete out.accountingEntity;
  }
  if (key === 'operations') {
    for (const f of ['approvedBrokers', 'iborBookCode', 'aborGlCode']) if (!out[f]) delete out[f];
  }
  if (key === 'governance') {
    for (const f of ['mandateEffectiveDate', 'riskApproverRoleKey', 'operationsApproverRoleKey', 'accountingApproverRoleKey', 'activationAuthorityRoleKey', 'setupNote']) if (!out[f]) delete out[f];
  }
  return out;
}

/** Field errors of one section, keyed by the field name inside the section (`name`, `equityMinPct`, …). */
export function validateSection(key: StepKey, v: WizardValues): Record<string, string> {
  const data = v[key] as unknown as Record<string, unknown>;
  const errors: Record<string, string> = {};
  for (const [field, label] of Object.entries(REQUIRED_NUMBERS[key])) {
    const n = data[field];
    if (typeof n !== 'number' || !Number.isFinite(n)) errors[field] = `${label} is required`;
  }
  const res = SECTION_SCHEMAS[key].safeParse(normalise(key, data));
  if (!res.success) {
    for (const issue of res.error.issues) {
      const f = issue.path.join('.');
      if (f && !errors[f]) errors[f] = issue.message;
    }
  }
  return errors;
}

export const sectionValid = (key: StepKey, v: WizardValues) => Object.keys(validateSection(key, v)).length === 0;

/** Request body for POST /portfolios/setup (validated and transformed with the very schema the API uses). */
export function buildBody(v: WizardValues): { ok: true; body: CreatePortfolioSetupInput } | { ok: false; errors: Record<string, string> } {
  const candidate = {
    identity: normalise('identity', v.identity as unknown as Record<string, unknown>),
    mandate: normalise('mandate', v.mandate as unknown as Record<string, unknown>),
    riskControls: normalise('riskControls', v.riskControls as unknown as Record<string, unknown>),
    operations: normalise('operations', v.operations as unknown as Record<string, unknown>),
    governance: normalise('governance', v.governance as unknown as Record<string, unknown>),
  };
  const res = createPortfolioSetupSchema.safeParse(candidate);
  if (res.success) return { ok: true, body: res.data };
  const errors: Record<string, string> = {};
  for (const issue of res.error.issues) {
    const f = issue.path.join('.');
    if (f && !errors[f]) errors[f] = issue.message;
  }
  return { ok: false, errors };
}

export const stepOfPath = (path: string): number => {
  const head = path.split('.')[0];
  return Math.max(0, STEPS.findIndex((s) => s.key === head));
};

// ── draft (this browser only; localStorage is never required) ───────────────
const DRAFT_PREFIX = 'nexus.portfolio-setup-draft.v1';
const draftKey = (userId: string | undefined) => `${DRAFT_PREFIX}:${userId ?? 'anon'}`;

export interface StoredDraft {
  values: WizardValues;
  step: number;
  passed: number[];
  savedAt: string;
}

const inList = (list: readonly string[], v: unknown, fallback: string) => (typeof v === 'string' && list.includes(v) ? v : fallback);
const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback: Num): Num => (v === undefined ? undefined : typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const optKey = (v: unknown, fallback: string | undefined) => (typeof v === 'string' ? v : fallback);

/** Rebuild the form from stored JSON field by field: unknown keys are dropped and wrong types fall back to the defaults. */
function mergeDraft(base: WizardValues, raw: unknown): WizardValues {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const id = r.identity ?? {};
  const m = r.mandate ?? {};
  const k = r.riskControls ?? {};
  const o = r.operations ?? {};
  const g = r.governance ?? {};
  const b = base;
  return {
    identity: {
      investorId: str(id.investorId, b.identity.investorId),
      name: str(id.name, b.identity.name),
      code: str(id.code, b.identity.code),
      type: inList(PORTFOLIO_TYPES, id.type, b.identity.type),
      baseCurrency: inList(CURRENCIES, id.baseCurrency, b.identity.baseCurrency),
      inceptionDate: str(id.inceptionDate, b.identity.inceptionDate),
      managerId: optKey(id.managerId, b.identity.managerId),
      investmentTeam: str(id.investmentTeam, b.identity.investmentTeam),
      accountingEntity: str(id.accountingEntity, b.identity.accountingEntity),
    },
    mandate: {
      objective: str(m.objective, b.mandate.objective),
      benchmark: str(m.benchmark, b.mandate.benchmark),
      benchmarkSource: inList(BENCHMARK_SOURCES, m.benchmarkSource, b.mandate.benchmarkSource),
      riskProfile: inList(RISK_PROFILES, m.riskProfile, b.mandate.riskProfile),
      liquidityRequirement: inList(LIQUIDITY_REQUIREMENTS, m.liquidityRequirement, b.mandate.liquidityRequirement),
      targetCashPct: num(m.targetCashPct, b.mandate.targetCashPct),
      reportingFrequency: inList(REPORTING_FREQUENCIES, m.reportingFrequency, b.mandate.reportingFrequency),
      permittedAssetClasses: Array.isArray(m.permittedAssetClasses) ? m.permittedAssetClasses.filter((x): x is string => typeof x === 'string' && (PERMITTED_ASSET_CLASS_KEYS as readonly string[]).includes(x)) : b.mandate.permittedAssetClasses,
    },
    riskControls: {
      singleIssuerMaxPct: num(k.singleIssuerMaxPct, b.riskControls.singleIssuerMaxPct),
      equityMinPct: num(k.equityMinPct, b.riskControls.equityMinPct),
      equityMaxPct: num(k.equityMaxPct, b.riskControls.equityMaxPct),
      privateAssetsMaxPct: num(k.privateAssetsMaxPct, b.riskControls.privateAssetsMaxPct),
      fxExposureMaxPct: num(k.fxExposureMaxPct, b.riskControls.fxExposureMaxPct),
      trackingErrorMaxPct: num(k.trackingErrorMaxPct, b.riskControls.trackingErrorMaxPct),
      monthlyTurnoverMaxPct: num(k.monthlyTurnoverMaxPct, b.riskControls.monthlyTurnoverMaxPct),
      drawdownWarningPct: num(k.drawdownWarningPct, b.riskControls.drawdownWarningPct),
      minLiquidityCover: num(k.minLiquidityCover, b.riskControls.minLiquidityCover),
      leverage: inList(PERMISSION_STANCES, k.leverage, b.riskControls.leverage),
      shortSelling: inList(PERMISSION_STANCES, k.shortSelling, b.riskControls.shortSelling),
      derivatives: inList(DERIVATIVES_STANCES, k.derivatives, b.riskControls.derivatives),
    },
    operations: {
      primaryCustodian: str(o.primaryCustodian, b.operations.primaryCustodian),
      approvedBrokers: str(o.approvedBrokers, b.operations.approvedBrokers),
      settlementCycle: inList(SETTLEMENT_CYCLES, o.settlementCycle, b.operations.settlementCycle),
      primaryCashAccount: str(o.primaryCashAccount, b.operations.primaryCashAccount),
      iborBookCode: str(o.iborBookCode, b.operations.iborBookCode),
      aborGlCode: str(o.aborGlCode, b.operations.aborGlCode),
      valuationFrequency: inList(VALUATION_FREQUENCIES, o.valuationFrequency, b.operations.valuationFrequency),
      valuationCutoff: str(o.valuationCutoff, b.operations.valuationCutoff),
      pricingHierarchy: inList(PRICING_HIERARCHIES, o.pricingHierarchy, b.operations.pricingHierarchy),
      managementFeePct: num(o.managementFeePct, b.operations.managementFeePct),
      performanceFeePct: num(o.performanceFeePct, b.operations.performanceFeePct),
      feeBasis: str(o.feeBasis, b.operations.feeBasis),
    },
    governance: {
      mandateReference: str(g.mandateReference, b.governance.mandateReference),
      mandateEffectiveDate: str(g.mandateEffectiveDate, b.governance.mandateEffectiveDate),
      riskApproverRoleKey: optKey(g.riskApproverRoleKey, b.governance.riskApproverRoleKey),
      operationsApproverRoleKey: optKey(g.operationsApproverRoleKey, b.governance.operationsApproverRoleKey),
      accountingApproverRoleKey: optKey(g.accountingApproverRoleKey, b.governance.accountingApproverRoleKey),
      activationAuthorityRoleKey: optKey(g.activationAuthorityRoleKey, b.governance.activationAuthorityRoleKey),
      setupNote: str(g.setupNote, b.governance.setupNote),
    },
  };
}

export function loadDraft(userId: string | undefined, base: WizardValues): StoredDraft | null {
  try {
    const raw = window.localStorage.getItem(draftKey(userId));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<StoredDraft>;
    if (!p || typeof p !== 'object') return null;
    return {
      values: mergeDraft(base, p.values),
      step: typeof p.step === 'number' && p.step >= 0 && p.step < STEPS.length ? Math.floor(p.step) : 0,
      passed: Array.isArray(p.passed) ? p.passed.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < STEPS.length) : [],
      savedAt: typeof p.savedAt === 'string' ? p.savedAt : '',
    };
  } catch {
    return null;
  }
}

export function saveDraft(userId: string | undefined, draft: Omit<StoredDraft, 'savedAt'>): boolean {
  try {
    window.localStorage.setItem(draftKey(userId), JSON.stringify({ ...draft, savedAt: new Date().toISOString() }));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(userId: string | undefined) {
  try {
    window.localStorage.removeItem(draftKey(userId));
  } catch {
    /* storage unavailable: nothing to clear */
  }
}
