# V2 UAT Addendum — Plain-Language Tests

Use this addendum with the comprehensive UAT pack in `docs/uat/`.

## V2-01 — Main application is not blank

**Do this:** Open the main Nexus URL.

**You should see:** A Matanho Nexus sign-in page with Email, Password and MFA fields. The browser should not show a blank white page.

**Fail if:** the page is empty, `styles.css`/`app.js` returns 404, or the browser console records a startup exception.

## V2-02 — Role menus change with authority

**Do this:** Sign in as the Analyst, then as Operations, then as System Administrator.

**You should see:** Analyst can use Research but not RBAC; Operations can use Reconciliations but not system security; Administrator can use Access Control.

**Also check:** changing a custom role permission in Access Control changes API access after the user signs in/reloads. A hidden menu alone is not enough to pass.

## V2-03 — Maker cannot approve own order

**Do this:** As Portfolio Manager, create and submit an order. Attempt to approve it as the same user. Then sign in as an authorised independent Investment Director and approve it.

**You should see:** self-approval blocked; independent approval succeeds; audit trail records both controlled events.

## V2-04 — Research covers ZSE and VFEX

**Do this:** Sign in as Analyst. Open Research. Search one ZSE ticker and one VFEX ticker. Filter by each exchange.

**You should see:** instrument identity, exchange, currency, sector, governed price source/date and research-source area. The source chips include African Financials, African Markets, Financial Gazette Zimbabwe and Company IR.

## V2-05 — Research universe sync does not create fake prices

**Do this:** Use `Sync ZSE/VFEX universe` in an environment that can reach African Financials.

**You should see:** discovered securities may be added to the instrument master. Newly discovered securities without a licensed price source show no authoritative price rather than a synthetic value.

## V2-06 — SECZim-aligned template register

**Do this:** Open Documents & Templates → Templates.

**You should see:** Client Portfolio Report, Investment Management Mandate, Research Report, Best Execution & Allocation Record, Three-Party Reconciliation Certificate, Quarterly Compliance Report, Annual Accounts & Trust Account Submission Pack, and Advertising & Performance Approval Checklist.

**Check:** each template shows regulatory/control basis and required release controls.

## V2-07 — Client report period control

**Do this:** Attempt to create a client report covering more than 93 days. Then create one for an allowed period.

**You should see:** longer period blocked; allowed report draft created with composition, cash, aggregate value, transactions/benefits/expenses fields and source lineage.

## V2-08 — Three-party record provenance

**Do this:** Fill one order. From the Broker Portal/API send the broker record. From the Custodian Portal/API independently send the custodian record. Open the reconciliation run.

**You should see:** three columns — Asset Manager/IBOR, Broker evidence, Custodian evidence — with source, external reference and evidence fingerprint.

## V2-09 — Missing counterparty record is a break

**Do this:** Repeat V2-08 but omit the custodian submission.

**You should see:** the trade is a break, not a match. The UI clearly says the custodian record is missing.

## V2-10 — Wrong business date cannot match

**Do this:** submit a broker/custodian record with yesterday's trade date and run today's reconciliation.

**You should see:** yesterday's record does not become today's match candidate.

## V2-11 — Nine-field mismatch detection

Change one field at a time: ticker, side, trade date, settlement date, quantity, price, execution reference, gross amount, fees.

**You should see:** the changed field appears in the difference evidence and prevents an exact three-way match.

## V2-12 — Independent reconciliation sign-off

**Do this:** Run reconciliation as Operations Maker. Attempt daily sign-off as the same user. Sign off as the independent Operations Checker.

**You should see:** maker sign-off blocked; checker succeeds only when open breaks are cleared.

## V2-13 — Investor is client-scoped

**Do this:** Sign into the Investor Portal using one client's investor user. Attempt institution-wide Portfolio API access or change a client ID manually.

**You should see:** institution-wide access denied; only the assigned client's commitments, reports and documents are returned.

## V2-14 — LP dashboard is useful on desktop/mobile

**You should see:** total visible NAV, commitment, unfunded, distributions, TVPI/DPI, IRR, portfolio-exposure doughnut, next capital-call attention, liquidity and approved report count. At 390px the document should not scroll horizontally.

## V2-15 — Integration secrets cannot be stored raw

**Do this:** as Administrator, attempt to create an integration with `api_key: plaintext-secret` in configuration.

**You should see:** request rejected. Repeat with a value such as `secret://broker/prod/api-key`; the controlled connection record may be saved.

## V2-16 — Private network SSRF test is blocked

Attempt an integration test to `https://127.0.0.1`, `https://localhost` or a private RFC1918 address.

**You should see:** the server refuses the target and does not make the network request.

## V2-17 — Audit chain

**Do this:** complete an order approval, reconciliation sign-off, journal approval and report approval; open Audit.

**You should see:** actor, action, resource, request ID and hash for each event; Audit chain verification returns Valid.
