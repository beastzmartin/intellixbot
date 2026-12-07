# Intellix.Bot Attendance Module — Stage 1 Technical & Functional Audit Report

**Audit Date:** 2026-12-06  
**Scope:** End-to-end inspection of `HrModule`, `HrmsModule`, `LocationIntelligenceModule`, `SaasModule`, Prisma schema, `web-frontend/src/app/attendance/*`, and `mobile-frontend/src/features/attendance/*` prior to Stage 2 Attendance & Workforce Management 2.0 upgrades.

---

## 1. Executive Summary

The existing Attendance module already provides a solid **backend domain foundation** built around `HrModule` (`AttendanceService`, `AttendanceReconciliationService`, `attendance-calculator.ts`), `HrmsShiftDefinition` / `HrmsShiftAssignment` / `HrmsShiftRosterEntry`, `HrmsWorkforcePolicy` (versioned policies with `WORKSPACE` -> `BRANCH` -> `DEPARTMENT` -> `TEAM` -> `EMPLOYEE` inheritance), `LocationOperationsService` (geofence & place visit stamping), and `ApprovalEngineService`.

However, the audit uncovered **8 critical and high-severity defects**, missing safety/concurrency primitives, permission scope bypasses, and incomplete Web/Mobile features that must be repaired cleanly before and during the Attendance 2.0 upgrade:

1. **Break Double-Counting Defect (`attendance-calculator.ts:298-324`, `attendance.service.ts:438-501`)**: Explicit `BREAK` `AttendanceSession` rows overlap the active `WORK` session without pausing it, and `workMinutes` is computed as `grossWorkedMinutes - (explicitBreakMinutes > 0 ? 0 : breakMinutes)` — counting explicit breaks as paid worked time instead of subtracting unpaid breaks.
2. **Non-Overnight Forgotten Checkout Lockout (`attendance-reconciliation.service.ts:198-219`)**: Any unclosed attendance record from yesterday (`openYesterday.checkInAt && !openYesterday.checkOutAt`) unconditionally routes today's `checkIn()` / `checkOut()` onto `yesterdayKey` — even on fixed daytime shifts — permanently blocking `checkIn()` today with `ALREADY_CHECKED_IN` and misattributing today's punch to yesterday.
3. **Missing Concurrency Locks & Idempotency (`attendance.service.ts:268-501`)**: `checkIn`, `checkOut`, `startBreak`, `endBreak`, `submitCorrection`, and `decideCorrection` perform read-then-write outside serialized transactions without advisory locks or idempotency keys, risking `P2002` unique constraint collisions, duplicate open sessions, and blocking offline replay.
4. **RBAC Scope & Impersonation Vulnerabilities (`attendance.service.ts:148-169, 524-526, 644-699, 764-789, 863-910`)**:
   - `resolveDiscrepancy` and `decideCorrection` verify the permission code (`ATTENDANCE_APPROVE`) but fail to verify that the target employee falls within the actor's allowed visibility scope (`OWN` / `TEAM` / `DEPARTMENT` / `BRANCH`).
   - `submitCorrection` accepts an arbitrary `dto.employeeId` under basic `ATTENDANCE_CREATE` (`OWN`) permission without verifying target ownership or manager privilege.
   - `listAttendance` and `upsertManualAttendance` filter scope via `visibleUserIds.includes(employee.userId)`, incorrectly blocking access to valid `DEPARTMENT`/`TEAM` employees who do not have a linked login (`userId: null`).
5. **Geofence Check-Out Overwrite & Bypass (`location-operations.service.ts:414-470`, `attendance.service.ts:355-436`)**:
   - `location-operations.service.ts:461-468` updates `attendanceSession` on `CHECK_OUT` without filtering to `endedAt: null` (or the checkout session), overwriting the check-in session's `locationStampId` and `geofenceStatus`.
   - `AttendanceService.checkOut` ignores `geofenceEnforcement === 'BLOCK'`, and GPS verification fails completely unless the separate `location-intelligence` module is enabled globally & per workspace.
