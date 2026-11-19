# Phase 3 · Wave A: limits, settings, saved items

Status: **API done and smoke-tested** (23/23 status checks incl. a self-approval 403). The remaining Wave A work is (1) swapping the
hard-coded policy constants in `modules/insights` for the real services and (2) the web integration. Both are described here.
Standing rule: **no tests**: only `tsc --noEmit` (api + web), `next build`, and boot / status-code checks.

## Contract (already implemented)

All routes need a Bearer token (the web app proxies `/api/*` → API and adds it from the httpOnly cookie).

### Settings (`modules/settings`, global `SettingsService`)
| Route | Perm | Notes |
|---|---|---|
| `GET /settings/public` | any signed-in user | `{ 'fx.presentation': {USD:1,ZWG:..}, 'market.hours': {...} }` for the shell |
| `GET /settings` | `admin.settings` | a bare array `[{ key, label, description, value, defaults, updatedAt, updatedBy }]` (not wrapped in `{ data }`) |
| `PUT /settings/:key` body `{ value }` | `admin.settings` | zod-validated per key (400 + field errors), audited `SETTING_CHANGED` with before/after |

Keys and schemas live in `packages/shared/src/schemas/settings.ts` (`SETTING_DEFINITIONS`): `fx.presentation`, `market.hours`,
`security.sessionMinutes`, `policy.makerChecker` (`reports|onboarding|limits|orders|performanceLock`), `risk.params`.
Server code reads them with `settings.get('<key>')` (typed, 30 s cache, falls back to defaults) and `settings.makerChecker(area)`.

**Enforced today:** `reports` (document approve), `onboarding` (reviewer ≠ approver, default OFF), `limits` (approver ≠ author/submitter),
`security.sessionMinutes` (new sign-ins). `orders` is enforced from Wave B (orders module). `performanceLock` becomes enforced in Wave C, so the UI must NOT claim that one is enforced yet.

### Limits (`modules/limits`, global `LimitEngine` + `LimitsService`)
- `GET /limits?status=&scope=&portfolioId=` → `{ data: Limit[] }` (`limits.read`). `Limit` = `{ id, ref, name, scope, portfolioId, portfolioName, metric, metricLabel, assetClass, unit, threshold, warnFraction, action, status, version, supersedesId, effectiveFrom, note, createdBy, submittedBy, submittedAt, approvedBy, approvedAt, retiredAt }`.
- `GET /limits/evaluate?portfolioId=` → `{ asOf, rows: LimitEvaluation[], byLimit: (LimitEvaluation & { portfolios, rows })[], summary: { breaches, amber, within, limits } }`.
  `rows` = every (limit × portfolio) pair; `byLimit` = one headline per limit: the **worst portfolio** plus `portfolios` (how many were measured). House limits are measured per portfolio.
  The liquidity-cover metric is book-wide.
- `POST /limits/pre-trade` `{ portfolioId, securityId, side, quantity, price }` → `{ outcome: 'ok'|'warn'|'approval'|'block', blocked, requiresApproval, checks[], messages[] }` (used by Orders in Wave B).
- Lifecycle (`limits.manage` to author, `limits.approve` to decide): `POST /limits` (draft), `PATCH /limits/:id` (DRAFT only),
  `POST /limits/:id/revise` (new DRAFT version of an ACTIVE limit; active stays in force), `POST :id/submit`, `POST :id/approve {note?}`
  (**403 if approver = author or submitter** while `policy.makerChecker.limits` is on; retires the version it replaces),
  `POST :id/reject {reason}` (back to DRAFT), `POST :id/retire {reason}`, `DELETE :id` (DRAFT only).
- Statuses `DRAFT → PENDING_APPROVAL → ACTIVE → RETIRED`. Actions: `WARN`, `APPROVAL` (needs a checker before trading), `BLOCK`.
- State rule: `within` / `amber` (current ≥ warnFraction × threshold) / `breach`. A portfolio limit overrides the house limit for the same (metric, asset class).
- Seed: 5 house limits ACTIVE (single issuer 10 %, equities 65 %, USD 90 %, illiquid 25 %, 30-day liquidity cover ≥ 1.25×), ARF-001 override 12 %, and one PENDING_APPROVAL draft (private-credit ceiling 10 %). The thresholds are calibrated to the demo book so the Risk page shows a realistic mix (one genuine breach, a few amber).
- **Measurement scope:** house limits are measured **per portfolio**, except two firm-wide metrics evaluated once for the whole book (portfolio = null in the rows): the liquidity-cover floor, and the **illiquid ceiling, which includes private-fund NAV held through commitments** (that NAV sits with investors, not in a portfolio). A portfolio-scoped ILLIQUID limit would still be per portfolio (holdings only).

