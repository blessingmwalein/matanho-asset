# C. Missing features and gap analysis

Evidence base: a code-verified check of all 207 V1 UAT cases against the current app (189 module cases in [`UAT_COVERAGE_MATRIX.csv`](UAT_COVERAGE_MATRIX.csv) plus 18 journeys traced in [`JOURNEY_TRACE.md`](JOURNEY_TRACE.md)), the V2/V3 code and packs, and screenshots of all three UIs. Definitions of Complete / Partial / Missing / Broken / Unverifiable are in document B section 1 (strict: a screen without enforcement is Partial).

## 1. Headline

- **No end-to-end journey runs today.** Of the 18 V1 journeys, **8 cannot start** (J03, J04, J08, J09, J12, J13, J14, J16) and **10 stop part-way**, at steps 2 to 7 (J01, J02, J05, J06, J07, J10, J11, J15, J17, J18).
- **Module level:** of 189 cases, **21 Complete, 92 Partial, 71 Missing, 5 Unverifiable, 0 Broken** (0 Broken is a case-level finding: defects exist, see section 4). For the 154 P0 cases: 19 Complete, 71 Partial, 60 Missing, 4 Unverifiable.
- **The gap is concentrated.** Eleven modules account for most of the Missing cases: Accounting (13), NAV (7), Cash (5), Collateral & Financing (4), Portfolio Construction (4), Research (3), Regulatory (3), Model Governance (3), AI (3), Data & Integrations (4), Reconciliation (3).
- **What is solid:** custodian intake, company-pack submission, order approval with maker-checker, the pre-trade limit block, forecasts kept separate from actuals, investor isolation, the audit log, server-side permissions.
- **Counts by module** (C = Complete, P = Partial, M = Missing, U = Unverifiable):

| Module | C | P | M | U | | Module | C | P | M | U |
|---|---|---|---|---|---|---|---|---|---|---|
| Onboarding & KYC (ONB) | 4 | 5 | 2 | 0 | | Accounting & close (ACC) | 0 | 0 | 13 | 0 |
| Clients (CLI) | 0 | 4 | 2 | 0 | | Private markets (PM) | 0 | 3 | 2 | 0 |
| Portfolios (POR) | 0 | 5 | 0 | 0 | | Collateral & financing (FIN) | 0 | 0 | 4 | 0 |
| Construction (CON) | 0 | 0 | 4 | 0 | | Performance (PER) | 1 | 3 | 0 | 0 |
| Research (RES) | 0 | 0 | 3 | 0 | | Reports (RPT) | 0 | 6 | 3 | 0 |
| Orders (ORD) | 1 | 11 | 2 | 0 | | Documents (DOC) | 1 | 4 | 1 | 0 |
| Cash (CSH) | 0 | 2 | 5 | 0 | | LP portal (LP) | 1 | 4 | 1 | 0 |
| Corporate actions (CA) | 0 | 2 | 2 | 0 | | Custodian portal (CST) | 3 | 2 | 0 | 0 |
| Reconciliations (REC) | 1 | 13 | 3 | 0 | | Company portal (CMP) | 1 | 2 | 0 | 0 |
| Operations (OPS) | 0 | 4 | 0 | 0 | | BI (BI) | 0 | 3 | 2 | 0 |
| NAV (NAV) | 0 | 0 | 7 | 0 | | Risk (RSK) | 1 | 4 | 0 | 0 |
| Regulatory (REG) | 0 | 0 | 3 | 0 | | Data (DAT) | 0 | 1 | 4 | 0 |
| Model governance (MOD) | 0 | 0 | 3 | 0 | | AI/OCR (AI) | 0 | 0 | 3 | 0 |
| Audit (AUD) | 2 | 1 | 0 | 0 | | Access (IAM) | 3 | 4 | 1 | 0 |
| Deployment (DEP) | 2 | 4 | 1 | 1 | | NFR | 0 | 5 | 0 | 4 |

## 2. Journey results