6. **Hardcoded Fake UI Metrics (`web-frontend/src/app/attendance/employees/page.tsx:135-146, 251, 276-281`)**: Displays fabricated `"Biometric Registered": Math.ceil(employees.length * 0.85)`, hardcoded `"09:00 - 18:00"` shifts, and fake `"Synced"` biometric badges.
7. **Entitlement & Automation Gaps (`catalog.ts`, `entitlements.service.ts`, `hrms-automation.service.ts`)**: Unused/unmapped catalog feature keys (`attendance_corrections`, `hr_reports`, `fingerprint_devices`, `attendance_devices`) with `available: false`; no automated background sweep for missing punches or missed-checkout reminders.
8. **Attendance Methods & Mobile Offline Queue Gaps**:
   - No immutable raw punch event ledger (`AttendancePunchEvent` or equivalent) separating original immutable events from calculated day records and recalculation history.
   - No expiring Office QR check-in/out with replay protection, no private Selfie capture/verification (`PlatformStorageService`), no extensible external device/biometric webhook adapter, and no offline attendance outbox support in `mobile-frontend` (`useTodayAttendance.ts` blocks offline actions completely because no idempotent endpoint exists).

---

## 2. Feature Verification Matrix (Current State)

| Area | Backend Status | Web Frontend Status | Mobile Status | Audit Verdict |
| :--- | :--- | :--- | :--- | :--- |
| Check-in / Check-out | Implemented (`HrController`, `AttendanceService`) | Implemented | Implemented (`useTodayAttendance`, `TodayAttendanceCard`) | **Defect**: race condition, no idempotency, overnight/yesterday lockout bug |
| Break Tracking | Implemented (`startBreak`, `endBreak`) | Implemented | Partial (`AttendanceHomeScreen` calls `startAttendanceBreak`/`endAttendanceBreak`, while `api.ts` comment claims unsupported) | **Defect**: explicit break minutes NOT deducted from `workMinutes`; no paid vs unpaid break rules |
| Shift Inheritance & Overnight Shifts | Implemented (`HrmsShiftDefinition`, `HrmsShiftAssignment`, `HrmsShiftRosterEntry`) | Partial (`/attendance/employees` ignores resolved shift & renders `"09:00 - 18:00"`) | Displays shift summary returned by server | **Defect**: `resolveOperationalDateKeyForEmployee` misroutes fixed shifts with unclosed yesterday record |
| GPS / Geofencing | Coupled to `LocationOperationsService` | Settings & place geofence UI exist | Not wired to mobile check-in/out | **Defect**: check-out overwrites check-in stamp; `BLOCK` ignored on check-out; fails if Location Intel toggle is off |
| Office QR Attendance | Not Implemented | Partial placeholder/settings only | Not Implemented | **Missing**: Needs signed expiring tokens + nonce replay protection |
| Camera / Selfie Verification | Not Implemented | Not Implemented | Not Implemented | **Missing**: Needs private `PlatformStorageService` (`ATTENDANCE_SELFIE`) upload & capture |
| Offline Attendance Queue | No idempotency key on check-in/out | Online-only | `outboxQueue.ts` + `syncEngine.ts` exist globally, but attendance explicitly disabled offline | **Missing**: Needs idempotent sync endpoint + offline conflict handling + `attendance.punch` outbox executor |
| Biometric / Device Adapters | `INTEGRATION_NOT_CONFIGURED` | `/attendance/devices` exists + **fake 85% "Synced" metrics in `/attendance/employees`** | Not applicable | **Defect**: Remove fake UI immediately; add honest extensible webhook/adapter API with workspace secret |
| Regularization / Corrections / Discrepancies | Implemented + `ApprovalEngineService` | `/attendance/corrections` exists | Not Implemented | **Defect**: Missing RBAC scope checks on `resolveDiscrepancy`, `decideCorrection`, `submitCorrection`; no bulk regularization |
| Expected Hours, Undertime & Exceptions | Only `minWorkMinutes`, `overtimeMinutes` | Partial | Only `workMinutes` shown | **Upgrade needed**: Paid vs unpaid break deduction, expected vs actual minutes, undertime minutes, auto-discrepancy sweep |

