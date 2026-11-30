import {
  Activity,
  Building2,
  CandlestickChart,
  CreditCard,
  FileText,
  GitCompareArrows,
  KeyRound,
  Landmark,
  LayoutGrid,
  Scale,
  SearchCheck,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { hasPermission, P, type Permission } from '@nexus/shared';

/** Keys of GET /dashboard/nav-counts used for sidebar badges. */
export type BadgeKey = 'applications' | 'submissions' | 'exceptions' | 'reporting' | 'cash';
export type NavCounts = Partial<Record<BadgeKey, number>>;

export interface OsTab {
  label: string;
  href: string;
  perm?: Permission;
  /** exact path match only (e.g. a workspace landing page whose siblings share its prefix) */
  exact?: boolean;
}

export interface OsWorkspace {
  key: string;
  label: string;
  icon: LucideIcon;
  /** landing route when the sidebar item is clicked */
  href: string;
  perm?: Permission;
  /** sidebar section: investment workspaces, control & operations, platform & data */
  group: 'workspace' | 'control' | 'platform';
  /** path prefixes that belong to this workspace (longest match wins across workspaces) */
  match: string[];
  /** badge = sum of these counts */
  badge?: BadgeKey[];
  /** sub-pages shown as a tab bar above the page content */
  tabs?: OsTab[];
}

/**
 * Investment OS navigation: ~10 workspaces, each grouping the existing pages as tabs.
 * Permissions are a UI hint only; the API enforces access on every request.
 */
export const OS_WORKSPACES: OsWorkspace[] = [
  { key: 'today', label: 'Today', icon: LayoutGrid, href: '/internal/dashboard', perm: P.DASHBOARD_VIEW, group: 'workspace', match: ['/internal/dashboard'], badge: ['applications', 'submissions', 'exceptions', 'reporting'] },
  {
    key: 'portfolios',
    label: 'Portfolios',
    icon: Landmark,
    href: '/internal/portfolios',
    perm: P.PORTFOLIOS_READ,
    group: 'workspace',
    match: ['/internal/portfolios', '/internal/holdings', '/internal/activity', '/internal/orders'],
    tabs: [
      { label: 'Portfolios', href: '/internal/portfolios', perm: P.PORTFOLIOS_READ },
      { label: 'Holdings', href: '/internal/holdings', perm: P.PORTFOLIOS_READ },
      { label: 'Orders & execution', href: '/internal/orders', perm: P.TRANSACTIONS_READ },
      { label: 'Investment activity', href: '/internal/activity', perm: P.TRANSACTIONS_READ },
    ],
  },
  { key: 'private-markets', label: 'Private markets', icon: Building2, href: '/internal/private-markets', perm: P.PORTFOLIOS_READ, group: 'workspace', match: ['/internal/private-markets'] },
  { key: 'research', label: 'Research', icon: SearchCheck, href: '/internal/research', perm: P.RESEARCH_READ, group: 'workspace', match: ['/internal/research'] },
  { key: 'risk', label: 'Risk', icon: ShieldCheck, href: '/internal/risk', perm: P.PORTFOLIOS_READ, group: 'workspace', match: ['/internal/risk'] },
  { key: 'performance', label: 'Performance', icon: Activity, href: '/internal/performance', perm: P.PORTFOLIOS_READ, group: 'workspace', match: ['/internal/performance'] },
  {
    key: 'investor-service',
    label: 'Investor service',
    icon: Users,
    href: '/internal/service',
    perm: P.INVESTORS_READ,
    group: 'workspace',
    match: ['/internal/service', '/internal/investors', '/internal/onboarding'],
    badge: ['applications'],
    tabs: [
      { label: 'Service desk', href: '/internal/service', perm: P.INVESTORS_READ },
      { label: 'Investors', href: '/internal/investors', perm: P.INVESTORS_READ },
      { label: 'Onboarding & KYC', href: '/internal/onboarding', perm: P.ONBOARDING_READ },
    ],
  },
  {
    key: 'reports',
    label: 'Reports',
    icon: FileText,
    href: '/internal/reports',
    perm: P.REPORTS_READ,
    group: 'workspace',
    match: ['/internal/reports', '/internal/documents'],
    tabs: [
      { label: 'Library', href: '/internal/reports', perm: P.REPORTS_READ, exact: true },
      { label: 'Investor reports', href: '/internal/reports/investor', perm: P.REPORTS_READ },
      { label: 'Portfolio reports', href: '/internal/reports/portfolio', perm: P.REPORTS_READ },
      { label: 'Documents', href: '/internal/documents', perm: P.DOCUMENTS_READ },
    ],
  },
  { key: 'cash', label: 'Cash', icon: CreditCard, href: '/internal/cash', perm: P.CASH_READ, group: 'control', match: ['/internal/cash'], badge: ['cash'] },
  { key: 'nav', label: 'NAV & valuation', icon: CandlestickChart, href: '/internal/nav', perm: P.NAV_READ, group: 'control', match: ['/internal/nav'] },
  {
    key: 'operations',
    label: 'Operations',
    icon: SlidersHorizontal,
    href: '/internal/operations',
    perm: P.CUSTODIAN_READ,
    group: 'control',
    match: ['/internal/operations', '/internal/companies'],
    badge: ['submissions', 'reporting'],
    tabs: [
      { label: 'Control tower', href: '/internal/operations', perm: P.CUSTODIAN_READ, exact: true },
      { label: 'Custodian submissions', href: '/internal/operations/custodian', perm: P.CUSTODIAN_READ },
      { label: 'Company reporting', href: '/internal/companies/submissions', perm: P.COMPANIES_READ },
      { label: 'Company register', href: '/internal/companies', perm: P.COMPANIES_READ, exact: true },
      { label: 'Market data', href: '/internal/operations/market-data', perm: P.TRANSACTIONS_READ },
    ],
  },
  { key: 'reconciliations', label: 'Reconciliations', icon: GitCompareArrows, href: '/internal/operations/reconciliation', perm: P.RECON_READ, group: 'control', match: ['/internal/operations/reconciliation'], badge: ['exceptions'] },
  {
    key: 'access',
    label: 'Access control',
    icon: KeyRound,
    href: '/internal/admin/roles',
    perm: P.ADMIN_ROLES,
    group: 'platform',
    match: ['/internal/admin/roles', '/internal/admin/users'],
    tabs: [
      { label: 'Roles & permissions', href: '/internal/admin/roles', perm: P.ADMIN_ROLES },
      { label: 'Users', href: '/internal/admin/users', perm: P.ADMIN_USERS },
    ],
  },
  { key: 'settings', label: 'Settings', icon: Settings, href: '/internal/admin/settings', perm: P.ADMIN_SETTINGS, group: 'platform', match: ['/internal/admin/settings'] },
  { key: 'audit', label: 'Audit', icon: Scale, href: '/internal/admin/audit', perm: P.AUDIT_READ, group: 'platform', match: ['/internal/admin/audit'] },
];

/** Sidebar section captions (the order is the display order; reference: Investment workspace, Control & operations). */
export const OS_GROUPS: ReadonlyArray<{ key: OsWorkspace['group']; label: string }> = [
  { key: 'workspace', label: 'Investment workspace' },
  { key: 'control', label: 'Control & operations' },
  { key: 'platform', label: 'Platform & data' },
];

/** A workspace the signed-in role may use, with the pages of it the role may open. */
export interface NavEntry {
  ws: OsWorkspace;
  /** pages shown as links under the workspace (empty for a one-page workspace: the workspace row is the link) */
  pages: OsTab[];
  /** where the workspace row links to (a page the role can open) */
  landing: string;
}

/**
 * The navigation for a role: workspaces filtered by permission, each with the pages the role may open.
 * A workspace with no visible page is hidden. Permissions are a UI hint only; the API enforces every request.
 */
export function resolveNav(permissions: readonly string[] | undefined): NavEntry[] {
  const out: NavEntry[] = [];
  for (const ws of OS_WORKSPACES) {
    if (ws.perm && !hasPermission(permissions, ws.perm)) continue;
    if (!ws.tabs?.length) {
      out.push({ ws, pages: [], landing: ws.href });
      continue;
    }
    const pages = ws.tabs.filter((t) => !t.perm || hasPermission(permissions, t.perm));
    if (pages.length === 0) continue;
    const landing = (pages.find((t) => t.href === ws.href) ?? pages[0]!).href;
    out.push({ ws, pages: pages.length > 1 ? pages : [], landing });
  }
  return out;
}

/**
 * Pages whose money values are control figures or booked line items and must show in their own currency:
 * the display-currency switch does not convert them (see the display currency rule in docs/UI_CLONE.md).
 * Orders and the order ticket, booked investment activity, reconciliation, custodian and company submissions
 * (as reported), and report outputs. Call sites can also opt out one by one with `{ native: true }`.
 */
export const NATIVE_MONEY_PREFIXES: readonly string[] = [
  '/internal/orders',
  '/internal/activity',
  '/internal/cash',
  '/internal/operations/reconciliation',
  '/internal/operations/custodian',
  '/internal/companies',
  '/internal/reports',
];

export function isNativeMoneyPath(pathname: string): boolean {
  return NATIVE_MONEY_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Workspace owning a pathname (longest matching prefix). */
export function matchWorkspace(pathname: string): OsWorkspace | undefined {
  let best: { ws: OsWorkspace; len: number } | undefined;
  for (const ws of OS_WORKSPACES) {
    for (const m of ws.match) {
      if ((pathname === m || pathname.startsWith(`${m}/`)) && (!best || m.length > best.len)) best = { ws, len: m.length };
    }
  }
  return best?.ws;
}

/** Whether a tab is the active one for a pathname (exact tabs only match themselves; otherwise longest prefix among siblings). */
export function activeTab(ws: OsWorkspace, pathname: string): OsTab | undefined {
  let best: OsTab | undefined;
  for (const t of ws.tabs ?? []) {
    const hit = t.exact ? pathname === t.href : pathname === t.href || pathname.startsWith(`${t.href}/`);
    if (hit && (!best || t.href.length > best.href.length)) best = t;
  }
  return best;
}

export { CandlestickChart as OrdersIcon };
