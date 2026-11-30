'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, LogOut, Menu, Minimize2, ShieldCheck, X } from 'lucide-react';
import { hasPermission, initials } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCatClock } from '@/lib/cat-time';
import { DisplayCurrencyBoundary, DisplayCurrencyNotice, DisplayCurrencyProvider, useDisplayCurrency } from '@/lib/display-currency';
import { describeHours, marketOpenAt, usePublicSettings } from '@/lib/public-settings';
import { activeTab, matchWorkspace, OS_GROUPS, resolveNav, type NavCounts, type NavEntry, type OsWorkspace } from '@/lib/os-nav';
import { useLogout, useSession } from '@/lib/session';
import { createViewerPref } from '@/lib/viewer-pref';
import { cn } from '@/lib/utils';
import { Monogram, Wordmark } from '@/components/nx/brand';
import { DropdownMenu, DropdownMenuCheckItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip } from '@/components/ui/menus';
import { CrumbProvider } from '@/components/shell/crumbs';
import { GlobalSearch, NotificationsBell } from '@/components/shell/shared';

const COLLAPSE_KEY = 'nx.os.sidebar.collapsed';
const W_OPEN = '19.5rem';
const W_RAIL = '5.9rem';

/** Workspaces the viewer has folded in the sidebar (everything is expanded by default). Per viewer, localStorage only. */
const navFoldedPref = createViewerPref<string[]>(
  'nx.os.nav.folded',
  [],
  (raw) => {
    try {
      const v: unknown = JSON.parse(raw ?? '[]');
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  },
  (v) => JSON.stringify(v),
);

function badgeFor(ws: OsWorkspace, counts: NavCounts | undefined): number {
  return (ws.badge ?? []).reduce((a, k) => a + (counts?.[k] ?? 0), 0);
}

/* ═══ Sidebar ═══════════════════════════════════════════════════════════════ */
/** "14:05" in CAT (the platform's reporting clock), never the viewer's or the server's local zone. */
const catHm = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Harare', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));

function ServicesStatus() {
  const q = useQuery({ queryKey: ['os-health'], queryFn: () => api<{ status: string }>('/health'), refetchInterval: 60_000, retry: false });
  const ok = q.data?.status === 'ok';
  // Any clock-derived text is only produced after mount (null on the server and while hydrating), otherwise the server's
  // time / timezone and the browser's would differ in the HTML and React would throw hydration error #418 on every load.
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const syncedAt = q.dataUpdatedAt || now;
  const label = q.isLoading ? 'Checking services…' : ok ? 'All services operational' : 'Service degraded';
  const sync = now === null || syncedAt === null || now - syncedAt < 90_000 ? 'Last sync just now' : `Last sync ${catHm(syncedAt)} CAT`;
  return (
    <div className="flex items-start gap-2.5 px-1">
      <span className={cn('mt-[7px] size-2 shrink-0 rounded-full', q.isLoading ? 'bg-ink-3' : ok ? 'bg-success' : 'bg-danger')} />
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[13px] font-bold text-foreground">{label}</div>
        <div className="text-[12px] text-muted-foreground">{sync}</div>
      </div>
    </div>
  );
}

const CAPTION = 'px-2 pb-1.5 pt-3.5 text-[11.5px] font-extrabold uppercase tracking-[0.12em] text-[#6d7785]';

function NavBadge({ count, active }: { count: number; active: boolean }) {
  return <span className={cn('num grid min-w-[26px] shrink-0 place-items-center rounded-[8px] px-1.5 py-[3px] text-[12px] font-bold', active ? 'bg-white text-[#2052dc]' : 'bg-[#f1f3f7] text-[#333]')}>{count}</span>;
}

function SidebarContent({ collapsed, onToggle, onNavigate }: { collapsed: boolean; onToggle?: () => void; onNavigate?: () => void }) {
  const pathname = usePathname();
  const session = useSession();
  const nav = React.useMemo(() => resolveNav(session.data?.permissions), [session.data?.permissions]);
  const counts = useQuery({ queryKey: ['nav-counts'], queryFn: () => api<NavCounts>('/dashboard/nav-counts'), refetchInterval: 60_000, retry: false });
  const current = matchWorkspace(pathname);
  const folded = navFoldedPref.use();
  const scrollerRef = React.useRef<HTMLDivElement>(null);

  // The expanded list is long: keep the page you are on in view inside the sidebar's own scroll area.
  React.useEffect(() => {
    try {
      scrollerRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
    } catch {
      /* cosmetic only */
    }
  }, [pathname, session.isLoading]);

  // Moving into a workspace the viewer had folded opens it again, so the page you are on is always visible.
  React.useEffect(() => {
    if (current && folded.includes(current.key)) navFoldedPref.set(folded.filter((k) => k !== current.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key]);

  const toggleFold = (key: string) => navFoldedPref.set(folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key]);

  /** Collapsed rail: an icon per workspace with a tooltip. */
  const renderRail = ({ ws, landing }: NavEntry) => {
    const active = current?.key === ws.key;
    const count = badgeFor(ws, counts.data);
    const target = ws.key === 'investor-service' ? '/internal/service?tab=requests' : landing;
    return (
      <li key={ws.key}>
        <Tooltip content={ws.label}>
          <Link
            href={target}
            onClick={onNavigate}
            aria-label={ws.label}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'group relative mx-auto flex size-[44px] items-center justify-center rounded-[12px] border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 [@media(max-height:820px)]:size-[38px]',
              active ? 'border-[#d3e0ff] bg-[#eef3ff]' : 'border-transparent hover:bg-[#f3f6fb]',
            )}
          >
            <ws.icon className={cn('size-[19px] shrink-0', active ? 'text-[#245cff]' : 'text-[#2b3340] group-hover:text-foreground')} strokeWidth={1.7} />
            {count > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-[#245cff]" />}
          </Link>
        </Tooltip>
      </li>
    );
  };

  /** Expanded sidebar: a workspace row; workspaces with several pages list them as links underneath (fold with the chevron). */
  const renderEntry = ({ ws, pages, landing }: NavEntry) => {
    const active = current?.key === ws.key;
    const count = badgeFor(ws, counts.data);
    const target = ws.key === 'investor-service' ? '/internal/service?tab=requests' : landing;
    const rowBase = 'group relative flex h-[44px] items-center rounded-[12px] border text-[14.5px] font-medium transition-colors [@media(max-height:820px)]:h-[38px]';
    const linkFocus = 'outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

    if (pages.length === 0) {
      return (
        <li key={ws.key}>
          <Link
            href={target}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(rowBase, 'gap-3 px-3', linkFocus, active ? 'border-[#d3e0ff] bg-[#eef3ff] font-semibold text-[#2052dc]' : 'border-transparent text-[#111827] hover:bg-[#f3f6fb]')}
          >
            <ws.icon className={cn('size-[19px] shrink-0', active ? 'text-[#245cff]' : 'text-[#2b3340] group-hover:text-foreground')} strokeWidth={1.7} />
            <span className="min-w-0 flex-1 truncate">{ws.label}</span>
            {count > 0 && <NavBadge count={count} active={active} />}
          </Link>
        </li>
      );
    }

    const open = !folded.includes(ws.key);
    const listId = `nav-${ws.key}`;
    const page = active ? activeTab({ ...ws, tabs: pages }, pathname) : undefined;
    return (
      <li key={ws.key}>
        <div className={cn(rowBase, 'pr-1.5', active ? 'border-[#e3ecff] bg-[#f6f9ff] font-semibold text-[#2052dc]' : 'border-transparent text-[#111827] hover:bg-[#f3f6fb]')}>
          <Link href={target} onClick={onNavigate} className={cn('flex h-full min-w-0 flex-1 items-center gap-3 rounded-[12px] pl-3 pr-1', linkFocus)}>
            <ws.icon className={cn('size-[19px] shrink-0', active ? 'text-[#245cff]' : 'text-[#2b3340] group-hover:text-foreground')} strokeWidth={1.7} />
            <span className="min-w-0 flex-1 truncate">{ws.label}</span>
          </Link>
          {count > 0 && <NavBadge count={count} active={false} />}
          <button
            type="button"
            onClick={() => toggleFold(ws.key)}
            aria-expanded={open}
            aria-controls={listId}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${ws.label}`}
            className={cn('ml-1 grid size-[28px] shrink-0 place-items-center rounded-[9px] text-[#4b5870] hover:bg-white/80 hover:text-foreground', linkFocus)}
          >
            <ChevronDown className={cn('size-4 transition-transform', !open && '-rotate-90')} />
          </button>
        </div>
        {open && (
          <ul id={listId} aria-label={`${ws.label} pages`} className="mb-1 ml-[21px] mt-0.5 space-y-0.5 border-l border-[#e3e9f1] pl-2.5">
            {pages.map((p) => {
              const on = page?.href === p.href;
              return (
                <li key={p.href}>
                  <Link
                    href={p.href}
                    onClick={onNavigate}
                    aria-current={on ? 'page' : undefined}
                    className={cn('flex h-[34px] items-center rounded-[10px] border px-2.5 text-[13.5px] transition-colors [@media(max-height:820px)]:h-[30px]', linkFocus, on ? 'border-[#d3e0ff] bg-[#eef3ff] font-semibold text-[#2052dc]' : 'border-transparent font-medium text-[#3b4658] hover:bg-[#f3f6fb] hover:text-foreground')}
                  >
                    <span className="truncate">{p.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  };

  const groups = OS_GROUPS.map((g) => ({ ...g, entries: nav.filter((e) => e.ws.group === g.key) })).filter((g) => g.entries.length > 0);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[linear-gradient(180deg,#ffffff,#fbfcfd)]">
      <div className={cn('flex shrink-0 items-center border-b border-[#e6ebf2]', collapsed ? 'h-[66px] justify-center' : 'h-[74px] px-5')}>
        {collapsed ? (
          <div className="text-center leading-none">
            <div className="text-[26px] font-extrabold tracking-[-0.06em] text-[#1b2f5e]">ma</div>
            <div className="mt-0.5 text-[6px] font-bold tracking-[0.14em] text-ink-3">INVESTIN</div>
          </div>
        ) : (
          <Wordmark large subtitle="INVESTMENT MANAGEMENT ERP" />
        )}
      </div>

      <div ref={scrollerRef} className="nx-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-3">
        {!collapsed && (
          <div className="mb-1 flex items-center gap-2.5 rounded-[12px] border border-[#bfe0f5] border-l-[4px] border-l-[#0a9fe1] bg-[#f3f9ff] px-3 py-2 [@media(max-height:820px)]:hidden">
            <span className="size-2.5 shrink-0 rounded-full bg-success" />
            <div className="leading-tight">
              <div className="text-[13.5px] font-bold">Investment OS</div>
              <div className="text-[12.5px] text-muted-foreground">Institutional platform</div>
            </div>
          </div>
        )}
        {collapsed && <div className="mb-3 flex justify-center"><span className="size-2.5 rounded-full bg-success" /></div>}

        {session.isLoading ? (
          <div className="space-y-2 pt-2" aria-hidden>
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className={cn('animate-pulse rounded-[12px] bg-surface-sunken', collapsed ? 'mx-auto size-[44px]' : 'h-[44px]')} />
            ))}
          </div>
        ) : (
          groups.map((g, i) => (
            <nav key={g.key} aria-label={g.label}>
              {collapsed ? i > 0 ? <div className="mx-3 my-3 h-px bg-[#e6ebf2]" /> : null : <div className={cn(CAPTION, i === 0 && 'pt-1.5')}>{g.label}</div>}
              <ul className={cn('space-y-1', collapsed && 'space-y-1.5')}>{g.entries.map(collapsed ? renderRail : renderEntry)}</ul>
            </nav>
          ))
        )}
      </div>

      <div className="shrink-0 border-t border-[#e6ebf2] p-3">
        {!collapsed && <div className="[@media(max-height:820px)]:hidden"><ServicesStatus /></div>}
        {onToggle && (
          <button
            onClick={onToggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={cn('grid size-[38px] place-items-center rounded-[12px] border border-[#dde4ed] bg-white text-[#111827] shadow-[0_1px_2px_rgba(16,32,64,0.05)] outline-none transition-colors hover:bg-[#f9fbfd] focus-visible:ring-2 focus-visible:ring-primary/40', collapsed ? 'mx-auto' : 'mt-2 [@media(max-height:820px)]:mt-0')}
          >
            {collapsed ? <ChevronRight className="size-[18px]" /> : <ChevronLeft className="size-[18px]" />}
          </button>
        )}
      </div>
    </div>
  );
}

/* ═══ Top bar ═══════════════════════════════════════════════════════════════ */
function MarketStatus() {
  const clock = useCatClock();
  const { hours } = usePublicSettings();
  if (!clock) return <div className="hidden h-[40px] w-[150px] xl:block" aria-hidden />;
  // trading window comes from the Market hours setting (falls back to the shared defaults while loading or on error)
  const open = marketOpenAt(hours, new Date());
  return (
    <div className="hidden items-center gap-2.5 xl:flex" title={`Trading window: ${describeHours(hours)}`}>
      <span className={cn('size-2.5 rounded-full', open ? 'bg-success' : 'bg-[#9ba7b8]')} />
      <div className="leading-tight">
        <div className="text-[13.5px] font-bold">{hours.label} market {open ? 'open' : 'closed'}</div>
        <div className="num text-[12.5px] text-muted-foreground">{clock.time} CAT</div>
      </div>
    </div>
  );
}

function ViewingAs() {
  const { data: user } = useSession();
  const logout = useLogout();
  if (!user) return <div className="h-10 w-40 animate-pulse rounded-lg bg-surface-sunken" />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/40 lg:block" aria-label="Role and profile">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[#2d3748]">Viewing as</div>
          <div className="mt-0.5 flex items-center gap-2 text-[15px] font-semibold">
            {user.role.name} <ChevronDown className="size-4 text-[#111827]" />
          </div>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[250px]">
        <DropdownMenuLabel>Signed-in role</DropdownMenuLabel>
        <div className="flex items-center gap-2 px-2.5 pb-2 text-[13px] font-semibold">
          <ShieldCheck className="size-4 text-primary" /> {user.role.name}
        </div>
        <div className="px-2.5 pb-2 text-[11.5px] leading-snug text-muted-foreground">Your role is set by an administrator. Permissions are enforced by the server on every request.</div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void logout()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserChip() {
  const { data: user } = useSession();
  const logout = useLogout();
  if (!user) return <div className="size-11 animate-pulse rounded-xl bg-surface-sunken" />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-3 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/40" aria-label="User menu">
          <span className="grid size-[40px] shrink-0 place-items-center rounded-[12px] bg-[#143463] text-[14px] font-bold text-white">{initials(user.name)}</span>
          <span className="hidden min-w-0 leading-tight 2xl:block">
            <span className="block truncate text-[14.5px] font-bold">{user.name}</span>
            <span className="block truncate text-[12.5px] text-muted-foreground">{user.role.name}</span>
          </span>
          <ChevronDown className="hidden size-4 text-muted-foreground 2xl:block" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[250px]">
        <div className="px-2.5 pb-2 pt-1.5">
          <div className="text-[13px] font-semibold">{user.name}</div>
          <div className="text-[11.5px] text-muted-foreground">{user.email}</div>
          <div className="mt-1 text-[11.5px] text-muted-foreground">{user.organisation.name}</div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void logout()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Display currency switch: USD by default; converts the aggregate amounts shown in the internal app (see lib/display-currency.tsx). */
function CurrencySwitch() {
  const { currency, options, nativePage, setCurrency } = useDisplayCurrency();
  const active = currency !== 'USD';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={`Display currency: ${currency}`}
          title={nativePage ? 'Display currency (this page shows amounts in their own currency)' : 'Display currency'}
          className={cn('flex h-[40px] items-center gap-1.5 rounded-[12px] border px-3 text-[14px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', active ? 'border-[#d9e1ff] bg-[#f2f5ff] text-[#2949c7] hover:bg-[#e8eeff]' : 'border-[#dde4ed] bg-white shadow-[0_1px_2px_rgba(16,32,64,0.04)] hover:bg-[#f9fbfd]')}
        >
          <span className="num">{currency}</span>
          <ChevronDown className="size-4 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[260px]">
        <DropdownMenuLabel>Display currency</DropdownMenuLabel>
        {options.map((o) => (
          <DropdownMenuCheckItem key={o.code} checked={o.code === currency} onCheckedChange={() => setCurrency(o.code)}>
            <span className="num text-[13px] font-semibold">{o.code}</span>
            <span className="num ml-auto pl-4 text-[11.5px] text-muted-foreground">{o.code === 'USD' ? 'base' : `${Number(o.rate.toPrecision(5))} per US$ 1`}</span>
          </DropdownMenuCheckItem>
        ))}
        <DropdownMenuSeparator />
        <div className="px-2.5 pb-2 pt-1 text-[11.5px] leading-snug text-muted-foreground">
          {nativePage
            ? 'This page shows every amount in its own currency; the switch is not applied here.'
            : 'Amounts are converted from each record’s own currency at the indicative presentation rates, for display only. Valuations and records never change.'}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Topbar({ onMenu, focus, onFocus }: { onMenu: () => void; focus: boolean; onFocus: () => void }) {
  const { data: user } = useSession();
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  // "Go to" entries are the pages this role may open (same filter as the sidebar)
  const pages = React.useMemo(() => resolveNav(user?.permissions).flatMap(({ ws, pages: p, landing }) => (p.length ? p.map((t) => ({ label: t.label, href: t.href })) : [{ label: ws.label, href: landing }])), [user?.permissions]);
  return (
    <header className="sticky top-0 z-30 flex h-[68px] items-center gap-3 border-b border-[#e3e9f1] bg-white/90 px-4 backdrop-blur-md lg:px-6">
      <button onClick={onMenu} aria-label="Open navigation" className="grid size-[40px] place-items-center rounded-[12px] border border-[#dde4ed] bg-white lg:hidden">
        <Menu className="size-5" />
      </button>

      <button
        onClick={() => setPaletteOpen(true)}
        aria-label="Search"
        className="flex h-[40px] w-full max-w-[520px] items-center gap-3 rounded-[12px] border border-[#dfe5ec] bg-white px-4 text-left text-[14px] text-[#6d7a8f] shadow-[0_1px_2px_rgba(16,32,64,0.03)] outline-none transition-colors hover:border-[#c8d3e2] focus-visible:ring-[3px] focus-visible:ring-primary/15"
      >
        <svg viewBox="0 0 24 24" className="size-[19px] text-[#111827]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <span className="flex-1 truncate">Search anything…</span>
        <kbd className="hidden rounded-[8px] border border-[#dfe5ec] bg-[#f9fbfd] px-2 py-0.5 text-[12px] font-bold text-[#4a5568] sm:block">⌘ K</kbd>
      </button>
      <GlobalSearch pages={pages} open={paletteOpen} onOpenChange={setPaletteOpen} hideTrigger />

      <div className="ml-auto flex items-center gap-3 xl:gap-4">
        <button onClick={() => setPaletteOpen(true)} className="hidden h-[40px] items-center rounded-[12px] border border-[#dde4ed] bg-white px-3.5 text-[14px] font-bold shadow-[0_1px_2px_rgba(16,32,64,0.04)] hover:bg-[#f9fbfd] xl:flex" aria-label="Open command palette">
          ⌘K
        </button>
        <button
          onClick={onFocus}
          aria-pressed={focus}
          title="Focus mode hides the sidebar"
          className={cn('hidden h-[40px] items-center gap-2.5 rounded-[12px] border px-4 text-[14px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 lg:flex', focus ? 'border-[#245cff] bg-[#245cff] text-white' : 'border-[#d9e1ff] bg-[#f2f5ff] text-[#2949c7] hover:bg-[#e8eeff]')}
        >
          <span className={cn('size-2.5 rounded-full', focus ? 'bg-white' : 'bg-[#245cff]')} /> Focus
        </button>
        <CurrencySwitch />
        <MarketStatus />
        <span className="hidden h-9 w-px bg-[#e3e9f1] xl:block" />
        <NotificationsBell />
        <span className="hidden h-9 w-px bg-[#e3e9f1] lg:block" />
        <ViewingAs />
        <Monogram className="hidden size-[40px] rounded-[12px] shadow-[0_6px_14px_-6px_rgba(35,88,238,0.6)] lg:block" />
        <UserChip />
      </div>
    </header>
  );
}

/* ═══ Workspace tab bar (pages of the current workspace) ════════════════════ */
function WorkspaceTabs() {
  const pathname = usePathname();
  const { data: user, isLoading } = useSession();
  const ws = matchWorkspace(pathname);
  // reserve the bar's height while the role loads so the page does not jump down when the tabs appear
  if (isLoading && ws && (ws.tabs?.length ?? 0) > 1) return <div className="mb-5 h-[50px] w-full max-w-[560px] animate-pulse rounded-[14px] bg-surface-sunken" aria-hidden />;
  const tabs = (ws?.tabs ?? []).filter((t) => !t.perm || hasPermission(user?.permissions, t.perm));
  if (!ws || tabs.length < 2) return null;
  const current = activeTab(ws, pathname);
  return (
    <nav aria-label={`${ws.label} sections`} className="nx-scroll mb-5 flex max-w-full gap-1 overflow-x-auto rounded-[14px] border border-[#e1e7f0] bg-[#fbfcfe] p-1.5 sm:inline-flex">
      {tabs.map((t) => {
        const active = current?.href === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cn('shrink-0 rounded-[10px] px-[18px] py-[9px] text-[14px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40', active ? 'bg-white font-bold text-foreground shadow-[0_1px_3px_rgba(16,32,64,0.1)]' : 'font-semibold text-[#4b5870] hover:text-foreground')}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/* ═══ Shell ═════════════════════════════════════════════════════════════════ */
/** Internal "Investment OS" workspace shell (replaces InternalShell). `.os-root` activates the OS theme tokens. */
export function OsShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [focus, setFocus] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const pathname = usePathname();
  const closeRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === '1');
    } catch {
      /* per-viewer convenience only */
    }
  }, []);
  React.useEffect(() => setMobileOpen(false), [pathname]);

  // Mobile drawer: Escape closes it, focus moves in on open and returns to the opener on close.
  React.useEffect(() => {
    if (!mobileOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    closeRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [mobileOpen]);

  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });

  const width = focus ? '0px' : collapsed ? W_RAIL : W_OPEN;

  return (
    <CrumbProvider>
      <DisplayCurrencyProvider>
        <div className="os-root" style={{ ["--os-sidebar" as string]: width }}>
          <aside
            className={cn('fixed inset-y-0 left-0 z-40 hidden overflow-hidden border-r border-[#d7e0ec] bg-white transition-[width,transform] duration-200 lg:block', focus && '-translate-x-full')}
            style={{ width: collapsed ? W_RAIL : W_OPEN }}
          >
            <SidebarContent collapsed={collapsed} onToggle={toggle} />
          </aside>

          {mobileOpen && (
            <div className="fixed inset-0 z-50 lg:hidden">
              <div className="absolute inset-0 animate-fade-in bg-[#0b1420]/45" onClick={() => setMobileOpen(false)} />
              <aside role="dialog" aria-modal="true" aria-label="Navigation" className="absolute inset-y-0 left-0 w-[300px] max-w-[88vw] animate-fade-in bg-white shadow-[var(--shadow-drawer)]">
                <SidebarContent collapsed={false} onNavigate={() => setMobileOpen(false)} />
                <button ref={closeRef} onClick={() => setMobileOpen(false)} aria-label="Close navigation" className="absolute right-3 top-4 grid size-9 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-primary/40">
                  <X className="size-5" />
                </button>
              </aside>
            </div>
          )}

          <div className="transition-[margin] duration-200 lg:ml-[var(--os-sidebar)]">
            <Topbar onMenu={() => setMobileOpen(true)} focus={focus} onFocus={() => setFocus((f) => !f)} />
            {focus && (
              <button onClick={() => setFocus(false)} className="fixed bottom-5 left-5 z-40 hidden items-center gap-2 rounded-[12px] border border-[#dde4ed] bg-white px-3.5 py-2.5 text-[13px] font-bold shadow-[var(--shadow-pop)] hover:bg-[#f9fbfd] lg:flex">
                <Minimize2 className="size-4" /> Exit focus
              </button>
            )}
            <main className="mx-auto w-full max-w-[1800px] animate-fade-in px-4 pb-16 pt-6 lg:px-7">
              <WorkspaceTabs />
              <DisplayCurrencyNotice />
              <DisplayCurrencyBoundary>{children}</DisplayCurrencyBoundary>
            </main>
          </div>
        </div>
      </DisplayCurrencyProvider>
    </CrumbProvider>
  );
}
