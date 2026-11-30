# Matanho Nexus — final UAT and live-deployment acceptance script

Release date: 12 November 2026. Migration head: `20261112forms`.

**Current decision: NO-GO for live portfolios.** Local regressions pass, but this is not completed business UAT or independent validation. Every test below starts **NOT RUN**. The tester must enter actual results; expected results are acceptance criteria, not claims that the system already meets them.

## How to execute

1. Use an isolated HTTPS staging deployment and anonymised/synthetic data. Preview-only workflows must use synthetic information because the preview stores data in the browser.
2. Assign separate maker/checker users; do not share accounts. Create a second organisation and restricted investor for negative tests. Record browser/version, viewport, release SHA256, migration revision and dataset ID.
3. Read the workflow-specific prerequisites. Use a unique reference such as `UAT-<case>-<run>` for each transaction. Record pre-test balances and source totals.
4. Perform every numbered action. Compare actual results with the expected result for that step. Capture screenshots for UI evidence and response/audit/source IDs for financial evidence.
5. Mark PASS only when all steps meet the criterion. Mark FAIL for a product defect; BLOCKED for unavailable prerequisite; NOT RUN if unattempted. A simulated connector response, browser-local save or code inspection cannot pass a live integration case.
6. Raise defects with severity, reproducible steps, expected/actual result, record IDs and affected role. Retest fixes on the new checksum and rerun affected regression cases.
7. Obtain signed acceptance by role and then the formal go-live gate. No automatic readiness score or test count authorises live assets.

## Environments and entry points

- Standalone `Matanho_Nexus_Preview.html`: sidebar, client/cash/facility/integration prototype flows only; browser-local records.
- Deployed application `/`: authenticated orders, reconciliation, accounting, research, risk, performance, documents and governance.
- Public onboarding: `/public-onboarding.html`; protected investor/counterparty portals are supplied separately.
- Calculation tools: open the relevant existing workspace and choose **Open calculation tools**. Detailed payload fixtures: `CALCULATION_EXAMPLES.json`.
- Existing deployment/runbooks: `DEPLOYMENT.md`, `DEPLOYER_HANDBOOK.md`, `FORMS_ENHANCEMENTS.md`, `UAT_CALCULATION_CONTROLS.md`.
- Local test command from release root: `python scripts/verify_release.py`. Exit0 means all checks verified; exit1 a failed regression; exit2 unverified launch gates. Do not suppress exit2 in CI.
- Full API tests require dependencies and a disposable database. From release root: `python -m pytest tests/test_end_to_end.py tests/test_calculation_api.py -q`. Set `NEXUS_TEST_DATABASE_URL` to the disposable PostgreSQL URL before execution. Never point tests at live data.

## Role and sign-off matrix

| Role | Primary acceptance responsibility |
|---|---|
| Portfolio Manager / Fund Manager | Navigation, mandate/order inputs, construction, report release, business go-live |
| Dealer | Broker lifecycle, fills, settlement and funding |
| Operations maker/checker | Independent feeds, reconciliation, completeness, replay and daily sign-off |
| Accountant / controller | Journals, tax lots, accruals, FX, corporate actions and close |
| Research analyst/checker | Issuer mapping, source provenance, normalisation and point-in-time history |
| Risk / independent model validator | VaR, factors, sensitivities, liquidity, backtests and methodology limitations |
| Performance analyst/checker | NAV/flow continuity, attribution, official-return governance |
| Compliance | KYC, mandate controls, SECZim templates and regulatory applicability |
| Release / security / infrastructure | PostgreSQL, isolation, authentication, load, backups, recovery and monitoring |

## User stories and detailed cases

### NAV-01

**User story:** As a portfolio manager, I want a quiet collapsed menu so I can focus on my portfolio.

**Tester:** Portfolio Manager

**Prerequisites/test data:** Desktop viewport 1440×900; fresh staging session; permitted workspaces configured.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Sign in and inspect the collapsed sidebar. | A single 76px rail; compact m. brand; no overlapping banner, clipped text or persistent long labels. |
| 2 | Inspect every visible icon from top to bottom. | 20px icons centred within44px targets with consistent spacing; active item has one restrained highlight. |
| 3 | Hover and keyboard-tab to each navigation item. | The full workspace name is available; focus indicator is visible; labels do not cover their own target. |
| 4 | Scroll to the last item and operate the bottom expand control. | Only the navigation list scrolls; the full-width bottom control stays reachable; expanded labels reappear. |
| 5 | Collapse again and press Escape after opening a tooltip. | Rail returns to its original width; tooltip closes; no duplicate branding or text remains. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### NAV-02

