import type { OrgType, RoleKey } from './enums';

/**
 * Permission strings. Stored in Role.permissions (DB) and checked by the API
 * PermissionsGuard on every request, so a role edit takes effect immediately.
 * The web app only uses these to hide navigation, never as the sole control.
 */
export const P = {
  DASHBOARD_VIEW: 'dashboard.view',

  INVESTORS_READ: 'investors.read',
  INVESTORS_MANAGE: 'investors.manage',

  ONBOARDING_READ: 'onboarding.read',
  ONBOARDING_REVIEW: 'onboarding.review', // notes + request information
  ONBOARDING_APPROVE: 'onboarding.approve', // approve / reject / reopen

  PORTFOLIOS_READ: 'portfolios.read',
  PORTFOLIOS_MANAGE: 'portfolios.manage',
  PORTFOLIOS_APPROVE: 'portfolios.approve', // approve activation gates / activate a portfolio (approver must differ from the creator)
  HOLDINGS_MANAGE: 'holdings.manage',
  TRANSACTIONS_READ: 'transactions.read',
  TRANSACTIONS_RECORD: 'transactions.record',

  CUSTODIAN_READ: 'custodian.read',
  RECON_READ: 'reconciliation.read',
  RECON_RUN: 'reconciliation.run',
  RECON_RESOLVE: 'reconciliation.resolve',

  COMPANIES_READ: 'companies.read',
  COMPANIES_REVIEW: 'companies.review',

  DOCUMENTS_READ: 'documents.read',
  DOCUMENTS_MANAGE: 'documents.manage',

  REPORTS_READ: 'reports.read',
  REPORTS_GENERATE: 'reports.generate',
  REPORTS_APPROVE: 'reports.approve', // maker–checker: approver must differ from generator
  REPORTS_PUBLISH: 'reports.publish',

  ADMIN_USERS: 'admin.users',
  ADMIN_ROLES: 'admin.roles',
  ADMIN_SETTINGS: 'admin.settings',
  AUDIT_READ: 'audit.read',

  // ── Phase 3 (real backend modules) ───────────────────────────────────────
  LIMITS_READ: 'limits.read',
  LIMITS_MANAGE: 'limits.manage', // draft / edit / submit limits
  LIMITS_APPROVE: 'limits.approve', // approve / retire (approver must differ from the author)
  ORDERS_READ: 'orders.read',
  ORDERS_CREATE: 'orders.create', // create + submit orders (maker)
  ORDERS_APPROVE: 'orders.approve', // approve / reject orders (checker; must differ from the maker)
  ORDERS_EXECUTE: 'orders.execute', // record fills, cancel
  MARKET_IMPORT: 'market.import', // import prices, revalue holdings
  RISK_MANAGE: 'risk.manage', // save / delete shared stress scenarios, run stress
  PERFORMANCE_LOCK: 'performance.lock', // prepare an official-return lock (maker)
  PERFORMANCE_APPROVE: 'performance.approve', // approve a lock (checker)
  OPERATIONS_READ: 'operations.read',
  OPERATIONS_MANAGE: 'operations.manage', // tasks, settlements, corporate actions
  CASES_READ: 'cases.read',
  CASES_MANAGE: 'cases.manage', // compliance cases
  SERVICEDESK_MANAGE: 'servicedesk.manage', // service requests, replies, signature requests
  SCHEDULES_MANAGE: 'schedules.manage', // report schedules
  PRIVATEMARKETS_MANAGE: 'privatemarkets.manage', // funds, cashflow forecast, funding sources
  CASH_READ: 'cash.read', // cash accounts, ledger, reservations, statement imports
  CASH_MANAGE: 'cash.manage', // maker: draft journals, holds, withdrawal requests, statement imports
  CASH_APPROVE: 'cash.approve', // checker: approve journals and withdrawals (must differ from the maker)
  NAV_READ: 'nav.read', // valuation workbench, runs and restatements
  NAV_MANAGE: 'nav.manage', // maker: calculate/recalculate, submit, resolve exceptions, request overrides
  NAV_APPROVE: 'nav.approve', // checker: return/release runs and approve/reject overrides and fee policies
  RESEARCH_READ: 'research.read', // issuer coverage, filings, valuation models, analyst notes
  RESEARCH_MANAGE: 'research.manage', // maker: edit valuation models / investment case, import filings, add analyst notes, draft IC packs
  RESEARCH_APPROVE: 'research.approve', // checker: approve an IC pack for publication (must differ from the drafter)

  PORTAL_INVESTOR: 'portal.investor',
  PORTAL_CUSTODIAN: 'portal.custodian',
  PORTAL_COMPANY: 'portal.company',
} as const;

