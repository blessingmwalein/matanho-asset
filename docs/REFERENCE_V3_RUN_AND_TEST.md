# Reference build "matanho-nexus 3": analysis, how to run it, how to test it

The folder `matanho-nexus 3/` is a **separate implementation** of Matanho Nexus ("V3.x"): a Python FastAPI + PostgreSQL backend with a plain HTML/JS front end. It is not our NestJS + Next.js app. This guide records what it is, how to run and test it (verified on this machine, see section 0), what is broken in it, and what our app should and should not copy.

> **Do not commit the reference folder.** `matanho-nexus 3/` is currently *untracked* in this repository (177 files). A blind `git add -A` would add it to the app's repo. Add `matanho-nexus 3/` to `.gitignore`, or move the folder outside the repo, before the next commit. One file in it has been fixed (section 2.0), so its `SHA256SUMS.txt` no longer matches `backend/app/routers/admin.py`; every other file still matches.

## 0. What was actually run (and what was not)

Environment: Windows 11, Python 3.14.3 (the bundle targets 3.12), Node 24, SQLite, a scratch **copy** of the bundle, real Chrome driven by Playwright. Your original folder was not modified during testing (all files matched `SHA256SUMS.txt`); the one fix in 2.0 was applied to it afterwards, at your request.

| Check | Result |
|---|---|
| `scripts/preflight.py --mode package` | pass |
| Control, form and report unit tests (stdlib) | 48 / 48 pass |
| Financial-engine tests (`tests/test_engines.py`) | 44 / 44 pass |
| Static release checks | 3 / 3 pass |
| Node tests (charts, forms, TypeScript client) | 19 / 19 pass |
| JavaScript syntax, all 7 front-end files | pass |
| `alembic upgrade head` on a fresh SQLite file | 6 migrations apply, **one head `20261112forms`**, 45 tables |
| API end-to-end tests (`pytest`) | **cannot run as shipped** (R1), then **fail as shipped** (R2). With both worked around: **4 / 4 pass** |
| Live server over HTTP (about 50 checks) | static pages, 13 users sign in, maker-checker order flow, role and scope denial, CSRF, login limiter: all behave. The only 2 non-passes were my own wrong expectations (the Investment Director correctly gets 403 on accounting and compliance rules) |
| Real browser, admin | 22 of 23 workspaces rendered in one fast pass; the 23rd (Investor Services) renders when opened directly (the failure is the race R3). No horizontal overflow at 390 px. The 3 other entry pages load without script errors |
| Docker Compose, PostgreSQL, production compose, load, security, DR | **not verified**: Docker Desktop was not running here. The bundle itself also records none of these as passed |

The bundle's own decision (`docs/LIVE_DEPLOYMENT_DECISION.md`): **NO-GO for live portfolios, staging candidate only.** Treat it as a design reference, not as a finished product.

## 1. What it is

