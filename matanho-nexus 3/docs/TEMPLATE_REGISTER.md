# Built-In Document Template Register

| Key | Document | Regulatory/Control Basis | Release gate |
|---|---|---|---|
| client-portfolio-report | Client Portfolio Report | SECZim Code rule 24 / Asset Management Act | Validation + independent report approval |
| investment-mandate | Investment Management Mandate | SECZim Code rule 17 | Mandate approval before investment activity |
| research-report | Investment Research Report | SECZim Code rule 13 + conflicts/inside information controls | Facts/opinions/sources/risks/conflicts required |
| best-execution-allocation | Best Execution & Allocation Record | SECZim Code rules 11, 12, 19 | Allocation/execution/settlement evidence |
| reconciliation-certificate | Three-Party Reconciliation Certificate | Client asset / internal-control evidence | Source hashes + independent checker |
| quarterly-compliance-report | Quarterly Compliance & Code Report | SECZim Code rule 7(2)(g) | Independent compliance reporting |
| annual-regulatory-accounts-pack | Annual Accounts & Trust Account Submission Pack | SECZim Code rule 9 | Audit evidence + due-date/submission evidence |
| advertising-performance-approval | Advertising & Performance Approval Checklist | SECZim Code rules 14–15 | Verifiable calculations + compliance approval |

Template definitions are in `backend/app/services/templates.py`. API endpoints expose the template register/detail and validation; client portfolio reports use the template validator before approval/delivery.
