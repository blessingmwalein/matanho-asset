# Matanho Nexus: MVP scope

A deliberately narrowed, database-connected MVP for a stakeholder demonstration. Five portals share **one NestJS API and one Neon PostgreSQL database**. The priority is a few connected workflows, not breadth.

## Implemented

| Area | What is built |
|---|---|
| **Foundation** | NestJS modular monolith, Prisma schema + migration, JWT auth (httpOnly cookie via same-origin proxy), deny-by-default role/permission guard, organisation-level data scoping, append-only audit trail (DB trigger), idempotent submits, Swagger at `/docs`, `/health` |
| **Internal workspace** | Dashboard (command centre), Investor Register + detail, Onboarding & KYC review, Portfolios + detail, Holdings, Investment Activity, Custodian Submissions, Reconciliation, Company Register, Reporting Submissions, Document Register, Investor / Portfolio Reports, Users, Roles, Settings + audit trail |
| **Public onboarding** | Six-step application, repeatable beneficial owners and signatories with ownership validation, KYC declarations (flags only), tax & bank, evidence upload (stored originals), review & submit, save/resume via link, backend-generated reference |
| **Investor portal** | Overview (NAV, performance + benchmark, allocation, activity), Investments, Capital (calls, acknowledgement), Documents (search, filter, preview, secure download), Profile |
| **Custodian portal** | Execution submission, day-end submission with file evidence, submission history, versioned corrections |
| **Reconciliation** | Matching by trade reference + account + security + date, difference detection, exceptions, resolution notes with user/time, original values preserved |
| **Company portal** | Reporting pack (management accounts, KPIs, debt & cash, board pack, compliance), file evidence, save draft, submit (server-side completeness gate), questions and corrections |
| **Documents** | Shared service: real bytes + SHA-256 + versions, private storage (`local` / `s3` / `db` adapters), access-checked download, access audit |
| **Reports** | Investor statement (generate → independent approval → publish), investor register, onboarding status, portfolio summary, holdings, custodian submissions, reconciliation exceptions, company reporting status; CSV export and printable view |

## Investment OS workspace (UI clone) and indicative data

The internal workspace was restyled to match a set of reference screenshots ("Investment OS"): light workspace sidebar, command-centre dashboard, and additional pages **Private Markets, Orders & Execution, Risk & Compliance, Performance, Investor Services, Reports & BI, Operations Control** (see `docs/UI_CLONE.md`). These pages mix **real data and labelled sample data**:

- **Real (from the database):** AUM and portfolio values, NAV series and benchmark, holdings and allocation, cash, concentration, commitments / NAV / unfunded / IRR, capital calls, transactions, custodian submissions, reconciliation items and exceptions, applications, documents and statement workflow, notifications, roles / permissions / users, audit events.
- **Still indicative after Phase 3 (sample, deterministic, shown with an "Indicative" tag):** risk factor scores and the factor heatmap, the tracking-error row of the risk budget, the stress sensitivities and the stress column of the limit book (constants), the order-ticket research note, accounting readiness on Operations (there is no accounting module), and the dashboard performance series when a single sleeve is selected. Everything else on these pages is computed from stored records; see the table below.
- **Still not built:** NAV and accounting, broker / market-data / custodian connectivity, e-signature provider, email delivery, MFA.

### Phase 3: sample data replaced by real backend modules
See `docs/PHASE3_WAVE_A.md` and `docs/ADDING_A_MODULE.md`. Status by wave:

| Wave | Area | Status |
|---|---|---|
| A | **Limits:** versioned limit book (draft → submit → independent approval → active → retired), live evaluation against real holdings, pre-trade check; replaces the hard-coded policy constants on the dashboard, portfolios, risk and private-markets pages | **Real** |
| A | **Settings:** audited system settings (presentation FX, market hours, session length, maker-checker switches, risk parameters), editable in Admin → Settings | **Real** |
| A+B | **Maker-checker enforced by the API:** report approval, limit approval, order approval, optional onboarding approval (reviewer ≠ approver); session length applies at sign-in. The performance-lock switch takes effect when the performance engine ships (Wave C) | **Real** (partial) |
| A | **Saved views, saved scenarios, price alerts** moved from browser storage to per-user records (price alerts raise a notification) | **Real** |
| B | **Market data:** stored daily price history (synthetic seed until you import real closes), CSV import with row-level validation and dry run, revalue holdings; sparklines, day change, sector and candles now come from stored prices | **Real** |
| B | **Risk:** historical-simulation one-day VaR and expected shortfall from stored returns × current holdings (whole book and per portfolio; returns "not enough history" instead of guessing); shared stress scenarios and stored stress runs. Factor scores, heatmap, risk budget and the stress-sensitivity constants remain indicative | **Real** (VaR, ES, stress runs) |
| B | **Orders:** order register, pre-trade limit check, independent approval (maker ≠ checker), manual fills that post real trades atomically, cancel / partial fills. No broker connectivity: fills are entered by hand | **Real** |
| C | **Liquidity:** one firm-wide 30-day cover (portfolio cash + a share of fixed income + funding-plan sources, against issued calls, forecast calls and fees, and a baseline outflow) shared by the limit book, dashboard, risk and private markets; editable forecast items and funding sources; downside / upside scenarios from Settings | **Real** |
| C | **Private markets:** funds and commitments are real records held by a "house account" investor (excluded from client registers and counts); **+ New investment** creates the fund, the commitment and a generated call schedule | **Real** |
| C | **Performance:** time-weighted return (modified Dietz, chain-linked), benchmark and active return from stored index levels, tracking error / information ratio, return bridge and Brinson attribution by asset class (price-only, buy-and-hold approximation), eight computed governance checks, and an **official-return lock** with independent approval | **Real** |
| D | **Operations:** tasks generated idempotently from live conditions (reconciliation exceptions, failed or overdue settlements, payable dividends, calls due, draft statements, KYC reviews, stale prices) plus manual tasks with dependencies; **settlements** created automatically for every completed trade (lag per asset class from Settings; instruct / settle / fail); **corporate actions** (dividends processed into real cash transactions, other types tracked); workload by hour computed from real timestamps | **Real** |
| D | **Compliance cases:** opened automatically from limit breaches and overdue KYC (idempotent, closed when the condition clears) and manually; update, escalate, close with a resolution | **Real** |
| D | **Service desk:** two-way investor requests with an SLA clock from Settings, internal staff notes, investor isolation enforced in the service; **signature requests** as typed-name acknowledgements (not a certified e-signature) | **Real** |
| D | **Report schedules:** weekly / monthly / quarterly schedules that generate DRAFT statements and CSV reports through an in-process scheduler (`SCHEDULER_ENABLED`), duplicate-safe per schedule and day; no email delivery; statements still need independent approval before publication | **Real** |

Notes: house limits are measured per portfolio, except the liquidity-cover floor and the illiquid ceiling (firm-wide; illiquid includes private-fund NAV). The seeded thresholds are demo calibrations, editable in the limit book. Maker-checker for bank-detail dual verification and MFA remain "Not enforced in the MVP".

**Known limits of the demo data (the engines are real; the seed is synthetic):** prices are synthetic until you import closes; the seeded NAV history was generated independently of the seeded cash flows, so time-weighted returns on the Performance page differ from the simple returns shown on the dashboard and portfolios register (those still use the older benchmark-index calculation); some seeded trades have no matching holding, so attribution is unavailable for those portfolios over long windows; benchmark index levels are synthetic. Import real prices, valuations and index levels to replace them.

## Key definitions

- **Portfolio value** = sum of holdings market value across portfolios. **AUM** = portfolio value + private-fund NAV (from commitments).
- **Market value** = quantity × current price (simplified; see below).
- **Approval decisions are human-controlled**: nothing auto-approves an application, a report or a reconciliation exception.

## Simulated or simplified (not production behaviour)

- **Valuation** is quantity × price. No accruals, fees, FX translation, time-weighted returns or NAV engine.
- **Private fund metrics** (IRR, TVPI, DPI, NAV) are seeded administrator-reported values.
- **Presentation FX** (USD/ZAR/ZWG) is indicative and display-only.
- **Reconciliation of day-end packs** compares control totals to current internal holdings, not a historical book. The uploaded file is retained as evidence, not parsed row by row.
- **Application resume** is link-based (token in the URL) because email delivery is out of scope.
- **KYC** is declarations + internal review flags. No sanctions/PEP/adverse-media provider and no OCR/AI.
- **Investor service requests** are one-way (recorded and shown to staff).
- **Render deployment** is prepared as configuration only (`render.yaml`, Dockerfiles); it has not been deployed or verified.
- **Testing:** by decision for this build, no automated or end-to-end tests were written or run. See `UAT_COVERAGE.md`.

## Deliberately deferred

See [FUTURE_SCOPE.md](FUTURE_SCOPE.md). Not built: OMS, broker APIs, settlement, bank feeds, general ledger/accounting, NAV engine, TWR/attribution, risk/limits, margin, regulatory filing, external screening, OCR/AI, e-signature, scheduled reports and email delivery, waterfall calculations, data warehouse.

## Deviations from the original brief

- "Investor Details" is a drill-down from the Investor Register rather than a separate navigation entry (avoids an empty route).
- The onboarding reference's OCR and "AI ATS" panel is replaced by a deterministic completeness checklist.
- The reference portals' gradient buttons and progress bars are rendered flat to follow the design direction.
- The existing reference HTML files are kept untouched in the repository root as the visual source of truth.