**User story:** As an operations user, I want grouped navigation to remain understandable and respect my permissions.

**Tester:** Operations Maker

**Prerequisites/test data:** At least one permitted and one forbidden workspace; some groups initially collapsed.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Expand and collapse each section using mouse, Enter and Space. | Section state and aria-expanded agree; the intended group changes; no unrelated items move unpredictably. |
| 2 | Open a workspace, collapse the rail and expand it ten times. | Selection remains consistent; no repeated handlers or duplicate controls appear. |
| 3 | Toggle My workspace / All permitted workspaces. | One current mode is shown; all permitted mode never exposes an unauthorised workspace. |
| 4 | Attempt the forbidden route directly through its API. | Server returns403 regardless of sidebar visibility. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### NAV-03

**User story:** As a user on a small screen, I want navigation and forms to remain usable.

**Tester:** All internal roles

**Prerequisites/test data:** Chrome, Firefox and Safari where supported; widths390,768,900,901,1366; browser zoom100% and200%.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | At each width open navigation and choose a permitted page. | No page-wide horizontal scrolling or obscured content; mobile labels stay readable; menu can close. |
| 2 | Open a long form; scroll to its last field and actions. | All inputs and save/cancel actions are reachable; keyboard focus is not lost behind an overlay. |
| 3 | Enable reduced motion and repeat expand/collapse. | No unnecessary animated movement; controls still operate. |
| 4 | Capture before/after screenshots at1366×768 and390×844. | Screenshots correspond to the delivered HTML, not separate design mock-ups. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### AUTH-01

**User story:** As a security administrator, I want authenticated sessions and server-enforced permissions.

**Tester:** Administrator and restricted investor

**Prerequisites/test data:** Staging HTTPS endpoint and test users; production configuration without sample credentials.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Attempt a protected endpoint without a session. | 401; no portfolio or client data returned. |
| 2 | Sign in as investor and attempt an accounting calculation or journal mutation. | 403; no record written. |
| 3 | Repeat a cookie-authenticated mutation without the CSRF header. | Request rejected; no financial side effect. |
| 4 | Sign out and reuse the former session credential. | Access denied according to configured session invalidation policy; record any gap as a launch blocker. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### AUTH-02

**User story:** As an institution, I want client and tenant data isolated.

**Tester:** Two organisation administrators

**Prerequisites/test data:** Two seeded test organisations with different client/portfolio IDs.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a record in organisation A and record its ID. | Record belongs to A and is visible only to authorised A users. |
| 2 | From B, request and attempt to review that ID. | 404/403 with no sensitive payload; no ownership reassignment. |
| 3 | Use an investor account associated with another client to query the client record. | Client scope is enforced server-side; no cross-client data disclosure. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### FORM-01

**User story:** As client services, I want complete relationship details without activating an unverified client.

**Tester:** Client Services

**Prerequisites/test data:** Standalone preview; synthetic client data only.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Open Create client; submit without contact, address, tax residency and source-of-funds information. | Required prompts block submission. |
| 2 | Enter a valid legal name, type, owner, currency, contact, email, phone, address, tax residency, objective, horizon, liquidity, statement frequency and evidence references. | Fields accept appropriate formats; optional restrictions/tax reference/fee reference may remain blank when not applicable. |
| 3 | Save and reload the preview; inspect the saved client record. | All added values remain under form_details; KYC stays Pending; no monetary activation occurs. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### FORM-02

**User story:** As operations, I want a cash account mapped to its owner, ledger and reconciliation policy.

**Tester:** Operations Maker

**Prerequisites/test data:** Preview client exists; synthetic bank account and policy references.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Create an account with holder, provider, currency, ownership, effective date, GL code and verified account/settlement references. | Required information is accepted; no hard-coded historical effective date overrides it. |
| 2 | Save, reload and inspect the account and form_details. | Entered ownership/date/GL/policy and supporting references persist; account remains DRAFT. |
| 3 | Attempt to treat the draft as an activated monetary account. | No activation or cash posting is inferred from completing the form. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### FORM-03

