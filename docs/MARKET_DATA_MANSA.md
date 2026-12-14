# Mansa API: automatic ZSE and VFEX prices

The **Mansa API** (`https://mansaapi.com`) is a licensed JSON feed of the ZSE and VFEX boards, refreshed by Mansa about every 30 minutes.
Nexus reads it as the automatic price source while African Financials stays Cloudflare-blocked from the server.

## Set up (once)
1. Put the key in the API's environment as **`MANSA_API_KEY`**: the cluster secret in the `matanho-infrastructure` repo (referenced as an env
   var of the API deployment), and `apps/api/.env` for local runs. It is read on the server only and is never stored in a run record, a log or
   the web app. **Never commit it.** Rotate it in the Mansa dashboard if it ever leaks.
2. After the deploy, open **Settings, Market data sources** and switch **Mansa API** on (a saved sources list does not add new sources by
   itself), then press **Run now** on its row. The row says "API key configured" or "API key missing".

## What it does
- **Intraday job** (default on): weekdays, 09:00 to 16:30 CAT, every 30 minutes (15 to 120, set on the card). Only the Mansa source runs on
  these ticks; African Financials and afx.kwayisi.org keep their once-a-day 16:30 run. A restart never double-runs a slot.
- **Request budget** (free plan: 100 a day): 2 requests per run (`ZIMBABWE/stocks`, `vfex/stocks`), plus 4 once a day after 16:00 for the
  official snapshot (`/exchanges/{id}` and `/movers` for both boards), about 36 a day. The source is capped at 28 runs a day and 25 minutes
  between runs; "Run now" explains a refusal. A 429 is reported as "daily request quota reached".
- **Dates:** each price is dated by the feed's `as_of` (Harare day, Saturday and Sunday moved back to Friday). A new date adds a daily bar and
  moves the security's latest price; the same date from a better-ranked source is kept; older dates never move the latest price.
- **Rank:** Mansa sits between African Financials / manual pages (3) and afx.kwayisi.org (4). Its VFEX closes were seen one trading day
  behind African Financials, so a page for the same day wins and any disagreement shows in the discrepancy list.
- **Names:** Mansa only names securities it creates (its names are upper case); it never renames existing ones. A security's currency is
  never changed by a source (SEED.ZW and DLTA.ZW stay as they are and are listed as currency conflicts).
- **Tickers:** codes differ between sites. `sources/aliases.ts` maps FML to FMHL (ZSE) and CMCL, INV, KAV, WPHL to the VFEX codes already held
  (CMC, INVICTUS, KAVANGO, WESTP). Renaming those four to the exchange's own codes is a separate, approved data change.
- A price below 0.0001 (ZECO shows 0.000018) is a placeholder and is never written.
- **Market snapshot:** advancers, decliners and the top gainers and losers are computed from every read; market status, index and the API's
  own movers are taken once a day after the close. Shown on the Settings card, recorded only.
