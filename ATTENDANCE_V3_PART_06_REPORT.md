# Intellix.Bot — Attendance 3.0 Part 06: Advanced Attendance Calendar, Employee Timeline & Attendance Matrix Report

- **Date**: 2026-12-07
- **Branch**: `feat/mobile-app` (uncommitted local implementation; not pushed/deployed)
- **Status**: Implemented and verified across Prisma PostgreSQL schema & additive index migration (`20270107000000_attendance_calendar_matrix_indexes`), Backend Domain/DTO/Service/Controller/SavedViews, OpenAPI Contract (`contracts/api/openapi.json`), Web Frontend (`/attendance/calendar`, `/attendance/corrections`, `/attendance`), React Native Mobile Frontend (`AttendanceHistoryScreen`, `TeamAttendanceScreen`), unit tests, and sequential PostgreSQL 16 E2E suites.

---

## 1. Existing Working Features Skipped & Reused

Per governance rules ("Skip every feature already complete and working; reuse existing attendance records, sessions, punch events, shifts, leave calendars, policies and permissions; never create a separate attendance ledger or duplicate calendar backend"):
- **Attendance Calculation, Policy & Scheduling Engines (`Parts 01–04`)**: Reused existing `AttendanceRecord`, `AttendanceSession`, `AttendancePunchEvent`, `AttendanceVerificationReview`, `LeaveRequest`, `HrmsHolidayCalendar` / `HrmsHoliday`, `HrmsShiftDefinition` (including `splitSegments`), `HrmsShiftAssignment`, `HrmsRotationPattern`, `HrmsShiftRosterEntry` (`publishState` isolation), `HrmsWorkforceRequest`, `HrmsAttendancePeriod`, and `HrmsPayrollRetroAdjustment` via `AttendanceReconciliationService` and `AttendancePoliciesService`. No duplicate attendance ledger table or parallel payroll calculator was introduced.
- **Command Center Scoping, Caching & Event Bus (`Part 05`)**: Reused `AttendanceCommandCenterService` (`resolveScopedContextForModule`, `computeWithWorkspaceCache`, `loadEmployeesForFilterContext`, `loadScheduleContextRange`, `redactRecordForScopedActor`) rather than rebuilding RBAC scope resolution, cache epoch management, or coordinate redaction.
- **Saved Views & Preferences Storage**: Extended existing `SavedView` (`viewType = 'ATTENDANCE_CALENDAR'`) inside `ProductivityViewsModule` and `UserWorkspacePreference` (`lastViewState`) rather than introducing duplicate calendar-specific view/preference tables.
- **Deferred Roadmap Scopes Intentionally Untouched**: Full workforce bulk action workflows beyond existing `/attendance/bulk-correct` + matrix selection UI, physical hardware pull connectors, live field routing maps, Central Report Center redesign, and paid AI insights/Central Wallet billing (`DEC-215`) were intentionally left untouched.

---

## 2. Bugs Fixed & Hardening Added

1. **Duplicate Pending Regularization Request Bypass (`AttendanceService.submitCorrection`)**: Multiple overlapping `ATTENDANCE_REGULARIZATION` requests could previously be queued for the same `employeeId` + `targetDate`. Added an authoritative pre-check rejecting duplicate open requests with `409 Conflict` (`DUPLICATE_CORRECTION_REQUEST`), while persisting optional `correctionCategory` (`@MaxLength(40)`) in `CreateAttendanceCorrectionDto` / `HrmsWorkforceRequest.payload`.
2. **Bulk Regularization Period-Lock Reporting (`AttendanceService.bulkCorrect`) & Outbox Invalidation**: Updated `bulkCorrect` to return explicit `lockedByPeriod` and `retroAdjustmentCreated` flags alongside `lockedByPayroll` without silently mutating locked `HrmsAttendancePeriod` or `payrollLockedAt` days, and emitted `attendance.bulk_corrected` outbox invalidation events.
3. **Cache Invalidation on Attendance Period & Payroll Lock Events (`AttendanceCommandCenterService`)**: Extended outbox invalidation subscriptions to bump workspace cache epochs immediately on `hrms.attendance_period*` and `hrms.payroll*` lifecycle events so locked period badges update immediately across Command Center and Calendar/Matrix views.
4. **Saved Views Configuration Persistence & Isolation (`ProductivityViewsModule`)**: Added `'ATTENDANCE_CALENDAR'` to `CreateSavedViewDto`/`UpdateSavedViewDto`, persisted optional `configuration` JSON inside `ProductivityViewsService`, and isolated `ATTENDANCE_CALENDAR` (alongside `APPROVALS`) inside `ProductivityViewsController.listSavedViews` so calendar presets never pollute task views.
5. **Schedule Context Completeness & Rotation Expansion (`AttendanceCommandCenterService.loadScheduleContextRange`)**: Included `rotationPattern: true` on shift assignment queries and `departmentId`/`scopeType` on holiday queries so monthly calendars and matrices evaluate rotation cycles and scoped holidays accurately without N+1 queries.

