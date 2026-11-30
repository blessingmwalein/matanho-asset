> Historical document. For V3.2 use RELEASE_ACCEPTANCE.md and DEPLOYER_HANDBOOK.md. Earlier test claims do not establish current release acceptance.

# Production Readiness Gates

The codebase is deployable, but real-money production release requires every applicable gate below to be signed off.

## Application

- [x] Backend persistence and API authority
- [x] Dynamic RBAC
- [x] maker/checker restrictions
- [x] client row scope
- [x] CSRF / secure session controls
- [x] audit hash chain
- [x] database migrations
- [x] package/preflight checks
- [x] automated controlled-flow tests
- [x] responsive in-memory browser QA
- [ ] institution-specific SSO/IdP certification
- [ ] production MFA enrolment for all privileged users

## Data and integrations

- [ ] licensed authoritative ZSE/VFEX market-data contract and feed
- [ ] broker FIX/REST certification
- [ ] custodian API/SFTP certification
- [ ] bank/cash feed certification
- [ ] production AML/KYC provider
- [ ] production email/notification provider
- [ ] encrypted shared/object document store and retention/legal-hold controls

## Security

- [ ] independent penetration test
- [ ] dependency/SBOM and container scan
- [ ] secrets manager / rotation procedure
- [ ] WAF/API gateway and distributed rate limits
- [ ] SIEM/log retention and alerting
- [ ] privileged access recertification

## Resilience

- [ ] database PITR/backup restore demonstrated
- [ ] document-store restore demonstrated
- [ ] DR environment / RTO / RPO exercise
- [ ] failure/retry/idempotency tests for all live integrations

## Business/regulatory

- [ ] Compliance/Legal validates current Gazette/SECZim directives
- [ ] institution accounting/valuation/risk policies configured
- [ ] full UAT pack executed and defects closed
- [ ] parallel run against current books
- [ ] broker/custodian reconciliation parallel run
- [ ] board/change-authority go-live approval