---

## 3. Baseline Test Verification (Pre-Fix)

Ran Jest against existing unit specs:
- Command: `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npx jest test/unit/hr/attendance-calculator.spec.ts test/unit/hrms-workforce.spec.ts`
- Result: **2 suites passed, 19 tests passed** (`attendance-calculator.spec.ts` + `hrms-workforce.spec.ts`).

---

## 4. Stage 2 Upgrade Architecture Blueprint (Attendance & Workforce Management 2.0)

1. **Additive Schema & Companion Rollback**:
   - `AttendancePunchEvent`: immutable append-only log of raw attendance punches (`CHECK_IN`, `CHECK_OUT`, `BREAK_START`, `BREAK_END`, `DEVICE_PUNCH`) with `idempotencyKey`, `clientEventId`, `occurredAt`, `receivedAt`, `method` (`WEB`, `MOBILE`, `GPS`, `QR`, `SELFIE`, `OFFLINE_SYNC`, `MANUAL`, `BIOMETRIC_WEBHOOK`), `workMode`, `selfieAssetId`, `qrTerminalId`, `qrTokenNonce`, `deviceId`, `locationData`, `conflictStatus`, `rawPayload`.
   - `AttendanceQrTerminal` & `AttendanceQrNonce`: office/branch-bound QR terminal stations returning signed expiring HMAC-SHA256 rotating QR payloads (`iat`, `exp`, `nonce`, `terminalId`, `workspaceId`) with single-use/time-bounded replay protection (`AttendanceQrNonce` unique constraint).
   - `AttendanceDeviceAdapter` & `AttendanceDeviceSyncLog`: honest extensible external device/biometric webhook adapter registry per workspace (`WEBHOOK_PUSH`, `GENERIC_REST_POLL`, signed HMAC payload ingestion, explicit mapping of external employee code / biometric ID to `Employee`, full sync & ingestion audit log — zero fake hardware claims).
   - Policy & Calculation Enhancements:
     - Extend `AttendanceRecord` with `expectedMinutes`, `paidBreakMinutes`, `unpaidBreakMinutes`, `undertimeMinutes`, `verificationStatus`, `selfieAssetId`, `qrVerified`, `offlineSynced`, `idempotencyKey`.
     - Extend `HrmsShiftDefinition` & `EffectiveAttendancePolicy` with `paidBreakMinutes`, `unpaidBreakMinutes`, `breakAllowanceMode`, `halfDayMinutes`, `requiredMethods`, `selfieVerificationMode` (`OFF`, `OPTIONAL`, `REQUIRED_ON_SITE`, `REQUIRED_ALL`), `qrVerificationMode`, `allowOfflineCheckIn`, `offlineMaxAgeHours`.
     - Add `ATTENDANCE_SELFIE` to `PlatformStorageService` (`StoredEntityType`) and private download endpoint gated by workspace + attendance scope permissions.
2. **Defect Repairs**:
   - Deterministic `workMinutes` = `grossWorkMinutes - unpaidBreakMinutes` (and `paidBreakMinutes` tracked separately).
   - Fixed-shift unclosed yesterday records NEVER swallow today's check-in; overnight windows resolve cleanly via shift window + grace cutoff.
   - PostgreSQL transaction + `pg_advisory_xact_lock` per `(workspaceId, employeeId)` + `idempotencyKey` replay protection on every punch endpoint and batch offline sync.
   - Unified `EmployeesService.getVisibleEmployeeIdsForScope` applied across `listAttendance`, `upsertManualAttendance`, `resolveDiscrepancy`, `decideCorrection`, `submitCorrection`, `bulkRegularize`.
   - `LocationOperationsService` stamp updates isolated strictly to open/active session matching the punch, plus checkout geofence enforcement AND standalone Haversine/polygon geofence fallback using `WorkspaceLocation` even when `location-intelligence` live tracking module is disabled.
