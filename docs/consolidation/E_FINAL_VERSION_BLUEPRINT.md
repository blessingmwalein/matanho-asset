# E. Final version blueprint

**Status: proposal for approval. No code has been changed.** This is the target state of the single consolidated app. It is built on the current Next.js + NestJS base, keeps V1's UI and UAT scope, and adds the V2/V3 capabilities that documents B and C marked "retain". Items that depend on a client decision are marked **[Decision]**; items beyond the original MVP scope are marked **[Scope?]**. Anything I added that is not in V1, V2 or V3 is marked *additional recommendation*.

## 1. Product statement and principles

One institutional asset-management platform for Matanho: staff operate the full lifecycle (onboard, fund, trade, settle, value, account, report, reconcile, audit), and four external audiences (applicant, investor, custodian, portfolio company) use controlled portals. The target is **all 28 V1 modules working end to end, with the 18 V1 journeys passing**.

1. **V1 is the specification for screens and behaviour.** V1's screens are the visual reference; V1's UAT is the acceptance baseline. We do not invent a new design.
2. **One source of truth per fact.** A trade, a cash movement, a price and a NAV each exist once and every screen reads the same record (closes document C conflict C14).
3. **Nothing is final without an independent second person.** Approvals bind to authenticated user IDs; no self-approval; the administrator has no implicit approval authority **[Decision: C11]**.
4. **Controls run in the service, not in the screen.** Every rule is enforced by the API (deny by default), and the UI only reflects it.
5. **Evidence by default.** Every business event is hash-chained in the audit trail; every calculation stores its inputs and result.
6. **Honest failure.** If a provider or store is unavailable the user sees that, not a silent success.

## 2. Architecture

| Layer | Final choice | Source |
|---|---|---|
| Web | Next.js 15 App Router, Tailwind 4, the existing `components/os/*` kit; V1 tokens | Current app |
| API | NestJS 11, Zod validation from `packages/shared`, deny-by-default `@Perms` guard | Current app |
| Data | PostgreSQL (Neon today) through Prisma; migrations in `apps/api/prisma/migrations` | Current app |
| Audit | Append-only table (DB trigger) **plus hash chain and verify endpoint** | Current + V3 |
| Calculations | Pure, versioned engine services that store inputs, result and hash; independent review on release | V3 pattern, current services |
| Jobs | Existing scheduler and idempotent integration jobs; one runner for imports, schedules, retries | Current + V3 pattern |
| Providers | Interfaces with a manual or file adapter by default; real provider adapters plug in later **[Decision]** | Current price-provider pattern |
| Deploy | The existing Vercel/Render/VPS options and `scripts/vps-build.sh`; PostgreSQL CI and a preflight script | Current + V3 |

Not adopted: V3's FastAPI backend, its vanilla-JS frontend, its dark expanded sidebar, V1's layered CSS/JS overrides.

## 3. Modules and screens

The 28 V1 modules, mapped to final routes. **Build state** is from document A and the matrix (Present / Extend / New). Routes are under the existing internal area.

