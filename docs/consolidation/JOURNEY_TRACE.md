# V1 end-to-end journeys (E2E-001..018 = J01..J18) traced through the current app code

Scope: read-only trace of the V1 UAT journeys against apps/api/src, prisma/schema.prisma, apps/web/src and packages/shared/src (permissions.ts). Step-level detail with evidence is in JOURNEYS.tsv (147 rows, one per scripted step). Module-level statuses are inherited from U1/U2/U3.tsv; the cross-module hand-offs were checked in code.

## How to read the verdicts

- Step status: Works = implemented and the hand-off to the next step exists. Partial = implemented in part. Missing = feature absent. Broken = implemented but behaves contrary to the V1 rule.
- First break = first step that is Missing or Broken, or Partial where a golden number cannot be reproduced (BreakReason begins GOLDEN-MISS) or the hand-off to the next module is absent (HANDOFF-BREAK).
- Hard stop = first Missing or Broken step. Verdict `STOPS AT STEP n` uses the hard stop. `CANNOT START` means the hard stop is step 1. No journey runs end to end.
- Our roles are ADMIN, ASSET_MANAGER, OPERATIONS, COMPLIANCE, READ_ONLY plus investor, custodian and company users (packages/shared/src/permissions.ts). Roles cannot be created (admin.controller.ts only edits existing roles and creates users). Mapping that works: Dealer = ASSET_MANAGER (ORDERS_CREATE/EXECUTE); Order, Report and Compliance checker = COMPLIANCE (ORDERS_APPROVE, REPORTS_APPROVE, ONBOARDING_APPROVE; maker!=checker enforced by default for orders, reports, limits and performance locks; onboarding is off by default); Operations Maker and Checker = OPERATIONS (same role, no checker step). No role exists for NAV Checker, Fund Accountant or Accounting Checker, Auditor (READ_ONLY lacks audit.read), Model Developer, Validator or Committee, Treasury, Integration Administrator, Research Analyst, Investment Committee, Cash Checker, Finance Attestor or Filer.
- A path that exists only as a manual workaround (for example hand-typing an external row through the custodian portal) is not counted as the journey working.

## Fixture-level facts that explain many breaks

- Orders have no fee and no reservation. recordFill posts a TRADE at trade date through TransactionsService.record (orders.service.ts, transactions.service.ts): cash and holding move immediately, one Settlement row is created, and settle() only changes its status (settlements.service.ts). So 1,010 / 98,990 / 606 / 404 cannot appear; cash after the golden buy is 99,000.
- "NAV" is the sum of holdings.marketValue plus the cash line (portfolios/valuation.ts). There are no liabilities, units, NAV runs or releases. After price 12 the value is 112,200 (return 2.00%), not 112,090 (1.90%).
- Approval of an onboarding application creates Organisation, Investor and InvestmentAccount only (applications.service.ts approve). No Portfolio, mandate, cash account, funding reference or investor login is created. Portfolio creation (ASSET_MANAGER), CASH_IN (TRANSACTIONS_RECORD: ASSET_MANAGER/ADMIN only), custodian accounts (seed/custodian.ts only) and investor users (ADMIN createUser) are separate manual steps.
- Reconciliation reads InvestmentTransaction and live holdings, never changes them, and resolveException closes a break with a note alone (reconciliation.service.ts:355).
- Capital calls, distributions and Commitment.calledAmount/nav/dpi/tvpi exist only as seed or creation-time values; no route changes them.

## Journey blocks

### J01 Applicant to funded client and first published report
Roles/modules: Applicant, staff (Client Services), Compliance, Operations, report maker/checker, Investor A/B. ONB, CLI, CSH, DOC, RPT, LP, IAM.
Verdict: STOPS AT STEP 5 (steps 1-4 work end to end; decisive hand-off break at step 7).
First break: step 5. No screening provider or field extraction (ONB-006/007), and activation gates ignore screening.
Missing connections: approval to Portfolio/cash account/funding reference; funding reference to bank subscription; bank import to cash; statement to outbox; investor login via ADMIN only.
Needed: create fundable portfolio and funding reference at approval; add subscription import with bank reconciliation; add delivery outbox and investor invitation.

