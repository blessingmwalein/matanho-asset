# Phase 3 test flows (click-through)

Logins and the shared demo password are in `DEMO_CREDENTIALS.md`. Start the app with `npm run dev` (API on 4000, web on 3000); the database already holds the Phase 3 tables and seed data.
Use a **private window per user** (or sign out between steps) so you can see each role's view. Pages take a few seconds locally because every database query crosses the internet to Neon.

**Who can do what (default roles)**

| Account | Role | Phase 3 abilities |
|---|---|---|
| `admin@matanho.example` | Administrator | everything (so it is the account that shows the **self-approval blocks**) |
| `am@matanho.example` | Asset Manager | author limits, create + fill orders, save stress runs, prepare performance locks, manage private markets, service desk, report schedules |
| `compliance@matanho.example` | Compliance | **approve** limits, orders, performance locks and reports; manage compliance cases |
| `ops@matanho.example` | Operations | import prices, fill orders, manage tasks / settlements / corporate actions, service desk |
| `readonly@matanho.example` | Read-only | read registers |
| `investments@horizon.example`, `treasury@cedar.example` | Investors | portal: requests and signatures (their own only) |

A rule of thumb: **whoever prepares cannot approve**. Try the approval step as the same user first (you should see "Independent approval required…"), then as the checker.

## 1. Limits (maker-checker)
1. **am**: Risk & Compliance → **Limit register** → open *Single issuer* → **Revise** → change the threshold → **Submit for approval**.
2. **am** (or admin) tries **Approve**: blocked (am has no approval right; admin gets the independence message).
3. **compliance**: Limit register → *Pending approval* → **Approve**. The old version retires and the new one becomes Active; the dashboard headroom and Risk limit book now use it.
4. There is also a seeded draft (*Private credit ceiling*) waiting for approval: approve or **Return** it with a reason.
5. Pre-trade effect: see flow 4.

## 2. Settings
**admin**: Admin → **Settings**. Change the session length, a presentation FX rate, market hours, the maker-checker switches (reports, onboarding, limits, orders, performance lock), liquidity scenarios, SLA hours and settlement lag. Every change is audited (Admin → Audit). Turn **Order approval** off and an order inside all limits is approved automatically; turn it back on afterwards.

## 3. Market data
**ops**: Operations → **Market data**. Prices are synthetic and about a week old, so they show as stale. **Import prices**: download the CSV template, change one close, run **Dry run** (see accepted / rejected rows with line numbers), then import. **Revalue holdings** shows a dry-run delta before you confirm. Importing a price that crosses an alert fires a notification (set alerts on the Orders page).

## 4. Orders (the longest flow)
1. **am**: Orders & Execution → **New order**: pick a portfolio and security, side, quantity. The **pre-trade limit panel** shows which limits the trade would trigger (try a very large size: approval is required or the trade is blocked, and a buy bigger than the portfolio's cash says the fill would be rejected).
2. **Submit**. Inside limits and with the switch on, it goes to *Pending approval*.
3. **admin**: Approvals tab → **Approve** your own submitted order (use an order admin created) → blocked with "Independent approval required".
4. **compliance**: Approvals tab → **Approve** (or **Reject** with a reason).
5. **am** or **ops**: open the approved order → **Record fill** (partial first, then the rest). A real trade is posted: holdings, cash and NAV move, a settlement appears in Operations → Settlements, and the order shows its fills and audit timeline.
6. **Cancel** an order that is still open. There is no broker connection: fills are entered by hand.

## 5. Risk
Risk & Compliance: the **one-day VaR / expected shortfall** come from stored price history (change prices in flow 3 and they move). **Scenario Lab**: set shocks, **Run and store** (am or admin) and **Save as shared scenario**; stored runs and shared scenarios appear for the team.

## 6. Liquidity and private markets
**am** (or admin): Private Markets → **+ New investment** (type, commitment, pacing profile; the call schedule preview is computed). Open **forecast items** to edit expected calls and distributions, and **Funding plan** to edit cash, T-bill, committed-line and reserved amounts. The **30-day cover** is one number everywhere: change a funding source and watch it change on the limit book, dashboard, Risk and Private Markets (the liquidity limit floor is 1.25×). The "house account" investor holds these vehicles and is not shown in client registers.

## 7. Performance and the official-return lock
1. Performance page: pick a portfolio and period; the return, benchmark, bridge, Brinson table and **governance checks** are computed. Assign a benchmark per portfolio, or import index levels (CSV, dry run first) under Benchmarks.
2. **am**: **Lock official return** for a period that ends on a valuation date (for example *Income Mandate*: a lock for September to October already exists, so choose another window such as August to September). Failing checks block locking: *Balanced Growth* has open reconciliation exceptions, so locking it is refused until **ops** resolves them in Reconciliation.
3. **admin** preparing then approving the same lock is refused; **compliance** approves and the lock becomes the *official* return.

## 8. Operations, settlements, corporate actions, cases
- **ops**: Operations → **Tasks**: generated tasks (open reconciliation items, payable dividend, calls due, draft statements) appear on their own; **+ Operations task** adds a manual one with a dependency. A task cannot be completed before the task it depends on.
- **Settlements**: every completed trade creates one (T+3 business days for equities by default, set in Settings). **Instruct → Settle**, or **Fail** with a reason (a failure raises a task).
- **Corporate actions**: *DLTA.ZW dividend* is **payable today**. **Process** posts a real DIVIDEND cash transaction to each entitled portfolio (entitlements were computed from holdings when the action was created): do this on purpose. The other seeded actions are future or tracked only.
- **compliance**: Risk & Compliance → **Cases**. A case for the *Income Mandate* single-issuer breach opened itself; open a manual case, escalate, and **Close** with a resolution. Cases close themselves when the limit breach clears.

## 9. Service desk and signatures
1. **investments@horizon.example**: portal → **Contact IR** (or *Requests*) → send a request. You see only Horizon's requests; Cedar's are invisible (try `treasury@cedar.example` in another window).
2. **am** or **ops**: Service desk → **Requests**: open it, reply (the client sees it) and add an **internal note** (the client never sees it); change status, priority and owner. The SLA badge counts down from the priority's hours (Settings).
3. **investor**: replies in the portal thread.
4. **Signatures**: **am** creates a signature request for an investor; the investor signs by typing their registered name (a mismatch is refused) or declines with a reason. This is a typed-name acknowledgement, not a certified e-signature.

## 10. Report schedules
**am** (or admin): Reports & BI → **Scheduled reports**: two seeded schedules exist (a monthly BGF-001 statement and a quarterly holdings export; neither is due yet). Create one, then **Run now**: a **DRAFT** statement or CSV document appears (open it from the run history). A statement draft still needs a different user with the approval right (**compliance**) before it can be published to the investor. The in-process timer checks every five minutes; set `SCHEDULER_ENABLED=false` to switch it off.

## Cleanup you may want
Earlier verification runs left a few clearly-labelled test rows (locks PL-001 to PL-003, service requests SR-0007 to SR-0009 and signatures SIG-0006 to SIG-0008 marked "[D2 smoke]", test orders ORD-000009 to ORD-000020, a draft statement DOC-000075, two zero-net trades tagged LEAD-SMOKE). They are harmless; `npm run db:reset-demo` rebuilds a clean demo database (it wipes everything except the audit log).
