# Nexus V3.2 — developer deployment handbook

## 1. Read this first

This package contains the application, migrations, developer scripts, test fixtures, report templates and a 45-scenario UAT manual. The separate preview HTML is a browser demonstration with sample data; do not deploy it as the production application. Serve `frontend/` through FastAPI so the browser and API share one origin.

Local validation completed: 24 financial-control unit tests, three static release checks, Python compilation and JavaScript syntax parsing. Full API, PostgreSQL, container and visual browser acceptance could not run here. `RELEASE_ACCEPTANCE.md` is the authoritative status. Do not carry forward older QA claims as evidence for V3.2.

## 2. Prerequisites and owners

Provide Linux, Docker Engine with Compose v2, Git or a verified source archive, internet access to approved package/container registries, a DNS hostname, TLS-capable ingress and persistent disk. Python 3.12 and Node 24 are needed for host-side verification. Start staging with 2 CPU/4 GB RAM and appropriate storage; this is a starting configuration, not a load-tested capacity guarantee.

Assign a technical owner, database administrator, operations checker, finance owner, compliance owner and cutover decision maker. Agree expected concurrent users, holdings, transaction volume, retention, RTO and RPO before capacity approval. Confirm ZSE/VFEX and other data-provider licences independently.

## 3. Package map

- `backend/app/`: FastAPI authentication, roles, models, financial/control services and routes.
- `backend/migrations/`: initial schema, V3 institutional records and V3.2 decimal storage migration.
- `frontend/`: production HTML/CSS/JavaScript and client/counterparty entry points.
- `compose.production.yml`: database, one-shot migration, application and TLS proxy.
- `docker-compose.yml`: original development/UAT deployment; do not use its seed credentials for production.
- `infra/Caddyfile`: same-origin HTTPS proxy.
- `scripts/`: environment generation, verification and current OpenAPI export.
- `tests/`: pure financial tests, static release checks and application workflow tests.
- `docs/UAT_DETAILED.html`: printable detailed manual; `UAT_TRACKER.csv` captures execution evidence.
- `docs/report-templates/`: nine printable blank templates sourced from the actual application register.
- `data/uat-v32/`: trade evidence fixtures and ledger examples.

## 4. Verify and stage the release

Extract the archive into a dedicated release directory. Review `SHA256SUMS.txt`; from the extracted application root run `sha256sum -c SHA256SUMS.txt`. Record archive checksum, application commit/release identifier and current database revision in the change ticket. Do not put secrets or real client data into the source tree.

Use a fresh virtual environment:

```bash
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r backend/requirements.txt
bash scripts/verify_release.sh
python -m scripts.export_openapi
python -m pip freeze > requirements.resolved.txt
```

The dependency file currently specifies minimum versions; it is not a tested lock file. Retain the resolved versions from a passing acceptance run, review vulnerability results, and build the release image using that approved resolution. Never infer that a future dependency combination is supported solely because installation succeeds.

The full workflow suite defaults to a disposable SQLite file under `/tmp`. To validate PostgreSQL, use a dedicated disposable database and set `NEXUS_TEST_DATABASE_URL`; never point this variable at a live database. The `release-checks.yml` workflow provides an ephemeral PostgreSQL service and runs migrations before application tests. Run that CI job before cutover and download its JUnit and dependency artifacts.

## 5. Prepare production configuration

From the application root:

```bash
python scripts/generate_production_env.py nexus.example.com
chmod 600 .env.production
docker compose --env-file .env.production -f compose.production.yml config --quiet
```

Replace the example hostname with the institution's actual DNS name. The generator refuses to overwrite an existing environment file. It generates a hexadecimal database password to avoid URL-encoding ambiguity. Keep a protected recovery copy of the encryption key; losing it can make encrypted fields unreadable. Never paste the environment file into logs or support tickets.

Required production controls are `APP_ENV=production`, `BOOTSTRAP_SEED=false`, `SECURE_COOKIES=true` and `REQUIRE_MFA_PRIVILEGED=true`. Production startup rejects weak/default secrets, SQLite and unsafe seed/cookie settings. Set exact HTTPS origins. Database port 5432 must remain private. Review outbound research/provider access rules with the security owner.

## 6. Migration and first startup

Resolve DNS to the deployment host and permit public TCP 80/443 for Caddy certificate issuance and HTTPS. On private networks, replace automatic public TLS with the institution's approved ingress/certificates before starting.

```bash
docker compose --env-file .env.production -f compose.production.yml build
docker compose --env-file .env.production -f compose.production.yml up -d db
docker compose --env-file .env.production -f compose.production.yml run --rm migrate
docker compose --env-file .env.production -f compose.production.yml run --rm migrate alembic current
docker compose --env-file .env.production -f compose.production.yml up -d
```

Expected migration head: `20261111v32`. The migration changes Journal.amount and InvestmentLedgerEntry.amount/functional_amount to NUMERIC(24,2). It stops on meaningful legacy sub-cent values. Finance must reconcile and authorise remediation before retrying; never silently round existing financial records. Reconcile pre/post-upgrade row counts and monetary totals by entity, portfolio, period and currency.

`migrate` is a one-shot service. In a multi-instance deployment, run migrations once as a controlled job before rolling out application replicas. Do not allow every replica to perform schema changes concurrently.

## 7. Bootstrap the organisation

No seeded users should exist in production. Review `backend/app/bootstrap.py` and run its one-time bootstrap using a protected environment file containing the bootstrap organisation, email, name, unique password and MFA flag. The bootstrap process may display enrolment material; run it in a restricted console and capture it directly into the approved secret/onboarding process.

