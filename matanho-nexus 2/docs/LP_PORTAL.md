# Investor / LP Portal

The portal is a separate client-scoped surface, not a view of the administrator dashboard.

## Dashboard content

- total visible NAV;
- private-market commitment;
- unfunded commitment;
- distributions;
- TVPI and DPI;
- weighted IRR;
- listed vs private-market exposure doughnut;
- unfunded commitment exposure;
- next capital-call attention item;
- listed-portfolio cash/liquidity indicator;
- approved report count;
- commitment-level table;
- capital calls/distributions;
- listed portfolios;
- approved/delivered client reports;
- controlled client documents.

## Security

Investor users have a `client_id` on the server. The API ignores arbitrary cross-client navigation and returns only records for that client. An Investor cannot access the institution-wide `/api/portfolios` endpoint; this is included in automated UAT.
