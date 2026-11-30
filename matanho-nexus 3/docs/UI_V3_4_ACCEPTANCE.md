# V3.4 — previous design restored, sidebar and charts refined

The V3.3 six-link primary navigation, More workspaces directory, shortened mobile Today and common record-panel redesign are removed. The earlier grouped navigation, Today layout and record interactions are restored. Backend financial controls, TypeScript integration support, deployment documentation and original UAT remain in place.

## Collapsed navigation

A 112px rail provides an icon and persistent full label for each permitted link, accessible names and the m. monogram. Group headings remain usable in the production rail; the original preview role-focus/group behaviours are retained. The mobile menu restores full-width labelled rows. Expand/collapse announces its current action. Expanded navigation retains the previous layout.

## Charts

The preview retains its existing range/security controls and sample datasets. The key Today performance and market SVG plots calculate geometry from their container width. Narrow charts use fewer date labels; the market canvas no longer forces a 320px drawing width onto a smaller container. ResizeObserver watches chart containers and triggers the existing renderers after sidebar transitions, content changes and reopening visible pages. Hidden main charts skip drawing; the selected performance range is retained.

The deployment dashboard adds a portfolio comparison driven by `/api/dashboard`, with NAV/cash selection, separate currency views, refresh from the API, data view and clickable portfolio details. Bars adapt to container width without a fixed canvas resolution. Missing/invalid observations are excluded, negative cash retains its sign, and different currencies are never silently combined. No price feed, historical return series or FX conversion has been fabricated.

Not every historical preview chart has been reimplemented. Existing generic charts receive container observation; their original renderers and controls remain authoritative. Dynamic behaviour does not imply a live licensed market-data feed.

## Checks completed

- Eight chart-model/restoration checks passed.
- Three existing static release checks passed.
- Application, chart and layout JavaScript syntax passed.
- All 36 preview inline scripts passed syntax checks.

Browser rendering and pointer/keyboard interaction have not been verified in this runtime. Prior backend release gates remain applicable; no new production sign-off is claimed.

## Browser acceptance supplement

1. Open both applications at 1366×768. Confirm the previous Today and expanded navigation layouts are back; no V3.3 More workspaces directory or short mobile Today remains.
2. Collapse the sidebar. Read every label, including long administration labels. Scroll the rail, toggle each group and open a destination. Expected: no clipped text or inaccessible links, visible m. branding, correct active state and expand control. Repeat using only keyboard.
3. Repeat at 820px, 390px and 320px widths. Open the mobile navigation. Expected: readable rows without duplicate labels, no rail margin left on mobile and no sidebar-induced horizontal overflow.
4. On the preview Today chart select each existing range, collapse/expand the sidebar and resize the browser. Expected: selected range unchanged, plot geometry updates, labels remain legible and no console exceptions. Repeat market security/range/line/candle controls and performance modes.
5. Hide a chart by navigating away, resize, then return. Expected: redraw at its visible size; no zero-width or stale canvas. Test browser zoom at 200% and touch tooltips on narrow viewports.
6. On the deployed portfolio comparison choose each currency and NAV/cash. Compare displayed amounts against the API response. Expected: only the chosen currency appears, widths correspond to the chosen measure and negative cash is signed and distinctly coloured.
7. Use Show data, open a portfolio, then change a permitted underlying record and Refresh data. Expected: details correspond to the chosen record and the refreshed chart matches the new response. Simulate network failure: previous data remains with an explicit failure message.
8. Complete the existing financial and deployment UAT before go-live. This UI patch does not establish accounting, security or operational acceptance.