**User story:** As a fund manager, I want financing terms captured accurately before using capacity.

**Tester:** Fund Manager

**Prerequisites/test data:** Preview financing workspace; synthetic approved agreement reference.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a facility; set maturity before availability start. | Submission blocked with date explanation. |
| 2 | Select Floating and leave benchmark blank. | Submission blocked until a benchmark is supplied. |
| 3 | Enter haircut101%; then correct it to20% and set undrawn fee0%. | 101 rejected; zero fee accepted. |
| 4 | Complete borrower, mandate, provider, USD-million commitment, dates, rate/day count, payment/repayment, covenants, margin, settlement, review and owner. | Save retains every value in the facility record; state remains Review; legal verification is still required. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### KYC-01

**User story:** As an applicant, I want to submit complete identity, ownership and investment information.

**Tester:** Applicant

**Prerequisites/test data:** Public staging onboarding URL; synthetic data and document references.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Try to advance from Applicant without legal name/email/investment amount. | Cannot advance; first invalid field is identified. |
| 2 | Complete all four steps, including contacts, tax residency, objective, funding, ownership and evidence. | Previously entered values remain when navigating Back; user input renders as text. |
| 3 | Enter owners totalling110%, or omit an owner identity reference. | Submission/step validation rejects the ownership data. |
| 4 | Select PEP Yes or Unsure without details. | Blocked until details are entered. |
| 5 | Review the complete captured information, tick consent and submit once. | One application reference; Submitted state; compliance review required. No automatic client activation. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### KYC-02

**User story:** As compliance, I want sensitive application information protected and reviewable.

**Tester:** Compliance reviewer

**Prerequisites/test data:** Application from KYC-01; access to authorised staging database inspection.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Open the application as compliance. | All identity, ownership, PEP and form_details values are visible to the authorised reviewer. |
| 2 | Inspect the underlying payload column without decrypting it. | Sensitive payload is encrypted; no raw identity/address data in plain audit metadata. |
| 3 | Try to access the application as an unrelated investor. | Access denied. |
| 4 | Record unresolved evidence and attempt activation. | Mandatory unresolved checks prevent activation; retain the response and audit evidence. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### OMS-01

**User story:** As a portfolio manager, I want a documented order proposal with settlement context.

**Tester:** Portfolio Manager

**Prerequisites/test data:** Approved instrument, funded portfolio and broker reference; no live routing.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a draft order; omit decision reference and settlement details. | UI blocks the incomplete enriched form. |
| 2 | Set settlement before intended trade date. | Validation rejects the dates. |
| 3 | Complete quantity/type/price/TIF/broker/rationale plus decision, strategy, custodian, fees and price-source evidence. | Draft created; extended inputs returned in GET orders and displayed in saved detail. |
| 4 | Reload and reopen the order. | Original values and maker remain; estimated fee is not misrepresented as an execution fee. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### OMS-02

**User story:** As a dealer, I want orders to follow approval, execution and settlement controls.

**Tester:** Portfolio Manager, independent approver, Dealer

**Prerequisites/test data:** Sandbox broker and custodian certification; funded portfolio.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Create an order exceeding available cash or holdings. | Pre-trade fails; submission/routing blocked. |
| 2 | Submit a valid draft and try maker approval. | Maker cannot approve own order. |
| 3 | Approve as checker and route through sandbox connectivity. | Only the approved order routes; capture actual broker acknowledgement. A UI toast alone is insufficient. |
| 4 | Send partial fills, a duplicate execution reference, amendment and cancellation cases. | Cumulative quantity/cash remain correct; duplicate does not post twice; unsupported amendment/cancellation paths are recorded as blockers. |
| 5 | Follow settlement through cash/position reconciliation and accounting. | Broker, custodian, internal positions and ledger agree. Any unsupported step blocks live use. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### ACC-01

**User story:** As an accountant, I want complete journal evidence and controlled posting.

**Tester:** Accounting Maker and Checker

**Prerequisites/test data:** Open accounting period and portfolio.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Enter journal effective date after selected period end. | 422; no journal persisted. |
| 2 | Enter reversal on/before effective date, same debit/credit account or missing evidence. | Rejected with actionable message. |
| 3 | Save a balanced valid journal with source document, dates, tax policy and treatment note. | All fields persist; draft only. |
| 4 | Submit and independently approve; attempt duplicate approval. | Exactly one authorised posting; repeated action rejected; checker sees captured evidence. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### ACC-02

