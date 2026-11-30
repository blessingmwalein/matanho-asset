# UI clone: "Investment OS" internal workspace

Goal: make the **internal workspace** look and behave like the 11 reference screenshots in `docs/ui-reference/` (colours, type, cards, buttons, charts) while keeping every existing feature working. The investor, custodian, company and onboarding portals are **not** part of this and must not change.

Read `docs/CONVENTIONS.md` first (API/web patterns, scoping, ownership rules still apply). Standing instruction: **no tests, no running tests**; compile checks only.

## 1. Screenshot map (open the PNG with `Read` and match it closely)

| File | Page | Route | Owner |
|---|---|---|---|
| `01-dashboard.png` | Global Investment Office | `/internal/dashboard` | A |
| `03-portfolios.png` | Whole Portfolio | `/internal/portfolios` | A |
| `07-investor-service.png` | Investor Services | `/internal/service` (+ `/internal/investors`, `/internal/onboarding` restyled) | A |
| `08-reports-bi.png` | Reports & BI | `/internal/reports` (+ investor/portfolio reports, documents restyled) | A |
| `10-reconciliations.png` | Reconciliations | `/internal/operations/reconciliation` | B |
| `09-operations.png` | Operations Control | `/internal/operations` (+ custodian submissions, company register/submissions restyled) | B |
| `11-rbac.png` | RBAC & Controls | `/internal/admin/roles` (+ users, settings, `/internal/admin/audit`) | B |
| `02-private-markets.png` | Private Markets | `/internal/private-markets` | C |
| `06-performance.png` | Performance | `/internal/performance` | C |
| `04-orders-execution.png` | Orders & Execution | `/internal/orders` | D |
| `05-risk-compliance.png` | Risk & Compliance | `/internal/risk` | D |

Screenshots are 1920px wide at 1x: treat their pixel sizes as CSS pixels. `02`, `05`, `11` are tall pages; scroll through them in sections.

## 2. What already exists (Wave 0, built by the lead; do not rebuild)

- **Shell:** `components/os/os-shell.tsx` (`OsShell`: sidebar, top bar, Focus mode, workspace tab bar). Wired in `app/(internal)/layout.tsx`. Navigation config: `lib/os-nav.ts` (workspaces + tabs). Every page of a multi-page workspace automatically gets the tab bar; pages must **not** render their own copy.
- **Theme:** `:root:has(.os-root)` in `globals.css` (scoped; external portals untouched). Palette: primary `#2358ee`, accent/eyebrow `#245cff`, violet `#7357f6`, teal `#08a8ba`, amber `#e49719`, red `#e24c63`, grey `#9ba7b8`, benchmark line `#7c899b`, success `#087f5b`, navy card `#113258`, canvas `#f5f7fb`, card border `#dde4ed`, card radius 14px. Utility classes: `os-card`, `os-eyebrow`, `os-label`. Existing `Panel`, `KpiStrip`, `DataTable` pick up radius/shadow/table-header changes automatically (`os-root table[data-nx-table]`).
- **Building blocks** (`components/os/os-ui.tsx`): `OsPageHeader` (accent bar + eyebrow + title + actions; `live` appends the CAT clock), `OsButton tone="primary|secondary"` (44px page-header buttons), `OsCard`/`OsCardHeader`/`OsCardBody`, `OsKpiCard` (label, value, sub, sparkline, `tint="pink"`, `indicative`), `ScopeChips`, `PillTabs`, `UnderlineTabs`, `OsSegmented` (1M/3M/YTD/1Y, Base/Downside/Upside), `StatusChip` (amber/green/red/blue/violet/grey), `IndicativeTag`, `GlanceStrip` (navy lead cell + 4 metric cells), `Sparkline`, `waveFrom`, `OsLink`, `OS_COLORS`, `OS_SERIES`.
- **Charts** (`components/os/os-charts.tsx`): `PerformanceCompare` (cumulative % vs benchmark, auto drawdown band, end-value pills, crosshair tooltip), `performanceStats`, `OS_PERIODS`, `OsDonut` (hover-linked legend), `HeadroomBars`. Older reusable charts remain in `components/nx/charts.tsx` (`sliceForPeriod`, `PerformancePoint`, `Sparkline`, `StatusBars`, …). Anything else (candlesticks, heatmap, composed cashflow, scenario bars, stacked bars) is built by the page owner under `components/features/<area>/` with Recharts or SVG. Charts must be **interactive**: hover tooltips, working period/scenario toggles, legend/slice highlighting, click-throughs where the screenshot implies them.
- **Existing app components to reuse:** `DataTable`, `Sheet`, `Dialog`, `ConfirmDialog`, form fields, `useListState`, `api()`, `Paged`, status components, `DocumentSheet`, etc. (see CONVENTIONS §1).
- **API scaffold:** `apps/api/src/modules/insights/` (already registered): one `<page>.controller.ts` + `<page>.service.ts` stub per page (`dashboard, portfolios, service-desk, reports-bi, operations, private-markets, orders, risk, performance, access`) and `sample-data.ts`. Fill **your** stubs; do not edit `insights.module.ts` (already lists all) or another page's stub.