---

## 3. Unified Attendance Calendar Data Engine

- **Zero-N+1 Batched Derivation (`AttendanceCalendarService` & `attendance-calendar.domain.ts`)**:
  - `deriveCalendarDayCell` classifies every cell unambiguously across `17` `CalendarDayStatus` states (`PRESENT`, `LATE`, `ABSENT`, `HALF_DAY`, `ON_LEAVE`, `HOLIDAY`, `WEEKLY_OFF`, `WFH`, `REMOTE`, `FIELD`, `ON_DUTY`, `MISSING_PUNCH`, `PENDING_VERIFICATION`, `PENDING_CORRECTION`, `NOT_CHECKED_IN`, `UPCOMING_SHIFT`, `NOT_SCHEDULED`) and `8` `CalendarDataOrigin` markers (`PERSISTED`, `DERIVED_ABSENT`, `UPCOMING_SHIFT`, `ON_LEAVE`, `HOLIDAY`, `WEEKLY_OFF`, `NOT_SCHEDULED`, `OUTSIDE_EMPLOYMENT`).
  - **Strict Future & Today Guard**: Future dates (`dateKey > todayKey`) are never marked `ABSENT` (classified `UPCOMING_SHIFT` / `ON_LEAVE` / `HOLIDAY` / `WEEKLY_OFF` / `NOT_SCHEDULED`), and today prior to shift completion resolves as `NOT_CHECKED_IN` / live state rather than `ABSENT`.
  - **Outside Employment Guard**: Dates prior to `joiningDate` or after `exitDate` resolve to `OUTSIDE_EMPLOYMENT` (`NOT_SCHEDULED`, `payableUnits: 0`).
  - **Standalone Attendance & HRMS Parity**: Operates cleanly in standalone Attendance workspaces without `hrms` enabled (`wsA2Id` verified in PostgreSQL E2E) while layering HRMS shifts, published rosters (`publishState !== 'DRAFT'`), split segments, rotation patterns, holiday calendars, `HrmsWorkforceRequest`s, and `HrmsAttendancePeriod` lock metadata when `hrms` is active.

---

## 4. Calendar Views, Display Modes & Yearly Heatmap

- **Views (`CALENDAR_VIEW_MODES`)**: `DAILY`, `WEEKLY`, `MONTHLY`, `YEARLY`, and `CUSTOM` (bounded `<= 367` days via `enumerateDateKeys`), plus Organization `MATRIX` (`getMatrix`).
- **6 Display Modes (`CALENDAR_DISPLAY_MODES`)**: `ATTENDANCE` (statuses & punch timestamps), `WORKING_HOURS` (net/expected/OT/undertime), `SHIFT` (shift code, overnight/split indicator, window), `LEAVE_HOLIDAY` (paid/unpaid leave duration mode, holiday name, comp-off), `VERIFICATION` (status, risk score, pending review count), and `PAYROLL` (payable units, period lock state).
- **Yearly Heatmap (`buildYearlyHeatmap`)**:
  - Supports all 8 metrics (`STATUS`, `WORK_HOURS`, `CONSISTENCY`, `LATE`, `OVERTIME`, `ABSENT`, `LEAVE`, `EXCEPTIONS`).
  - Handles leap years accurately (e.g., `2024` renders `366` days including `2024-02-29` Monday-aligned `weekIndex` columns).
  - Non-punitive semantics: approved leaves and holidays are never treated as absence or misconduct in consistency/absence metrics.