**User story:** As a fund accountant, I want FIFO sales to conserve acquisition cost.

**Tester:** Accounting Maker

**Prerequisites/test data:** Calculation tools; fresh reference.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Supply lots A100 shares/cost1000 onJan1 and B100/cost1200 onFeb1; sell150 onMar1 at15 with fee10. | Released cost1600; net proceeds2240; realised profit640; residual B50/cost600. |
| 2 | Reconcile original cost2200 to released and remaining cost. | 1600+600=2200 exactly to cents. |
| 3 | Repeat with201 shares, duplicate lot IDs or future acquisition date. | Rejected; no reviewed or posted result. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### ACC-03

**User story:** As an accountant, I want accrual and amortisation conventions explicit.

**Tester:** Accounting Maker

**Prerequisites/test data:** Calculation tools.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Accrue36500 at10% from2024-02-28 to2024-03-01 ACT/365F. | Two days;20.00. |
| 2 | Change basis toACT/360. | 20.28. |
| 3 | Use carrying1000, period yield10%, cash flows100 and1100. | Interest100 each period; final carrying0. |
| 4 | Use carrying100, zero yield and receipt101. | Over-redemption rejected; no forced zero residual concealing error. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### ACC-04

**User story:** As an accountant, I want FX and corporate-action calculations to preserve signs and basis.

**Tester:** Accounting Maker

**Prerequisites/test data:** Calculation tools.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Foreign100, book100, closing rate1.2 for ASSET; then LIABILITY. | Asset gain20; liability loss20; closing value120. |
| 2 | Split100 shares2-for-1 with total cost1000. | Quantity200; cost1000; unit cost5; no cash. |
| 3 | Dividend100 shares at0.50 with10% withholding. | Gross50; tax5; receivable45; payment not inferred. |
| 4 | Attempt unsupported merger/rights action. | Explicit rejection, not split/dividend approximation. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### ACC-05

**User story:** As a controller, I want period close to prevent unapproved or unreconciled books.

**Tester:** Accounting Checker

**Prerequisites/test data:** Period with pending journals and unresolved reconciliation.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Attempt close while journals/reconciliation remain open. | Close blocked with outstanding items. |
| 2 | Resolve required items, independently approve and close. | Closed timestamp/actor retained; trial balance and source totals reconcile. |
| 3 | Attempt a backdated posting into the closed period. | Server rejects; no hidden alteration of official figures. |
| 4 | Reconcile total debits and credits and cash/position control accounts against independent schedules. | No unexplained difference; accountant signs off the evidence. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### REC-01

**User story:** As operations, I want reconciliation to cover each independent source family.

**Tester:** Operations Maker and Checker

**Prerequisites/test data:** Independent internal/external test snapshots; exact policy references.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Run identical BANK, CUSTODIAN, CASH, POSITION, INCOME, FEE and CORPORATE_ACTION sample pairs separately. | Each family matches its specified account/currency/date/reference/instrument/event keys. |
| 2 | Alter amount by1 with zero tolerance; alter position/action quantity separately. | Breaks identified with correct differences; review blocked. |
| 3 | Change currency or reference on one side. | Missing-side records; no cross-currency or fuzzy-reference netting. |
| 4 | Duplicate a key with a new row ID; then duplicate a row ID. | First is Ambiguous; second is rejected input. |
| 5 | Upload empty snapshots or identical source identities. | Rejected; empty data cannot produce a clean sign-off. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### REC-02

**User story:** As operations control, I want tolerances, completeness and replay governed.

**Tester:** Operations Checker

**Prerequisites/test data:** Certified sandbox source feed with sequence/control totals.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Set non-zero tolerance without a policy reference. | Rejected. |
| 2 | Use an approved tolerance; inspect matched input/output and retained source IDs. | Tolerance and policy are recorded; every match traceable. |
| 3 | Omit a source sequence and retry an already received file/message. | Gap detected; duplicate does not create extra records. Missing sequence/replay implementation is a launch blocker. |
| 4 | Obtain complete-day bank/custodian totals and reconcile them to the run. | Coverage independently proved; matching a subset is insufficient. |
| 5 | Attempt maker sign-off and then independent sign-off. | Segregation enforced; immutable daily sign-off evidence retained. Calculation Reviewed alone is not daily sign-off. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### RES-01

