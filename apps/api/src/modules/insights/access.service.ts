import { Injectable } from '@nestjs/common';
import { P, type MakerCheckerPolicy, type Permission } from '@nexus/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ADMIN_LOCKED } from '../admin/admin.service';
import { SettingsService } from '../settings/settings.service';

/** Plain-language label and module for every permission (Record<Permission,…> keeps this complete when permissions are added). */
const CAPABILITIES: Record<Permission, { label: string; module: string }> = {
  [P.DASHBOARD_VIEW]: { label: 'Command centre', module: 'Workspace' },
  [P.INVESTORS_READ]: { label: 'View clients', module: 'Clients' },
  [P.INVESTORS_MANAGE]: { label: 'Edit client master', module: 'Clients' },
  [P.ONBOARDING_READ]: { label: 'Onboarding & KYC', module: 'KYC' },
  [P.ONBOARDING_REVIEW]: { label: 'Review onboarding cases', module: 'KYC' },
  [P.ONBOARDING_APPROVE]: { label: 'Approve or reject onboarding', module: 'KYC' },
  [P.PORTFOLIOS_READ]: { label: 'Whole portfolio & holdings', module: 'Investment' },
  [P.PORTFOLIOS_MANAGE]: { label: 'Manage portfolios', module: 'Investment' },
  [P.HOLDINGS_MANAGE]: { label: 'Edit holdings', module: 'Investment' },
  [P.TRANSACTIONS_READ]: { label: 'View investment activity', module: 'Trading' },
  [P.TRANSACTIONS_RECORD]: { label: 'Record transactions', module: 'Trading' },
  [P.CUSTODIAN_READ]: { label: 'Custodian submissions', module: 'Operations' },
  [P.RECON_READ]: { label: 'Reconciliations', module: 'Operations' },
  [P.RECON_RUN]: { label: 'Run reconciliation matching', module: 'Operations' },
  [P.RECON_RESOLVE]: { label: 'Resolve reconciliation exceptions', module: 'Operations' },
  [P.COMPANIES_READ]: { label: 'Portfolio companies', module: 'Private markets' },
  [P.COMPANIES_REVIEW]: { label: 'Review company reporting', module: 'Private markets' },
  [P.DOCUMENTS_READ]: { label: 'View documents', module: 'Documents' },
  [P.DOCUMENTS_MANAGE]: { label: 'Manage documents', module: 'Documents' },
  [P.REPORTS_READ]: { label: 'View reports', module: 'Reporting' },
  [P.REPORTS_GENERATE]: { label: 'Generate reports', module: 'Reporting' },
  [P.REPORTS_APPROVE]: { label: 'Approve reports (checker)', module: 'Reporting' },
  [P.REPORTS_PUBLISH]: { label: 'Publish reports to investors', module: 'Reporting' },
  [P.ADMIN_USERS]: { label: 'Manage users', module: 'Administration' },
  [P.ADMIN_ROLES]: { label: 'Manage roles & permissions', module: 'Administration' },
  [P.ADMIN_SETTINGS]: { label: 'System settings', module: 'Administration' },
  [P.AUDIT_READ]: { label: 'Audit evidence', module: 'Audit' },
  // Phase 3
  [P.LIMITS_READ]: { label: 'View limit book', module: 'Risk' },
  [P.LIMITS_MANAGE]: { label: 'Draft and edit limits', module: 'Risk' },
  [P.LIMITS_APPROVE]: { label: 'Approve or retire limits (checker)', module: 'Risk' },
  [P.ORDERS_READ]: { label: 'View orders', module: 'Trading' },
  [P.ORDERS_CREATE]: { label: 'Create and submit orders (maker)', module: 'Trading' },
  [P.ORDERS_APPROVE]: { label: 'Approve or reject orders (checker)', module: 'Trading' },
  [P.ORDERS_EXECUTE]: { label: 'Record fills and cancel orders', module: 'Trading' },
  [P.MARKET_IMPORT]: { label: 'Import prices and revalue holdings', module: 'Market data' },
  [P.RISK_MANAGE]: { label: 'Run and save stress scenarios', module: 'Risk' },
  [P.PERFORMANCE_LOCK]: { label: 'Prepare official-return lock (maker)', module: 'Performance' },
  [P.PERFORMANCE_APPROVE]: { label: 'Approve official-return lock (checker)', module: 'Performance' },
  [P.OPERATIONS_READ]: { label: 'View operations control', module: 'Operations' },
  [P.OPERATIONS_MANAGE]: { label: 'Manage tasks, settlements, corporate actions', module: 'Operations' },
  [P.CASES_READ]: { label: 'View compliance cases', module: 'Compliance' },
  [P.CASES_MANAGE]: { label: 'Manage compliance cases', module: 'Compliance' },
  [P.SERVICEDESK_MANAGE]: { label: 'Handle service requests and messages', module: 'Clients' },
  [P.SCHEDULES_MANAGE]: { label: 'Manage report schedules', module: 'Reporting' },
  [P.PRIVATEMARKETS_MANAGE]: { label: 'Manage funds and liquidity plan', module: 'Private markets' },
  [P.PORTAL_INVESTOR]: { label: 'Investor portal', module: 'Portals' },
  [P.PORTAL_CUSTODIAN]: { label: 'Custodian portal', module: 'Portals' },
  [P.PORTAL_COMPANY]: { label: 'Company portal', module: 'Portals' },
};