### J02 Controlled buy through settlement, valuation and investor reporting
Roles/modules: Portfolio Manager/Dealer (ASSET_MANAGER), Order Checker (COMPLIANCE), Operations, Custodian, NAV Checker (none), Report Checker. POR, ORD, REC, CSH, NAV, ACC, PER, RPT, LP, AUD.
Verdict: STOPS AT STEP 7 (first break at step 2).
First break: step 2. No fee field, so 1,010 and 98,990 cannot be shown; cash is not reserved.
Missing connections: order to reservation; fill to settled/unsettled split; settlement to bank debit; fill and price to NAV (accrual, units, release); NAV to accounting, performance and investor view; holding to order/fill/settlement drill.
Needed: fee and reservation model with settlement-driven cash/position; NAV run with accruals, units and independent release; portal and reports reading the released NAV.

### J03 Broker API ingestion to independent reconciliation evidence
Roles/modules: Integration Administrator (none), broker sandbox, Operations maker/checker. DAT, REC, ORD, AUD, NFR.
Verdict: CANNOT START.
First break: step 1. No connector module or Data Fabric. Matching (step 5) only runs on rows hand-typed through the custodian portal.
Missing connections: connector to staging to reconciliation population; maker-checker on corrections (step 8 is Broken: note-only resolve).
Needed: server-side connector with request log, pagination, manifest and quarantine; staging approval; reconciliation maker-checker with run history.

### J04 Manual source import, exception correction and checker sign-off
Roles/modules: Operations maker/checker, source owner. REC, DOC, DAT, AUD.
Verdict: CANNOT START.
First break: step 1. No manual counterpart import (REC-002); the only file intake is custodian day-end evidence.
Missing connections: file to staging to batch to run; correction file to rerun with retained prior run; run to sign-off.
Needed: import with mapping, preview, quarantine and commit; run history; independent sign-off.

### J05 Custodian intraday execution to official day-end reconciliation
Roles/modules: Custodian A/B, Operations, checkers. CST, REC, IAM, DOC, AUD.
Verdict: STOPS AT STEP 6 (first break at step 5).
First break: step 5. Day-end pack has totals plus a file but no row-level data (CST-002). Steps 1-4 genuinely work (portal scoping, unique submission, versioned correction, automatic arrival in reconciliation).
Missing connections: day-end file to totals check; pack approval; day-end compared with a frozen internal book (live holdings used); run sign-off. The custodian account to golden portfolio link is seed-only.
Needed: row-level pack parsing with control totals; pack approval; run sign-off; admin creation of custodian accounts.

### J06 Bank fee discovery to posted journal and reconciled cash
Roles/modules: Operations maker/checker, Fund Accountant and Accounting Checker (none). REC, ACC, CSH, NAV, AUD.
Verdict: STOPS AT STEP 2 (first break at step 1).
First break: step 1. No bank statement import; the 150 difference appears only via a custodian-typed day-end cash figure.
Missing connections: reconciliation case to draft journal; journal approve/post to cash; posted entry to trial balance and NAV. Step 7 is Broken: a note alone closes the cash break.
Needed: bank statement import; journals with maker-checker and post; reconciliation resolution that requires a posted journal and bank evidence.

### J07 Sell, cancellation and client withdrawal without over-allocation
Roles/modules: Dealer, Order Checker, Operations, Cash Checker (none), Investor. ORD, CSH, REC, CLI, RPT, LP, IAM.
Verdict: STOPS AT STEP 3 (first break at step 1).
First break: step 1. No fee or reservation, so net 595 and unreserved quantity are not shown; cash 99,585 is unreachable (99,600 without fees).
Missing connections: sell to reservation; cancel to pending-cancel and release; client withdrawal request to approved bank instruction to payment confirmation to cash; instruction change control.
Needed: reservation and pending-cancel states; withdrawal and bank-instruction workflow with independent approval and bank confirmation.

