# D. Final implementation roadmap

Nothing here is started. This roadmap turns documents A, B and C into ordered work. It builds on the **current Next.js + NestJS app**, keeps **V1's UI**, and ports the valid V2/V3 capabilities. Sizes are relative effort, not a schedule: **S** a few days, **M** one to two weeks, **L** several weeks, **XL** a month or more. Items marked **Scope?** go beyond what the original MVP built and need the client to confirm they are required before work starts, even though V1's UAT lists them as P0.

## 0. Ordering logic

Four facts set the order. (1) **13 of 18 journeys need roles we cannot create**, so the role model comes first. (2) **Eight journeys depend on an official NAV**, which depends on fees, accruals, units and a cash ledger. (3) **Accounting needs NAV and the cash ledger; reconciliation closure needs accounting** (V1 rule: a cash break needs a posted journal). (4) **Decision modules (construction, research, models) and regulatory/AI are independent leaves** and can run in parallel late.

```
Phase 1 critical fixes ──► Phase 2.1 roles ──► 2.2 orders ──► 2.3 cash ledger ──► 2.5 NAV ──► 2.4 accounting
                                                     │                │              │             │
                                                     └─► 2.7 onboarding→fundable client   └─► 2.8 reports / 2.9 private markets
                                      2.6 reconciliation (needs 2.3 + 2.4)         2.10 corporate actions, 2.11 financing
                      Phase 3 UI restoration runs alongside each module (V1 screen = spec)
                      Phase 4 integrations and cross-module wiring ──► Phase 5 UAT and production readiness
```

## 1. Critical fixes (do first; mostly small)

| # | Fix | Closes | Size |
|---|---|---|---|
| 1.1 | Remove or gate the **`POST /transactions` bypass**: trades only through approved orders; cash-out only through an approved withdrawal | D1; ORD-007 | S |
| 1.2 | **KYC integrity:** approval no longer sets VERIFIED without recorded evidence; changing KYC status needs a second approver; orders and transactions refuse suspended or KYC-expired investors | D2, D3; ONB-011 | S-M |
| 1.3 | **Order controls:** re-run pre-trade limits at approval and at fill; execution reference mandatory | D11; ORD-007/010 | S |
| 1.4 | **Reconciliation closure:** a note alone cannot resolve a cash or holdings break; empty or incomplete runs are not "Ready" (full checker comes in 2.6) | D4; REC-006/011 | S |
| 1.5 | **Documents:** new version of an approved document resets approval; publication bound to the approved version | D5; RPT-004, DOC-002 | S |
| 1.6 | **Client-facing returns:** investor portal and statements read the time-weighted engine or a released NAV, never the simple NAV ratio | D6, C14; LP-001, BI-003 | M |
| 1.7 | **Production safety:** remove the bundled demo password and default demo logins from the client bundle, set `SEED_ON_BOOT=false` in the blueprint, add an environment guard | D7; IAM-008 | S |
| 1.8 | **Sessions and audit:** revocable sessions (logout invalidates), idempotency keys that expire and bind the payload, audit writes in the same transaction, no audit row per anonymous 401 | D8, D9, D10; IAM-001, NFR-004 | M |
| 1.9 | **Date and number correctness:** CAT day boundaries and an end-before-start check on reports, one timezone display rule, no random noise in the risk heatmap (label it indicative or compute it) | D12, D13; RPT-001/002, NFR-009, RSK-002 | S-M |
| 1.10 | **Input validation:** custodian currency required, calendar-valid dates, expired compliance evidence blocks submission, portfolio close checks | D14-D16; CST-004, CMP-003, POR-005 | S |
| 1.11 | **UI defects:** KPI value truncation (desktop and mobile), React hydration mismatch (market-status chip), sidebar default state, Escape closes the mobile drawer | D19, D20; DEP-005 | S |

## 2. Missing MVP functionality (dependency order)

