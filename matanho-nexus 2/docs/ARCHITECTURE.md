# Architecture

## Logical design

```text
Browser / Investor Portal / Public Onboarding / Counterparty Portal
                         |
                      HTTPS/TLS
                         |
                Reverse proxy / WAF
                         |
                    FastAPI API
       +-----------------+-----------------+
       |                 |                 |
   Auth/RBAC       Business services   Integration layer
       |                 |                 |
       +-----------------+-----------------+
                         |
                     PostgreSQL
                         |
              Controlled document store
```

## Core domains

- Portfolio/reference books: clients, portfolios, holdings, cash accounts, instruments.
- Orders & Execution: draft, pre-trade, submission, independent approval, routing and fills.
- Research: ZSE/VFEX universe, source-labelled public documents/news, issuer IR source, governed research template.
- Reconciliations: internal execution, broker evidence, custodian evidence, differences, maker resolution, checker close and daily sign-off.
- Accounting: period, journals, evidence, checker approval, pre-close controls and lock.
- KYC/AML: public submission, encrypted sensitive payload, human compliance decision and activation.
- Documents/reports: hash, retention marker, client scope, SECZim-aligned template validation and delivery.
- Investor/LP: row-scoped client data, commitments, capital activity, reports and controlled documents.
- Security/admin: users, dynamic DB roles/permissions, MFA, integrations and immutable audit chain.

## Authority boundaries

The browser is not trusted for permissions, approval state or client scope. Every protected endpoint resolves the current signed session and loads permissions from the database. UI navigation is only a usability reflection of the same server permissions.

## Data integrity

- Alembic owns schema migration.
- PostgreSQL is required in production.
- KYC sensitive payload uses application field encryption when `FIELD_ENCRYPTION_KEY` is configured; production refuses to start without it.
- Document bytes are SHA-256 fingerprinted and kept separately from metadata.
- Audit events form a predecessor-hash chain so tampering/discontinuity can be detected.

## Scale considerations

The reference application can run multiple stateless API replicas against shared PostgreSQL and shared/object document storage. In-memory rate limits are defence-in-depth for a single process; multi-replica production must enforce consistent limits at the WAF/ingress/API gateway or a shared Redis-backed limiter.
