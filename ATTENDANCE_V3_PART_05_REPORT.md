# Intellix.Bot — Attendance 3.0 Part 05: Advanced Attendance Command Center & Live Workforce Dashboard Report

- **Date**: 2026-12-07
- **Branch**: `feat/mobile-app` (uncommitted local implementation; not pushed/deployed)
- **Status**: Implemented and verified across Prisma PostgreSQL schema & additive index migration (`20270106000000_attendance_command_center_indexes`), Backend Domain/DTO/Service/Controller/Dashboards/Realtime Gateway, OpenAPI Contract (`contracts/api/openapi.json`), Web Frontend (`/attendance`, `/attendance/reports`, `/dashboards`), React Native Mobile Frontend, unit tests, and PostgreSQL 16 E2E suites.

---

## 1. Existing Working Features Skipped

Per governance rules ("Upgrade existing screens instead of creating duplicate dashboards; skip everything already complete and working"), the following existing subsystems were reused directly without recreation:
- **Authoritative Attendance Capture, Policy & Scheduling Engines (`Parts 01–04`)**: `AttendanceService` (`runWithEmployeeLock`, multi-session state, geofence, QR, selfie, offline sync), `AttendanceVerificationService`, `AttendanceReconciliationService`, `AttendancePoliciesService`, `AttendanceCalculator`, and `HrmsSchedulingService` (approved shifts, published rosters, rotations, leave integration, and holidays).
- **Widget Layout Persistence & Dashboard Architecture (`DashboardsModule`)**: Reused existing `UserDashboardLayout`, `DashboardLayoutService`, `DashboardStatisticsService`, and `DASHBOARD_REGISTRY` eligibility rules rather than introducing separate dashboard layout tables or bypassing RBAC dashboard gating.
- **Realtime Transport & Outbox Bus (`EventsModule` & `RealtimeModule`)**: Extended existing `OutboxService` and `RealtimeGateway` (`workspace:<id>` + `user:<id>` invalidation envelopes) rather than creating a parallel WebSocket server.
- **Permission Catalog & Scope Resolvers (`RbacModule`)**: Reused existing `AuthorizationService` (`resolveUserSecurityContext`, `getEffectiveScope`) and `EmployeesService` (`getVisibleEmployeeIdsForScope`, `getVisibleUserIdsForScope`) rather than hardcoding role strings.
- **Deferred Roadmap Scopes Intentionally Untouched**: Full monthly attendance calendar/timeline grid, hardware pull-polling connectors, field workforce live map/routing, Central Report Center engine changes, and paid AI insights/billing.

---

## 2. Bugs Fixed

1. **Hardcoded `take: 250` Truncation on `GET /attendance` & `/attendance/reports`**: `AttendanceService.listAttendance` previously hardcoded `take: 250`, silently dropping historical and multi-employee rows across large teams and date ranges. Replaced with `Math.min(5000, Math.max(1, Number(query?.limit) || (query?.from || query?.to ? 5000 : 1000)))`, exposed optional `limit` on `HrController.listAttendance` + `hrApi.listAttendance`, and updated Web `/attendance/reports` (`limit: 5000`) while adding full server-paginated `/attendance/command-center/records`.
2. **Missing Realtime Outbox Invalidation on Break, Manual Update, Offline Sync & Review Actions**: `AttendanceService` (`startBreak`, `endBreak`, `manualUpdate`, `resolveDiscrepancy`, `syncOfflineEvents`) and `AttendanceVerificationService` (`decideVerificationReview`) did not emit Command Center cache-invalidation outbox events (`attendance.break_started`, `attendance.break_ended`, `attendance.manual_updated`, `attendance.exception.resolved`, `attendance.offline_synced`, `attendance.verification.decided`), leaving live boards stale until polling.
3. **Missing `branchId` & Direct User Target Delivery on Attendance WebSocket Envelopes**: Updated `RealtimeGateway` (`invalidationOnly: true` preserved) to include `branchId` on workspace invalidation envelopes and emit direct `user:${event.data.userId}` invalidations for `attendance.*` / `leave.*` events.
4. **Prisma Validation Fix on Truncated Tail in `schema.prisma`**: Restored truncated trailing lines (`AutomationStepRun`, `AutomationStepAttempt`, `AutomationEventInbox`, `AutomationSchedule`, etc.) from the intact generated schema copy and verified `npx prisma validate` and `npx prisma generate` (`v5.22.0`).
5. **Query DTO Whitelist (`forbidNonWhitelisted`) & Mobile Test Lint Fix**: Declared optional `format?: 'json' | 'csv'` on `AttendanceCommandCenterQueryDto` for `/export?format=csv`, and fixed `import/order` in `mobile-frontend/tests/unit/part9/dashboards-workload.test.ts`.

