# Intellix.Bot — Complete Attendance Module Inspection & Technical Audit

**Audit Date:** 2026-12-06  
**Scope:** End-to-end inspection of the Attendance Module across Backend (`backend/`), Web Frontend (`web-frontend/`), Mobile Frontend (`mobile-frontend/`), Prisma PostgreSQL schema & migrations (`backend/prisma/`), Super Admin, and cross-module integrations (HRMS, Location Intelligence, Tasks & Time Tracking, Approvals, Notifications, Automation Studio, Reports/Dashboards, Modular Billing & Central Wallet).  
**Constraint:** Read-only inspection and non-destructive verification. No application files, schemas, or development databases were modified during this audit.

---

## 1. Executive Summary

Intellix.Bot implements an ambitious multi-channel **Attendance 2.0** platform spanning core punch capture (`HrModule`), shift/holiday/roster/period-closing/payroll integration (`HrmsModule`), GPS geofencing (`LocationIntelligenceModule`), dynamic QR kiosks, biometric push webhooks, offline replay, Web dashboards, React Native mobile apps, and Super Admin controls.

Architectural boundaries between domain calculation (`attendance-calculator.ts`), reconciliation (`attendance-reconciliation.service.ts`), multi-channel verification (`attendance-channels.service.ts`), automation (`attendance-automation.service.ts`), and monthly payroll period closing (`hrms-attendance-period.service.ts`) are structurally sound and backed by passing Postgres-backed E2E suites (4/4 suites, 18/18 tests) and backend unit suites (8/8 suites, 93/93 tests).

**However, the module is NOT yet production-safe without critical fixes.** Our inspection verified several high-severity defects across security, concurrency, calculation integrity, and UI execution:

1. **Critical Geofence Security Bypass:** `AttendanceService.checkIn` and `checkOut` accept a client-supplied `dto.insidePlace` boolean (`hr.dto.ts:136`). Sending `insidePlace: true` without coordinates bypasses both `GPS_LOCATION_REQUIRED` and `GEOFENCE_OUTSIDE_BLOCKED` (`attendance.service.ts:553-609`, `849-868`).
2. **Broken Per-Employee Transaction Lock:** `AttendanceService.runWithEmployeeLock` (`attendance.service.ts:173-185`) acquires `pg_advisory_xact_lock` inside `this.prisma.$transaction(async (tx) => ...)`, but invokes `fn()` which queries `this.prisma.*` outside the `tx` client, breaking atomicity and rollback safety under concurrent punches.
3. **Critical Payroll Overpayment & Missing Absence Generation:** Both `HrmsAttendancePeriodService` (`hrms-attendance-period.service.ts:338-343`) and `HrmsPayrollRunsService.calculateRun` (`hrms-payroll-runs.service.ts:867-894, 945`) pay **1.0 payable day** for scheduled working days that have no `AttendanceRecord` and no leave. Furthermore, `attendance.absent` is registered in `notification-event-registry.ts:2542` and `attendance-automation.service.ts:114` but has **zero emitters** in the backend. Additionally, when no locked period snapshot exists, `HrmsPayrollRunsService` pays raw `overtimeMinutes` plus unapproved/requested OT (`requestedMinutes`) instead of `approvedOvertimeMinutes`.
4. **Web Runtime Crash on `/attendance/employees`:** `web-frontend/src/app/attendance/employees/page.tsx:33-60` calls `useMemo(...)` inside `useEffect(...)` (Rules of Hooks violation) and duplicates the declaration at line 89, crashing when navigating to `/attendance/employees`.
5. **Broken Multi-Session Breaks & Check-In State:** A second check-in on the same day does not clear the prior `checkOutAt` timestamp (`attendance.service.ts:627, 654-667`), causing `startBreak` (`attendance.service.ts:998-1009`) to fail with `NO_ACTIVE_CHECKIN` and hiding Check-Out / Break controls in Web (`attendance/page.tsx:114-116`).
6. **Incomplete Multi-Channel Capture on Web & Mobile:** Web `/attendance/devices` renders a raw QR token string instead of a scannable QR graphic and lacks `try/catch` error handling; Mobile `TodayAttendanceCard` only passes `{notes, workMode}` and lacks GPS coordinates, QR camera scanning, selfie capture, offline queue replay integration into `useTodayAttendance`, and `/attendance/corrections` or workforce request flows.
7. **Governance / Rule Mismatch:** `AttendanceAutomationService` (`attendance-automation.service.ts:330-337`) still flags `attendance.central_wallet.v1` as `verified: true`, despite owner guidance deferring paid attendance notification wallet metering (`ATTENDANCE_CENTRAL_WALLET_POLICY_REF`).
8. **Mobile Test Failure:** `mobile-frontend/tests/unit/part9/hooks.test.ts:120` fails because `useTodayAttendance` queues offline punches with `notice.kind = 'info'` while the test asserts `'error'`.

---

## 2. Current Module Architecture

Intellix.Bot splits attendance responsibilities across three backend NestJS modules, two frontend applications, and one platform admin surface:

### 2.1 Backend Architecture (`backend/src/modules/`)

- **`HrModule` (`backend/src/modules/hr/hr.module.ts`) — Core Attendance & Legacy Leave Engine**
  - `HrController` (`controllers/hr.controller.ts`): Exposes workspace-scoped `/workspaces/:workspaceId/employees`, `/attendance/*`, and `/leave-requests/*` endpoints (50+ handlers). Note: route security and module entitlements are enforced **imperatively inside service methods** rather than via NestJS route decorators (`@UseGuards(JwtAuthGuard)` is at controller class level `hr.controller.ts:50`).
  - `AttendanceWebhookController` (`controllers/attendance-webhook.controller.ts`): Public/unauthenticated webhook receiver `@Controller('webhooks/attendance')` `@Post(':workspaceId/:adapterId')` protected by HMAC signature/secret verification inside `AttendanceChannelsService.ingestDeviceWebhook`.
  - `AttendanceCalculator` (`domain/attendance-calculator.ts`): Pure functional domain module computing workspace-local date keys, expected work minutes, grace periods, late/early departure minutes, paid vs. unpaid breaks, overtime (`rawOvertimeMinutes`), undertime, payable units (`0`, `0.5`, `1`), half-day thresholds, and discrepancy codes.
  - `AttendanceService` (`services/attendance.service.ts`): Stateful punch orchestrator handling check-in, check-out, breaks, offline batch sync, manual punches, corrections/regularization, discrepancy resolution, manager approval, punch event retrieval, bulk correction, missing-punch sweeps, location consent, retention purge, and attendance settings.
  - `AttendanceReconciliationService` (`services/attendance-reconciliation.service.ts`): Resolves operational date keys (including overnight shifts), active shifts (roster override > active `HrmsShiftAssignment` > workspace default), holidays, and approved leaves; runs `recalculateEmployeeDay`, workspace reconciliation sweeps, and HRMS payroll retro adjustments (`HrmsPayrollRetroAdjustment`).
  - `AttendanceChannelsService` (`services/attendance-channels.service.ts`): Manages QR terminals (`AttendanceQrTerminal`, HMAC-signed rotating tokens, `AttendanceQrNonce` replay protection), selfie uploads/downloads (`ATTENDANCE_SELFIE` file assets), biometric device adapters (`AttendanceDeviceAdapter`), badge credentials (`AttendanceEmployeeCredential`), sync logs (`AttendanceDeviceSyncLog`), and webhook ingestion.
  - `AttendanceAutomationService` (`services/attendance-automation.service.ts`): Registers 12 triggers/actions in Automation Studio (`ATTENDANCE_AUTOMATION_CAPABILITIES`), runs an in-process `setInterval` sweep (disabled when `NODE_ENV === 'test'`), checks repeat exceptions & upcoming shift reminders, bridges outbox events to Automation Studio, and creates `AttendanceCorrection` or `HrmsPayrollRetroAdjustment` via automation actions.
  - `LeaveService` (`services/leave.service.ts`): Core leave CRUD & approval on `LeaveRequest` (with `ApprovalEngineService` fallback, reporting-manager resolution, and `AttendanceRecord` `ON_LEAVE` synchronization).
  - `EmployeesService` & `employee-scope.helper.ts`: Employee CRUD, workspace member linking, and RBAC visibility filtering (`ALL`, `DEPARTMENT`, `TEAM`, `BRANCH`, `REPORTING`, `OWN`).

- **`HrmsModule` (`backend/src/modules/hrms/`) — Shifts, Holidays, Advanced Leave, Workforce Requests, Period Closing & Payroll**
  - `HrmsController` (`hrms/controllers/hrms.controller.ts`): Exposes `/workspaces/:workspaceId/hrms/*` routes for leave types/policies/balances/accruals/carry-forward/encashment/calendars/ICS, holiday calendars, shift definitions, shift assignments, roster grid, `HrmsWorkforceRequest` (`SHIFT_SWAP`, `OVERTIME`, `COMP_OFF`, `WFH`, `REMOTE_WORK`, `ATTENDANCE_REGULARIZATION`, `POLICY_EXCEPTION`), standalone HRMS attendance overview/reconcile/import, and monthly `HrmsAttendancePeriod` closing/locking/reopening.
  - `HrmsShiftsHolidaysService` (`hrms-shifts-holidays.service.ts`), `HrmsLeaveService` (`hrms-leave.service.ts`), `HrmsAttendancePeriodService` (`hrms-attendance-period.service.ts`), `HrmsPayrollRunsService` (`hrms-payroll-runs.service.ts`), `HrmsAutomationService` (`hrms-automation.service.ts`).

- **`LocationIntelligenceModule` (`backend/src/modules/location-intelligence/`)**
  - `LocationIntelController` & `LocationOperationsService`: Exposes `/location-intelligence/me/attendance/check-in` and `check-out`, evaluates proximity against `WorkspaceLocation` geofences (`5km` radius pre-filter + per-place radiusMeters), creates `LocationAttendanceStamp`, records `LocationConsent`, and exposes `isUserAuthorisedToTrack` schedule gate (`domain/schedule.ts`).

- **`SaasModule` (`backend/src/modules/saas/`)**
  - `EntitlementsService`, `SaasSeedService`, `PlatformSettingsService`, `OperationsService`, `CentralWalletService`: Enforces modular feature gates (`attendance`, `attendance_qr`, `attendance_selfie`, `attendance_geofencing`, `attendance_offline`, `attendance_corrections`, `attendance_overtime`, `attendance_automation`, `hrms_attendance_sync`), seat/device limits (`attendance_devices`, `attendance_automation_actions`), global kill-switches (`attendance.platform.*`), and Super Admin telemetry.

### 2.2 Frontend Architectures

- **Web Frontend (`web-frontend/src/`)**
  - Next.js 14 App Router (`src/app/attendance/**`, `src/app/leave/**`, `src/app/hrms/**`, `src/app/super-admin/**`).
  - Uses direct `apiClient` wrappers in `src/lib/api/hr.api.ts` (687 lines) and `src/lib/api/hrms.api.ts`, route protection in `src/lib/workspace/route-access.ts`, and sidebar entries in `src/lib/navigation/navigation-fallback.ts` (+ server navigation registry). Client-side React state (`useState`/`useEffect`), no Redux/React Query in Attendance pages.
- **Mobile Frontend (`mobile-frontend/src/`)**
  - React Native with Typed Navigation (`src/navigation/TenantNavigator.tsx`, `types.ts`), Zod-validated scoped API clients (`src/features/attendance/api.ts`, `src/features/leave/api.ts`, `src/features/hrms/api.ts`), capability evaluator (`src/access/capabilities.ts`), AsyncStorage response caching (`useCachedScopedQuery`), and offline punch queue (`attendanceOfflineService.ts` + `offline/outbox`).

### 2.3 Background Jobs & Schedulers
- **In-Process Timers Only (No Distributed BullMQ/Redis Cron Workers for Attendance):**
  - `AttendanceAutomationService` (`attendance-automation.service.ts:363`): `setInterval` sweep (skipped in `test`), NOT distributed-lock safe across multiple API replicas.
  - `HrmsAutomationService` (`hrms-automation.service.ts:177`): `setInterval` sweep covering missing punch alerts among 11 HR domains.
  - `LocationRetentionService` (`location-retention.service.ts:38`): `setInterval` every 6 hours (`6 * 3_600_000`) deleting old points/visits and purging coordinates on `LocationAttendanceStamp`.
- **Event Propagation:** Outbox pattern (`this.prisma.domainEvent` / `OutboxService`) -> `NotificationEngineService` & `AutomationRuntimeService` listener. Notice Redis (`127.0.0.1:6379`) is offline in the local dev environment (`ECONNREFUSED`).

---

## 3. Complete Existing Feature Inventory