---

## 5. Organization Attendance Matrix & Pagination

- **Full-Period Summaries on Paginated Slices (`AttendanceCalendarService.getMatrix`)**:
  - Paginates scoped employees cleanly (`page`, `pageSize`) while loading and summarizing the entire requested month/range (`cells.length === full range daysCount`) for each visible employee row via `summarizeEmployeeCalendarPeriod` — preventing misleading partial-month totals.
  - Supports grouping (`NONE`, `DEPARTMENT`, `BRANCH`, `TEAM`, `SHIFT`), density (`COMPACT`, `STANDARD`, `COMFORTABLE`), column daily totals, and workspace cache (`computeWithWorkspaceCache`).

---

## 6. Daily Timeline, Raw vs Adjusted Audits & Policy/Payroll Integration

- **Chronological Interactive Timeline (`buildDailyTimelineSegments`)**:
  - Reconstructs daily segments across split-shift blocks (`SHIFT_SEGMENT`), unpaid inter-segment gaps (`SHIFT_GAP`), closed/open `WORK` sessions (`WORK_SESSION`), separated `PAID_BREAK` and `UNPAID_BREAK`, `PARTIAL_LEAVE` (`HALF_DAY`/`HOURLY`), punch events (`PUNCH_EVENT`), manual/regularization overrides (`MANUAL_ADJUSTMENT`), `OVERTIME`, `MISSING_PUNCH`, `VERIFICATION_ISSUE`, and `OFFLINE_EVENT`.
  - Preserves immutable `rawCheckInAt`/`rawCheckOutAt` timestamps alongside rounded/regularized `checkInAt`/`checkOutAt`, surfaces historical pinned `shiftVersion` + `policyVersionNumber`, exposes `payrollPeriod` status (`isLocked`), and indicates `crossesMidnight` for overnight shifts anchored to their operational date.
  - Returns `correctionPolicy` (submission window, monthly quota used/max, evidence requirement, `hasPendingCorrection`) and server-computed `contextualActions` (`canApproveRecord`, `canResolveDiscrepancy`, `canReviewVerification`, `canRequestCorrection`, `isPeriodLocked`).

---

## 7. Security, Privacy & Performance Safeguards

- **Strict RBAC & Tenant Isolation**: Uses `resolveScopedContextForModule`, validates `selectedEmployeeIds` and `departmentId`/`branchId`/`teamId`/`managerId` filters against visible scope (`403 FILTER_SCOPE_FORBIDDEN`), scopes accountless (`userId: null`) field workers correctly via `getVisibleEmployeeIdsForScope`, and blocks cross-workspace/cross-tenant access (`403`).
- **Coordinate Redaction (`redactRecordForScopedActor`)**: Raw GPS coordinates inside punch/location payloads remain masked (`coordinatesMasked: true`) unless the actor holds explicit coordinate-view authorization.
- **CSV Formula Injection Protection (`escapeCalendarCsvCell`)**: Prefixes values matching `/^[=+\-@\t\r]/` with `'` across both `buildEmployeeCalendarCsv` and `buildMatrixCalendarCsv`, and exports across the full scoped dataset (up to `2,000` employees) ignoring matrix pagination limits.
- **PostgreSQL 16 Additive Composite Indexes (`20270107000000_attendance_calendar_matrix_indexes`)**: Added 4 range/filter indexes on `leave_requests`, `hrms_shift_roster_entries`, and `hrms_workforce_requests` with companion rollback script in `backend/prisma/rollbacks/20270107000000_attendance_calendar_matrix_indexes.down.sql`.

---

## 8. API, Navigation & OpenAPI Contract Changes

