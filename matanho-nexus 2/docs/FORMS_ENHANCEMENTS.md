# Forms enhancement — 12 November 2026

## Coverage and persistence

| Workflow | Added capture | Saved location |
|---|---|---|
| Client relationship preview | Registration, contacts, address, tax residency, objective, horizon, liquidity, restrictions, fee agreement, statements, source of funds and ownership evidence | `client.form_details` in the existing browser-local client record |
| Cash-account preview | Legal holder, branch/SWIFT, ownership model, effective date, GL mapping, statement frequency, tolerance policy, settlement and ownership evidence | `cashAccount.form_details`; current cash form also uses entered ownership/date/GL/policy for its operational fields |
| Financing preview | Borrower, mandate, facility type, agreement/start/maturity, fixed/floating terms, benchmark/spread, day count, payment/repayment, undrawn fee, haircut/margin, covenants, notice, settlement, review and owner | `facility.form_details` in the existing preview store; committed amount remains explicitly USD millions |
| Integration preview and deployment | Owners, environment, schema, schedule/timezone, source/scope, sequence key, timeout, retry, retention, licence and replay policy | Preview connection record; deployed `config.form_details` |
| Deployed order ticket | Decision/research evidence, strategy, intended trade/settlement dates, settlement account, custodian, estimated fees, price source/as-of, broker rationale and execution instructions | `orders.form_details`, in the same create transaction; returned in order API and displayed in saved order detail |
| Deployed journal | Effective/document dates, transaction type, source, counterparty, cost centre, reversal date, tax reference and accounting assumptions | `journals.form_details`, same transaction and saved detail view |
| Public onboarding | Expanded client details, owners/controllers, source of wealth, suitability, PEP declaration/details, evidence references, full review and consent | Existing encrypted KYC payload; no localStorage storage of this onboarding payload |

New fields use labelled sections, two columns on desktop and one on small screens. Required inputs are marked. Text and numeric values are validated; range/date checks cover settlement, maturity, floating-rate benchmark, reversal and percentage limits. Legacy modal save buttons also enforce existing HTML required/type/range rules. This does not certify that every specialist screen captures every possible instrument or legal requirement.

## Developer steps

1. Install existing backend requirements and run `alembic upgrade head` against staging. New head: `20261112forms`; down revision: `20261112calc`. Adds non-null JSON `form_details` to orders and journals, backfilled to `{}`.
2. Deploy `forms.js` before the application module. Keep all three schema copies aligned: frontend/form-schemas.json, backend/app/services/form_schemas.json and docs/FORM_SCHEMAS.json. The browser bundle embeds the same schema.
3. POST order/journal extension fields as `form_details: Record<string,string>`. Integration extension goes inside `config.form_details`; onboarding extension is encrypted by the backend. Never put credentials into these fields.
4. Existing API clients may omit the extension for backwards compatibility. If supplied, it is validated as a complete schema; unknown keys are rejected rather than silently discarded. UI submissions require the new fields. Legacy APIs therefore do not yet enforce the new completeness contract for old clients.
5. Captured instructions are evidence. Estimated order fees do not change the execution fee calculation; journal reversal dates do not schedule a reversal worker; integration schedules/retries do not create a worker. Those controls require separate operational implementation. Do not mistake captured intent for executed automation.
6. Source/document/settlement references require authorised business verification. No account lookup, document authenticity, tax/PEP screening or regulatory approval is inferred from entered text.

## UAT — execute in staging; not marked passed

For each workflow, record role, browser/viewport, input, actual result, saved record ID and screenshot. Use synthetic test data in the preview.

1. Open a new client; leave contact email blank and submit. Expect blocked submission with a field prompt. Enter malformed email; expect rejection. Complete every required field, save, reload and inspect the same browser record: all captured details remain. Verify KYC remains pending.
2. Create cash account with SEGREGATED ownership, an effective date, GL code and approved policy reference. Save/reload; confirm the current cash record uses those values rather than a hard-coded historical date/default. Confirm DRAFT state and no monetary activation.
3. Create a facility with maturity before start; expect block. Choose Floating without benchmark; expect block. Haircut101 must fail; zero fee is valid. Save a valid example and verify every covenant/rate/date/reference survives reload. Confirm capacity remains under review.
4. Edit a preview integration, save, reopen: extension fields repopulate. Confirm no secret enters localStorage. Prototype connection checks remain simulated.
5. Sign in as a portfolio manager in staging. Complete order basics; omit decision reference and save: expect blocked. Enter settlement before trade: blocked. Complete and save; inspect GET /api/orders and reopened order detail: `form_details` must match, fees must not silently replace actual execution fees.
6. Sign in as accounting maker. Journal effective date beyond selected period end: server422. Reversal before/equal effective date: blocked. Complete a valid journal; verify GET journals and reopen detail; independent checker can see all captured fields. Confirm no reversal job or automatic posting is created.
7. Submit onboarding through all four steps. Attempt forward navigation with missing required fields: blocked. Enter invalid owner percentages or a total above100: blocked. PEP Yes/Unsure without details: blocked. Review shows the full captured record; submit once. Compliance detail must contain the extension in decrypted sensitive data. Investor/unrelated users must not access it.
8. Test direct API requests with unknown keys, negative/non-finite values and overlong strings: expected422. Verify existing legacy integration payload without extension remains compatible.
9. Test at1440×900,1366×768 and390×844, keyboard-only and200% zoom. Expected readable labels, visible required prompts, scrolling form body and reachable actions. Browser execution remains outstanding here.

## Validation status

Pure form-rule tests and source/script checks were run locally; see FORM_TEST_RESULTS.txt. Browser rendering, PostgreSQL migration and HTTP persistence tests require the staging environment and have not been reported as passed. Earlier release limitations still apply. Sensitive data must be captured in the deployed encrypted workflow, not the standalone preview.