| Domain / Feature | Implementation Summary & Actual Behavior | Limitations | Key Files |
|---|---|---|---|
| **Employee Attendance Dashboard** | Web `/attendance` shows Today Card (check-in/out, start/end break, work mode, QR token, selfie upload, optional GPS), 4 KPI cards, filterable log table, and privacy/consent panel. Mobile shows `TodayAttendanceCard` + recent 7-day history & `attendance-home` screen. | Web `myOpenRecord` (`attendance/page.tsx:116`) only matches `checkInAt && !checkOutAt` (breaks session 2+). Mobile `TodayAttendanceCard` has no QR/selfie/GPS capture. `DashboardStatisticsService` hardcodes `biometricDevices.available = false`. | `web-frontend/src/app/attendance/page.tsx`, `web-frontend/src/components/dashboards/DashboardRoleViews.tsx`, `mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx` |
| **Check-In & Check-Out** | Server computes local operational date key, verifies module entitlement, shift/holiday/leave, method allowlist, geofence, QR nonce, selfie asset, idempotency key; records `AttendancePunchEvent` & `AttendanceSession`; runs calculator. | **Critical:** `dto.insidePlace` bypasses GPS/geofence enforcement (`attendance.service.ts:553`). `runWithEmployeeLock` does not pass `tx` (`attendance.service.ts:173-185`). Second check-in leaves old `checkOutAt` populated. | `backend/src/modules/hr/services/attendance.service.ts`, `backend/src/modules/hr/dto/hr.dto.ts` |
| **Break Management** | `startBreak` / `endBreak` create/close `AttendanceSession` (`sessionType: 'BREAK'`). Tracks paid vs unpaid break allowance from shift/settings (`paidBreakMinutes`). | `startBreak` (`attendance.service.ts:999`) requires `checkOutAt: null`, so breaks fail (`NO_ACTIVE_CHECKIN`) after a 2nd session check-in same day. No break-type taxonomy (lunch/tea) or max-break duration alert. | `backend/src/modules/hr/services/attendance.service.ts:980-1100`, `backend/src/modules/hr/domain/attendance-calculator.ts:366-377` |
| **Multiple Check-In / Out Sessions** | `AttendanceSession` supports multiple `WORK` and `BREAK` rows linked to one daily `AttendanceRecord`. Calculator sums `WORK` sessions for net hours. | On 2nd `checkIn` same day, `AttendanceRecord.checkOutAt` is not reset to `null` (`attendance.service.ts:627, 654-667`), breaking active-session detection across both backend `startBreak` and Web `myOpenRecord`. | `backend/src/modules/hr/services/attendance.service.ts`, `attendance-calculator.ts` |
| **Working Hours & Overtime** | Calculates `grossMinutes`, `paidBreakMinutes`, `unpaidBreakMinutes`, `workMinutes` (`net`), `expectedMinutes`, `undertimeMinutes`, `rawOvertimeMinutes`, `approvedOvertimeMinutes`. Comp-off credit endpoint (`POST hrms/attendance/:recordId/comp-off`) and workforce `OVERTIME`/`COMP_OFF` requests exist. | **Payroll Bug:** `HrmsPayrollRunsService` adds `a.overtimeMinutes` + `requestedMinutes` when no period snapshot exists. Implicit break deduction has a cliff (`netWorked > breakMinutes * 2`, `attendance-calculator.ts:369-371`). Overtime cannot convert split night shifts natively if `isOvernight` flag is unset. | `backend/src/modules/hr/domain/attendance-calculator.ts`, `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts` |
| **Attendance Calendar & History** | Web `/attendance` displays tabular log filtered by date range, status, discrepancy, department, or employee (hard-capped at `take: 250`). Mobile `AttendanceHistoryScreen` shows flat list of past records + summary counts. HRMS Leave calendar supports `.ics` export (`GET hrms/leave/calendar.ics`). | **No visual monthly attendance calendar grid** on either Web or Mobile (`Attendance` UI is table/list only). `listAttendance` (`attendance.service.ts:450`) hardcodes `take: 250` with no cursor/pagination. | `backend/src/modules/hr/services/attendance.service.ts:450`, `web-frontend/src/app/attendance/page.tsx`, `mobile-frontend/src/features/attendance/screens/AttendanceHistoryScreen.tsx` |
| **Late Arrivals & Early Departures** | Calculator compares `firstCheckIn` vs `shiftStart + graceMinutes` -> `isLate`, `lateMinutes`; compares `lastCheckOut` vs `shiftEnd` -> `isEarlyDeparture`, `earlyDepartureMinutes`. Workspace `lateDeduction` rule converts repeated lates (`latesPerHalfDay` / `latesPerFullDay`) into payroll period adjustments. | Flex shifts require `flexCoreStart`/`flexCoreEnd`; otherwise `isLate` skips window comparison. Overnight fixed shifts fail date-key attribution if `isOvernight` boolean wasn't manually flagged even when `endTime <= startTime` (`attendance-reconciliation.service.ts:247`). | `attendance-calculator.ts`, `attendance-reconciliation.service.ts`, `hrms-attendance-period.service.ts` |
| **Shift Management & Scheduling** | HRMS supports 5 shift types (`FIXED`, `FLEXIBLE`, `ROTATIONAL`, `OVERNIGHT`, `SPLIT`), priority assignments (Employee > Team > Dept > Branch > Location), weekly roster grid (`GET/PUT hrms/roster`), shift allowances (`FLAT_PER_DAY`/`PER_HOUR`), and mobile read-only `HrmsShiftsScreen`. | `HrmsShiftsHolidaysService.upsertShift` omits `paidBreakMinutes`, `halfDayMinutes`, `flexCoreStart`, `flexCoreEnd`, `requiredMethods` in its DTO/upsert mapping and sets `isOvernight` only on `shiftType === 'OVERNIGHT'`. Split shift multi-window enforcement in calculator is absent (uses single `startTime`–`endTime`). | `backend/src/modules/hrms/services/hrms-shifts-holidays.service.ts`, `web-frontend/src/app/hrms/shifts/page.tsx`, `mobile-frontend/src/features/hrms/screens/HrmsShiftsScreen.tsx` |
| **Flexible & Overnight Shifts** | `isOvernight` triggers previous-day operational date attribution up to cutoff (`attendance-reconciliation.service.ts:247-251`). Flexible shifts calculate `expectedMinutes` without fixed-start late penalty outside core window. | Fixed/rotational shifts with `22:00–06:00` (`end <= start`) without `isOvernight: true` break across midnight. Core window (`flexCoreStart`/`flexCoreEnd`) exists in DB/calculator but cannot be configured via `HrmsShiftsPage` UI. | `attendance-reconciliation.service.ts:247-265`, `attendance-calculator.ts` |
| **Attendance Policies & Rules** | `WorkspaceSettings.attendanceSettings` stores work hours, working days, holidays, grace, half-day ratio, overtime, auto-checkout (`requireCheckoutAfterHours`), `geofenceEnforcement` (`WARN`/`BLOCK`/`FLAG_DISCREPANCY`), `selfieVerificationMode`, `qrVerificationMode`, `gpsMode`, `allowedMethods`, `offlineMaxAgeHours`, `lateDeduction`, `locationPolicy`. | Web `/attendance/settings` edits workspace rules well, but department/branch/team-specific attendance policies (distinct from shifts & location policies) do not exist. `autoCheckout` is only triggered via manual sweep or interval—no configurable punch-out imputation notification preference. | `web-frontend/src/app/attendance/settings/page.tsx`, `backend/src/modules/hr/services/attendance.service.ts` |
| **Holidays & Weekly Offs** | `HrmsHolidayCalendar` + `HrmsHoliday` (branch/location-scoped optional/national holidays) + `WorkspaceSettings.weeklyHolidays`. Working on holiday/weekly off sets `isHoliday`/`isWeeklyOff` and earns `compOff` eligibility (`comp-off` endpoint / workforce request). | Multiple holiday calendars exist per branch/location, but standalone workspaces without HRMS only use numeric `weeklyHolidays` array without named holiday support. | `backend/src/modules/hrms/services/hrms-shifts-holidays.service.ts`, `web-frontend/src/app/hrms/holidays/page.tsx` |
| **Leave Integration** | **Dual Leave Engines:** Legacy `LeaveService` (`/leave-requests/*`, `/attendance/leave`, Mobile `MyLeaveScreen`) AND HRMS Advanced `HrmsLeaveService` (`/hrms/leave/*`, `/hrms/leave`, Mobile `HrmsLeaveScreen`) with accruals, balances, ledgers, blackouts, sandwich rules, carry-forward, and encashment. | `LeaveService` has critical security & scope bugs (arbitrary `dto.employeeId`, `userId`-only visibility locking out accountless employees, hardcoded `0.25d` for `HOURLY`). Legacy `/attendance/leave` and `/leave` are decoupled from HRMS `HrmsLeaveBalance` deductions if HRMS leave types aren't synced. | `backend/src/modules/hr/services/leave.service.ts`, `backend/src/modules/hrms/services/hrms-leave.service.ts` |
| **Half-Day & Absence Calculation** | Calculator computes `HALF_DAY` when worked minutes fall between `halfDayMinutes` (or `expected * halfDayThresholdRatio`) and `expected`. Explicit `ABSENT` rows yield `payableUnits = 0`. | **Major Payroll Bug:** Unlogged scheduled workdays without an `AttendanceRecord` are NEVER auto-materialized as `ABSENT` by the sweep and are counted as `1.0` payable day in `HrmsAttendancePeriodService` & `HrmsPayrollRunsService`. | `hrms-attendance-period.service.ts:338-343`, `hrms-payroll-runs.service.ts:867-894, 945` |
| **Attendance Correction & Regularization** | **Dual Paths:** Core `/attendance/corrections` (creates `ApprovalRequest` `ATTENDANCE_CORRECTION`, updates `AttendanceRecord`, creates `HrmsPayrollRetroAdjustment` if payroll-locked) AND HRMS `HrmsWorkforceRequest` (`ATTENDANCE_REGULARIZATION`). Plus `resolve-discrepancy` and `bulk-correct`. | Mobile has **no UI** for `/attendance/corrections` (`api.ts` omits it; `HrmsSelfServiceScreen` only uses `HrmsWorkforceRequest`). Core `/attendance/corrections` and HRMS `workforce-requests` fragment user mental model & approval queues. | `backend/src/modules/hr/services/attendance.service.ts`, `web-frontend/src/app/attendance/corrections/page.tsx`, `hrms-shifts-holidays.service.ts` |
| **Approval Workflows** | Integrates with `ApprovalEngineService` for corrections, leave requests, and attendance period closing (`HrmsAttendancePeriod`). Individual record manager sign-off via `POST attendance/:recordId/approve`. | Mixed workflow routing: `attendance/manual` & `bulk-correct` bypass maker-checker approvals. Legacy `LeaveService` falls back to inline single-step approve if no workspace workflow rule matches. | `backend/src/modules/hr/services/attendance.service.ts`, `backend/src/modules/hrms/services/hrms-attendance-period.service.ts` |
| **Manual & Bulk Attendance** | Core `POST attendance/manual`, `POST attendance/bulk-correct`; standalone HRMS `POST hrms/attendance/import` (when Attendance module is NOT subscribed). | `hrApi.upsertManualAttendance` exists in Web API client (`hr.api.ts:505`) but has **no UI trigger** on `/attendance/*` (manual entry modal only exists in `/hrms/shifts` -> Attendance integration when Attendance is unsubscribed). | `web-frontend/src/lib/api/hr.api.ts:505`, `web-frontend/src/app/hrms/shifts/page.tsx:620` |
| **GPS & Geofencing / Multi-Location** | `WorkspaceLocation` stores coordinates & radiusMeters per office/branch. Backend evaluates Haversine distance on `checkIn`/`checkOut` and `LocationOperationsService.attendanceWithLocation`. | **Security Bug:** `dto.insidePlace` overrides server geofence (`attendance.service.ts:553`). `LocationOperationsService.attendanceWithLocation` (`425-436`) passes `insidePlace`/`locationFlags` instead of `latitude`/`longitude`/`method:'GPS'`, failing if no place is within 5km and omitting punch `locationData`. Mobile does not capture GPS inside `AttendanceHomeScreen`/`TodayAttendanceCard`. | `backend/src/modules/hr/services/attendance.service.ts`, `backend/src/modules/location-intelligence/services/location-operations.service.ts` |
| **QR & Biometric Attendance** | Dynamic HMAC-SHA256 QR tokens with configurable `rotationSeconds` (`AttendanceQrTerminal`) & single-use `AttendanceQrNonce`. Webhook push adapters (`AttendanceDeviceAdapter`), credential enrollment (`AttendanceEmployeeCredential`), sync logs (`AttendanceDeviceSyncLog`). | Web `/attendance/devices` renders **raw token text** instead of a `<canvas>`/`<svg>` QR code! Mobile has **no QR camera scanner** or kiosk mode. No active pull-polling drivers (ZKTeco/ESSL/Hikvision SDK)—only passive HTTP webhook push. | `backend/src/modules/hr/services/attendance-channels.service.ts`, `web-frontend/src/app/attendance/devices/page.tsx` |
| **Selfie Attendance** | `POST attendance/selfie` stores encrypted/private `ATTENDANCE_SELFIE` upload asset; authorized fetch via `GET attendance/selfie/:assetId`. Enforced by `selfieVerificationMode` (`OFF`, `OPTIONAL`, `REQUIRED_ON_SITE`, `REQUIRED_ALL`). | Web `/attendance` uses `<input type="file">` (file picker, not live webcam with liveness check). Mobile `TodayAttendanceCard` does not invoke camera or `workspaceAttendanceSelfie` endpoint (even though path is in `mobile-frontend/src/config/api.ts:363`). No face recognition / liveness check. | `attendance-channels.service.ts:288-380`, `web-frontend/src/app/attendance/page.tsx` |
| **Offline Sync** | Mobile `attendanceOfflineService.ts` persists punches in `offline/outbox` with `clientEventId` / `idempotencyKey`. Backend `POST attendance/offline-sync` validates `offlineMaxAgeHours` & detects timestamp/duplicate conflicts (`conflictStatus`). | `attendanceOfflineService.flushOfflineQueue` (`api.ts:150`) syncs via `OfflineSyncEngine` on network reconnect, while Web has no IndexedDB offline queue. Mobile `useTodayAttendance` sets `notice.kind = 'info'` on offline queue, breaking existing unit test assertion (`hooks.test.ts:120`). | `mobile-frontend/src/features/attendance/attendanceOfflineService.ts`, `backend/src/modules/hr/services/attendance.service.ts:2015-2250` |
| **Remote, Hybrid & Field Employees** | `workMode` (`ON_SITE`, `REMOTE`, `FIELD`, `WFH`), `allowRemoteCheckIn`, `allowWfh`, HRMS `WFH`/`REMOTE_WORK` workforce requests, and Location Intelligence `LocationAttendanceStamp` for field tracking. | No dedicated field check-in itinerary or client-site visit auto-attendance link (`Task -> LocationPlaceVisit -> AttendanceRecord` remains manually decoupled). | `attendance.service.ts`, `hrms-shifts-holidays.service.ts` |
| **Attendance Reports & Exports** | Web `/attendance/reports` computes metrics & downloads CSV in the browser. HRMS provides period closing register snapshots (`HrmsAttendancePeriodSnapshot`) and payroll register export. | **Severe Scalability Gap:** `/attendance/reports` aggregates client-side over `listAttendance()` which is capped at **250 rows** (`attendance.service.ts:450`)! Central Report Center (`ReportQueryEngineService`) has **NO Attendance report type** (explicitly excludes HR attendance at `report-query-engine.service.ts:2337`). No PDF/XLSX/scheduled attendance reports. | `web-frontend/src/app/attendance/reports/page.tsx`, `backend/src/modules/reports/services/report-query-engine.service.ts` |
| **Employee, Manager & Admin Controls** | Web Employees (crashes), Devices, Settings, Corrections, Period Closing (`HrmsPayrollRunsPage`), Super Admin `AttendanceAdminPage` (`platform/attendance/overview`, `platform/attendance/config`). Mobile `TeamAttendanceScreen` & `HrmsManagerHubScreen`. | `/attendance/employees` crashes with Rules-of-Hooks `useMemo`-in-`useEffect` bug. Super Admin cannot inspect/override individual workspace `AttendanceRecord`s or trigger cross-workspace sweeps directly from UI. | `web-frontend/src/app/attendance/employees/page.tsx`, `web-frontend/src/components/admin/pages/attendance.tsx`, `mobile-frontend/src/features/attendance/screens/TeamAttendanceScreen.tsx` |

---

## 4. Feature Status and Verification Matrix