| Journey | Verdict | First break | Why (short) |
|---|---|---|---|
| J01 Applicant to funded client, first report | Stops at step 5 | 5 | No screening or extraction; approval creates no portfolio, funding reference or investor login |
| J02 Controlled buy to NAV and statement | Stops at step 7 | 2 | No fee or reservation (cash after buy 99,000 vs 98,990); "NAV" is a sum of holdings (112,200 vs 112,090) |
| J03 Broker API ingestion | Cannot start | 1 | No connector module |
| J04 Manual import and sign-off | Cannot start | 1 | No manual import with preview |
| J05 Custodian intraday to day-end | Stops at step 6 | 5 | Day-end pack has totals, no row-level data (steps 1-4 work) |
| J06 Bank fee to posted journal | Stops at step 2 | 1 | No bank import; no journals |
| J07 Sell, cancel, withdrawal | Stops at step 3 | 1 | No reservation, pending-cancel or withdrawal workflow |
| J08 Stale valuation to NAV and reports | Cannot start | 1 | No NAV freeze, release or versioning |
| J09 Research to OMS | Cannot start | 1 | No research, construction or promote-to-draft |
| J10 Private call, distribution, LP metrics | Stops at step 2 | 1 | DPI/TVPI are seeded columns; no call/distribution workflow |
| J11 Company pack to LP report | Stops at step 6 | 5 | Accepted pack feeds nothing (steps 1-4 work) |
| J12 Margin to collateral | Cannot start | 1 | No financing module |
| J13 Model governance to risk | Cannot start | 1 | No model entity (the limit block at step 6 works) |
| J14 Accounting close and restatement | Cannot start | 1 | No journals, trial balance, close or lock |
| J15 Scheduled reports and retry | Stops at step 3 | 1 | No recipients, timezone, outbox or income report |
| J16 Regulatory filing | Cannot start | 1 | No regulatory module |
| J17 Failure, recovery, upgrade | Stops at step 5 | 1 | No baseline export, NAV or lock; recovery steps undecidable from code |
| J18 Release acceptance | Stops at step 5 | 1 | 10 of 28 workspaces absent; cannot sign off while 8 journeys cannot start |

**Cross-cutting disconnects (ranked by journeys blocked)**

| Rank | Missing connection | Journeys |
|---|---|---|
| 1 | Role set for V1 hand-offs (NAV Checker, Accounting Checker, Auditor, model roles, Treasury, Integration Admin, Cash Checker, Research/IC, Filer); roles cannot be created | 13 |
| 2 | Fill, settlement and price to an official NAV (fees, accruals, units, release) and on to accounting, performance and the investor view | 8 |
| 3 | Accounting ledger: journals, maker-checker, post to cash, trial balance, period lock, restatement | 7 |
| 4 | Report chain: income report, version-bound approval, outbox and delivery evidence, release feeding the investor | 7 |
| 5 | Bank and cash events to a cash ledger: funding reference, bank import, withdrawal and payment approval, distributions | 6 |
| 6 | Source ingestion to the reconciliation population: connector, file import, quarantine, row-level day-end pack | 5 |
| 7 | Reconciliation closure: independent sign-off, run history, resolution that needs posted evidence | 5 |
| 8 | Order lifecycle controls: fees, reservations, routing and acknowledgement, pending-cancel | 4 |
| 9 | Onboarding approval to a fundable client (portfolio, mandate, cash account, funding reference, custodian link, investor login) | 4 |
| 10 | Research, construction and model approval into OMS and risk; company pack and capital events into valuation | 4 |

## 3. Gaps by classification

**Fully implemented (21):** ONB-001 to 004 (guided application, validation, draft and resume, eight evidence categories), ORD-013 (chart controls), REC-007 (orphan external records surfaced), PER-002 (benchmark and active return), DOC-001 (multi-page preview), DEP-007, DEP-008 (saved data survives reload; honest failures), IAM-002, IAM-003, IAM-006 (server permissions, tenant isolation, least privilege for custodian/company), LP-002, CST-001, CST-003, CST-005, CMP-001, RSK-004 (limits cannot be silently weakened), AUD-002, AUD-003.

**Partially implemented (92):** the feature exists and the main path works, but at least one stated assertion is not enforced. The recurring reasons, in order of frequency:
1. **No fee, reservation or settled/unsettled model** under orders, positions and cash (ORD-002/004/005/009, POR-003, CSH-002/006).
2. **Single-step controls where V1 requires maker and checker** (REC-011/012/015, IAM-004/005, ONB-008).
3. **No external delivery or import channel** (RPT-005 to 007, REC-001/002, ORD-012, DAT).
4. **Approximations the code itself admits**: dividends from current holdings, simplified NAV change, hard-coded tolerance, UTC day boundaries.
5. **Missing reference-data fields**: mandate, cash account, report recipients, execution reference optional, request due dates.
6. **Not synced to the URL or lost on navigation**, and accessibility gaps (DEP-005/006, NFR-001/002).
The full per-case reasons are in the CSV (`Gap` column).

