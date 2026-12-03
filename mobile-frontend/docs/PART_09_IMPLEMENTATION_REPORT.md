# Part 9 — Dashboards, Analytics, Workload, Attendance, Leave & Reports

**Date:** 2026-12-03 · **Branch:** `feat/mobile-app` (uncommitted) · **App folder:** `~/Documents/Task Management System ` (trailing space)

Everything here is bound to endpoints verified in `backend/src` and `contracts/api/openapi.json`
(`tests/unit/part9/contract-part9.test.ts` checks every path + verb). Where the backend has no support,
the app does not offer the feature and says so on screen; nothing is mocked.

---

## 1. What was built

| Module | Screens / pieces | Notes |
| --- | --- | --- |
| Dashboard | `WorkspaceHomeScreen` now shows `HomeDashboard` above the "More" list | Greeting, overview (my tasks / completed / due today / overdue + progress), active projects, tracked today, today’s attendance with check-in/out, upcoming tasks, pending approvals, team task summary, team workload, department overview, team attendance today, recent activity, and the person’s default custom dashboard (`KPI_CARD`, `BAR_CHART`, `DONUT_CHART`, `APPROVAL_QUEUE`, read-only). Manager blocks appear by **permission**, never role name. |
| Analytics | `AnalyticsScreen` | Personal / Project / Team (department) / Organization views. Date filter Today, This week, This month, Custom (personal). Metric cards, donut (status), bar (priority, per person, per department), progress bars. |
| Workload | `WorkloadScreen`, `WorkloadMemberScreen` | Search, department filter, open tasks, overdue (from the server’s own task list), estimated hours vs weekly capacity, policy tier. Task rows open the task screen. |
| Attendance | `AttendanceHomeScreen`, `AttendanceHistoryScreen`, `TeamAttendanceScreen`, `TodayAttendanceCard`, `useTodayAttendance` | Check in / check out (online only), live local timer labelled as an estimate, server timestamps and worked minutes, month summary + hours-per-day line chart, month-by-month history, manager day view with date / department / status filters. |
| Leave | `MyLeaveScreen`, `LeaveApplyScreen`, `LeaveApprovalsScreen`, `leaveDraftStore` | Apply (type, start, end, reason), offline drafts, history with status and reviewer comment, upcoming approved leave, cancel pending, manager approve / reject with comment. |
| Reports | `ReportsHomeScreen`, `ReportGenerateScreen`, `ReportDetailScreen` | Server-filtered report types, period presets + custom, permitted formats only, idempotent queue, status polling with bounded backoff, retry, paginated snapshot viewer, CSV share, AI summary. |
| Shared | `src/components/charts/*`, `SyncNotice`, `Panel`, `DateField`, `dates.ts`, `infrastructure/offline/useCachedScopedQuery.ts`, `useConnectivity.ts`, `infrastructure/downloads/secureDownload.ts` | Charts are plain Views (no SVG dependency). |

Navigation: bottom tabs unchanged. New destinations live in the Workspace stack and are listed in the
Workspace home "More" list under **Insights** (Analytics, Team workload, Reports) and **Attendance & leave**,
each shown only when the capability is allowed and, where `/me/context` lists `enabledModules`, the module is on.
Deep links: `atmp://analytics`, `atmp://workload`, `atmp://attendance`, `atmp://leave`, `atmp://leave/approvals`,
`atmp://reports`, `atmp://reports/{id}` (and the `https://app.atmp.io/workspaces/{id}/…` forms), scope-checked.

## 2. Verified endpoints used

| Feature | Method + path (`/api/v1` prefix) | Permission (server) |
| --- | --- | --- |
| Personal analytics | `GET /me/analytics?workspaceId&range|startDate,endDate` | session |
| Project / department / organization analytics | `GET /projects/{id}/analytics`, `/departments/{id}/analytics`, `/organizations/{id}/analytics` | `analytics.read` (+ `departments.view`, project `view_reports`) |
| Dashboard summary | `GET /workspaces/{id}/dashboard-summary` | `workspace.read` (+ `workload.read`, `activity.view`, `departments.view` per section) |
| Filter options | `GET /workspaces/{id}/dashboards/filters/options` | dashboard perspective |
| Upcoming tasks | `GET /me/tasks?filter=upcoming&workspaceId` | session |
| Custom dashboards | `GET /workspaces/{id}/dashboards`, `POST /dashboards/{id}/query` | `workspace.read` |
| Pending approvals | `GET /workspaces/{id}/approval-dashboard` (Part 8) | `approval.read` |
| Workload | `GET /workspaces/{id}/workload?departmentId` | `workload.read` |
| Attendance | `GET /workspaces/{id}/attendance?from&to&userId&departmentId&status`, `POST …/attendance/check-in`, `POST …/attendance/check-out` | `attendance.view`, `attendance.create` |
| Leave | `GET|POST /workspaces/{id}/leave-requests`, `POST …/{leaveId}/approve|reject|cancel` | `leave.view|create|approve|reject` (cancel: own, or `leave.manage`) |
| Report Builder | `GET /workspaces/{id}/report-builder/types|columns|settings` | report actor + type permission |
| Generated reports | `GET|POST /workspaces/{id}/generated-reports`, `GET …/{id}`, `…/{id}/status`, `…/{id}/data`, `POST …/{id}/retry`, `POST …/{id}/download-link`, `GET …/{id}/download?token` | `reports.*`; export per format |
| AI summary | `GET /workspaces/{id}/ai/reports/context`, `GET|POST …/ai/reports/generated/{reportId}/insights` (`depth: quick`) | `ai.use` + AI feature `reports.ai_summary` |

