# Asking African Financials for access (draft message)

Why: africanfinancials.com answers the app's server with a Cloudflare bot check, so the daily job cannot download the ZSE and VFEX
price tables by itself. The app does **not** try to get past that check (no disguised browser, no challenge solving). With the
site owner's permission the same job works unchanged. Until then people hand the page over with **Import page** or the one-click
capture (Settings, Market, FX & display, Market data sources).

Send this from a company address, to the contact on https://africanfinancials.com (or its support / data-licensing email):

---

**Subject:** Permission to read the ZSE and VFEX share price pages for Matanho Asset Management

Hello,

Matanho Asset Management uses your Zimbabwe Stock Exchange and Victoria Falls Stock Exchange share price pages as the reference
for the prices in our internal portfolio system. Today we copy the tables by hand once a day. We would like to read them
automatically, politely, and with your agreement.

What we would do:

- Two pages only, once per weekday after the close (about 16:30 Harare time):
  - https://africanfinancials.com/zimbabwe-stock-exchange-share-prices/
  - https://africanfinancials.com/victoria-falls-stock-exchange-share-prices/
- One request per page, no retries, no crawling, nothing behind a login.
- An honest identifier on every request: `NexusMarketDataSync/1.0 (+https://matanho-asset.matanho.com)`.
- The prices are used internally to value our portfolios. We will credit African Financials as the source and will not
  republish the tables.

What we would ask for, whichever suits you best:

1. an API key or a request header we can send, or
2. allowing our server's address to pass your bot check, or
3. a data feed or licence for these two tables, with its terms and price.

If our use does not fit your terms, please tell us and we will stop and keep copying by hand.

Thank you,
[name], [role], Matanho Asset Management
[email] · [phone]

---

## When they say yes

- **A request header / API key:** set `AF_ACCESS_HEADER_NAME` and `AF_ACCESS_HEADER_VALUE` in the API's environment on the server
  (the value is never logged or stored in a run record), restart the API, then press **Run now** on the African Financials row.
- **An allowed server address:** nothing to configure; press **Run now**.
- Check the row turns **Healthy** and the run history shows "automatic download".
