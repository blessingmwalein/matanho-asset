# UI, reporting and comparative review — 12 November 2026

## Delivered

Preview: Dashboard naming; distinct shaded uppercase disclosure headings versus page links; workspace toggle shows the current mode plus the explicit switch action; financing form spacing, labels, native validation and zero-interest support; settings section navigation; responsive Client 360 hero/metrics/tabs. Preview client statement includes an explicit Management fee row awaiting verified calculation. It does not calculate or send statements.

Deployment app: distinct category styling; mandatory explicit Management fee amount and evidence (including zero-fee periods); independent report approval retained; explicit manager verification checkbox and review note; manager-only client-portal release; repeat release blocked; approval data revalidated before release. Audit captures manager, note, time and portal channel. No email delivery provider is implemented. Migration 20261112reports grants the existing reports.deliver permission to manager roles; route checks both permission and role. Client Services cannot release independently. Existing approved statements without the fee line will fail release validation and require controlled remediation.

Report data editing remains restricted to Draft and its maker. Management fee is provided from verified evidence; this patch does not introduce a fee calculation engine or assert correctness of a user-entered fee. The statement must be checked against the mandate, rate, valuation basis, period and ledger before release.

## Executed checks

36 financial/report-control unit tests, 8 chart/restoration tests, 6 TypeScript client transport tests, 3 static checks: 53 passed. 38 preview scripts parsed; application JavaScript and Python syntax checks passed. Test logs are LATEST_CONTROL_TESTS.txt, LATEST_CHART_TESTS.txt and LATEST_SDK_TESTS.txt. Unit tests cover missing/negative/nonfinite/subcent fees, zero-fee evidence, manager versus client-services authority, verification, review notes and duplicate release.

## Not executed

Browser visual/interaction testing: browser policy denied opening the local file URL. No workaround was attempted. A permitted hosted staging URL is required. SQLAlchemy remains unavailable; full application/API, new migration, PostgreSQL locking and integration tests did not run. Updated end-to-end test includes client-services denial and manager release, but has not been executed. Accessibility, cross-device appearance, load, recovery and security acceptance remain unverified. This is not an extensive end-to-end acceptance pass.

## Required UAT

1. Toggle My workspace / All permitted workspaces. Confirm the current mode is clear, only the chosen set appears, headers have chevrons, and links do not. Test expanded/collapsed and keyboard states.
2. Verify Dashboard naming. Open financing form: blank fields blocked, negative commitment blocked, zero interest accepted, draft evidence retained. Check at 320px and 1366px.
3. Use settings section links and existing Save/Reset controls. Verify values after reopening. Preview settings remain local demonstration preferences.
4. Open Client 360, inspect all tabs, long names and action buttons at 100%/200% zoom and narrow widths. No hidden tab content, clipped values or unreachable controls permitted.
5. Create a statement with missing fee: approval blocked. Add explicit management fee and evidence; verify against mandate/ledger. Approve with independent checker. Client Services release must fail. Manager without verification/note must fail. Manager with both releases once; repeat fails. Client portal shows only the released report. Verify audit.
6. Test migration on a restored staging database, tenant isolation, API token scopes and concurrent release requests before deployment.

## Provisional market comparison

Method: shortlist comparison of documented institutional scope and demonstrated deployment maturity, not a hands-on competitor benchmark, pricing study or UI beauty contest. All vendor statements require procurement validation and Zimbabwe-specific connector diligence.

Leading established tier (not ordered within tier): BlackRock Aladdin, SimCorp One, Bloomberg AIM, SS&C Eze Investment Suite. Aladdin documents integrated risk/investment/accounting and connectivity; SimCorp documents integrated investment/accounting; Bloomberg AIM documents portfolio/trading/compliance/operations; Eze documents portfolio management/accounting capabilities.

Nexus ranks fifth on production-readiness evidence in this five-product shortlist. Its local tailoring is an opportunity, not proof of superior Zimbabwean coverage. It lacks the completed runtime, provider, model, security and operational evidence required to rank alongside the four established products. No numerical score or relative ordering among those four is justified by the available evidence.

Sources accessed 12 November 2026:
- https://www.blackrock.com/aladdin/platforms/solutions/aladdin-enterprise
- https://www.blackrock.com/aladdin/platforms/products/aladdin-accounting
- https://www.simcorp.com/solutions/simcorp-one
- https://professional.bloomberg.com/products/trading/order-management-system/aim/
- https://www.ezesoft.com/hubfs/Update%20Tours/EIS/20212_EIS.pdf?hsLang=en
