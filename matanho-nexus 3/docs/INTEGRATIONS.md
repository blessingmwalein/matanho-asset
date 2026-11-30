# Integration Readiness

## Supported integration patterns

- REST / webhooks
- FIX gateway adapter record
- SFTP/file ingestion
- bank/custodian API
- licensed market-data source
- AML/KYC screening provider
- email/notification service
- document/object storage

The `IntegrationConnection` register records name, type, endpoint, authentication method, owner, environment/configuration, status and last test result.

## Secret handling

Raw values whose configuration keys contain `secret`, `token`, `password`, `api_key`, `apikey`, `private_key` or `client_secret` are rejected. Store the credential in a secrets manager and put only a supported reference in Nexus.

## Server-side connection test

- only public HTTPS endpoints are eligible;
- private/loopback/link-local/reserved destinations are blocked;
- redirects are not followed by the integration test;
- result and test timestamp are persisted/audited.

## Production adapters

The included integration register is an adapter boundary; it cannot manufacture provider credentials or contractual connectivity. Each live provider requires its own protocol mapping, credential/certificate provisioning, network allowlisting, certification/UAT, error/retry/idempotency rules and SLA monitoring.
