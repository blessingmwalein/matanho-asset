# SECZim Alignment of Built-In Documents

## Position

The built-in templates are **SECZim-aligned controls**, not a legal certification. They are based on the Securities (Investment Managers Code of Practice) Rules, 2022 and related published SECZim legal materials available during this build. Compliance/Legal must verify the current Government Gazette, SECZim directives/circulars and licence-specific obligations before production issue or regulatory filing.

Official reference starting point: https://seczim.co.zw/laws-and-regulations/

## Implemented template controls

### Client Portfolio Report

- reporting interval control: no more than three months in the built-in workflow;
- account/client identification;
- portfolio composition with security description, quantity and value;
- cash and aggregate portfolio value;
- purchases/sales and dates;
- beneficial interests such as interest/dividend/rights information;
- management expenses;
- performance/methodology and risk disclosures;
- maker/checker approval before client delivery.

### Investment Management Mandate

Captures the parties, discretion/service, objective, permitted assets, risk tolerance, liquidity, horizon, constraints, fees, custody, reporting, termination and signatories. Client money should not be invested until the controlled mandate is approved.

### Research Report

Forces instrument characteristics, investment thesis, separate **facts** and **analyst opinions**, valuation basis, risks/limitations, portfolio fit, sources/source dates, conflicts and analyst/approval evidence.

### Best Execution & Allocation Record

Captures original order instruction, pre-determined client allocations, broker/venue rationale, execution evidence, weighted average price, partial-fill pro-rata allocation, fees, settlement and checker approval.

### Three-Party Reconciliation Certificate

Captures the internal authoritative book, broker source, custodian source, match result, breaks, evidence hashes, root cause, maker resolution and independent checker sign-off.

### Quarterly Compliance & Code Report

Captures code violations, AML/CFT/PF matters, control/risk issues, complaints, conflicts/personal dealing, remediation, owner/dates and board/senior-management reporting evidence.

### Annual Accounts & Trust Account Submission Pack

Contains audited financial statements, auditor, trust-account certificate, submission due date, management-letter actions and filing evidence.

### Advertising & Performance Approval Checklist

Requires clear/fair/not-misleading material, verifiable performance basis, methodology, risk disclosure, calculations, approval and SECZim filing evidence where applicable.

## Records and retention

Controlled documents receive a SHA-256 fingerprint and a default ten-year retention marker in the application. Production storage should use institution-approved encrypted object storage and, where required by policy/regulation, immutable/WORM retention and legal hold.
