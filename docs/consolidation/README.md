# Final version consolidation and audit

Audit of **V1** (`MATANHO_ASSET_MANAGEMENT_V1`), **V2** (`matanho-nexus 2`), **V3** (`matanho-nexus 3`) and the **current app** (Next.js + NestJS, this repository), to produce one final app that keeps V1's UI/UX, meets V1's UAT scope and adds the valid V2/V3 improvements.

**Status (28 Nov):** audit and blueprint complete; the client has ruled on the decisions ([DECISIONS.md](DECISIONS.md)) and **implementation has started (Wave 1)**. Everything below describes the audit as delivered; code changes since then are tracked in `docs/WAVE1.md`. The three original folders were not modified by this audit (see "Method and limits").

## Reading order

| # | Document | Answers |
|---|---|---|
| 1 | [A_UI_UX_COMPARISON.md](A_UI_UX_COMPARISON.md) | Which version is closest to V1's UI; per-module screen comparison; what to restore |
| 2 | [B_CONSOLIDATED_REQUIREMENTS.md](B_CONSOLIDATED_REQUIREMENTS.md) | Unified feature inventory, roles, golden numbers, approval workflows, status of each requirement |
| 3 | [C_GAP_ANALYSIS.md](C_GAP_ANALYSIS.md) | What is complete, partial, missing; defects; V2/V3 improvements to keep; conflicts |
| 4 | [D_IMPLEMENTATION_ROADMAP.md](D_IMPLEMENTATION_ROADMAP.md) | Ordered work: critical fixes, missing modules, UI restoration, integration, final UAT |
| 5 | [E_FINAL_VERSION_BLUEPRINT.md](E_FINAL_VERSION_BLUEPRINT.md) | Target modules, screens, roles, workflows, data additions, acceptance gates, decisions needed |

Evidence files:

| File | Content |
|---|---|
| [UAT_COVERAGE_MATRIX.csv](UAT_COVERAGE_MATRIX.csv) | 189 V1 module cases, each verified against the code: status, evidence, gap |
| [JOURNEY_TRACE.md](JOURNEY_TRACE.md) | The 18 end-to-end journeys, with the first break and missing connections |
| [JOURNEY_TRACE_STEPS.tsv](JOURNEY_TRACE_STEPS.tsv) | 148 journey steps, one row each |
| [screenshots/](screenshots/) | 19 side-by-side captures: V1 (live site) vs current app vs V3 |

## Headline

- **UI:** the current app is the closest to V1 (13 of 28 modules match visually, 6 are reduced, 9 are absent). V3 is not a base: it shares V1's palette but is the densest and has a dark expanded sidebar.
- **Function (189 cases):** 21 Complete, 92 Partial, 71 Missing, 5 Unverifiable, 0 Broken.
- **Journeys:** none of the 18 runs end to end; 8 cannot start (J03, J04, J08, J09, J12, J13, J14, J16).
- **Largest gaps:** role set (13 journeys), official NAV (8), accounting ledger (7), report chain (7), cash ledger (6).
- **Defects in existing code:** 21 catalogued, with a trade-entry bypass, KYC integrity and reconciliation closure at the top (document C, section 4).

## Method and limits

- Every status comes from reading the code and, for 27 rows and 3 journeys, re-checking by running the flow. READMEs were not used as evidence.
- Screenshots: V1 from the live site `matanho-nexus.vercel.app` and the local `v56-deployment` folder; the current app from a local run; V3 from a running instance on port 8000 that belonged to the user (not started by this audit).
- `V1/client-portal.html` (V53) could not be captured (timed out twice).
- **Folders:** V1 and V2 were not touched. V3 had one earlier edit at the user's request (`backend/app/routers/admin.py`, two import lines), which makes its `SHA256SUMS.txt` stale for that file; running V3 also created `.venv`, `matanho.db` and `storage` inside it. A hash comparison taken before the audit and again at the end (28 Nov, after documents A to E were written) shows no other change: V1 72 files, V2 171, V3 178, every hash identical and no file added or removed (runtime artefacts excluded).
- Provider-dependent, runtime and numeric-target requirements cannot be verified from code and are listed as Unverifiable (document B section 8).
- **Pending:** the client will add PDFs to the V1/V2/V3 folders; a delta pass follows on arrival (document C section 7).

## Housekeeping to note

- `MATANHO_ASSET_MANAGEMENT_V1/`, `matanho-nexus 2/`, `matanho-nexus 3/` and `Matanho_Nexus_Final_UAT.md.pdf` are **untracked** in git: do not commit them. `matanho-nexus 3/` now also contains runtime artefacts (`.venv`, database, storage) that should be ignored.
