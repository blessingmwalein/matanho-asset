import { z } from 'zod';
import type { NavPolicy } from './settings';

/**
 * NAV & Valuation. Reference screen: docs/reference/ui/v1-live/desktop-20-valuation.png. Rules: docs/WAVE3.md.
 *
 * One NAV run = one calculation of the NAV of one portfolio at one valuation date. Every calculation and every correction is a new
 * VERSION (ref NAV-2026-08-31.4). A run freezes its inputs (positions with price source and date, ledger cash, accruals, units) and
 * fingerprints them (`inputsHash`); any change to those inputs afterwards invalidates the run (NAV-004). A run is prepared by a maker
 * (`nav.manage`) and released by a different checker (`nav.approve`); releasing writes the OFFICIAL `PortfolioValuation` point of that
 * date, which performance, statements and the investor portal read (cross-cutting disconnect 2, defect C14).
 * Money in API payloads is a decimal string (as everywhere else); never do arithmetic on the display value. Dates are YYYY-MM-DD,
 * instants are ISO date-times. Every figure of a run is in the portfolio base currency.
 *
 * Route response shapes (all under /nav; `Paged<T>` = `{ data: T[], meta: { page, pageSize, total, totalPages } }`):
 *   GET portfolios                                              NavPortfolioOption[]          (ACTIVE portfolios: the fund selector)
 *   GET workbench?portfolioId&valuationDate                     NavWorkbench                  (the screen: the current run of the pair, or null)
 *   GET runs?portfolioId&status&mode&from&to&q&page&pageSize    Paged<NavRunSummary>          (status = comma list of NAV_RUN_STATUSES, BLOCKED is derived)
 *   GET runs/:id                                                NavRunView                    (checks the live inputs and invalidates a drifted run)
 *   GET runs/:id/evidence/:key                                  NavEvidencePreview            (key = NAV_SOURCE_KEYS)
 *   GET runs/:id/pack                                           NavPackPreview                (Preview NAV pack)
 *   POST runs                                                   NavRunView                    (calculate / Recalculate: body calculateNavSchema; new version)
 *   POST runs/:id/submit | return | release | correct          NavRunView                    (bodies: submitNavRunSchema, returnNavRunSchema, releaseNavRunSchema, correctNavRunSchema)
 *   POST runs/:id/exceptions/:exceptionId/resolve               NavRunView                    (resolveNavExceptionSchema)
 *   POST runs/:id/overrides                                     NavOverrideView               (requestPriceOverrideSchema; PENDING)
 *   GET overrides?portfolioId&runId&status&page&pageSize        Paged<NavOverrideView>        POST overrides/:id/approve | reject   NavOverrideView
 *   GET fee-policies?portfolioId&status&page&pageSize           Paged<NavFeePolicyView>       POST fee-policies  NavFeePolicyView (draftFeePolicySchema)
 *   POST fee-policies/:id/approve | reject                      NavFeePolicyView
 *   GET units?portfolioId                                       NavUnitsOverview              GET unit-events?portfolioId&runId&status&page&pageSize  Paged<NavUnitEventView>
 *   GET restatements?portfolioId&page&pageSize                  Paged<NavRestatementView>     GET summary  NavSummary
 * Errors: 400 validation (`errors` by field), 403 permission or maker-is-checker, 404 unknown id, 409 wrong state, 422 business rule (`errors` by field).
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');
const optionalNote = (max = 1000) => z.string().trim().max(max).optional();

export type NavTone = 'neutral' | 'blue' | 'amber' | 'green' | 'red';

/** The calculation rule version stored on every run (`NavRun.calcVersion`) and shown as "Controlled version". */
export const NAV_CALC_VERSION = 'NAV-CALC-v1';
/** Cut-offs and valuation dates follow Africa/Harare (CAT, UTC+2, no daylight saving). */
export const NAV_TIMEZONE = 'Africa/Harare';
export const NAV_ZONE_LABEL = 'CAT';
/** Fee accrual day-count: actual days over 365. */
export const NAV_DAY_COUNT_DAYS = 365;
/** Money is rounded half up to cents, units and per-unit values half up to six decimals. */
export const NAV_MONEY_DP = 2;
export const NAV_UNIT_DP = 6;

/** The golden fixture of the V1 UAT pack (NAV-001, journeys J02 and J08). The calculation must reproduce it exactly. */
export const NAV_GOLDEN_FIXTURE = {
  /** Opening NAV 110,000 = cash 100,000 + 1,000 shares at 10. Buy 100 at 10 plus a fee of 10 leaves cash 98,990 and 1,100 shares. */
  previousNav: '110000.00',
  securities: { quantity: '1100', price: '12', value: '13200.00' },
  cashValue: '98990.00',
  grossAssets: '112190.00',
  accruedFees: '100.00',
  nav: '112090.00',
  unitsOutstanding: '100000.000000',
  navPerUnit: '1.120900',
  /** Bridge: 110,000.00 + market movement 2,190.00 (1,100 x 12 less the 10 trading fee, on the shares) + flows 0.00 - fees and accruals 100.00 = 112,090.00. */
  marketMovement: '2190.00',
  netFlows: '0.00',
  feesAndAccruals: '-100.00',
  /** Return of the day, 112,090 / 110,000 - 1 = 1.90% (not the 2.00% of the simple sum of holdings, 112,200). */
  returnPct: '1.90',
} as const;

// ── enums, labels, tones ────────────────────────────────────────────────────
/** Statuses stored on a run. */
export const NAV_RUN_STORED_STATUSES = ['DRAFT', 'IN_REVIEW', 'RELEASED', 'SUPERSEDED', 'INVALIDATED'] as const;
export type NavRunStoredStatus = (typeof NAV_RUN_STORED_STATUSES)[number];
/**
 * Statuses a client sees. BLOCKED is DERIVED, never stored: a DRAFT or IN_REVIEW run with at least one OPEN MATERIAL exception.
 * (Every other blocker, an unreconciled cash account, a missing fee policy, a price below the coverage minimum, is itself a material exception.)
 */
