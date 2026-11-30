# Asset Manager ↔ Broker ↔ Custodian Reconciliation

## Principle

A match is not accepted merely because an internal record exists. The system retains the **internal asset-manager execution**, the **independent broker record** and the **independent custodian record** used for the comparison.

## Counterparty channels

Each approved broker/custodian has a `CounterpartySource` with party type, channel, status and hashed API key. Evidence can arrive via:

- external REST/API endpoint;
- broker/custodian evidence portal;
- standard CSV batch;
- institution-specific SFTP/FIX/API adapter configured through Integrations.

Every accepted external record stores source identity, external reference, receipt time and SHA-256 content hash.

## Business-date isolation

A reconciliation run only considers counterpart records whose `trade_date` equals the run business date. Historical records cannot silently enter a new day's candidate set.

## Nine-field trade comparison

1. ticker/security;
2. side;
3. trade date;
4. settlement date;
5. quantity;
6. price;
7. execution/trade reference;
8. gross consideration;
9. fees.

A trade is labelled `Matched` only when both broker and custodian evidence are present and each independently matches at the exact-control threshold. A missing record or orphan external record is a break.

## Workflow

```text
Asset manager order/fill
        |
        +--> Broker execution record ----+
        |                                |
        +--> Custodian trade record -----+--> date-scoped three-way match
                                         |
                                  Matched | Break
                                         |   |
                                      sign-off  maker investigation
                                                   |
                                             Pending Checker
                                                   |
                                         independent checker close
```

The maker of a reconciliation run cannot sign off their own run. Break resolution retains root cause and rationale. Daily sign-off is blocked while unresolved breaks remain.

## UAT source keys

The included seed keys are test-only and must be replaced/rotated before any shared environment. Production counterpart credentials belong in a secret manager and should use mTLS/OAuth/FIX/session credentials where supported.