## 3. Data rules (important)

1. **Real first.** Compute from Prisma wherever the MVP data supports it: AUM, portfolio value, NAV series (`PortfolioValuation`), holdings and weights, cash, allocation, commitments/NAV/unfunded/IRR, capital calls, transactions, custodian submissions, reconciliation items/exceptions, applications, documents, notifications, users/roles/permissions, audit events.
2. **Indicative second.** Where the screenshot shows data the MVP has no engine or table for (VaR, stress, factor scores, liquidity forecasts, mandate limits, Brinson attribution, OHLC candles, settlement exposure, workload by hour, extra private vehicles, …) produce it in `modules/insights/sample-data.ts` helpers (deterministic: `seeded`, `walk`, `hashSeed`; policy thresholds in `POLICY_LIMITS`) and return it inside a block wrapped with `indicative({...})`. The UI shows `<IndicativeTag />` on every such card/KPI. Never place sample values inside an unflagged block, and never call sample data "real" in copy.
3. No Prisma schema change, no re-seed required. Existing seed data already contains what the pages need.
4. Every new route has `@Perms(...)` using existing permission constants (e.g. `P.PORTFOLIOS_READ`, `P.REPORTS_READ`, `P.RECON_READ`, `P.INVESTORS_READ`, `P.ADMIN_ROLES`). Response numbers: money as strings from Decimals, display via `@nexus/shared` formatters.
5. **Phase 3 update:** most "indicative" blocks listed above are now real backend modules (limits, settings, market data, VaR, orders, liquidity, performance, operations, cases, service desk, schedules); see `MVP_SCOPE.md` for the status table and what is still indicative, and `docs/ADDING_A_MODULE.md` for how they were built. There is still no broker connectivity (order fills are entered manually), no accounting module, and the page copy must not claim live execution. An "official return" appears only from a locked, independently approved record.

## 4. Visual spec cheat-sheet (verify against the PNG, the PNG wins)

- Body text 14–14.5px; table text 13.5px; KPI value 30px/800 with tabular numerals; KPI label 11.5px/800 uppercase tracked; card title 20px/800 with a blue 12px/800 tracked eyebrow above; muted text `#5a677c`/`#6d7a8f`.
- Cards: white, 1px `#dde4ed`, radius 14px, soft shadow (`os-card`); inner padding ~22px; grids with 16px gaps; page padding ~28px.
- Page header: 4px blue accent bar, eyebrow, 30px/800 title, optional muted description, right-aligned `OsButton`s (one `primary`).
- KPI row: six `OsKpiCard`s (`grid grid-cols-2 xl:grid-cols-6 gap-4`) with sparklines in blue, blue, violet, teal, amber, red.
- Charts: blue line `#2864ff` 3px with a soft area fill, grey benchmark `#7c899b`, light grid `#e8edf4`, axis labels `#4a5568` 12.5px semibold; donut ring thickness ~32%; progress/headroom bars 10px with indigo gradient / amber / teal.
- Status chips: bordered 8px radius, tinted fill (`StatusChip`). Workflow dots: red `#d23d54`, amber `#d88c16`, blue `#315feb`, grey `#8a98aa`.
- Responsive: stack at <1280px; tables scroll horizontally; the screenshots are desktop-first.

## 5. Workflow rules for agents