export const NAV_RUN_STATUSES = ['DRAFT', 'IN_REVIEW', 'BLOCKED', 'RELEASED', 'SUPERSEDED', 'INVALIDATED'] as const;
export type NavRunStatus = (typeof NAV_RUN_STATUSES)[number];
export const NAV_RUN_STATUS_LABELS: Record<NavRunStatus, string> = { DRAFT: 'Draft', IN_REVIEW: 'In review', BLOCKED: 'Blocked', RELEASED: 'Released', SUPERSEDED: 'Superseded', INVALIDATED: 'Invalidated' };
export const NAV_RUN_STATUS_TONES: Record<NavRunStatus, NavTone> = { DRAFT: 'amber', IN_REVIEW: 'blue', BLOCKED: 'red', RELEASED: 'green', SUPERSEDED: 'neutral', INVALIDATED: 'neutral' };

/** LIVE: inputs read from the books at calculation time. CORRECTION: restates a released run from its frozen snapshot (only prices can be corrected). */
export const NAV_RUN_MODES = ['LIVE', 'CORRECTION'] as const;
export type NavRunMode = (typeof NAV_RUN_MODES)[number];

export const NAV_EXCEPTION_TYPES = ['STALE_PRICE', 'MISSING_PRICE', 'PRIVATE_VALUATION_DIFFERENCE', 'CASH_NOT_RECONCILED', 'FEE_POLICY_NOT_APPROVED', 'NEGATIVE_NAV', 'UNITS_NOT_POSITIVE', 'FX_RATE_MISSING'] as const;
export type NavExceptionType = (typeof NAV_EXCEPTION_TYPES)[number];
export const NAV_EXCEPTION_TYPE_LABELS: Record<NavExceptionType, string> = {
  STALE_PRICE: 'Stale price',
  MISSING_PRICE: 'Missing price',
  PRIVATE_VALUATION_DIFFERENCE: 'Private valuation difference',
  CASH_NOT_RECONCILED: 'Cash not reconciled',
  FEE_POLICY_NOT_APPROVED: 'Fee policy not approved',
  NEGATIVE_NAV: 'Negative NAV',
  UNITS_NOT_POSITIVE: 'Units not positive',
  FX_RATE_MISSING: 'FX rate missing',
};
/**
 * How each exception type is cleared, and its severity. STALE_PRICE and MISSING_PRICE are always MATERIAL (NAV-002).
 * `note`: the maker may resolve it with a note and an evidence reference (RESOLVED). `override`: an approved price override clears it (OVERRIDDEN).
 * When neither applies the source must be fixed and the run recalculated (the exception then does not appear on the new version).
 * PRIVATE_VALUATION_DIFFERENCE is MATERIAL above `privateValuationTolerancePct` of the policy and is not raised below it.
 */
export const NAV_EXCEPTION_RULES: Record<NavExceptionType, { severity: NavExceptionSeverity; note: boolean; override: boolean; clears: string }> = {
  STALE_PRICE: { severity: 'MATERIAL', note: true, override: true, clears: 'Import a current price and recalculate, approve a price override, or accept the last price with evidence.' },
  MISSING_PRICE: { severity: 'MATERIAL', note: false, override: true, clears: 'Import a price and recalculate, or approve a price override. A note alone cannot value a position.' },
  PRIVATE_VALUATION_DIFFERENCE: { severity: 'MATERIAL', note: true, override: true, clears: 'Document the evidence for the new valuation, or approve a price override.' },
  CASH_NOT_RECONCILED: { severity: 'MATERIAL', note: false, override: false, clears: 'Correct the cash ledger or the portfolio cash holding, then recalculate.' },
  FEE_POLICY_NOT_APPROVED: { severity: 'MATERIAL', note: false, override: false, clears: 'Approve a fee policy for the portfolio (a different user from the maker), then recalculate.' },
  NEGATIVE_NAV: { severity: 'MATERIAL', note: false, override: false, clears: 'Find the cause in the inputs (positions, cash, fees), fix the source, then recalculate.' },
  UNITS_NOT_POSITIVE: { severity: 'MATERIAL', note: false, override: false, clears: 'Check the unit register and the subscriptions and redemptions of the period, then recalculate.' },
  FX_RATE_MISSING: { severity: 'MATERIAL', note: false, override: false, clears: 'A position is held in a currency other than the portfolio base and no official FX rate source exists yet.' },
};

export const NAV_EXCEPTION_SEVERITIES = ['MATERIAL', 'WARN'] as const;
export type NavExceptionSeverity = (typeof NAV_EXCEPTION_SEVERITIES)[number];
export const NAV_EXCEPTION_SEVERITY_LABELS: Record<NavExceptionSeverity, string> = { MATERIAL: 'Material', WARN: 'Warning' };
export const NAV_EXCEPTION_SEVERITY_TONES: Record<NavExceptionSeverity, NavTone> = { MATERIAL: 'red', WARN: 'amber' };

export const NAV_EXCEPTION_STATUSES = ['OPEN', 'RESOLVED', 'OVERRIDDEN'] as const;
export type NavExceptionStatus = (typeof NAV_EXCEPTION_STATUSES)[number];
export const NAV_EXCEPTION_STATUS_LABELS: Record<NavExceptionStatus, string> = { OPEN: 'Open', RESOLVED: 'Resolved', OVERRIDDEN: 'Overridden' };
export const NAV_EXCEPTION_STATUS_TONES: Record<NavExceptionStatus, NavTone> = { OPEN: 'red', RESOLVED: 'green', OVERRIDDEN: 'blue' };

export const NAV_OVERRIDE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type NavOverrideStatus = (typeof NAV_OVERRIDE_STATUSES)[number];
export const NAV_OVERRIDE_STATUS_LABELS: Record<NavOverrideStatus, string> = { PENDING: 'Pending review', APPROVED: 'Approved', REJECTED: 'Rejected' };
export const NAV_OVERRIDE_STATUS_TONES: Record<NavOverrideStatus, NavTone> = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red' };

