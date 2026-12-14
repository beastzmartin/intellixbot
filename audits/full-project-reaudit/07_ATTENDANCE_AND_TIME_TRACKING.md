# 07 — Attendance and Time Tracking

> **Audit Scope**: Employee check-in/out, breaks, missing punches, late/early rules, overnight shifts, geofencing/QR/selfie verification, attendance corrections/regularization, offline replay, supervisor/crew entry, bulk imports, device integrations, payroll sync, and Web/Mobile UX parity.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-009`, `PHX-028`, `PHX-035`, `PHX-036`, `PHX-038`.

---

## 1. Module Coverage & Architectural Assessment

Attendance spans `backend/src/modules/attendance/`, `backend/src/modules/hr/controllers/attendance-operations.controller.ts`, Prisma models (`AttendanceRecord`, `AttendanceMonthlySummary`, `AttendanceCorrection`, `AttendanceDevice`, etc.), Web panels (`web-frontend/src/components/attendance/operations/`, `web-frontend/src/app/attendance/`), and Mobile (`mobile-frontend/src/features/attendance/`).

Notable positive engineering verified in source:
- **Employee-level Concurrency Locking (`attendance.service.ts:480-540`)**: `runWithEmployeeLock` serializes concurrent punch/state mutations per employee, reducing simultaneous check-in / double-checkout race conditions compared to early versions.
- **Historical Permission Hardening (`attendance-operations.controller.ts:395-460`)**: Critical operational endpoints and expired selfie purges (`AUD-04`) now enforce dedicated attendance permissions and self-approval guards in the backend (documented in Report `03`).

However, **four substantive defects and release blockers remain** across schema precision, broken Web admin export/import auth, offline/native QR blockers on mobile, and time-tracking immutability (`PHX-009`).

---

## 2. Lifecycle & Controls Audit

### 2.1 Check-in / Check-out, Shifts, Missing Punches & Timezone Handling
- Workspace shift policies, grace windows, cross-midnight shift boundaries, and missing-punch state machine logic reside in `AttendanceService` and `AttendanceOperationsController`, backed by per-employee mutex locking (`runWithEmployeeLock`).
- **Floating-Point Payable Units (`PHX-028`, P2)**: `schema.prisma` defines `AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`, and related HRMS attendance snapshot allowance/day columns as `Float` (`DOUBLE PRECISION`) rather than fixed-precision `Decimal`. Accumulating fractional days (e.g., `0.5`, `0.333...`, shift allowances) across monthly cycles risks binary floating-point rounding drift directly consumed by Payroll runs.
- **Selfie, QR & Geofence Verification (`attendance-verification`, Mobile)**:
  - Backend verification (`attendance.verification`) validates location, QR, and selfie payloads submitted by clients.
  - On **Mobile (`AtmpQrScannerModule.kt:46-55`)**, native Android QR scanning lacks ML Kit / CameraX SDK dependencies (`PROPOSED` blocker under `AGENTS.md`), preventing production native QR attendance scanning (`PHX-036`, P1).
- **Offline Attendance & Replay (`syncEngine.ts`, `attendanceOfflineService.ts`)**:
  - Mobile queues offline attendance actions and passes client timestamps/idempotency keys via `syncEngine`. Server-side validation must reconcile late offline arrivals against shift lock/payroll-finalization windows; while basic idempotency exists in sync pipelines, real device tests (Android/iOS) are completely unverified (`0` device builds verified).
- **Task Time Tracking (`PHX-009`, P1)**: As detailed in Report `06` (`time-tracking.service.ts:655-657,801-832,928-941`), task time entries lack task-scope privacy checks on listing and remain mutable after manager approval.

### 2.2 Web Operations Panels & Broken Downloads
- **Broken Auth Header in Attendance Exports & Templates (`PHX-035`, P1)**:
  - `web-frontend/src/lib/api/client.ts:71-85` stores access tokens strictly in JS memory (`accessToken`) paired with an `HttpOnly` refresh cookie — `localStorage.getItem('token')` is NEVER populated by the current auth client.
  - Yet `web-frontend/src/components/attendance/operations/AdjustmentLedgerPanel.tsx:51` and `web-frontend/src/components/attendance/operations/ImportWizardPanel.tsx:161` build manual `fetch` Authorization headers using `localStorage.getItem('token')`. This sends empty bearer credentials and causes **401 Unauthorized** failures for users exporting adjustment ledger CSVs or downloading import CSV templates.

### 2.3 Mobile Lint & UI Parity
- `mobile-frontend` ESLint currently **FAILS** with `2` errors in Attendance (`PHX-038`):
  - `mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx:66:1` (`import/order`)
  - `mobile-frontend/tests/unit/part9/attendance-security.test.ts:4:1` (`import/order`)
- Mobile Jest `npm test` executed `90` suites passed (`1,383` tests passed), with **`12` suites (`72` tests) skipped**, leaving parts of automated test coverage disabled in CI checks.

---

## 3. Detailed Findings

### PHX-035 — Attendance Adjustment CSV Export & Import Template Download fail with `401` due to empty `localStorage.getItem('token')`
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Attendance Web Operations
- **Affected platform**: Web Frontend
- **Exact file path**: `web-frontend/src/components/attendance/operations/AdjustmentLedgerPanel.tsx`, `web-frontend/src/components/attendance/operations/ImportWizardPanel.tsx`, `web-frontend/src/lib/api/client.ts`
- **Exact line numbers**: `AdjustmentLedgerPanel.tsx:51`; `ImportWizardPanel.tsx:161`; `client.ts:71-85`
- **Relevant function or component**: `AdjustmentLedgerPanel` CSV export handler; `ImportWizardPanel` template download handler
- **Root cause**: The web API client migrated access tokens to an in-memory variable (`accessToken` + HttpOnly refresh cookie), removing tokens from `localStorage`. Two attendance file-download handlers still invoke native `fetch` reading `localStorage.getItem('token')`.
- **Current behavior**: Clicking "Export" on the Attendance Adjustment Ledger or downloading the bulk import template fails authentication (`401 Unauthorized`).
- **Expected behavior**: File downloads must use the central authenticated API client (`apiFetch` / blob helper) with in-memory bearer token injection and automatic refresh-token retry.
- **Affected roles**: HR Managers, Attendance Admins, Payroll Managers, Supervisors performing bulk imports or adjustment exports on Web.
- **Required conditions**: Any logged-in Web session after migration to memory-only tokens.
- **Business impact**: Bulk attendance onboarding/imports and payroll-adjustment CSV exports are broken in the Web UI.
- **Security impact**: None direct (fails closed with `401`), though encourages developers/users to look for insecure workarounds if left broken.
- **Founder explanation**: Two download buttons in the Web Attendance section (CSV export for adjustments and template download for bulk import) look in old browser storage where auth tokens are no longer kept, so every download gets rejected as "Unauthorized".
- **Safe local verification procedure**: Log in on Web locally, navigate to Attendance Operations -> Adjustments or Import Wizard, open browser Network DevTools, and trigger export/template download; inspect outgoing `Authorization` header and `401` status.
- **Recommended fix**: Replace raw `fetch` + `localStorage.getItem('token')` calls in `AdjustmentLedgerPanel.tsx` and `ImportWizardPanel.tsx` with a `downloadAuthenticatedBlob()` helper on `lib/api/client.ts` utilizing `accessToken` + refresh retry.
- **Regression tests required**: Web unit/DOM test verifying authenticated blob downloads read the memory `accessToken` and never reference `localStorage.getItem('token')`; grep check across `web-frontend/src/` for stale `localStorage.getItem('token')` calls.
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified in browser runtime.

---

### PHX-028 (Attendance Scope) — `Float` precision columns for `payableUnits` and allowance/day totals
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Attendance & Payroll Schema (`schema.prisma`)
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/prisma/schema.prisma`
- **Exact line numbers**: `AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`, plus 14 HRMS attendance snapshot/leave/retro `Float` columns (total `16` `Float` columns audited)
- **Relevant function or component**: `AttendanceRecord`, `AttendanceMonthlySummary` models
- **Root cause**: Fractional unit counts (`payableUnits`, shift allowance amounts, day deltas) were modeled as IEEE-754 `Float` (`DOUBLE PRECISION`) instead of `Decimal` (`NUMERIC`).
- **Current behavior**: Repeated additions/subtractions of fractional shift credits or half-days introduce precision rounding drift (`0.1 + 0.2 !== 0.3`) before feeding `payroll-calculator.ts`.
- **Expected behavior**: Store monetary and payroll-input day units as fixed-scale `Decimal` (`@db.Decimal(10, 4)` or `@db.Decimal(12, 2)`) and sum via `Prisma.Decimal`.
- **Affected roles**: Employees, Payroll Managers, Finance.
- **Required conditions**: Accumulation of half-days, fractional shift weights, or monetary attendance allowances across pay periods.
- **Business impact**: Subtle 1-cent / fractional-day discrepancies in monthly payroll and payslips.
- **Security impact**: Financial calculation integrity defect.
- **Founder explanation**: Attendance day counts and shift allowances are stored using an approximate decimal format (`Float`) instead of exact accounting decimals, causing small rounding errors when added up for payroll.
- **Safe local verification procedure**: Inspect `schema.prisma` column types for `payableUnits` and `*AllowanceAmount`; sum repeating decimal shift fractions in unit tests.
- **Recommended fix**: Plan a non-destructive Prisma migration casting those 16 `Float` columns to `Decimal` (`USING col::numeric(...)`) preserving all live data per `AGENTS.md` §4.
- **Regression tests required**: Unit & integration test validating exact arithmetic across 31-day attendance aggregation into payroll gross calculation.
- **Dependencies**: Coordinates with HRMS Payroll (`PHX-028`).
- **Previously reported**: Yes (Attendance / HRMS Audit).
- **Current verification status**: `NOT FIXED`.

---

### Linked Cross-Module Findings in Attendance
- **PHX-009 (P1)**: `time-tracking.service.ts:655-657,801-832,928-941` — Task time entry read-scope leak and post-approval mutability.
- **PHX-036 (P1)**: `mobile-frontend` — `AtmpQrScannerModule.kt:46-55` lacks ML Kit / CameraX SDK (`PROPOSED`), blocking native QR punch verification; zero physical device builds verified for offline/background punch replay.
- **PHX-038 (P2)**: `mobile-frontend` — 2 ESLint errors in Attendance screen/test files (`AttendanceHomeScreen.tsx:66:1`, `attendance-security.test.ts:4:1`).

---

## 4. Verification Status Summary
- Mobile Attendance unit suites pass (`attendance-governance.test.ts`, `attendance-security.test.ts`, `offline-sync-lifecycle.test.ts`, `timer-verification-i18n.test.ts`, `timerReconciliation.test.ts`), though ESLint fails on 2 `import/order` errors in Attendance files and `12` total mobile Jest suites (`72` tests) were skipped.
- Backend Prisma schema validated cleanly (`npx prisma validate` exit `0`); backend `tsc`/Jest runs executing separately.
