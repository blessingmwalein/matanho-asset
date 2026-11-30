# V3.2 changes

- Added exact journal/ledger monetary validation and Numeric(24,2) storage migration, evidence checks, period locking and date controls.
- Trade reconciliation compares ten evidence fields, preserves missing data as missing, validates gross/fees/currency/dates and prevents empty-run sign-off.
- Report evidence completion and reconciled totals validation; nine printable evidence schedules with SECZim mapping.
- My Work role-aware queue, modal keyboard navigation, accessible labels and responsive styling.
- Separate standalone sample-data HTML preview.
- Production Compose with PostgreSQL, one-shot migrations and Caddy TLS; protected environment/bootstrap helpers; backup/restore and rollback handbook.
- 45 detailed UAT scenarios, tracker, input fixtures and CI acceptance workflow.
- TypeScript integration client, six transport tests and dedicated developer handover. Python remains the backend.

See RELEASE_ACCEPTANCE.md for test scope and unresolved release gates. No live deployment or regulatory approval is claimed.