3. **Automation & Intelligence**:
   - Scheduled sweep in `HrmsAutomationService` flagging `MISSING_PUNCH` after shift end + `requireCheckoutAfterHours` and alerting overdue open punches.
   - Recalculation audit history preserved via `calculationVersion`, `calculationMeta`, and immutable `AttendancePunchEvent` stream.
   - Bulk regularization / correction endpoint supporting atomic audited updates across multiple records within permission scope.
4. **Web & Mobile Full Integration**:
   - Web `/attendance`: multi-method check-in/out (Work Mode, QR token verify, Selfie upload, GPS coordinates), Break timer with paid/unpaid breakdown, Expected vs Actual / Undertime metrics, Missing Punch & Exception actions, Bulk Regularization tool.
   - Web `/attendance/employees`: remove ALL fabricated 85%/"Synced" numbers; show real employee shift schedule, device registration count, method policy, and real biometric/external ID mappings.
   - Web `/attendance/settings` & `/attendance/devices`: Office QR terminal generator & live rotating kiosk QR modal, Method Policy builder (`Workspace`/`Branch`/`Department`/`Team`/`Employee`), and Extensible Device Webhook Adapter configuration.
   - Mobile: Add `attendance.punch` offline outbox item + executor in `outboxQueue.ts` & `syncEngine.ts`, offline check-in/out & break support, GPS coordinate capture when permitted, QR token entry/scan flow, and selfie photo capture/upload flow (`ATTENDANCE_SELFIE`).

---

## 5. Stage 2 Repairs & Verification Update (2026-12-06)

- **Schema & Migration (`backend/prisma/migrations/20261231020000_attendance_workforce_v2/`)**: Deployed on `task_management_dev` and `task_management_hierarchy_test`. Added immutable `AttendancePunchEvent`, rotating replay-protected `AttendanceQrTerminal` / `AttendanceQrNonce`, extensible `AttendanceDeviceAdapter` / `AttendanceDeviceSyncLog`, and expected/paid-break/unpaid-break/undertime/verification columns on `AttendanceRecord`.
- **Additional Defect Repairs Completed During Verification**:
  - `backend/src/modules/hr/services/attendance.service.ts`: Fixed `bulkCorrections` authorization to accept either `PermissionKey.ATTENDANCE_EDIT` or `PermissionKey.ATTENDANCE_APPROVE` with visibility scope checks; fixed `ingestBiometricWebhook` so `processedCount` increments only when the target date is unlocked.
  - `backend/src/modules/hr/controllers/attendance-webhook.controller.ts` & `backend/test/fixtures/hierarchy-rbac.fixture.ts`: Added fallback raw payload handling (`req?.body`) and enabled `{ rawBody: true }` in `createHierarchyRbacFixture()` for HMAC webhook verification.
- **Verified Automated Checks (post-final code edit)**:
  - `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npx jest test/unit/hr/attendance-calculator.spec.ts` — passed cleanly inside the 7-suite backend unit run (`81/81`).
  - `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npx jest --config test/jest-e2e.json test/e2e/attendance-workforce-v2.e2e-spec.ts --runInBand` — **5/5 PASS** on PostgreSQL 16 (offline idempotent replay + conflict detection, Office QR expiration + replay rejection + private `ATTENDANCE_SELFIE` verification, scope checks + bulk regularization + accountless employees, HMAC biometric webhook ingestion + sync logs + `attendance_devices` plan limit, and automated overdue `MISSING_PUNCH` sweep without blocking today's check-in).
  - `cd mobile-frontend && npx jest tests/unit/part9/attendance-leave.test.ts tests/unit/hrms.test.ts tests/unit/prompt7-parity-cache-offline.test.ts --runInBand` — **3/3 suites, 23/23 tests PASS**.
- **Deferred**: Signed-in browser and native device interactive walkthroughs (noted in `.ai/KNOWN_ISSUES.md` §64).
