# V3.1 hardening status

Status: code corrections delivered; production acceptance blocked.

Implemented:
- Dealer market-data access now permits the fundamentals read required by the screen.
- API credentials authenticate through a hashed lookup, expire after 90 days, inherit an active organisation-scoped owner, and are restricted to the intersection of granted scopes and the owner's current permissions.
- Revocation endpoint and UI action invalidate API credentials immediately. Older unprefixed credentials must be reissued.
- Cookie-authenticated requests cannot bypass CSRF by adding an arbitrary Bearer header.
- API callers cannot mark governance records as approved during creation.
- Alembic loads the V3 metadata for schema comparison.
- Numeric request models reject non-finite values; portfolio construction rejects infeasible lower bounds, duplicate asset keys and current weights outside the feasible region.
- Operational text sizing and visible keyboard focus improved.

Verification: Python compilation and JavaScript parsing passed. Dependency installation failed because the available index supplied no FastAPI distribution. Pytest is also unavailable. Regression tests for Dealer access, API scope restriction and revocation are supplied but were not executed. Neither PostgreSQL migrations, container startup, browser flows nor load/security tests have passed in this environment.

Unresolved production requirements: certified licensed pricing/broker/custodian/bank adapters, durable integration worker, validated risk and optimisation models, complete accounting/valuation and corporate-action processing, SSO/SCIM, independent security assessment and DR/parallel-run evidence. The source still contains reference calculations and governance-only records described in INSTITUTIONAL_DEPTH_V3.md. This patch does not constitute completion of those engines or certification for live assets.

Next validation command in an environment with the declared dependencies: bash scripts/verify_release.sh. Deploy first to isolated staging with PostgreSQL and institution-specific secrets, data and policies.