**Missing (71), by theme:**
- **Accounting and NAV (20):** ACC-001 to 013, NAV-001 to 007.
- **Cash and financing (9):** CSH-001 to 005, FIN-001 to 004.
- **Decision modules (10):** CON-001 to 004, RES-001 to 003, MOD-001 to 003.
- **Regulatory, AI, data (10):** REG-001 to 003, AI-001 to 003, DAT-001, 002, 004, 005.
- **Reconciliation, reports and execution (9):** REC-002, 008, 015; RPT-005, 007, 008; DOC-005; ORD-012, 014.
- **Client, onboarding and corporate actions (6):** ONB-006, 007; CLI-003, 006; CA-002, 003.
- **Other (7):** PM-002, PM-003, LP-005, IAM-007, BI-001, BI-004, DEP-001.
(20 + 9 + 10 + 10 + 9 + 6 + 7 = 71.)

**Unverifiable (5):** DEP-002 (cold-load every entry point), NFR-003 (performance under the approved workload), NFR-006 (cross-browser), NFR-007 (backup restore), NFR-008 (upgrade and rollback). All need a run on the approved environment.

## 4. Defects found in existing code

These are real faults, not missing features. "Verified" = I confirmed the exact line in the code or on screen after the agent found it.

| ID | Defect | Where | Impact | Verified |
|---|---|---|---|---|
| D1 | `POST /transactions` posts a completed TRADE or CASH_OUT immediately for anyone with `transactions.record`, bypassing order limits, order approval and any withdrawal approval | `portfolios/transactions.service.ts` `record()`; controller | **High**: control bypass | Yes (controller and service read) |
| D2 | Onboarding approval sets `kycStatus = VERIFIED` and a 365-day review unconditionally; any `INVESTORS_MANAGE` user can flip it with no evidence or second approver | `applications.service.ts` (line 503); `investors.service.ts` update | **High** | Yes (line 503) |
| D3 | Orders and transactions never check the investor's status or KYC, so suspended or KYC-expired investors can still deal | `orders.service.ts`, `transactions.service.ts` | **High** | Agent finding |
| D4 | Reconciliation: a free-text note resolves a cash or holdings break, no checker, resolved items never reopen; an empty run completes the batch and the close tile reads "Ready" | `reconciliation.service.ts:355`, `reconciliation.engine.ts` | **High** (opposite of V1 REC-011, ACC-009) | Yes (no checker concept) |
| D5 | A new document version can replace an approved document's bytes with no status guard; publication is not tied to the approved version | `documents.service.ts` `addVersion` | **High** | Yes (no guard) |
| D6 | Investor portal and statements use a simple NAV ratio ("simplified MVP model, not time-weighted"), so subscriptions count as gains and the figure disagrees with the performance engine | `investor-portal.service.ts` `seriesReturns`; `statements.service.ts` | **High** (client-facing numbers) | Yes (comment in code) |
| D7 | Demo password is hard-coded in the client bundle, demo logins show unless an env flag is off, and the Render blueprint sets `SEED_ON_BOOT=true` | `login-form.tsx`, `apps/web/Dockerfile`, `render.yaml` | **High** for production | Agent finding |
| D8 | Idempotency: a `PENDING` key never expires, so a crash mid-request makes every retry return 409 forever; the key is not bound to the payload | `common/idempotency/idempotency.interceptor.ts` | Medium | Yes |
| D9 | Logout only writes an audit event; the stateless token stays valid until expiry | `auth.controller.ts` | Medium | Yes |
| D10 | Audit writes outside a transaction swallow errors (an action can succeed unaudited); every anonymous 401 writes an audit row (flood risk) | `audit.service.ts`, `all-exceptions.filter.ts` | Medium | Yes (swallow) |
| D11 | Orders' pre-trade limits run only at submit, not at approval or fill | `orders.service.ts` `approve()` | Medium | Yes |
| D12 | Report date ranges use UTC day boundaries with no end-before-start check; displays mix unlabelled UTC and CAT | `report-definitions.ts` `range()`, `shared/format.ts` | Medium | Yes |
| D13 | Risk heatmap scores include seeded random noise (+/-6), so they cannot reconcile to any model | `insights/risk.service.ts` 425-432 | Medium | Yes |
| D14 | Custodian input: currency defaults to USD (a missing currency is silently accepted); `settlementDate` is regex-only | `shared/schemas/custodian.ts` | Medium | Agent finding |
| D15 | Compliance evidence expiry does not block a company submission | `shared/schemas/reporting-pack.ts` | Medium | Agent finding |
| D16 | A portfolio can be CLOSED or put ON_HOLD with open orders, unsettled trades or holdings; no UI to edit or close | `portfolios.service.ts` | Medium | Agent finding |
| D17 | Dividend entitlements use current holdings, not record-date holdings (documented approximation) | `corporate-actions.service.ts` | Medium | Yes (documented) |
| D18 | Aggregates sum market value with no currency conversion (latent: all seeds are USD) | `holdings.service.ts`, `portfolios.service.ts` | Low/latent | Agent finding |
| D19 | **KPI values truncated** on the dashboard (desktop and mobile) | dashboard KPI card | Medium (UI) | Yes (screenshot) |
| D20 | React hydration error #418 on 29 of 42 page loads (market-status chip computed from `new Date()` during render) | `os-shell.tsx:184` | Low | Yes (page errors) |
| D21 | Selected reconciliation case is not revalidated after a filter or resolve | `recon-workspace.tsx` | Low | Agent finding |