---

## 3. Command Center Architecture & Features Added

- **Permission-Driven Experience Mode Resolution (`resolveAttendanceExperienceMode` in `attendance-command-center.domain.ts`)**:
  - Dynamically derives `EMPLOYEE`, `MANAGER`, `HR_ADMIN`, or `EXECUTIVE` experience modes from effective `AuthorizationService` permissions and data scopes without hardcoded role checks (`isSelfServiceOnly`, `canViewOrgBreakdown`, `canViewAnalytics`, `canViewDeviceHealth`, `canExport`, `canManagePolicies`, `canManageSettings`, `canApproveRequests`, `canResolveExceptions`, `canManualOverride`).
- **Centralized Scoped Aggregation & Caching (`AttendanceCommandCenterService`)**:
  - **Endpoints (`HrController`, registered ahead of `:recordId` parameterized routes)**:
    - `GET /workspaces/:workspaceId/attendance/command-center/overview`
    - `GET /workspaces/:workspaceId/attendance/command-center/live-board`
    - `GET /workspaces/:workspaceId/attendance/command-center/activity-feed`
    - `GET /workspaces/:workspaceId/attendance/command-center/org-breakdown`
    - `GET /workspaces/:workspaceId/attendance/command-center/analytics`
    - `GET /workspaces/:workspaceId/attendance/command-center/exceptions`
    - `GET /workspaces/:workspaceId/attendance/command-center/records`
    - `GET /workspaces/:workspaceId/attendance/command-center/export?format=json|csv`
    - `GET /workspaces/:workspaceId/attendance/command-center/filters`
    - `GET /workspaces/:workspaceId/attendance/command-center/employees/:employeeId`
  - **20+ Live Metrics & KPIs (`buildLiveWorkforceAndMetrics`)**: Active headcount, scheduled expected headcount (excluding leaves/holidays/off-days/pre-join/exited employees), checked-in, currently working, on break, checked-out, not yet checked in, absent, late arrivals, early departures, remote/WFH, field/on-duty, attendance rate, compliance rate, on-time arrival rate, average login/logout times, pending exceptions/approvals, unverified/flagged count, and device sync failures.
  - **14 Server-Side Analytics Datasets (`buildCommandCenterAnalytics`)**: Daily/weekly/monthly attendance trend, work-hours & overtime stacked breakdown, 24-hour active/break/late/expected hourly availability, punctuality bands, leave & absence reason distribution, work-mode split, capture-source breakdown, verification-status split, department compliance vs rate leaderboard, weekday attendance pattern, shift coverage & adherence, break-category utilization, exception backlog aging, and risk distribution.
  - **Unified Prioritized Exception Inbox (`buildUnifiedExceptionInbox`)**: Consolidates verification reviews, open attendance discrepancies, pending regularizations, leave requests (`HOURS` / partial / full), pending trusted-device requests, and unclosed `MISSING_PUNCH` alerts with `CRITICAL`/`HIGH`/`MEDIUM`/`LOW` severity prioritization and deep-link/inline resolution actions.
  - **Workspace Cache Epoch & Outbox Invalidation**: Redis + in-memory bounded epoch cache (`getWorkspaceEpoch`, `bumpWorkspaceCacheEpoch`) invalidated immediately via `OutboxService` events (`fresh=true` bypass supported).

---

## 4. Security, Privacy & Performance Safeguards

- **Strict Multi-Tenant, Hierarchy & Filter-Scope Enforcement**: Rejects out-of-scope `employeeId`, `departmentId`, `branchId`, `teamId`, or `managerId` filter requests with `403 FILTER_SCOPE_FORBIDDEN`; scopes all employees (including accountless `userId: null` field workers) via `getVisibleEmployeeIdsForScope` + `getVisibleUserIdsForScope` without leaking out-of-scope totals in org breakdowns.
- **Coordinate & Evidence Redaction (`canViewRawCoordinates`)**: Strips raw GPS coordinates (`coordinatesMasked: true`) and sensitive selfie paths from multi-employee list views and for actors lacking `ATTENDANCE_MANAGE` / `LOCATION_INTEL_LIVE_VIEW` (or restricted by `locationPolicy.coordinateViewerRoles`).
- **Spreadsheet Formula Injection Guard (`exportRecords`)**: Escapes CSV cell values beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'`.
- **PostgreSQL Query Performance Indexes (`20270106000000_attendance_command_center_indexes`)**: Added 8 additive composite indexes across `attendance_records`, `attendance_sessions`, `attendance_punch_events`, and `attendance_verification_reviews`.

---

## 5. Customizable Dashboards & Realtime Integration

