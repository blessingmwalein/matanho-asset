> **Final release decision: NO-GO for live portfolios; staging candidate.** See [final test evidence](docs/FINAL_TEST_RESULTS.txt), [39-case UAT script](docs/FINAL_UAT_SCRIPT.md) and [deployment gates](docs/LIVE_DEPLOYMENT_DECISION.md).

> Forms update: [coverage, persistence and UAT](docs/FORMS_ENHANCEMENTS.md). Current migration head: `20261112forms`.

> Latest release: see [calculation controls and limitations](docs/CONTROLS_RELEASE_2026_11_12.md) and [staging UAT](docs/UAT_CALCULATION_CONTROLS.md). Migration head: `20261112calc`. Staging candidate; not approved for live portfolios.

# UI and manager-controlled report release update

Read docs/UX_REPORTING_REVIEW.md for delivered changes, migration, test evidence and unresolved acceptance.

# Zimbabwe research and onboarding patch

Read docs/ZIMBABWE_EXPANSION_STATUS.md first. This partial patch adds source discovery and security imports; institutional validation and live connectivity remain incomplete.

# Matanho Nexus V3.4 — restored design and focused refinements

The previous UI is restored, with a labelled collapsed sidebar and responsive chart updates. Read [UI acceptance notes](docs/UI_V3_4_ACCEPTANCE.md). V3.3 UI notes are superseded. All backend acceptance gates remain.

# Matanho Nexus V3.2 — staging acceptance candidate

TypeScript developers: read [TypeScript handover](docs/TYPESCRIPT_DEVELOPER_GUIDE.md); the API backend remains FastAPI.

Start with [Deployer handbook](docs/DEPLOYER_HANDBOOK.md), [release acceptance](docs/RELEASE_ACCEPTANCE.md), [45-case detailed UAT](docs/UAT_DETAILED.html), and [SECZim mapping](docs/SECZIM_MAPPING.md). The separately supplied Matanho_Nexus_Preview.html uses sample data.

---

# V3.1 hardening update

Read `docs/HARDENING_STATUS.md` first. Production acceptance remains blocked; this release contains code corrections and unexecuted regression tests.

# Matanho Nexus — Production Reference V3

Matanho Nexus is a full-stack institutional investment-management operating system reference for Zimbabwean asset managers. V3 extends the existing FastAPI/PostgreSQL application with persisted institutional controls and responsive browser workspaces.

## V3 institutional capability

- Adds persistent server-side institutional records with Alembic migration `20261111v3`, organisation-scoped API access, role permissions, audit events and maker/checker approval.
- Adds controlled security identifiers, market observations, point-in-time issuer fundamentals, corporate actions, historical VaR/scenario evidence, constrained portfolio proposals, broker execution capture, a multi-currency investment subledger, TWR runs, private-asset activity, versioned compliance rules, integration jobs and lineage/platform governance.
- Adds role-grouped navigation and dedicated workspaces for the new control plane, including approval queues and evidence views.
- A startup JavaScript defect that attempted to bind the profile logout action before the button existed has been fixed.
- State-changing investment, compliance, reconciliation and accounting actions are server-side records, not browser-only success messages.
- Dynamic RBAC, maker/checker controls, client row-scope, MFA support, CSRF, secure sessions and tamper-evident audit history are enforced by the API.
- Research covers the governed ZSE/VFEX instrument universe and can collect public disclosure/research evidence from African Financials, African Markets, Financial Gazette Zimbabwe and configured issuer investor-relations pages.
- Public research sources are **not** promoted to authoritative trade prices. Production prices must come from a licensed exchange/broker/market-data integration.
- Reconciliation is a transparent three-way Asset Manager ↔ Broker ↔ Custodian process with source IDs, timestamps, evidence hashes and independent sign-off.
- The Investor/LP portal has a more informative exposure, commitment, unfunded, distribution, TVPI/DPI, IRR and attention dashboard.
- Built-in document definitions are SECZim-aligned and include regulatory basis, mandatory fields, release controls and maker/checker rules.

## Technology

- Python 3.12 / FastAPI
- SQLAlchemy 2 / Alembic
- PostgreSQL 16 for shared/production deployment
- Vanilla responsive HTML/CSS/JavaScript frontend
- Docker / Docker Compose
- Kubernetes reference deployment
- API/flow test suite included in package (not run for this release)
- OpenAPI integration contract

## Quick UAT start

```bash
cp .env.example .env
# Replace DB_PASSWORD/JWT_SECRET/FIELD_ENCRYPTION_KEY values.
docker compose up --build
```

Open `http://localhost:8000`.

The UAT seed uses password `Matanho!UAT2026#` for the local demo users only. Never use seed mode or these credentials in production.

Key UAT users:

- `director@matanho.local` — Investment Director
- `pm@matanho.local` — Portfolio Manager
- `dealer@matanho.local` — Dealer
- `analyst@matanho.local` — Analyst
- `compliance@matanho.local` — Compliance
- `ops@matanho.local` / `opschecker@matanho.local` — independent Operations makers/checkers
- `accounting@matanho.local` / `accountingchecker@matanho.local` — independent Fund Accounting makers/checkers
- `clientservices@matanho.local` — Client Services
- `admin@matanho.local` — System Administrator
- `investor.horizon@matanho.local` — client-scoped Investor Portal user

## Production start

Read `START_HERE.md`, `docs/DEPLOYMENT.md` and `docs/INSTITUTIONAL_DEPTH_V3.md`. Apply Alembic migrations before deployment. Production rejects SQLite, seed mode, insecure cookies, weak secrets and privileged roles without MFA enforcement.

Production bootstrap is a one-time controlled operation after migrations:

```bash
export BOOTSTRAP_ORG_NAME='Your Asset Manager'
export BOOTSTRAP_ADMIN_EMAIL='admin@example.com'
export BOOTSTRAP_ADMIN_NAME='Initial System Administrator'
export BOOTSTRAP_ADMIN_PASSWORD='use-a-unique-long-password'
export BOOTSTRAP_ADMIN_MFA=true
cd backend
PYTHONPATH=. python -m app.bootstrap
```

Record the one-time MFA enrolment secret through an approved secure channel, then remove bootstrap credentials from the environment/secret job.

## Important go-live boundary

This is a production-oriented reference package, not a claim that all external integrations or investment models are certified. Real-money go-live still requires institution-approved policies, implemented SSO/IdP and adapters, production secrets, licensed market data, broker/custodian/bank certifications, model validation, penetration testing, backup/restore and DR exercises, formal UAT/parallel run, regulatory/legal review and controlled cutover approval.
