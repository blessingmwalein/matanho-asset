> Superseded by V3.4: the V3.3 design changes were reverted at the user’s request. See UI_V3_4_ACCEPTANCE.md.

# V3.3 UI changes and acceptance

## Delivered behaviour

Portfolio Manager primary navigation: Today, My Work, Portfolios, Orders & Execution, Research and Risk Analytics. Other permitted destinations appear in a searchable, grouped More workspaces dialog. All role profiles have at most six primary destinations. Users with multiple assigned roles can change their daily workspace in that dialog without receiving additional permissions. Unknown roles use a small fallback, filtered by their actual permissions. Server RBAC remains unchanged.

The collapsed rail includes persistent short labels, accessible full names and the m. monogram. The menu retains a More entry. Mobile Today prioritises work, order approval status, exceptions and two portfolio metrics; only three portfolio headlines are shown, with analytics in linked workspaces. The standalone preview has an equivalent focused mobile page with two sample portfolio headlines and analytics links.

Core production portfolio, order, reconciliation, journal, accounting-period, KYC, report, template and role detail handlers share a right-side record panel. Creation forms stay in centred dialogs. Existing clickable records gain explicit View details buttons where there is no other interactive control. Toasts remain outcome feedback. The legacy preview's dedicated second-layer records now use the same visual side-panel convention as its drawers; this is not a claim that every historical preview action has been replaced.

Literal meaningful pixel font sizes below 12px were raised in application styling, generated application markup and the separate preview. Mobile form inputs use 16px. Enlarged chart labels still need visual inspection at target screen sizes; syntax checks cannot detect chart overlap.

## Executed checks

- Seven Node UI policy/static regression tests passed.
- Three existing static release tests passed.
- Application JavaScript and navigation policy syntax passed.
- All 36 preview inline JavaScript blocks parsed successfully.

No new browser visual or interaction test pass is claimed. The prior runtime restriction on browser launch remains a release gate. Existing financial test results describe V3.2; financial logic was not changed in this UI patch.

## Required browser UAT — record screenshots and actual results

1. Sign in as Portfolio Manager. Count primary links: six plus More workspaces. Confirm access/admin entries are absent from the rail. Open More; locate Portfolio Construction and Market Data. Search each label, open the destination and verify its active location indicator. Expected: no permitted feature is lost; unauthorised routes remain denied by the API.
2. Sign in as a user with Portfolio Manager and System Administrator roles. In More choose the alternate daily workspace. Refresh and sign in again. Expected: preference persists for that user; primary links remain bounded; permission grants do not change. Sign in as another user and confirm the preference does not leak.
3. Collapse navigation at 1366×768 and 820px width. Tab through every link and activate More. Expected: each item has a visible short label and accessible full name, m. is legible, active state remains clear and keyboard focus is visible. Expand and check labels and scroll behaviour.
4. At 390×844 and 320px width, open Today. Expected: work and approvals precede headlines; no long chart stack; at most three production/two preview portfolio headlines; analytics links open actual permitted workspaces. Expand the mobile menu and verify full labels. Repeat with Compliance and Fund Accountant roles.
5. Open a portfolio, order, reconciliation, journal, KYC case and report through View details. Expected: consistent right-side panel, same close control, Escape closes and focus returns to the trigger. Tab must remain in the panel. Test creation separately: centred form, explicit save/cancel, successful result feedback.
6. Inspect research, accounting, report forms and charts at 100% and 200% browser zoom. Expected: meaningful text at least 12 CSS px, no clipped buttons, accessible overflow for wide tables and no overlapping chart labels. Complete a record edit to verify that larger text has not hidden actions.
7. In the standalone preview switch every role, collapse/expand, open More and inspect mobile Today. Expected: permitted tools only, sample data notice visible, links functioning and no console exceptions. Preview interactions do not establish backend RBAC or accounting correctness.

Release blockers: inaccessible primary actions, missing permitted workspaces, unauthorised access, console exceptions, loss of form data, keyboard traps, clipped meaningful labels or misleading workflow outcomes. Complete the original detailed UAT in addition to this supplement before live deployment.
