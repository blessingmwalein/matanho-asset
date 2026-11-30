# Nexus V3.2 — UAT execution manual

This manual is for the deployed application. The separate HTML preview uses sample browser data and cannot establish server-side permissions, financial posting or production readiness. Execute UAT against an isolated, restored PostgreSQL staging database.

## Preparation and evidence rules

1. The developer completes DEPLOYER_HANDBOOK.md, runs migrations and provides the staging URL, release checksum and database revision.
2. The UAT coordinator records the environment, browser version, tester, role and execution date. Never use live client records.
3. Use a fresh UAT database. Demo accounts use `Matanho!UAT2026#` only in isolated seed mode. Production must disable seed mode.
4. Open separate browser profiles for maker and checker. Logging into a second tab in the same profile can replace the first session.
5. Record each result as Not Run, Pass, Fail or Blocked in UAT_TRACKER.csv. Do not mark a step passed merely because a success message appears: reopen its record, refresh and inspect the audit entry.
6. Attach screenshots, record IDs, request IDs, source statements and independent calculations. Redact secrets and personal data.
7. If the actual result differs, stop the dependent workflow. Record a defect with steps, expected result, actual result and evidence. Retest the failed case and its dependent cases after repair.
8. For API cases, open `/api/docs` on the staging host and use an authenticated session with its CSRF header, or a scoped API token. The developer performs these with the business owner observing. Never place credentials into tickets.

## Personas

| Role | UAT account | Purpose |
|---|---|---|
| Director | director@matanho.local | Independent investment approval |
| Portfolio manager | pm@matanho.local | Portfolio decisions and orders |
| Dealer | dealer@matanho.local | Execution and market-data access |
| Analyst | analyst@matanho.local | Research and source records |
| Operations maker | ops@matanho.local | Evidence ingestion and reconciliation |
| Operations checker | opschecker@matanho.local | Independent reconciliation approval |
| Accountant maker | accounting@matanho.local | Journals, subledger and report preparation |
| Accountant checker | accountingchecker@matanho.local | Independent accounting approval |
| Compliance | compliance@matanho.local | Report approval and compliance rules |
| Client services | clientservices@matanho.local | Controlled report delivery |
| Administrator | admin@matanho.local | Access and integration configuration |
| Investor | investor.horizon@matanho.local | Scoped client viewing |

## Test data and independent calculations

Use a portfolio and instrument returned by the staging application; record their IDs. For trade reconciliation use the actual internal execution reference produced by the OMS. In a dedicated fixture, buy 100 units at 2.50 with fees 2.00: gross is 250.00. Currency must equal the instrument currency; do not label a ZWG instrument USD. Trade date is 2026-11-11 and settlement is 2026-11-13. Net cash 252.00 is an independent expected figure only; the present trade matcher compares gross and fees separately and does not prove settlement cash posting.

For ledger UAT use a new open November 2026 period and effective date 2026-11-11. Base batch: DEBIT CASH 250.00 and CREDIT CAPITAL 250.00 in one currency at FX 1.00. Functional rounding case: DEBIT A 0.01, DEBIT B 0.01, CREDIT C 0.02 at FX 0.50 must be rejected (functional debits 0.02, credits 0.01). Never mix currencies inside a single batch.

Record unique references prefixed UAT- and your run timestamp. Restore the test database before repeating cases with unique provider references. UAT fixtures under `data/uat-v32/` include matching and deliberate exception evidence.

## Acceptance rules

All critical controls must pass with evidence: tenant separation, maker/checker, credential scope/revocation, exact ledger balance, locked periods, source matching and report release gates. No unresolved critical/high defect is acceptable for production. Performance/load, recovery, third-party adapters and institution-specific regulatory sign-off require separate executed evidence. The current release includes local unit/static results; the API, PostgreSQL and browser scenarios below are Not Run here.


## UAT-001 — Sign in and establish the correct role

Priority: High. Role: All staff.

Precondition: Staging URL and accounts supplied.

| Step | Action | Expected result |
|---|---|---|
| 1 | Open the staging URL in a clean browser profile. | Sign-in page loads without a blank content area. |
| 2 | Enter the assigned email and UAT password; select Sign in securely. | Correct person and role appear in the top bar. |
| 3 | Open each visible navigation group. | Only permitted workspaces are shown. |
| 4 | Refresh the browser. | The valid session is retained and the page loads. |
| 5 | Sign out through the profile control and attempt a protected page. | Authentication is required; no protected data remains available. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-002 — Wrong credentials and session rejection