export const NAV_FEE_POLICY_STATUSES = ['DRAFT', 'APPROVED', 'REJECTED', 'SUPERSEDED'] as const;
export type NavFeePolicyStatus = (typeof NAV_FEE_POLICY_STATUSES)[number];
export const NAV_FEE_POLICY_STATUS_LABELS: Record<NavFeePolicyStatus, string> = { DRAFT: 'Pending approval', APPROVED: 'Approved', REJECTED: 'Rejected', SUPERSEDED: 'Superseded' };
export const NAV_FEE_POLICY_STATUS_TONES: Record<NavFeePolicyStatus, NavTone> = { DRAFT: 'amber', APPROVED: 'green', REJECTED: 'red', SUPERSEDED: 'neutral' };
/** The only fee basis implemented: the management fee accrues on the prior official NAV. */
export const NAV_FEE_BASES = ['PRIOR_NAV'] as const;
export const NAV_FEE_BASIS_LABELS: Record<(typeof NAV_FEE_BASES)[number], string> = { PRIOR_NAV: 'Prior official NAV · act/365 daily accrual' };
/** Where a policy's percentage came from. */
export const NAV_FEE_POLICY_SOURCES = ['SETUP', 'SETTING_DEFAULT', 'MANUAL'] as const;
export type NavFeePolicySource = (typeof NAV_FEE_POLICY_SOURCES)[number];
export const NAV_FEE_POLICY_SOURCE_LABELS: Record<NavFeePolicySource, string> = { SETUP: 'Portfolio setup (operations)', SETTING_DEFAULT: 'NAV policy default', MANUAL: 'Entered by a maker' };

export const NAV_UNIT_EVENT_KINDS = ['OPENING_ISSUE', 'SUBSCRIPTION', 'REDEMPTION'] as const;
export type NavUnitEventKind = (typeof NAV_UNIT_EVENT_KINDS)[number];
export const NAV_UNIT_EVENT_KIND_LABELS: Record<NavUnitEventKind, string> = { OPENING_ISSUE: 'Opening issue', SUBSCRIPTION: 'Subscription', REDEMPTION: 'Redemption' };
export const NAV_UNIT_EVENT_STATUSES = ['PROPOSED', 'APPLIED', 'VOID'] as const;
export type NavUnitEventStatus = (typeof NAV_UNIT_EVENT_STATUSES)[number];
export const NAV_UNIT_EVENT_STATUS_LABELS: Record<NavUnitEventStatus, string> = { PROPOSED: 'Proposed', APPLIED: 'Applied', VOID: 'Void' };
export const NAV_UNIT_EVENT_STATUS_TONES: Record<NavUnitEventStatus, NavTone> = { PROPOSED: 'amber', APPLIED: 'green', VOID: 'neutral' };

/** State of the price a position is valued at. ACCEPTED = a stale price accepted by a resolved exception (counts as covered). */
export const NAV_PRICE_STATES = ['CURRENT', 'STALE', 'MISSING', 'OVERRIDDEN', 'ACCEPTED'] as const;
export type NavPriceState = (typeof NAV_PRICE_STATES)[number];
export const NAV_PRICE_STATE_LABELS: Record<NavPriceState, string> = { CURRENT: 'Current', STALE: 'Stale', MISSING: 'Missing', OVERRIDDEN: 'Override', ACCEPTED: 'Accepted' };
export const NAV_PRICE_STATE_TONES: Record<NavPriceState, NavTone> = { CURRENT: 'green', STALE: 'amber', MISSING: 'red', OVERRIDDEN: 'blue', ACCEPTED: 'amber' };

/** The four-step flow under the KPI cards. */
export const NAV_FLOW_STEPS = ['INPUTS', 'RESOLVE_EXCEPTIONS', 'MAKER_REVIEW', 'RELEASE'] as const;
export type NavFlowStepKey = (typeof NAV_FLOW_STEPS)[number];
export const NAV_FLOW_STEP_LABELS: Record<NavFlowStepKey, string> = { INPUTS: 'Inputs', RESOLVE_EXCEPTIONS: 'Resolve exception', MAKER_REVIEW: 'Maker review', RELEASE: 'Release' };
export type NavFlowStepState = 'DONE' | 'CURRENT' | 'BLOCKED' | 'TODO';
export const NAV_FLOW_STATE_TONES: Record<NavFlowStepState, NavTone> = { DONE: 'green', CURRENT: 'amber', BLOCKED: 'red', TODO: 'neutral' };

/** Release-control gates. Each is Pass, Warn or Block; a Block on any gate stops the release. */
export const NAV_GATE_KEYS = ['SOURCE_CURRENT', 'CASH_RECONCILED', 'PRICE_COVERAGE', 'FEE_POLICY', 'UNITS', 'BRIDGE', 'EXCEPTIONS', 'CUT_OFF', 'MAKER_REVIEW'] as const;
export type NavGateKey = (typeof NAV_GATE_KEYS)[number];
export const NAV_GATE_LABELS: Record<NavGateKey, { label: string; subtitle: string }> = {
  SOURCE_CURRENT: { label: 'Source evidence current', subtitle: 'Positions, prices, cash, fees and units unchanged since the calculation' },
  CASH_RECONCILED: { label: 'Cash reconciled', subtitle: 'Cash ledger balanced and agrees with the portfolio cash holding' },
  PRICE_COVERAGE: { label: 'Price coverage', subtitle: 'Enough of the position value carries a current price' },
  FEE_POLICY: { label: 'Fee policy approved', subtitle: 'An independently approved fee policy is in force' },
  UNITS: { label: 'Units controlled', subtitle: 'Units outstanding positive, every dealing event linked to a booked flow' },
  BRIDGE: { label: 'NAV bridge foots', subtitle: 'Previous NAV plus movement, flows and fees equals the draft NAV to the cent' },
  EXCEPTIONS: { label: 'Material exceptions', subtitle: 'No open material valuation exception' },
  CUT_OFF: { label: 'Cut-off reached', subtitle: 'The valuation date cut-off has passed' },
  MAKER_REVIEW: { label: 'Maker review complete', subtitle: 'Submitted for independent release by the preparer' },
};
/** Process gates: they never make a run BLOCKED (the derived state), they only stop the release until done. */
export const NAV_PROCESS_GATES: readonly NavGateKey[] = ['CUT_OFF', 'MAKER_REVIEW'];
export const NAV_GATE_STATES = ['PASS', 'WARN', 'BLOCK'] as const;
export type NavGateState = (typeof NAV_GATE_STATES)[number];
export const NAV_GATE_STATE_LABELS: Record<NavGateState, string> = { PASS: 'Pass', WARN: 'Warn', BLOCK: 'Block' };
export const NAV_GATE_STATE_TONES: Record<NavGateState, NavTone> = { PASS: 'green', WARN: 'amber', BLOCK: 'red' };

