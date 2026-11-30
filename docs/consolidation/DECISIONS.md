# Client decisions (recorded 28 November 2026)

Answers to the decisions in [E_FINAL_VERSION_BLUEPRINT.md](E_FINAL_VERSION_BLUEPRINT.md) section 12, given by the client after reviewing documents A to E. These replace the recommendations. Implementation is approved to start with Wave 1 of [D_IMPLEMENTATION_ROADMAP.md](D_IMPLEMENTATION_ROADMAP.md).

| ID | Decision | Ruling |
|---|---|---|
| D-UI-1 | Navigation | **Keep the workspace grouping, driven by the logged-in role.** The sidebar shows only the workspaces (and their pages) the signed-in role may use. The "All workspaces N available" button is **removed**; the links that were inside it are shown **directly in the sidebar**. |
| D-UI-2 | Sidebar and portal style | **White sidebar for now** (staff app and portals). |
| D-UI-3 | Currency | **USD is the default; the user can switch** the display currency (USD, ZWG, ZAR) from the top bar. Rates come from the existing presentation-FX setting. Valuations stay in each record's own currency. |
| D-UI-4 | Sidebar default | **Expanded**. |
| C1 | Dealer fee | **A setting** (Settings page), not a constant. Default 0.65% (the value on the reference order ticket). ADV thresholds become settings as well. |
| C11 | Administrator approval | **No approval authority by default.** A **working, simple permission matrix** (roles by module by action: view, create/edit, approve) controls it; roles can be created, edited and removed. |
| Scope | NAV, accounting, financing, construction, research, model governance, regulatory, data fabric, copilot | **Yes, all are in scope.** Order follows document D. |
| NFR | p95, load, RTO/RPO targets | **Not decided.** Use V1's draft figures as editable settings, flagged unapproved. |
| Providers | KYC, OCR, bank, broker, email, regulator, price feed | **Dummy, configurable adapters for now** (clearly labelled as simulated). |
| SD-01..15 | V1's open ambiguities | **Not yet answered.** Defaults are noted wherever one is needed. |
| PDFs | Extra documents for V1/V2/V3 | **Pending.** Delta pass when they arrive. |

## Reference screens supplied by the client (clone exactly)

The client attached screenshots of the V1 app (live site) that the final app must reproduce **as they are**. They are saved in [`../reference/ui/`](../reference/ui/):

| Screens | Files |
|---|---|
| **Create portfolio**: 5-step modal (Identity, Mandate, Risk & dealing, Operations, Governance) with the Activation readiness panel | `portfolio-create-1-identity.png` to `portfolio-create-5-governance.png` |
| **New order**: controlled OMS instruction modal (security analysis, trade instruction, dealing account, pre-trade checks) | `order-modal-1-top.png`, `order-modal-2-scrolled.png` |
| **Onboarding & KYC**: case queue, readiness rings, six tabs, decision brief, timeline, evidence with in-place preview | `onboarding-kyc-1-profile.png`, `onboarding-kyc-2-evidence.png` |
| **Cash & Ledgers**: available-cash proof, double-entry ledger, reservations (reference for the Cash module) | `cash-ledgers.png` |

Also visible in these captures and to be reproduced: the sidebar groups (Investment workspace; Control & operations) with count badges, the top bar (search, Focus, market status with CAT clock, notifications, "Viewing as" role, user chip) and the 14 px card style already used in the app.