Priority: High. Role: All staff.

Precondition: Signed out.

| Step | Action | Expected result |
|---|---|---|
| 1 | Enter a valid email and deliberately incorrect password. | Sign-in is rejected without exposing whether credentials were partly correct. |
| 2 | Enter the valid credentials. | Successful sign-in is possible below the rate-limit threshold. |
| 3 | Use the developer request tool without cookies to GET /api/portfolios. | HTTP 401 is returned. |
| 4 | Repeat using a fabricated bearer token. | HTTP 401 is returned; no portfolio data is disclosed. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-003 — Dealer market-data permission regression

Priority: Critical. Role: Dealer.

Precondition: Dealer signed in.

| Step | Action | Expected result |
|---|---|---|
| 1 | Open Institutional controls → Security Master & Market Data. | The entire screen loads. |
| 2 | Review market observations and corporate-action history. | Registers render, including empty states where applicable. |
| 3 | Inspect the issuer-fundamentals register. | Read access succeeds despite the Dealer lacking research.view. |
| 4 | Try to create an issuer fundamental directly through the API. | HTTP 403; read access does not grant research source management. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-004 — Daily work queues

Priority: High. Role: Director, Operations, Accountant.

Precondition: At least one pending record for each assigned role.

| Step | Action | Expected result |
|---|---|---|
| 1 | Open My Work. | Permitted queues and counts display. |
| 2 | Select Open register on one queue. | The relevant register opens. |
| 3 | Complete an authorised action on a pending record. | Status changes through the normal controlled route. |
| 4 | Return to My Work and refresh. | The relevant queue count reflects the updated status. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-005 — Keyboard and mobile usability

Priority: High. Role: Any staff.

Precondition: Desktop browser and a 390px mobile viewport.

| Step | Action | Expected result |
|---|---|---|
| 1 | Navigate using Tab and Shift+Tab. | A visible focus outline identifies the active control. |
| 2 | Open a form modal and cycle through its controls. | Tab focus stays inside the modal. |
| 3 | Press Escape. | Modal closes and focus returns to the invoking control. |
| 4 | Switch to mobile width and open the side menu. | Menu and primary actions are reachable; content does not overflow the page frame. |
| 5 | Scroll a wide register horizontally and submit an invalid form. | Data remains readable and validation feedback is visible. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-006 — Client row isolation

Priority: Critical. Role: Investor.

Precondition: At least two clients exist in staging.

| Step | Action | Expected result |
|---|---|---|
| 1 | Sign in as investor.horizon@matanho.local. | Only the assigned client overview is visible. |
| 2 | Open reports and documents. | Only authorised records are returned. |
| 3 | Ask the developer to request another client record ID using this session. | HTTP 403/404 or no data; another client’s content is never returned. |
| 4 | Request /api/portfolios. | HTTP 403 for the seeded Investor role. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-007 — API credential scope and revocation

Priority: Critical. Role: Administrator.

Precondition: Platform governance manage permission.

| Step | Action | Expected result |
|---|---|---|
| 1 | Create an API_CLIENT with scopes ["marketdata.view"]. | A single-use display reveals a token beginning nx_; no plaintext secret is returned in list responses. |
| 2 | Store the secret securely and use it without browser cookies to GET /api/institutional/market-data/observations. | HTTP 200. |
| 3 | Use the same token to GET /api/dashboard. | HTTP 403; owner privileges do not expand the token scope. |
| 4 | Select Revoke in Data & Platform Governance. | Client becomes Revoked. |
| 5 | Repeat the market-data request with the old token. | HTTP 401. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-008 — Cookie CSRF enforcement

Priority: Critical. Role: Administrator/developer.

Precondition: Authenticated browser cookies.

| Step | Action | Expected result |
|---|---|---|
| 1 | POST a protected operation without X-CSRF-Token. | HTTP 403. |
| 2 | Repeat with the cookies plus an arbitrary Bearer header and no CSRF header. | HTTP 403; the additional header cannot bypass cookie protection. |
| 3 | Repeat with the legitimate matching CSRF header. | Request proceeds to normal permission and business validation. |
| 4 | Confirm failed attempts created no business record. | Register and database show no unintended mutation. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-009 — Order maker/checker

Priority: Critical. Role: Portfolio manager and Director.