export type Permission = (typeof P)[keyof typeof P];
export const ALL_PERMISSIONS = Object.values(P) as Permission[];

/**
 * Approval (checker) permissions. The default Administrator holds none of them (client ruling C11: no implicit approval
 * authority); an administrator grants them to the roles that approve through the permission matrix.
 */
export const APPROVAL_PERMISSIONS: Permission[] = [
  P.ONBOARDING_APPROVE,
  P.REPORTS_APPROVE,
  P.LIMITS_APPROVE,
  P.ORDERS_APPROVE,
  P.PERFORMANCE_APPROVE,
  P.PORTFOLIOS_APPROVE,
  P.CASH_APPROVE,
  P.NAV_APPROVE,
  P.RESEARCH_APPROVE,
];

/** Permissions the Administrator role may never lose (prevents locking everyone out). */
export const ADMIN_LOCKED_PERMISSIONS: Permission[] = [P.ADMIN_USERS, P.ADMIN_ROLES, P.ADMIN_SETTINGS, P.AUDIT_READ];

/**
 * Business-making permissions withheld from the default Administrator. EMPTY by client decision (28 Nov 2026): the Administrator keeps
 * the maker permissions (record transactions, holdings, portfolios, cash). Only approval authority is withheld (APPROVAL_PERMISSIONS).
 * Consequence the client accepted: administration plus a maker permission is the blocking SoD rule "admin-transaction", so the
 * access scan reports one blocking finding for the default Administrator.
 */
export const ADMIN_WITHHELD_MAKER_PERMISSIONS: Permission[] = [];

/** Everything `npm run roles:apply-defaults` takes away from an existing Administrator role. */
export const ADMIN_WITHHELD_PERMISSIONS: Permission[] = [...APPROVAL_PERMISSIONS, ...ADMIN_WITHHELD_MAKER_PERMISSIONS];

const STAFF_READ: Permission[] = [
  P.DASHBOARD_VIEW,
  P.CASH_READ,
  P.INVESTORS_READ,
  P.ONBOARDING_READ,
  P.PORTFOLIOS_READ,
  P.TRANSACTIONS_READ,
  P.CUSTODIAN_READ,
  P.RECON_READ,
  P.COMPANIES_READ,
  P.DOCUMENTS_READ,
  P.REPORTS_READ,
  P.LIMITS_READ,
  P.ORDERS_READ,
  P.OPERATIONS_READ,
  P.CASES_READ,
  P.NAV_READ,
  P.RESEARCH_READ,
];

/** Permissions introduced in Phase 3. `npm run roles:sync` merges these into existing database roles. */
export const PHASE3_PERMISSIONS: Permission[] = [
  P.LIMITS_READ,
  P.LIMITS_MANAGE,
  P.LIMITS_APPROVE,
  P.ORDERS_READ,
  P.ORDERS_CREATE,
  P.ORDERS_APPROVE,
  P.ORDERS_EXECUTE,
  P.MARKET_IMPORT,
  P.RISK_MANAGE,
  P.PERFORMANCE_LOCK,
  P.PERFORMANCE_APPROVE,
  P.OPERATIONS_READ,
  P.OPERATIONS_MANAGE,
  P.CASES_READ,
  P.CASES_MANAGE,
  P.SERVICEDESK_MANAGE,
  P.SCHEDULES_MANAGE,
  P.PRIVATEMARKETS_MANAGE,
];