**V2/V3 defects not to carry forward:** the startup crash (`verify_chain` import, fixed in V3's folder only), dead CSS for structures that do not exist, version labels that disagree (3.0.0 / 3.2.0 / "V3.4"), an in-memory rate limiter that is per process, a test that cannot pass against its own limiter, and an all-permission administrator.

## 5. Improvements from V2/V3 to carry forward

Our app is the base (decision), so these are capabilities to port, not code to copy. Complexity: S small, M medium, L large.

| V2/V3 capability | Decision | Why | Complexity | Closes |
|---|---|---|---|---|
| Hash-chained audit with verify endpoint | **Retain** | Tamper evidence; V1 AUD requires immutability and trace | S | AUD-001, J14/J17 evidence |
| MFA (TOTP), lockout, CSRF token, revocable sessions | **Retain** | V1 IAM-001/005 and production guard | M | IAM-001/005, D9 |
| Dynamic RBAC with custom roles | **Retain** | 13 journeys need roles we cannot create | M | IAM-005, cross-cut #1 |
| Accounting: journals, maker-checker, period close and lock, close gate, ledger batches | **Retain** (build into V1's Accounting & Close screen) | Largest gap | L | ACC-001..013, J06/J14 |
| Accounting engines: FIFO lots, accruals, effective interest, FX revaluation, splits and dividends | **Retain** as the calculation core for NAV and corporate actions | Golden numbers in V1 | M-L | NAV, CA, FIN |
| Three-way reconciliation, nine-field match, content hashes, counterparty API keys, seven families | **Retain** | V1 REC-008/016 and J03-J05 | L | REC-002/008/015/016 |
| Calculation-evidence pattern (inputs, results, hash, independent review) | **Retain the pattern** | Apply to NAV, risk, performance | M | NAV-004, MOD |
| Security master, market observations with approval, point-in-time fundamentals | **Retain** | NAV-002/003, RES | M | NAV-002/003, RES |
| Portfolio-construction optimiser (SLSQP, turnover, lots) | **Retain** | CON-001..004 | M | CON |
| Compliance-rule versioning and evaluation | **Evaluate**: our limit book already covers limits; adopt rule versioning only if the UAT needs more | Avoid duplication | M | RSK |
| SECZim-aligned report templates with validation | **Retain**, pending compliance confirmation of current forms | REG, RPT-008 | M | RPT-008, REG |
| Integration jobs, lineage, API clients | **Retain the pattern** | DAT-001..005 | M | DAT |
| Research source collectors (public sites) | **Optional**: network-fragile, links only, no licence evidence | RES is Medium | M | RES |
| Form-detail completeness (`form_details`) | **Retain selectively** | ORD/journal fields | S | ORD-006 |
| Preflight script and PostgreSQL-backed CI | **Retain** | Production readiness | S | DEP |
| V3 frontend, vanilla JS code, dark expanded sidebar, FastAPI stack | **Reject** | Not V1's design; base is our stack | n/a | n/a |

## 6. Conflicts and duplicated implementations (document, client to decide)

| # | Conflict | Sources | Handling proposed |
|---|---|---|---|
| C1 | V1 order ticket fee 0.25% (pre-trade) vs 0.65% (v56 ticket); ADV thresholds 15% / 12% / 25% | V1 `index.html`, `v44`, `v56` | Client states the fee schedule and ADV policy; make both settings |
| C2 | Two V1 investor-portal generations: V59 dark rail and V53 white sidebar | V1 root vs deployment folder | Client picks (D-UI-2 in document A) |
| C3 | V1 flat 28-item nav vs our 6 workspaces with tabs | V1 vs Phase 2 decision | Client picks (D-UI-1) |
| C4 | Case counts: V1 207 (715 steps) vs V2/V3 45 (197) vs 39 (159) vs 17 vs 10; the plain-language pack is 207 cases with 723 steps | UAT packs | V1 is the baseline; V3 packs add only the deltas in document B |
| C5 | Case-ID prefixes reused with different meanings (NAV, ACC, REC, RES, DEP) across V1 and V3 packs | UAT packs | Cite by pack and ID |
| C6 | Reconciliation field count: nine (docs) vs ten (change notes) | V3 docs | Confirm against V3 code when porting |
| C7 | Migration head: `20261111v32` (UAT-041) vs `20261112forms` (FINAL DEP-01) vs `20261112calc`; real head `20261112forms` | V3 docs vs migrations | Real head wins |
| C8 | Sidebar rail width 112 / 80 / 76 px in different V3 notes | V3 docs | Use V1's 72 px |
| C9 | Who delivers a report: Client Services (UAT-029, ROLE_MATRIX) vs manager-only release (REPORT-01) | V3 packs | Client decides |
| C10 | Maximum report period "three months" vs 93 days; 8 vs 9 SECZim templates; turnover one-way (legacy) vs two-way (new engine) | V3 docs | Confirm with compliance and the model owner |
| C11 | System Administrator holds approval permissions vs V1 "no implicit approval" | V3 / ours vs V1 manual | Client decides; recommend removing approvals from ADMIN |
| C12 | Statuses (Not run/Pass/Fail/Blocked/N/A vs NOT RUN/PASS/FAIL/BLOCKED vs Not tested/Pass/Fail/Cannot test), priorities (P0/P1 vs Critical/High), severities (S1-S4 vs Critical to Low), exit gates (V1 100% P0/P1 and 95% overall; V3 none) | UAT packs | Use V1's |
| C13 | V1 open ambiguities (Simple pack SD-01..15): PM-002 distribution fixture, REC-014 price vs quantity, FIN-003 no house-call input, ORD-012 mapping, missing identities, blank NFR targets | V1 Simple pack | Client to answer SD-01..15 |
| C14 | Inside our app: two return methods (simple NAV ratio in portal/statements vs time-weighted engine), two sources for "AUM" (live holdings vs locked returns) | our code | Single source: NAV release (journey cross-cut #2) |
| C15 | ZSE instruments shown in ZWG (V1) vs USD (our securities master) | V1 vs ours | Client decides (D-UI-3) |

## 7. Not verifiable from code, and pending input

- **Provider-dependent:** KYC/sanctions, bank, broker, mail and regulator sandboxes; production scheduler runtime; separately deployed portals; backup, restore, upgrade and rollback; RTO/RPO; cross-browser matrix; p95 and concurrency targets (placeholders only, not approved).
- **Listed as unverified by V3's own decision file:** licensed ZSE/VFEX prices, broker/custodian/bank certification, independent model and accounting validation, penetration test, SECZim sign-off, parallel run.
- **PDF delta (pending):** the client will add PDFs to the V1/V2/V3 folders. When they arrive: `pdftotext -layout`, diff against document B, and record every new or conflicting requirement here. As of this audit the only PDF in the repository is an export of V3's `FINAL_UAT_SCRIPT.md` (all 39 case IDs present; the 6 IDs that did not match a line-start search were confirmed present in the text).

## 8. How this audit was verified

- **Counts:** 207 V1 cases in the register = 189 matrix rows + 18 journeys; no duplicates, none missing, no invalid status (checked by script).
- **Spot-checks against the code (27 points, all confirmed):** no construction, accounting, journal, NAV, cash-ledger, regulatory, model-governance or copilot code or tables; no fee on fills; no OCR or screening provider (only self-declared fields and a note that screening is *not* run); no withholding calculation; no broker routing; pre-trade runs in `submit` only; KYC set VERIFIED on approval; tolerance 0.0001; no checker in reconciliation; no status guard on new document versions; idempotency PENDING without expiry; stateless logout; audit errors swallowed; UTC report ranges; simple NAV ratio in the portal; heatmap noise; five staff roles; ADMIN holds every non-portal permission; onboarding approval creates no portfolio or login; settlement is a status change; NAV is the sum of holdings. Visual claims (KPI truncation, parity of dashboard, orders, reconciliations and RBAC, missing modules) were checked on the screenshots.
- **Originals untouched:** hash snapshots of V1 (72 files), V2 (171) and V3 (178) taken before and after the audit are identical. Excluded as runtime artefacts: `.venv`, `__pycache__`, the V3 database file and `storage`. Earlier in this project V3 received one fix to `admin.py` at your request and a virtual environment from running it; V1 and V2 were never modified.
- **Limits:** status was judged by reading code, not by running every case; Unverifiable items are named above; the V3 screenshots came from your running instance.