### Saved items & price alerts (`modules/saved-items`, permission `dashboard.view` / `orders.read`)
- `GET /saved-items?kind=VIEW|SCENARIO&scope=` → `{ data: [{ id, kind, scope, name, payload, updatedAt }] }` (own items only).
- `POST /saved-items` `{ kind, scope, name, payload }` → upsert by (kind, scope, name). `DELETE /saved-items/:id`.
- `GET /price-alerts` → `{ data: [{ id, securityId, ticker, securityName, currency, lastPrice, direction: 'ABOVE'|'BELOW', price, status: 'ACTIVE'|'TRIGGERED', note, triggeredAt, triggeredPrice, createdAt }] }`
  (listing fires any ACTIVE alert whose condition is already met and raises a `PRICE_ALERT` notification).
- `POST /price-alerts` `{ securityId, direction, price, note? }`; `DELETE /price-alerts/:id` (cancels).

Shared zod schemas and enums: `packages/shared/src/schemas/limits.ts`, `enums.ts` (`LIMIT_*`, `SAVED_ITEM_KINDS`, `ALERT_*`).

## Work package 1: backend swaps (`apps/api/src/modules/insights/**`, `investor-portal`)
Keep every **response shape stable** so the web components keep working. A block is un-flagged simply by removing its `indicative(...)` wrapper (the UI then drops the "Indicative" tag).

| File | Swap |
|---|---|
| `dashboard.service.ts` | Headroom block (≈ L250-254, L310) → `LimitEngine.evaluate()` `byLimit` (use the real thresholds, the real state, and `driver`); un-flag it. "Needs attention" detail text uses the real limit. Liquidity floor comes from the active `LIQUIDITY_COVER_MIN` limit (cover value stays indicative until Wave C). |
| `portfolio-metrics.ts` + `portfolios.service.ts` | Portfolio risk status / open breaches come from the evaluated limit rows for that portfolio, not `POLICY_LIMITS`. The `policy` block (≈ L52) becomes real (no `indicative`). |
| `risk.service.ts` | `limitBook` (≈ L229-232, L481): thresholds, actions, current, headroom, state, status come from `LimitEngine` / `LimitsService` (ref, version, status). The stress-impact column stays sample until Wave B (keep that one value flagged). `policy` block (≈ L420) real: active-limit count, latest effective date. Early warnings use real states. Include `PENDING_APPROVAL` drafts in the limit book payload so the UI can show them. |
| `private-markets.service.ts` | `POLICY_LIMITS.minLiquidityCover` → the active liquidity-cover limit. |
| `access.service.ts` | Policy rows: show **Enforced** for reports / onboarding / limits / session length (read live values from `SettingsService`), keep "Not enforced" for order approval, NAV lock, MFA, bank dual-verification. |
| investor portal / presentation FX | Replace `PRESENTATION_FX` usages with `settings.get('fx.presentation')`. Keep the shared constant only as the settings default. |
| `sample-data.ts` | Remove `POLICY_LIMITS` / `limitState` once nothing uses them (or keep only what is still used by un-swapped blocks, and say which). |

## Work package 2: web (`apps/web/src/**` only)
1. **Settings page** (`/internal/admin/settings`): real, editable forms per setting: presentation FX table, market hours (timezone, open/close, weekdays), session minutes, maker-checker toggles (with a plain note which ones are enforced today: reports, onboarding, limits; and which are not yet: orders, performance lock), risk parameters. Save → `PUT /settings/:key`; show server field errors; toast; invalidate queries. Gate with `admin.settings`.
2. **Limit book management** in Risk & Compliance: the limit-book "Edit" / "Draft limit" buttons become real. A table of limits with status chips and version, a create-draft dialog (zod `createLimitSchema`), revise, submit for approval, approve / return (reject with reason) / retire, delete draft. Show the server's 403 maker-checker message verbatim. Show Approve/Retire only with `limits.approve`, authoring only with `limits.manage` (UI hint only; the API enforces).
3. **Saved items replace browser storage:** portfolios register saved view (`VIEW_KEY` in `portfolios-register.tsx`) → `/saved-items` kind VIEW scope `portfolios`; Risk saved scenarios (`components/features/risk/scenario.ts`) → kind SCENARIO scope `risk`; Orders price alerts (`components/features/orders/price-alerts.ts`) → `/price-alerts`. Remove the "stored in this browser only" wording; keep UI behaviour and layout.
4. **Shell:** top-bar market status and presentation FX read `GET /settings/public` (use `isMarketOpen` from `@nexus/shared`) instead of constants.
5. Add the `LimitEvaluation`/`Limit` types to the relevant `types.ts` files by importing from `@nexus/shared` where possible.

## Done criteria
`tsc --noEmit` clean for api and web, `next build` passes, API boots and the relevant GETs return 200, the "Indicative" tag disappears from the swapped blocks, and the doc rows in `MVP_SCOPE.md` / `docs/UI_CLONE.md` are updated by the lead.