Precondition: Portfolio with permitted instrument and mandate headroom.

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a small permitted Buy order with rationale and limit price. | Order is stored as Draft and pretrade checks display. |
| 2 | Submit the order. | Submitted/pending approval state is visible. |
| 3 | Try to approve as its maker. | Approval is denied. |
| 4 | Sign in as Director in a separate profile and approve. | Approval succeeds with checker identity and timestamp. |
| 5 | Refresh the order register. | The approved status persists. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-010 — Broker partial fills and overfill protection

Priority: Critical. Role: Dealer.

Precondition: Approved order quantity 100.

| Step | Action | Expected result |
|---|---|---|
| 1 | Open OMS & Execution Evidence and enter a fill of 40 with a unique provider ExecID. | Order becomes Partially Filled and cumulative quantity is 40. |
| 2 | Enter a second distinct fill of 60. | Order becomes Filled and cumulative quantity is 100. |
| 3 | Attempt another fill of 1. | Request is rejected; cumulative quantity remains 100. |
| 4 | Inspect the order and audit trail. | Both valid fills retain source references; no overfill exists. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-011 — Provider replay handling

Priority: Critical. Role: Dealer/developer.

Precondition: Approved order with remaining quantity.

| Step | Action | Expected result |
|---|---|---|
| 1 | Submit a valid execution report with a unique provider reference. | One execution is created. |
| 2 | Replay the identical report before the order closes. | The existing report is returned or replay is rejected without another fill. |
| 3 | Reuse the provider reference with a different price. | Request is rejected; original execution remains unchanged. |
| 4 | Count execution rows and compare cumulative quantity. | Only the original valid quantity is present. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-012 — Valid broker and custodian evidence

Priority: Critical. Role: Operations.

Precondition: An internal execution from the prior order cases.

| Step | Action | Expected result |
|---|---|---|
| 1 | Copy its internal execution reference, ticker, side, currency, quantity, price, gross, fees and dates. | Fields match the internal execution exactly. |
| 2 | Upload matching TRADE evidence separately to the active Broker and Custodian sources. | Both source records are accepted with source IDs and content hashes. |
| 3 | Create a Trades reconciliation run for the trade date. | One internal execution is evaluated against each source. |
| 4 | Open the run detail. | The item is Matched with confidence 1.0 and both source records visible. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-013 — Currency discrepancy

Priority: Critical. Role: Operations.

Precondition: Dedicated execution and source references.

| Step | Action | Expected result |
|---|---|---|
| 1 | Prepare broker evidence identical to the execution except for currency. | Use a different valid three-letter currency. |
| 2 | Ingest it and correct custodian evidence. | Evidence is retained for comparison. |
| 3 | Create the date’s reconciliation run. | The item is a Break, never Matched. |
| 4 | Open differences. | Currency discrepancy and source identities are visible. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-014 — One-cent fee discrepancy

Priority: Critical. Role: Operations.

Precondition: Dedicated execution fixture.

| Step | Action | Expected result |
|---|---|---|
| 1 | Prepare evidence with fees higher by 0.01; leave gross unchanged. | Payload has valid arithmetic and dates. |
| 2 | Ingest the discrepant source and matching opposite source. | Both are accepted as source evidence. |
| 3 | Run reconciliation. | A Break is recorded. |
| 4 | Read the fee differences and independently calculate the variance. | The 0.01 difference is retained and not absorbed by a percentage tolerance. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-015 — Incorrect gross amount rejected on ingestion

Priority: Critical. Role: Operations.

Precondition: Valid trade payload fixture.

| Step | Action | Expected result |
|---|---|---|
| 1 | Change gross from 250.00 to 249.99 while quantity is 100 and price is 2.50. | The prepared file deliberately fails arithmetic. |
| 2 | Submit through the single-record endpoint. | HTTP 422. |
| 3 | Submit the same invalid row in CSV. | Import is rejected rather than silently accepting it. |
| 4 | Inspect source records. | No invalid row was committed. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-016 — Missing data and non-finite evidence

Priority: Critical. Role: Operations/developer.

Precondition: Valid trade fixture.

| Step | Action | Expected result |
|---|---|---|
| 1 | Remove currency and submit. | HTTP 422; missing currency is not inferred. |
| 2 | Remove fees and submit. | HTTP 422; absent fees are not silently zero. |
| 3 | Submit NaN or Infinity as a numeric field. | Request is rejected. |
| 4 | Submit settlement before trade date. | HTTP 422; invalid chronology is rejected. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-017 — Wrong execution reference and orphan records

