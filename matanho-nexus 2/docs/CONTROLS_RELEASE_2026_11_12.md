# Nexus calculation controls and navigation release — 12 November 2026

## Release decision

Suitable for developer review and staging UAT. **Not authorised for live portfolios.** This release adds working calculation engines and persisted review evidence. It does not establish independently validated models, complete issuer ingestion, certified external feeds, an automated ABOR, or official-return publication. Do not interpret a `Reviewed` calculation as authority to post, trade, settle or distribute a return.

The standalone HTML remains a browser-local UI preview. It receives the sidebar repair; the new financial engines and calculation tools run in the separately deployed application. The existing backend is Python/FastAPI; the included TypeScript client consumes it. A TypeScript backend rewrite has not been performed.

## Implemented

- Sidebar: 80px collapsed desktop rail, hidden persistent long item labels, readable pointer/keyboard tooltips, compact branding, full-width bottom control. Preview notice moved into the main content so it cannot overlay the navigation. Existing expanded design retained.
- Accounting reference engines: decimal FIFO lot allocation and residual cost, ACT/365F and ACT/360 accrual, effective-interest schedules, asset/liability FX revaluation, splits and cash-dividend entitlements. These generate calculations, not ledger postings. FIFO assumes supplied settled lots from one instrument/currency/account; callers must supply and validate that scope. Mixed supplied instrument/currency tags are rejected. Corporate actions other than split/cash dividend are rejected.
- Attribution/performance: single-period Brinson–Fachler allocation, selection and interaction with a reconciliation residual; linked net TWR with contiguous valuations and end-of-interval external flows. Evidence references are required. The caller remains responsible for source approval and completeness. No automatic official-return promotion.
- Reconciliation: independent snapshot comparison for BANK, CUSTODIAN, CASH, POSITION, INCOME, FEE and CORPORATE_ACTION. Exact account/currency/date/instrument/event keys where applicable; explicit amount/quantity tolerances with a policy reference; duplicate-key ambiguity, missing records and monetary/quantity breaks. Non-empty snapshots required. No cross-currency netting. Unresolved breaks block review. This is additional to the existing trade workflow, not a replacement for certified live feeds or daily sign-off.
- Research: structured filing fact normalisation, exact source/master issuer-ID equality, unit conversion, balance-sheet identity checks where all terms exist, publication/knowledge/approval cut-offs, point-in-time fact selection and valuation history with null ratios for missing/non-positive denominators. A supplied issuer ID/hash is evidence input, not proof that a document was retrieved or authenticated. Remote filing retrieval, PDF/OCR interpretation, issuer mapping approval, scheduling and restatement ingestion remain incomplete.
- Construction: SLSQP optimisation with positive-semidefinite covariance validation, asset/group bounds, fully-invested constraints, turnover, proportional costs, optional risk-budget objective and convergence/feasibility checks. Mean-variance returns/covariance must share the same horizon. Risk budgeting is a constrained numerical objective and may not reach exact budgets. Integer-lot, single-currency order proposals check NAV and available cash including fees; orders are not sent to a broker. Rounded weights and settlement-date funding still need downstream checks.
- Risk: historical VaR with exact empirical tail-mass ES, normal parametric VaR/ES, seeded normal Monte Carlo VaR/ES, supplied-factor covariance decomposition, bond dirty price/duration/DV01/convexity, European Black–Scholes price/delta/gamma/vega/rho, participation-based liquidation days, and Kupiec unconditional-coverage backtesting. One-day VaR only. No full-revaluation nonlinear portfolio simulation, factor calibration, American/exotic pricing, credit model or backtest-independence test.
- Evidence: 19 calculation kinds; tenant-scoped saved inputs/results, version and SHA256, reference uniqueness, role restrictions, independent checker, hash comparison and one-time review transition. No mutation/deletion API for the snapshots. Database administrators can still alter records; hashes are tamper evidence, not WORM storage.

## API and developer hand-off