- **Backend Endpoints (`HrController`, registered ahead of `:recordId` wildcard)**:
  - `GET /workspaces/:workspaceId/attendance/calendar/employee`
  - `GET /workspaces/:workspaceId/attendance/calendar/heatmap`
  - `GET /workspaces/:workspaceId/attendance/calendar/matrix`
  - `GET /workspaces/:workspaceId/attendance/calendar/day-detail`
  - `GET /workspaces/:workspaceId/attendance/calendar/export` (`format=csv|json`)
  - `GET|POST /workspaces/:workspaceId/attendance/calendar/views` & `DELETE /workspaces/:workspaceId/attendance/calendar/views/:viewId`
  - `GET|PUT /workspaces/:workspaceId/attendance/calendar/preferences`
  - Extended `POST /workspaces/:workspaceId/attendance/corrections` (`correctionCategory`, `409 DUPLICATE_CORRECTION_REQUEST`) & `POST /workspaces/:workspaceId/attendance/bulk-correct` (`lockedByPeriod`, `retroAdjustmentCreated`, outbox `attendance.bulk_corrected`)
- **Navigation & Route Access**: Added `attendance-calendar` (`/attendance/calendar`, order `225`) in `navigation-registry.constant.ts`, Web `navigation-fallback.ts`, and `route-access.ts`.
- **OpenAPI & Mobile Client**: Exported updated `contracts/api/openapi.json` via `export-openapi.ts` and synced `mobile-frontend/src/api/generated/openapi.ts`.

---

## 9. Web & Mobile Frontend Implementation Status

- **Web Frontend (`web-frontend/`)**:
  - Created `src/components/attendance/calendar/` (`calendarStatusConfig.ts`, `CalendarSummaryAndLegend.tsx`, `EmployeeCalendarGrid.tsx`, `YearlyHeatmapGrid.tsx`, `OrganizationAttendanceMatrix.tsx`, `index.ts`).
  - Created `src/app/attendance/calendar/page.tsx`: Month/Week/Day/Year Heatmap/Custom/Organization Matrix views, Prev/Today/Next & date controls, 6 Display Modes, customizable indicators, collapsible multi-dimensional filters, Saved Views CRUD, Workspace Display Preferences, `/realtime` subscription updates, Bulk Regularization modal (respecting locked periods with confirmation notice), full CSV export, and `@media print` summary view.
  - Upgraded `src/components/attendance/command-center/EmployeeAttendanceDrawer.tsx` (Overview + Interactive Timeline tabs powered by `getAttendanceCalendarDayDetail`, raw vs adjusted timestamps, period lock badge, shift/policy version, leave/correction history, deep-linked `Request Correction` CTA) and `src/app/attendance/corrections/page.tsx` (URL prefill + `correctionCategory` + optional `employeeId`), plus added Calendar shortcut link in `src/app/attendance/page.tsx`.
  - Extended `src/lib/api/hr.api.ts` and added `tests/unit/attendance-v3-part06.test.ts`.
- **Mobile Frontend (`mobile-frontend/`)**:
  - Updated `src/config/api.ts` and `src/features/attendance/api.ts` (extended status labels/semantics, Part 06 calendar/matrix/day-detail/corrections Zod schemas & fetchers, and `buildCalendarMonthGrid`).
  - Created `src/features/attendance/components/AttendanceCalendarPanel.tsx` (Mon–Sun monthly calendar grid with horizontal swipe + Prev/Today/Next buttons, KPI strip, offline-cached view + `<SyncNotice>`, Daily Detail & Interactive Timeline modal, and Correction Submission modal with category/work-mode/duplicate/quota error handling) and `src/features/attendance/components/TeamMatrixPanel.tsx`.
  - Upgraded `AttendanceHistoryScreen.tsx` (Calendar / Punch list / Corrections mode switcher preserving verification evidence inspection & appeals + realtime refresh) and `TeamAttendanceScreen.tsx` (Daily Board / Team Matrix switcher with cell inspection modal).
  - Extended `tests/unit/part9/attendance-leave.test.ts`.

---

## 10. Actual Test & Build Results (Verified Post-Final Code & Schema Edits)

