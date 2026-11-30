# Calculation controls — step-by-step staging UAT

## Preparation and evidence

1. Deploy the release to an isolated staging environment using the deployment guide. Restore an anonymised database copy; never run these cases on live portfolios.
2. Install requirements, apply migrations to `20261112calc`, start the API and confirm `/api/ready` returns ready. Record database version, migration, release checksum and browser version.
3. Provide separate accounting maker/checker, risk maker/checker, portfolio manager/order approver, research analyst/checker and operations maker/checker accounts. Provide a restricted investor account and a user from another organisation. Use managed test passwords.
4. Run `pytest tests/test_end_to_end.py tests/test_calculation_api.py` from the release root. Run the same suite against a disposable PostgreSQL database using `NEXUS_TEST_DATABASE_URL`. Retain logs; an unexecuted test is NOT RUN, never PASS.
5. For every case below record actual result, screenshot or API response ID, evidence hash, tester, date and defect ID. All cases start NOT RUN. Use distinct references and replace sample reference fields only as instructed.

## UI-01 — collapsed rail and branding

1. Open the standalone preview at 1440×900 and 1366×768; then the deployed app after login.
2. Confirm navigation starts collapsed. Check the entire top of the sidebar; expected: no notice, heading or other text overlaps the logo or menu.
3. Move over each icon and tab through each button. Expected: one readable label appears beside the rail, never behind it. Press Escape; expected: label closes.
4. Scroll to the last menu item. Expected: items scroll inside the sidebar; bottom expand control remains accessible and occupies its full width.
5. Expand/collapse ten times; change workspace, zoom to 200%, then repeat. Expected: no stacked labels, clipping or content hidden behind the rail.
6. At 390×844, open and close mobile navigation and choose a workspace. Expected: readable expanded mobile labels, usable targets and no horizontal page overflow. Capture failures.

## CALC-01 — saved evidence and independent review

1. Sign in as accounting maker. Open Accounting → Open calculation tools → Interest accrual.
2. Enter reference UAT-ACCRUAL-001, start 2026-01-01, end 2026-01-02, principal 36500, annual rate 0.1, ACT/365F. Click Calculate and save.
3. Expected: amount 10.00, days 1, Pending review. Reload and expand Saved runs; inputs, output and hash must persist.
4. Reuse the reference. Expected: conflict; one run only.
5. Attempt review as maker. Expected: no review button, or server rejects with 403/409 even if called directly.
6. Sign in as checker. Inspect all inputs and compare independently; enter a note of at least 20 characters and record review. Expected: Reviewed, checker ID/timestamp/note retained.
7. Repeat review; expected: 409. Alter the hash before review on a new case; expected: 409. No ledger journal should be automatically created.
8. Sign in as investor and other-organisation user; attempt GET/POST and direct review by known ID. Expected: investor 403; other organisation cannot retrieve/review the run. Verify the audit record for maker/checker actions.

## ACC-01 — FIFO and residual cost

1. Select FIFO tax lots. Supply lots: A acquired 2026-01-01, quantity 100, cost 1000; B acquired 2026-02-01, quantity 100, cost 1200.
2. Sell 150 on 2026-03-01 at 15 with fees 10. Save under a fresh reference.
3. Expected: A consumes 100/cost1000; B consumes50/cost600; residual B50/cost600; proceeds2240; released cost1600; realised P&L640. Total original cost2200 equals released1600 plus remaining600.
4. Sell201, duplicate lot IDs, or use a future lot. Each must reject; no run is saved. Repeat with mixed explicit instrument/currency tags and confirm rejection.

## ACC-02 — accrual and amortisation

1. Accrue36500 at10% from2024-02-28 to2024-03-01 ACT/365F. Expected20.00; two days even in leap year.
2. Switch to ACT/360; expected20.28. Reverse dates; expected rejection.
3. Effective-interest schedule: opening1000, period rate0.1, cash flows[100,1100]. Expected opening1000/interest100/closing1000 then interest100/closing0.
4. Enter opening100, rate0, cash flow101. Expected over-redemption rejection. Compare a real approved bond schedule independently before acceptance.

## ACC-03 — FX and corporate actions

1. Foreign balance100, book functional100, closing rate1.2, ASSET. Expected closing120 and gain20.
2. Change to LIABILITY. Expected loss20. Zero/negative rate must reject.
3. Split100 shares at2-for-1, cost1000. Expected200 shares, total cost1000, cost per share5; no cash.
4. Dividend100 shares at0.50, withholding10%. Expected gross50, tax5, receivable45. No payment is inferred; reconcile bank receipt separately.
5. Rights issue/merger action must reject as unsupported. Do not substitute split arithmetic for unsupported events.

## REC-01 — seven reconciliation families