Migration head: `20261112calc`, following `20261112reports`. New table: `calculation_evidence`. Back up before migration; practise restore and migration in staging. A downgrade deletes calculation evidence and is inappropriate once records must be retained.

Install backend requirements including NumPy and SciPy. Follow the existing `DEPLOYMENT.md` and `DEPLOYER_HANDBOOK.md` for database, secrets, TLS, users and service operation. Run `alembic upgrade head` from `backend` with the intended staging DATABASE_URL. Verify the revision is `20261112calc`. Production must not use development auto-create or sample credentials.

Endpoints:

- `POST /api/calculations/{kind}/runs` with `{ "reference": "unique reference", "inputs": { ... } }`.
- `GET /api/calculations/{kind}/runs` returns the latest 100 authorised organisation records.
- `POST /api/calculations/{kind}/runs/{id}/review` with `evidence_hash` from the displayed run and `note` of at least 20 characters.

Session mutations require the existing CSRF token. API tokens remain scope-restricted. Investor/client accounts cannot access these calculation endpoints. Rights reuse accounting, risk, construction, research, reconciliation and performance permissions. No additional permissions are automatically granted by migration.

Input examples for all 19 kinds: `CALCULATION_EXAMPLES.json`; these are synthetic and must not be confused with source data. Money uses decimal strings; rates are decimal fractions, not percentages. Reference kinds: `fifo`, `accrual`, `amortisation`, `fx_revaluation`, `corporate_action`, `attribution`, `twr`, `reconcile`, `normalise_filing`, `point_in_time`, `valuation_history`, `optimise`, `rebalance`, `var`, `factor`, `bond`, `greeks`, `liquidity`, `backtest`.

Frontend: open Accounting, Investment Subledger, Research, Risk Analytics, Portfolio Construction, Reconciliations or Performance Governance; select **Open calculation tools**. Scalar inputs have labelled fields; arrays/records use an advanced JSON editor. This editor is a staging analyst tool and still needs usability testing. Review inputs/results in Saved runs. A second authorised user can record the review.

The existing risk endpoint now uses corrected empirical-tail ES. The existing portfolio-construction endpoint now uses SLSQP; its legacy max_turnover retains **one-way** semantics. The new calculation engine uses **two-way** turnover (`sum(abs(new-old))`). The API explicitly records the distinction. Do not mix those conventions.

TypeScript SDK adds calculate, calculationRuns and reviewCalculation. It does not retry financial mutations automatically. Existing OpenAPI snapshots predate the new router; regenerate the canonical schema from the running app in staging before generating clients.

## Validation performed and not performed

See `CALCULATION_TEST_RESULTS.txt` for this release's actual local test output. Known-answer tests are developer-authored regression tests, not independent validation. All 19 sample payloads calculate and produce finite JSON. Python source/migrations compile and frontend scripts parse.

Full API/database integration tests, PostgreSQL migration/concurrency tests, browser visual/interaction testing, load/security testing and backup restore were **not run successfully in this environment**. Backend SQLAlchemy/pytest dependencies were unavailable here; earlier dependency retrieval failed. Chromium could not start in this restricted runtime; the browser service blocked access to local files. No bypass was attempted. `tests/test_calculation_api.py` is supplied for staging execution and is not marked passed.

Remaining acceptance gates: independently reproduce financial benchmarks with an external model reviewer; validate against real anonymised fund statements and custodian files; certify source mappings and completeness; tie every official return to frozen approved NAV, flows and benchmark versions; validate taxes/fees/accounting policy with the fund accountant; exercise PostgreSQL upgrades, role isolation, concurrent review, disaster recovery and browser accessibility. Current SECZim forms still require compliance review. No regulatory/GIPS certification is asserted.

## Method references

- SciPy constrained minimisation: https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.minimize.html
- BIS backtesting framework (context only, not a claim of Zimbabwe regulatory applicability): https://www.bis.org/committees/bcbs/basel-framework/standard/mar/32/inforce/2022-01-01/published/2019-12-15
