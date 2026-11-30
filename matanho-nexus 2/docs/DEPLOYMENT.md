> Historical document. For V3.2 use RELEASE_ACCEPTANCE.md and DEPLOYER_HANDBOOK.md. Earlier test claims do not establish current release acceptance.

# Deployment Guide

## A. UAT with Docker Compose

1. Copy `.env.example` to `.env`.
2. Replace `DB_PASSWORD`, `JWT_SECRET` and `FIELD_ENCRYPTION_KEY`.
3. Run `docker compose up --build`.
4. Compose waits for PostgreSQL, runs `alembic upgrade head`, then starts FastAPI.
5. Open `http://localhost:8000`.
6. Execute `docs/uat/Start_Testing.html` and `docs/UAT_ADDENDUM_V2.md`.

`BOOTSTRAP_SEED=true` is for UAT only.

## B. Production prerequisites

- production PostgreSQL with encrypted storage and tested HA/backups;
- TLS 1.2+ termination at ingress/reverse proxy;
- approved DNS/domain;
- secrets manager; never commit `.env` production values;
- SSO/IdP plan and mandatory MFA for privileged users;
- WAF/API-gateway rate limiting;
- central logs, metrics, alerting and SIEM;
- shared encrypted document/object storage;
- licensed market-data integration;
- certified broker/custodian/bank connections;
- penetration test and remediation;
- DR/restore test;
- regulator/legal/compliance review and UAT sign-off.

## C. Production environment

At minimum:

```text
APP_ENV=production
BOOTSTRAP_SEED=false
SECURE_COOKIES=true
REQUIRE_MFA_PRIVILEGED=true
DATABASE_URL=postgresql+psycopg://...
DB_PASSWORD=<secret-manager supplied>
JWT_SECRET=<unique 48+ char secret>
FIELD_ENCRYPTION_KEY=<independent 24+ char secret>
CORS_ORIGINS=https://nexus.yourdomain.example
DOCUMENT_ROOT=/data/documents
```

Run:

```bash
python scripts/preflight.py --mode production
cd backend
alembic upgrade head
```

Then run the one-time bootstrap job described in `README.md`. Disable/delete bootstrap job credentials immediately afterwards.

## D. Kubernetes

`infra/kubernetes.yaml` is a reference: non-root user, dropped Linux capabilities, RuntimeDefault seccomp, no privilege escalation, readiness/health checks and resource requests/limits. Adapt storage class, ingress, network policies, secrets and database endpoints for your environment.

For multiple API replicas, use external WAF/ingress or Redis-backed distributed rate limiting. Do not rely on the process-local limiter as the sole production control.

## E. Database migration / rollback

- Pre-deployment backup first.
- Apply `alembic upgrade head` as a controlled migration job before releasing new app replicas.
- Smoke-test `/api/ready`.
- Application rollback should normally keep forward-compatible schema. A schema downgrade should only be performed against a tested backup/rollback plan.

The initial migration has been tested upgrade → downgrade → re-upgrade in the release QA environment.

## F. Cutover

1. Freeze reference-data configuration changes.
2. Back up database and document store.
3. Apply migration.
4. Deploy new API/frontend.
5. Verify health/readiness.
6. Verify SSO/MFA and admin access.
7. Verify licensed market source timestamps.
8. Verify broker/custodian test transactions and source fingerprints.
9. Run reconciliation control sample.
10. Verify report template validation and investor row-scope.
11. Obtain formal go-live approval.

## G. Rollback

- Stop/roll back application deployment to the previous image.
- Preserve audit/evidence records created during the failed cutover.
- Restore database only under the approved recovery plan when schema/data incompatibility requires it.
- Reconcile any external broker/custodian events received during the rollback window before reopening dealing.
