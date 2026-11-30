import { Injectable } from '@nestjs/common';
import { APPROVAL_PERMISSIONS, P, type MakerCheckerPolicy, type Permission } from '@nexus/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ADMIN_LOCKED } from '../admin/admin.service';
import { SettingsService } from '../settings/settings.service';

/** Column of the permission matrix a permission belongs to. `other` holds permissions that fit none of the three. */
export type CapabilityAction = 'view' | 'edit' | 'approve' | 'other';

/**
 * Plain-language label, module (row) and action (column) for every permission. Record<Permission,…> keeps this complete
 * when permissions are added: the compiler refuses a new permission that has no place in the matrix.
 */
const CAPABILITIES: Record<Permission, { label: string; module: string; action: CapabilityAction }> = {
  [P.DASHBOARD_VIEW]: { label: 'Command centre', module: 'Workspace', action: 'view' },
  [P.INVESTORS_READ]: { label: 'View clients', module: 'Clients', action: 'view' },
  [P.INVESTORS_MANAGE]: { label: 'Edit client master', module: 'Clients', action: 'edit' },
  [P.SERVICEDESK_MANAGE]: { label: 'Handle service requests and messages', module: 'Clients', action: 'edit' },
  [P.ONBOARDING_READ]: { label: 'Onboarding & KYC', module: 'KYC', action: 'view' },
  [P.ONBOARDING_REVIEW]: { label: 'Review onboarding cases', module: 'KYC', action: 'edit' },
  [P.ONBOARDING_APPROVE]: { label: 'Approve or reject onboarding', module: 'KYC', action: 'approve' },
  [P.PORTFOLIOS_READ]: { label: 'Whole portfolio & holdings', module: 'Investment', action: 'view' },
  [P.PORTFOLIOS_MANAGE]: { label: 'Manage portfolios', module: 'Investment', action: 'edit' },
  [P.HOLDINGS_MANAGE]: { label: 'Edit holdings', module: 'Investment', action: 'edit' },
  [P.PORTFOLIOS_APPROVE]: { label: 'Approve portfolio activation gates', module: 'Investment', action: 'approve' },
  [P.TRANSACTIONS_READ]: { label: 'View investment activity', module: 'Trading', action: 'view' },
  [P.ORDERS_READ]: { label: 'View orders', module: 'Trading', action: 'view' },
  [P.TRANSACTIONS_RECORD]: { label: 'Record transactions', module: 'Trading', action: 'edit' },
  [P.ORDERS_CREATE]: { label: 'Create and submit orders (maker)', module: 'Trading', action: 'edit' },
  [P.ORDERS_EXECUTE]: { label: 'Record fills and cancel orders', module: 'Trading', action: 'edit' },
  [P.ORDERS_APPROVE]: { label: 'Approve or reject orders (checker)', module: 'Trading', action: 'approve' },
  [P.LIMITS_READ]: { label: 'View limit book', module: 'Risk', action: 'view' },
  [P.LIMITS_MANAGE]: { label: 'Draft and edit limits', module: 'Risk', action: 'edit' },
  [P.RISK_MANAGE]: { label: 'Run and save stress scenarios', module: 'Risk', action: 'edit' },
  [P.LIMITS_APPROVE]: { label: 'Approve or retire limits (checker)', module: 'Risk', action: 'approve' },
  [P.CUSTODIAN_READ]: { label: 'Custodian submissions', module: 'Operations', action: 'view' },
  [P.RECON_READ]: { label: 'Reconciliations', module: 'Operations', action: 'view' },
  [P.OPERATIONS_READ]: { label: 'View operations control', module: 'Operations', action: 'view' },
  [P.RECON_RUN]: { label: 'Run reconciliation matching', module: 'Operations', action: 'edit' },
  [P.RECON_RESOLVE]: { label: 'Resolve reconciliation exceptions', module: 'Operations', action: 'edit' },
  [P.OPERATIONS_MANAGE]: { label: 'Manage tasks, settlements, corporate actions', module: 'Operations', action: 'edit' },
  [P.COMPANIES_READ]: { label: 'Portfolio companies', module: 'Private markets', action: 'view' },
  [P.COMPANIES_REVIEW]: { label: 'Review company reporting', module: 'Private markets', action: 'edit' },
  [P.PRIVATEMARKETS_MANAGE]: { label: 'Manage funds and liquidity plan', module: 'Private markets', action: 'edit' },
  [P.CASH_READ]: { label: 'View cash and ledgers', module: 'Cash', action: 'view' },
  [P.CASH_MANAGE]: { label: 'Draft journals, holds, withdrawals and statement imports (maker)', module: 'Cash', action: 'edit' },
  [P.CASH_APPROVE]: { label: 'Approve journals and withdrawals (checker)', module: 'Cash', action: 'approve' },
  [P.NAV_READ]: { label: 'View NAV workbench and runs', module: 'Valuation', action: 'view' },
  [P.NAV_MANAGE]: { label: 'Prepare NAV runs, resolve exceptions and submit (maker)', module: 'Valuation', action: 'edit' },
  [P.NAV_APPROVE]: { label: 'Return/release NAV runs and decide overrides/policies (checker)', module: 'Valuation', action: 'approve' },
  [P.RESEARCH_READ]: { label: 'View issuer research and IC packs', module: 'Research', action: 'view' },
  [P.RESEARCH_MANAGE]: { label: 'Edit valuation models, investment case, filings, analyst notes and IC pack drafts (maker)', module: 'Research', action: 'edit' },
  [P.RESEARCH_APPROVE]: { label: 'Approve IC packs for publication (checker)', module: 'Research', action: 'approve' },
  [P.CASES_READ]: { label: 'View compliance cases', module: 'Compliance', action: 'view' },
  [P.CASES_MANAGE]: { label: 'Manage compliance cases', module: 'Compliance', action: 'edit' },
  [P.DOCUMENTS_READ]: { label: 'View documents', module: 'Documents', action: 'view' },
  [P.DOCUMENTS_MANAGE]: { label: 'Manage documents', module: 'Documents', action: 'edit' },
  [P.REPORTS_READ]: { label: 'View reports', module: 'Reporting', action: 'view' },
  [P.REPORTS_GENERATE]: { label: 'Generate reports', module: 'Reporting', action: 'edit' },
  [P.SCHEDULES_MANAGE]: { label: 'Manage report schedules', module: 'Reporting', action: 'edit' },
  [P.REPORTS_APPROVE]: { label: 'Approve reports (checker)', module: 'Reporting', action: 'approve' },
  [P.REPORTS_PUBLISH]: { label: 'Publish reports to investors', module: 'Reporting', action: 'other' },
  [P.MARKET_IMPORT]: { label: 'Import prices and revalue holdings', module: 'Market data', action: 'edit' },
  [P.PERFORMANCE_LOCK]: { label: 'Prepare official-return lock (maker)', module: 'Performance', action: 'edit' },
  [P.PERFORMANCE_APPROVE]: { label: 'Approve official-return lock (checker)', module: 'Performance', action: 'approve' },
  [P.ADMIN_USERS]: { label: 'Manage users', module: 'Administration', action: 'edit' },
  [P.ADMIN_ROLES]: { label: 'Manage roles & permissions', module: 'Administration', action: 'edit' },
  [P.ADMIN_SETTINGS]: { label: 'System settings', module: 'Administration', action: 'edit' },
  [P.AUDIT_READ]: { label: 'Audit evidence', module: 'Audit', action: 'view' },
  [P.PORTAL_INVESTOR]: { label: 'Investor portal', module: 'Portals', action: 'other' },
  [P.PORTAL_CUSTODIAN]: { label: 'Custodian portal', module: 'Portals', action: 'other' },
  [P.PORTAL_COMPANY]: { label: 'Company portal', module: 'Portals', action: 'other' },
};