/** Rows of "Inputs & source evidence", each with a Preview (GET runs/:id/evidence/:key). */
export const NAV_SOURCE_KEYS = ['POSITIONS', 'CASH', 'PRICES', 'FEES', 'UNITS'] as const;
export type NavSourceKey = (typeof NAV_SOURCE_KEYS)[number];
export const NAV_SOURCE_LABELS: Record<NavSourceKey, string> = { POSITIONS: 'IBOR positions', CASH: 'Cash ledger', PRICES: 'Closing prices', FEES: 'Fee policy and accruals', UNITS: 'Unit register' };
export const NAV_SOURCE_STATES = ['CURRENT', 'MATCHED', 'STALE', 'MISSING', 'CHANGED'] as const;
export type NavSourceState = (typeof NAV_SOURCE_STATES)[number];
export const NAV_SOURCE_STATE_LABELS: Record<NavSourceState, string> = { CURRENT: 'Current', MATCHED: 'Matched', STALE: 'Stale', MISSING: 'Missing', CHANGED: 'Changed' };
export const NAV_SOURCE_STATE_TONES: Record<NavSourceState, NavTone> = { CURRENT: 'green', MATCHED: 'green', STALE: 'amber', MISSING: 'red', CHANGED: 'red' };

/** The five lines of the NAV bridge card. */
export const NAV_BRIDGE_LINES = ['PREVIOUS_NAV', 'MARKET_MOVEMENT', 'NET_FLOWS', 'FEES_AND_ACCRUALS', 'DRAFT_NAV'] as const;
export type NavBridgeLineKey = (typeof NAV_BRIDGE_LINES)[number];
export const NAV_BRIDGE_LINE_LABELS: Record<NavBridgeLineKey, string> = { PREVIOUS_NAV: 'Previous NAV', MARKET_MOVEMENT: 'Market movement', NET_FLOWS: 'Net subscriptions / redemptions', FEES_AND_ACCRUALS: 'Fees & accruals', DRAFT_NAV: 'Draft NAV' };

/** Tabs of the /internal/nav screen. */
export const NAV_TABS = ['valuation', 'runs', 'overrides', 'policy', 'corrections'] as const;
export type NavTab = (typeof NAV_TABS)[number];
export const NAV_TAB_LABELS: Record<NavTab, string> = { valuation: 'NAV & Valuation', runs: 'Runs', overrides: 'Price overrides', policy: 'Fee and units policy', corrections: 'Corrections' };

// ── inputs ──────────────────────────────────────────────────────────────────
/** Calculate (or Recalculate) the NAV of a portfolio at a valuation date: creates the next version. A maker action (`nav.manage`). */
export const calculateNavSchema = z.object({
  portfolioId: z.string().min(1, 'Select a fund'),
  valuationDate: isoDate,
  note: optionalNote(500),
});
export type CalculateNavInput = z.infer<typeof calculateNavSchema>;

/** Maker review: the preparer submits a clean run (no open material exception) for independent release. DRAFT to IN_REVIEW. */
export const submitNavRunSchema = z.object({ note: optionalNote() });
/** The checker sends an IN_REVIEW run back to the maker. IN_REVIEW to DRAFT. */
export const returnNavRunSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(1000) });
/** Release: a checker who is neither the preparer nor the submitter publishes the exact frozen calculation. */
export const releaseNavRunSchema = z.object({ note: optionalNote() });
/** Correction after release: creates the next version in CORRECTION mode from the frozen snapshot; the released run is superseded when the correction is released. */
export const correctNavRunSchema = z.object({ reason: z.string().trim().min(10, 'Explain what is being corrected and why').max(1000) });

/** Resolve a (resolvable) exception with a note and an evidence reference. A maker action. */
export const resolveNavExceptionSchema = z.object({
  note: z.string().trim().min(5, 'Explain how it was resolved').max(1000),
  evidenceRef: z.string().trim().min(3, 'Give the supporting evidence reference').max(200),
  /** A document of the vault that holds the evidence, when there is one. */
  evidenceDocumentId: z.string().min(1).optional(),
});
export type ResolveNavExceptionInput = z.infer<typeof resolveNavExceptionSchema>;

/** Ask for a price to be used for ONE run instead of the stored price. Never changes the security master. A maker action. */
export const requestPriceOverrideSchema = z.object({
  securityId: z.string().min(1, 'Select a security'),
  overridePrice: z.number({ error: 'Price is required' }).positive('Price must be greater than zero').max(1_000_000_000),
  reason: z.string().trim().min(5, 'Explain why the stored price is not used').max(500),
  evidenceRef: z.string().trim().min(3, 'Give the supporting evidence reference').max(200),
});
export type RequestPriceOverrideInput = z.infer<typeof requestPriceOverrideSchema>;
export const decidePriceOverrideSchema = z.object({ note: optionalNote() });
export const rejectPriceOverrideSchema = z.object({ note: z.string().trim().min(3, 'Give a reason').max(1000) });

/** Draft a new fee policy version. Update-style optionals have no defaults (Zod 4 trap): the API applies 0 to a missing performance fee. */
export const draftFeePolicySchema = z.object({
  portfolioId: z.string().min(1, 'Select a fund'),
  /** Percent per annum. */
  managementFeePct: z.number({ error: 'Management fee is required' }).min(0, 'Cannot be negative').max(10, 'At most 10% a year'),
  /** Recorded only: the performance fee is not accrued in this wave. */
  performanceFeePct: z.number().min(0).max(50).optional(),
  /** First valuation date the policy applies to; must be after the last released NAV date of the portfolio. */
  effectiveFrom: isoDate,
  note: optionalNote(500),
});
export type DraftFeePolicyInput = z.infer<typeof draftFeePolicySchema>;
export const decideFeePolicySchema = z.object({ note: optionalNote() });
export const rejectFeePolicySchema = z.object({ note: z.string().trim().min(3, 'Give a reason').max(1000) });