/** Display order: internal capabilities only (external portal permissions belong to the external roles). */
const MATRIX_ORDER: Permission[] = [
  P.DASHBOARD_VIEW,
  P.INVESTORS_READ,
  P.INVESTORS_MANAGE,
  P.ONBOARDING_READ,
  P.ONBOARDING_REVIEW,
  P.ONBOARDING_APPROVE,
  P.PORTFOLIOS_READ,
  P.PORTFOLIOS_MANAGE,
  P.HOLDINGS_MANAGE,
  P.TRANSACTIONS_READ,
  P.TRANSACTIONS_RECORD,
  P.CUSTODIAN_READ,
  P.RECON_READ,
  P.RECON_RUN,
  P.RECON_RESOLVE,
  P.COMPANIES_READ,
  P.COMPANIES_REVIEW,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_MANAGE,
  P.REPORTS_READ,
  P.REPORTS_GENERATE,
  P.REPORTS_APPROVE,
  P.REPORTS_PUBLISH,
  P.ADMIN_USERS,
  P.ADMIN_ROLES,
  P.ADMIN_SETTINGS,
  P.AUDIT_READ,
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

interface SodRule {
  id: string;
  title: string;
  /** a role triggers the rule when it holds at least one permission from EVERY group */
  groups: Permission[][];
  severity: 'blocking' | 'controlled';
  description: string;
  /** what, if anything, the platform enforces to contain the combination (reads the live maker-checker policy) */
  mitigation: (policy: MakerCheckerPolicy) => string | null;
}

const SOD_RULES: SodRule[] = [
  {
    id: 'report-generate-approve',
    title: 'Generate and approve reports',
    groups: [[P.REPORTS_GENERATE], [P.REPORTS_APPROVE]],
    severity: 'controlled',
    description: 'The role can both create and approve reports.',
    mitigation: (policy) =>
      policy.reports
        ? 'Enforced: the approver must be a different user from the person who generated the document, and publication needs approval first.'
        : 'Maker-checker for reports is switched off in Settings: the same user may generate and approve. Publication still needs approval first.',
  },
  {
    id: 'onboarding-review-approve',
    title: 'Review and approve onboarding',
    groups: [[P.ONBOARDING_REVIEW], [P.ONBOARDING_APPROVE]],
    severity: 'controlled',
    description: 'The role can both review and decide an onboarding application.',
    mitigation: (policy) =>
      policy.onboarding
        ? 'Enforced: the approver must be a different user from the reviewer who took the case. Every decision is audited with the approver and reason.'
        : 'Approval needs its own permission and every decision is audited with the approver and reason. The independent-approver check is switched off in Settings.',
  },
  {
    id: 'admin-transaction',
    title: 'Administration and transaction recording',
    groups: [
      [P.ADMIN_USERS, P.ADMIN_ROLES, P.ADMIN_SETTINGS],
      [P.TRANSACTIONS_RECORD, P.HOLDINGS_MANAGE, P.PORTFOLIOS_MANAGE],
    ],
    severity: 'blocking',
    description: 'The role can administer access and also record transactions or change holdings and portfolios.',
    mitigation: () => null,
  },
  {
    id: 'record-reconcile',
    title: 'Record trades and resolve reconciliation breaks',
    groups: [[P.TRANSACTIONS_RECORD], [P.RECON_RESOLVE]],
    severity: 'blocking',
    description: 'The role can book a trade and also explain away the break between that trade and the custodian record.',
    mitigation: () => null,
  },
];

/** "480" → "8h", "45" → "45m" (same style the session length has always been shown in). */
const formatMinutes = (minutes: number): string => (minutes % 60 === 0 ? `${minutes / 60}h` : minutes > 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`);
const onOff = (v: boolean) => (v ? 'on' : 'off');

/**
 * Insights: RBAC & Controls. Everything here is derived from the live Role table and the live system settings; the policy
 * list states what the API actually enforces right now (a maker-checker switch that is off is reported as not enforced).
 */
@Injectable()
export class AccessInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async access() {
    const [roles, activeUsers, makerChecker, sessionMinutes] = await Promise.all([
      this.prisma.role.findMany({ where: { orgType: 'ASSET_MANAGER' }, select: { id: true, key: true, name: true, permissions: true } }),
      this.prisma.user.count({ where: { status: 'ACTIVE', memberships: { some: { isPrimary: true, organisation: { type: 'ASSET_MANAGER' } } } } }),
      this.settings.get('policy.makerChecker'),
      this.settings.get('security.sessionMinutes'),
    ]);

    const findings: Array<{ id: string; rule: string; title: string; severity: 'blocking' | 'controlled'; roleKey: string; roleName: string; permissions: string[]; description: string; mitigation: string | null }> = [];
    for (const role of roles) {
      const has = new Set<string>(role.permissions);
      for (const rule of SOD_RULES) {
        const heldByGroup = rule.groups.map((g) => g.filter((p) => has.has(p)));
        if (heldByGroup.every((h) => h.length > 0)) {
          findings.push({ id: `${rule.id}:${role.key}`, rule: rule.id, title: rule.title, severity: rule.severity, roleKey: role.key, roleName: role.name, permissions: heldByGroup.flat(), description: rule.description, mitigation: rule.mitigation(makerChecker) });
        }
      }
    }
    findings.sort((a, b) => (a.severity === b.severity ? a.roleName.localeCompare(b.roleName) : a.severity === 'blocking' ? -1 : 1));

    // `enforced` = the API applies this control today. For the maker-checker rows the control (an approval permission, approval
    // before publication) is always applied; `independent` / `value` / `detail` report the LIVE independent-approver switch.
    const session = formatMinutes(sessionMinutes);
    const policy: Array<{ key: string; label: string; enforced: boolean; value: string; detail: string; setting?: string; independent?: boolean }> = [
      {
        key: 'report-publication',
        label: 'Report publication',
        enforced: true,
        value: makerChecker.reports ? 'Independent checker required' : 'Approval required, same user may approve',
        detail: makerChecker.reports ? 'The approver of a report must differ from its generator; only approved reports can be published.' : 'Only approved reports can be published. The independent-checker rule is switched off in Settings.',
        setting: 'policy.makerChecker.reports',
        independent: makerChecker.reports,
      },
      {
        key: 'onboarding-approval',
        label: 'Onboarding approval',
        enforced: true,
        value: makerChecker.onboarding ? 'Approval permission and independent approver' : 'Dedicated approval permission',
        detail: makerChecker.onboarding
          ? 'Approving, rejecting or reopening an application needs onboarding.approve, and the approver must differ from the reviewer who took the case.'
          : 'Approving, rejecting or reopening an application needs onboarding.approve; review alone cannot decide. The independent-approver rule is switched off in Settings.',
        setting: 'policy.makerChecker.onboarding',
        independent: makerChecker.onboarding,
      },
      {
        key: 'limit-approval',
        label: 'Limit approval',
        enforced: true,
        value: makerChecker.limits ? 'Independent approver required' : 'Approval permission required',
        detail: makerChecker.limits
          ? 'A new or revised limit only goes live when someone other than its author or submitter approves it (limits.approve).'
          : 'A new or revised limit needs limits.approve to go live. The independent-approver rule is switched off in Settings.',
        setting: 'policy.makerChecker.limits',
        independent: makerChecker.limits,
      },
      { key: 'audit-trail', label: 'Audit trail', enforced: true, value: 'Append-only', detail: 'Business events and access denials are recorded and cannot be edited or deleted.' },
      {
        key: 'session-timeout',
        label: 'Session timeout',
        enforced: true,
        value: `${session} (${sessionMinutes} minutes)`,
        detail: `Sessions last ${session} and the length is set in Settings. A change applies to new sign-ins; there is no idle timeout.`,
        setting: 'security.sessionMinutes',
      },
      {
        key: 'order-approval',
        label: 'Order approval',
        enforced: true,
        value: makerChecker.orders ? 'Independent approver required' : 'Approval needed only when a limit requires it',
        detail: makerChecker.orders
          ? 'Every order is approved (orders.approve) by someone other than the person who entered or submitted it. Orders that breach a limit with an approval action always need an independent approver.'
          : 'Orders inside all limits are approved automatically. An order that triggers a limit with an approval action still needs an independent approver (orders.approve). The switch is off in Settings.',
        setting: 'policy.makerChecker.orders',
        independent: makerChecker.orders,
      },
      {
        key: 'nav-lock',
        label: 'NAV lock',
        enforced: true,
        value: makerChecker.performanceLock ? 'Independent approver required' : 'Any approver may lock a prepared return',
        detail: makerChecker.performanceLock
          ? 'An official return is only shown from a locked record. It is prepared (performance.lock) and locked (performance.approve) by someone other than the person who prepared it, and a failed governance check blocks the lock.'
          : 'An official return is only shown from a locked record, prepared (performance.lock) and locked (performance.approve), and a failed governance check blocks the lock. The switch for an independent approver is off in Settings.',
        setting: 'policy.makerChecker.performanceLock',
        independent: makerChecker.performanceLock,
      },
      { key: 'cash-journals', label: 'Cash journals', enforced: false, value: 'Not enforced in the MVP', detail: 'There is no cash ledger or journal approval in this release.' },
      { key: 'bank-details', label: 'Bank detail changes', enforced: false, value: 'Not enforced in the MVP', detail: 'Bank details are captured at onboarding; there is no separate dual-verification step.' },
      { key: 'mfa', label: 'MFA required', enforced: false, value: 'Not enforced in the MVP', detail: 'Multi-factor authentication is out of scope for this release.' },
    ];

    const blocking = findings.filter((f) => f.severity === 'blocking').length;
    return {
      asOf: new Date().toISOString(),
      kpis: {
        activeUsers,
        internalRoles: roles.length,
        sodBlocking: blocking,
        sodControlled: findings.length - blocking,
        policyEnforced: policy.filter((p) => p.enforced).length,
        policyTotal: policy.length,
      },
      capabilities: MATRIX_ORDER.map((code) => ({ code, label: CAPABILITIES[code].label, module: CAPABILITIES[code].module })),
      lockedByRole: { ADMIN: ADMIN_LOCKED },
      sod: { scannedAt: new Date().toISOString(), rulesChecked: SOD_RULES.length, rolesScanned: roles.length, findings },
      policy,
      sessionLength: session,
      sessionMinutes,
    };
  }
}
