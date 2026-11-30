# Zimbabwe expansion — 12 November 2026

This is a partial implementation, not completion of the requested institutional programme and not an Aladdin-equivalence release.

Delivered in this patch: security-selectable research source directory; explicit missing issuer IR mapping; links to issuer IR, African Financials, Financial Gazette and African Markets; bounded research downloads with redirect validation; CSV/XLSX security import with validation preview and explicit commit; new records pending review; import templates; collapsed default navigation and full-width bottom control.

Existing research collectors already query all four requested source categories. A source directory link is not proof of working ingestion or permission to redistribute content. No full listing universe or all issuer IR URLs were verified. African Markets directory is ZSE-oriented and requires checking for VFEX issuers. No live prices were collected in this patch. The public exchange/source pages are not a substitute for a licensed streaming feed.

## Verification evidence

Three isolated CSV validation checks passed (valid row, formula rejection, missing headers). JavaScript syntax passed. Python source compilation passed before the import endpoint addition; endpoint runtime and XLSX integration tests remain pending.

Full dependency installation attempted: SQLAlchemy package resolution failed. PostgreSQL tooling unavailable. Chromium launch attempted: fatal socket operation denied before a page loaded. Browser screenshots and interaction tests were therefore not completed. No claim of independent model validation, external security certification, completed role-based UAT, SECZim approval or production readiness is made.

| Capability | Evidence still required |
|---|---|
| Risk | Factor models, VaR variants, sensitivities, liquidity and backtesting benchmarks; independent validation not performed |
| Construction | Constraint/turnover/transaction-cost/rebalance benchmarks; proposed orders and model review |
| Security master | Reconcile entire ZSE/VFEX universe and corporate actions to dated authoritative listings; verify identifiers and issuer IR mappings |
| Market data | Contract, entitlement, endpoint and credentials; freshness, gaps, timestamps, FX/curve hierarchy and provider failover tests |
| Research | Exercise source collectors against permitted pages; scheduled ingestion; issuer matching, normalisation and point-in-time statement history |
| OMS/EMS | Broker sandbox; FIX/REST certification, partial fills/cancels/amendments/allocation and TCA |
| Reconciliation | Independent broker/custodian/bank feeds; cash/positions/income/fees/actions beyond existing trade matching; scheduler and sign-off tests |
| Accounting | Tax lots, accruals, effective interest, FX revaluation, realised/unrealised P&L and corporate-action benchmark suite |
| Performance | TWR/MWR, attribution/composites, benchmark history, frozen official returns and independent governance review |
| Private markets | Waterfall/carry benchmark cases, look-through/KPIs, pacing and cash forecasting |
| Compliance | Rule coverage, versioned configurations, override controls and pre/post-trade test cases |
| Enterprise integrations | Queue/retry/replay/monitoring under provider faults, connector certification |
| Data governance | Effective-dated golden sources, quality checks, arbitration and complete lineage |
| Security | SSO/SCIM/PAM/SIEM integration, tenant-isolation tests, key management and independent penetration testing |
| Resilience | PostgreSQL deploy/migration, backup restore, failover, load evidence and agreed RTO/RPO |
| Developer platform | Runtime SDK/API contract tests, usage monitoring, governed workflows/notebooks |
| AI | Permission-filtered retrieval, citations, auditability, prompt-injection evaluation and human approvals |

## Security import instructions

Use data/security-import-template.csv or .xlsx. Required columns are ticker, symbol, name, exchange, currency. CSV must be UTF-8. Maximum 2 MB, 5000 rows; XLSX expanded content limited to 20 MB. Formula text is rejected. Only new ZSE/VFEX tickers are supported. Existing tickers require a governed update. This import does not onboard clients, cash, positions or journals.

In Research, authorised source managers choose a file, Validate file, inspect every returned row, then Import reviewed file. The API is POST /api/research/securities/import with multipart file and commit=false by default; commit=true explicitly writes pending-review securities. Verify the correct source-manager role before testing. Keep any live-money onboarding disabled until independent review and data reconciliation are complete.

## External inputs needed for completion

Licensed ZSE/VFEX data service and permitted historical dataset; broker and custodian sandbox specifications/access; bank-feed specifications; issuer IR mapping approved by operations; institution chart of accounts/fees/tax/valuation policies; model benchmark datasets and independent reviewer; current SECZim prescribed submission templates and compliance sign-off; PostgreSQL staging host and browser/CI runner capable of executing tests. Provision secrets through the deployment secret store, not source files.