- **9 Command Center Widgets (`dashboard-widget-registry.constant.ts`)**: Added `att_self_service_hero`, `att_command_kpis`, `att_live_workforce_board`, `att_realtime_activity_feed`, `att_exception_inbox`, `att_org_breakdown`, `att_analytics_suite`, `att_device_sync_health`, and `att_records_table`, plus the new `'ATTENDANCE_COMMAND_CENTER'` perspective in `DashboardLayoutService` (`UserDashboardLayout` optimistic concurrency revision `409` checks & RBAC widget filtering) while preserving `DASHBOARD_REGISTRY` compatibility.
- **HR Overview Enrichment (`DashboardStatisticsService.buildHrAttendanceOverview`)**: Injected optional `AttendanceCommandCenterService` last in constructor (`DashboardsModule` importing `forwardRef(() => HrModule)`) to enrich `HR_ATTENDANCE_OVERVIEW` with `commandCenter` metrics without altering existing summary keys.

---

## 6. Web & Mobile Implementation Status

- **Web Frontend (`web-frontend/`)**:
  - Added 12 modular components + barrel in `src/components/attendance/command-center/`: `CommandCenterFilterBar.tsx`, `CommandCenterKpisWidget.tsx`, `EmployeeSelfServiceCommandWidget.tsx`, `LiveWorkforceBoardWidget.tsx`, `RealtimeActivityFeedWidget.tsx`, `OrgBreakdownWidget.tsx`, `DeviceAndPayrollHealthWidget.tsx`, `AttendanceExceptionInboxWidget.tsx`, `AttendanceAnalyticsWidget.tsx`, `AttendanceRecordsTableWidget.tsx`, `EmployeeAttendanceDrawer.tsx`, `AttendanceLayoutCustomizerModal.tsx`, `index.ts`.
  - Upgraded `src/app/attendance/page.tsx` into the role-aware customizable Command Center with WebSocket `/realtime` invalidation listeners (+ polling fallback), global preset/org/search filters, live status pills, inspector drawer (`EmployeeAttendanceDrawer`), CSV export, and layout customization modal — while keeping Part 01–04 GPS/QR/selfie/policy/discrepancy workflows intact.
  - Updated `src/lib/api/hr.api.ts`, `src/lib/api/dashboards.api.ts`, `src/app/attendance/reports/page.tsx` (`limit: 5000`), `src/components/dashboards/DashboardRoleViews.tsx`, `src/components/dashboards/CustomizableDashboardCanvas.tsx`, and added `tests/unit/attendance-v3-part05.test.ts`.
- **Mobile Frontend (`mobile-frontend/`)**:
  - Regenerated `src/api/generated/openapi.ts` (`check:api-drift` OK) and updated `src/config/api.ts`, `src/features/attendance/api.ts` (Zod schemas & fetchers for Overview, Live Board, Org Breakdown, Exceptions, Employee Detail).
  - Upgraded `TodayAttendanceCard.tsx` (shift target window, policy breakdown, compact progress cues) and `AttendanceHomeScreen.tsx` (7-day self-service summary, upcoming holiday banner, pending requests & trusted-device summary).
  - Upgraded `TeamAttendanceScreen.tsx` (Live Working / On Break / Late / Absent KPI strip, Live Status pills, Department/Org Unit Breakdown rows, Unified Exception Inbox badges, and Employee Attendance Detail modal).
  - Upgraded `src/features/dashboards/useHomeDashboard.ts` & `HomeDashboard.tsx` (added `attendance.` & `leave.` to `HOME_REALTIME_PREFIXES` and `commandCenterOverview` live stats).
  - Extended `tests/unit/part9/attendance-leave.test.ts` and `tests/unit/part9/dashboards-workload.test.ts`.

---

## 7. API & Database Changes

- **Migration & Rollback (`backend/prisma/`)**:
  - `backend/prisma/migrations/20270106000000_attendance_command_center_indexes/migration.sql` (+ `backend/prisma/rollbacks/20270106000000_attendance_command_center_indexes.down.sql`): adds 8 composite indexes on `attendance_records`, `attendance_sessions`, `attendance_punch_events`, and `attendance_verification_reviews`.
- **Endpoints (`HrController`, `DashboardsController`, `contracts/api/openapi.json`)**:
  - `GET /workspaces/:workspaceId/attendance/command-center/{overview,live-board,activity-feed,org-breakdown,analytics,exceptions,records,export,filters,employees/:employeeId}`
  - `GET /workspaces/:workspaceId/attendance?limit=...` (cap lifted to `5000`)
  - `GET|PUT|POST /workspaces/:workspaceId/dashboards/layout` (supports `perspective=ATTENDANCE_COMMAND_CENTER`)
  - `GET /workspaces/:workspaceId/dashboards/overview?perspective=HR_ATTENDANCE_OVERVIEW` (adds optional `commandCenter` summary bundle)