### J08 Stale valuation to NAV release, performance and date-scoped reports
Roles/modules: Valuation Maker and NAV Checker (none), Performance Analyst, Report Checker, Investor. NAV, PER, RPT, DOC, LP, AUD.
Verdict: CANNOT START.
First break: step 1. No NAV input freeze, release or versioning; stale prices only raise a task (nothing blocks).
Missing connections: price approval to NAV; NAV release to performance, reports and investor; restatement to reissue and notification. Performance maths for 5.06% exists but dated valuation points can only be written for today (valuation.ts syncValuation). No income report exists for 300/1,000.
Needed: NAV run/release/restatement; dated valuation load; investor income report with CAT day boundaries.

### J09 Research-led portfolio construction to controlled OMS instructions
Roles/modules: Analyst, Investment Committee (none), Portfolio Manager, Order Checker, Dealer. RES, CON, MOD, RSK, ORD, AUD.
Verdict: CANNOT START.
First break: step 1. No research, decision, target-weight or optimiser entities. Steps 7-8 (draft order, approval) exist only as hand-keyed orders with no proposal link.
Missing connections: research to decision to targets to optimisation to promoted OMS drafts to execution.
Needed: Research, Construction modules and an idempotent promote-to-draft path with a parent proposal ID on Order.

### J10 Private commitment, capital call, distribution and LP metrics
Roles/modules: Private Markets and Investor Services (none; ASSET_MANAGER has PRIVATEMARKETS_MANAGE), Operations, Accounting Checker (none), LP. PM, CSH, ACC, LP, RPT, DOC.
Verdict: STOPS AT STEP 2 (first break at step 1).
First break: step 1. DPI/TVPI are seeded columns, no calculation, no RVPI.
Missing connections: call issue to LP acknowledgement to bank funding to paid-in; distribution to bank to DPI; valuation release to statement. Forecasts (step 5) correctly stay separate from actuals.
Needed: capital-call and distribution workflow with bank-match posting; metric engine from dated actual flows; valuation release.

### J11 Portfolio-company pack to reviewed valuation and LP publication
Roles/modules: Company A user, reviewer (OPERATIONS only), Valuation Checker (none), Report Checker, LP. CMP, PM, NAV, MOD, DOC, LP, IAM.
Verdict: STOPS AT STEP 6 (first break at step 5).
First break: step 5. Pack acceptance (companies.service.ts accept) feeds nothing; no valuation input record or maker.
Missing connections: accepted pack to valuation input to checker release to Commitment.nav/NAV to investor report; internal-only classification for LP content. Steps 1-4 work (scoped upload, draft persistence, idempotent submit, Q&A with versions); step 8 denial of restricted originals works.
Needed: valuation record fed from accepted pack with maker-checker; release updates NAV; report scope classification.

### J12 Margin shortfall to collateral funding, accounting and closure
Roles/modules: Treasury, Risk, Independent Checker, Custodian, Operations, Fund Accountant. FIN, RSK, CSH, REC, ACC, AUD.
Verdict: CANNOT START.
First break: step 1. No facility, collateral, haircut, margin call, pledge or accrual entity (FIN-001..004); no ledger.
Missing connections: all (facility to margin call to collateral proposal to custodian settlement to journal to audit chain).
Needed: Collateral and Financing module plus accounting.

