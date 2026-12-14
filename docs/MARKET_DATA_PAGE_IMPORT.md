# African Financials: snapshot pipeline and the three ways a page gets in

One pipeline: **acquire the HTML, keep a snapshot, parse, plan (precedence, currency rule, discrepancies), bulk write, run log.**
Only the first step differs.

| Way | Who/what acquires the page | Run key | `details.acquisition` |
|---|---|---|---|
| Automatic download | the daily job (weekdays 16:30 Harare) or **Run now** | `AFRICAN_FINANCIALS` | `SERVER_FETCH` |
| Import page | a person saves the page (Ctrl+S) and uploads the `.html` (one per exchange) | `AF_PAGE_IMPORT` | `UPLOAD` |
| Browser capture | a person clicks the bookmark on the open African Financials page | `AF_PAGE_IMPORT` | `BROWSER_CAPTURE` |

## What is not done, on purpose
africanfinancials.com answers the server with a Cloudflare bot challenge. The app records that as **Blocked** and stops. It never
retries, disguises itself, solves the challenge or drives anyone's browser unattended. The proper fix is the site's permission:
see `AFRICAN_FINANCIALS_ACCESS_REQUEST.md`. With an agreed request header set in `AF_ACCESS_HEADER_NAME` / `AF_ACCESS_HEADER_VALUE`
(or an allowed server address) the automatic download works with no code change.

## Rules (same as every other source)
- Rows keep the African Financials price labels (`AfricanFinancials ZSE` / `AfricanFinancials VFEX`), so a later automatic read of the same
  prices is a no-op and precedence is unchanged. A hand-over is logged under its own run key so the source chip for the automatic read
  stays truthful (an upload does not turn "Blocked" into "Healthy").
- A source never changes the currency of an existing security: mismatches are skipped and listed as **currency conflicts**
  (today SEED.ZW and DLTA.ZW, held in USD in the seed data).
- Prices on the site are in **cents**; ZSE is ZWG, **VFEX is USD**. A quote of 0.00 means "not quoted" and is reported, never written
  (Zeco on 11 Dec 2026).
- Future dates are refused. Preview (`dryRun`, the default) writes nothing; Import is enabled only after a preview of exactly that input.
- The ZWG rate (26.45 per US$ on 11 Dec 2026) and the index levels (ZSE-15, ZSE-25, ZSE-10, ZSE-ASI, ZSE-MEDIUM, ZSE-SMALL) are
  **recorded with the run, never applied** to a price or valuation.

## Snapshot (in `MarketSourceRun.details`, no schema change)
`acquisition`, and per page in `snapshots[]`: `exchange`, `via`, `url`/`fileName`, `title`, `capturedAt`, `sha256` and `bytes` of the page
as received, `marketDate`, `rowCount`, `zwgRate`, `rates[]`, `indices[]`, and `tableHtml` (the price table only, a few KB, not the 1 MB page).
Settings shows the latest one ("Latest African Financials page held") and the run history shows how each page arrived.

## Endpoints (permission `market.import`)
- `POST /market-data/page-import`: multipart, field `files` (1 or 2 `.html`, 3 MB each), field `dryRun` (default true).
- `POST /market-data/page-capture`: JSON `{ pages: [{ html, title, url, capturedAt }], dryRun }`; `url` must be on africanfinancials.com.
- `GET /market-data/sources/status` now carries `latestPage` and, for African Financials, `accessConfigured`.

## The bookmark
Built from the address the app is opened from (Settings card, "Capture from your own browser"). It runs only when clicked, only on
africanfinancials.com, reads the price table and the small rate and index tables, and opens
`/internal/admin/settings/market-capture#<data>` in a new tab. The data is in the address fragment (never sent to a server by the
browser); the page removes it from the address bar, previews it and imports only on confirmation. If you were signed out, sign in and
click the bookmark again.

## First data load (after the client approves)
Settings, Market data sources, **Import African Financials page**, choose `africanfinazse.html` and `africanfinavfex.html`, check
the preview (expected on 14 Dec 2026: 16 new VFEX securities in USD, 45 prices, 2 currency conflicts, Zeco without a price), press Import,
then revalue holdings from Market data when ready.
