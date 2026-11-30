# Operational & System Workflows

## Listed trade lifecycle

```text
Research evidence
  → Portfolio decision
  → Draft order
  → Pre-trade cash/position/mandate checks
  → Maker submission
  → Independent order approval
  → Broker route
  → Execution/fill
  → IBOR/cash impact
  → Broker evidence + custodian evidence
  → Three-way reconciliation
  → Exception maker resolution / checker close
  → Accounting/NAV/reporting
```

## Research

```text
Instrument master (ZSE/VFEX)
  → source refresh / IR source
  → source-labelled disclosure/news metadata
  → analyst distinguishes facts/opinion
  → valuation/thesis/risks/conflicts
  → Research Report control
  → investment decision evidence
```

## Reconciliation

```text
Execution ledger        Broker record        Custodian record
       \                    |                    /
        +----- same business date / 9 fields ---+
                            |
                   Matched or explicit Break
                            |
               break investigation if required
                            |
                      Pending Checker
                            |
                    independent closure
                            |
                       daily sign-off
```

## Client onboarding

```text
Public application
  → encrypted sensitive payload
  → identity / ownership / AML / source of funds / mandate review
  → authorised human decision
  → client activation
  → client/mandate/account records
  → funding and investment activity
```

## Client reporting

```text
Controlled portfolio + cash + transactions
  → SECZim-aligned template population
  → mandatory field validation
  → Draft report
  → independent approval
  → delivery
  → client-scoped Investor Portal
```

## Accounting close

```text
Approved/reconciled investment records
  → journal maker entry + evidence
  → independent journal approval
  → period pre-check
  → unresolved reconciliation/journal blockers stop close
  → authorised period close and lock
  → audit evidence
```