Classification legend: `WORKING` (verified by executed test/build), `IMPLEMENTED` (code exists, runtime unverified), `PARTIAL` (incomplete), `BROKEN` (confirmed failure), `UI ONLY`, `BACKEND ONLY`, `MISSING`, `UNVERIFIED`.

| Feature | Backend | Web UI | Mobile UI | Overall Classification | Verification Evidence |
|---|---|---|---|---|---|
| Core Check-In / Check-Out | Exists (with geofence & lock bugs) | Exists (`session 2` state bug) | Exists (notes/mode only) | **PARTIAL / BROKEN (Multi-Session & Lock)** | E2E tests pass happy paths (`attendance-workforce-v2.e2e-spec.ts`); inspection confirms `insidePlace` bypass & session 2 `checkOutAt` bug |
| Break Start / End | Exists (fails session 2+) | Exists (`session 2` hidden) | Exists (`TodayAttendanceCard`) | **PARTIAL / BROKEN (Session 2+)** | Verified in `attendance.service.ts:999` & `attendance/page.tsx:116` |
| Multiple Daily Sessions | Exists (`AttendanceSession`) | Partial | Minimal | **PARTIAL** | `recalculateEmployeeDay` sums sessions, but `checkIn` fails to clear `checkOutAt` on re-entry |
| Working Hours, Grace, Late & Early Exit | Exists (`AttendanceCalculator`) | Read-only display | Read-only display | **WORKING (with edge-case bugs)** | Verified by `attendance-calculator.spec.ts` & `hrms-attendance-v2-deep-integration.e2e-spec.ts`; break cliff & unset `isOvernight` confirmed |
| Overtime & Comp-Off Calculation | Exists (`raw` vs `approved` OT) | Exists (`/hrms/shifts`) | Partial (`HrmsSelfServiceScreen`) | **PARTIAL / BROKEN (Payroll Fallback)** | `hrms-payroll.spec.ts` & E2E pass snapshot path; non-snapshot `HrmsPayrollRunsService` double-counts raw + requested OT |
| Automatic Absence Marking (`ABSENT`) | Only `attendance.absent` registry stub; 0 emitters | Status filter exists | None | **BROKEN / MISSING (Critical Payroll Risk)** | Grep confirms 0 emitters; `hrms-attendance-period.service.ts:338` pays `1.0` day on missing days |
| Missing Punch Sweep & Auto-Checkout | Exists (`sweepMissingPunches` + interval) | Partial (`/attendance` discrepancy resolve) | None | **BACKEND ONLY / PARTIAL** | Verified in `attendance-platform-ecosystem.e2e-spec.ts`; no Web UI button for `sweepMissing` & `attendance/page` vs `HrmsAutomation` lacks auto-checkout email/push UI |
| Monthly Attendance Calendar View | Leave `.ics` only | None (table only) | None (list only) | **MISSING** | Inspected all Web & Mobile attendance pages |
| Shift Definitions & Assignments (5 types) | Exists (`HrmsShiftsHolidaysService`) | Exists (`/hrms/shifts`) | Read-only (`HrmsShiftsScreen`) | **PARTIAL** | E2E verified; `upsertShift` drops `paidBreakMinutes`/`halfDayMinutes`/`flexCore*`/`requiredMethods`; split multi-window missing |
| Holiday Calendars & Weekly Offs | Exists (`HrmsHolidayCalendar`) | Exists (`/hrms/holidays`) | None | **WORKING (Web/Backend) / MISSING (Mobile)** | E2E verified (`hrms-attendance-v2-deep-integration.e2e-spec.ts`); Mobile lacks holiday calendar screen |
| Leave Management (Legacy `/leave-requests`) | Exists (`LeaveService` - critical bugs) | Exists (`/leave`, `/attendance/leave`) | Exists (`MyLeaveScreen`, `LeaveApplyScreen`, `LeaveApprovalsScreen`) | **BROKEN (Security & Accountless Scope)** | `LeaveService` lacks ownership check on `dto.employeeId` & fails on `userId: null`; Mobile tests pass mocked API |
| Leave Management (HRMS `/hrms/leave`) | Exists (`HrmsLeaveService`) | Exists (`/hrms/leave`) | Exists (`HrmsLeaveScreen`) | **WORKING** | `hrms.spec.ts`, `hrms-attendance-v2-deep-integration.e2e-spec.ts`, `hrms.test.ts` pass |
| Attendance Corrections & Regularization | Dual (`corrections` + `workforce-requests`) | Both exist | `workforce-requests` only (`HrmsSelfService`) | **PARTIAL** | Core `corrections` works in E2E; Mobile lacks `/attendance/corrections` & discrepancy resolution |
| Manual Attendance Entry (`POST /attendance/manual`) | Exists | Unused `hrApi.upsertManualAttendance` | None | **BACKEND ONLY** | `hr.api.ts:505` unreferenced on `/attendance/*`; `/hrms/shifts` has standalone import only when unsubscribed |
| Bulk Attendance Corrections (`POST /attendance/bulk-correct`) | Exists | None (missing UI) | API path defined, unused | **BACKEND ONLY** | Verified in E2E (`attendance-workforce-v2.e2e-spec.ts`); no Web or Mobile UI |
| GPS & Geofencing Check-In | Exists (bypassable via `insidePlace`) | Optional manual browser GPS | None (omitted in `TodayAttendanceCard`) | **PARTIAL / VULNERABLE** | E2E verified; client `insidePlace` bypass confirmed at `attendance.service.ts:553` |
| `LocationIntelligence` Attendance Stamps | Exists (`me/attendance/check-in`) | None | None (`MyTrackingScreen` does not call it) | **BACKEND ONLY / BUGGY** | `LocationOperationsService.attendanceWithLocation` fails to pass coords/`method:'GPS'` |
| Dynamic QR Terminal & Nonce Replay | Exists (`AttendanceQrTerminal`/`Nonce`) | Raw token string only (no QR SVG) | None (no camera scanner) | **PARTIAL (Server) / UI BROKEN** | Backend unit/E2E verified; Web renders raw text token; Mobile has no scanner |
| Biometric Device Webhooks & Credentials | Exists (`DeviceAdapter`, `Credential`) | Exists (`/attendance/devices`) | None | **PARTIAL (Web Unhandled Errors)** | Backend webhook E2E verified; `/attendance/devices` lacks `try/catch` |
| Selfie Verification | Exists (`ATTENDANCE_SELFIE` asset) | File input (`<input type="file">`) | API path defined (`config/api.ts:363`), unused | **PARTIAL** | No webcam/liveness on Web; no camera/upload flow on Mobile |
| Offline Attendance Queue & Sync | Exists (`offline-sync`) | None | Exists (`attendanceOfflineService`) | **PARTIAL / TEST FAILING** | Backend sync E2E passes; Mobile `hooks.test.ts:120` fails (`info` vs `error`) |
| Monthly Period Closing & Immutable Snapshots | Exists (`HrmsAttendancePeriod`) | Exists (`/hrms/payroll/runs` `cutoff` tab) | Status badge in `HrmsSelfService`/`Profile` | **WORKING (Missing-Day Gap)** | `hrms-attendance-v2-deep-integration.e2e-spec.ts` passes; unlogged workdays counted as `1.0` |
| Attendance Employees Directory (`/attendance/employees`) | Exists (`GET /employees`) | **CRASHES** (`useMemo` inside `useEffect`) | Exists (`HrmsDirectoryScreen`) | **BROKEN (Web Runtime Crash)** | Confirmed at `web-frontend/src/app/attendance/employees/page.tsx:52-55, 89` |
| Attendance Reports & Exports | Limited `listAttendance` (`take: 250`) | Client CSV over `take: 250` | None | **PARTIAL / BROKEN AT SCALE** | Verified `take: 250` in `attendance.service.ts:450`; zero Central Report integration |
| Attendance Settings & Location Privacy | Exists (`settings`, `privacy`, `purge`) | Exists (`/attendance/settings`) | `getAttendanceSettings` + `updateLocationConsent` only | **WORKING (Web) / PARTIAL (Mobile)** | Verified via inspection & E2E |
| Automation Studio Capabilities (12 items) | Exists (`AttendanceAutomationService`) | Exposed via `/automations` | None | **WORKING (Governance Flag Bug)** | `attendance-platform-ecosystem.e2e-spec.ts` passes; `attendance.central_wallet.v1` still `verified: true` |
| Super Admin Attendance Controls | Exists (`OperationsService`) | Exists (`AttendanceAdminPage`) | N/A | **WORKING** | `attendance-platform-ecosystem.e2e-spec.ts` passes |

---

## 5. Database Schema and Relationships

Schema source: `backend/prisma/schema.prisma` and migrations `20261231010000`–`20261231040000`. All core tables use multi-tenant `workspace_id` foreign keys (`ON DELETE CASCADE`).

### 5.1 Core HR Attendance & Leave Tables

| Prisma Model / SQL Table | Purpose | Key Columns & Additions | Unique Constraints / Indexes |
|---|---|---|---|
| `WorkspaceSettings` | Workspace-level defaults | `attendanceSettings` (JSON blob: work window, grace, break, verification, geofence, late deduction, approval chain, location policy) | `workspaceId` unique |
| `UserWorkspacePreference` | Per-user workspace prefs | Personal workspace attendance/notification toggles | `(userId, workspaceId)` |
| `Employee` (`employees`) | Workspace employee identity | `id`, `workspaceId`, `userId` (nullable for account-less employees), `employeeCode`, `departmentId`, `designation`, `reportingManagerId`, `branchId`, `employmentType`, `status`, `settings` | Workspace + employeeCode; linked to `AttendanceRecord`, `AttendanceSession`, `AttendancePunchEvent`, `LeaveRequest`, `HrmsShiftAssignment`, `HrmsAttendancePeriodSnapshot` |
| `AttendanceRecord` (`attendance_records`) | Materialized daily attendance ledger & payroll input | Core: `workspaceId`, `employeeId`, `userId`, `date`, `checkInAt`, `checkOutAt`, `status`, `workMode`, `workMinutes`, `overtimeMinutes`, `isLate`, `lateMinutes`, `isEarlyDeparture`, `earlyDepartureMinutes`, `shiftId`, `approvedById`, `approvedAt`. **Deep Integration (`20261231010000`):** `rawCheckInAt`, `rawCheckOutAt`, `rawSource`, `rawEvidence`, `breakMinutes`, `paidLeaveMinutes`, `unpaidLeaveMinutes`, `payableUnits` (`DEFAULT 1`), `isHoliday`, `isWeeklyOff`, `isWfh`, `discrepancyCode`, `discrepancyStatus`, `discrepancyResolutionNote`, `resolvedById`, `resolvedAt`, `calculationVersion`, `calculatedAt`, `calculationMeta`, `payrollRunId`, `payrollLockedAt`. **V2 (`20261231020000`):** `expectedMinutes`, `paidBreakMinutes`, `unpaidBreakMinutes`, `undertimeMinutes`, `verificationStatus`, `selfieAssetId`, `qrVerified`, `offlineSynced`, `idempotencyKey`. **Period Closing (`20261231030000`):** `isOnDuty`, `rawOvertimeMinutes`, `approvedOvertimeMinutes`, `lockedPeriodId`, `periodLockedAt`. | `(workspaceId, employeeId, date)` unique; `attendance_records_workspace_id_discrepancy_status_idx`; `attendance_records_workspace_id_payroll_run_id_idx` |
| `AttendanceSession` (`attendance_sessions`) | Multi-punch work & break intervals | `id`, `workspaceId`, `attendanceRecordId`, `employeeId`, `userId`, `sessionType` (`WORK`/`BREAK`), `startedAt`, `endedAt`, `durationMinutes`, `workMode`, `source`, `locationStampId`, `geofenceStatus`, `distanceMeters`, `locationFlags`, `notes`, `isManual`. **V2:** `isPaidBreak`, `method`, `selfieAssetId`, `qrTerminalId`, `clientEventId`, `idempotencyKey` | `attendance_sessions_workspace_id_idempotency_key_key` unique; `(workspaceId, attendanceRecordId)`; `(employeeId, startedAt)` |
| `AttendancePunchEvent` (`attendance_punch_events`) | Immutable append-only raw event log | `id`, `workspaceId`, `employeeId`, `userId`, `attendanceRecordId`, `eventType` (`CHECK_IN`, `CHECK_OUT`, `BREAK_START`, `BREAK_END`, `MANUAL`, `BIOMETRIC`), `method`, `workMode`, `occurredAt`, `receivedAt`, `dateKey`, `idempotencyKey`, `clientEventId`, `isOffline`, `conflictStatus`, `conflictReason`, `locationData`, `locationStampId`, `geofenceStatus`, `distanceMeters`, `selfieAssetId`, `qrTerminalId`, `deviceAdapterId`, `externalEventId`, `deviceMeta`, `rawPayload`, `createdById`. **Billing/Notif (`20261231040000`):** `locationPurgedAt` | `attendance_punch_events_workspace_id_idempotency_key_key` unique; `(workspaceId, employeeId, dateKey)`; `(workspaceId, occurredAt)`; `(attendanceRecordId)` |
| `AttendanceQrTerminal` (`attendance_qr_terminals`) | Office QR check-in kiosk config | `id`, `workspaceId`, `name`, `code`, `branchId`, `locationId`, `rotationSeconds` (`60`), `hmacSecretSealed`, `isActive`, `lastIssuedAt`, `createdById` | `(workspaceId, code)` unique; `(workspaceId, isActive)` |
| `AttendanceQrNonce` (`attendance_qr_nonces`) | Replay-protection ledger for QR scans | `id`, `workspaceId`, `terminalId`, `employeeId`, `nonce`, `action`, `expiresAt`, `consumedAt` | `(terminalId, nonce)` unique; `(workspaceId, consumedAt)`; `(expiresAt)` |
| `AttendanceDeviceAdapter` (`attendance_device_adapters`) | Biometric / third-party push webhook endpoint | `id`, `workspaceId`, `name`, `providerType` (`WEBHOOK_PUSH`), `endpointUrl`, `webhookSecretSealed`, `branchId`, `employeeMappingField` (`employeeCode`), `isActive`, `lastSyncAt`, `lastSyncStatus`, `lastSyncSummary` | `(workspaceId, isActive)` |
| `AttendanceEmployeeCredential` (`attendance_employee_credentials`) | Maps employee to biometric badge ID | `id`, `workspaceId`, `employeeId`, `adapterId`, `externalBadgeId`, `credentialType` (`BIOMETRIC_BADGE`), `status`, `enrolledAt`, `revokedAt`, `meta` | `(workspaceId, credentialType, externalBadgeId)` unique; `(workspaceId, employeeId, status)` |
| `AttendanceDeviceSyncLog` (`attendance_device_sync_logs`) | Webhook ingestion telemetry | `id`, `workspaceId`, `adapterId`, `direction`, `status`, `receivedCount`, `processedCount`, `rejectedCount`, `errorDetails` | `(workspaceId, adapterId, createdAt)` |
| `LeaveRequest` (`leave_requests`) | Legacy/Core leave requests | `workspaceId`, `userId`, `employeeId`, `leaveType`, `startDate`, `endDate`, `totalDays`, `durationMode`, `halfDaySlot`, `startTime`, `endTime`, `status`, `approvalRequestId` | Workspace/Employee/Date queries |

