# A. UI/UX comparison report: V1 vs V2/V3 vs the current app

V1 is the source of truth for look and feel. This report compares what is actually rendered (screenshots) and what the CSS says, module by module, and lists what to restore, fix or keep. It does **not** propose a redesign.

## 1. Verdict

1. **The current Next.js app is already the closest implementation to V1.** Its shell, tokens and 13 of V1's 28 modules are near-identical to V1 in structure (same header band, KPI tiles, tabs, "Today at a glance" ribbon, exception work queues, right-hand panels). Six more exist in a reduced form. **Nine V1 modules have no counterpart.**
2. **V2/V3 should not be used as a visual base.** Its screens are a different, simpler design (flat tables, 10.5 px text, dark-navy expanded sidebar). Its value is functional (see documents B and C). V3 differs from V2 only by a collapsed-rail polish.
3. **Your reading of "the current Admin implementation is closer to the preferred direction" is confirmed**: our `/internal/admin/roles` page reproduces V1's RBAC & Controls layout (same header, four KPI tiles, "Preview current role / Export access review / New role" buttons, permission matrix). V3's "Access Control" page does not look like V1's.
4. **Concrete visual defects in the current app:** KPI values are truncated on the dashboard (desktop and worse on mobile), the sidebar opens expanded where V1 opens collapsed, and the Settings and Audit pages differ in content from V1's. These are listed in section 8.

## 2. Evidence and method

| Source | How captured | What |
|---|---|---|
| **V1, live** | Headless Chrome on https://matanho-nexus.vercel.app/ (title "Matanho Nexus V56 - Institutional Investment OS") | All 28 modules at 1440x900 and 390x844; role "Investment Director", switched to "System Administrator" for restricted pages. Every capture verified to show the intended page (28 of 28) |
| **V1, local file** | Same script on `matanho-nexus-v56-deployment/index.html` | Same 28 modules; identical title and navigation to the live site (the Vercel site **is** V1) |
| **V1 portals** | Local files | Root `client-portal` (V59), `company-portal`, `custodian-portal`, `public-onboarding`, mobile client portal. The older deployment-folder `client-portal` (V53) timed out on screenshot (heavy page) and was not captured |
| **Current app** | Production web build + a throwaway API build, signed in as the administrator | 42 pages: every internal page, 4 tab states, 3 mobile pages, investor portal (6), custodian, company, login, apply |
| **V3** | Your running V3 server on :8000, signed in as admin | 23 workspaces plus expanded-sidebar views and the 3 public pages. (My own copy could not bind the port; captures came from your instance, so two admin sessions were added to its local database.) |
| **Tokens** | CSS read from each version | See section 4 |

Side-by-side images (V1 | current | V3) are in [`screenshots/`](screenshots/): `01` to `17` per module, `18` the nine V1 modules with no counterpart, `19` mobile. **Limits:** default states only (no hover, no drawers or modals beyond what is open on load); V1 data is hard-coded sample data and ours is live synthetic data, so numbers differ by design.

## 3. What each version is, in UI terms

| | **V1** | **V2 / V3** | **Current app** |
|---|---|---|---|
| Implementation | Static HTML. `index.html` is 2.95 MB with about 24 CSS and 25 JS "layers" (v33 to v56) that override each other with `!important`, DOM hiding and event hijacking | FastAPI serving vanilla HTML/JS (`app.js` 143 KB, one `styles.css`) | Next.js 15, Tailwind 4, a shared "Investment OS" component kit (`components/os/*`) |
| Navigation | 28 flat items in 3 groups: Investment workspace, Control & operations, Platform & data | 23 items in 4 groups: Investment, Operations, Institutional controls, Administration | 6 workspaces (Today, Portfolios, Investor service, Reports, Operations, Access control), each with a tab bar |
| Sidebar default | **Collapsed rail (72 px, white)**; expands to 228 px | Collapsed rail (76 px, white); expanded is **dark navy** | **Expanded (about 234 px, white)**, collapse button at the foot |
| Top bar | Search with Cmd-K, Focus toggle, live ZSE market clock, bell, "Viewing as" role select, user chip | Search, "Controlled session" chip, profile | Search with Cmd-K, Focus, ZSE market clock (from Settings), notifications, "Viewing as", user chip: **same pattern as V1** |
| Roles in the UI | Demo role switcher (10 roles), no login | Real login | Real login plus a "Viewing as" chip |
| Persistence | In-memory plus a few `localStorage` keys | Database | Database |

## 4. Design tokens