| # | V1 module | Final route | Function source | Build state | V1 screenshot ref |
|---|---|---|---|---|---|
| 1 | Command Centre | `/internal/dashboard` | Current (fix KPI truncation) | Present | 01 |
| 2 | Whole Portfolio | `/internal/portfolios` (+ holdings, activity) | Current | Present | 02 |
| 3 | Private Markets | `/internal/private-markets` | Current + metric engine and valuations | Extend | 03 |
| 4 | Portfolio Construction | `/internal/construction` | V3 optimiser **[Scope?]** | New | 18 |
| 5 | Order Management | `/internal/orders` | Current + fees, reservations, routing | Extend | 04 |
| 6 | Research & IC | `/internal/research` | V3 research model **[Scope?]** | New | 18 |
| 7 | Risk & Compliance | `/internal/risk` | Current limit book and stress | Present | 05 |
| 8 | Performance & Attribution | `/internal/performance` | Current engine, fed by NAV | Present | 06 |
| 9 | Clients & Accounts | `/internal/investors` + cash accounts | Current + cash-account registry | Extend | 16 |
| 10 | Investor Services | `/internal/service` | Current | Present | 10 |
| 11 | Onboarding & KYC | `/internal/onboarding` | Current + fundable-client conversion | Extend | 07 |
| 12 | Reports & BI | `/internal/reports` | Current + income reports, outbox, BI view | Extend | 09 |
| 13 | Document Vault | `/internal/documents` | Current + version-bound approval | Extend | 17 |
| 14 | IBOR & Positions | `/internal/holdings` | Current + position-360 drawer | Extend | none |
| 15 | Collateral & Financing | `/internal/financing` | New **[Scope?]** | New | 18 |
| 16 | Cash & Ledgers | `/internal/cash` | New double-entry ledger | New | 18 |
| 17 | Operations Control | `/internal/operations` | Current | Present | 14 |
| 18 | Reconciliations | `/internal/operations/reconciliation` | Current + V3 three-way, family tabs | Extend | 08 |
| 19 | Corporate Actions | `/internal/operations/corporate-actions` | Current + withholding, elections, splits | Extend | none |
| 20 | NAV & Valuation | `/internal/nav` | New (V3 engines, V1 screen) | New | 18 |
| 21 | Accounting & Close | `/internal/accounting` | New (V3 logic, V1 look) | New | 15 |
| 22 | Regulatory Reporting | `/internal/regulatory` | V3 SECZim templates **[Scope?]** | New | 18 |
| 23 | Data Fabric & Studio | `/internal/data` | Current market-data + connectors, checkpoints, lineage | Extend | none |
| 24 | Model Governance | `/internal/models` | New **[Scope?]** | New | 18 |
| 25 | Investment Copilot | `/internal/copilot` | Shell only, if the client wants it **[Decision]** | New | 18 |
| 26 | RBAC & Controls | `/internal/admin/roles` | Current, expanded | Extend | 11 |
| 27 | Settings | `/internal/admin/settings` | Current governance settings plus V1 sections | Extend | 12 |
| 28 | Audit Trail | `/internal/admin/audit` | Current plus before/after, reason, export, verify | Extend | 13 |

