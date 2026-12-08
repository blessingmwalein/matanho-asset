# Nexus Research — Interface writing guide

## Purpose
Use the language an investment analyst, portfolio manager or risk officer would expect in a research system. Headings identify the task; supporting text tells the user what they can do next. Product terminology remains precise, but headings should not read like a sales pitch.

## Voice
- Write in clear, professional British English.
- Prefer concrete nouns and verbs: *review sources, compare shares, test a position, submit for review, approve a case*.
- Avoid vague labels such as *decision intelligence, connected decision workbench, decision memory, provenance engine* and *research assurance* when a simpler term explains the feature.
- Keep technical investment terms where they are necessary: *NAV, P/E, EPS, issuer limit, basis points, IC, DCF, duration, IBOR*. Explain unusual terms close to the relevant control.
- Buttons must describe the action that actually happens. Opening the IC review page is **not** submission or approval.
- Keep sample-data warnings accurate and visible without repeating them in every sentence.
- Never call sample information "verified market data". In this demonstration a document can only be **marked reviewed (demo)**.
- Do not show internal release numbers as part of a screen's title.

## Revised navigation
| Previously | New label |
|---|---|
| Decision intelligence V5 | Investment review (page heading) |
| Decision intelligence (main tab) | Research & decisions |
| Decision overview | Overview |
| Evidence search | Sources |
| Quant screener | Share screener |
| Decision desk IC | IC review |

## Examples of improved copy
| Previously | Now |
|---|---|
| From evidence to investment judgement, portfolio consequences and a recorded decision. | Review company information, compare valuations, assess portfolio exposure and prepare your recommendation for the investment committee. |
| Research that can be explained | Sources behind the investment case |
| Decision completeness | Before submission |
| Search underlying research evidence | Search filings and research |
| Portfolio consequences before trading | Effect on the portfolio |
| Controlled investment committee workflow | Investment committee review |
| Decision authority | Review permissions |
| Model change rationale (required) | Reason for model change |
| Immutable event model | Activity log |
| Export evidence ledger | Export source list |

## UI restrictions
This is an editorial update to the existing Research Pro v5 interface. It must not change element IDs, `data-*` action names, workflow state values, role strings, formulas or backend contracts. Strings that are stored as API values are intentionally preserved.

## Sample-data notice
Use: **Sample data · not live** near the research header. In explanatory sections use plain statements such as "Prices and filings are not live" and "Order proposals are not sent to market". Do not claim that the demo contains live feeds or authenticated production approvals.