| Token | V1 (effective) | V3 | Current app (internal) |
|---|---|---|---|
| Primary blue | `#3158e8` base, later layers `#245cff` (about 12 near-duplicate blues across layers) | `#2558e8`, button gradient `#315ce8` to `#456bea` | `#2358ee` / accent `#245cff` |
| Canvas | `#f6f8fb` (v39 forces `#f5f7fb`) | `#f4f7fb` | `#f5f7fb` |
| Ink | `#000` | `#08111f` | `#0b1220` |
| Line | `#e3e8f0` / `#d9e1ec` | `#dde5ef` | `#dde4ed` |
| Font | Inter named, **not loaded** (falls back to system) | Inter stack | Inter via `next/font` (loaded) |
| Base size | `html` 14 px, labels 11 px, `td` 11.5 px, h1 21-26 px | `td` 10.5 px, nav 11-12 px, h1 26 px | Nominal 14 px at a **12 px root** (about 86%), h1 about 25.7 px effective |
| Card radius | 14 px (`--radius` 10) | 13 px | 14 px |
| Shadow | `0 12px 35px rgba(18,34,67,.07)` | `0 10px 30px rgba(18,34,60,.06)` | `0 1px 2px … , 0 8px 24px -12px …` plus a radial page wash |
| Sidebar | **White**, 228 px (collapsed 72 px, loads collapsed) | Dark navy gradient, 236 px (collapsed 76 px white) | **White**, about 234 px (rail about 71 px) |
| Top bar height | 64 to 74 px | 66 px | about 58 px effective |
| Max content width | 1680 px | 1680 px | 1800 px |
| Status colours | green `#079875`, amber `#b97712`, red `#c83d55` | green `#078364`, amber `#b87310`, red `#bf3049` | semantic muted set; violet `#7357f6`, teal `#08a8ba` accents |
| Charts | Hand-built inline SVG, CSS conic-gradient donut | Hand-built SVG | Recharts |

**Closest at token level: V1 and the current app** (white sidebar, 14 px cards, canvas and blue within a few hex steps, same Inter family and naming). V3 shares V1's palette and font stack but not the expanded sidebar or the density.

## 5. Shell and navigation

- **Header band, KPI tiles, tab bars, navy ribbon:** current app matches V1 (screenshot 01).
- **Navigation structure is a conflict, not a defect.** V1 shows 28 flat items in 3 groups. The current app groups pages into 6 workspaces with tabs, a choice made earlier in this project ("Group into workspaces with tabs"). Because V1 is now the reference, the client should confirm whether to restore V1's flat three-group sidebar. *Decision D-UI-1* (see section 9).
- **Sidebar default:** V1's UAT (DEP-005) expects a collapsed rail by default; our app opens expanded (agent U3 also found that Escape does not close the mobile drawer).
- **Mobile:** both collapse the menu behind a hamburger and show KPIs in a 2-column grid; V1's values are fully visible, ours are truncated (screenshot 19).

## 6. Module-by-module comparison

Legend: **Match** = same structure as V1; **Reduced** = present but missing V1 elements; **Absent** = no counterpart. Image numbers refer to `screenshots/NN-*.jpg`.