| Scope | Command | Outcome | Observed Counts |
| --- | --- | --- | --- |
| **Prisma & Migrations** | `npx prisma validate`, `npx prisma migrate status` (`task-5126`, `task-5182`) | **PASS** | `schema.prisma` (`10,779` lines) valid; `64` migrations up to date on both `task_management_hierarchy_test` and `task_management_location_intel_test` |
| **Backend Types, OpenAPI & Build** | `npm run typecheck` (`task-5126`); `npm run build` + `export-openapi.ts` (`task-5145`) | **PASS** | `tsc --noEmit` `0` errors; `nest build` `0` errors; OpenAPI written to `contracts/api/openapi.json` |
| **Backend Unit Batch** | `npx jest test/unit/hr/... test/unit/hrms/... test/unit/{attendance-platform-integration,realtime-notifications,hrms-workforce,part1..3,part08a}.spec.ts --runInBand` (`task-5159`) | **PASS** | **14/14 suites, 127/127 tests PASS** |
| **PG16 E2E Batch 1 (Parts 01–06)** | Sequential `npx jest --config ./test/jest-e2e.json` (`task-5167`) | **PASS** | **6/6 suites, 25/25 tests PASS** (`part06` `3/3`, `part05` `3/3`, `part04` `6/6`, `part03` `4/4`, `part02` `6/6`, `part01` `3/3`) |
| **PG16 E2E Batch 2 (HRMS/Platform/Location)** | Sequential `npx jest --config ./test/jest-e2e.json` (`task-5182`) | **PASS** | **5/5 suites, 28/28 tests PASS** (`workforce-v2` `5/5`, `platform-ecosystem` `4/4`, `hrms-attendance-deep-integration` `5/5`, `hrms-attendance-v2-deep-integration` `4/4`, `location-intelligence-postgres` `10/10`) |
| **Web Frontend** | `npm run typecheck`, `npm run test`, `npm run build` (`task-5123`) | **PASS** | `tsc --noEmit` `0` errors; `node --test` **46/46 suites, 241/241 tests PASS** (`0` failed, `0` skipped); `next build` (`Next.js 14.2.35`) `119` route entries, `0` errors |
| **Mobile Frontend** | `generate:api`, `check:api-drift`, `check:permissions-drift`, targeted `eslint`, `npm run typecheck`, `npm test -- --runInBand` (`task-5155`) | **PASS (12 skipped by config)** | API drift OK; Permissions drift `300/300` OK; targeted ESLint `0` errors (`3` minor warnings); `tsc --noEmit` `0` errors; Jest **64 suites passed, 12 skipped (`64 of 76 total`); 1,079 tests passed, 72 skipped (`1,151 total`)** |

---

## 11. Remaining Blockers & Follow-Ups

1. **Interactive Web & Mobile Live QA (`ATT-V3-P6-001`)**: Signed-in interactive browser walkthrough of `/attendance/calendar` (Month/Week/Day/Year Heatmap/Custom/Organization Matrix, 6 display modes, indicator toggles, multi-dimensional filters, saved views, preferences, realtime updates, sticky scrolling, print summary, `EmployeeAttendanceDrawer` Timeline tab, deep-linked `/attendance/corrections` modal) and native iOS/Android manual verification of `AttendanceHistoryScreen` (Calendar swipe, Day Timeline modal, Correction Request modal) & `TeamAttendanceScreen` (Team Matrix tab) remain deferred (no Playwright/Detox E2E runner installed per `REL-BLK-002`).
2. **Local Dev & Production Database Migration (`ATT-V3-P6-002`)**: Apply `cd backend && npx prisma migrate deploy` onto `task_management_dev` (preserving existing data per `AGENTS.md` §4) so migration `20270107000000_attendance_calendar_matrix_indexes` (`64` total) is active locally before booting dev servers, and deploy backend only after git commit & push via `infrastructure/deploy/deploy-backend.sh`.
3. **Deferred Attendance 3.0 Scopes (`ATT-V3-P6-003`)**: Full-workforce bulk operation suites beyond `/attendance/bulk-correct` selection, physical hardware pull connectors, live field routing, Central Report Center redesign, and paid AI/Central Wallet features (`DEC-215`) remain outside Part 06 scope.