Count: 6 present, 13 to extend, 9 new. ("Build state" is the work still needed; document A's Match/Reduced/Absent, 13/6/9, describes visual coverage only, so a screen can "Match" visually and still need new function.) Current-app screens with no V1 equivalent are kept: limit book, liquidity cover, service desk, saved views, price alerts, report schedules, compliance cases.

**Navigation [Decision D-UI-1].** Two options, both reuse the same pages: **(a)** V1's flat 28-item sidebar in three groups, collapsed to a 72 px white rail by default [D-UI-4]; **(b)** keep our workspace grouping with tabs. Recommendation: **(a)**, because V1 is the specified UI and the new modules add nine items that would crowd our workspaces. Badges come from the real counts endpoint, not hard-coded numbers.

## 4. Portals and public pages

| Audience | Final route | Notes |
|---|---|---|
| Applicant | `/apply` (public) | V1's 8-step application, document upload, OCR **[Decision: provider]**, triage; evidence-request notice to the applicant |
| Investor | `/portal` | Holdings, performance and statements read the **released NAV**; capital calls; documents; service requests; signatures; withdrawal request with maker-checker on the staff side |
| Custodian | `/custodian` | Day-end and intraday submissions; submissions feed reconciliation; corrections after a break |
| Portfolio company | `/company` | Reporting pack, questions, evidence; feeds valuation and the LP report |

Portal style follows **[Decision D-UI-2]** (V59 dark rail vs V53 white sidebar). Recommendation: the V53 white-sidebar look, which matches V1's staff app and our current portals.

## 5. Roles and permissions

**Default roles** (V1 vocabulary): Administrator (no approval authority), Client Services, Compliance Checker, Portfolio Manager, Dealer / Order Maker, Order Checker, Operations Maker, Operations Checker, Fund Accountant Maker, Accounting Checker, NAV Checker, Report Preparer, Report Checker, Model Developer, Independent Validator, Integration Administrator, Read-only Auditor, plus Treasury/Cash Checker and Research/IC member where journeys J09 and J12 need them. External: Applicant, Investor, Custodian, Portfolio Company user.

**Rules.**
- Roles are data: custom roles can be created, with a permission matrix and a role-change approval.
- Every approval permission is separate from its maker permission; a user holding both for the same object cannot approve their own item (enforced in the service and shown in the SoD scan).
- Approvals store the authenticated user ID, role at the time, UTC time and reason; a typed "checker name" is never accepted.
- MFA (TOTP) for staff, lockout after repeated failures, revocable sessions, CSRF protection on browser calls (V3, retained).
- Auditor is read-only everywhere and can export evidence.
- Seeded demo users exist only outside production **[document C defect D7]**.

**[Decision C11]** If the client keeps V3's "administrator may approve", the SoD scan must stay red for the seeded administrator; the recommendation is to remove approvals from ADMIN.

## 6. Data model additions

Existing models (64, see the Prisma schema) are kept. Additions, by module; names are indicative:

| Module | New entities |
|---|---|
| Roles | `RolePermission` matrix as data, `RoleChangeRequest`, `MfaSecret`, `Session` (revocable) |
| Orders | `OrderFee`, `CashReservation`, `OrderRoute`, `OrderAck`, `OrderVersion`, `ExecutionImport` (mapping, staging) |
| Cash | `CashAccount`, `LedgerEntry` (double entry, per account and currency), `FundingReference`, `BankStatementLine`, `Withdrawal`, `BeneficiaryVerification` |
| NAV | `NavRun` (frozen inputs), `NavRelease`, `UnitRegister`, `FeePolicy`, `Accrual`, `PriceOverride` |
| Accounting | `Journal`, `JournalLine`, `Period`, `PeriodLock`, `TrialBalanceSnapshot`, `CloseChecklist` |
| Reconciliation | `ReconciliationRule` (tolerance, version), `ReconciliationRun`, `SignOff`, `BrokerLeg`, `CounterpartyKey`, `ImportFile` |
| Onboarding | `MandateLink`, `FundableClientConversion`, `ScreeningResult`, `BankInstruction` |
| Reports | `OutboxMessage` (Queued/Sent/Delivered/Bounced, retries), `ReportRecipient`, `ReportVersionApproval`, `ShareLink` |
| Private markets | `CapitalEvent`, `ValuationRecord`, metric snapshot (DPI/RVPI/TVPI) |
| Corporate actions | `Withholding`, `Election`, `Split` |
| Financing, Construction, Research, Models, Regulatory **[Scope?]** | `Facility`, `MarginCall`, `TargetSet`, `ResearchCase`, `CommitteeDecision`, `ModelVersion`, `ValidationRecord`, `Obligation`, `Filing` |
| Audit | `prevHash`/`hash` columns and `verify` endpoint on `AuditEvent` |

Every new table gets a migration, audit hooks and Zod schemas in `packages/shared`.

## 7. Core workflows

**Approval workflows** (maker, independent checker, state machine, audit): order; reconciliation resolution and daily sign-off; journal; NAV release and price override; report publication (bound to the version); KYC activation; bank-instruction change and withdrawal; limit and facility change; model validation; regulatory filing; role change; performance official-return lock. Rules per workflow are in document B section 5.

**The ten connections that make the journeys run** (document C section 2), in the order they are built:
1. roles for the hand-offs; 2. fill and price to an official NAV; 3. accounting ledger and lock; 4. report chain with delivery evidence; 5. bank and cash events to a cash ledger; 6. source ingestion to reconciliation; 7. reconciliation closure; 8. order lifecycle controls; 9. onboarding to a fundable client; 10. research, construction and model approval into orders and limits.

**Target journeys.** J01 to J18 as listed in document B section 6, with the per-step breaks in `JOURNEY_TRACE.md`. A journey is "done" only when its steps run by the named roles with the golden numbers from document B section 4.

## 8. Cross-cutting rules

- **Time:** Africa/Harare (CAT) display and day boundaries everywhere; UTC storage; ZSE hours 09:00-15:00.
- **Currency:** each amount carries its currency; ZWG and USD are never summed **[Decision D-UI-3 for display]**.
- **Idempotency:** mutating endpoints take a key bound to the payload, with expiry.
- **Audit:** same-transaction write, hash chain, actor, role, before/after, reason; denials logged, anonymous 401s not.
- **Concurrency:** optimistic version tokens on shared edits.
- **Rounding and fees:** one rounding rule and a configurable fee schedule **[Decision C1: 0.25% vs 0.65%]**.
- **Numbers:** every figure on screen traces to a stored record; no random or placeholder values in production.
- **Production guard:** demo seed, demo logins and default passwords disabled; fail start if unsafe.

## 9. UI rules

- Reuse `components/os/*` (shell, cards, tables, drawers, tabs); add components only where V1 has one we lack (position-360 drawer, ticket, close checklist, NAV bridge).
- V1 tokens: canvas `#f6f8fb`, white cards with 14 px radius, blue `#3158e8`, 11 px labels at a 14 px root. Decide whether to keep our 12 px root **[Decision]**.
- Sidebar: V1's grouping and icons; white 72 px collapsed rail by default.
- KPI tiles must never truncate; hydration mismatches fixed.
- Accessibility: keyboard and focus, errors not shown by colour alone, chart data tables, five viewports, 200% zoom (V1 NFR cases).
- No layered overrides: one stylesheet per concern, no `!important` fixes.

## 10. Provider integrations **[Decision]**

KYC/sanctions screening, OCR, bank statements, broker (FIX/REST), custodian (SFTP/API), email, regulator channel, licensed price feed. Each sits behind an interface with a manual or file adapter first, so the system works and can be accepted before a vendor is chosen. Cases that need a live provider remain **Unverifiable** until then.

## 11. Acceptance gates

Taken from V1's workbook (`Release_Gates`), unchanged:

| Gate | Stage | Rule |
|---|---|---|
| G01 | Entry | Frozen release identity matches (URL, commit, archive hash, manifest) |
| G02 | Entry | Approved scope and baseline reconciled; absent features recorded |
| G03 | Entry | Safe, isolated test environment; reset and backup approved |
| G04 | Entry | Distinct maker, checker, investor and custodian identities; permission matrix signed |
| G05 | Entry | Fixtures, fees, rounding, settlement rules and calculations approved |
| G06 | Entry | Integrated dependencies available (storage, outbox, scheduler, sandboxes) |
| G07 | Entry | Concurrency, response targets, RTO/RPO, monitoring and recovery plan recorded |
| G08 | Exit | 100% of in-scope P0/P1 cases pass with evidence; no unrun mandatory journey |
| G09 | Exit | At least 95% of in-scope cases pass; remaining deviations approved |
| G10 | Exit | No open S1/S2 defects; fixes independently retested |
| G11 | Exit | Golden ledger/NAV/cash match; sources and approvals reproducible |
| G12 | Exit | No unauthorised access, self-approval, client leakage or locked-period change |
| G13 | Exit | Backup restore, recovery, rollback, monitoring and runbooks accepted |
| G14 | Exit | Named signatories approve the exact candidate and scope |

**Where we stand today:** G01, G03 and G04 can be satisfied once roles exist; G05 needs the client's fee and rounding rulings; G07 and G13 need the client's targets; G08 to G12 cannot pass until the roadmap phases deliver (document D, Phase 5).

## 12. Decisions needed from the client

| ID | Decision | Recommendation |
|---|---|---|
| D-UI-1 | Flat 28-item sidebar or our workspaces | Flat 28 (V1) |
| D-UI-2 | Portal style V59 dark or V53 white | V53 white |
| D-UI-3 | ZSE prices in ZWG (V1) or USD (ours) | Show instrument currency, never sum |
| D-UI-4 | Sidebar collapsed or expanded by default | Collapsed (V1) |
| C1 | Dealer fee 0.25% or 0.65%; ADV 12/15/25% | Client states the schedule; make it a setting |
| C11 | May the administrator approve | No |
| Scope | NAV, accounting, financing, regulatory, model governance, AI: all required for the first release | Confirm; NAV and accounting are required for 8 and 7 journeys |
| NFR | Real p95, ingest and concurrency targets; RTO/RPO | Client supplies numbers |
| Providers | KYC, OCR, bank, broker, email, regulator, price feed | Client chooses; manual adapters meanwhile |
| SD-01..15 | V1's open ambiguities | Client answers |
| PDFs | Documents the client will add to V1/V2/V3 | Delta pass on arrival |

## 13. What happens next

1. You review documents A to E, the matrix and the journey trace.
2. You rule on the decisions in section 12 (the first five unblock Wave 1).
3. On your approval, implementation starts with Wave 1 of document D (critical fixes, role model, UI decisions), then proceeds wave by wave. Each wave ends with a re-run of the coverage matrix.