- **Stack:** Python FastAPI, SQLAlchemy 2, Alembic (6 migrations), PostgreSQL 16 in production (SQLite is the local default). The front end is vanilla JavaScript (`frontend/app.js`, 143 KB, no build step) **served by the API itself at `/`**, so there is one origin and no CORS to configure. A TypeScript client lives in `integrations/typescript`.
- **Size:** about 3,400 lines of Python in `backend/app` (including the calculation engines), 44 tables, 95 documented API paths, 23 workspaces in four groups (Investment, Operations, Institutional controls, Administration), 59 permissions, 11 roles.
- **Entry pages:** `/` (staff app), `/public-onboarding.html`, `/investor-portal.html`, `/counterparty-portal.html`; API docs at `/api/docs`, health at `/api/health` and `/api/ready`.
- **Domains:** orders and execution (draft, pre-trade, submit, independent approval, route, fill), research (ZSE and VFEX universe, public-source collectors), three-way reconciliation (asset manager, broker, custodian), accounting (journals, periods, close gate, multi-currency subledger), KYC onboarding, documents and SECZim-aligned report templates, investor and LP portal, plus the "V3" control plane: security master, market observations, fundamentals, corporate actions, risk runs (VaR), portfolio construction, performance (TWR), compliance rules, integration jobs, data lineage and platform governance. A calculation module offers 19 reference calculations (FIFO lots, accruals, effective interest, FX revaluation, Brinson, TWR, VaR variants, bond sensitivities, Black-Scholes, SLSQP optimiser, liquidation days, VaR backtest) with saved, hash-checked inputs and independent review.
- **Security model:** server-side authority only. Passwords PBKDF2 (600k iterations); JWT cookie plus a revocable server session; CSRF double-submit; optional TOTP MFA (mandatory for privileged roles in production); lockout after 5 wrong passwords for 15 minutes; in-memory rate limits; scoped API tokens (`nx_`, 90 days); a SHA-256 **hash-chained audit log** with a verify endpoint; strict security headers; production refuses weak secrets, SQLite, insecure cookies or seed mode.
- **Seed data (UAT only):** 13 users, 67 instruments (46 ZSE, 21 VFEX), one client (Horizon Pension Fund) with one portfolio `HZN-GROWTH` (NAV US$8,452,000, cash US$1,240,000, 5 holdings, 2 cash accounts), 2 counterparties (a broker and a custodian), one open accounting period (2026-11-30), one LP commitment (US$5M) with a call and a distribution.

## 2. Run it

### 2.0 The required fix (R1): already applied to your folder

As shipped, the API **failed to start**: `backend/app/routers/admin.py` imported `verify_chain` from the wrong module (and the Docker image would have crash-looped). This is fixed in `matanho-nexus 3/` and was verified by importing the app from it. The original lines were

```python
from ..services.audit import audit
from ..services.form_validation import validate_details, verify_chain
```
and they now read
```python
from ..services.audit import audit, verify_chain
from ..services.form_validation import validate_details
```
(`verify_chain` is defined in `services/audit.py`.) `SHA256SUMS.txt` no longer matches that one file; every other file still matches. If you ever re-extract the bundle, re-apply this edit.

### 2.1 Local, no Docker (verified)

Needs Python 3.12 (3.14 also worked) and nothing else: SQLite is the default database. Set `PYTHONUTF8=1` on Windows (the code reads files without naming an encoding; I ran everything with it set).

PowerShell:
```powershell
cd "C:\Users\bless\Documents\me\matanho-nexus-asset\matanho-nexus 3"
$env:PYTHONUTF8 = "1"
py -3.12 -m venv .venv          # or: py -3.14 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt     # a few minutes: numpy and scipy are the big downloads
cd backend
uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Open **http://127.0.0.1:8000**. The first start creates `backend/matanho.db` and seeds it (about 15 seconds, mostly password hashing). Documents go to `backend/storage`. Check `http://127.0.0.1:8000/api/ready` returns `{"status":"ready"}`.

**Reset to a clean demo:** stop the server, delete `backend/matanho.db` and `backend/storage`, start again.

### 2.2 Docker Compose (documented by the bundle; not verified here)

The fix in 2.0 must be in place before the image is built (it is, unless you re-extract the bundle).
```powershell
cd "…\matanho-nexus 3"
copy .env.example .env
# edit .env: DB_PASSWORD, JWT_SECRET (48+ characters, not containing "change-me"), FIELD_ENCRYPTION_KEY (24+ characters)
docker compose up --build
```
Open http://localhost:8000. The compose file starts PostgreSQL, runs `alembic upgrade head`, then the API (UAT mode seeds the demo users). Compose overrides the `DATABASE_URL` in `.env`.

### 2.3 Production (not for testing)
`python scripts/generate_production_env.py your.domain`, then `compose.production.yml` (database, one-shot migration, app, Caddy TLS proxy), then `scripts/bootstrap_admin.py`. Production requires PostgreSQL, `BOOTSTRAP_SEED=false`, secure cookies, MFA for privileged roles and strong secrets. Follow `docs/DEPLOYER_HANDBOOK.md` sections 5 to 11 (but see R5: its migration head is out of date).