- Read your screenshot(s) with the `Read` tool before building each page, then compare section by section (layout, spacing, colours, copy tone, chart type). Use realistic labels from the screenshot where our data matches; use our real data and names otherwise (Horizon Pension Fund, BGF-001, DLTA.ZW, …).
- **Keep all existing functionality** on restyled pages (filters, dialogs, actions, permissions, deep links such as `?doc=`). Detail pages (investor, onboarding review, portfolio detail, document sheet, company review) are restyled mainly through the theme; adjust their headers to `OsPageHeader`/`OsCard` where it is cheap, but do not rewrite their logic.
- Existing routes stay valid. New routes are listed in the map above.
- Compile checks only: `npx tsc --noEmit -p apps/api/tsconfig.json` and `cd apps/web && npx tsc --noEmit`. Ignore errors in files you don't own (other agents run concurrently). No tests, servers, seeds, migrations, `next build`, Playwright, or `npm install`.
- Edit only files you own: your pages under `app/(internal)/internal/…`, your feature folders `components/features/<area>/`, your `modules/insights/<page>.*` stubs, and the existing API modules named in your assignment. Shared files (`components/os/*`, `components/nx/*`, `components/ui/*`, `lib/*`, `globals.css`, `os-nav.ts`) belong to the lead: if you need a change, make the smallest possible fix and list it in your final report.
- Final report: under 250 words: routes and endpoints done, indicative blocks, anything unfinished, any shared file touched.

## 6. Density (page-zoom feel)

The screenshots are 1920px designs, so on smaller viewports the same pixel sizes feel like a ~125% page zoom. One control scales the **internal workspace only**:

- `apps/web/postcss-px-to-rem.cjs` rewrites every `Npx` (2px and up, outside `html` rules) in the compiled CSS to `rem` (base 14px), so default sizes are unchanged everywhere.
- `globals.css`: `html:has(.os-root) { font-size: 12px; }` lowers the root size while the internal shell is mounted. **Tune here:** `11px` ≈ 79% (denser), `12px` ≈ 86% (default), `13px` ≈ 93%, `14px` = original. The investor, custodian, company and onboarding portals keep a 14px root and are unaffected.
- Sidebar widths are `rem` (`W_OPEN`, `W_RAIL` in `components/os/os-shell.tsx`). On viewports shorter than 820px tall the sidebar tightens further (hides the "Investment OS" card and service status, smaller items) so nearly every workspace link fits without scrolling.
- Not scaled (raw pixels by design): SVG text and inline `style={{ height: 380 }}`-type sizes inside charts. Prefer `rem`/Tailwind sizes in new code.
- Restart `npm run dev` after changing `postcss.config.mjs` or the plugin (PostCSS config is not hot-reloaded).

## 7. Sidebar, display currency and shell rules (Consolidation Wave 1)

### Sidebar (client rulings D-UI-1, D-UI-2, D-UI-4)
- **No "All workspaces" popover.** `lib/os-nav.ts` `resolveNav(permissions)` returns the workspaces the signed-in role may use, each with the pages of it the role may open (workspace `perm` AND page `perm`). A workspace with no visible page is hidden. A workspace with several pages shows them as links under its row; a one-page workspace is just the link.
- Sections follow V1: **Investment workspace**, **Control & operations**, **Platform & data** (`OS_GROUPS`, `OsWorkspace.group`). Count badges sit on the workspace row.
- **Everything is expanded by default.** Each multi-page workspace has a chevron to fold it; the folded set is remembered per viewer in `localStorage` (`nx.os.nav.folded`, try/catch, never required, `lib/viewer-pref.ts`). Navigating into a folded workspace opens it again.
- The collapsed rail (icon per workspace + tooltip) and the mobile drawer (same content, Escape closes it, focus moves in and back) are unchanged in look. The sidebar stays white; the page tab bar above content stays.
- **No hydration warning.** Anything derived from the clock, the timezone or `localStorage` must not be rendered on the server pass: use `useCatClock()` (null until mounted), `createViewerPref` (server snapshot = default) or an effect. The sidebar footer's "Last sync" used to print the server's local time and caused React error #418 on most loads; it now says "just now" until mounted and then shows CAT.

### Display currency (client ruling D-UI-3)
USD is the default. The top bar has a compact currency switch (options = `app.display` setting, rates = `fx.presentation`, both public settings; choice remembered per viewer in `localStorage` key `nx.display.currency`).

