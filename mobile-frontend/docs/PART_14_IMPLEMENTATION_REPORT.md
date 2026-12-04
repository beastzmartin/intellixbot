# Part 14 (repo unit 14) — Search, My Work, Saved Views, Dashboard and Activity

**Date:** 2026-12-04 · **Branch:** `feat/mobile-app` (uncommitted) · **App folder:** `~/Documents/Task Management System ` (trailing space)
**Delivery stage:** new Part 4 of 10, second half. **Builds on:** unit 13 counts and router, Part 9 chart kit and home dashboard.

Sources read: `backend/src/modules/{productivity-views,user-context,dashboards,activity,analytics}`. Every route is checked against
`contracts/api/openapi.json` (`tests/unit/part14/contract-part14.test.ts`, 41 bindings, plus query-name checks against the contract).
Shapes confirmed live first; list rows keep display fields only (no phone numbers, storage keys or raw JSON strings).

## 1. Contract matrix

| Area | Routes | Mobile entry | Offline | Verified |
| --- | --- | --- | --- | --- |
| Search | GET `/search?workspaceId&q` | Workspace → Search; `atmp://search?q=…` | Online only | Live (rapid queries + switch) |
| My Work | GET `/me/my-work[?workspaceIds]` | Workspace → My Work (grouped, current workspace first) | Last answer, per account, wiped on sign-out | Live |
| Workspace list | GET `/me/workspaces` · `/me/organizations` · PUT `/me/workspaces/{w}/preference` · PUT `/me/workspaces/reorder` · GET `/me/dashboards/resolve` | Switcher → Organize (pin, Up / Down) + unread counts | Online | Live (pin, reorder) |
| Saved views | POST / GET `/workspaces/{w}/views` · GET / PATCH / DELETE `/views/{id}` · POST `…/duplicate` · PATCH `…/views/reorder` · GET `…/views/preset/{key}` · GET `/views/{id}/tasks` | Tasks → Views (yours + ready-made presets), View tasks | List and table preference cached; edits online | Live |
| Table preferences | GET / PUT `…/task-table-preferences` | View tasks → order (soonest / latest) | Cached | Probe |
| Dashboard | GET `…/dashboards/{overview,catalog,widgets/catalog,layout,action-center,telemetry,resolve}` · PUT `…/layout` · POST `…/layout/reset` · action-center snooze / dismiss / restore · `/dashboards/{id}` + widgets (bound) | Workspace → Dashboard; Home "Needs you" | Resolve, layout, overview cached; edits online | Live |
| Activity | GET `…/activity` · `/counts` · `/{id}` · `/export` · `…/analytics/insights` | Workspace → Activity (chips with counts, date, search, detail, CSV share, insights) | First page cached | Live |

## 2. Behaviour

- **Search**: 300 ms debounce; every keystroke aborts the request in flight; answers for an older query, or after a workspace switch, are dropped (`SearchRunner` + `scopedRead` epoch). Grouped results; rows with an app screen open it (task, project, list → project, idea, file → its task / project files); people, departments and clients are informational. Recent searches are stored per account and workspace under a prefix the sign-out wipe clears; emails, phone numbers, codes, token-like strings and `password:`-style input are never stored.
- **My Work**: rows show their workspace; a row from another workspace asks, then switches, then opens (shared router, unit 13).
- **Saved views**: create (name + layout), rename, duplicate, delete, reorder with Up / Down; the server's order is shown after it answers. Reading needs `workspace.read`; editing needs `view.manage`. A deleted or unshared view shows "no longer exists" instead of stale tasks. Filters stay as set on the web (MOB14-003).
- **Dashboard**: the server's active dashboard is chosen first (others selectable). Widgets the app can draw use the chart kit (`workspace_kpis`, trend, status / priority, deadlines, project health, workload, approval queue, recent activity, action center); **any other widget shows a safe "open on the web" placeholder**. Edit: Up / Down, remove, add from the catalog (single-use widgets can't be added twice), save with the layout revision (409 → reload and explain), reset to default.
- **Action center**: top 3 on Home; full list in the dashboard with snooze (1 h / until tomorrow), dismiss when allowed, show snoozed, restore.
- **Activity**: category chips carry the server's counts; date presets use the DTO's lower-case values (`today`, `yesterday`, `last7days`, `last30days`); CSV export uses the secure text download (type and size checked) and the system share sheet.

## 3. Checks (from `mobile-frontend/`, after the final code edit)

| Check | Result |
| --- | --- |
| `npm run typecheck` | 0 errors in `src/`; 7 pre-existing in Part 8 / Part 4 test fixtures (unchanged). |
| `npm run lint` | 0 errors in `src/` and new tests; 16 pre-existing in `tests/unit/tasks/schemas.test.ts` (unchanged). |
| `npm test` | 47 suites passed, 9 skipped (live suites without credentials); **944 passed**, 56 skipped. Unit 13: 49 tests; unit 14: 2 suites, **59 tests**. |
| API / permission drift | OK / OK (230 keys) |
| Release JS bundles | iOS **3,556,112 B**, Android **3,564,599 B**, exit 0 |
| Native / devices / browser preview | Not run (MOB3-001; no mobile preview config) |
| Live `live-part13.test.ts` / `live-part14.test.ts` | **5/5** and **6/6** on isolated DB `task_management_mobile13_test` (API :4310), fresh fictitious numbers. |

Live unit 14 journey: three rapid queries then a workspace switch → exactly one answer, from the new workspace, nothing from the old →
My Work spans both workspaces and asks before switching → views created, reordered (server order confirmed), reopened; deleted view → 404 →
safe state; deleted task from a search → not-found → layout contains widgets the app shows as placeholders; unknown widget refused
(`UNKNOWN_WIDGET_ID`); stale revision → 409; reset → default → action center restore → activity page, counts, unknown query refused (400),
CSV with `text/csv` → workspace pinned and reordered.

Found and fixed during the build: activity date presets are lower-case on the wire; CSV can't go through the JSON client; notification
resource types arrive upper-case (the push payload filter would have dropped them).

Open items: MOB14-001…004 (`.ai/KNOWN_ISSUES.md` §35).