**User story:** As a research analyst, I want reliable issuer matching and normalised facts.

**Tester:** Research Analyst and Checker

**Prerequisites/test data:** Approved issuer map; hashed synthetic filing; source pages.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Import a structured assets value10 in thousands. | Normalised value10000 units; source page/hash retained. |
| 2 | Mismatch master and source issuer IDs; omit page; duplicate metric-period-currency. | Each case rejects. |
| 3 | Import assets100, liabilities60, equity30. | Identity difference10; review blocked. |
| 4 | Correct equity40 and review as another authorised user. | Identity check passes; independent review recorded; document authenticity still requires source verification. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### RES-02

**User story:** As a portfolio manager, I want historical research free of look-ahead bias.

**Tester:** Research Analyst

**Prerequisites/test data:** Original fact publishedJan1/knownJan2/approvedJan3; revised fact known/approvedJan10–11.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Query as-ofJan2 noon. | Original fact excluded until approval. |
| 2 | QueryJan4; thenJan12. | Jan4 uses original; Jan12 can select approved restatement; original evidence remains retained. |
| 3 | Use price10, shares1000, EPS-TTM2, all same-currency and known before valuation. | Market cap10000; P/E5. |
| 4 | Make EPS missing/negative or price known after as-of. | Missing/non-positive EPS gives null ratio with reason; future-known price rejects. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### RES-03

**User story:** As research operations, I want automatic filing ingestion with provenance.

**Tester:** Research Operations

**Prerequisites/test data:** Issuer-authorised sources, permissions and ingestion service in staging.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Publish/identify a new test filing on an approved source and run the scheduled ingestion. | Bytes stored with source URL, retrieval time, digest, issuer mapping and job history. |
| 2 | Replay the same filing; then introduce a restatement and a similarly named wrong issuer. | Duplicate suppressed; restatement versioned; wrong issuer quarantined. |
| 3 | Compare extracted financial statements against source pages. | Units/currency/period/consolidation basis agree; extraction uncertainty routes to review. |
| 4 | Record current implementation gaps. | Automatic retrieval/parsing workflow remains a launch blocker where absent; structured import is not marked as a crawler pass. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### OPT-01

**User story:** As a portfolio manager, I want feasible constrained portfolio proposals.

**Tester:** Portfolio Manager

**Prerequisites/test data:** Synthetic2-asset model; same return/covariance horizon.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Use equal returns and independent variances0.04, current50/50, unconstrained long-only bounds. | Target approximately50/50; weights sum1. |
| 2 | Raise A return and cap A group at60%. | A<=0.6000001; max violation<=1e-7. |
| 3 | Require A>=90% with two-way turnover limit10%. | Infeasible solution rejected. |
| 4 | Supply covariance[[1,2],[2,1]]. | PSD validation rejects despite positive diagonal. |
| 5 | Apply risk budget80/20 and high trading-cost variants. | Feasible case approaches budget; high costs suppress unnecessary turnover; diagnostics retained. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### OPT-02

**User story:** As a dealer, I want funded lot-sized rebalance proposals before execution.

**Tester:** Portfolio Manager and Dealer

**Prerequisites/test data:** Single-currency calculation; no live broker routing.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | NAV1000, cash500, holding50 at10, lot10, target80%, fee1%. | Proposed buy30; fee3; ending cash197. |
| 2 | Cash1000, no holding, target100%, fee1%. | Unfunded proposal rejected. |
| 3 | Change trade currency without an approved FX workflow. | Cross-currency sizing rejected. |
| 4 | Recheck rounded constraints, current prices, liquidity and settlement funding before OMS creation. | Proposal alone does not create executable/live orders; each downstream gate must be evidenced. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### RISK-01

**User story:** As a risk manager, I want reproducible VaR and tail-loss measures.

**Tester:** Risk Analyst and independent reviewer

**Prerequisites/test data:** Known-answer inputs; fresh references.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Historical NAV1000, returns-.001 through-.020, confidence90%. | VaR18; expected shortfall19.5. |
| 2 | Parametric method with20 zero returns. | VaR0 and ES0. |
| 3 | Run Monte Carlo twice with identical inputs and seed123. | Exactly reproducible results. |
| 4 | Inspect assumptions and model version. | One-day arithmetic/normal assumptions are explicit; not represented as full nonlinear portfolio repricing. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### RISK-02