### 2.4 Logins and keys (local demo only; never in production)
Password for every seeded user: `Matanho!UAT2026#`

| User | Role | Can |
|---|---|---|
| `director@matanho.local` | Investment Director | approve orders and risk/performance runs, market-data approvals |
| `pm@matanho.local` | Portfolio Manager | create and submit orders, run risk and construction |
| `dealer@matanho.local` | Dealer | route orders, record fills |
| `analyst@matanho.local` | Analyst | research and sources |
| `compliance@matanho.local` | Compliance | KYC review and activation, approve reports, compliance rules |
| `ops@matanho.local`, `opschecker@matanho.local` | Operations (maker, checker) | ingest evidence, run and sign off reconciliation, market data |
| `accounting@matanho.local`, `accountingchecker@matanho.local` | Fund Accountant (maker, checker) | journals, approve, close period |
| `clientservices@matanho.local` | Client Services | upload documents, deliver approved reports |
| `auditor@matanho.local` | Auditor | read-only |
| `admin@matanho.local` | System Administrator | all 59 permissions: users, roles, MFA, integrations, audit |
| `investor.horizon@matanho.local` | Investor | own client's data only (investor portal) |

Counterparty evidence keys (header `X-Counterparty-Key`, endpoint `POST /api/external/counterparty/{source_id}/records`): broker `uat-broker-key-2026`, custodian `uat-custodian-key-2026`.

**Limits that surprise testers:** the app allows only **12 login requests per minute per IP address** (every attempt counts, in memory), so one tester switching roles quickly, or several testers behind one office address, will get "Too many requests". Wait a minute. Five wrong passwords lock an account for 15 minutes.

## 3. Test it

### Level 1: no database, about a minute
```powershell
python scripts\preflight.py --mode package
python -m unittest discover -s tests -p "test_*stdlib.py"
python tests\test_engines.py
node --test tests/test_chart_controls.cjs tests/test_forms.cjs integrations/typescript/client.test.mjs
Get-ChildItem frontend\*.js | ForEach-Object { node --check $_.FullName }
```
Expected: 48 + 44 + 19 tests pass, preflight prints `PASS`.

### Level 2: SQLite migrations and API tests
```powershell
cd backend
$env:DATABASE_URL = "sqlite:///./mig-test.db"
$env:PYTHONPATH = "."
python -m alembic upgrade head ; python -m alembic current      # expect 20261112forms (head)
cd ..
```
The API tests need two workarounds (R2): add this file as `tests/conftest.py`, and keep the test database out of `C:\tmp`:
```python
# tests/conftest.py: the end-to-end test makes 13 logins from one address, the app allows 12 per minute
import pytest

@pytest.fixture(autouse=True)
def _no_login_rate_limit(monkeypatch):
    import backend.app.main as main
    monkeypatch.setattr(main, '_rate_check', lambda *a, **k: True)
```
```powershell
$env:NEXUS_TEST_DATABASE_URL = "sqlite:///./pytest-e2e.db"
$env:PYTHONPATH = "."
python -m pytest tests/test_end_to_end.py tests/test_calculation_api.py -q      # expect 4 passed (about 40 s)
```
The end-to-end test covers: order draft, pre-trade, submit, self-approval refused (403), independent approval, route, fill, broker and custodian evidence, three-way match, reconciliation sign-off refused for the maker (409) and accepted from the checker, journal self-approval refused, period close, public KYC to activation, report validation, approval and delivery, investor scope (403 on staff data), dynamic RBAC role, audit-chain verification.