// ── the inputs hash (NAV-004) ───────────────────────────────────────────────
/**
 * What the inputs hash covers. A LIVE run stores `inputsHash = sha256(navCanonicalJson(fingerprint))` (hex) at calculation time. The
 * run is DRIFTED when the same function, run over the live data with the same rules, gives a different hash; the API then sets it
 * INVALIDATED with a reason built from the sections that differ (`NAV_FINGERPRINT_SECTIONS`). Checked on every read of a DRAFT or
 * IN_REVIEW run, on submit and on release (409), and eagerly by the hooks (price import, transaction, holdings, fee policy, settings).
 * A CORRECTION run is not compared with the live books (it restates a past date from its snapshot): its fingerprint covers the snapshot,
 * the approved overrides and the policy only. All numbers are fixed-decimal strings (money 2 dp, quantities and prices 6 dp).
 */
export interface NavInputsFingerprint {
  calcVersion: string;
  portfolioId: string;
  valuationDate: string;
  mode: NavRunMode;
  currency: string;
  /** Non-cash holdings, sorted by securityId. */
  holdings: Array<{ securityId: string; quantity: string; status: string }>;
  /** The price each position is valued at, sorted by securityId: the selected stored price, its date and source, and the approved override price when one applies. */
  prices: Array<{ securityId: string; price: string | null; priceDate: string | null; source: string | null; override: string | null }>;
  /** Ledger of the base-currency cash account: book cash, number of POSTED journals and the latest posting time. */
  cash: { accountId: string | null; bookCash: string; postedJournals: number; lastPostedAt: string | null };
  /** COMPLETED CASH_IN, CASH_OUT and FEE transactions of the flow window: count, sums and the latest update time. */
  flows: { count: number; cashIn: string; cashOut: string; fees: string; lastUpdatedAt: string | null };
  /** The fee policy in force (null when none). */
  feePolicy: { id: string | null; version: number | null; managementFeePct: string | null };
  /** The unit register: units outstanding and the previous released run. */
  units: { registerUnits: string; previousRunId: string | null };
  /** The previous official NAV the bridge starts from. */
  previous: { runId: string | null; nav: string | null; date: string | null; source: string | null };
  /** The NAV policy values that change an outcome. */
  policy: NavPolicy;
}
export const NAV_FINGERPRINT_SECTIONS = ['holdings', 'prices', 'cash', 'flows', 'feePolicy', 'units', 'previous', 'policy'] as const;
export type NavFingerprintSection = (typeof NAV_FINGERPRINT_SECTIONS)[number];
/** Sentence fragments for `invalidatedReason`, one per changed section ("Inputs changed after calculation: prices, cash"). */
export const NAV_FINGERPRINT_LABELS: Record<NavFingerprintSection, string> = {
  holdings: 'positions',
  prices: 'prices',
  cash: 'cash ledger',
  flows: 'subscriptions, redemptions or fees',
  feePolicy: 'fee policy',
  units: 'unit register',
  previous: 'previous official NAV',
  policy: 'NAV policy settings',
};
/**
 * Canonical JSON used to hash a fingerprint: object keys sorted at every level, `undefined` members dropped, no whitespace. Arrays keep
 * their order (the fingerprint sorts its own arrays). Pure and dependency-free so web and API agree; the API hashes the result with sha256.
 */
export function navCanonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => navCanonicalJson(v)).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${navCanonicalJson(o[k])}`)
    .join(',')}}`;
}

// ── responses (shapes the API returns and the web renders) ──────────────────
export interface NavPortfolioRef {
  id: string;
  ref: string;
  name: string;
  baseCurrency: string;
  status: string;
}
export interface NavPersonRef {
  id: string;
  name: string | null;
}
export interface NavRunRef {
  id: string;
  ref: string;
}

/** Row of the Runs tab and of the version lists. `status` is derived (BLOCKED); `storedStatus` is the stored one. */
export interface NavRunSummary {
  id: string;
  ref: string;
  portfolio: NavPortfolioRef;
  valuationDate: string;
  version: number;
  status: NavRunStatus;
  storedStatus: NavRunStoredStatus;
  mode: NavRunMode;
  currency: string;
  nav: string;
  grossAssets: string;
  accruedFees: string;
  unitsOutstanding: string;
  navPerUnit: string | null;
  priceCoveragePct: string;
  openMaterialExceptions: number;
  openWarnExceptions: number;
  preparedBy: NavPersonRef;
  preparedAt: string;
  submittedBy: NavPersonRef | null;
  releasedBy: NavPersonRef | null;
  releasedAt: string | null;
  /** Correction chain: the released run this one restates, and the correction that replaced this one. */
  supersedes: NavRunRef | null;
  supersededBy: NavRunRef | null;
  correctionReason: string | null;
  invalidatedReason: string | null;
  createdAt: string;
}

/** The four KPI cards under the header. */
export interface NavKpis {
  /** "Draft NAV" until released, then "Official NAV" (the web picks the label from `status`). */
  draftNav: { value: string; currency: string; caption: string };
  /** `value` null when units are not positive; caption e.g. "9.029m units" is built by the web from `units`. */
  navPerUnit: { value: string | null; units: string };
  /** `pct` e.g. "99.8"; caption e.g. "1 material valuation exception" or "All positions priced". */
  priceCoverage: { pct: string; caption: string };
  /** "Blocked" with "Maker/checker required" in the reference screen. */
  releaseState: { state: NavRunStatus; label: string; tone: NavTone; caption: string };
}

export interface NavFlowStep {
  key: NavFlowStepKey;
  number: 1 | 2 | 3 | 4;
  label: string;
  state: NavFlowStepState;
  hint: string | null;
}