### 5.2 HRMS Shift, Holiday, Workforce, Period Closing & Payroll Tables

| Prisma Model / SQL Table | Purpose | Key Additions & Indexes |
|---|---|---|
| `HrmsShiftDefinition` (`hrms_shift_definitions`) | Shift rules (`FIXED`, `FLEXIBLE`, `ROTATIONAL`, `OVERNIGHT`, `SPLIT`) | `shiftAllowanceAmount`, `shiftAllowanceMode` (`20261231010000`); `paidBreakMinutes`, `halfDayMinutes`, `flexCoreStart`, `flexCoreEnd`, `requiredMethods` (`20261231020000`) |
| `HrmsShiftAssignment` & `HrmsShiftRosterEntry` | Default assignments & day-level roster overrides | Scope precedence: Employee > Team > Department > Branch > Location |
| `HrmsHolidayCalendar` & `HrmsHoliday` | Workspace/branch/location holiday definitions | Supports optional/restricted holidays |
| `HrmsWorkforceRequest` | `SHIFT_SWAP`, `OVERTIME`, `COMP_OFF`, `WFH`, `REMOTE_WORK`, `ATTENDANCE_REGULARIZATION`, `POLICY_EXCEPTION` | Integrates `ApprovalRequest`, updates roster, creates `HrmsLeaveLedger` comp-off, recalculates `AttendanceRecord` |
| `HrmsAttendancePeriod` (`hrms_attendance_periods`) | Monthly closing state machine (`DRAFT`->`SUBMITTED`->`APPROVED`->`LOCKED` / `REOPENED`) | `periodKey`, `version`, `openDiscrepancyCount`, `pendingLeaveCount`, `pendingWorkforceRequestCount`, `snapshotHash`, `approvalRequestId`, `reopenCount`. Unique `(workspaceId, periodKey)`, index `(workspaceId, status)`, `(approvalRequestId)` |
| `HrmsAttendancePeriodSnapshot` (`hrms_attendance_period_snapshots`) | Immutable versioned per-employee monthly rollup consumed by Payroll | `presentDays`, `halfDays`, `wfhDays`, `onDutyDays`, `paidLeaveDays`, `unpaidLeaveDays`, `holidayDays`, `weeklyOffDays`, `compOffDaysEarned`, `absentDays`, `lopDays`, `payableDays`, `approvedAdjustmentDays`, `expectedMinutes`, `totalWorkMinutes`, `paidBreakMinutes`, `unpaidBreakMinutes`, `rawOvertimeMinutes`, `approvedOvertimeMinutes`, `undertimeMinutes`, `lateMinutes`, `earlyDepartureMinutes`, `rowHash`, `isLocked`. Unique `(periodId, version, employeeId)`, index `(workspaceId, periodKey, employeeId)` |
| `HrmsPayrollRun` (`hrms_payroll_runs`) | Monthly payroll execution | Extended with `attendanceCutoffAt`, `attendanceReconciledAt`, `attendanceReconciledById`, `unresolvedDiscrepancyCount`, `attendancePeriodId`, `attendancePeriodVersion`, `attendanceSnapshotHash` |
| `HrmsPayrollRetroAdjustment` (`hrms_payroll_retro_adjustments`) | Post-finalization correction delta ledger | `deltaPayableDays`, `deltaLopDays`, `deltaOvertimeHours`, `deltaAmount`, `targetPeriodKey`, `status`, `appliedRunId`. Indexes on `(workspaceId, status)`, `(workspaceId, employeeId, targetPeriodKey)`, `(appliedRunId)` |
| `HrmsLeaveType`, `HrmsLeavePolicy`, `HrmsLeaveBalance`, `HrmsLeaveLedger`, `HrmsBlackoutDate` | Enterprise leave rules, accruals, ledger & blackouts | Used by `HrmsLeaveService` and attendance reconciliation |

### 5.3 Location Intelligence & Notification Billing Tables
- `WorkspaceLocation`, `WorkspaceLocationSettings`, `LocationPlatformConfig`, `LocationWorkspaceAccess`, `LocationWorkspaceConfig`, `LocationPolicy`, `LocationPolicyAssignment`, `LocationConsent`, `LocationTrackerState`, `LocationPoint`, `LocationPlaceVisit`, `LocationGeofenceEvent`, `LocationGapReport`, `LocationAttendanceStamp`.
- `notification_deliveries` (`20261231040000`): Extended with `billing_mode`, `is_workspace_owned_channel`, `hold_reference`, `billing_amount_minor`, `billing_currency`, `wallet_transaction_ref` + index `notification_deliveries_hold_reference_idx`.

---

## 6. Complete Attendance API Inventory

### 6.1 Core Attendance & Leave (`HrController` — Prefix `/workspaces/:workspaceId`, Guard `JwtAuthGuard`)

| Method & Path | Service Method | Authz Permission(s) / Module Gate | Purpose |
|---|---|---|---|
| `GET attendance` | `AttendanceService.listAttendance` | `attendance.view` + scope (`ALL`/`DEPT`/`TEAM`/`BRANCH`/`REPORTING`/`OWN`) | Lists attendance records (`take: 250` hardcoded!) |
| `POST attendance/check-in` | `AttendanceService.checkIn` | `attendance.create` + active employee check | Records punch event, opens session, updates `AttendanceRecord`, calculates |
| `POST attendance/check-out` | `AttendanceService.checkOut` | `attendance.create` | Closes open session, records punch event, recalculates |
| `POST attendance/break-start` | `AttendanceService.startBreak` | `attendance.create` | Opens `BREAK` session (bug: fails if `checkOutAt !== null`) |
| `POST attendance/break-end` | `AttendanceService.endBreak` | `attendance.create` | Closes open `BREAK` session, recalculates |
| `GET attendance/settings` | `AttendanceService.getAttendanceSettings` | `attendance.view` | Returns merged `WorkspaceSettings.attendanceSettings` + platform controls |
| `PUT attendance/settings` | `AttendanceService.updateAttendanceSettings` | `attendance.manage` | Updates workspace attendance settings & platform retention caps |
| `GET attendance/sources` | `AttendanceService.getAttendanceSources` | `attendance.view` | Returns active attendance capture sources & open discrepancy count |
| `GET attendance/privacy` | `AttendanceService.getPrivacyOverview` | `attendance.view` | Returns location consent & retention overview |
| `POST attendance/location-consent` | `AttendanceService.updateLocationConsent` | Authenticated workspace employee | Records employee location tracking consent |
| `POST attendance/purge-expired-locations` | `AttendanceService.purgeExpiredLocations` | `attendance.manage` | Purges expired GPS coords on `AttendancePunchEvent` & `LocationAttendanceStamp` |
| `GET attendance/corrections` | `AttendanceService.listCorrections` | `attendance.view` + scope | Lists `ApprovalRequest` (`ATTENDANCE_CORRECTION`) |
| `POST attendance/corrections` | `AttendanceService.submitCorrection` | Authenticated employee / `attendance.create` | Submits attendance correction & approval workflow |
| `POST attendance/corrections/:requestId/decide` | `AttendanceService.decideCorrection` | `attendance.approve` / approval engine | Approves/rejects correction; updates record or logs `HrmsPayrollRetroAdjustment` |
| `POST attendance/manual` | `AttendanceService.upsertManualAttendance` | `attendance.edit` + scope | Admin/HR direct upsert of daily record |
| `POST attendance/:recordId/resolve-discrepancy` | `AttendanceService.resolveDiscrepancy` | `attendance.edit` or `attendance.approve` | Resolves/waives discrepancy (`RESOLVED`/`WAIVED`) |
| `POST attendance/:recordId/approve` | `AttendanceService.approveAttendance` | `attendance.approve` + scope | Manager/HR approval sign-off on daily record |
| `POST attendance/selfie` | `AttendanceChannelsService.uploadSelfie` | `attendance.create` (`attendance_selfie`) | Uploads multipart image as `ATTENDANCE_SELFIE` asset |
| `GET attendance/selfie/:assetId` | `AttendanceChannelsService.getSelfieAsset` | `attendance.view` + scope | Authorized download of selfie image |
| `POST attendance/offline-sync` | `AttendanceService.syncOfflineEvents` | `attendance.create` (`attendance_offline`) | Idempotent batch ingestion of offline punches with age & conflict checks |
| `GET attendance/punch-events` | `AttendanceService.listPunchEvents` | `attendance.view` + scope | Retrieves immutable `AttendancePunchEvent` timeline |
| `POST attendance/bulk-correct` | `AttendanceService.bulkCorrect` | `attendance.edit` / `attendance.approve` | Bulk correction across employees/dates (retro-aware) |
| `POST attendance/sweep-missing` | `AttendanceService.sweepMissingPunches` | `attendance.manage` | Evaluates open sessions > `requireCheckoutAfterHours` & flags `MISSING_CHECKOUT` |
| `GET attendance/automation/overview` | `AttendanceAutomationService.getOverview` | `attendance.view` | Returns automation capabilities, rules, recent events |
| `POST attendance/automation/sweep` | `AttendanceAutomationService.runSweep` | `attendance.manage` | Executes missing punch, repeated exception & shift reminder sweep |
| `GET attendance/qr-terminals` | `AttendanceChannelsService.listQrTerminals` | `attendance.view` | Lists office QR terminals |
| `POST attendance/qr-terminals` | `AttendanceChannelsService.createQrTerminal` | `attendance.manage` (`attendance_qr`) | Creates QR terminal with sealed HMAC secret |
| `PATCH attendance/qr-terminals/:terminalId/toggle` | `AttendanceChannelsService.toggleQrTerminal` | `attendance.manage` | Enables/disables QR terminal |
| `POST attendance/qr-terminals/:terminalId/token` | `AttendanceChannelsService.issueQrToken` | `attendance.manage` | Generates rotating signed QR payload + expiry |
| `GET attendance/device-adapters` | `AttendanceChannelsService.listDeviceAdapters` | `attendance.manage` | Lists biometric webhook adapters & active credential count |
| `POST attendance/device-adapters` | `AttendanceChannelsService.createDeviceAdapter` | `attendance.manage` (`fingerprint_devices`) | Registers webhook adapter & returns one-time secret |
| `GET attendance/credentials` | `AttendanceChannelsService.listCredentials` | `attendance.view` + scope | Lists enrolled employee badges/credentials |
| `POST attendance/credentials` | `AttendanceChannelsService.enrollCredential` | `attendance.manage` | Enrolls badge ID for employee |
| `DELETE attendance/credentials/:credentialId` | `AttendanceChannelsService.revokeCredential` | `attendance.manage` | Revokes employee credential |
| `GET leave-requests` | `LeaveService.listLeaveRequests` | `leave.view` + scope | Lists legacy leave requests (bug: filters by `userId` only) |
| `POST leave-requests` | `LeaveService.createLeaveRequest` | `leave.create` | Creates leave request (bug: trusts arbitrary `dto.employeeId`) |
| `POST leave-requests/:leaveId/approve` | `LeaveService.approveLeaveRequest` | `leave.approve` | Approves leave & syncs `ON_LEAVE` `AttendanceRecord`s |
| `POST leave-requests/:leaveId/reject` | `LeaveService.rejectLeaveRequest` | `leave.reject` | Rejects leave request |
| `POST leave-requests/:leaveId/cancel` | `LeaveService.cancelLeaveRequest` | Requester / `leave.manage` | Cancels leave request |

### 6.2 Biometric Webhook (`AttendanceWebhookController` — No JWT Guard)
- `POST /webhooks/attendance/:workspaceId/:adapterId` -> `AttendanceChannelsService.ingestDeviceWebhook`: Validates adapter secret/signature, maps badge/employee code, writes `AttendancePunchEvent` & `AttendanceDeviceSyncLog`, updates `AttendanceRecord`.

### 6.3 HRMS Attendance, Shifts, Holidays, Leave & Period Closing (`HrmsController` — Prefix `/workspaces/:workspaceId/hrms`)
- **Employee Summary:** `GET employees/:employeeId/attendance-summary`
- **Holidays & Shifts:** `GET/POST/PUT holiday-calendars`, `POST holiday-calendars/:id/holidays`, `DELETE holidays/:holidayId`, `GET/POST/PUT shifts`, `GET/POST shifts/assignments`, `GET/PUT roster`
- **Workforce Requests:** `GET/POST workforce-requests`, `POST workforce-requests/:id/approve`, `POST workforce-requests/:id/reject`
- **Attendance Integration:** `GET attendance/overview`, `POST attendance/reconcile`, `POST attendance/import`, `POST employees/sync-workspace`, `POST attendance/:recordId/comp-off`
- **Period Closing:** `GET attendance-periods`, `GET attendance-periods/:periodKey`, `POST attendance-periods/prepare`, `POST attendance-periods/:periodKey/submit`, `POST attendance-periods/:periodKey/decide`, `POST attendance-periods/:periodKey/lock`, `POST attendance-periods/:periodKey/reopen`
- **HRMS Leave:** `GET leave/dashboard`, `GET/POST/PUT leave/types`, `GET/POST/PUT leave/policies`, `GET/POST/DELETE leave/blackouts`, `GET leave/balances`, `GET leave/ledger`, `POST leave/balances/adjust`, `POST leave/accruals/run`, `POST leave/carry-forward/run`, `POST leave/encash`, `GET/POST leave/requests`, `POST leave/requests/:id/{approve,reject,cancel,extend}`, `GET leave/calendar`, `GET leave/calendar.ics`

### 6.4 Location Intelligence & Super Admin Platform Routes
- `POST /workspaces/:workspaceId/location-intelligence/me/attendance/check-in` & `check-out` (`LocationIntelController:135-147`)
- `GET /platform/attendance/overview` & `PUT /platform/attendance/config` (`PlatformController:190-191`)

---

## 7. Web and Mobile Screen Inventory

### 7.1 Web Screens (`web-frontend/src/app/` & `src/components/`)