| # | Module (V1 cases) | What to build | Reuse | Depends on | Size |
|---|---|---|---|---|---|
| 2.1 | **Roles and permissions** (IAM, cross-cut #1) | Custom roles; V1's role vocabulary as defaults (Order Checker, Ops Checker, Accounting Checker, NAV Checker, Report Checker, Auditor, model and treasury roles); remove approval permissions from ADMIN; approvals bound to authenticated user IDs; role-change approval; MFA and lockout | Existing permission matrix and SoD scan | 1.8 | M |
| 2.2 | **Orders** (ORD) | Fee model; cash reservation and release; settled vs unsettled positions; sell availability excluding reserved; routing and broker acknowledgement states (manual until a broker exists); pending-cancel; amend/replace with approval invalidation; execution import with mapping and staging; stable order versions | Orders module, limit engine, settlements | 1.1, 1.3, 2.1 | L |
| 2.3 | **Cash & client funding** (CSH) | Cash accounts and registry; double-entry ledger by account and currency with export; reservations; subscription matching; withdrawal maker-checker with verified beneficiary; reversal that keeps the original | Settlement, transactions, V3 ledger batches (pattern) | 2.2 | L |
| 2.4 | **NAV & valuation** (NAV) | Units and fee policy; accruals; NAV run that freezes inputs; stale price blocks release; price override review; independent release; versioned corrections that restate performance and reports | Performance engine, price service, V3 calculation-evidence pattern | 2.3 | L-XL |
| 2.5 | **Accounting & close** (ACC) | Journals with evidence and maker-checker, approve vs post, trial balance, fund books, close pre-check, period lock, controlled reopen and reversal, CSV and close pack; transactions refuse locked periods | V3 journals, period close, close gate, FIFO/accrual/EIR/FX engines (as logic) | 2.3, 2.4 | XL |
| 2.6 | **Reconciliation** (REC, J03-J06) | File import with mapping, preview, quarantine; maker submission then independent checker; daily sign-off with multi-reason block; run history; configurable tolerance and rule version; aggregate matching; non-trade families; broker leg (three-way) and counterparty keys | Existing engine and exception UI; V3 three-way design | 2.1, 2.3, 2.5 | L |
| 2.7 | **Onboarding to a fundable client** (ONB, CLI, J01) | Approval creates portfolio, mandate, cash account, funding reference, investor login and custodian link; mandate and suitability gate; duplicate-identity check; report recipients; bank-instruction change control; OCR and screening adapters **(provider to be chosen by client)** | Applications module, service desk | 1.2, 2.1, 2.3 | L |
| 2.8 | **Reports & distribution** (RPT, DOC, LP) | Weekly/monthly income reports; version-bound approval; outbox with Queued/Sent/Delivered/Bounced and retry **(email provider to be chosen)**; schedules with recipient, template and timezone; management/IC/regulatory packs; retention hold and expiring share links; investor-admin users | Reports, schedules, documents | 1.5, 1.6, 2.4 | L |
| 2.9 | **Private markets** (PM, J10) | Capital-call and distribution workflow with receipt and bank match; DPI/RVPI/TVPI engine from dated flows; valuation record with maker-checker; feeds NAV | Private-markets module, liquidity service | 2.3, 2.4 | M |
| 2.10 | **Corporate actions** (CA) | Withholding and net receipt; record-date holdings; elections and cutoffs; splits; amendment and cancellation after processing; approval | Corporate-actions module | 2.2, 2.3 | M |
| 2.11 | **Collateral & financing** (FIN, J12) **Scope?** | Facilities, drawdown and interest, haircut and eligibility, margin statements and disputes, funding-limit gate | None | 2.3, 2.5 | L |
| 2.12 | **Portfolio construction, Research & IC, Model governance** (CON, RES, MOD, J09, J13) **Scope?** | Targets and constraints with optimiser, promotion to order drafts; versioned research and committee decisions; model registry and validation | V3 SLSQP optimiser, source collectors (optional) | 2.2 | L |
| 2.13 | **Regulatory reporting, Data fabric, AI/Copilot** (REG, DAT, AI, J16) **Scope?** | Obligations, validation, attestation, filing receipts (needs regulator channel and dates from the client); connectors with checkpoints and lineage; copilot shell only if wanted | V3 SECZim templates, integration jobs | 2.5, 2.6 | L-XL |

## 3. UI/UX restoration and cloning (parallel stream)

V1 screens are the spec (screenshots `docs/consolidation/screenshots/`, document A). No new design system; compose the existing `components/os/*` kit.

| # | Item | Size |
|---|---|---|
| 3.1 | Decide **D-UI-1** (flat 28-item sidebar vs our 6 workspaces), **D-UI-2** (portal generation), **D-UI-3** (ZWG vs USD display), **D-UI-4** (collapsed default) | S (decision) |
| 3.2 | Clone the **nine absent V1 screens** as each backend lands: Portfolio Construction, Research & IC, Collateral & Financing, Cash & Ledgers, NAV & Valuation, Accounting & Close (V1 look on V3-style logic), Regulatory Reporting, Model Governance, Investment Copilot (shell) | M each |
| 3.3 | Extend **existing screens to V1 level**: Clients & Accounts (cash-account registry), IBOR (position-360 drawer), Reconciliations (12 family tabs), Corporate Actions, Data Fabric, Reports & BI (analytics), Private Markets (Pipeline, Valuations), Orders (issuer logos, Post-trade tab), public application (8 steps, OCR, triage) | S-M each |
| 3.4 | **Admin pages to V1 parity**: RBAC (10-role matrix, 0 SoD findings, enforced policy), Settings (add workspace, trading, scenario, ingestion and letterhead sections to our governance settings), Audit (Previous / New / Reason columns, Export evidence, hash-chain verify) | M |
| 3.5 | Accessibility and responsive pass against V1's NFR cases (keyboard and focus, non-colour errors, chart data tables, five viewports, 200% zoom) | M |
| 3.6 | Root font and density: decide whether to keep the 12 px root; V1's floor is 11 px labels at a 14 px root | S |

## 4. Workflow and integration improvements

| # | Item | Closes |
|---|---|---|
| 4.1 | **One source of truth for value and return:** every consumer (portal, statements, reports, performance, dashboard) reads the released NAV; remove the parallel simple-ratio paths | C14, cross-cut #2 |
| 4.2 | **Cross-module wiring** in the order of the ten disconnects in document C section 2 (roles, fill to NAV, ledger, report chain, bank to cash, ingestion, reconciliation closure, order controls, onboarding to fundable client, decision modules into OMS) | J01-J18 |
| 4.3 | **Hash-chained audit with verify**, export of evidence, read-only Auditor role | AUD-001, J14, J17 |
| 4.4 | **Provider adapters behind interfaces** (the pattern already used for prices): KYC/sanctions, OCR, bank statements, broker/FIX/REST, custodian SFTP, email, regulator sandbox. Providers are **client decisions** | DAT, ONB-006/007, RPT-005 |
| 4.5 | **Notifications and exceptions:** owner and due date on every exception, restatement and evidence-request notices | B section 7 |
| 4.6 | **Optimistic-concurrency tokens** for concurrent edits; clear uncertain-outcome messages | NFR-004/005 |

## 5. Final UAT and production readiness

| # | Item | Size |
|---|---|---|
| 5.1 | Regenerate `UAT_COVERAGE.md` from the matrix after each wave; re-run the 189 module cases and 18 journeys; the V1 workbook becomes the execution record (its sheets already exist: Test Cases, Steps, Defects, Retest, Evidence, Sign-off) | M |
| 5.2 | **V1 release gates G01-G14:** 100% of P0 and P1 cases and 95% overall; signed role-based acceptance | M |
| 5.3 | Measured NFR targets: client supplies the real p95, ingest and concurrency numbers (V1's are placeholders); run on the approved environment | M |
| 5.4 | Backup and restore drill with ledger and document hash comparison; upgrade and rollback rehearsal; RTO/RPO recorded | M |
| 5.5 | PostgreSQL CI, preflight script, release manifest and a build label shown in the app | S-M |
| 5.6 | Security review: MFA enrolment, secrets management, penetration test, dependency scan, WAF and rate limits shared across instances | M-L |
| 5.7 | Remove demo defaults, run one parallel period against the current books, board or change-authority sign-off | M |
| 5.8 | Cross-browser and fresh-session regression (DEP-002, NFR-006) | S |

## 6. Suggested delivery waves

1. **Wave 1:** Phase 1 (all) + 2.1 roles + the UI decisions in 3.1.
2. **Wave 2:** 2.2 orders, 2.7 onboarding to a fundable client, 3.3/3.4 admin parity, 4.3 audit chain.
3. **Wave 3:** 2.3 cash ledger, 2.4 NAV, 3.2 clones for Cash and NAV.
4. **Wave 4:** 2.5 accounting, 2.6 reconciliation, 2.9 private markets, 2.10 corporate actions.
5. **Wave 5:** 2.8 reports and distribution, 4.1-4.2 wiring, then the **Scope?** modules (2.11-2.13) in the order the client ranks them.
6. **Wave 6:** Phase 5, run alongside Waves 3 to 5 for the modules already built.
At most two or three independent streams at a time (the same approach used for Phase 3 of this project), each with its own files; every wave ends with the matrix re-run.

## 7. Risks

- **Scope:** V1's UAT lists NAV, accounting, financing, regulatory, model governance and AI as P0, yet earlier MVP scope deferred them. If all are required, the largest items (2.4, 2.5, 2.11, 2.13) dominate the plan.
- **External dependencies:** KYC/sanctions, bank, broker, email and regulator providers, and the real NFR targets, are client decisions; without them those cases stay Unverifiable.
- **Strictness:** the audit treats any unenforced assertion as Partial. Closing 92 Partial cases is many small changes, not 92 features: group them by the themes in document C section 3.
- **V1's own inconsistencies** (fee 0.25% vs 0.65%, ADV thresholds, two portal generations, blank SD-01..15 answers) block exact reproduction of some golden numbers until the client rules.
- **Seeded data:** the demo NAV history is synthetic and ignores cash flows; real valuation points and flows are needed to verify J02 and J08 numbers.

## 8. What not to do

Do not adopt V3's UI or stack; do not copy V1's layered CSS or JS (reuse the look through our kit); do not invent regulatory dates; do not mark a case done without its assertions enforced and re-verified in the matrix; do not remove working functionality (limits, liquidity, service desk, operations, schedules) while consolidating.