**User story:** As a risk manager, I want independently checked sensitivities and decomposition.

**Tester:** Risk Analyst

**Prerequisites/test data:** Independent spreadsheet/vendor benchmark prepared separately.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Weights50/50; loadings1/1; factor variance.04; specific variances.01/.01. | Portfolio variance.045; variance contributions sum.045. |
| 2 | Zero coupon100 due in2 years, yield10%, annual frequency. | Price82.6446281; modified duration1.8181818; DV01 agrees with central repricing. |
| 3 | European call spot100,strike100,time1,vol20%,rate5%,dividend0. | Price10.45058357; put-call parity holds. |
| 4 | Compare delta/gamma/vega/rho to independent finite differences and document units. | Differences within approved tolerances; model limitations signed by independent reviewer. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### RISK-03

**User story:** As risk control, I want liquidity and backtesting to flag weak assumptions.

**Tester:** Risk Analyst

**Prerequisites/test data:** Time-aligned ex-ante forecasts and realised losses.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Holding1000, ADV500, participation10%. | 20 liquidation days under constant-volume assumption. |
| 2 | Use positive holding and zero ADV. | Blocked/null days, never instant liquidity. |
| 3 | Losses10,20,5 against forecasts15,15,15 on ordered dates. | One exception on second date; equality does not count. |
| 4 | Duplicate/unorder dates and use retrospective forecasts. | Invalid alignment rejected; retrospective inputs must not be accepted as ex-ante evidence. |
| 5 | Obtain external validation covering sparse/stale Zimbabwe prices and FX discontinuities. | Independent evidence required; developer tests alone do not close the risk-model gate. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### PERF-01

**User story:** As performance control, I want returns and attribution to reconcile.

**Tester:** Performance Analyst and Checker

**Prerequisites/test data:** Frozen test valuations and external-flow references.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Interval1 opening100,closing160,endflow50; interval2 opening160,closing176,endflow0; contiguous dates. | Linked net TWR21%. |
| 2 | Break opening/previous-closing continuity or omit evidence. | Rejected. |
| 3 | Portfolio weights60/40, benchmark50/50; portfolio returns10%/3%, benchmark8%/4%. | Active return1.2%; allocation+selection+interaction1.2%; residual near zero. |
| 4 | Review with an independent checker. | Reviewed calculation retains input/output hash; it does not automatically publish an official return. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### PERF-02

**User story:** As a fund manager, I want official returns released only from approved frozen evidence.

**Tester:** Fund Manager, Accountant, Performance Checker

**Prerequisites/test data:** Approved NAV, dated flows, benchmark history, methodology and fee policy.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Attempt official publication with missing/unapproved NAV, flow or benchmark evidence. | Blocked; absent enforcement is a launch blocker. |
| 2 | Freeze the complete approved package and independently reproduce results. | Version/hash/period/currency/methodology and approvers retained. |
| 3 | Correct an input after release. | Original remains immutable; correction uses a versioned restatement with reason and separate approval. |
| 4 | Confirm client dispatch is separately authorised. | No automatic sending from calculation approval. Current incomplete official-return workflow remains unresolved until demonstrated. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### REPORT-01

**User story:** As a fund manager, I want client statements reviewed before sending.

**Tester:** Report Maker and Fund Manager

**Prerequisites/test data:** Client portfolio report with verified data and explicit management fee.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Omit management fee, use negative fee or omit evidence for zero fee. | Validation rejects each case. |
| 2 | Populate balances, transactions, performance and a supported management-fee line. | Totals reconcile to source; fee and currency visible. |
| 3 | Attempt dispatch as client services or before approval. | Blocked. |
| 4 | As manager confirm verification and supply substantive review note; release once. | Controlled portal release recorded; repeat rejected; no email delivery is claimed without transport evidence. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### REPORT-02

**User story:** As compliance, I want reports mapped to current SECZim requirements.

**Tester:** Compliance Officer