| Route | Component / File | Core Capabilities & Notable UI State |
|---|---|---|
| `/attendance` | `src/app/attendance/page.tsx` | Today check-in/out card (work mode, QR input, selfie file upload, browser GPS capture), break start/end, 4 KPI cards, filterable log table, privacy/consent drawer. **Bug:** `myOpenRecord` hides Checkout/Break during session 2+. |
| `/attendance/corrections` | `src/app/attendance/corrections/page.tsx` | Submit self/team correction request; filter Pending/Approved/Rejected; manager approve/reject modal. Works, but missing from `route-access.ts` explicit entries (relies on `/attendance` prefix). |
| `/attendance/devices` | `src/app/attendance/devices/page.tsx` | QR terminal CRUD + rotating token display, device adapter setup, employee badge enrollment/revocation. **Bugs:** Displays raw QR token string instead of QR SVG/canvas; no `try/catch` error feedback on mutations. |
| `/attendance/employees` | `src/app/attendance/employees/page.tsx` | Employee roster & credential view. **CRASHES (`BROKEN`)**: `useMemo` invoked inside `useEffect` (`lines 52-55`) and redeclared (`line 89`). |
| `/attendance/reports` | `src/app/attendance/reports/page.tsx` | Client-side aggregated summary KPIs, department breakdown, CSV download. **Flaw:** Aggregates client-side over `hrApi.listAttendance()` truncated to 250 records. |
| `/attendance/settings` | `src/app/attendance/settings/page.tsx` | Comprehensive workspace policy editor: shift schedule defaults, working days/weekly offs, grace/half-day/OT/auto-checkout rules, GPS/QR/Selfie/Work modes, late deduction, approval chain toggles, location retention & manual purge. |
| `/leave` & `/attendance/leave` | `src/app/leave/page.tsx` (`/attendance/leave` re-exports it) | Legacy leave request submitter, manager approve/reject, filter tabs. Shares `LeaveService` backend security/scope flaws. |
| `/attendance-module` | `src/app/(public)/attendance-module/page.tsx` | Public marketing landing page for Attendance Module. |
| `/hrms/shifts` | `src/app/hrms/shifts/page.tsx` | 4 tabs: Weekly Roster grid, Shift definitions & assignments, Workforce requests (`SHIFT_SWAP`/`OVERTIME`/`COMP_OFF`/`WFH`/`REGULARIZATION`), Attendance integration tab (reconcile + manual entry fallback when Attendance unsubscribed). Missing shift fields in create modal (`paidBreakMinutes`, `flexCore*`, etc.). |
| `/hrms/leave` | `src/app/hrms/leave/page.tsx` | Enterprise leave dashboard, request approvals, team calendar, balances/YTD accrual/carry-forward/encashment, leave types/policies/blackouts. |
| `/hrms/holidays` | `src/app/hrms/holidays/page.tsx` | Multi-calendar holiday administration. |
| `/hrms/employees/[employeeId]` | `src/app/hrms/employees/[employeeId]/page.tsx` | `Attendance & shifts` tab showing 30-day metrics, assigned shift, current period closing status & version, recent records. |
| `/hrms/payroll/runs` | `src/app/hrms/payroll/runs/page.tsx` | `cutoff` sub-tab controls Monthly Attendance Closing (`prepare`, `submit`, `approve`/`reject`, `lock`, `reopen`) prior to payroll finalization. |
| `/hrms/me` & `/hrms/team` | `src/app/hrms/me/page.tsx`, `src/app/hrms/team/page.tsx` | Employee Self-Service attendance KPIs & WFH/OT/regularization modal; Manager Hub approvals. |
| `/super-admin/attendance` | `src/components/admin/pages/attendance.tsx` | `AttendanceAdminPage`: Global Attendance 2.0 kill switch, allowed capture methods, offline max age, location consent & retention caps, billing module status, live telemetry counts. |
| `/dashboard` | `src/components/dashboards/DashboardRoleViews.tsx` | `HrAttendanceOverviewView`: Role dashboard summary (hardcodes `biometricDevices.available = false`). |

### 7.2 Mobile Screens (`mobile-frontend/src/`)

| Route Name (`TenantNavigator`) | Screen File | Capabilities & Web Parity Gaps |
|---|---|---|
| `Attendance` | `features/attendance/screens/AttendanceHomeScreen.tsx` + `TodayAttendanceCard.tsx` | Check-in/out, work mode selector, notes, break start/end, 7-day history preview, consent banner. **Gaps:** No GPS coords captured/sent, no QR scanner, no selfie camera, offline retry notice mismatch (`hooks.test.ts:120` fails). |
| `AttendanceHistory` | `features/attendance/screens/AttendanceHistoryScreen.tsx` | Flat history list & summary counters. No monthly calendar grid, no correction button. |
| `TeamAttendance` | `features/attendance/screens/TeamAttendanceScreen.tsx` | Scoped team roster view, status breakdown & discrepancy indicators. **Gaps:** Read-only; cannot approve records or resolve discrepancies on mobile. |
| `Leave`, `LeaveApply`, `LeaveApprovals` | `features/leave/screens/{MyLeaveScreen,LeaveApplyScreen,LeaveApprovalsScreen}.tsx` | Legacy leave balances/requests, submission, manager approve/reject. |
| `HrmsLeave` | `features/hrms/screens/HrmsLeaveScreen.tsx` | HRMS leave dashboard, types, balances & requests. |
| `HrmsShifts` | `features/hrms/screens/HrmsShiftsScreen.tsx` | Read-only weekly roster & shift schedule view; cannot request shift swap or manage shifts. |
| `HrmsSelfService`, `HrmsManagerHub`, `HrmsEmployeeProfile` | `features/hrms/screens/*.tsx` | ESS summary (monthly period badge, leave/workforce summary) & manager approval hub. |

---

## 8. Current Attendance Calculation Logic

Calculation is centralized in `backend/src/modules/hr/domain/attendance-calculator.ts` and orchestrated by `AttendanceReconciliationService.recalculateEmployeeDay` (`attendance-reconciliation.service.ts`).

### 8.1 Date Key & Shift Resolution
1. **Operational Date Key:** `resolveOperationalDateKeyForEmployee` checks whether yesterday's assigned/rostered shift has `isOvernight === true`. If so, punches occurring before the overnight transition cutoff are attributed to yesterday's operational `dateKey` (`YYYY-MM-DD` in workspace timezone). **Bug:** Only checks `yesterdayShift.isOvernight`, ignoring fixed/rotational shifts where `endTime <= startTime` if `isOvernight` wasn't saved (`attendance-reconciliation.service.ts:247-251`).
2. **Shift Precedence (`AttendanceReconciliationService`):** Day-level `HrmsShiftRosterEntry` -> Active `HrmsShiftAssignment` (priority: Employee > Team > Department > Branch > Location) -> Workspace `WorkspaceSettings.attendanceSettings` (`workStartTime`, `workEndTime`, `workingDays`, `weeklyHolidays`).
3. **Holiday & Leave Precedence:** Workspace/Branch/Location `HrmsHoliday` -> Workspace `weeklyHolidays` -> Approved Leave (`LeaveRequest` & `HrmsLeaveRequest`).

### 8.2 Session Aggregation, Breaks & Net Work Hours
1. When `AttendanceSession` rows exist, `WORK` sessions (`startedAt`..`endedAt`) are summed into `netWorkedExcludingBreaks`; otherwise falls back to `checkOutAt - checkInAt`.
2. **Implicit vs. Explicit Break Deduction (`attendance-calculator.ts:366-377`):**
   - Explicit `BREAK` sessions split into `paidBreakMinutes` (up to configured `paidBreakMinutes` allowance) and `unpaidBreakMinutes` (excess above allowance).
   - **Implicit Break Cliff:** When zero explicit `BREAK` sessions exist and the shift defines `breakMinutes > 0`, the calculator deducts `shift.breakMinutes` **only if `netWorkedExcludingBreaks > shift.breakMinutes * 2`**. Crossing `120 -> 121` minutes on a 60m break causes an abrupt `-60m` drop in `workMinutes`.
3. **Expected Minutes, Undertime & Overtime:**
   - Standard/Fixed/Flexible expected minutes come from shift `minWorkMinutes` (or `shiftEnd - shiftStart - unpaidShiftBreak`, defaulting to `480` on non-holiday/non-off/non-full-leave days).
   - `rawOvertimeMinutes = max(0, workMinutes - expectedMinutes)` (or above `overtimeThresholdMinutes` when overtime is enabled). `approvedOvertimeMinutes` remains `0` unless explicitly approved via workforce request / manager approval / threshold auto-approve.
   - `undertimeMinutes = max(0, expectedMinutes - workMinutes)`.

### 8.3 Punctuality, Status Classification & Discrepancies
1. **Late Arrival & Early Exit:**
   - Fixed shifts: `lateMinutes = max(0, checkInLocalMins - (shiftStartMins + graceMinutes))`; `earlyDepartureMinutes = max(0, shiftEndMins - checkOutLocalMins)`.
   - Flexible shifts: Only checks `flexCoreStart` / `flexCoreEnd` when configured.
2. **Status & Payable Units:**
   - `HOLIDAY` / `WEEKLY_OFF`: `payableUnits = 1` (if worked, flagged for comp-off eligibility).
   - Approved `FULL_DAY` leave: `ON_LEAVE`, `payableUnits = 1` if paid leave else `0`.
   - `HALF_DAY` leave: adjusts expected work minutes in half; **Bug (`leave.service.ts:321,455`):** Legacy `HOURLY` leave hardcodes `0.25d` and never persists `totalHours`, causing calculator to fall back to `1h` (`attendance-calculator.ts:399`) while payroll falls back to `2h` (`hrms-payroll-runs.service.ts:903`).
   - Worked vs Thresholds: `workMinutes < halfDayMinutes` -> `ABSENT` (`0`); between `halfDayMinutes` and `expectedMinutes * halfDayThresholdRatio` -> `HALF_DAY` (`0.5`); otherwise `PRESENT` / `LATE` / `REMOTE` / `ON_DUTY` (`1.0`).
3. **Discrepancy Flags:** Automatically assigns `MISSING_CHECKOUT`, `GEOFENCE_VIOLATION`, `VERIFICATION_FAILED`, `OFFLINE_CONFLICT`, `PUNCH_ON_LEAVE`, `NO_SHOW_UNSCHEDULED` -> `discrepancyStatus = 'OPEN'`. Open discrepancies block `HrmsAttendancePeriod` submission/locking (`ATTENDANCE_PERIOD_BLOCKERS`).

### 8.4 Missing Working Day Defect (Period Closing vs. Payroll Runs)
- If an employee has **no `AttendanceRecord` row at all** on a scheduled working day (no punch, no leave, no holiday):
  - `HrmsAttendancePeriodService` (`338-343`) executes `if (state.features.attendanceModuleSubscribed) { payableDays += 1; } else { payableDays += 1; }` — silently paying 100% salary for unlogged absences!
  - `HrmsPayrollRunsService.calculateRun` (`867-894, 945`) computes `lopDays` strictly from existing `AttendanceRecord`s, resulting in `lopDays = 0` and paying full period days when an employee never checked in!

---

## 9. Permissions and Configuration Matrix

### 9.1 RBAC Permission Keys (`backend/src/modules/rbac/constants/permissions.constant.ts`)
- **Core Attendance:** `attendance.view`, `attendance.create`, `attendance.edit`, `attendance.approve`, `attendance.reject`, `attendance.manage`, `attendance.export`
- **Legacy Leave:** `leave.view`, `leave.create`, `leave.edit`, `leave.approve`, `leave.reject`, `leave.manage`, `leave.export`
- **HRMS Attendance/Leave/Shifts:** `hrms.view`, `hrms.leave.view`, `hrms.leave.apply`, `hrms.leave.approve`, `hrms.leave.manage`, `hrms.shifts.view`, `hrms.shifts.manage`, `hrms.workforce.request`, `hrms.workforce.approve`, `hrms.attendance.sync`, `hrms.payroll.view`, `hrms.payroll.prepare`, `hrms.payroll.approve`, `hrms.settings.manage`, `hrms.audit.view`

### 9.2 Enforcement Consistency Audit

