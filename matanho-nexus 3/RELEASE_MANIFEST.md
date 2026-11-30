# Release Manifest — Matanho Nexus Production Reference V3

## V3 institutional additions

- `backend/app/models_v3.py` — persisted security master identifiers, observations, fundamentals, corporate actions, risk/construction runs, broker execution reports, investment ledger, performance, private assets, compliance, integration jobs, lineage and platform governance.
- `backend/app/routers/institutional.py` — organisation-scoped API endpoints, permission checks, immutable input/result snapshots, duplicate/replay protections and maker/checker approvals.
- `backend/migrations/versions/20261111_01_institutional_depth_v3.py` — schema and permission migration (`20261111v3`).
- `frontend/app.js`, `frontend/styles.css` — role-grouped navigation and institutional control workspaces.
- `docs/INSTITUTIONAL_DEPTH_V3.md` — scope, limitations and deployment runbook.

## Existing entry points

- `frontend/index.html` — institutional application
- `frontend/public-onboarding.html` — applicant onboarding
- `frontend/investor-portal.html` — client/LP portal
- `frontend/counterparty-portal.html` — broker/custodian evidence portal
- `backend/app/main.py` — FastAPI application (API version 3.0.0)
- `backend/app/models.py` — core persistent data model
- `backend/app/security.py`, `backend/app/rbac.py` — authentication, sessions, MFA, CSRF and permission enforcement

## Deployment

- Apply migrations with `cd backend && alembic upgrade head` before starting production.
- Follow `START_HERE.md` and `docs/DEPLOYMENT.md`; keep external credentials in a managed secret store.
- API OpenAPI contract is served at `/api/openapi.json`; Swagger UI is at `/api/docs`.

## Verification boundary

The package contains a test suite and deployment preflight tooling. No test suite or production deployment was run as part of this change. Licensed feeds, execution/custody/bank adapters, queue workers, external identity, SIEM and DR execution remain deployment-specific.