/**
 * NAV bridge. previousNav + marketMovement + netFlows + feesAndAccruals = draftNav, to the cent.
 *   previousNav     = NAV of the latest RELEASED run before the valuation date (else the latest provisional valuation point, flagged in `previousNavSource`)
 *   netFlows        = sum of COMPLETED CASH_IN less COMPLETED CASH_OUT with trade date in (previousNavDate, valuationDate]
 *   feesAndAccruals = -(periodAccrual + feesPaid - feesSettled)                    (negative: reduces NAV)
 *   marketMovement  = nav - previousNav - netFlows - feesAndAccruals               (the balancing component: price moves, income, trading result)
 */
export interface NavBridge {
  previousNav: string;
  previousNavDate: string;
  previousNavSource: 'OFFICIAL' | 'VALUATION_SERIES';
  marketMovement: string;
  netFlows: string;
  feesAndAccruals: string;
  draftNav: string;
  /** previousNav + marketMovement + netFlows + feesAndAccruals equals draftNav to the cent (re-checked from the stored figures). */
  foots: boolean;
  lines: Array<{ key: NavBridgeLineKey; label: string; amount: string }>;
}

export interface NavExceptionView {
  id: string;
  type: NavExceptionType;
  severity: NavExceptionSeverity;
  status: NavExceptionStatus;
  /** "Growth Equity IV · private valuation difference". */
  title: string;
  detail: string;
  security: { id: string; ticker: string; name: string } | null;
  /** The three boxes of the exception card; null where the type has no such figure. */
  currentValue: string | null;
  currentLabel: string | null;
  referenceValue: string | null;
  referenceLabel: string | null;
  difference: string | null;
  /** Percent, signed (-3.4). */
  differencePct: string | null;
  /** Preview evidence: the vault document when there is one, else the source evidence preview of the run (`previewKey`). */
  evidenceDocumentId: string | null;
  previewKey: NavSourceKey | null;
  resolution: { note: string | null; evidenceRef: string | null; by: NavPersonRef | null; at: string | null } | null;
  /** From NAV_EXCEPTION_RULES for the type. */
  rules: { note: boolean; override: boolean; clears: string };
  /** The override that cleared it (OVERRIDDEN), when there is one. */
  overrideId: string | null;
  carriedFromId: string | null;
  /** What the caller may do now (server-computed with the same rules as the write routes). */
  actions: { resolve: boolean; requestOverride: boolean };
}

export interface NavOverrideView {
  id: string;
  run: NavRunRef;
  portfolio: NavPortfolioRef;
  security: { id: string; ticker: string; name: string; currency: string };
  originalPrice: string | null;
  originalPriceDate: string | null;
  originalSource: string | null;
  overridePrice: string;
  currency: string;
  reason: string;
  evidenceRef: string;
  status: NavOverrideStatus;
  requestedBy: NavPersonRef;
  requestedAt: string;
  decidedBy: NavPersonRef | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** quantity x (overridePrice - originalPrice) in the run currency; null when there is no original price. */
  valueImpact: string | null;
  carriedFromId: string | null;
  actions: { approve: boolean; reject: boolean };
}

export interface NavFeePolicyView {
  id: string;
  portfolio: NavPortfolioRef;
  version: number;
  status: NavFeePolicyStatus;
  managementFeePct: string;
  performanceFeePct: string;
  /** Always false in this wave: the performance fee is recorded, not accrued. */
  performanceFeeAccrued: boolean;
  basis: (typeof NAV_FEE_BASES)[number];
  dayCount: 'ACT_365';
  effectiveFrom: string;
  source: NavFeePolicySource;
  note: string | null;
  createdBy: NavPersonRef;
  createdAt: string;
  decidedBy: NavPersonRef | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** The approved policy that applies to today's valuation (greatest effectiveFrom on or before today among APPROVED and SUPERSEDED). */
  inForce: boolean;
  actions: { approve: boolean; reject: boolean };
}

/** One position of the frozen snapshot. */
export interface NavPositionLine {
  securityId: string;
  ticker: string;
  name: string;
  assetClass: string;
  currency: string;
  quantity: string;
  /** Price in the security currency; null when none. */
  price: string | null;
  priceDate: string | null;
  priceSource: string | null;
  /** Business days (Monday to Friday) between the price date and the valuation date; calendar days for private assets. */
  priceAge: number | null;
  priceState: NavPriceState;
  /** 1 for the base currency; null when a rate is needed and missing (then the position is valued at zero and FX_RATE_MISSING is raised). */
  fxRate: string | null;
  /** quantity x price x fxRate, rounded to cents; 0 when unpriced. */
  marketValue: string;
  /** The value the holding carries today (last revaluation), used as the weight of an unpriced position in the coverage. */
  holdingMarketValue: string;
  /** marketValue as a percent of gross assets. */
  weightPct: string;
  overrideId: string | null;
}

export interface NavCashInput {
  cashAccount: { id: string; ref: string; currency: string } | null;
  /** Ledger book cash of the base-currency cash account: every POSTED journal (trade-date basis). The NAV uses this value. */
  bookCash: string;
  /** Market value of the portfolio CASH holding, null when there is none. */
  holdingCash: string | null;
  /** Debits equal credits on the account. */
  ledgerBalanced: boolean;
  /** bookCash equals holdingCash to the cent (the cash module's integrity check). */
  matchesHolding: boolean;
}

/**
 * Management fee accrual stored with the run.
 *   days            = valuationDate - previousNavDate, calendar days (0 on the first official NAV: fees accrue from the day after it)
 *   periodAccrual   = round2(previousNav x managementFeePct / 100 x days / 365)           previousNav = prior OFFICIAL NAV
 *   daily rows      = for i = 1..days: round2(periodAccrual x i / days) - round2(periodAccrual x (i - 1) / days)   (the rows sum to periodAccrual exactly)
 *   feesPaid        = sum of COMPLETED FEE transactions with trade date in the period
 *   feesSettled     = min(sum of those whose notes contain "management fee" (case-insensitive), openingAccruedFees + periodAccrual)
 *   accruedFees     = openingAccruedFees + periodAccrual - feesSettled                    (the liability deducted from gross assets)
 */