| Layer / Check | Server Behavior | Client Behavior (Web & Mobile) | Discrepancies & Gaps |
|---|---|---|---|
| **Authentication & Workspace Isolation** | `JwtAuthGuard` + `workspaceId` route param verified against workspace membership (`EntitlementsService`, `AuthorizationService`). | Web `route-access.ts` excludes Personal & Guest workspaces. Mobile `capabilities.ts` sets `notInPersonal: true`. | `AttendanceWebhookController` is unauthenticated by design (HMAC/secret only). |
| **RBAC Scope Enforcement** | `AttendanceService` & `AttendanceChannelsService` use `authz.getEffectiveScope()` -> `buildEmployeeScopeWhere` (`ALL`, `DEPARTMENT`, `TEAM`, `BRANCH`, `REPORTING`, `OWN`). Supports `employeeId` cleanly. | Mobile `capabilities.ts` gates UI routes (`attendance.view`, `attendance.checkIn`, `attendance.team`, `leave.*`, `hrms.*`). | **Bug (`LeaveService`):** `listLeaveRequests`, `approveLeaveRequest`, `rejectLeaveRequest` use `userId`-based filtering, breaking accountless employees. `createLeaveRequest` ignores ownership/scope when `dto.employeeId` is supplied! |
| **Route Access vs. Nav Menu** | Services check permissions imperatively. | Web `route-access.ts` & `navigation-fallback.ts`. | **Mismatch:** `route-access.ts:25` allows `/attendance/reports` on `reports.view OR attendance.view`, whereas `navigation-fallback.ts:40` requires `reports.view AND attendance.view` (users with only `attendance.view` can open the URL directly but don't see the sidebar link). `/attendance/corrections` is absent from `route-access.ts`, inheriting `/attendance` (`attendance.view`). |
| **Modular Entitlements & SaaS Seed** | `EntitlementsService.requireFeature` checks `attendance` or `hrms_attendance_sync` + sub-keys (`attendance_qr`, `attendance_selfie`, `attendance_geofencing`, `attendance_offline`, `attendance_overtime`, `attendance_automation`, `fingerprint_devices`, `attendance_devices`). | Dynamic sidebar & SaaS module checks. | **Seed Bug (`saas-seed.service.ts:184`):** New Attendance 2.0 feature keys are only merged onto `ATTENDANCE_MANAGEMENT` when `existing.status === 'DRAFT'`, skipping already-active published modules in existing deployments. |
| **Platform Super Admin Toggles** | `PlatformSettingsService` keys: `attendance.platform.enabled`, `allowedMethods`, `defaultOfflineMaxHours`, `locationConsentRequired`, `maxLocationRetentionDays`, `expiredAccess`. | Web `/super-admin/attendance` (`AttendanceAdminPage`) edits all 6 controls. | Enforced server-side in `EntitlementsService` & `AttendanceService`. |
| **Policy Granularity** | Workspace-wide `WorkspaceSettings.attendanceSettings`; Shift assignments by Employee/Team/Dept/Branch/Location; Location tracking policies by Employee/Team/Dept. | Web `/attendance/settings` edits workspace JSON; `/hrms/shifts` edits shift assignments. | **Missing:** Branch/Department-specific Attendance policies (e.g., Retail Branch A requires QR+Selfie, Engineering Dept allows Remote+Web without shifting everyone onto separate shifts). |

---

## 10. HRMS and Cross-Module Integration Status

| External Module | Authoritative Data Source | Integration Status | Exact Technical Findings |
|---|---|---|---|
| **HRMS Employee Directory (`Employee`)** | `Employee` (`employees`) is authoritative across Core Attendance, HRMS & Payroll. | **Connected** (with `LeaveService` & `DashboardMetrics` regressions) | Attendance 2.0 keys cleanly off `employeeId` (supporting account-less workers). However, `LeaveService` & `dashboard-metrics.helper.ts:635,673` (`computeAttendanceSummary`) still key off `userId`, dropping account-less staff. |
| **Departments, Teams, Branches & Managers** | `Department`, `Team`, `WorkspaceLocation`/Branches, `Employee.reportingManagerId` | **Connected** | `employee-scope.helper.ts` resolves reporting hierarchy, branches, teams, departments; `HrmsShiftAssignment` resolves shifts across all 4 org dimensions. |
| **HRMS Shifts, Roster & Holidays** | `HrmsShiftDefinition`, `HrmsShiftRosterEntry`, `HrmsHolidayCalendar` | **Connected** (minor mapping gaps) | `AttendanceReconciliationService` resolves roster > assignment > workspace defaults and holidays automatically. `upsertShift` omits v2 columns (`paidBreakMinutes`, `halfDayMinutes`, `flexCore*`, `requiredMethods`). |
| **Leave Management** | Fragmented (`HrmsLeaveRequest` in HRMS vs `LeaveRequest` in Core) | **Partially Connected (Dual Models)** | Approved leaves in either model sync `ON_LEAVE` `AttendanceRecord`s during reconciliation, but Core `/leave` does not leverage `HrmsLeaveType`/`HrmsLeaveBalance`/`HrmsLeavePolicy` unless migrated/unified. |
| **Payroll & Compensation** | `HrmsAttendancePeriodSnapshot` (when period locked) -> fallback `AttendanceRecord` + `HrmsPayrollRetroAdjustment` | **Connected (Critical Calculation Bugs)** | Period closing flow works end-to-end when snapshots exist. Without snapshots, `HrmsPayrollRunsService` double-counts raw + requested OT and pays `1.0` day for missing attendance days. Retro adjustments apply properly on post-finalization edits. |
| **Location Tracking Module (`LocationIntelligence`)** | `WorkspaceLocation`, `LocationConsent`, `LocationAttendanceStamp` | **Partially Connected / Buggy** | Geofence distance helper & consent tables are reused. **Bug:** `LocationOperationsService.attendanceWithLocation` calls `AttendanceService` without `latitude`/`longitude`/`method:'GPS'`, failing if no saved place is within 5km and omitting punch `locationData`. Mobile tracking screen doesn't invoke it. |
| **Tasks, Projects & Time Tracking** | `TimeEntry` (`report-query-engine.service.ts`, `time-tracking.service.ts`) | **Intentionally Isolated** | Explicitly documented (`attendanceIsolated: true`): task timers/logs do not clock attendance in/out and do not feed attendance payable hours. No optional "sync task hours / utilization vs attendance hours" variance report exists. |
| **Notification Engine (In-App, SMTP, WhatsApp, FCM)** | `NotificationEventRegistry` + `NotificationEngineService` + `OutboxService` | **Partially Connected** | 16 `attendance.*` events registered in `notification-event-registry.ts:2442-2742`, plus `leave.*` & `hrms.*`. Core events (`checked_in`, `checked_out`, `late_arrival`, `early_departure`, `geofence_violation`, `overtime_threshold_reached`, `regularization.*`, `period.*`) emit, but **`attendance.absent` has 0 emitters**. |
| **Automation Studio** | `AutomationCapabilityRegistry` + `AutomationRuntimeService` | **Connected (Governance Flag Violation)** | 12 capabilities registered (`attendance-automation.service.ts`). In-process sweep bridges into rules. **Issue:** `attendance.central_wallet.v1` marks billing capability as `verified: true` despite owner policy deferral (`DEC-215`). |
| **Reports & Dashboards** | `DashboardStatisticsService` vs `ReportQueryEngineService` vs Web `/attendance/reports` | **Disconnected / Flawed** | Report Center has **no HR Attendance report engine**. Web `/attendance/reports` computes client-side over max 250 rows. `DashboardStatisticsService:1305` hardcodes `biometricDevices.available = false`; `dashboard-metrics.helper.ts:635` misses `'REMOTE'` status in `presentToday`. |
| **Modular Subscriptions, Seats & Central Wallet** | `EntitlementsService`, `SaasSeedService`, `CentralWalletService` | **Partially Connected** | `ATTENDANCE_MANAGEMENT` modular gating & device seat limits (`attendance_devices`) enforced via `EntitlementsService`. Wallet-metered attendance notification billing (`20261231040000`) is structurally added (`hold_reference`), but production usage/verification remains gated pending policy approval. |
| **Super Admin Controls** | `PlatformSettingsService` + `OperationsService` | **Connected** | Full platform kill switches, default capture limits & global telemetry exposed on `/super-admin/attendance`. |

---

## 11. Confirmed Bugs and Technical Debt

| ID | Severity | Component / File Reference | Description & Observed Evidence |
|---|---|---|---|
| **BUG-01** | **CRITICAL** | `backend/src/modules/hr/services/attendance.service.ts:553-609, 849-868` & `hr.dto.ts:136` | **Client Geofence Bypass:** `checkIn` / `checkOut` read `let effectiveInsidePlace = dto.insidePlace`. Sending `{ insidePlace: true }` with no coordinates sets `effectiveInsidePlace = true`, bypassing `GPS_LOCATION_REQUIRED` (`!hasCoords && effectiveInsidePlace === undefined`) and `GEOFENCE_OUTSIDE_BLOCKED`. |
| **BUG-02** | **CRITICAL** | `backend/src/modules/hrms/services/hrms-attendance-period.service.ts:338-343` & `hrms-payroll-runs.service.ts:867-894, 945` | **Unlogged Absences Paid 100%:** Scheduled workdays missing an `AttendanceRecord` are counted as `1.0` payable day (`else { payableDays += 1 }`) in period closing and yield `lopDays = 0` in payroll calculation. Combined with missing `attendance.absent` job, unpunched absent staff receive full pay. |
| **BUG-03** | **CRITICAL** | `backend/src/modules/hr/services/attendance.service.ts:173-185` | **Non-Transactional Advisory Lock:** `runWithEmployeeLock` acquires `pg_advisory_xact_lock` on `tx` inside `$transaction`, then invokes `fn()`, which queries `this.prisma.*` outside `tx`. Concurrent writes and error rollbacks are non-atomic. |
| **BUG-04** | **CRITICAL** | `web-frontend/src/app/attendance/employees/page.tsx:33-60, 89` | **React Runtime Crash (`/attendance/employees`):** `useMemo` is called inside `useEffect` (`lines 52-55`) and re-declared at `line 89`, violating React's Rules of Hooks and crashing the page on mount. |
| **BUG-05** | **HIGH** | `backend/src/modules/hr/services/leave.service.ts:41-59, 114-116, 165-168, 210-227` | **Leave Impersonation & Accountless Lockout:** `createLeaveRequest` allows supplying an arbitrary `dto.employeeId` under `LEAVE_CREATE` without validating ownership/scope. `list/approve/reject` filter by `userId` scope, locking out account-less employees (`userId: null`). |
| **BUG-06** | **HIGH** | `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts:869, 939-941` | **Unapproved Overtime Paid:** When no locked period snapshot exists, payroll adds `a.overtimeMinutes` (`rawOvertimeMinutes`) AND `empOt` (`requestedMinutes`), ignoring `approvedOvertimeMinutes`. |
| **BUG-07** | **HIGH** | `backend/src/modules/hr/services/attendance.service.ts:627, 654-667, 998-1009` & `web-frontend/src/app/attendance/page.tsx:114-116` | **Multi-Session Break & Checkout Broken:** 2nd `checkIn` same day leaves `checkOutAt` non-null; `startBreak` queries `checkOutAt: null` and throws `NO_ACTIVE_CHECKIN`; Web `myOpenRecord` hides Checkout & Break buttons. |
| **BUG-08** | **HIGH** | `backend/src/modules/location-intelligence/services/location-operations.service.ts:425-436` | **Location Check-In Drops Coordinates:** `attendanceWithLocation` passes `insidePlace`/`locationFlags` instead of `latitude`/`longitude`/`method: 'GPS'`, causing `GPS_LOCATION_REQUIRED` if >5km from saved place and blank `locationData` on `AttendancePunchEvent`. |
| **BUG-09** | **HIGH** | `backend/src/modules/hr/services/attendance-reconciliation.service.ts:247, 251` & `hrms-shifts-holidays.service.ts` | **Overnight Shift Misattribution & Truncated Shift Update:** `resolveOperationalDateKeyForEmployee` checks `isOvernight` flag instead of `isOvernight \|\| endMins <= startMins`. `upsertShift` drops `paidBreakMinutes`, `halfDayMinutes`, `flexCoreStart`, `flexCoreEnd`, `requiredMethods`. |
| **BUG-10** | **MEDIUM** | `backend/src/modules/hr/services/leave.service.ts:321, 455` vs `attendance-calculator.ts:399` vs `hrms-payroll-runs.service.ts:903` | **Inconsistent `HOURLY` Leave Duration:** `LeaveService` hardcodes `0.25` days without storing `totalHours`; calculator falls back to `1h` while payroll falls back to `2h`. |
| **BUG-11** | **MEDIUM** | `backend/src/modules/hr/domain/attendance-calculator.ts:369-371` | **Implicit Break Deduction Cliff:** Deducts `shift.breakMinutes` only when `netWorkedExcludingBreaks > shift.breakMinutes * 2`, causing an instant 60-minute loss at the 2x threshold. |
| **BUG-12** | **MEDIUM** | `mobile-frontend/tests/unit/part9/hooks.test.ts:120` vs `useTodayAttendance.ts:122` | **Failing Mobile Unit Test:** `useTodayAttendance` sets `notice.kind = 'info'` when queueing a punch on network error; test expects `'error'`. |
| **BUG-13** | **MEDIUM** | `backend/src/modules/hr/services/attendance.service.ts:450` & `web-frontend/src/app/attendance/reports/page.tsx` | **Report Truncation at 250 Rows:** `listAttendance` hardcodes `take: 250` with no pagination; `/attendance/reports` computes export totals client-side from that truncated dataset. |
| **BUG-14** | **MEDIUM** | `backend/src/modules/dashboards/services/dashboard-statistics.service.ts:1305` & `dashboard-metrics.helper.ts:635,673` | **Dashboard Hardcoded Unavailability & Missing Status:** Reports `biometricDevices: { available: false }` despite active device adapters; `computeAttendanceSummary` keys by `userId` and omits `REMOTE` from `presentToday`. |
| **BUG-15** | **MEDIUM** | `backend/src/modules/hr/services/attendance-automation.service.ts:330-337` | **Premature Wallet Billing Verified Flag:** Marks `attendance.central_wallet.v1` as `verified: true` without project-owner authorization (`DEC-215`). |
| **BUG-16** | **MEDIUM** | `web-frontend/src/app/attendance/devices/page.tsx` | **QR Graphic & Error Handling Missing:** Renders raw QR token text instead of an actual QR image/SVG; omits `try/catch` error notifications on terminal/adapter/credential mutations. |
| **BUG-17** | **LOW** | `backend/src/modules/saas/core/saas-seed.service.ts:184` | **SaaS Seed Skips Live `ATTENDANCE_MANAGEMENT` Modules:** Only merges v2 feature keys if `existing.status === 'DRAFT'`, unlike `HRMS`. |
| **BUG-18** | **LOW** | `web-frontend/src/lib/workspace/route-access.ts:25` vs `navigation-fallback.ts:40` | **RBAC Nav Mismatch:** `/attendance/reports` uses `OR` permission in `route-access.ts` vs `AND` in `navigation-fallback.ts`. |
| **BUG-19** | **LOW** | `backend/src/modules/notifications/constants/notification-event-registry.ts:2542` | **Dead Notification Event:** `attendance.absent` is registered in Notification Registry and Automation Studio with zero backend emitters. |

---

## 12. Missing and Incomplete Features

1. **Automated End-of-Shift Absentee Materialization Job:** Scheduled worker evaluating prior operational day for employees with a scheduled shift, zero punches, no holiday/weekly-off, and no approved leave -> creating `ABSENT` `AttendanceRecord` (`payableUnits = 0`) and emitting `attendance.absent`.
2. **Real QR Code Image Rendering & Mobile Camera QR Scanner:** Web `/attendance/devices` needs canvas/SVG QR generation (`qrcode` library or SVG generator) + kiosk fullscreen display mode; Mobile needs camera barcode/QR scanner wired to `checkIn`/`checkOut`.
3. **Mobile Verification Parity (GPS, Selfie Camera, Corrections, Period Closing):** Mobile `TodayAttendanceCard` currently strips attendance down to `{notes, workMode}`; needs device GPS capture, live camera selfie upload (`workspaceAttendanceSelfie`), `/attendance/corrections` submission, and manager discrepancy/record approval on `TeamAttendanceScreen`.
4. **Live Webcam & Liveness Check on Web Check-In:** Web uses file picker `<input type="file">`, allowing pre-saved photo uploads.
5. **Monthly Visual Attendance Calendar (Web & Mobile):** Employee & team grid view showing daily status pills, leaves, holidays, weekly offs, late indicators, and clickable day details.
6. **Server-Side Attendance Report Center Integration & Paginated Exports:** Central `ReportQueryEngineService` support for Attendance Register, Muster Roll, Late/Absent Exception Report, Overtime Ledger, and Discrepancy Audit in CSV/XLSX/PDF without the 250-row cap.
7. **Unified Leave & Regularization Flow:** Consolidation (or seamless aliasing) between legacy `/leave-requests` + `/attendance/corrections` and HRMS `/hrms/leave` + `/hrms/workforce-requests`.
8. **True Multi-Window Split Shift Enforcement & Branch/Dept Policies:** Support multiple shift windows (`09:00–13:00` & `16:00–20:00`) in calculator and per-branch/department `AttendancePolicy` overrides (grace, verification modes, auto-checkout) decoupled from shift definitions.
9. **Active Biometric Device Pull Connectors & Real-Time WebSockets:** Scheduled pull sync/SDK adapters for hardware terminals alongside push webhooks, plus WebSocket live dashboard board updates when punches arrive.
10. **Strict Atomic Transaction Wrapper & Distributed Cron Locking:** Passing Prisma `TransactionClient` throughout punch/sync flows and using Redis/Postgres distributed locks instead of single-process `setInterval`.

---

## 13. Security, Privacy and Scalability Concerns

### 13.1 Security & Anti-Fraud Risks
1. **Client-Side Geofence Bypass (`CRITICAL`):** `CheckInDto.insidePlace` (`hr.dto.ts:136`) overrides server geofence verification in both `checkIn` (`attendance.service.ts:553-609`) and `checkOut` (`attendance.service.ts:849-868`). Any authenticated user can POST `{ insidePlace: true }` to defeat `geofenceEnforcement: 'BLOCK'` and `gpsMode: 'REQUIRED_ON_SITE'`.
2. **Legacy Leave Impersonation (`HIGH`):** `LeaveService.createLeaveRequest` (`leave.service.ts:114`) accepts `dto.employeeId` with only `LEAVE_CREATE` (`OWN` scope), allowing unauthorized submission against another colleague's `employeeId`.
3. **GPS Spoofing & Mock Location Detection:** Neither backend `AttendanceService` nor mobile `trackingEngine` checks mock-location flags (`isFromMockProvider`), speed-jump teleportation heuristics, or device integrity attestation (Play Integrity / DeviceCheck).
4. **Static Photo Selfie Upload on Web:** Web `/attendance` allows uploading arbitrary image files (`<input type="file">`) rather than forcing live webcam capture, enabling proxy photo uploads; there is also no liveness check or face-matching confidence score.
5. **Biometric Webhook Spoofing & Replay Risk:** Webhook ingestion relies on per-adapter `webhookSecretSealed` and `externalEventId` / `idempotencyKey`. If an external device omits `externalEventId`, repeated webhook deliveries must rely on derived keys or could duplicate punches unless strictly enforced.
6. **Rate Limiting & Brute-Force Token Guessing:** Rotating QR tokens use HMAC + `AttendanceQrNonce`, preventing replay after consumption, while explicit endpoint-level throttling on check-in / webhook endpoints is not customized beyond global defaults.

### 13.2 Privacy, Consent & Data Retention
- **Strengths:** Explicit `LocationConsent` enforcement, `LocationRetentionService` 6-hour scheduled purge, and manual `POST attendance/purge-expired-locations` (clearing coordinates while keeping `locationPurgedAt` and audit status). Workspace retention cannot exceed platform Super Admin cap (`attendance.platform.maxLocationRetentionDays`, default `90`).
- **Gaps:**
  - Selfie files (`ATTENDANCE_SELFIE`) have no automated retention purge lifecycle parallel to location purge (`LocationRetentionService` only purges coordinates, not selfie blobs).
  - Non-consenting employees can still check in unless workspace configures blocking consent (`locationPolicy.consentRequired`); mobile consent UX relies solely on a banner inside `AttendanceHomeScreen` rather than a guided pre-punch gate when GPS is mandatory.

### 13.3 Scalability & Concurrency Risks
1. **Unbounded 250-Row Report Cap:** `AttendanceService.listAttendance` (`450`) hardcodes `take: 250` with no offset/cursor pagination. Mid-sized companies (>250 records/month — e.g., 15 employees x 22 workdays = 330 rows/month) receive silently truncated attendance tables and inaccurate Web CSV exports!
2. **Broken Transaction Advisory Lock:** `runWithEmployeeLock` (`attendance.service.ts:173-185`) acquires `pg_advisory_xact_lock` on `tx` while executing un-scoped `this.prisma.*` reads/writes, allowing race conditions on simultaneous double-taps when offline/online punches collide.
3. **Single-Process `setInterval` Sweeps:** `AttendanceAutomationService` (`363`), `HrmsAutomationService` (`177`), and `LocationRetentionService` (`38`) run in-memory Node intervals instead of Redis/BullMQ or Postgres advisory-locked leader jobs; horizontal multi-replica deployments will execute sweeps multiple times concurrently. (Note: Redis `127.0.0.1:6379` is down in local dev.)
4. **Period Prepare / Reconcile Loop Complexity:** `HrmsAttendancePeriodService.preparePeriod` iterates employee-by-employee across calendar days in a period; without bulk preloading or worker offloading, large workspaces (1,000+ employees x 31 days = 31,000 cells) risk HTTP request timeouts.

---

## 14. Test Execution Results and Unverified Areas

All checks below were executed directly on the unmodified workspace during this audit (`2026-12-06`). Local infrastructure status at execution: **PostgreSQL 16 (`127.0.0.1:5432`) UP**, **Redis (`127.0.0.1:6379`) DOWN (`ECONNREFUSED`)**. All database E2E tests ran strictly against isolated test DB `task_management_hierarchy_test` (`task_management_dev` untouched).

| Target | Exact Command Executed | Result | Scope & Exact Counts / Failures |
|---|---|---|---|
| **Prisma & Backend TS** | `cd backend && npx prisma validate && NODE_OPTIONS="--max-old-space-size=6144" npx tsc --noEmit` | **PASS** (exit 0) | Schema valid; 0 TypeScript compiler errors across backend |
| **Backend Build** | `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npm run build` | **PASS** (exit 0) | NestJS production build (`nest build`) clean |
| **Backend Unit Suites (Attendance & HRMS)** | `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npx jest test/unit/hr/attendance-calculator.spec.ts test/unit/attendance-platform-integration.spec.ts test/unit/hrms.spec.ts test/unit/hrms-workforce.spec.ts test/unit/hrms-payroll.spec.ts test/unit/hrms-lifecycle.spec.ts test/unit/hrms-part05-ecosystem.spec.ts test/unit/multi-workspace-rbac-hr.spec.ts --runInBand` | **PASS** (exit 0) | **8/8 suites passed, 93/93 tests passed** |
| **Backend PostgreSQL E2E Suites (Attendance & HRMS)** | `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npx jest --config ./test/jest-e2e.json test/e2e/attendance-workforce-v2.e2e-spec.ts test/e2e/attendance-platform-ecosystem.e2e-spec.ts test/e2e/hrms-attendance-deep-integration.e2e-spec.ts test/e2e/hrms-attendance-v2-deep-integration.e2e-spec.ts --runInBand` | **PASS** (exit 0) | **4/4 suites passed, 18/18 tests passed** (`attendance-platform-ecosystem` 49.12s, `hrms-attendance-v2-deep-integration` 30.201s, `attendance-workforce-v2` 17.432s, `hrms-attendance-deep-integration` 44.251s) |
| **Web Frontend Checks & Unit Tests** | `cd web-frontend && npm run typecheck && npm test` | **PASS** (exit 0) | `tsc --noEmit` 0 errors; `node --experimental-strip-types --test tests/**/*.test.ts`: **40/40 suites passed, 223/223 tests passed, 0 failed** |
| **Web Frontend Build** | `cd web-frontend && npm run build` | **PASS** (exit 0) | Next.js 14.2.35 production build clean (**109/109 static/dynamic routes compiled**). *(Static analysis bug in `/attendance/employees` is a runtime Rules-of-Hooks violation, not caught by `tsc`/`next build`.)* |
| **Mobile Typecheck & Contract Drift** | `cd mobile-frontend && npm run typecheck && npm run check:api-drift && npm run check:permissions-drift` | **PASS** (exit 0) | `tsc --noEmit` 0 errors; OpenAPI contract types match; **300 permission keys match backend registry** |
| **Mobile Attendance/HRMS ESLint** | `cd mobile-frontend && npx eslint src/features/attendance/ src/features/leave/ src/features/hrms/screens/HrmsShiftsScreen.tsx src/features/hrms/screens/HrmsSelfServiceScreen.tsx src/features/hrms/screens/HrmsManagerHubScreen.tsx` | **PASS** (exit 0) | 0 ESLint errors/warnings in targeted files |
| **Mobile Targeted Jest Suites** | `cd mobile-frontend && npx jest tests/unit/part9/attendance-leave.test.ts tests/unit/part9/hooks.test.ts tests/unit/hrms.test.ts tests/unit/prompt7-parity-cache-offline.test.ts --runInBand` | **FAIL** (exit 1) | **3/4 suites passed (`hrms.test.ts`, `attendance-leave.test.ts`, `prompt7-parity-cache-offline.test.ts`); 1 suite failed (`part9/hooks.test.ts`): 29/30 tests passed, 1 failed (`useTodayAttendance › does not retry after a lost connection` at line 120: expected `notice.kind === 'error'`, received `'info'`)** |

### Unverified Areas
- **Live Interactive Browser & Device Runtime:** Interactive Playwright/Chrome DevTools visual walkthrough of `/attendance/*`, live webcam/file upload, mobile Expo/iOS/Android simulator device GPS, camera QR scanning, and native offline/online reconnect transitions were NOT executed.
- **Unrelated Test Suites:** Remaining non-attendance E2E suites (e.g., AI, onboarding, automation, location-intel standalone suites) and mobile Jest suites outside the 4 targeted suites were not run.
- **Live Hardware Biometric Push:** Real hardware push webhooks (ZKTeco/ESSL/Hikvision/Matrix) were verified only via simulated E2E HTTP requests, not physical terminals.
- **Redis Queue / Distributed Multi-Instance Behavior:** Redis was down (`ECONNREFUSED`), so distributed multi-replica behavior of in-process `setInterval` sweeps and cache invalidation was not tested live.

---

## 15. Recommended Advanced Features

### Critical Fixes (Immediate Pre-Production)
1. **Remove `dto.insidePlace` trust** in `AttendanceService` (`checkIn`/`checkOut`) and enforce server-side Haversine evaluation from `latitude`/`longitude` only. Fix `LocationOperationsService.attendanceWithLocation` to pass actual coords & `method: 'GPS'`.
2. **Thread Prisma `TransactionClient` (`tx`)** through `runWithEmployeeLock` so advisory locks, punch events, sessions, nonces, and recalculations commit/rollback atomically.
3. **Fix Missing Working Day Payability (`ABSENT` Materialization):** Default unlogged scheduled working days (no punch, no approved leave, no holiday/weekly-off) to `ABSENT` (`payableUnits = 0`, `lopDays += 1`) in `HrmsAttendancePeriodService` & `HrmsPayrollRunsService`, add an automated post-shift absence sweep emitting `attendance.absent`, and fix payroll fallback to strictly use `approvedOvertimeMinutes`.
4. **Fix `/attendance/employees` React Hooks Crash** by moving `useMemo` out of `useEffect` and removing the duplicate declaration.
5. **Fix Multi-Session State (`checkOutAt = null` on subsequent `checkIn`)** so `startBreak` and Web UI work reliably across multiple daily sessions.
6. **Harden Legacy `LeaveService`** (`employeeId` authorization check + `employeeId` visibility scope + `totalHours` persistence) or route `/leave` directly to `HrmsLeaveService` when HRMS is enabled.

### Core Attendance Improvements
- Add paginated API & server-side CSV/XLSX/PDF report generation in `ReportQueryEngineService` (eliminating the `take: 250` truncation).
- Render real scannable QR SVGs + auto-refreshing kiosk fullscreen route (`/attendance/kiosk/[terminalId]`) and error toasts on `/attendance/devices`.
- Complete Mobile verification capture (GPS coordinates from `react-native`/device location, camera QR scanner, live selfie capture, `/attendance/corrections` submission, manager discrepancy/approval actions, and resolve `hooks.test.ts:120`).
- Fix `HrmsShiftsHolidaysService.upsertShift` & Web modal to persist `paidBreakMinutes`, `halfDayMinutes`, `flexCoreStart`, `flexCoreEnd`, `requiredMethods`, and auto-detect `isOvernight` when `endTime <= startTime`.
- Replace implicit `breakMinutes * 2` cliff with gradual threshold/shift-configured break deduction policy.
- Re-enable `biometricDevices` availability telemetry in `DashboardStatisticsService` and include `'REMOTE'` in `presentToday`.

### Enterprise, Multi-Branch, Retail, Factory & Field Features
- **Branch / Department-Level `AttendancePolicy` Entity:** Granular overrides (grace, rounding rules, min half-day/full-day hours, geofence mode, selfie/QR requirement, OT eligibility/multiplier tiers, auto-checkout rules) assigned by Branch, Department, Team, or Employment Type without duplicating Shift definitions.
- **True Split-Shift & Rotating Roster Templates:** Multi-segment windows (`[08:00–12:00, 17:00–21:00]`), weekly/monthly rotational shift patterns (e.g. `4-on/2-off`, `A/B/C` weekly rotation), shift-swap marketplace with minimum rest-gap compliance (`minRestHoursBetweenShifts`).
- **Compensatory Off (Comp-Off) Rule Engine & Expiry Ledger:** Configurable qualification threshold for holiday/week-off work (e.g., >=4h = `0.5` comp-off day, >=8h = `1.0` day) and expiry window (`90 days`) linked to `HrmsLeaveBalance`.
- **Factory / Retail Kiosk & Supervisor Mode:** Shared tablet kiosk supporting PIN/NFC/QR + mandatory live face snapshot (`ATTENDANCE_SELFIE`), supervisor gang/crew bulk punch screen (`crew-check-in`), and device health heartbeat monitoring + dead-letter replay UI for `AttendanceDeviceSyncLog`.
- **Field Force & Location Verification Enhancements:** Optional link between completed field `Task` / `LocationPlaceVisit` stops and field attendance verification; client-site temporary geofence exceptions for traveling sales/service engineers.

### Security, Privacy & Platform Scalability
- **Biometric / Anti-Spoofing Hardening:** Capture mock-location telemetry (`isMocked`), velocity anomaly detection (impossible travel between consecutive punches), optional liveness challenge / WebRTC live webcam capture instead of static file upload, and automated selfie asset retention purge aligned with `maxLocationRetentionDays`.
- **Distributed Job Scheduling:** Migrate `setInterval` sweeps (`AttendanceAutomationService`, `HrmsAutomationService`, `LocationRetentionService`) onto BullMQ / Redis queues (or PostgreSQL advisory-locked scheduler ticks) with dead-letter retries and idempotent run ledgers.
- **Real-Time Live Attendance Board:** Push check-in/out/break updates via WebSockets to `/attendance` and `/hrms/team` without polling.
- **Task Utilization vs. Attendance Variance Analytics:** Cross-module analytics comparing Attendance paid hours against project `TimeEntry` logged hours (keeping payroll calculation isolated while giving managers utilization visibility).

---

## 16. Prioritized Upgrade Roadmap

### Phase 1: Critical Security, Calculation & Crash Fixes (Week 1–2)
- Eliminate `dto.insidePlace` client bypass & fix `LocationOperationsService.attendanceWithLocation` coordinate pass-through.
- Refactor `AttendanceService` lock & write methods to thread Prisma `tx`.
- Fix Web `/attendance/employees` `useMemo`-in-`useEffect` crash and multi-session `checkOutAt` / `startBreak` bug.
- Fix `HrmsAttendancePeriodService` & `HrmsPayrollRunsService` unlogged working day `payableDays` overpayment + unapproved OT fallback bug.
- Fix `LeaveService` `employeeId` authorization/scope holes & `HOURLY` `totalHours` calculation.
- Resolve `mobile-frontend/tests/unit/part9/hooks.test.ts:120` offline notice kind contract and review `ATTENDANCE_CENTRAL_WALLET_POLICY_REF` `verified` flag with owner (`DEC-215`).

### Phase 2: Functional Completeness & Web/Mobile Parity (Week 3–5)
- Implement automated post-shift Absence Materialization & `attendance.absent` outbox sweep.
- Add pagination + central Report Center integration (`Attendance Register`, `Late/Absence Exceptions`, `Overtime & Comp-Off`) and remove `take: 250` truncation.
- Fix `HrmsShiftsHolidaysService.upsertShift` missing v2 fields & overnight `endTime <= startTime` detection; add Split-Shift multi-window calculator support & fix implicit break cliff.
- Render real QR graphics + fullscreen kiosk view + `try/catch` handling on `/attendance/devices`; expose Manual Entry & Bulk Correction UI cleanly on `/attendance`.
- Implement Mobile GPS coordinate attachment, camera QR scanner, live selfie capture, `/attendance/corrections` submission, and manager approval/discrepancy controls; align `route-access.ts` vs `navigation-fallback.ts`.

### Phase 3: Enterprise Policy Engine & Multi-Channel Scale (Week 6–9)
- Introduce hierarchical `AttendancePolicy` model (Branch/Dept/Team/Role overrides), rounding/grace/OT multiplier tiers, and Comp-Off expiration ledger.
- Add Visual Monthly Attendance Calendar (Web & Mobile) and Shared Kiosk PIN/QR/Photo mode for retail/factory floors.
- Replace in-memory `setInterval` sweeps with distributed queue/leader-locked workers; add WebSocket real-time attendance feed & automated selfie retention purge.
- Harden anti-spoofing (mock GPS detection, live webcam capture, impossible-travel discrepancy flagging).

### Phase 4: Unification & Deep Intelligence (Week 10+)
- Unify legacy `LeaveRequest` + `/attendance/corrections` cleanly under HRMS or transparent adapter layer without breaking existing API contracts.
- Add bi-directional hardware biometric connector polling adapters & Attendance-vs-Task Utilization executive analytics.

---

## 17. Existing Components and Services That Must Be Reused

Do NOT duplicate these existing tested platform subsystems when upgrading Attendance:

1. **Calculation & Reconciliation Core:**
   - `backend/src/modules/hr/domain/attendance-calculator.ts` (pure calculation engine — extend rather than fork)
   - `backend/src/modules/hr/services/attendance-reconciliation.service.ts` (`recalculateEmployeeDay`, shift/holiday/leave precedence, retro adjustment hooks)
   - `backend/src/modules/hr/services/employee-scope.helper.ts` (`buildEmployeeScopeWhere` for consistent RBAC org hierarchy scoping)
2. **HRMS & Payroll Bridge:**
   - `backend/src/modules/hrms/services/hrms-attendance-period.service.ts` (closing workflow, blocker checks, immutable hashed `HrmsAttendancePeriodSnapshot`)
   - `backend/src/modules/hrms/services/hrms-shifts-holidays.service.ts` & `hrms-payroll-runs.service.ts`
3. **Geofencing & Location Consent:**
   - `backend/src/modules/location-intelligence/` (`WorkspaceLocation`, `LocationConsent`, `LocationRetentionService`, `LocationAttendanceStamp`)
4. **Approvals, Events & Studio:**
   - `ApprovalEngineService` (multi-stage approval chains)
   - `OutboxService` + `NotificationEventRegistry` + `NotificationEngineService`
   - `AutomationCapabilityRegistry` (`AttendanceAutomationService` & `HrmsAutomationService` triggers/actions)
5. **Multi-Tenant Entitlements & Storage:**
   - `EntitlementsService` (`requireFeature`, feature keys in `catalog.ts`, `PlatformSettingsService` kill-switches)
   - Active Storage Provider asset upload/download pipeline used for `ATTENDANCE_SELFIE` & employee documents
6. **Frontend Shared Primitives:**
   - Mobile `offline/outbox` + `useCachedScopedQuery` + `src/access/capabilities.ts` (`useCapability`) + `src/design/components/*`
   - Web `apiClient` (`src/lib/api/hr.api.ts`, `src/lib/api/hrms.api.ts`), `NativeModalDialog`, `route-access.ts`, and `navigation-fallback.ts`.

---

## 18. Important Constraints for Future Implementation

1. **Repository & Owner Directives (`AGENTS.md`):**
   - Backend is strictly the single source of truth for calculations, permissions, tenancy, and validations (never trust client booleans like `insidePlace` or pre-computed totals).
   - Error responses must follow **RFC 7807 Problem Details**.
   - **Data Preservation:** Never reset, truncate, or drop production records during migrations; additive/backfill migrations only (`prisma migrate deploy` in production).
   - **OTP / Auth Constraint:** Primary OTP vendor documentation remains `STATUS: BLOCKED` — do not modify auth/OTP vendor flows.
   - **No Premature Mobile Code Without Master Prompt Rules:** Follow established `mobile-frontend` Zod + OpenAPI + capability registry parity checks (`npm run check:api-drift` & `npm run check:permissions-drift`).
2. **Accountless Employee Support:** Attendance, Leave, Shift, Period Closing, and Dashboards MUST key off `employeeId` (nullable `userId`), never assuming every employee has a workspace login account.
3. **Payroll Period Immutability:** Locked `HrmsAttendancePeriod` / finalized `HrmsPayrollRun` records must remain immutable; late edits must generate `HrmsPayrollRetroAdjustment` entries or require explicit `reopenPeriod` with reason & version increment.
4. **Billing Governance (`DEC-215` / `ATTENDANCE_CENTRAL_WALLET_POLICY_REF`):** Do not mark paid notification / Central Wallet billing flags `verified: true` or charge workspaces without explicit project-owner approval.
5. **Task Time Isolation:** Keep HR Attendance (`AttendanceRecord` / payable units) strictly separated from task `TimeEntry` logs in core payroll calculations (`report-query-engine.service.ts:2337`).

---

## 19. Relevant File Paths and Code References

### Backend
- **Core HR Attendance:**
  - `backend/src/modules/hr/hr.module.ts`
  - `backend/src/modules/hr/controllers/hr.controller.ts`
  - `backend/src/modules/hr/controllers/attendance-webhook.controller.ts`
  - `backend/src/modules/hr/domain/attendance-calculator.ts`
  - `backend/src/modules/hr/services/attendance.service.ts`
  - `backend/src/modules/hr/services/attendance-reconciliation.service.ts`
  - `backend/src/modules/hr/services/attendance-channels.service.ts`
  - `backend/src/modules/hr/services/attendance-automation.service.ts`
  - `backend/src/modules/hr/services/leave.service.ts`
  - `backend/src/modules/hr/services/employees.service.ts`
  - `backend/src/modules/hr/services/employee-scope.helper.ts`
  - `backend/src/modules/hr/dto/hr.dto.ts`
- **HRMS Integration:**
  - `backend/src/modules/hrms/controllers/hrms.controller.ts`
  - `backend/src/modules/hrms/services/hrms-attendance-period.service.ts`
  - `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts`
  - `backend/src/modules/hrms/services/hrms-shifts-holidays.service.ts`
  - `backend/src/modules/hrms/services/hrms-leave.service.ts`
  - `backend/src/modules/hrms/services/hrms-automation.service.ts`
- **Cross-Module:**
  - `backend/src/modules/location-intelligence/location-intel.controller.ts`
  - `backend/src/modules/location-intelligence/services/location-operations.service.ts`
  - `backend/src/modules/location-intelligence/services/location-retention.service.ts`
  - `backend/src/modules/location-intelligence/domain/schedule.ts`
  - `backend/src/modules/saas/core/entitlements.service.ts`
  - `backend/src/modules/saas/core/catalog.ts`
  - `backend/src/modules/saas/core/saas-seed.service.ts`
  - `backend/src/modules/saas/core/platform-settings.service.ts`
  - `backend/src/modules/saas/platform/platform.controller.ts`
  - `backend/src/modules/saas/platform/operations.service.ts`
  - `backend/src/modules/rbac/constants/permissions.constant.ts`
  - `backend/src/modules/notifications/constants/notification-event-registry.ts`
  - `backend/src/modules/dashboards/services/dashboard-statistics.service.ts`
  - `backend/src/modules/dashboards/helpers/dashboard-metrics.helper.ts`
  - `backend/src/modules/reports/services/report-query-engine.service.ts`
  - `backend/src/modules/time-tracking/services/time-tracking.service.ts`
- **Database Schema & Migrations:**
  - `backend/prisma/schema.prisma`
  - `backend/prisma/migrations/20261231010000_hrms_attendance_deep_integration/migration.sql`
  - `backend/prisma/migrations/20261231020000_attendance_workforce_v2/migration.sql`
  - `backend/prisma/migrations/20261231030000_hrms_attendance_period_closing/migration.sql`
  - `backend/prisma/migrations/20261231040000_attendance_platform_billing_notifications/migration.sql`

### Web Frontend
- `web-frontend/src/app/attendance/page.tsx`
- `web-frontend/src/app/attendance/corrections/page.tsx`
- `web-frontend/src/app/attendance/devices/page.tsx`
- `web-frontend/src/app/attendance/employees/page.tsx`
- `web-frontend/src/app/attendance/reports/page.tsx`
- `web-frontend/src/app/attendance/settings/page.tsx`
- `web-frontend/src/app/attendance/leave/page.tsx` & `web-frontend/src/app/leave/page.tsx`
- `web-frontend/src/app/(public)/attendance-module/page.tsx`
- `web-frontend/src/app/hrms/shifts/page.tsx`
- `web-frontend/src/app/hrms/leave/page.tsx`
- `web-frontend/src/app/hrms/holidays/page.tsx`
- `web-frontend/src/app/hrms/employees/[employeeId]/page.tsx`
- `web-frontend/src/app/hrms/payroll/runs/page.tsx`
- `web-frontend/src/app/hrms/me/page.tsx`
- `web-frontend/src/components/admin/pages/attendance.tsx`
- `web-frontend/src/components/dashboards/DashboardRoleViews.tsx`
- `web-frontend/src/lib/api/hr.api.ts`
- `web-frontend/src/lib/workspace/route-access.ts`
- `web-frontend/src/lib/navigation/navigation-fallback.ts`

### Mobile Frontend
- `mobile-frontend/src/config/api.ts`
- `mobile-frontend/src/access/capabilities.ts`
- `mobile-frontend/src/navigation/TenantNavigator.tsx` & `mobile-frontend/src/navigation/types.ts`
- `mobile-frontend/src/features/attendance/api.ts`
- `mobile-frontend/src/features/attendance/useTodayAttendance.ts`
- `mobile-frontend/src/features/attendance/attendanceOfflineService.ts`
- `mobile-frontend/src/features/attendance/components/TodayAttendanceCard.tsx`
- `mobile-frontend/src/features/attendance/screens/{AttendanceHomeScreen,AttendanceHistoryScreen,TeamAttendanceScreen}.tsx`
- `mobile-frontend/src/features/leave/api.ts` & `mobile-frontend/src/features/leave/screens/{MyLeaveScreen,LeaveApplyScreen,LeaveApprovalsScreen}.tsx`
- `mobile-frontend/src/features/hrms/screens/{HrmsShiftsScreen,HrmsLeaveScreen,HrmsSelfServiceScreen,HrmsManagerHubScreen,HrmsEmployeeProfileScreen}.tsx`
- `mobile-frontend/src/features/location-intel/{api.ts,trackingEngine.ts,useLocationTracking.ts}`
- `mobile-frontend/tests/unit/part9/{hooks.test.ts,attendance-leave.test.ts}`

---

## 20. Outstanding Questions, Blockers and Architectural Decisions

1. **Absence & LOP Default Policy (Owner Decision Required):** Should scheduled working days with zero punches and no leave auto-convert to `ABSENT` (`payableUnits = 0`) at end-of-shift/reconciliation by default, or should workspaces pick a default policy (`AUTO_ABSENT_LOP` vs `FLAG_FOR_REVIEW`)? Currently defaulting missing rows to `1.0` payable day causes silent payroll overpayment.
2. **Legacy Leave & Correction Consolidation (Architectural Decision):** Should `LeaveService` (`/leave-requests/*`) and Core `/attendance/corrections` be deprecated/aliased directly into `HrmsLeaveService` and `HrmsWorkforceRequest` for HRMS-enabled workspaces, or remain dual paths with shared employee-ID scoping and balance sync?
3. **Central Wallet Metering Governance (`DEC-215` Blocker):** Confirm with the project owner whether paid WhatsApp/SMS attendance notification holds (`attendance.central_wallet.v1`) should remain unverified/gated (`verified: false`) until pricing/wallet policies are approved.
4. **Geofence & Anti-Spoofing Strictness:** Decide whether `insidePlace` client hints should be removed entirely from public DTOs (`CheckInDto`), and whether Web selfie uploads must transition to mandatory WebRTC webcam capture rather than `<input type="file">`.
5. **Distributed Scheduler Infrastructure:** Confirm whether production deploys run multiple API replicas and whether Attendance/HRMS/Location `setInterval` sweeps should standardize onto BullMQ (requiring Redis availability guarantee) or PostgreSQL advisory-locked cron runners.
6. **Report Engine Ownership:** Confirm whether Attendance reports should become first-class report types inside `ReportQueryEngineService` (`/reports`) rather than keeping isolated client-side CSV aggregation on `/attendance/reports`.
7. **Mobile Master Prompt / Scope Gate:** Confirm when Mobile Attendance 2.0 interactive capture upgrades (GPS attachment on check-in, camera QR scanner, live selfie capture, `/attendance/corrections`) can begin relative to mobile development governance rules (`AGENTS.md` Section 3).
