# Matanho Nexus Production Reference V3 — Release Notes

## Added

- Persistent, organisation-scoped records for security identifiers, market observations, issuer fundamentals, corporate actions, risk runs, portfolio construction proposals, execution reports, investment subledger entries, performance calculations, private asset activity, compliance rule versions/evaluations, integration jobs, lineage and platform governance.
- Role-permission entries and an Alembic migration (`20261111v3`) for the new records and capabilities.
- Maker/checker approvals for market and reference data, issuer fundamentals, risk, investment ledger batches, performance, private assets, compliance rules and governance records.
- Replay-safe market and broker inputs; broker cumulative-fill checks; balanced multi-currency ledger batch checks; period close protection for unposted investment ledger lines.
- Role-grouped institutional navigation, responsive data workspaces and evidence views for the added capabilities.

## Key technical boundaries

- Risk, optimisation, performance and compliance calculations are deliberately bounded reference workflows. They are not certified production models.
- The integration job API persists payloads, hashes, schema versions, retry state and idempotency keys. A production worker, provider adapters and operational queue/dead-letter controls are not included.
- OIDC/SAML, SCIM, SIEM, licensed market feeds, FIX/broker, custodian and bank connections require deployment-specific implementations and certification.
- Refer to `docs/INSTITUTIONAL_DEPTH_V3.md` for API scope, limitations, migration guidance and go-live checklist.

## Verification performed

- Python source compilation completed successfully.
- Browser JavaScript syntax check completed successfully.
- The application test suite and a production deployment were not run for this release.