```bash
python scripts/bootstrap_admin.py /secure/path/bootstrap.json
```

Create the protected JSON using scripts/bootstrap.example.json as a field guide, set file permissions to 0600, and supply a unique strong password. The helper passes environment variable names to Compose; passwords are not command arguments. Delete the protected bootstrap file after secure onboarding. Create distinct maker/checker accounts and assign least privilege.

## 8. Health and smoke checks

```bash
docker compose --env-file .env.production -f compose.production.yml ps
curl --fail https://nexus.example.com/api/health
curl --fail https://nexus.example.com/api/ready
docker compose --env-file .env.production -f compose.production.yml logs --tail=150 app migrate proxy
```

Expected: application and database healthy; migration exited successfully; readiness confirms a database query. Readiness does not establish correct data, working feeds or financial correctness. Open the application, sign in, verify MFA, create one permitted staging record and inspect audit evidence. Use `/api/docs` and `/api/openapi.json` for the current contract. The packaged old OpenAPI snapshot is historical until regenerated from the installed V3.2 application.

## 9. API clients and evidence sources

Issue each API client with explicit permission scopes, an owner and secure storage. Tokens begin nx_, expire after 90 days and are checked against the owner's current active permissions. A scope removed from the owner no longer grants access. Revoke and replace before expiry; never embed a token in browser JavaScript. Old unprefixed credentials must be replaced.

Counterparty ingestion uses a distinct source-specific key and X-Counterparty-Key header. Rotate it through the authorised source endpoint. Required trade fields include execution_ref, ticker, side, currency, quantity, price, trade_date, settlement_date, gross_amount and fees. Gross must equal quantity × price at cent precision. Currency is never inferred. The current reconciliation engine handles Trades only; it does not prove bank-cash or custodian-position reconciliation.

## 10. Financial and reporting controls

Ledger batches must balance exactly in both transaction and functional currency. Explicit rounding differences must be resolved before submission. Duplicate account/side lines in one batch must be combined. The effective date must fall in the selected accounting month. Independent approval is required; posted rows have no editing endpoint. Corrections require an approved compensating entry and audit explanation.

Journal approval and period-close workflows require independent review. Relevant unsigned reconciliation runs, unresolved breaks and unapproved entries block close. A signed reconciliation with an approved explanatory resolution is not proof that the upstream books were corrected; operations must retain that evidence.

Generated client reports are drafts. They are blocked from approval when fees are placeholders, the source snapshot is unverified or holdings plus cash do not agree to aggregate value. The maker uses Complete source evidence; a different authorised reviewer approves. Delivery records indicate application workflow state, not proof that an external email gateway delivered the document. Validate any transport adapter separately.

## 11. Backup, recovery and rollback

Back up PostgreSQL, document storage, release image/source checksum, configuration references and encryption-key recovery references. Encrypt backups, restrict access and monitor both backup success and restore success. Quiesce writes or use a coordinated consistency method so database document references agree with the document-volume backup.

Example database backup to a protected local directory:

```bash
mkdir -p backups
chmod 700 backups
docker compose --env-file .env.production -f compose.production.yml exec -T db pg_dump -U matanho -d matanho -Fc > backups/nexus.dump
```

Archive the `document_data` volume through an approved backup agent at the same checkpoint. Restore to a NEW isolated database first using pg_restore, restore matching document storage, start the exact release and compare known IDs, financial totals and document hashes. Measure actual recovery time and data cut-off.

For application-only rollback, use a previously verified image only if it is compatible with the current schema. The decimal migration intentionally has no automatic downgrade. For schema rollback, stop writes and restore the approved pre-upgrade database/document checkpoint; record any post-checkpoint transactions for controlled replay. Never run `docker compose down -v` on production as an upgrade or troubleshooting step.

## 12. Monitoring and incident response

Monitor readiness, HTTP error rates, login failures, database space/connections, backup age, document-storage growth, certificate expiry and integration job age. Alert on accounting/reconciliation exceptions and missed reports. The in-memory rate limiter and current audit-chain writer require multi-instance/concurrency review before horizontal scaling. Attach request IDs to incidents and retain sensitive logs only in approved storage.

## 13. Cutover acceptance

Complete all critical UAT cases and PostgreSQL CI; close high/critical defects. Obtain Finance approval of balances and valuation policy, Operations approval of external statements and reconciliation, Compliance approval of current filing forms/report templates, and Technology approval of security/restore/load tests. Record named ownership of remaining licensed adapters and reference model limitations. A preview, syntax check or healthy process is not production acceptance.

## 14. Troubleshooting

- Installation cannot reach package repositories: configure the approved package mirror and certificate chain; do not disable TLS validation.
- App fails production validation: correct environment controls and secrets; do not change the environment to development to bypass them.
- Migration rejects sub-cent amounts: reconcile identified legacy rows with Finance; restore checkpoint if the upgrade cannot proceed.
- Dealer market-data screen fails: confirm migration permissions and user role memberships; the fundamentals read permits marketdata.view.
- API token gets 401: check prefix, expiry, revocation and owner state. 403 means the token/owner lacks the required permission.
- Ledger batch gets 422: check dates, exact balance, currency and functional rounding. Do not add a hidden tolerance.
- Report cannot approve: complete source evidence and actual fee data, reconcile totals, use a separate checker.
- Empty reconciliation cannot sign off: supply actual source evidence; the system deliberately does not assume no activity.

## TypeScript developers

Read TYPESCRIPT_DEVELOPER_GUIDE.md. A typed REST client and six transport tests are provided in integrations/typescript. The production API remains Python/FastAPI; the TypeScript client does not replace the backend.
