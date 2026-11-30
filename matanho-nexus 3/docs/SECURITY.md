# Security Model

## Authentication

- PBKDF2-SHA256 password hashing with per-password salt and 600,000 iterations.
- Minimum password policy: 14 characters including upper/lowercase, numeric and symbol classes.
- Signed JWT session token in HttpOnly cookie plus a server-side session record/revocation state.
- SameSite=Strict cookies; production requires Secure cookies/TLS.
- Session expiry is checked server-side.
- Five failed password attempts trigger a temporary account lock.
- TOTP MFA is supported; production requires MFA enrolment for privileged roles.

## Browser/API protections

- Double-submit CSRF control for authenticated state-changing browser requests.
- `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options`, Referrer Policy, Permissions Policy, COOP/CORP and HSTS in secure-cookie mode.
- Request-size limit.
- Login, public onboarding and counterparty external API rate limits.
- Production should duplicate rate limiting at a WAF/ingress because application memory is replica-local.

## Dynamic RBAC

Roles and role-permission links live in the database. Endpoint access is resolved on every request; changing a role changes backend authority, not just visible navigation.

Segregation rules include:

- order maker cannot approve their own order;
- reconciliation maker/resolver cannot checker-close/sign off their own run;
- journal maker cannot approve their own journal;
- report maker cannot approve their own client report;
- Investor users are row-scoped to one client and cannot query institution-wide portfolio APIs.

## Secrets

Raw tokens/passwords/API keys are rejected in integration configuration. Sensitive integration values must be secret-manager references such as `secret://nexus/broker/api-key`, `vault://...`, `aws-sm://...`, `azure-kv://...` or `gcp-sm://...`.

Do not store provider credentials in source code, browser JavaScript, `.env` files committed to Git, or integration JSON.

## SSRF / external source protection

Research and integration HTTP functions validate public URLs and block credentials-in-URL, loopback, private, link-local and reserved targets. Integration health tests do not follow redirects. Research redirects are revalidated before accepting the final public destination.

## Production obligations

Before real-money use, perform independent penetration testing, dependency/SBOM scanning, infrastructure review, SSO/IdP integration, WAF rules, central SIEM logging, key rotation, backup/restore tests, DR exercises and formal access recertification.
