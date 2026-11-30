# TypeScript developer handover

## Architecture and boundary

The authoritative application backend is Python/FastAPI with SQLAlchemy and Alembic. This release does **not** replace it with a Node.js backend. A TypeScript backend developer can deploy the supplied containers, integrate through the REST API and implement a separate Node.js service using the supplied typed client. Changes to posting logic, permissions or database models remain changes to the Python service. Do not create a second writer against the production database or duplicate ledger logic in JavaScript.

`integrations/typescript/client.ts` covers readiness, journals, balanced ledger intake, trade reconciliation and report evidence. It is a focused integration client, not a generated complete API SDK. Method request types model the current source; generic responses are deliberately `unknown` until validated by the consumer. Export the live OpenAPI definition after dependencies are installed. The historical `docs/openapi.json` must not be treated as the current contract.

## Local prerequisites and checks

Use Node.js 24 LTS and a supported Docker Compose installation. Within `integrations/typescript` run:

```bash
npm install
npm run typecheck
npm test
```

Commit the generated package-lock.json after a passing build and use `npm ci` thereafter. Six client runtime tests passed here with Node 24; the TypeScript compiler was unavailable, so strict type checking remains a CI acceptance gate. Mock transport tests do not prove interoperability with a running FastAPI service.

## Server integration example

```typescript
import { NexusClient } from './client.ts';
const baseUrl = process.env.NEXUS_API_URL;
if (!baseUrl) throw new Error('NEXUS_API_URL is required');
const client = new NexusClient({
  baseUrl,
  token: () => {
    const token = process.env.NEXUS_API_TOKEN;
    if (!token) throw new Error('NEXUS_API_TOKEN is required');
    return token;
  }
});
const result: unknown = await client.createJournal({
  period_id: 1, portfolio_id: 1, amount: '250.00', currency: 'USD',
  debit_account: 'INVESTMENTS', credit_account: 'CASH',
  evidence_ref: 'APPROVED-SETTLEMENT-DOCUMENT',
  rationale: 'Record independently verified investment settlement'
});
// Validate the response shape before accessing its fields.
```

Replace IDs and account codes with validated institution data. The example creates a draft; it does not approve or post it. Obtain an expiring, narrowly scoped token tied to an authorised service user, keep it in a secret manager and test revocation. Never put the token in frontend code. API authorisation still applies regardless of SDK types.

For browser cookie sessions supply `csrfToken`, returning the current `matanho_csrf` cookie. Keep the API same-origin. Do not bypass CSRF, reuse maker credentials for approval or enable wildcard credentialed CORS. The client refuses redirects and does not retry mutations: after a timeout, look up the submitted reference before deciding whether to resubmit.

## Money and dates

Send journal and ledger amounts as decimal strings, such as `'250.00'`. Never calculate money using JavaScript floating-point arithmetic. Perform financial calculations with a reviewed decimal implementation or delegate them to the authoritative backend. Quantity, execution and analytics fields still have legacy numeric representations: independently verify rounding and large-value cases before enabling live flows. Dates are ISO `YYYY-MM-DD`; timestamps should retain timezone information.

## Deployment and cutover

Follow DEPLOYER_HANDBOOK.md for database, migrations, TLS, bootstrap, backup/restore, rollback and secrets. A Node service is separately deployed behind institution-approved ingress with an allowlisted API origin. Test its health, timeouts, token rotation, error handling and logging redaction. Log request IDs and business references, not financial payloads or tokens. Preserve existing approval workflows.

Before cutover run the full application suite against PostgreSQL and all 45 UAT cases. Add integration checks for Node-to-API authentication, exact monetary string handling, denied permissions and revoked tokens. If an all-TypeScript backend is required, that is a separate port requiring schema/migration parity, transaction and concurrency tests, RBAC parity and financial benchmark acceptance; this package must not be described as that port.