**Prerequisites/test data:** Current authoritative forms/guidance supplied and dated by compliance.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a field-by-field mapping from each report template to the applicable current form. | All mandatory fields, declarations, signatories, periods and submission formats accounted for. |
| 2 | Check representative PDF/Excel exports with actual anonymised fund data. | No truncation; amounts/dates/currency agree; required signatures/approvals present. |
| 3 | Record discrepancies and obtain compliance sign-off. | No template is labelled compliant solely because a developer used an older standard. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### DATA-01

**User story:** As operations, I want safe Excel/CSV onboarding with row-level feedback.

**Tester:** Authorised importer

**Prerequisites/test data:** Approved template; synthetic rows; import endpoint enabled.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Import a valid small CSV and XLSX with controlled identifiers. | Expected records staged with row/source evidence; no implicit approval. |
| 2 | Import duplicate identifiers, invalid dates/currencies, missing columns and malformed numbers. | Row-specific errors; no silent conversion or partial undocumented loss. |
| 3 | Repeat the same file and test size/type limits. | Duplicate handling and limits enforced; no duplicate economic records. |
| 4 | Verify spreadsheet-formula-like content is not executed in exported files. | Export escapes unsafe cells or treats them as text; failure is a security defect. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### INT-01

**User story:** As integration operations, I want complete connection configuration and reliable retries.

**Tester:** Integration Administrator

**Prerequisites/test data:** Sandbox source and secrets manager; authorised credentials.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Configure owner, support email, environment, schema, schedule/timezone, source/scope, sequence, timeout/retry/retention and licence. | All fields persist; credentials excluded from ordinary form_details/logs. |
| 2 | Test authentication failure, timeout and malformed schema against a real sandbox. | Observable errors and bounded retry; no simulated healthy status counted. |
| 3 | Replay one message after failure and process a duplicate. | Exactly-once economic effect through idempotency; complete audit trail. |
| 4 | Rotate/revoke credentials and verify failure with former credentials. | Old access denied; new access works; no secret disclosure. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### DEP-01

**User story:** As a developer, I want reproducible PostgreSQL deployment and migration.

**Tester:** Release Engineer

**Prerequisites/test data:** Disposable PostgreSQL16 staging database; production-like environment configuration.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Install the documented dependencies and run alembic upgrade head from backend. | Migration completes at20261112forms; no development auto-create used. |
| 2 | Confirm form_details backfill and calculation_evidence table against an upgraded copy. | Existing records preserved; JSON defaults valid; foreign keys and unique constraints present. |
| 3 | Start app behind TLS proxy; call /api/health and /api/ready. | Health responds; readiness proves database access; no debug/sample secret configuration. |
| 4 | Run HTTP integration suite using NEXUS_TEST_DATABASE_URL pointing to disposable PostgreSQL. | All assertions pass with retained logs; SQLite-only success is not sufficient. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### DEP-02

**User story:** As operations, I want atomic review and financial transactions under concurrency.

**Tester:** Release Engineer and Operations Checker

**Prerequisites/test data:** PostgreSQL staging; two independent authenticated sessions.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Simultaneously approve/review the same pending record. | One transition succeeds; other conflicts; no double posting or inconsistent checker. |
| 2 | Replay identical order-fill/journal/import request after network interruption. | One economic effect; uncertain response can be reconciled by stable reference. |
| 3 | Terminate an application transaction before commit and inspect balances. | Rollback leaves no partial ledger/cash/position changes. |
| 4 | Repeat across organisation boundaries. | Locks and constraints do not weaken tenant isolation. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### SEC-01

**User story:** As the institution, I want independently tested security before live assets are loaded.

**Tester:** Independent Security Tester

**Prerequisites/test data:** Written staging scope, synthetic data and test account matrix.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Assess authentication, MFA/SSO/session lifecycle, RBAC and privileged access against the agreed requirements. | Required capabilities demonstrated; missing SSO/MFA/SCIM controls explicitly unresolved. |
| 2 | Test input injection, stored/reflected XSS, file uploads, SSRF, CSRF and API scope bypass. | No exploitable critical/high findings; remediation retested. |
| 3 | Review secrets, logs, encryption, dependency vulnerabilities and backup access. | No exposed credentials/sensitive data; accepted findings have named owners and dates. |
| 4 | Issue independent security sign-off with evidence. | Signed report; developer syntax/unit tests do not substitute. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### LOAD-01