/** Permissions added in Consolidation Wave 1. `npm run roles:sync` merges these into existing database roles too. */
export const WAVE1_PERMISSIONS: Permission[] = [P.PORTFOLIOS_APPROVE];

/** Introduced with Cash & Ledgers (Wave 2). */
export const WAVE2_PERMISSIONS: Permission[] = [P.CASH_READ, P.CASH_MANAGE, P.CASH_APPROVE];

/** Introduced with NAV & Valuation (Wave 3). */
export const WAVE3_PERMISSIONS: Permission[] = [P.NAV_READ, P.NAV_MANAGE, P.NAV_APPROVE];

/** Introduced with Research & IC (Wave 4). */
export const WAVE4_PERMISSIONS: Permission[] = [P.RESEARCH_READ, P.RESEARCH_MANAGE, P.RESEARCH_APPROVE];

/** Every permission `roles:sync` tops up on existing roles (only where the default role definition grants it). */
export const SYNCED_PERMISSIONS: Permission[] = [...PHASE3_PERMISSIONS, ...WAVE1_PERMISSIONS, ...WAVE2_PERMISSIONS, ...WAVE3_PERMISSIONS, ...WAVE4_PERMISSIONS];

export interface RoleDefinition {
  key: RoleKey;
  name: string;
  description: string;
  orgType: OrgType;
  permissions: Permission[];
}

/**
 * System roles seeded into the Role table (`isSystem = true`: editable but not deletable). Custom roles created by
 * administrators are not listed here. Approval permissions are deliberately absent from the Administrator.
 */