## 3. Realtime events (verified)

The backend emits no `attendance.*`, `leave.*`, `workload.*` or `report.*` Socket.IO events (those names are
audit actions or notification event keys only). The app listens to what exists on `/realtime`:

- `task.*`, `approval.*`, `project.*`, `milestone.*` → refresh the home dashboard (coalesced, 1 s) and workload.
- `notification.created` with `data.notification.resourceType === 'LEAVE'` (`leave.requested` / `leave.decided`) → refresh leave lists.
- `notification.created` with `resourceType === 'report'` (`report.generated` / `report.failed`) → refresh report lists and the open report.

## 4. Offline behaviour

| Feature | Behaviour |
| --- | --- |
| Dashboard, analytics, workload, attendance history, recent reports, my leave | Last live answer saved per account + workspace + organization (`useCachedScopedQuery`), re-validated with the same schema, shown with “Offline · showing saved data, last synced …”. |
| Check-in / check-out | Online only. One request at a time, never auto-retried (no idempotency key exists), state re-read from the server after every outcome. |
| Leave application | Draft kept locally; submitted only online. |
| Report generation, downloads, AI summary, leave decisions | Online only; buttons disabled offline with a reason. |

All saved data (snapshots and leave drafts) is wiped by `clearAllOfflineCache()` on sign-out and lock.

## 5. Not supported by the backend (not built)

- Attendance: breaks, GPS / selfie evidence, correction requests.
- Leave: balances, half days, attachments, “request changes”; leave decisions are HR endpoints, not the Approval Engine (a second decision returns `Leave request is already 'X'`, handled like `STAGE_ALREADY_DECIDED`).
- Reports: no attendance, leave or workload report types.
- Workload: no completed-task counts.
- Personal analytics: the date range applies to time tracked only; task counts are current totals (labelled in the UI).

## 6. Test results (after the final code edit)

| Check | Result |
| --- | --- |
| `tsc --noEmit` | 0 errors in Part 9 files; 38 pre-existing errors elsewhere (Part 4 task screens, Part 8 tests), unchanged count |
| ESLint (Part 9 files + tests) | 0 errors; 13 warnings in tests (return types on mocks). Pre-existing warnings in `tasks.ts`/`TenantNavigator.tsx` untouched |
| `npm test` | 28 suites passed, 2 skipped (live); **369 passed**, 9 skipped. Part 9: 6 suites, **80 tests** |
| `check:api-drift`, `check:permissions-drift` | OK (230 keys) |
| Release JS bundles | iOS 2,841,591 B, Android 2,850,107 B |
| Live API (`tests/integration/live-part9.test.ts`) | **5/5 passed** against the built backend on an isolated database (`task_management_mobile9_test`, port 4310, WhatsApp sender pointed at a dead port). Dashboard, workload and reports ran end to end: a report was queued twice with one key (same id), polled to COMPLETED, its data read and a download link validated. Attendance and leave: the QA workspace’s plan does not include those modules, so the test confirmed the server refuses them (403) exactly where the app hides them; the write flows were **not** exercised live. |

Not run: native iOS/Android builds, simulators or devices, real file sharing, staging. No QA account with
attendance/leave modules was available.

## 7. Native configuration

None added. No new dependencies. PDF/XLSX saving needs a file module (`react-native-blob-util`, **PROPOSED**).
GPS/camera permissions are not requested because the backend has no attendance evidence fields.

## 8. Fixes to earlier parts

- `src/features/tasks/api/tasks.ts`: `BASE` was `'/api/v1'`, which the transport rejects, so every task request failed at runtime (tests mocked the transport). Now `''`; `tests/integration/tasks/scopedApi.test.ts` expectations updated.
- Task detail sections (`TaskDetailScreen`, checklists, dependencies, relations, subtasks, time tracking) passed capability ids to `usePermission`, so every task action was hidden; they now use `useCapability`. Type errors dropped from 38 to 24 (all remaining are pre-existing).
- The Tasks tab (`fetchMyTasks`) did not send `workspaceId`, so it listed tasks from every workspace; it now sends it and filters rows to the confirmed workspace (new test in `tests/integration/tasks/scopedApi.test.ts`). `npm test`: 370 passed.

## 9. Remaining blockers

See `.ai/KNOWN_ISSUES.md` §28 (`MOB9-001..006`).
