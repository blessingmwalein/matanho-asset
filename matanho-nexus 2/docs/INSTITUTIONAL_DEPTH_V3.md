# Institutional Depth V3

## Purpose

V3 turns the institutional capability recommendations into persisted workflows in the existing Matanho Nexus FastAPI/PostgreSQL application. New records are organisation-scoped, permission-checked and audited. Sensitive transitions use maker/checker rules where applicable. The web UI exposes role-filtered workspaces for operations, investment controls and governance.

## Included workflows

| Capability | V3 workflow | Boundary |
|---|---|---|
| Security master | Effective-dated identifiers, staged changes and approval | Seeded ZSE/VFEX universe still needs governed enrichment and CSD/provider mappings |
| Market data | Timestamped PRICE/FX/YIELD/CURVE observations, source references, hashes, stale/future checks and approval | No licensed feed adapter or production fallback hierarchy |
| Research | Point-in-time issuer fundamental values linked to source documents, publication time and SHA-256; independent approval | No automated filing-ingestion pipeline or normalised financial statement service |
| Corporate actions | Source-backed event records and checker approval | No automated exchange/custodian event feed or downstream position posting |
| Risk | Historical VaR and expected shortfall plus recorded scenario losses; immutable input/output snapshots and approval | Reference calculation only; not factor, parametric, Monte Carlo, derivatives, liquidity or validated production risk engine |
| Portfolio construction | Long-only mean-variance proposal with explicit covariance, bounds and one-way turnover cap | No production optimiser, tax lots, cost curves, liquidity constraints or generated orders |
| OMS/EMS | Broker execution report idempotency, order linkage, cumulative fill guard and existing execution records | Broker adapters, FIX certification and trade lifecycle enrichment remain to be implemented |
| Investment accounting | Balanced multi-currency journal-like subledger batches, functional conversion, independent posting, audit and close-period gate | Does not replace full IFRS/IAS 29 valuation/accounting sign-off or established GL integration |
| Performance | Geometrically linked TWR from period NAVs and external flows, methodology version and independent approval | No daily valuation engine, benchmark history, composite/GIPS controls or official report release |
| Private assets | Commitment-linked calls, distributions, valuations and waterfall evidence records | No full capital-accounting, waterfall engine, valuation governance or LP statement automation |
| Compliance | Versioned numeric rules, independent approval and retained evaluation inputs/results | Initial engine handles one numeric metric/comparison; it is not a complete pre/post-trade surveillance engine |
| Data/platform governance | Idempotent integration job queue, replay metadata, lineage links, API-client governance, cited AI-use and resilience/security evidence records | Worker, OIDC/SAML, SCIM, SIEM, secret-manager adapter and DR execution must be deployment-specific |

## Migration and startup

The Alembic revision is `20261111v3`, following `6200dec07d52`. In a controlled environment, back up the database, deploy code and apply the migration with:

```bash
cd backend
alembic upgrade head
```

For local non-production UAT, the existing app startup creates tables and can seed demo roles. Do not enable seed mode in production. Permission assignments in the migration are applied to matching seeded/default roles; verify client-specific role mappings after migration.

## Core API routes

All routes are under `/api/institutional`. The live schema is generated at `/api/openapi.json`. Main route groups are `/security-master`, `/market-data`, `/research/fundamentals`, `/corporate-actions`, `/risk`, `/portfolio-construction`, `/execution-reports`, `/accounting/ledger-batches`, `/performance`, `/private-assets`, `/compliance`, `/integration-jobs`, `/data-lineage` and `/platform/records`.

Every write should use the application's CSRF/session controls and the least-privilege permission. Staged records should be reviewed by a different user. Integration payloads should contain references or non-secret business data; do not place credentials in job payloads, governance metadata or logs. API-client secrets are returned once and the stored value is hashed; store the returned secret immediately in the institution's managed secret store.

## Release checklist before production use

1. Review and apply the migration in a restored staging environment.
2. Map institution roles and confirm maker/checker separation with real users.
3. Validate model inputs, numerical conventions and limits with the institution's risk, accounting and performance owners.
4. Connect certified providers through authenticated adapters and a durable queue worker; test retries, idempotency, dead-letter handling and reconciliation.
5. Complete independent security review, penetration testing, backup/restore, resilience/DR exercises, regulatory review and formal UAT/parallel run.
6. Load governed market/security reference data and ensure official outputs cannot consume unapproved/stale data.

V3 provides the application records and workflows to support these controls. It does not assert that the external certifications or control evidence above have already been completed.