export const ROLE_DEFINITIONS: RoleDefinition[] = [
  {
    key: 'ADMIN',
    name: 'Administrator',
    description: 'Administers users, roles, settings and the audit trail. Holds no approval authority by default; grant approvals to a checker role in the permission matrix.',
    orgType: 'ASSET_MANAGER',
    permissions: [...ALL_PERMISSIONS.filter((p) => !p.startsWith('portal.') && !ADMIN_WITHHELD_PERMISSIONS.includes(p))],
  },
  {
    key: 'ASSET_MANAGER',
    name: 'Asset Manager',
    description: 'Manages investor portfolios, holdings, investment activity and investor reports.',
    orgType: 'ASSET_MANAGER',
    permissions: [
      ...STAFF_READ,
      P.PORTFOLIOS_MANAGE,
      P.HOLDINGS_MANAGE,
      P.TRANSACTIONS_RECORD,
      P.DOCUMENTS_MANAGE,
      P.REPORTS_GENERATE,
      P.REPORTS_PUBLISH,
      P.LIMITS_MANAGE,
      P.ORDERS_CREATE,
      P.ORDERS_EXECUTE,
      P.RISK_MANAGE,
      P.PERFORMANCE_LOCK,
      P.NAV_MANAGE,
      P.PRIVATEMARKETS_MANAGE,
      P.SERVICEDESK_MANAGE,
      P.SCHEDULES_MANAGE,
    ],
  },
  {
    key: 'OPERATIONS',
    name: 'Operations Officer',
    description: 'Handles custodian submissions, reconciliation and portfolio-company reporting review.',
    orgType: 'ASSET_MANAGER',
    permissions: [
      ...STAFF_READ,
      P.RECON_RUN,
      P.RECON_RESOLVE,
      P.COMPANIES_REVIEW,
      P.DOCUMENTS_MANAGE,
      P.REPORTS_GENERATE,
      P.ORDERS_EXECUTE,
      P.MARKET_IMPORT,
      P.OPERATIONS_MANAGE,
      P.SERVICEDESK_MANAGE,
      P.CASH_MANAGE,
      P.NAV_READ,
    ],
  },
  {
    key: 'COMPLIANCE',
    name: 'Compliance Reviewer',
    description: 'Reviews and approves investor onboarding / KYC and approves investor reports.',
    orgType: 'ASSET_MANAGER',
    permissions: [
      ...STAFF_READ,
      P.INVESTORS_MANAGE,
      P.ONBOARDING_REVIEW,
      P.ONBOARDING_APPROVE,
      P.REPORTS_APPROVE,
      P.REPORTS_PUBLISH,
      P.AUDIT_READ,
      P.LIMITS_APPROVE,
      P.ORDERS_APPROVE,
      P.PERFORMANCE_APPROVE,
      P.PORTFOLIOS_APPROVE,
      P.CASES_MANAGE,
      P.NAV_APPROVE,
    ],
  },
  {
    key: 'READ_ONLY',
    name: 'Read-only Staff',
    description: 'View-only access to internal registers and reports.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ],
  },

  // ── V1 vocabulary (Consolidation Wave 1) ──────────────────────────────────
  // Built only from permissions that exist today. Roles whose real permissions arrive with a later module get read
  // access plus the closest existing permission, and say which module will extend them.
  {
    key: 'PORTFOLIO_MANAGER',
    name: 'Portfolio Manager',
    description: 'Runs portfolios: mandates, holdings, limit drafts, stress runs and order entry. Cannot approve its own work.',
    orgType: 'ASSET_MANAGER',
    permissions: [
      ...STAFF_READ,
      P.PORTFOLIOS_MANAGE,
      P.HOLDINGS_MANAGE,
      P.ORDERS_CREATE,
      P.LIMITS_MANAGE,
      P.RISK_MANAGE,
      P.PERFORMANCE_LOCK,
      P.PRIVATEMARKETS_MANAGE,
      P.REPORTS_GENERATE,
      P.RESEARCH_MANAGE,
    ],
  },
  {
    key: 'INVESTMENT_DIRECTOR',
    name: 'Investment Director',
    description: 'Senior approver: activates portfolios (activation authority) and approves orders, limits and official returns. Holds no maker permissions, so approvals are always independent.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.PORTFOLIOS_APPROVE, P.ORDERS_APPROVE, P.LIMITS_APPROVE, P.PERFORMANCE_APPROVE, P.RESEARCH_APPROVE],
  },
  {
    key: 'DEALER',
    name: 'Dealer / Order Maker',
    description: 'Enters and submits orders, routes them and records fills. Cannot approve orders.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.ORDERS_CREATE, P.ORDERS_EXECUTE],
  },
  {
    key: 'ORDER_CHECKER',
    name: 'Order Checker',
    description: 'Approves or rejects orders entered by someone else. Cannot create or execute orders.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.ORDERS_APPROVE],
  },
  {
    key: 'OPERATIONS_MAKER',
    name: 'Operations Maker',
    description: 'Runs reconciliation matching, manages operations tasks and settlements, reviews company reporting and imports prices.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.RECON_RUN, P.OPERATIONS_MANAGE, P.COMPANIES_REVIEW, P.DOCUMENTS_MANAGE, P.MARKET_IMPORT, P.CASH_MANAGE],
  },
  {
    key: 'OPERATIONS_CHECKER',
    name: 'Operations Checker',
    description: 'Independently resolves reconciliation breaks and approves the operations activation gate of a new portfolio.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.RECON_RESOLVE, P.PORTFOLIOS_APPROVE, P.CASH_APPROVE],
  },
  {
    key: 'FUND_ACCOUNTANT_MAKER',
    name: 'Fund Accountant Maker',
    description: 'Prepares valuation inputs and runs NAV calculations. Read access plus official-return lock preparation (performance.lock); Accounting & Close will extend this role with journal permissions.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.PERFORMANCE_LOCK, P.CASH_MANAGE, P.NAV_MANAGE],
  },
  {
    key: 'ACCOUNTING_CHECKER',
    name: 'Accounting Checker',
    description: 'Approves the accounting activation gate of a new portfolio and checks NAV release work.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.PORTFOLIOS_APPROVE, P.CASH_APPROVE, P.NAV_APPROVE],
  },
  {
    key: 'NAV_CHECKER',
    name: 'NAV Checker',
    description: 'Independently approves official-return locks (performance.approve) and NAV releases, overrides and fee-policy decisions.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.PERFORMANCE_APPROVE, P.NAV_APPROVE],
  },
  {
    key: 'REPORT_PREPARER',
    name: 'Report Preparer',
    description: 'Generates investor reports and statements, manages report schedules and documents. Cannot approve them.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.REPORTS_GENERATE, P.SCHEDULES_MANAGE, P.DOCUMENTS_MANAGE],
  },
  {
    key: 'REPORT_CHECKER',
    name: 'Report Checker',
    description: 'Approves reports prepared by someone else and publishes approved reports to investors.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.REPORTS_APPROVE, P.REPORTS_PUBLISH],
  },
  {
    key: 'CLIENT_SERVICES',
    name: 'Client Services',
    description: 'Maintains the client register, reviews onboarding cases (notes and information requests), handles service requests and documents.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.INVESTORS_MANAGE, P.ONBOARDING_REVIEW, P.SERVICEDESK_MANAGE, P.DOCUMENTS_MANAGE],
  },
  {
    key: 'COMPLIANCE_CHECKER',
    name: 'Compliance Checker',
    description: 'Decides onboarding applications and limits, runs compliance cases and approves the risk activation gate of a new portfolio. Does not review the cases it decides.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.ONBOARDING_APPROVE, P.LIMITS_APPROVE, P.PORTFOLIOS_APPROVE, P.CASES_MANAGE, P.AUDIT_READ],
  },
  {
    key: 'MODEL_DEVELOPER',
    name: 'Model Developer',
    description: 'Read access for now. The Model Governance module will add model registration and submission for validation.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ],
  },
  {
    key: 'INDEPENDENT_VALIDATOR',
    name: 'Independent Validator',
    description: 'Read access for now. The Model Governance module will add independent validation and deployment sign-off.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ],
  },
  {
    key: 'INTEGRATION_ADMINISTRATOR',
    name: 'Integration Administrator',
    description: 'Read access plus price and market-data imports (market.import) for now. The Data & Integrations module will add connectors, checkpoints and configuration versions.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.MARKET_IMPORT],
  },
  {
    key: 'READ_ONLY_AUDITOR',
    name: 'Read-only Auditor',
    description: 'Read access to every register plus the audit trail. Cannot change anything.',
    orgType: 'ASSET_MANAGER',
    permissions: [...STAFF_READ, P.AUDIT_READ],
  },
  {
    key: 'INVESTOR_USER',
    name: 'Investor User',
    description: 'Access to own investor organisation records only.',
    orgType: 'INVESTOR',
    permissions: [P.PORTAL_INVESTOR],
  },
  {
    key: 'CUSTODIAN_USER',
    name: 'Custodian User',
    description: 'Submit and view own custodian submissions only.',
    orgType: 'CUSTODIAN',
    permissions: [P.PORTAL_CUSTODIAN],
  },
  {
    key: 'COMPANY_USER',
    name: 'Portfolio Company User',
    description: 'Submit and view own company reporting only.',
    orgType: 'PORTFOLIO_COMPANY',
    permissions: [P.PORTAL_COMPANY],
  },
];

/**
 * Suggested approver role for each portfolio activation gate (every one of these roles holds `portfolios.approve` by
 * default). The portfolio setup form pre-selects these and lets the creator pick any other role by key.
 */
export const DEFAULT_GATE_APPROVER_ROLES = {
  MANDATE: 'INVESTMENT_DIRECTOR',
  RISK: 'COMPLIANCE_CHECKER',
  OPERATIONS: 'OPERATIONS_CHECKER',
  ACCOUNTING: 'ACCOUNTING_CHECKER',
} as const satisfies Record<string, RoleKey>;

/** Where each org type lands after login. */
export function homePathFor(orgType: OrgType): string {
  switch (orgType) {
    case 'ASSET_MANAGER':
      return '/internal/dashboard';
    case 'INVESTOR':
      return '/portal/overview';
    case 'CUSTODIAN':
      return '/custodian';
    case 'PORTFOLIO_COMPANY':
      return '/company';
  }
}

export function hasPermission(granted: readonly string[] | undefined, needed: Permission | Permission[]): boolean {
  if (!granted) return false;
  const list = Array.isArray(needed) ? needed : [needed];
  return list.every((p) => granted.includes(p));
}
