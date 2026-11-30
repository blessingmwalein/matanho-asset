> Historical document. For V3.2 use RELEASE_ACCEPTANCE.md and DEPLOYER_HANDBOOK.md. Earlier test claims do not establish current release acceptance.

# V2 QA Report

## Automated tests

Latest release result:

```text
5 passed
```

Coverage includes:

- controlled order creation → pre-trade → submission → independent approval → route/fill;
- independent broker and custodian evidence ingestion;
- same-business-date nine-field three-way reconciliation;
- source content hashes and independent reconciliation sign-off;
- journal maker/checker and accounting period close;
- public KYC submission → compliance review → activation;
- SECZim-aligned client report validation → independent approval → delivery;
- Investor row-scope and portfolio API denial;
- dynamic custom RBAC role enforcement;
- template-register coverage;
- audit hash-chain validation;
- raw integration secret rejection / secret-reference acceptance;
- static entrypoint/local asset reference validation;
- blank-index regression: both root and canonical frontend `index.html` size/content/reference checks.

## Database migration QA

Alembic initial schema:

- upgrade to head: passed;
- downgrade to base: passed;
- re-upgrade to head: passed;
- 29 application/Alembic tables present after upgrade in the migration test database.

## Browser/layout QA

Direct local navigation is blocked by the execution environment administrator, so browser QA used in-memory Chromium with the actual release HTML/CSS/JavaScript and controlled API fixtures; backend business behaviour was tested separately through FastAPI TestClient.

Results:

- main `index.html` renders the full application shell: passed;
- Dashboard, Portfolios, Orders, Research, Reconciliations, Investor Services, Documents/Templates and Audit render: passed;
- ZSE + VFEX Research controls visible: passed;
- African Financials, African Markets, Financial Gazette Zimbabwe and Company IR source controls visible: passed;
- three-party reconciliation language/source UI visible: passed;
- SECZim template register visible: passed;
- enhanced LP exposure/attention dashboard visible: passed;
- public onboarding renders: passed;
- counterparty portal renders: passed;
- JavaScript page errors: 0 in the final in-memory pass;
- document-wide horizontal overflow at 390px: 0px for main app, onboarding, counterparty portal and LP portal.

Screenshots:

- `docs/UI_QA_MAIN.png`
- `docs/UI_QA_LP_PORTAL.png`

## Important residual go-live gates

Passing this QA does not prove every browser/provider/network or real-market scenario. Real-money go-live requires provider certification, live licensed market data, security/penetration test, production SSO/MFA, DR/restore exercises, regulatory/legal sign-off and the full institution UAT/parallel run.