### J13 Model governance to decision-ready risk and limit control
Roles/modules: Model Developer, Validator, Committee (none), Risk Officer (COMPLIANCE), Dealer. MOD, RSK, BI, CON, ORD, AUD.
Verdict: CANNOT START (steps 5-6 are standalone runnable).
First break: step 1. No model entity or roles. Step 6 works: submit() runs the limit engine and a BLOCK returns 422 with the order left DRAFT. Step 5 shows percentages but not the USD 9,000 headroom and cites no model or input versions.
Missing connections: model approval to risk run to limit evaluation; scenario drill reconciling to an approved model (heatmap includes seeded noise); rollback.
Needed: Model Governance with approval and version binding; risk outputs citing model/input versions.

### J14 Accounting close, locked-period challenge and controlled restatement
Roles/modules: Fund Accountant, Accounting Checker, NAV Checker, Auditor (all none), Operations. ACC, REC, NAV, RPT, AUD, IAM.
Verdict: CANNOT START.
First break: step 1. No journal, trial balance, close or lock; transactions.service.ts accepts any trade date, so there is no period control.
Missing connections: source runs and NAV to close pre-check; close to lock; reopening to restatement to report notification.
Needed: Accounting module with period lock; Auditor and accounting roles.

### J15 Weekly/monthly report scheduling, failed delivery and safe retry
Roles/modules: report maker, Report Checker, Scheduler, mail provider, Investor. RPT, CLI, DOC, LP, DAT, IAM, NFR.
Verdict: STOPS AT STEP 3 (first break at step 1).
First break: step 1. Schedules are stored server-side, but have no recipient scope, template or timezone (fixed 06:00 UTC) and no reviewer dependency.
Missing connections: schedule to recipient to dispatch to receipt; no income report so 300/1,000 cannot be produced (step 3). Investor A/B access (step 7) and next-period generation (step 8) are the parts that work.
Needed: recipient and timezone on schedules; income report; outbox with idempotent retry and receipts.

### J16 Regulatory population to approved sandbox filing and receipt
Roles/modules: Compliance Preparer, Finance Attestor, Authorised Filer, Auditor (only COMPLIANCE exists). REG, NAV, ACC, DAT, DOC, AUD, IAM.
Verdict: CANNOT START.
First break: step 1. No Regulatory Reporting entities (REG-001..003).
Missing connections: books/NAV to population to validation to attestation to filing to receipt.
Needed: Regulatory module, regulator sandbox channel, attestation roles.

### J17 Failure, recovery and upgrade without lost financial records
Roles/modules: UAT Lead, Platform Owner, Operations, Security, Accounting Checker. DEP, NFR, DAT, REC, ACC, IAM, AUD.
Verdict: STOPS AT STEP 5 (first break at step 1).
First break: step 1. No trial balance or checksummed baseline export. Idempotent replay of API posts is partly there (steps 2-4 Partial: IdempotencyInterceptor, unique trade references; custodian replay returns 409; stuck PENDING keys).
Missing connections: backup/restore and rollback artifacts; golden buy/NAV and locked-period checks after rollback (no NAV, no period lock).
Needed: runbooks and measured targets; release manifest; NAV and lock features.

### J18 Release acceptance across roles, devices and source evidence
Roles/modules: UAT Lead, Business Owners, Security, Operations, Sponsor. DEP, IAM, NFR, DOC, AUD, E2E.
Verdict: STOPS AT STEP 5 (first break at step 1); cannot be signed off while J03, J04, J06, J08, J09, J12, J14, J16 cannot start.
First break: step 1. 10 of 28 in-scope V1 workspaces do not exist (DEP-003).
Missing connections: build identifier and release-gate record; audit export for archive; environment guard (demo credentials and SEED_ON_BOOT ship by default). Steps 2-3 (smoke sweep, viewports) are undecidable from code alone.
Needed: remaining modules; release manifest and sign-off capture; audit export; production guards.

## Cross-cutting disconnects (ranked by journeys blocked)

