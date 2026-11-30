> **Final release decision: NO-GO for live portfolios; staging candidate.** See [final test evidence](docs/FINAL_TEST_RESULTS.txt), [39-case UAT script](docs/FINAL_UAT_SCRIPT.md) and [deployment gates](docs/LIVE_DEPLOYMENT_DECISION.md).

# Start Here — Matanho Nexus V2

## 1. Verify the release

```bash
python scripts/preflight.py --mode package
PYTHONPATH=. pytest -q tests
node --check frontend/app.js
node --check frontend/public-onboarding.js
node --check frontend/investor-portal.js
node --check frontend/counterparty-portal.js
```

The static preflight explicitly fails if the main index is unexpectedly small or references a missing local CSS/JS file.

## 2. Choose an environment

**Local/UAT:** Docker Compose, seeded UAT users and PostgreSQL.

**Production:** PostgreSQL, `BOOTSTRAP_SEED=false`, secure cookies, privileged MFA, strong independent secrets, TLS reverse proxy/ingress, WAF/edge rate limiting, central logs/metrics, secrets manager and tested backups.

## 3. Read these documents

1. `docs/ARCHITECTURE.md`
2. `docs/SECURITY.md`
3. `docs/SECZIM_COMPLIANCE.md`
4. `docs/RESEARCH_SOURCES.md`
5. `docs/RECONCILIATION.md`
6. `docs/DEPLOYMENT.md`
7. `docs/UAT_ADDENDUM_V2.md`
8. `docs/QA_REPORT.md`

## 4. Integration order

1. Identity/SSO + MFA
2. Licensed ZSE/VFEX market/security master
3. Broker OMS/FIX/REST
4. Custodian trade/settlement/position evidence
5. Bank/cash feeds
6. AML/KYC provider
7. Document/object storage
8. Email/notification delivery
9. Regulatory/reporting interfaces as applicable

## 5. Acceptance rule

No investment, reconciliation, journal, KYC activation or client report should be considered complete because the UI shows a success message. The authoritative server record, evidence source, approval state and audit event must exist and be independently verifiable.