---

## 8. Actual Test Results (Verified Post-Final Code & Schema Edits)

| Scope | Command | Outcome | Observed Counts |
| --- | --- | --- | --- |
| **Prisma & Migrations** | `npx prisma validate`, `npx prisma generate`, `npx prisma migrate status` (`task-4604`, `task-4624`) | **PASS** | `schema.prisma` valid; Prisma Client `v5.22.0` generated; `63` migrations up to date on `task_management_hierarchy_test` (`63` also deployed on `task_management_location_intel_test`) |
| **Backend Types, OpenAPI & Build** | `npm run typecheck`, `npm run build` (`task-4610`); `export-openapi.ts` (`task-4520`) | **PASS** | `tsc --noEmit` `0` errors; `nest build` `0` errors; OpenAPI exported to `contracts/api/openapi.json` |
| **Backend Unit Suites** | `npx jest test/unit/hr/ test/unit/realtime-notifications.spec.ts --runInBand` & `npx jest test/unit/part1-role-dashboard-navigation.spec.ts test/unit/part2-dashboards-engine.spec.ts test/unit/part3-dashboard-ecosystem.spec.ts test/unit/attendance-platform-integration.spec.ts --runInBand` (`task-4629`) | **PASS** | **10/10 suites, 99/99 tests PASS** (`6/6` `53/53` + `4/4` `46/46`) |
| **Backend Part 05 PG16 E2E** | `npx jest --config ./test/jest-e2e.json test/e2e/attendance-v3-part05-postgres.e2e-spec.ts --runInBand` (`task-4624`) | **PASS** | **1/1 suite, 3/3 tests PASS** (permission modes, `FILTER_SCOPE_FORBIDDEN` `403`, cross-workspace isolation, live punch/break/checkout/remote + coordinate masking + dashboard overview, `>250` truncation removal & page 11 pagination, formula-safe CSV export, layout RBAC & `409` optimistic lock) |
| **Full Sequential Attendance, HRMS & Location PG16 Regression** | `npx jest --config ./test/jest-e2e.json ... --runInBand` (`task-4624`, `task-4629`, `task-4635`) | **PASS** | **9/9 Attendance/HRMS suites (`40/40` tests PASS)** on `task_management_hierarchy_test` (`part05` `3/3`, `workforce-v2` `5/5`, `hrms-attendance-deep` `5/5`, `part04` `6/6`, `part03` `4/4`, `part02` `6/6`, `part01` `3/3`, `platform-ecosystem` `4/4`, `hrms-attendance-v2-deep` `4/4`) + **1/1 `location-intelligence-postgres` suite (`10/10` tests PASS)** on `task_management_location_intel_test` (**10/10 suites, 50/50 tests PASS**) |
| **Web Frontend** | `npm run typecheck`, `npm run test`, `npm run build` (`task-4542`, `task-4554`) | **PASS** | `tsc --noEmit` `0` errors; `node --test` **45/45 suites, 237/237 PASS** (`0` failed, `0` skipped); Next.js `14.2.35` build `112/112` pages `0` errors |
| **Mobile Frontend** | Targeted `eslint`, `check:api-drift`, `check:permissions-drift`, `npm run typecheck`, `npm test -- --runInBand` (`task-4609`) | **PASS (12 suites skipped by config)** | Targeted ESLint `0` errors (`3` warnings in mock test helpers); API drift OK; Permissions drift `300/300` OK; `tsc --noEmit` `0` errors; Jest **64 suites passed, 12 skipped (`64 of 76 total`); 1,078 tests passed, 72 skipped (`1,150 total`)** |

---

## 9. Remaining Blockers & Follow-Ups

1. **Interactive Web & Mobile Live QA (`ATT-V3-P5-001`)**: Signed-in manual walkthrough of `/attendance` Command Center (filters, live WebSocket punch/break updates, layout customizer, employee drawer, 14 analytics charts, CSV export, light/dark themes) and Mobile `AttendanceHomeScreen` / `TeamAttendanceScreen` / `HomeDashboard` remains deferred (no Playwright/Detox E2E runner installed per `REL-BLK-002`).
2. **Local Dev & Production Database Migration (`ATT-V3-P5-002`)**: Apply `npx prisma migrate deploy` onto `task_management_dev` (never `migrate reset`) before starting local dev servers so all `63` migrations are synced, and deploy backend only after git commit & push via `infrastructure/deploy/deploy-backend.sh` (`AGENTS.md` §4).
3. **Deferred Attendance 3.0 Scopes (`ATT-V3-P5-003`)**: Full monthly calendar grid view, hardware biometric pull-sync connectors, field workforce live routing, Central Report Center changes, and AI insights/billing remain deferred to subsequent Parts.