export interface NavAccrualView {
  policy: { id: string; version: number; managementFeePct: string; performanceFeePct: string; basis: (typeof NAV_FEE_BASES)[number]; dayCount: 'ACT_365' } | null;
  /** Prior official NAV and its date. */
  basisNav: string | null;
  fromDate: string | null;
  toDate: string;
  days: number;
  openingAccruedFees: string;
  periodAccrual: string;
  feesPaid: string;
  feesSettled: string;
  accruedFees: string;
  performanceFeeAccrued: boolean;
  daily: Array<{ date: string; basisNav: string; ratePct: string; amount: string }>;
}

export interface NavUnitEventView {
  id: string;
  portfolio: NavPortfolioRef;
  run: NavRunRef;
  kind: NavUnitEventKind;
  status: NavUnitEventStatus;
  valueDate: string;
  /** Signed: subscriptions and the opening issue positive, redemptions negative. */
  units: string;
  amount: string;
  navPerUnit: string;
  transaction: { id: string; ref: string } | null;
  appliedAt: string | null;
}

/**
 * Units of a run.
 *   First official NAV (no released run yet): one OPENING_ISSUE of round6(nav / unitIssuePrice) units at navPerUnit = unitIssuePrice, openingUnits = 0;
 *     the flows of that period are part of the opening NAV and are not dealt.
 *   Later runs: dealing price = navPerUnit of the previous RELEASED run. Each COMPLETED CASH_IN (+) and CASH_OUT (-) with trade date in
 *     (previous released valuation date, valuationDate] gives units = round6(amount / dealing price), linked to the transaction.
 *     unitsIssued = sum of the positive events, unitsRedeemed = sum of the absolute negative events.
 *   unitsOutstanding = openingUnits + unitsIssued - unitsRedeemed; navPerUnit = round6(nav / unitsOutstanding), null when unitsOutstanding <= 0.
 * The events are PROPOSED with the run and APPLIED to the unit register only when the run is released (VOID if it never is).
 */
export interface NavUnitsView {
  isOpeningIssue: boolean;
  openingUnits: string;
  unitsIssued: string;
  unitsRedeemed: string;
  unitsOutstanding: string;
  issuePrice: string;
  previousNavPerUnit: string | null;
  navPerUnit: string | null;
  events: NavUnitEventView[];
}

/** GET units?portfolioId: the register of a portfolio with its latest events. */
export interface NavUnitsOverview {
  portfolio: NavPortfolioRef;
  unitsOutstanding: string;
  lastValuationDate: string | null;
  lastNavPerUnit: string | null;
  lastRun: NavRunRef | null;
  events: NavUnitEventView[];
}

/** One row of "Inputs & source evidence". */
export interface NavSourceEvidence {
  key: NavSourceKey;
  title: string;
  /** e.g. "Position snapshot · 31 Aug 16:00 CAT". */
  subtitle: string;
  state: NavSourceState;
  asOf: string | null;
  count: number | null;
}

/** GET runs/:id/evidence/:key: a table the Preview button shows. */
export interface NavEvidencePreview {
  key: NavSourceKey;
  title: string;
  subtitle: string;
  asOf: string | null;
  columns: Array<{ key: string; label: string; align?: 'left' | 'right' }>;
  rows: Array<Record<string, string | number | null>>;
  totals: Record<string, string> | null;
  notes: string[];
}

export interface NavGate {
  key: NavGateKey;
  label: string;
  /** A sentence with the actual figures ("2 of 14 positions have no current price"). */
  detail: string;
  state: NavGateState;
}

export interface NavTraceEvent {
  at: string;
  action: string;
  actor: string | null;
  note: string | null;
}

/** Notice recorded when a correction restates a released NAV. */
export interface NavRestatementView {
  id: string;
  ref: string;
  portfolio: NavPortfolioRef;
  valuationDate: string;
  run: NavRunRef;
  superseded: NavRunRef;
  oldNav: string;
  newNav: string;
  /** newNav - oldNav. */
  delta: string;
  oldNavPerUnit: string | null;
  newNavPerUnit: string | null;
  reason: string;
  /** Reports and statements already built on the superseded NAV (listed, not yet reissued). */
  affected: Array<{ kind: 'STATEMENT' | 'REPORT' | 'PERFORMANCE_LOCK' | 'OTHER'; id: string; label: string }>;
  createdBy: NavPersonRef;
  createdAt: string;
}

/** What the caller may do on a run now (server-computed with the same rules as the write routes), and why not when the role allows it but the state does not. */
export interface NavRunActions {
  recalculate: boolean;
  submit: boolean;
  return: boolean;
  release: boolean;
  correct: boolean;
  requestOverride: boolean;
  blockedReason: Partial<Record<'recalculate' | 'submit' | 'return' | 'release' | 'correct' | 'requestOverride', string>>;
}

/**
 * GET runs/:id. The figures and their formulas (all in the portfolio base currency, money to cents, units and per-unit to six decimals, half up):
 *   securitiesValue  = sum of positions[].marketValue                (non-cash holdings; the CASH holding is not a position, the ledger cash replaces it)
 *   cashValue        = cash.bookCash
 *   grossAssets      = securitiesValue + cashValue
 *   accruedFees      = accrual.accruedFees                           (liability)
 *   nav              = grossAssets - accruedFees
 *   unitsOutstanding = units.unitsOutstanding;  navPerUnit = round6(nav / unitsOutstanding)
 *   priceCoveragePct = 100 x (sum over positions with priceState CURRENT, OVERRIDDEN or ACCEPTED of the position value) / (sum over all positions of the position value),
 *                      the value of an unpriced position being its `holdingMarketValue`; 100 when the portfolio holds no position
 * Golden fixture: NAV_GOLDEN_FIXTURE.
 */