- **How it converts.** `DisplayCurrencyProvider` (`lib/display-currency.tsx`, mounted by `OsShell`) calls `setDisplayCurrency({ currency, rates })` in `@nexus/shared`. From then on **`formatMoney` and `formatCompactMoney` convert every amount from the record's own currency to the display currency via USD**: `amount / rate[record] * rate[display]` (rates are units per US$ 1). A currency with no rate is shown natively, never guessed. Use the same two formatters as before; nothing else to do.
- **Display only.** Valuations, stored values, API payloads and exports never change. A converted label can say so: `<Money value currency compact />` (same file) puts "Converted from X at the presentation rate" in its `title`; while a non-USD currency is active the page shows a one-line notice with the rate and a "Show US$" link.
- **Opt-out for native values** (two ways):
  1. **Per call**: `formatMoney(v, ccy, { native: true })`, `formatCompactMoney(v, ccy, { native: true })`, `<Money native />`. Use it for a quoted price, an amount that echoes a form input, a booked line item (a transaction, an order, a settlement) that must show in its own currency, and the **order ticket** (fee and estimated value must match what is booked). An explicit `fxRate` option also opts out: that is the investor portal's own translation and must not be applied twice.
  2. **Per page**: pages under `NATIVE_MONEY_PREFIXES` in `lib/os-nav.ts` are never converted (orders and the order ticket, investment activity, reconciliation, custodian submissions, company register and submissions, report outputs). The switch says so on those pages.
- No provider mounted (investor, custodian, company, public portals, API code) means nothing is converted.
- **Mechanics to know.** The formatters are plain functions, so when the currency or the rates change `DisplayCurrencyBoundary` re-mounts the page content (not the shell). Query data stays in the TanStack cache, so the page repaints at once; local, un-persisted page state (an open dialog, an unsaved filter) resets. Money that the API pre-formats into a string cannot be converted by the web (render it from the raw amount instead, as `decision-pulse.tsx` does for the decision items).
- Where it is configured: Settings, "Market, FX & display" tab (Presentation FX rates, Display currency). Dealing fees and the order-ticket defaults are on the "Trading" tab (`trading.fees`, `trading.defaults`; the order ticket reads the defaults through `usePublicSettings().trading`, the API applies the fee).

### KPI tiles
`OsKpiCard` values never truncate (no ellipsis). The value scales with the tile width (container query units, `@container`), wraps as a last resort, and the sub-line wraps. The decorative sparkline only shows when the tile is at least 16rem wide (about the 1920 px layout); on narrower tiles it is hidden so it cannot squeeze the value.

## 8. Screens cloned from the client's reference screenshots (Wave 1)
The references are in `docs/reference/ui/`. Each is reproduced as shown, on real data.
- **Create portfolio** (5 steps: Identity, Mandate, Risk & dealing, Operations, Governance, with the Activation readiness panel): `components/features/portfolios/setup-*.tsx` and `create-portfolio-dialog.tsx`; the draft is kept in `localStorage` for the viewer. A portfolio created here is in status SETUP (not tradable) until the four activation gates are approved on the portfolio detail page and it is activated. API: `modules/portfolios/portfolio-setup.*`.
- **New order** (controlled OMS instruction: security analysis, trade instruction, dealing account, pre-trade checks): `components/features/orders/order-ticket.tsx`, `ticket-parts.tsx`, `ticket-chart.tsx`. Every amount in it is native (`{ native: true }`); fee, brokers, routes, quantity chips and ADV guides come from the Trading settings. API: `POST /orders/pre-trade`, `GET /orders/market/:securityId`.
- **Onboarding & KYC** (case queue, readiness gauges, six tabs, evidence with in-place preview): `components/features/onboarding-review/` (`onboarding-workspace.tsx`, `case-*.tsx`, one file per tab; derivations in `case-model.ts`). The Approve dialog asks the approver to acknowledge declaration flags.
- **Access control** (roles by module by View / Create-edit / Approve matrix, custom roles): `components/features/access/` (`role-workspace.tsx`, `permission-matrix.tsx`, `role-dialogs.tsx`).
- **Reconciliation**: cash and holdings breaks use propose then confirm (`reconciliation/proposal-actions.tsx`).
- **Cash & Ledgers** (balance tiles, available-cash proof, immutable double-entry ledger, reservations, expected cash, statement imports, holds, withdrawals): `components/features/cash/` (`cash-workspace.tsx` and one file per tab or dialog; pure derivations in `cash-model.ts`), route `/internal/cash`, Cash workspace in *Control & operations* with a count badge for approvers. Always native money (the page is in `NATIVE_MONEY_PREFIXES`). API: `modules/cash/`. Rules: `docs/WAVE2.md`.