| # | V1 module (what V1 shows) | V2 / V3 | Current app route | Closest to V1 | Action |
|---|---|---|---|---|---|
| 1 | **Command Centre**: scope chips, 6 sparkline KPI tiles, tabs, navy "Today at a glance", performance chart, decision pulse | "Today": 6 plain metric tiles, portfolio table, comparison bars | `/internal/dashboard` **Match** (01) | Current | **Fix** KPI truncation; keep |
| 2 | **Whole Portfolio**: 6 portfolios, filters, summary strip, 360 drawer | Portfolio cards | `/internal/portfolios`, `/holdings`, `/activity` **Match** (02) | Current | Keep |
| 3 | **Private Markets**: state bar, 5 tabs (Overview, Portfolio, Pipeline, Cashflows, Valuations) | Private asset register (table) | `/internal/private-markets` **Match** (03), real data | Current | Keep; add Pipeline and Valuations tabs |
| 4 | **Portfolio Construction**: target sliders (total 100%), constraints, scenarios, implementation | Construction runs form | **Absent** (18) | V1 only | **Restore** (clone V1) |
| 5 | **Order Management**: Analyse & trade, Orders, Approvals tabs; instrument list with logos, candles, dealer ticket; Post-trade tab (hidden in V1 by a later layer) | Order blotter only | `/internal/orders` **Match** (04) | Current | Keep; add issuer logos, Post-trade tab |
| 6 | **Research & IC**: issuer workspace, investment case, filings, IC queue | Research page with source links | **Absent** (18) | V1 only | **Restore** |
| 7 | **Risk & Compliance**: stress builder, limit book, heatmap, exceptions | Risk-run form + register | `/internal/risk` **Match** (05) plus Cases tab | Current | Keep |
| 8 | **Performance & Attribution**: portfolio vs benchmark, attribution, official-return controls | TWR form + register | `/internal/performance` **Match** (06), real engine and lock | Current | Keep |
| 9 | **Clients & Accounts**: cash-account registry, investor register, lifecycle | Clients via portfolio cards | `/internal/investors` **Reduced** (16): register only | Current | Add cash-account registry and lifecycle |
| 10 | **Investor Services**: LP workbench, capital queue, publication and signature queue | Investor LP view | `/internal/service` **Match** (10), real requests, SLA, signatures | Current | Keep |
| 11 | **Onboarding & KYC**: case list, readiness bars, stage rail | KYC list/detail | `/internal/onboarding` **Match** (07) | Current | Keep |
| 12 | **Reports & BI**: template grid, editor, preview paper, print | Documents and templates | `/internal/reports` **Reduced** (09): register, no BI analytics | Current | Add BI view; keep |
| 13 | **Document Vault**: folder tree, upload, versions | Documents | `/internal/documents` **Match** (17) | Current | Keep |
| 14 | **IBOR & Positions**: 8 positions, filters, position-360 drawer | Portfolio modal | `/internal/holdings` **Reduced**: list only | Current | Add position-360 drawer |
| 15 | **Collateral & Financing**: facilities, margin cases, funding curve | none | **Absent** (18) | V1 only | **Restore** |
| 16 | **Cash & Ledgers**: available-cash proof, double-entry ledger, reservations, statement imports | none | **Absent** (18) | V1 only | **Restore** |
| 17 | **Operations Control**: task timeline (All, Due, Blocked) | none | `/internal/operations` **Match** (14), real tasks | Current | Keep |
| 18 | **Reconciliations**: 12 family tabs, break queue, compare card | Three-way run table | `/internal/operations/reconciliation` **Match** (08) | Current | Add family tabs |
| 19 | **Corporate Actions**: events, election clock | none | Operations tab **Reduced** (dividends only) | Current | Extend |
| 20 | **NAV & Valuation**: NAV bridge, exceptions, maker/checker release | none | **Absent** (18) | V1 only | **Restore** |
| 21 | **Accounting & Close**: journal queue, close checklist | Accounting workspace (tables) | **Absent** (15; only V3 has it) | V1 look, V3 function | **Restore** (V1 UI on V3-style logic) |
| 22 | **Regulatory Reporting**: obligations, validate, attest, file | SECZim templates | **Absent** (18) | V1 only | **Restore** |
| 23 | **Data Fabric & Studio**: connections, products, pipelines, quality, lineage | Integrations list | `/internal/operations/market-data` **Reduced**: price import only | Current | Extend |
| 24 | **Model Governance**: model registry, 5-step builder | none | **Absent** (18) | V1 only | **Restore** |
| 25 | **Investment Copilot**: grounded Q&A panel (canned in V1) | none | **Absent** (18) | V1 only | Restore as a shell only if the client wants it |
| 26 | **RBAC & Controls**: KPI tiles, role matrix (10 roles), SoD scan, policy | Role list and segregation rules | `/internal/admin/roles` **Match** (11) | Current | Keep; add the 5 missing roles |
| 27 | **Settings**: workspace defaults, trading defaults, scenario defaults, ingestion switches, letterhead branding, security strip | none | `/internal/admin/settings` **Reduced** (12): governance settings instead | Different content | Merge: keep ours, add V1's sections |
| 28 | **Audit Trail**: Time, User, Role, Action, Object, Previous, New, Reason; Filter, Export evidence | Chain state "Valid", request IDs, hashes | `/internal/admin/audit` **Reduced** (13): richer filtering, no before/after, no export | Current | Add before/after, reason, export; add hash-chain verify |

**Portals and public pages**

| V1 | Current app | Notes |
|---|---|---|
| Investor portal: **two generations** in V1: V59 (root, dark 78 px rail, black primary buttons) and V53 (deployment folder, white 210 px sidebar). The live Vercel site serves V53 | `/portal/*` white 78 px rail, blue primary buttons; same header selects, KPI strip, chart, "Next investor action" card | **Conflict:** which generation is preferred? Structure matches both. Ours adds "Acknowledge" and a requests page |
| Custodian portal (root V61): trade entry + day-end pack, writes to browser storage that nothing reads | `/custodian` real, feeds reconciliation | Ours is functional; keep our flow, V1 layout where it differs |
| Company portal: checklist and a toast-only submit | `/company` real submission and review | Keep |
| Public onboarding: 8 steps, 11 document slots, OCR, deterministic triage, `LP-YYYY-NNNNN` | `/apply` 6-step wizard, no OCR or triage | Reduced |

## 7. Verified visual findings