const MODULE_ORDER = ['Workspace', 'Clients', 'KYC', 'Investment', 'Trading', 'Risk', 'Operations', 'Private markets', 'Cash', 'Valuation', 'Compliance', 'Documents', 'Reporting', 'Market data', 'Performance', 'Administration', 'Audit'];
const ACTION_ORDER: CapabilityAction[] = ['view', 'edit', 'approve', 'other'];

/** Display order: internal capabilities only (external portal permissions belong to the external roles), by module then column. */
const MATRIX_ORDER: Permission[] = (Object.keys(CAPABILITIES) as Permission[])
  .filter((p) => !p.startsWith('portal.'))
  .sort((a, b) => {
    const ma = MODULE_ORDER.indexOf(CAPABILITIES[a].module);
    const mb = MODULE_ORDER.indexOf(CAPABILITIES[b].module);
    return (ma < 0 ? 99 : ma) - (mb < 0 ? 99 : mb) || ACTION_ORDER.indexOf(CAPABILITIES[a].action) - ACTION_ORDER.indexOf(CAPABILITIES[b].action);
  });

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
  {
    id: 'admin-approval',
    title: 'Administration and approval authority',
    groups: [[P.ADMIN_USERS, P.ADMIN_ROLES, P.ADMIN_SETTINGS], APPROVAL_PERMISSIONS],
    severity: 'blocking',
    description: 'The role can administer access and also approve work. The Administrator has no implicit approval authority: approvals belong to dedicated checker roles.',
    mitigation: () => null,
  },
  {
    id: 'order-create-approve',
    title: 'Create and approve orders',
    groups: [[P.ORDERS_CREATE], [P.ORDERS_APPROVE]],
    severity: 'controlled',
    description: 'The role can both enter an order and approve it.',
    mitigation: (policy) =>
      policy.orders
        ? 'Enforced: the approver of an order must be a different user from the person who entered or submitted it.'
        : 'The independent-approver rule for orders is switched off in Settings. An order that breaches a limit with an approval action still needs an independent approver.',
  },
  {
    id: 'limit-manage-approve',
    title: 'Draft and approve limits',
    groups: [[P.LIMITS_MANAGE], [P.LIMITS_APPROVE]],
    severity: 'controlled',
    description: 'The role can both draft a limit and approve it.',
    mitigation: (policy) =>
      policy.limits
        ? 'Enforced: a limit only goes live when someone other than its author or submitter approves it.'
        : 'The independent-approver rule for limits is switched off in Settings: the author may approve their own limit.',
  },
  {
    id: 'performance-lock-approve',
    title: 'Prepare and approve official-return locks',
    groups: [[P.PERFORMANCE_LOCK], [P.PERFORMANCE_APPROVE]],
    severity: 'controlled',
    description: 'The role can both prepare an official-return lock and approve it.',
    mitigation: (policy) =>
      policy.performanceLock
        ? 'Enforced: the lock must be approved by someone other than the person who prepared it.'
        : 'The independent-approver rule for official-return locks is switched off in Settings.',
  },
  {
    id: 'portfolio-manage-approve',
    title: 'Create and approve portfolios',
    groups: [[P.PORTFOLIOS_MANAGE], [P.PORTFOLIOS_APPROVE]],
    severity: 'controlled',
    description: 'The role can both set up a portfolio and approve its activation gates.',
    mitigation: () => 'Enforced: the approver of an activation gate must be a different user from the person who created the portfolio.',
  },
  {
    id: 'cash-manage-approve',
    title: 'Prepare and approve cash movements',
    groups: [[P.CASH_MANAGE], [P.CASH_APPROVE]],
    severity: 'controlled',
    description: 'The role can both prepare a journal or withdrawal and approve it.',
    mitigation: () => 'Enforced: the approver of a journal or withdrawal must be a different user from the maker.',
  },
  {
    id: 'nav-manage-approve',
    title: 'Prepare and release NAV runs',
    groups: [[P.NAV_MANAGE], [P.NAV_APPROVE]],
    severity: 'controlled',
    description: 'The role can both prepare a NAV run and release it.',
    mitigation: () => 'Enforced: the releaser of a NAV run must be a different user from the preparer and submitter.',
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
      this.prisma.role.findMany({ where: { orgType: 'ASSET_MANAGER' }, select: { id: true, key: true, name: true, permissions: true, isSystem: true } }),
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
      { key: 'cash-journals', label: 'Cash journals and withdrawals', enforced: true, value: 'Independent approver required', detail: 'A manual journal, a reversal or a withdrawal is prepared with cash.manage and posted only when a different user holding cash.approve approves it. Posted journals are immutable: a correction is a reversing journal.', independent: true },
      { key: 'bank-details', label: 'Bank detail changes', enforced: false, value: 'Not enforced in the MVP', detail: 'Bank details are captured at onboarding; there is no separate dual-verification step.' },
      { key: 'mfa', label: 'MFA required', enforced: false, value: 'Not enforced in the MVP', detail: 'Multi-factor authentication is out of scope for this release.' },
    ];

    const blocking = findings.filter((f) => f.severity === 'blocking').length;
    return {
      asOf: new Date().toISOString(),
      kpis: {
        activeUsers,
        internalRoles: roles.length,
        customRoles: roles.filter((r) => !r.isSystem).length,
        sodBlocking: blocking,
        sodControlled: findings.length - blocking,
        policyEnforced: policy.filter((p) => p.enforced).length,
        policyTotal: policy.length,
      },
      capabilities: MATRIX_ORDER.map((code) => ({ code, label: CAPABILITIES[code].label, module: CAPABILITIES[code].module, action: CAPABILITIES[code].action })),
      lockedByRole: { ADMIN: ADMIN_LOCKED },
      sod: {
        scannedAt: new Date().toISOString(),
        rulesChecked: SOD_RULES.length,
        rolesScanned: roles.length,
        findings,
        // the rule definitions, so the permission matrix can warn about an unsaved edit before it is saved
        rules: SOD_RULES.map((r) => ({ id: r.id, title: r.title, severity: r.severity, description: r.description, groups: r.groups, mitigation: r.mitigation(makerChecker) })),
      },
      policy,
      sessionLength: session,
      sessionMinutes,
    };
  }
}