Priority: Critical. Role: Operations.

Precondition: Two different executions.

| Step | Action | Expected result |
|---|---|---|
| 1 | Give source evidence an unrelated execution reference but similar price/quantity. | Payload remains a valid trade. |
| 2 | Run reconciliation. | It is not assigned to the unrelated execution. |
| 3 | Inspect run rows. | Missing internal-side evidence and orphan source evidence remain breaks. |
| 4 | Confirm one source record is not reused for two internal executions. | Each source candidate is consumed at most once. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-018 — Independent break resolution

Priority: Critical. Role: Operations maker and checker.

Precondition: Open reconciliation break.

| Step | Action | Expected result |
|---|---|---|
| 1 | Open the break and record root cause plus resolution evidence in the note. | Resolution moves to Pending Checker. |
| 2 | Attempt to approve with the resolving user. | HTTP 409 maker/checker conflict. |
| 3 | Review evidence as Operations checker and approve. | Status becomes Resolved, not automatically Matched. |
| 4 | Inspect audit and differences. | Original discrepancy remains traceable alongside the approved explanation. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-019 — Reconciliation sign-off gates

Priority: Critical. Role: Operations checker.

Precondition: One run with an open break and one empty run.

| Step | Action | Expected result |
|---|---|---|
| 1 | Attempt sign-off while a break or Pending Checker item exists. | Sign-off is blocked. |
| 2 | Attempt sign-off as the run maker. | Maker/checker conflict is returned. |
| 3 | Attempt to sign off an empty run. | The system blocks automatic no-activity sign-off. |
| 4 | Resolve all items in a populated run and sign off independently. | Run becomes Signed Off with checker and timestamp. |
| 5 | Repeat sign-off. | Duplicate sign-off is rejected. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-020 — Basic journal validation

Priority: Critical. Role: Accountant maker.

Precondition: Open accounting period.

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a journal for 250.00 with distinct debit/credit accounts, evidence and rationale. | Draft is saved. |
| 2 | Try the same account on both sides. | HTTP 422. |
| 3 | Try amount 250.001. | Sub-cent amount is rejected. |
| 4 | Try a blank evidence reference. | Submission is rejected. |
| 5 | Refresh and reopen the valid journal. | Exact amount, accounts and evidence persist. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-021 — Journal approval and separation

Priority: Critical. Role: Accountant maker/checker.

Precondition: Valid draft journal.

| Step | Action | Expected result |
|---|---|---|
| 1 | Submit the draft as its maker. | Status becomes Pending Approval. |
| 2 | Attempt approval using the maker account. | Maker/checker conflict is returned. |
| 3 | Approve using accountingchecker with a review note. | Status becomes Approved and checker is recorded. |
| 4 | Attempt to approve again. | Invalid state transition is rejected. |
| 5 | Inspect the audit log. | Create, submit and approve events are distinct. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-022 — Balanced investment ledger batch

Priority: Critical. Role: Accountant maker/checker.

Precondition: Open November 2026 period.

| Step | Action | Expected result |
|---|---|---|
| 1 | Create batch with CASH debit 250.00 and CAPITAL credit 250.00, date 2026-11-11, FX 1.00. | Batch is Pending Approval; totals equal 250.00 each. |
| 2 | Attempt self-approval. | Request is rejected. |
| 3 | Approve as independent accountant checker. | Both lines become Posted. |
| 4 | Reopen the register and inspect persisted amounts. | Amounts and functional amounts remain 250.00. |
| 5 | Attempt duplicate reference/transaction ingestion. | No duplicate posting is permitted. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-023 — Unbalanced and duplicate ledger lines

Priority: Critical. Role: Accountant maker.

Precondition: Open period.

| Step | Action | Expected result |
|---|---|---|
| 1 | Submit debit 250.00 and credit 249.99. | Exact imbalance is rejected. |
| 2 | Submit repeated account/side lines within the same batch. | Request asks the maker to combine repeated lines. |
| 3 | Submit a blank account code. | Validation rejects the batch. |
| 4 | Inspect the ledger register after all failures. | No partial batch was committed. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-024 — FX rounding control

Priority: Critical. Role: Accountant maker.

Precondition: Open period.