| ID | Finding | Evidence |
|---|---|---|
| F1 | Dashboard structure is near-identical to V1 (header, 6 KPI tiles, tabs, navy ribbon, chart, decision list) | `01` |
| F2 | **KPI values are truncated on the current dashboard**: AUM "U...", active return "+...", liquidity cover "5...", private NAV "1..." at 1440 px; worse on mobile. V1 shows full values (US$84.62M, +2.10%, 1.84x, 21.4%) | `01`, `19`, `app/internal-dashboard.png` |
| F3 | Orders workstation matches V1 tab for tab (Analyse & trade / Orders / Approvals, instrument list, candlesticks with MA/EMA/volume, "New order"). V1 shows issuer logos and ZWG prices for ZSE names; ours shows initials and USD | `04` |
| F4 | Reconciliations match V1 (exception queue, "Why this is here", expected vs counterparty record, difference card, "Submit maker resolution"). V1 has 12 family tabs | `08` |
| F5 | RBAC page matches V1's layout, but V1 shows **10 roles**, "SoD findings 0" and "Access policy: Enforced"; ours shows 5 roles, "SoD findings 2 blocking" and "Partial: 7 of 10" | `11` |
| F6 | Settings: **different content** (V1: workspace, trading, scenario, ingestion, letterhead; ours: maker-checker, session length, FX, market hours, risk model, SLA, settlement lag) | `12` |
| F7 | Audit: V1 has Previous / New / Reason columns and "Export evidence"; ours has none of the three, V3 has a hash-chain "Valid" indicator | `13` |
| F8 | Nine V1 modules have no counterpart in the current app | `18` |
| F9 | V1 opens with a collapsed icon rail; ours opens expanded. V1's own collapsed rail clips the group caption ("YOUR WORKSP"); V3 inherits that clipping | `01`, V1 live capture |
| F10 | Investor portal structure matches V1; rail and primary-button colours differ; return label differs ("Net of fees" vs "simplified NAV change") | `shots` v1-portals vs app investor |
| F11 | Our app throws React hydration error #418 (server and client text differ) on **29 of 42 page loads**. Not visible to users but forces re-render. Probable cause: the market-status chip computed from `new Date()` during render (`components/os/os-shell.tsx:184`) | Playwright page errors |
| F12 | V3's UI is a different, denser design and dark-navy when expanded; not a candidate base | `01`, `04`, `11` |

## 8. Screens to restore, clone or fix (feeds document D)

**Restore or clone from V1 (no counterpart today):** Portfolio Construction, Research & IC, Collateral & Financing, Cash & Ledgers, NAV & Valuation, Accounting & Close, Regulatory Reporting, Model Governance, Investment Copilot (shell only, if wanted).

**Extend an existing screen to V1's level:** Clients & Accounts (cash-account registry, lifecycle), IBOR (position-360 drawer), Reconciliations (family tabs), Corporate Actions (elections, splits), Data Fabric (connections, pipelines, quality, lineage), Reports & BI (analytics), Private Markets (Pipeline, Valuations tabs), Audit (before/after, reason, export), Settings (V1's workspace, trading, scenario, ingestion and letterhead sections), RBAC (the 5 missing roles), Orders (issuer logos, Post-trade tab), public application (OCR, triage, 8 steps).

**Fix in the current app:** KPI truncation (desktop and mobile); sidebar default; Escape closing the mobile drawer; hydration mismatch; unlabelled UTC times in some views versus CAT elsewhere (NFR-009); the 12 px root making labels smaller than V1's 11 px floor.

**Reuse, do not rebuild:** the existing kit covers V1's components: `OsPageHeader`, `OsKpiCard`, `ScopeChips`, `PillTabs`, `UnderlineTabs`, `OsSegmented`, `StatusChip`, `GlanceStrip`, `Sparkline`, cards, sheets (right-hand drawers) and dialogs (`apps/web/src/components/os/*`, `docs/UI_CLONE.md`). New modules should compose these.

## 9. Visual inconsistencies and conflicts

**In V1 itself (document, do not copy):** about 12 near-duplicate blues across layers; three disjoint seed universes (order IDs, onboarding IDs, portfolio names); the fee 0.25% vs 0.65% and ADV thresholds 12/15/25% inside the order ticket; hard-coded sidebar badges; a referenced `v59-lp-enhancements.*` that does not exist; Inter named but never loaded; remote issuer logos with no offline fallback; a 2.95 MB single page.

**In V3:** an expanded sidebar that is dark navy (V1's is white); rail width recorded as 72, 80, 112 and 76 px in different notes; CSS selectors for V1 structures that its own HTML does not contain.

**Decisions for the client**
- **D-UI-1:** restore V1's flat 28-item, three-group sidebar, or keep our 6 workspaces with tabs?
- **D-UI-2:** which investor-portal generation is preferred (V59 dark rail and black buttons, or V53 white sidebar)?
- **D-UI-3:** present ZSE instruments in ZWG as V1 does, or USD as our securities master does?
- **D-UI-4:** open the sidebar collapsed by default, as V1 and its UAT expect?