### Level 3: manual run in the browser (about 10 minutes)
This is the flow to click through. Items 1 to 3 were checked live over HTTP; the rest are covered by the Level 2 test at API level; none of 4 to 8 were clicked through in the browser here.
1. **director@**: open *Today* (AUM US$8,452,000, 1 portfolio).
2. **pm@**: *Orders & Execution*, **+ New order**: DLTA.ZW, Buy 100, limit at the last price, broker ABC Securities, a rationale. The pre-trade check should pass. **Submit.** Then try **Approve** as pm: refused.
3. **director@** approves; **dealer@** routes it and records the fill (100 at the order price, fees 2.5, a broker reference).
4. **ops@**: post the same trade from the broker and the custodian (counterparty portal or the API with the two keys above), run a *Trades* reconciliation for the trade date; **ops@** cannot sign off (409); **opschecker@** signs off.
5. **accounting@**: create and submit a journal; **accountingchecker@** approves; run the period pre-check and close the period.
6. Open `/public-onboarding.html`, submit an application; **compliance@** reviews and activates it.
7. Generate a client report; **compliance@** approves; **clientservices@** or **pm@** delivers it with the evidence confirmed; **investor.horizon@** sees it.
8. **admin@**: *Access Control* (roles and permissions), *Audit* (verify the chain).

Formal acceptance material shipped in the bundle:
- `docs/FINAL_UAT_SCRIPT.md`: 39 cases, 159 actions, every one starting NOT RUN, with a role matrix and a sign-off section (the current one).
- `docs/UAT_DETAILED.html` / `UAT_DETAILED.md`: 45 printable cases, and `docs/UAT_TRACKER.csv` to record results.
- `docs/uat/Start_Testing.html` plus `Matanho_UAT_Checklist.xlsx` and `Matanho_UAT_Simple_v3.zip`: **207 plain-language tests dated 6 October**, older than the V3 releases. Check it against the current build before relying on it.
- The bundle's rule: never mark PASS from a success toast; record the saved record's ID, the approval state and the audit event.

### Level 4: PostgreSQL and CI (not verified here)
Use a disposable PostgreSQL database: set `NEXUS_TEST_DATABASE_URL` to it, then `alembic upgrade head` and `bash scripts/verify_release.sh`. `.github/workflows/release-checks.yml` does this in CI with a Postgres service. `python scripts/verify_release.py` runs the local checks and exits 2 while launch gates remain unverified, by design.

## 4. Findings

| ID | Severity | Finding | Fix |
|---|---|---|---|
| R1 | **Blocker** | The API cannot start: `routers/admin.py` imports `verify_chain` from `form_validation`; it lives in `audit`. The shipped files match their own checksums, so it left the factory like this. It went unnoticed because the bundle's own notes say the API tests never ran | Applied to the folder; see 2.0 |
| R2 | Medium (tests) | `tests/test_end_to_end.py` makes 13 logins from one address; the app limits logins to 12 per minute, so the test fails on any machine. It also hard-codes `/tmp/…db` (on Windows that creates `C:\tmp\matanho_nexus_pytest.db`) | `conftest.py` and `NEXUS_TEST_DATABASE_URL` in section 3; better, add a test-mode switch for the limiter |
| R3 | Low to medium (UI) | Race: leaving *Research* before it finishes loading and opening another workspace shows "Unable to load workspace: Cannot read properties of null (reading 'replaceChildren')" over the new page; reopening fixes it. Reproduced on demand; likely cause (not pinned to a line): the research add-ons in `app.js` touch the page after you left, and the error handler writes to the current content regardless of which page failed | Ignore stale navigations (check `currentPage` before writing) |
| R4 | Low | Version labels disagree: OpenAPI says 3.2.0, `/api/health` says 3.0.0, the README stacks headings for V3, V3.1, V3.2 and V3.4 | One version constant |
| R5 | Low (docs drift) | `DEPLOYER_HANDBOOK.md` expects migration head `20261111v32` (real head `20261112forms`); `ROLE_MATRIX.md` lists the older permission set (59 are seeded); the README mentions a separate `Matanho_Nexus_Preview.html` that is not in the bundle; three test packs (207, 45 and 39 cases) do not line up | Regenerate the docs from the code |
| R6 | Medium (reproducibility) | `requirements.txt` uses `>=` and there is no lock file. A fresh install resolved to FastAPI 0.165, Starlette 1.10, SQLAlchemy 2.1.9, pydantic 2.14, cryptography 50, numpy 2.5.5, scipy 1.18.1, uvicorn 0.54, Alembic 1.20.1. The suite passed on that set, but it is not a tested combination | Pin from a passing run (`pip freeze`), as the bundle's own handbook says |
| R7 | Low (operations) | Rate limits are in memory per process; behind several replicas they are not shared | Gateway or shared limiter before scaling out |
| R8 | Cosmetic | In the collapsed sidebar the group captions are clipped ("Invest", "eratior") | CSS |
| R9 | Not verified | Docker Compose, PostgreSQL, production compose, load, security and DR tests; licensed prices; broker, custodian and bank adapters; SECZim sign-off. Most "engines" are documented as reference calculations, not validated models | Per `docs/LIVE_DEPLOYMENT_DECISION.md` |