| Step | Action | Expected result |
|---|---|---|
| 1 | Use the documented 0.01, 0.01, 0.02 batch at FX 0.50. | Input currency balances but functional currency would not. |
| 2 | Submit the batch. | HTTP 422 functional-currency imbalance. |
| 3 | Use a balanced 250.00 debit and credit at FX 1.25. | Batch succeeds with 312.50 on each functional side. |
| 4 | Inspect results before approval. | Both input and functional currency totals are visible or confirmed in the API response/database. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-025 — Ledger effective date

Priority: Critical. Role: Accountant maker.

Precondition: November 2026 period.

| Step | Action | Expected result |
|---|---|---|
| 1 | Submit a balanced batch dated 2026-12-01. | Request is rejected as outside the period month. |
| 2 | Submit an impossible calendar date. | Request is rejected. |
| 3 | Submit the same balanced data dated 2026-11-11. | Batch is staged successfully. |
| 4 | Reopen the batch. | The effective date is retained. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-026 — Period close and lock

Priority: Critical. Role: Accountant checker.

Precondition: Period with an unapproved journal and unsigned reconciliation.

| Step | Action | Expected result |
|---|---|---|
| 1 | Open close precheck. | Pending journals, ledger entries and relevant unsigned reconciliations appear as blockers. |
| 2 | Attempt close with a note. | HTTP 409; period stays Open. |
| 3 | Complete approvals and independent reconciliation sign-off. | Precheck becomes ready only after all blockers are cleared. |
| 4 | Close the period. | Period becomes Closed; approved journals become Posted. |
| 5 | Attempt a new journal or ledger batch in the closed period. | The lock blocks the write. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-027 — Report placeholder release gate

Priority: Critical. Role: Accountant maker and Compliance.

Precondition: Client portfolio and reporting dates.

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a Client Portfolio Report in Documents & Templates. | Draft contains source snapshot and validation state. |
| 2 | Attempt approval without completing source evidence and fees. | Approval is blocked. |
| 3 | Open report and select Complete source evidence as the maker. | Evidence form opens. |
| 4 | Enter verified source references, cash, aggregate value, actual fees, income, withholding and benefits notes; confirm verification. | Draft is saved and revalidated. |
| 5 | Review any remaining validation issues. | Unreconciled totals remain blocked rather than being auto-adjusted. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-028 — Report arithmetic and period validation

Priority: Critical. Role: Accountant maker.

Precondition: Draft report.

| Step | Action | Expected result |
|---|---|---|
| 1 | Enter aggregate value different from holdings plus cash by 0.01. | Validation fails. |
| 2 | Correct aggregate value using the independently reconciled statement. | Total check passes. |
| 3 | Attempt to create a reporting period longer than three calendar months. | Period validation fails. |
| 4 | Try an end date before the start date. | Request or validation is rejected. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-029 — Report independent approval and delivery

Priority: Critical. Role: Compliance and Client Services.

Precondition: Complete validated draft report.

| Step | Action | Expected result |
|---|---|---|
| 1 | Attempt approval as the report maker. | Maker/checker conflict. |
| 2 | Approve as Compliance with evidence review note. | Report becomes Approved. |
| 3 | Attempt to edit approved report data. | Draft-only mutation is rejected. |
| 4 | Deliver using Client Services. | Delivery status/evidence is recorded. |
| 5 | Open the client portal as the relevant investor. | Only that client’s released report is available. A delivery timestamp alone does not prove email transport; verify any external delivery separately. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-030 — Report template source register

Priority: High. Role: Compliance.

Precondition: Template catalogue available.

| Step | Action | Expected result |
|---|---|---|
| 1 | Open each of the nine report/control templates. | Required fields, sections and release controls display. |
| 2 | Compare the source-mapping document and the referenced SECZim publications. | Code and directive references are traceable. |
| 3 | Review Capital Adequacy Evidence Schedule. | It is identified as an evidence schedule requiring the current prescribed filing form. |
| 4 | Record compliance-owner sign-off and any current form/circular changes. | No claim of SECZim certification or automatic filing is made. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-031 — Market observation chronology and approval

Priority: High. Role: Operations and checker.

Precondition: Known instrument.

| Step | Action | Expected result |
|---|---|---|
| 1 | Stage an observation with a future timestamp. | Rejected. |
| 2 | Stage one older than the configured ten-day intake threshold. | Rejected; no unimplemented override is implied. |
| 3 | Stage a current observation with source and provider reference. | Pending Checker. |
| 4 | Attempt self-approval then use independent checker. | Self-approval denied; independent approval succeeds. |
| 5 | Replay identical evidence. | No second observation is created. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-032 — Security identifier workflow