**User story:** As operations, I want capacity and response targets demonstrated under realistic load.

**Tester:** Performance Engineer

**Prerequisites/test data:** Business-approved concurrent-user/request-volume/p95/error-rate targets recorded before execution.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Create representative anonymised portfolio, price, journal and document populations. | Dataset sizes and distribution documented; not only sample rows. |
| 2 | Run ramp, steady-state and spike loads across reads, calculations, imports and approvals. | Measured latency/error rates within pre-agreed thresholds; no arbitrary pass target selected afterwards. |
| 3 | Inspect database locks, worker CPU/memory, queues and resource limits. | No runaway memory, deadlock, data loss or unbounded backlog. |
| 4 | Reconcile economic totals after load. | No duplicate/lost writes or drift; report includes test scripts and raw results. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### DR-01

**User story:** As operations, I want recoverable books and documents after an outage.

**Tester:** Database/Infrastructure Administrator

**Prerequisites/test data:** Approved RPO/RTO, encrypted backup repository and isolated restore host.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a known test journal/document/calculation and record balances, IDs and hashes. | Recoverable checkpoints documented. |
| 2 | Take database and document backups using the deployment runbook. | Both datasets backed up; encryption/access/retention verified. |
| 3 | Restore to an isolated clean environment; record start/end times and recovered checkpoint. | Measured recovery meets approved RTO/RPO; no overwrite of production. |
| 4 | Check logins, ledger totals, document downloads/hashes, audit chain and reviewer records. | Data reconciles to backup point; missing dependencies identified. |
| 5 | Practise failover/rollback and sign the exercise. | Operational team can execute runbook; signed evidence retained. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

### GO-01

**User story:** As the accountable fund manager, I want an evidence-based go-live decision.

**Tester:** Fund Manager, Compliance, Risk, Finance, Security and Operations

**Prerequisites/test data:** All prior cases executed; defects triaged; deployment checklist complete.

**Initial execution status:** NOT RUN

| Step | Action | Expected result |
|---|---|---|
| 1 | Review every NOT RUN/BLOCKED/FAIL and unresolved defect. | No critical/high financial, security, data-integrity or recovery blocker remains. |
| 2 | Verify licensed market data, full security-master coverage and certified broker/custodian/bank feeds. | Contracts/entitlements, coverage reconciliation and live/sandbox certification recorded. |
| 3 | Obtain independent model/accounting/performance validation and current report compliance approval. | Signed evidence linked to the exact build and methodology versions. |
| 4 | Approve rollout, rollback owner, support contacts, monitoring and limited initial portfolio scope. | Written authorisation and staged rollout plan. Without it the decision remains NO-GO. |

**Actual result:** ____________________  
**Evidence / record IDs:** ____________________  
**Defect / severity:** ____________________  
**Final status / tester / date:** ____________________

## Defect and acceptance records

| Severity | Definition | Release treatment |
|---|---|---|
| Critical | Wrong/lost/duplicated money or positions, unauthorised access, unrecoverable data | Stop; fix and independently retest |
| High | Broken required workflow/control, incomplete source coverage, unusable core navigation | Block live launch |
| Medium | Material usability/reporting issue with controlled workaround | Named owner, risk acceptance and dated fix |
| Low | Cosmetic issue without control/data impact | Record and prioritise |

For each defect retain: ID; case and step; exact build; role; environment; inputs; expected/actual; screenshot/log/reference; owner; fix version; retest result; closure approver. Never paste credentials into evidence.

## Final sign-off

- Build SHA256 / deployment revision: ____________________
- Executed / passed / failed / blocked / not-run counts: ____________________
- Open critical/high defects: ____________________
- Independent model/accounting/performance validation references: ____________________
- Market/broker/custodian/bank entitlement and certification references: ____________________
- Security/load/restore evidence and measured RTO/RPO: ____________________
- SECZim/current-form compliance approval reference: ____________________
- Business/Finance/Risk/Compliance/Security/Operations signatures and dates: ____________________
- Rollout scope, rollback trigger and accountable incident owner: ____________________
- Decision: GO / CONDITIONAL STAGING ONLY / NO-GO: ____________________

The delivered build remains NO-GO for live portfolios until this evidence is completed. Some acceptance cases intentionally expose currently incomplete functionality; they must not be waived by marking a prototype or calculation-only capability as a production pass.
