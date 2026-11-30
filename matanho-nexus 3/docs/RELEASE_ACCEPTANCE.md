# V3.4 UI patch status

Previous design restored. Eight chart/restoration checks, three static checks and 36 preview script syntax checks passed. Browser visual and interaction acceptance remains pending; see UI_V3_4_ACCEPTANCE.md. Backend acceptance status below remains applicable.

# V3.2 release acceptance — authoritative status

Status: implementation candidate for staging acceptance. NOT signed off for live client money.

## Executed in this workspace
- 24 deterministic financial-control tests: passed (FINANCIAL_TEST_RESULTS.txt).
- 3 static release checks: passed.
- 6 TypeScript client runtime tests: passed under Node 24 (TYPESCRIPT_TEST_RESULTS.txt).
- 35 standalone preview inline JavaScript scripts: syntax passed.
- Python compilation and JavaScript syntax checks: passed.

## Not executed here
TypeScript strict compiler checking; full FastAPI/database regression, PostgreSQL migration and concurrent transactions, container build/health/TLS, browser interaction/accessibility/visual checks, security/load tests and backup restoration. Required SQLAlchemy/pytest installation was unavailable; Docker/PostgreSQL executables were absent. Chromium could not start because this runtime denied required socket operations. These are test-environment limitations, not passing results.

Run scripts/verify_release.sh and the PostgreSQL CI workflow, resolve all failures, then complete all 45 UAT cases and record evidence in UAT_TRACKER.csv. The CI workflow is supplied but has not been run here. Existing older QA reports, screenshots, OpenAPI snapshots and release labels are historical and do not establish V3.2 acceptance. Regenerate OpenAPI from the installed application with scripts/export_openapi.py.

## Implemented scope
Exact cent-balanced journal/ledger validation and decimal storage migration; period locks and approval checks; strict trade evidence and comparison including currency/fees; no empty reconciliation sign-off; report source evidence update and validation; scoped work queue and modal keyboard controls; deployer handbook, production Compose/TLS configuration, safe bootstrap helper, nine report schedules and detailed UAT fixtures.

## Material limits
The standalone preview uses sample data and browser storage and is separate from the deployed API application. It is not proof of backend functionality. Trade execution and several analytics fields retain floating-point storage; valuation/performance engines and financial statements still require independent benchmark testing. Existing legacy sub-cent ledger records block migration until investigated. Broader reconciliation families beyond trade matching are not certified by these changes. No live broker/custodian/data-provider integration or SECZim filing acceptance has been tested. Report templates require current prescribed-form and licence review. Dependency versions must be resolved, security-reviewed and locked from a successful build before production.

Release gate: finance owner, operations checker, compliance officer, security owner and deployment owner sign off their evidence. No live deployment was performed in this workspace.