Priority: High. Role: Operations and checker.

Precondition: Known instrument.

| Step | Action | Expected result |
|---|---|---|
| 1 | Use Add Identifier with a controlled type, value, source and effective date. | Pending Checker record is created. |
| 2 | Read the identifiers endpoint /api/institutional/security-master/identifiers. | The saved identifier appears. |
| 3 | Approve via the identifiers approval endpoint as independent checker. | Approved status and checker persist. |
| 4 | Repeat the identifier/type/effective-date combination. | Duplicate is rejected. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-033 — Point-in-time issuer fundamental

Priority: High. Role: Analyst and Director.

Precondition: Source document and content hash.

| Step | Action | Expected result |
|---|---|---|
| 1 | Stage a fundamental with instrument, metric, reporting period, publication time and source hash. | Record remains Pending Checker. |
| 2 | Confirm publication time includes timezone through the API. | Time is retained; timezone-less input is rejected. |
| 3 | Try approval as the maker. | Denied by role or maker/checker. |
| 4 | Approve as Director. | Approval persists without changing the original period, publication time or source hash. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-034 — Risk run reference calculation

Priority: High. Role: Portfolio manager and Director.

Precondition: Known portfolio and 20+ return observations.

| Step | Action | Expected result |
|---|---|---|
| 1 | Open Risk Analytics; enter NAV, confidence and return series. | Input is accepted only with required observations. |
| 2 | Run and stage for review. | VaR/ES and input/version snapshot are saved. |
| 3 | Independently sort losses and reproduce the nearest-rank convention stated by the UI. | Results agree to displayed rounding. |
| 4 | Approve as Director. | Independent approval is recorded; it does not certify a production factor model. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-035 — Optimisation constraints

Priority: High. Role: Portfolio manager.

Precondition: Known portfolio.

| Step | Action | Expected result |
|---|---|---|
| 1 | Enter two unique assets, current weights [0.5,0.5], feasible bounds and symmetric covariance. | Proposal is created for review. |
| 2 | Use lower bounds [0.6,0.6]. | Infeasible bounds rejected. |
| 3 | Use duplicate asset keys. | Rejected. |
| 4 | Use current weights outside specified bounds. | Rejected. |
| 5 | Check sum of returned weights, bounds and turnover against inputs. | Constraints hold within stated numerical precision; no orders are automatically routed. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-036 — Private-market evidence approval

Priority: High. Role: Authorised LP manager/checker.

Precondition: LP manage and approve permissions configured.

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a CALL record with amount, currency, effective date and evidence. | Pending Checker. |
| 2 | Attempt self-approval. | Denied. |
| 3 | Review independently and approve. | Record becomes Approved. |
| 4 | Compare to the underlying capital-call notice. | Amounts and evidence agree; the record itself does not execute a bank payment. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-037 — Compliance rule version and evaluation

Priority: High. Role: Compliance maker/checker.

Precondition: Two distinct users with required permissions.

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a rule issuer_concentration_pct <= 10. | A new Pending Checker version is created. |
| 2 | Try to evaluate before approval. | Rejected. |
| 3 | Approve using a different user. | Rule becomes Active. |
| 4 | Evaluate value 9 and then 11 for separate subjects. | Pass and Breach respectively, with input snapshots. |
| 5 | Inspect both evaluations and audit events. | Rule version and measured input are traceable. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-038 — Integration queue idempotency

Priority: High. Role: Administrator.

Precondition: Governed integration connection.

| Step | Action | Expected result |
|---|---|---|
| 1 | Queue a job with a unique idempotency key and payload. | One queued record is stored. |
| 2 | Replay identical type/key/payload. | Existing job returned without duplication. |
| 3 | Reuse key with a changed payload. | Conflict returned. |
| 4 | Inspect attempts and status. | Queue metadata is accurate; do not expect processing without an implemented worker/adapter. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-039 — Data lineage and document evidence

Priority: High. Role: Operations.

Precondition: Source document available.