1. Choose Snapshot reconciliation. Copy the CASH sample from CALCULATION_EXAMPLES.json. Save: expected one matched row and eligible for review.
2. Change external amount1000 to1001 with zero tolerance. Expected Break, difference-1.00 and review blocked.
3. Set tolerance1 with no policy reference: expected rejection. Supply the actual approved test policy reference: expected match; inspect retained tolerance and policy in inputs.
4. Duplicate the matching key with another row ID: expected Ambiguous, never auto-netted. Duplicate a source row ID: expected input rejection.
5. Change currency on one side: expected two missing-side records, no match. Supply empty snapshots or identical source identifiers: expected rejection.
6. Repeat for BANK/CUSTODIAN (account,currency,date,reference; custodian also instrument and quantity), POSITION (account,currency,asof,instrument,quantity), INCOME (account,currency,date,instrument,event_ref), FEE (account,currency,date,reference), CORPORATE_ACTION (account,currency,date,instrument,event_ref,quantity). Each requires id and amount.
7. Alter one key/amount/quantity at a time. Expected distinct break/missing records. Independently prove feed completeness; a matched uploaded sample is not a complete daily reconciliation.

## RES-01 — structured filing and look-ahead prevention

1. Select Normalise structured filing; provide matching controlled issuer IDs and a 64-character SHA256 from a test document.
2. Import assets10 in thousands, source page12, period2025-12-31. Expected value10000 units and Pending review.
3. Add liabilities6000 and equity3000 in units. Expected identity difference1000 and review blocked. Correct equity4000 and run again; expected check passes.
4. Mismatch issuer IDs, omit source page, duplicate metric/period/currency or set known time before publication. Each rejects.
5. Select Point-in-time facts. Supply publishedJan1, knownJan2, approvedJan3 with timezone offsets. Query Jan2 noon: expected excluded. Query Jan4: included.
6. Add a restatement published/known/approvedJan10. QueryJan4: original remains; queryJan11: restatement selected. Confirm source hashes remain separate.
7. Valuation history: approved price10, shares1000 and EPS-TTM2 all known before valuation date in USD. Expected market cap10000 and P/E5. Set EPS negative or missing: expected null P/E and reason; never an invented ratio.
8. Record that these supplied-data tests do not validate a live filing crawler or PDF parser.

## OPT-01 — constraints, costs and order proposals

1. Select Constrained optimisation. Use two equal-return assets, diagonal covariance0.04, current50/50, bounds0–100%. Expected target50/50 within numerical tolerance.
2. Raise A return to0.3 and cap its group at60%. Expected A<=60.00001%, sum weights100%, residual<=1e-7.
3. Require A>=90% with maximum two-way turnover10%. Expected infeasibility rejection and no saved run.
4. Use risk_budget objective with targets80/20 and equal independent variances. Expected risk contributions approximately80/20 within1e-4 when feasible.
5. Add high proportional trading costs to a small return advantage. Expected reduced/no trading; inspect costs and turnover.
6. Replace covariance with[[1,2],[2,1]]. Expected rejection despite positive diagonal values.
7. Rebalance sample: NAV1000, cash500, A50 shares at10, lot10, target80%, fees1%. Expected proposed buy30, fee3, cash197.
8. Set cash1000/current quantity0/target100%/fees1%. Expected unfunded rejection. Change currency: rejection. Verify no live OMS order or broker message is created.
9. Recheck rounded weights, settlement funding, liquidity and current prices before manually taking any proposal into the controlled OMS workflow.

## RISK-01 — benchmarks and limitations

1. Historical VaR: NAV1000, returns[-.001,-.002,...,-.020], confidence90%. Expected VaR18 and ES19.5.
2. Parametric VaR with20 zero returns: expected0. Re-run Monte Carlo twice with identical seed123 and inputs; results must match exactly.
3. Factor model: weights[.5,.5], loadings[[1],[1]], factor variance.04, specific variances[.01,.01]. Expected variance.045 and contributions summing to.045.
4. Zero-coupon bond: years2, cashflow100, yield10%, annual compounding. Expected price82.6446281 and modified duration1.8181818. Compare DV01 to central repricing with ±0.000001 yield.
5. European call: spot100,strike100,time1,vol20%,rate5%,dividend0. Expected price10.45058357; compare put-call parity and finite-difference sensitivities.
6. Liquidity: positive holding with zero ADV. Expected blocked and null days, not zero days. ADV500/participation10%/holding1000 gives20 days.
7. Backtest: dates in order, losses[10,20,5], forecasts[15,15,15]. Expected one exception on the second date; equality is not an exception. Duplicate/unordered dates reject.
8. Obtain independent model validation with representative ZSE/VFEX data, sparse/stale prices, FX discontinuities and illiquid holdings. This UAT is not that validation.

## PERF-01 — returns and publication boundary

1. TWR: interval1 opening100 closing160 endflow50; interval2 opening160 closing176 endflow0; contiguous dates and evidence references. Expected net TWR21%.
2. Break valuation continuity, reverse dates or omit evidence. Expected rejection.
3. Attribution: weights portfolio60/40, benchmark50/50; returns portfolio10%/3%, benchmark8%/4%. Expected active return1.2%, allocation+selection+interaction equal1.2%, residual approximately zero.
4. Review as a separate authorised user. Expected Reviewed calculation only; no client dispatch or official return publication. Require frozen source NAV, flows, benchmark, methodology and accountant/performance sign-off before external reporting.

## Acceptance

Record each case as PASS/FAIL/BLOCKED/NOT RUN and link evidence. All high-severity defects must close. Obtain role-based business sign-off, independent financial review, security/load results and successful PostgreSQL backup/restore evidence before authorising live use. No prefilled pass status is supplied.