export interface NavRunView extends NavRunSummary {
  header: {
    portfolio: NavPortfolioRef & { investor: { id: string; legalName: string } };
    valuationDate: string;
    /** "16:00 CAT" and "Africa/Harare" of the header card. */
    cutOff: { time: string; zoneLabel: string; timezone: string; at: string; reached: boolean };
    /** "NAV-2026-08-31.4" and the calculation rule version ("Controlled version"). */
    calculation: { ref: string; version: number; calcVersion: string };
  };
  kpis: NavKpis;
  steps: NavFlowStep[];
  /** null on the first valuation of a portfolio that has no earlier valuation point at all. */
  bridge: NavBridge | null;
  /** "What needs attention": material exceptions first. */
  exceptions: NavExceptionView[];
  overrides: NavOverrideView[];
  sources: NavSourceEvidence[];
  gates: NavGate[];
  positions: NavPositionLine[];
  cash: NavCashInput;
  accrual: NavAccrualView;
  units: NavUnitsView;
  /** Every version of this portfolio and valuation date, newest first. */
  versions: NavRunSummary[];
  restatement: NavRestatementView | null;
  trace: NavTraceEvent[];
  /** The NAV policy the run was calculated with. */
  policy: NavPolicy;
  inputsHash: string;
  /** The live comparison made on this read (LIVE runs in DRAFT or IN_REVIEW only; otherwise `matches` is true and `checkedAt` is the read time). */
  drift: { checkedAt: string; matches: boolean; reason: string | null };
  actions: NavRunActions;
}

/**
 * What `GET runs/:id` returns until the full NavRunView is served: the run summary plus the parts the engine fills from the stored run
 * (the bridge and the management fee accrual with its daily rows) and the exceptions of the run. Additive: a NavRunView is a superset of
 * these members (`bridge`, `accrual`, `exceptions`), so a client written against this reads a NavRunView unchanged.
 */
export interface NavRunDetail extends NavRunSummary {
  /** null on the first official NAV of a portfolio (no previous NAV to bridge from). Recomputed from the stored figures. */
  bridge: NavBridge | null;
  accrual: NavAccrualView;
  exceptions: Array<Pick<NavExceptionView, 'id' | 'type' | 'severity' | 'status' | 'title' | 'detail' | 'rules'>>;
  calcVersion: string;
  inputsHash: string;
}

/** Fund selector row. */
export interface NavPortfolioOption {
  portfolio: NavPortfolioRef;
  investor: { id: string; legalName: string };
  lastOfficial: { runId: string; ref: string; valuationDate: string; nav: string; navPerUnit: string | null; releasedAt: string } | null;
  openRun: { id: string; ref: string; status: NavRunStatus; valuationDate: string } | null;
  unitsOutstanding: string;
  hasApprovedFeePolicy: boolean;
}

/** GET workbench: everything the screen needs for one fund and date. */
export interface NavWorkbench {
  portfolio: NavPortfolioRef;
  valuationDate: string;
  /** The last business day (Monday to Friday) on or before today whose cut-off has passed; the default of the date field. */
  suggestedValuationDate: string;
  policy: NavPolicy;
  /** The latest version of the pair (any status), or null when it has not been calculated. */
  run: NavRunView | null;
  lastOfficial: NavPortfolioOption['lastOfficial'];
  /** Whether the caller may calculate this pair now, and the earliest date allowed (after the last released NAV and on or after the latest booked activity). */
  calculate: { allowed: boolean; reason: string | null; earliestDate: string | null; latestDate: string };
  hasApprovedFeePolicy: boolean;
}

/** GET runs/:id/pack: the NAV pack the Preview NAV pack button shows (and prints). */
export interface NavPackPreview {
  title: string;
  generatedAt: string;
  /** "DRAFT · NOT AN OFFICIAL NAV" until the run is released, null once released. */
  watermark: string | null;
  official: boolean;
  ref: string;
  status: NavRunStatus;
  portfolio: NavPortfolioRef;
  valuationDate: string;
  cutOff: NavRunView['header']['cutOff'];
  currency: string;
  figures: { securitiesValue: string; cashValue: string; grossAssets: string; accruedFees: string; nav: string; unitsOutstanding: string; navPerUnit: string | null; priceCoveragePct: string };
  bridge: NavBridge | null;
  positions: NavPositionLine[];
  accrual: NavAccrualView;
  units: NavUnitsView;
  exceptions: Array<Pick<NavExceptionView, 'type' | 'severity' | 'status' | 'title' | 'difference'>>;
  gates: NavGate[];
  preparedBy: NavPersonRef;
  submittedBy: NavPersonRef | null;
  releasedBy: NavPersonRef | null;
  releasedAt: string | null;
  inputsHash: string;
  calcVersion: string;
  restatement: NavRestatementView | null;
}

/** GET summary: the nav badge and the header counters. */
export interface NavSummary {
  portfolios: number;
  openRuns: number;
  blockedRuns: number;
  inReview: number;
  pendingOverrides: number;
  pendingFeePolicies: number;
  /** Items the caller may act on now: runs to release, overrides and fee policies to decide (never their own), 0 without `nav.approve`. */
  awaitingMyApproval: number;
}

/** The frozen inputs stored in `NavRun.inputs` (the evidence behind the figures, immutable once the run is released). */
export interface NavInputsSnapshot {
  calcVersion: string;
  valuationDate: string;
  currency: string;
  cutoffAt: string;
  capturedAt: string;
  policy: NavPolicy;
  positions: NavPositionLine[];
  cash: NavCashInput;
  accrual: {
    feePolicyId: string | null;
    policyVersion: number | null;
    ratePct: string | null;
    previousNav: string | null;
    previousDate: string | null;
    days: number;
    openingAccruedFees: string;
    periodAccrual: string;
    feesPaid: string;
    feesSettled: string;
  };
  units: {
    openingUnits: string;
    issuePrice: string;
    previousNavPerUnit: string | null;
    events: Array<{ kind: NavUnitEventKind; transactionId: string | null; valueDate: string; units: string; amount: string; navPerUnit: string }>;
  };
  previous: { runId: string | null; nav: string; date: string; source: 'OFFICIAL' | 'VALUATION_SERIES' } | null;
  flows: { cashIn: string; cashOut: string; fees: string; transactions: Array<{ id: string; ref: string; type: string; tradeDate: string; amount: string }> };
  fingerprint: NavInputsFingerprint;
}