| Step | Action | Expected result |
|---|---|---|
| 1 | Upload an approved evidence file in Documents & Templates. | File metadata and hash persist. |
| 2 | Create a lineage record linking output ID to source ID and transformation. | Lineage record is saved. |
| 3 | Open the source and compare its hash independently. | Hash agrees with retained content. |
| 4 | Inspect audit record. | Actor and output/source references are recorded. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-040 — Governance approval bypass regression

Priority: Critical. Role: Administrator/developer.

Precondition: Platform manage permission.

| Step | Action | Expected result |
|---|---|---|
| 1 | POST a non-API governance record with status Approved in the payload. | Server stores it as Draft. |
| 2 | Attempt approval as maker. | Maker/checker conflict. |
| 3 | Approve using a second authorised user. | Approved status is achieved only through the approval route. |
| 4 | Inspect the audit chain. | Creation and approval remain separate events. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-041 — Fresh installation and migration

Priority: Critical. Role: Developer.

Precondition: Clean PostgreSQL staging database and valid environment.

| Step | Action | Expected result |
|---|---|---|
| 1 | Build the container and start the database using the handbook. | Database becomes healthy. |
| 2 | Run alembic upgrade head. | Revision 20261111v32 is installed. |
| 3 | Run alembic current and inspect journal/ledger column types. | Revision matches and monetary columns are NUMERIC(24,2). |
| 4 | Start app and call /api/health and /api/ready. | Both return healthy responses. |
| 5 | Run scripts/verify_release.sh and retain logs. | All application acceptance tests must pass before release. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-042 — Upgrade safety and sub-cent legacy data

Priority: Critical. Role: Developer and Accountant.

Precondition: Restored copy of an existing V3 database.

| Step | Action | Expected result |
|---|---|---|
| 1 | Back up database and document storage; record checksums. | Restorable evidence is retained. |
| 2 | Identify legacy monetary rows with more than two meaningful decimal places. | Accountant reviews the exception list. |
| 3 | Attempt migration with a deliberate sub-cent legacy amount in staging. | Migration stops for reconciliation rather than silently discarding precision. |
| 4 | Resolve the fixture under an approved accounting process and rerun migration. | Upgrade succeeds and totals reconcile before/after. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-043 — Backup and restoration

Priority: Critical. Role: Developer and business owner.

Precondition: Populated staging environment.

| Step | Action | Expected result |
|---|---|---|
| 1 | Create a database backup and matching document-volume archive while writes are quiesced. | Both artifacts and release checksum are retained. |
| 2 | Restore to a new isolated database and document volume. | Restoration completes without altering the original environment. |
| 3 | Open known journal, reconciliation and report IDs. | Records, evidence links and hashes match the source. |
| 4 | Compare control totals and audit verification. | No unexplained difference. |
| 5 | Measure recovery duration and data cut-off. | Documented RTO/RPO evidence is accepted by the business owner. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-044 — Concurrency and tenant acceptance

Priority: Critical. Role: Developer.

Precondition: Two test organisations and concurrent clients.

| Step | Action | Expected result |
|---|---|---|
| 1 | Attempt cross-organisation record IDs for ledger, reports and reconciliation. | No cross-tenant data or mutation is allowed. |
| 2 | Send concurrent execution fills exceeding approved quantity in aggregate. | No overfill is committed; conflicting request fails. |
| 3 | Race journal creation against period close in PostgreSQL. | No entry commits into a period closed first. |
| 4 | Retain transactions, request IDs and row counts. | Control outcomes are reproducible; any failure blocks release. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.


## UAT-045 — Final business acceptance

Priority: Critical. Role: CIO/COO, Finance, Compliance, Technology.

Precondition: All preceding cases completed.

| Step | Action | Expected result |
|---|---|---|
| 1 | Review the UAT tracker, automated results and defects together. | Every critical case has evidence and a named tester. |
| 2 | Review financial/reconciliation control totals and source statements. | Finance and Operations agree on the reconciled results. |
| 3 | Review report templates and current SECZim forms with Compliance. | Local filing requirements and manual steps are explicitly approved. |
| 4 | Review integrations, model validation, security, restore and monitoring evidence. | Outstanding deployment-specific dependencies are either completed or release is blocked. |
| 5 | Record signed acceptance with release hash, database revision and cutover owner. | Production cutover is authorised only for the accepted scope. |

Evidence: screenshots, record IDs, request IDs and independent calculation/source document.

Actual result: ____________________

Status: Not Run / Pass / Fail / Blocked. Defect ID: ______. Tester/date: ______. Reviewer: ______.