| Rank | Missing connection | Journeys blocked | Count |
|---|---|---|---|
| 1 | Role set for the V1 hand-offs (NAV Checker, Fund/Accounting Checker, Auditor, Model roles, Treasury, Integration Admin, Cash Checker, Research/IC, Attestor/Filer); roles cannot be created | J02, J03, J06, J07, J08, J09, J10, J11, J12, J13, J14, J16, J17 | 13 |
| 2 | Fill, settlement and price to an official NAV (fees, accruals, units, release) and from NAV to accounting, performance and investor view | J02, J06, J08, J10, J11, J14, J16, J17 | 8 |
| 3 | Accounting ledger: journals, maker-checker, post to cash, trial balance, period lock and restatement | J02, J06, J10, J12, J14, J16, J17 | 7 |
| 4 | Report and statement chain: income report, version-bound approval, outbox and delivery evidence, official release feeding the investor | J01, J02, J07, J08, J10, J11, J15 | 7 |
| 5 | Bank/cash events to the cash ledger: funding reference, bank statement import, withdrawal and payment approval, distributions, bank-side settlement | J01, J02, J06, J07, J10, J12 | 6 |
| 6 | External source ingestion to the reconciliation population: connector, manual file import, staging/quarantine, row-level day-end pack | J02, J03, J04, J05, J06 | 5 |
| 7 | Reconciliation closure: independent sign-off, run history, resolution requiring posted evidence (note-only resolve closes breaks) | J03, J04, J05, J06, J14 | 5 |
| 8 | Order lifecycle controls: fees, reservations, routing and broker acknowledgement, pending-cancel | J02, J07, J09, J13 | 4 |
| 9 | Onboarding approval to a fundable client: Portfolio, mandate, cash account, funding reference, custodian account link, investor login | J01, J02, J03, J05 | 4 |
| 10 | Upstream decision modules into OMS and risk: research, construction and model approval to order drafts and limit evaluation; company pack and capital events to valuation and Commitment.nav | J09, J10, J11, J13 | 4 |

## Journey verdict table

| Journey | Verdict | First break step | Hard stop step |
|---|---|---|---|
| J01 Applicant to funded client and first report | STOPS AT STEP 5 | 5 | 5 |
| J02 Controlled buy to NAV and statement | STOPS AT STEP 7 | 2 | 7 |
| J03 Broker API ingestion to reconciliation | CANNOT START | 1 | 1 |
| J04 Manual import and checker sign-off | CANNOT START | 1 | 1 |
| J05 Custodian intraday to day-end reconciliation | STOPS AT STEP 6 | 5 | 6 |
| J06 Bank fee to posted journal | STOPS AT STEP 2 | 1 | 2 |
| J07 Sell, cancel, withdrawal | STOPS AT STEP 3 | 1 | 3 |
| J08 Stale valuation to NAV, performance, reports | CANNOT START | 1 | 1 |
| J09 Research to OMS instructions | CANNOT START | 1 | 1 |
| J10 Private commitment, call, distribution | STOPS AT STEP 2 | 1 | 2 |
| J11 Company pack to valuation and LP report | STOPS AT STEP 6 | 5 | 6 |
| J12 Margin shortfall to collateral | CANNOT START | 1 | 1 |
| J13 Model governance to risk and limits | CANNOT START | 1 | 1 |
| J14 Accounting close and restatement | CANNOT START | 1 | 1 |
| J15 Scheduled reports and safe retry | STOPS AT STEP 3 | 1 | 3 |
| J16 Regulatory filing | CANNOT START | 1 | 1 |
| J17 Failure, recovery, upgrade | STOPS AT STEP 5 | 1 | 5 |
| J18 Release acceptance | STOPS AT STEP 5 | 1 | 5 |

## Undecidable from code
- J17 steps 2-8 and J18 steps 2-3: fault injection, restore times, viewports, browser matrix and soak need a run on the approved environment (U3 NFR-003/006/007/008 Unverifiable).
- J15 step 8 and J08 step 6 day boundaries depend on a controlled clock and CAT policy that the app lacks; the UTC versus CAT mismatch is evidenced in code (RPT-001) but the effect on the fixture was not executed.