## 5. What our asset-management app should follow

This is analysis for discussion, not a spec. Use the reference as a **design model**, not as code to port (it has the defects above, and a different stack).

| Area | Reference does | Our app today | Suggested next step |
|---|---|---|---|
| Tamper-evident audit | SHA-256 chain per event, `/audit/verify` | Append-only at the database level; no chain, no verify | Add the chain and a verify endpoint (small, high value) |
| Authentication hardening | Revocable sessions, CSRF token, TOTP MFA, lockout, login rate limit, scoped API tokens | JWT in an httpOnly cookie, global throttle; no MFA, lockout, CSRF token, session revocation or API clients | MFA, lockout and session revocation first |
| Maker-checker coverage | Orders, reconciliation sign-off, journals, period close, reports, risk and performance runs, market data, security master, corporate actions, compliance rules | Limits, orders, reports, official-return lock, optional onboarding | Extend to reconciliation sign-off and the new data-approval steps |
| Reconciliation | Three-way (manager, broker, custodian) with 9-field match, evidence hashes, counterparty API keys | Two-way (custodian against internal), resolution without a checker | Add the broker leg and a checker sign-off |
| Accounting | Evidence-linked journals, period-close gate, exact multi-currency subledger, FIFO, accrual, effective-interest, FX revaluation engines | **None** | The largest gap; decide scope first |
| Calculation governance | 19 calculation kinds, each saved with inputs, results and hash, then independently reviewed | VaR / expected shortfall, TWR (Dietz), Brinson (price-only), stress, liquidity: results stored for some, not all | Adopt the "save inputs + results + reviewer" pattern before adding engines |
| Security master and market data | Identifiers, approved observations, fundamentals, corporate-action approvals, 67-instrument ZSE / VFEX universe | About 12 securities, price CSV import, dividend processing | Seed the 67-instrument universe; add approval for imported data |
| Research | Public-source collectors, issuer IR mapping | Not built | Optional |
| Reports | 9 SECZim-aligned templates with field validation, maker-checker delivery | Statements, CSV reports, schedules | Add the SECZim templates after compliance confirms current forms |
| KYC data protection | Sensitive payload encrypted at field level | Public onboarding and review exist | Check whether our stored payload is encrypted |
| Where ours is ahead | Plain-HTML front end, no limit engine, no liquidity forecast, no tasks or cases | Modern UI, limit book with pre-trade checks, liquidity forecast, operations tasks, settlements, cases, service desk, price alerts, saved views, editable settings | Keep |
| Delivery tooling | Preflight script, Postgres-backed CI, production compose with TLS, Kubernetes manifest | Render blueprint, VPS script | Borrow the preflight and the CI job |

## Appendix: files worth reading first
`START_HERE.md`, `docs/LIVE_DEPLOYMENT_DECISION.md`, `docs/ARCHITECTURE.md`, `docs/WORKFLOWS.md`, `docs/INSTITUTIONAL_DEPTH_V3.md` (what each V3 workflow does and does not do), `backend/app/seed.py` (all permissions, roles and demo data), `tests/test_end_to_end.py` (the request payloads for every controlled flow).
