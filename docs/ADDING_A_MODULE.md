# Adding a feature or module

How a new capability goes from idea to a working, permissioned, audited, seeded screen. Every step names the real file to copy from.
The smallest complete example is **saved items** (`apps/api/src/modules/saved-items`). The fullest is **limits**
(`apps/api/src/modules/limits`: versioned records with maker-checker approval).

> Project rule while we build: **no test files, no test runs.** Verify with `tsc --noEmit` (api and web), `next build`, and a boot plus status-code check.

## 0. Decide the shape first
| Question | Decides |
|---|---|
| Who may read it? Who may change it? Who must approve? | the permission strings (step 2) and whether it needs maker-checker |
| Is it a record that changes state over time? | a status enum, an audit event per transition, a reference like `LIM-001` |
| Does a page aggregate it (dashboard, risk)? | a service call replacing an `indicative(...)` block (step 6) |
| Is a value a *policy knob* (a threshold, a toggle)? | a **setting** (`SETTING_DEFINITIONS`), not a column |

## 1. Data: Prisma model and a migration
1. Add enums and models to `apps/api/prisma/schema.prisma`. Use `Decimal` for money, `@db.Date` for date-only values, and always `@@index` the columns you filter on.
2. Generate the **delta** SQL against the live database (there is no shadow DB):
   ```bash
   cd apps/api
   mkdir prisma/migrations/000N_my_module
   npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/000N_my_module/migration.sql
   npx prisma migrate deploy
   npx prisma generate      # may log EPERM while the dev API is running; restart the dev API afterwards
   ```
3. Review the SQL before deploying: additive only (new tables, columns, indexes). Postgres cannot use non-IMMUTABLE casts inside index expressions (for example `enum::text`), so use partial unique indexes without casts.
4. If a migration fails half way: `npx prisma migrate resolve --rolled-back 000N_my_module`, fix the SQL, deploy again.

## 2. Contract: enums, zod schemas, permissions (`packages/shared`)
- Enums and labels: `src/enums.ts` (see `LIMIT_*`, `ALERT_*`). Input schemas: `src/schemas/<module>.ts`; export from `src/index.ts`.
  The **same zod schema** validates the API body (`ZodPipe`) and the web form (`zodResolver`).
- Permissions: add strings to `P` in `src/permissions.ts`, add them to the role defaults there, and to `PHASE3_PERMISSIONS`-style lists so existing roles pick them up. Add a label, a module and an `action` (view, edit, approve or other: it decides the matrix column) in `apps/api/src/modules/insights/access.service.ts` (`CAPABILITIES`; `MATRIX_ORDER` is now derived); the compiler will remind you (`Record<Permission, …>`). If the permission approves something, add it to `APPROVAL_PERMISSIONS` in `permissions.ts` so the Administrator does not hold it by default.
- Build it: `npm run build:shared` (from the repo root).
- Merge new permissions into the roles that already exist in the database (admin edits are preserved, nothing is removed): `npm run roles:sync` in `apps/api`. The start script and Docker CMD run it on every boot.

## 3. API module (`apps/api/src/modules/<name>/`)
Copy the three-file layout of `saved-items` or `limits`:
```
<name>.module.ts        // @Module({ controllers, providers, exports }); add @Global() only if other modules inject it
<name>.controller.ts    // routes; EVERY route has @Perms(...) / @Authenticated() / @Public()
<name>.service.ts       // business rules; controllers stay thin
```
Rules the platform enforces for you, and what you must do:
- **Deny by default:** a route with no decorator returns 403. Use `@Perms(P.X)`; `@Authenticated()` only for per-user data.
- **Validate input:** `@Body(new ZodPipe(schema))`, `@Query(new ZodPipe(schema))`. Declare static routes (`/limits/evaluate`) before `/:id` routes.
- **Scope by identity:** take `@Ctx() ctx: RequestContext`; investor and company users are limited to their own records in the service, not just hidden in the UI.
- **Audit every state change:** `this.audit.record({ ctx, entityType, entityId, action, before, after, metadata }, tx)` inside the same transaction. The audit table is append-only (a database trigger blocks update/delete).
- **References:** `await this.refs.generic('PREFIX', 3)` gives `PREFIX-001`, … .
- **Maker-checker:** read the switch with `await this.settings.makerChecker('<area>')` and throw `ForbiddenException('Independent approval required: …')` when `approver === author`. See `LimitsService.approve`.
- **Money:** Prisma `Decimal` in, `.toNumber()` out at the edge. Never float arithmetic on balances.
- **Idempotency:** the global interceptor honours an `Idempotency-Key` header on POST; make state transitions conflict-safe (`409` when the status is wrong).
- Register the module in `apps/api/src/app.module.ts`.

## 4. Settings instead of constants
A threshold or toggle that someone may need to change belongs in `packages/shared/src/schemas/settings.ts` → `SETTING_DEFINITIONS` (label, description, zod schema, default). Read it in code with `settings.get('key')` (typed, cached 30 s, falls back to the default so the app works on an empty database). The settings page edits it and every change is audited with before and after values.

## 5. Seed data (`apps/api/src/seed/<name>.ts`)
- Write an idempotent `seedX(ctx)`: skip when rows exist. Register it in `MODULE_SEEDS` in `seed/index.ts`.
- Seed just your module without touching existing data: `npm run build` then `node dist/seed/index.js --only=<name>` (from `apps/api`). `--reset` wipes everything except the audit log; use it only on a scratch database.
- Dates in seeds are relative to the day you run them. Re-seed on the day of a demo.

## 6. Replace sample data on aggregate pages
Blocks that were fake are wrapped in `indicative({...})` (`modules/insights/sample-data.ts`) and the UI draws an **Indicative** tag. To make one real, compute it from your service and delete the wrapper; the tag disappears with it. Keep the response shape stable so the web components do not change.

## 7. Web (`apps/web`)
1. Page: `src/app/(internal)/internal/<route>/page.tsx` (thin; renders a feature component). Add the route to a workspace and tab in `src/lib/os-nav.ts` with its permission.
2. Feature components: `src/components/features/<name>/`. Data with the `api()` helper plus TanStack Query; forms with React Hook Form and the shared zod schema; UI from `src/components/os/*` so it matches the rest of the app.
3. Show API errors verbatim (they are user-readable, including the maker-checker 403) and field errors under their inputs.
4. Hide controls the user lacks permission for (a hint only; the API is the control).

## 8. Verify (no tests)
```bash
npx tsc --noEmit -p apps/api/tsconfig.json
cd apps/web && npx tsc --noEmit && npx next build
# boot a throwaway copy of the API and check status codes (never build into dist/ while the dev server runs):
cd apps/api && npx tsc -p tsconfig.json --outDir dist-smoke && PORT=4100 node dist-smoke/main.js
```
Then log in as each role and check: allowed → 200/201, wrong role → 403, self-approval → 403, bad input → 400/422, wrong state → 409. Delete `dist-smoke` afterwards.

## 9. Document it
Update `MVP_SCOPE.md` (what is real now), `docs/UI_CLONE.md` (which screen blocks changed) and `UAT_COVERAGE.md` (test ids that moved from deferred or partial to covered).

## Checklist
- [ ] schema + delta migration applied; `prisma generate` run
- [ ] enums, zod schemas, permissions in `packages/shared`; `build:shared`; `roles:sync`
- [ ] module/controller/service; every route guarded; audited; registered in `app.module.ts`
- [ ] idempotent seed registered in `MODULE_SEEDS`; seeded with `--only`
- [ ] web page, nav entry, forms, error handling
- [ ] `tsc` api + web, `next build`, boot and status-code check
- [ ] docs updated
