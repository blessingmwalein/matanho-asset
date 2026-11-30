# Research Workspace — ZSE & VFEX

## Goal

An analyst can search the governed instrument master across both ZSE and VFEX, open an instrument, and inspect source-labelled public research/disclosure material without treating public web pages as an execution-price feed.

## Source families

1. **African Financials** — listed-company reports/circulars/results and instrument-universe discovery.
   - ZSE: https://africanfinancials.com/zimbabwe-listed-company-documents/
   - VFEX: https://africanfinancials.com/vfex-listed-company-documents/
2. **African Markets** — public listed-company/market pages and market news context.
   - https://www.african-markets.com/en/stock-markets/zse/listed-companies
3. **Financial Gazette Zimbabwe** — public Companies & Markets/news search evidence.
   - https://www.fingaz.co.zw/
4. **Company Investor Relations** — a controlled issuer-specific IR URL set by an authorised Analyst/Admin.

## Universe sync

`POST /api/research/universe/sync` discovers visible ZSE/VFEX symbols from African Financials and adds missing instrument master records. It does not overwrite a richer governed issuer name with obvious document labels and does not create synthetic prices.

## Research evidence

Each stored research item retains source, source URL, title, publication date when identifiable, document type, summary, fetch time and SHA-256 content fingerprint.

## Market-data boundary

Public research sites are not the authoritative source for dealing price, volume or entitlement-sensitive market data. Production should connect a licensed ZSE/VFEX/exchange/broker market-data provider through the Integrations/Data layer, with timestamps, source, entitlement, quality checks, stale-data controls and fallback rules.

## Research conduct controls

The built-in Research Report requires instrument characteristics, facts, opinions, valuation basis, risks, sources/source dates, conflicts and investment-process reference. Public-source collection must respect provider terms, copyright, robots/access controls and licence conditions; the system stores metadata/evidence references rather than republishing whole third-party works.
