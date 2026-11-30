# Live deployment decision — 12 November 2026

**Decision: NO-GO for live portfolios. Staging review is permitted.**

The collapsed sidebar has been polished and the release has passed114 targeted local checks:48 control/form tests,44 financial-engine tests,19 Node tests and3 asset checks. Frontend JavaScript and backend Python syntax checks pass. The preview's42 inline scripts parse. These are developer checks, not independently executed UAT.

| Gate | Evidence available | Status / owner |
|---|---|---|
| Local regression/source integrity | FINAL_TEST_RESULTS.txt/json and SHA256SUMS.txt | Passed local scope |
| API/database integration | Attempt blocked: pytest unavailable; backend dependencies incomplete | Release engineer — BLOCKED |
| PostgreSQL migrations/concurrency | No successful PostgreSQL test in this runtime; psql/docker unavailable | DBA/release — NOT VERIFIED |
| Actual browser visual/interaction testing | Source checks only; earlier runtime/browser restrictions prevented local rendering | QA — NOT VERIFIED |
| Role-based UAT |39 cases /159 actions supplied; no fabricated PASS statuses | Business owners — NOT RUN |
| Independent model/accounting/performance validation | Developer benchmarks only | Independent reviewer — REQUIRED |
| Licensed prices and full ZSE/VFEX coverage | No demonstrated entitlement/coverage certification | Data operations — REQUIRED |
| Broker/bank/custodian production lifecycle | Calculation/import/simulation components are insufficient | Operations/dealing — INCOMPLETE |
| Automatic research ingestion and official-return governance | Structured-data controls and reviewed calculations exist; end-to-end capabilities remain incomplete | Research/performance — INCOMPLETE |
| Security, resilience and capacity | No independent penetration, load, failover or restore result | Security/infrastructure — REQUIRED |
| Current SECZim reporting compliance | No signed current-form review | Compliance — REQUIRED |

Before live deployment, complete the named gates against the exact release checksum, close high/critical defects, obtain signed authorisation and agree staged rollout/rollback procedures. Do not use the word production in the legacy archive filename as evidence of readiness.

The TypeScript integration client is included. The authoritative backend remains FastAPI/Python; it has not been rewritten in TypeScript.
