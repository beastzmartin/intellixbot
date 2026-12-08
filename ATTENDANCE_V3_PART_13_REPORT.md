# Intellix.Bot — Attendance 3.0 Part 13 Implementation Report
## Advanced Native Mobile Attendance & Workforce Experience

## 1. Executive Summary

- **Milestone:** Attendance 3.0 — **Part 13: Advanced Native Mobile Attendance & Workforce Experience**
- **Date:** 2026-12-08
- **Branch:** `feat/mobile-app`
- **Status:** Complete & Verified across Mobile (`tsc --noEmit`, ESLint `0` errors, OpenAPI & Permission Drift Checks, `69` active Jest suites / `1,120` passing tests, Vite Web Preview build, iOS & Android Metro production release bundles) and Backend (`prisma validate`, `tsc --noEmit`, `nest build`, `16/16` HR/HRMS unit suites / `148/148` passing tests, `6/6` PostgreSQL 16 E2E suites / `30/30` passing tests)
- **Intentional Deferrals Preserved:** **Part 08** (physical biometric devices, ZKTeco/Anviz/Hikvision connectors, RFID/NFC/fingerprint terminals, shared kiosk mode), **Part 11** (Central Report Center redesign & scheduled pipelines), and **Part 12** (advanced Automation Studio & distributed cron architecture) remain intentionally untouched.

Part 13 upgrades [`mobile-frontend/`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/) into a cohesive, native-first Attendance and Workforce Management client running directly on top of the authoritative [`backend/`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/) calculation, verification, policy, approval, field workforce, and HRMS engines without creating any parallel attendance ledger, duplicate approval engine, or unapproved native dependency.

---

## 2. Reused Infrastructure vs. New Capabilities

| Subsystem | Authoritative Source Reused | Part 13 Mobile Upgrade / Addition |
| --- | --- | --- |
| **Authentication & Tenant Scope** | `ConfirmedScope`, `workspaceContext`, `useScopedQuery`, `useCachedScopedQuery` | Converted `useTodayAttendance`, Home Attendance Overview, Calendar, My Policy, Submitted Requests, and HRMS Leave queries onto `useCachedScopedQuery` for seamless offline survival across restarts |
| **Permissions & Capability Gating** | `mobile-frontend/src/access/capabilities.ts` (`300/300` registry keys) | Enforced per-capability gating across deep links (`TenantNavigator.tsx`), Quick Actions, Team Operations, Supervisor Crew, and Leave/Shift tabs |
| **Design System & Accessibility** | Graphite tokens (`design/theme.ts`), `Panel`, `Button`, `Chip`, `TextField`, `SearchField`, `Sheet`, `Segmented`, `StatusTag`, `ProgressBar`, `MetricCard`, `Icon` | Eliminated ad-hoc raw `<TextInput>` / custom chips on Leave & Shifts screens; standardized 4pt spacing, tabular monospace counters (`fontVariant: ['tabular-nums']`), AA semantics, and 44pt targets |
| **Attendance Calculation & Verification** | `AttendanceService`, `AttendancePoliciesService`, `AttendanceReconciliationService` | Added pure helpers [`timer.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/timer.ts) and [`verification.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/verification.ts) anchored strictly to server timestamps and policy combinations |
| **Offline Sync Queue** | `outboxQueue.ts`, `syncEngine.ts`, `attendanceOfflineService.ts` | Upgraded to explicit 8-state lifecycle (`queued`, `syncing`, `synced` receipt, `conflict`, `failed`, `expired`), offline `BREAK_START`/`BREAK_END` categories, server-time expiry, and complete sign-out purge |
| **Backend Contracts** | `contracts/api/openapi.json` | Surgical additive DTO/metadata additions cleanly exported and verified with `check:api-drift` |

---

## 3. Parity Audit Gaps & Fixes Resolved

1. **Multi-Session Timer Inflation (`TodayAttendanceCard.tsx`):** Previously calculated elapsed time continuously from `record.checkInAt`, inflating worked hours across inter-session gaps and breaks. Replaced with [`computeLiveWorkTimers`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/timer.ts), summing closed non-break work sessions plus open active session duration while pausing work growth and running a separate live Break timer on break.
2. **Offline Today State & Missing Offline Break Queue (`useTodayAttendance.ts`):** Switched `useScopedQuery` -> `useCachedScopedQuery`, added offline `BREAK_START` / `BREAK_END` queuing with break category (`LUNCH | TEA | PERSONAL | REST`), tracked `SyncedReceipt` history, and gated local expiration checks strictly behind authoritative `serverTimestamp` (preventing unverified device wall-clock expiration).
3. **Offline DTO Validation Gap (`backend/src/modules/hr/dto/hr.dto.ts`):** `OfflineAttendanceEventDto` lacked `@IsOptional()` properties for `breakCategory`, `captureChallengeId`, `accessibilityFallback`, and `accessibilityReason`, causing NestJS `forbidNonWhitelisted` to reject offline events carrying those fields. Added clean validated optional DTO fields and persisted `breakCategory` during `BREAK_START` offline sync in [`attendance.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts).
4. **AND/OR Verification Combinations (`verification.ts`):** Upgraded punch checklist to evaluate `verificationCombinations` and `checkOutVerificationCombinations` (`OR` across combinations, `AND` inside each combination), distinguishing hard permission blocks from pending capture without blocking alternative valid verification options (e.g., QR when GPS is denied).
5. **Sign-Out Queue Purge Leak (`cacheStore.ts`, `navigation/index.tsx`):** `clearAllOfflineCache()` previously missed `@atmp/offline_outbox/v1` and sync receipts on sign-out. Added `clearAllOfflineStateOnSignOut()` and wired it cleanly on sign-out.
6. **Deep Link & Push Routing Blindspots (`deepLinkParser.ts`, `notifications/logic.ts`, `TenantNavigator.tsx`):** Added support for `?tab=` queries, `team-attendance` alias, and push resource routing for Attendance Records, Corrections, Disputes, Verification Reviews, Workforce Requests, Field Visits, Location Authorizations, Shifts, Policies, and Payslips.
7. **Leave Type Reload Bug (`HrmsLeaveScreen.tsx`):** Removed `selectedTypeId` from `load()` dependencies (replaced with clean `useCachedScopedQuery` + effect-initialized default selection), eliminating redundant reloads when changing leave types.
8. **Field `START_TRAVEL` Offline Handling (`MobileFieldDutyPanel.tsx`):** Added explicit honest notice when `START_TRAVEL` is attempted offline (preserving offline queue exclusively for backend-supported `FIELD_VISIT_CHECK_IN` and `FIELD_VISIT_COMPLETE`).
9. **`TeamAttendanceScreen.tsx` Operations Tab Alignment:** Fixed `opsTab` state mismatch (`'AWAITING_MY_APPROVAL'` vs `'PENDING' | 'MISSING' | 'HISTORY'`) and added `command-center/filters` + paginated `command-center/records`.

---

## 4. Backend Additive Alignment & OpenAPI Contracts

- [`backend/src/modules/hr/dto/hr.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/dto/hr.dto.ts): Added validated optional `breakCategory`, `captureChallengeId`, `accessibilityFallback`, `accessibilityReason` on `OfflineAttendanceEventDto`.
- [`backend/src/modules/hr/services/attendance.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts): Propagated `breakCategory` on `BREAK_START` offline sync and challenge/fallback evidence fields on check-in/check-out offline sync.
- [`backend/src/modules/hr/services/attendance-policies.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-policies.service.ts): Extended `getMyPolicyAndAllowances` additively with `workspaceTimezone`, `policyMeta`, and `authorizedLocations` (redacted safely per policy).
- [`backend/src/modules/hr/services/attendance-command-center.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-command-center.service.ts): Extended `buildSelfServiceBundle` additively with `tomorrowSchedule` and `openExceptionsCount`.
- Exported updated [`contracts/api/openapi.json`](file:///Users/muzammil/Documents/Task%20Management%20System%20/contracts/api/openapi.json) and regenerated [`mobile-frontend/src/api/generated/openapi.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/api/generated/openapi.ts).

---

## 5. Native Mobile Architecture & Design System Compliance

- **No New Dependencies Added:** Zero changes to [`mobile-frontend/package.json`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/package.json); all UI glyphs continue using existing vector-free [`Icon.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/design/components/Icon.tsx) (`DEC-226`) without haptic packages (`DEC-227`).
- **Fail-Closed Native Bridges:** Location (`AtmpLocation`), Camera (`AtmpCamera`), QR (`AtmpQrScanner`), File Picker (`AtmpDocumentPicker`), and Push (`AtmpPush`) remain fail-closed when native projects (`android/` / `ios/` currently hold `NATIVE_CONFIG.md`) are absent, with full recovery UX and Web preview compatibility.

---

## 6. Attendance Home, Server-Anchored Multi-Session Timer & Verification Engine

- [`timer.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/timer.ts): `createClockAnchor`, `getAnchoredNowMs`, `computeLiveWorkTimers`, `formatTimerDuration`, `formatHoursMinutes`.
- [`verification.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/verification.ts): `evaluateVerificationRequirements` evaluating OR/AND policy combinations and contextual permission/offline blockers.
- [`TodayAttendanceCard.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/TodayAttendanceCard.tsx): Rebuilt hero card with tabular live work/break counters, shift target progress bar, raw vs approved OT readout, break controls on both Home Dashboard (`compact`) and Attendance Home, OR/AND verification checklist, contextual settings/consent recovery, and Pending Sync Queue inspector `Sheet`.
- [`AttendanceHomeScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx): Workspace-local clock header (`formatWorkspaceHeaderClock`), clock-skew notice banner, Today & Tomorrow schedule cards, 2-column Quick Actions (`Calendar`, `Requests`, `My policy`, `Shifts`, `Leave`, `Team hub`), weekly/monthly summary, monthly allowance meters, privacy consent controls, trusted devices management, and verification appeals.
- [`useHomeDashboard.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/dashboards/useHomeDashboard.ts) & [`HomeDashboard.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/dashboards/components/HomeDashboard.tsx): Passed live policy allowances, server timestamp anchor, and self-service overview directly to the home attendance panel.

---

## 7. Device Permissions & Fail-Closed Native Recovery

- [`mobile-frontend/src/infrastructure/permissions/attendancePermissions.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/permissions/attendancePermissions.ts): Centralized permission snapshot evaluation (`evaluatePermissionSnapshot`), GPS accuracy & mock-location grading (`assessGpsFixQuality`), foreground capture helpers (`captureVerifiedGpsWithGuidance`, `captureSelfieWithGuidance`), push permission prompts (`requestNotificationPermissionWithGuidance`), and direct settings navigation (`openAppPermissionSettings`), never bypassing server verification rules.

---

## 8. Offline Outbox Sync Engine, 8-State Lifecycle & Logout Wipe

- [`outboxQueue.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/offline/outboxQueue.ts) & [`syncEngine.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/offline/syncEngine.ts): Added `'expired'` state (`OFFLINE_EVENT_EXPIRED`), scoped `SyncedReceipt` history (`@atmp/offline_sync_receipts/v1`), and `expireStaleAttendanceForScope` anchored cleanly to server timestamps.
- [`cacheStore.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/offline/cacheStore.ts) & [`navigation/index.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/navigation/index.tsx): Added `clearAllOfflineStateOnSignOut()` removing scoped read caches, outbox items, and sync receipts on sign-out.

---

## 9. Attendance Calendar, Daily Timeline & My Policy

- [`AttendanceCalendarPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/AttendanceCalendarPanel.tsx) & [`AttendanceHistoryScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendanceHistoryScreen.tsx): Added Monthly/Weekly view toggle, Month/Year quick jump `Sheet`, all 6 display modes (`STATUS`, `HOURS`, `LATE_OT`, `VERIFICATION`, `SHIFT_LEAVE`, `WORK_MODE`), exception filter, non-absent Future Scheduled legend, offline cached snapshots (`<SyncNotice>`), chronological Daily Timeline `Sheet` (punches, raw vs rounded times, policy/payroll lock info, offline queue/receipt matches, prefilled correction/request CTA).
- [`AttendancePolicyScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendancePolicyScreen.tsx): Dedicated human-readable My Policy & Allowances screen covering effective shift/grace/rounding rules, allowed work modes, AND/OR verification combinations, authorized geofence sites (with remote privacy protection), and live monthly quotas (late occurrences/minutes, regularizations, OT caps, break limits, Comp-Off balance/expiry).

---

## 10. Unified Employee Request & Self-Service Center

- [`AttendanceRequestsScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendanceRequestsScreen.tsx): Multi-category mobile request composer (`REGULARIZATION`, `CORRECTION`, `DISPUTE`, `OVERTIME`, `COMP_OFF`, `WORK_MODE`, `SHIFT_EXCHANGE`) with coworker directory picker, evidence upload (`getFilePicker` + `uploadWorkspaceFile`), and consolidated **My requests** tracker merging Unified Approvals (`SUBMITTED_BY_ME`) + HRMS Workforce Requests with detail `Sheet`, before/after comparison, comments, Resubmit (`CHANGES_REQUESTED`), and confirmed Withdraw (`PENDING`).

---

## 11. Leave Management, Shifts & Holiday Calendar Upgrades

- [`HrmsLeaveScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsLeaveScreen.tsx): Fixed `selectedTypeId` reload dependency bug, added offline caching (`useCachedScopedQuery`), upgraded form to Graphite inputs, added `HOURLY` (`startTime` / `endTime`) + `HALF_DAY` (`FIRST_HALF` / `SECOND_HALF`) support, rendered full Comp-Off FIFO lots/expiries + Overtime credit requests + upcoming holidays + conflict reconciliation + manager approve/reject actions.
- [`HrmsShiftsScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsShiftsScreen.tsx): Added dedicated **Holidays** tab (`fetchHrmsHolidayCalendars` + fallback), Today + Tomorrow shift summary cards, searchable coworker picker for swaps, and standalone Attendance-only schedule/holiday fallback via `getOverview` / `getMyPolicyAndAllowances`.

---

## 12. Manager Hub, Workforce Operations Inbox, Supervisor Crew & Field Workforce

- [`MobileOperationsInboxPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileOperationsInboxPanel.tsx): Added `fetchUnifiedAttendanceApprovalDetail` diff viewer (`savedBefore` / `savedAfter`), stale drift warning, self-approval block notice, discussion comment composer, `REQUEST_PROOF` + `REQUEST_CHANGES` + `APPROVE` + `REJECT` + `RESUBMIT`, custom override input for Missing Punch fixes, and inline error feedback.
- [`MobileSupervisorCrewPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileSupervisorCrewPanel.tsx): Added `MARK_STATUS` (`PRESENT`, `HALF_DAY`, `ABSENT`, `ON_DUTY`), selectable `workMode` (`ON_SITE`, `FIELD`, `HYBRID`, `REMOTE`), All/No-app filter + Select All, pre-submit confirmation summary (including accountless worker count), and inline success/error banners.
- [`MobileFieldDutyPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileFieldDutyPanel.tsx) & [`MobileTeamFieldBoardPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileTeamFieldBoardPanel.tsx): Bound `fetchFieldLocationsMobile`, `fetchFieldTimelineMobile`, `supervisorVerifyFieldVisitMobile`, GPS prefill for temporary site authorizations, linked `TaskDetail` navigation from visits, and honest offline `START_TRAVEL` guidance.
- [`TeamAttendanceScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/TeamAttendanceScreen.tsx): Added `SearchField`, Branch/Department/Team/Shift/WorkMode filter strips (`command-center/filters`), paginated `command-center/records` (`Load next/prev page`), and synced filter parameters into `SupervisorCrewRoster`.

---

## 13. Notifications, Deep Linking & Workspace Localization

- [`mobile-frontend/src/i18n/index.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/i18n/index.ts), [`dates.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/components/dates.ts), [`contextStore.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/workspaces/contextStore.ts), [`PreferencesScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/account/screens/PreferencesScreen.tsx), [`ProfileScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/account/screens/ProfileScreen.tsx): Synced account locale (`en`/`hi`), `12H`/`24H` time preference, and workspace IANA timezone globally across headers, calendars, timelines, and sync queues; reset cleanly on sign-out.
- [`deepLinkParser.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts), [`notifications/logic.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/notifications/logic.ts), [`TenantNavigator.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/navigation/TenantNavigator.tsx), [`types.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/navigation/types.ts): Registered `AttendancePolicy` and `AttendanceRequests` routes and complete `DeepLinkTarget` capability-checked navigation.

---

## 14. Verification & Test Matrix (All Post-Final-Edit Results)

| Check Scope | Command / Run | Observed Result |
| --- | --- | --- |
| **OpenAPI Export & Mobile Contract/Permission Drift** | `backend npm run openapi:export` (`task-8820`), `mobile-frontend npm run check:api-drift` & `check:permissions-drift` (`task-9156`) | **PASS** — `contracts/api/openapi.json` valid, `0` API drift, `300/300` permission keys synchronized |
| **Mobile TypeScript & ESLint** | `cd mobile-frontend && npm run typecheck && npx eslint src tests --ext .ts,.tsx --quiet` (`task-9156`) | **PASS** — `0` TS errors, `0` ESLint errors |
| **Mobile Part 13 Unit & Component Suite** | `cd mobile-frontend && npx jest tests/unit/part13-attendance --runInBand` (`task-9138` & re-run inside `task-9156`) | **PASS** — `5/5` suites (`timer-verification-i18n`, `offline-sync-lifecycle`, `deep-links-and-notifications`, `contracts-and-permissions`, `screens-smoke`), `39/39` tests |
| **Mobile Full Jest Suite** | `cd mobile-frontend && npm test -- --runInBand` (`task-9156`) | **PASS (active suites)** — `69` passed, `12` skipped (`81` total suites) \| `1,120` passed, `72` skipped (`1,192` total tests) in `13.021 s` (`12` `live-*.test.ts` / environment-gated suites pre-skipped) |
| **Mobile Vite Web Preview Production Build** | `cd mobile-frontend && npx vite build --config vite.web.config.ts --outDir /tmp/atmp-web-preview-dist` (`task-9156`) | **PASS** — `999` modules transformed cleanly in `5.90 s` (`0` errors) |
| **Mobile iOS & Android Production JS Release Bundles** | `npx react-native bundle --platform ios|android --dev false` (`task-9156`) | **PASS** — Metro `v0.81.5` wrote iOS (`4` assets) and Android (`6` assets) release bundles with `0` errors |
| **Backend Prisma Validation, TS & Production Build** | `cd backend && npx prisma validate && npx tsc -p tsconfig.build.json --noEmit && npm run build` (`task-9151`) | **PASS** — Schema valid, `0` TS errors, clean `nest build` |
| **Backend HR & HRMS Unit Tests** | `cd backend && npx jest test/unit/hr test/unit/hrms ... --runInBand` (`task-9151`) | **PASS** — `16/16` suites, `148/148` tests (`0` failures, `104.59 s`) |
| **Backend Live PostgreSQL 16 E2E Suites** | `cd backend && npm run test:e2e -- --runInBand` for `attendance-v3-part02`, `part04`, `part05`, `part07`, `part09`, `part10` (`task-9182`) | **PASS** — `6/6` suites, `30/30` tests against PostgreSQL 16 (`0` failures, `246.612 s`) |

---

## 15. Environment & Native Platform Limitations

- **No Physical Android/iOS Runtime Binaries:** [`mobile-frontend/android/NATIVE_CONFIG.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/android/NATIVE_CONFIG.md) and [`mobile-frontend/ios/NATIVE_CONFIG.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/ios/NATIVE_CONFIG.md) define native module specs only; no `.xcodeproj` or Gradle project exists in this repo (`REL-BLK-001`), so live APK/IPA compilation and on-device hardware testing (`AtmpLocation`, `AtmpCamera`, `AtmpQrScanner`, `AtmpPush`, `AtmpDocumentPicker`) cannot run in this environment and are not claimed as executed. Verified execution covers Node Jest (`69` suites), Vite Web Preview bundle, and Metro iOS/Android JS release bundling.
- **Pre-Skipped Mobile Live Suites:** `12` suites (`72` tests) remain skipped under default Jest environment configuration when `MOBILE_API_URL` and live QA credentials are unset.

---

## 16. Intentional Deferrals & PostgreSQL Data Integrity

- **Deferred Modules Untouched:** Part 08 (physical biometric terminals/RFID/NFC/kiosks), Part 11 (Central Report Center), and Part 12 (Automation Studio scheduler) were strictly excluded per scope rules.
- **Zero Destructive DB Operations:** Local PG16 (`~/.atmp-postgres/start.sh`) ran read/test migrations strictly on isolated `*_test` DBs via `test/e2e/setup-env.ts` with zero drops, resets, or truncations of existing data (`AGENTS.md` §4).

---

## 17. Modified & Created Files

### Backend & Contracts
- [`contracts/api/openapi.json`](file:///Users/muzammil/Documents/Task%20Management%20System%20/contracts/api/openapi.json)
- [`backend/src/modules/hr/dto/hr.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/dto/hr.dto.ts)
- [`backend/src/modules/hr/services/attendance.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts)
- [`backend/src/modules/hr/services/attendance-policies.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-policies.service.ts)
- [`backend/src/modules/hr/services/attendance-command-center.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-command-center.service.ts)

### Mobile Infrastructure, Localization, Permissions & Navigation
- [`mobile-frontend/src/api/generated/openapi.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/api/generated/openapi.ts)
- [`mobile-frontend/src/api/responses.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/api/responses.ts)
- [`mobile-frontend/src/config/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/config/api.ts)
- [`mobile-frontend/src/i18n/index.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/i18n/index.ts)
- [`mobile-frontend/src/components/dates.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/components/dates.ts)
- [`mobile-frontend/src/infrastructure/permissions/attendancePermissions.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/permissions/attendancePermissions.ts)
- [`mobile-frontend/src/infrastructure/offline/cacheStore.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/offline/cacheStore.ts)
- [`mobile-frontend/src/infrastructure/offline/outboxQueue.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/offline/outboxQueue.ts)
- [`mobile-frontend/src/infrastructure/offline/syncEngine.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/offline/syncEngine.ts)
- [`mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts)
- [`mobile-frontend/src/features/notifications/logic.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/notifications/logic.ts)
- [`mobile-frontend/src/features/workspaces/contextStore.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/workspaces/contextStore.ts)
- [`mobile-frontend/src/features/account/screens/PreferencesScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/account/screens/PreferencesScreen.tsx)
- [`mobile-frontend/src/features/account/screens/ProfileScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/account/screens/ProfileScreen.tsx)
- [`mobile-frontend/src/navigation/types.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/navigation/types.ts)
- [`mobile-frontend/src/navigation/index.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/navigation/index.tsx)
- [`mobile-frontend/src/navigation/TenantNavigator.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/navigation/TenantNavigator.tsx)

### Mobile Attendance, Dashboards & HRMS Feature Modules
- [`mobile-frontend/src/features/attendance/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/api.ts)
- [`mobile-frontend/src/features/attendance/timer.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/timer.ts)
- [`mobile-frontend/src/features/attendance/verification.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/verification.ts)
- [`mobile-frontend/src/features/attendance/attendanceOfflineService.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/attendanceOfflineService.ts)
- [`mobile-frontend/src/features/attendance/useTodayAttendance.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/useTodayAttendance.ts)
- [`mobile-frontend/src/features/attendance/components/TodayAttendanceCard.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/TodayAttendanceCard.tsx)
- [`mobile-frontend/src/features/attendance/components/AttendanceCalendarPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/AttendanceCalendarPanel.tsx)
- [`mobile-frontend/src/features/attendance/components/MobileOperationsInboxPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileOperationsInboxPanel.tsx)
- [`mobile-frontend/src/features/attendance/components/MobileSupervisorCrewPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileSupervisorCrewPanel.tsx)
- [`mobile-frontend/src/features/attendance/components/MobileFieldDutyPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileFieldDutyPanel.tsx)
- [`mobile-frontend/src/features/attendance/components/MobileTeamFieldBoardPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileTeamFieldBoardPanel.tsx)
- [`mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx)
- [`mobile-frontend/src/features/attendance/screens/AttendanceHistoryScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendanceHistoryScreen.tsx)
- [`mobile-frontend/src/features/attendance/screens/AttendancePolicyScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendancePolicyScreen.tsx)
- [`mobile-frontend/src/features/attendance/screens/AttendanceRequestsScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendanceRequestsScreen.tsx)
- [`mobile-frontend/src/features/attendance/screens/TeamAttendanceScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/TeamAttendanceScreen.tsx)
- [`mobile-frontend/src/features/dashboards/useHomeDashboard.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/dashboards/useHomeDashboard.ts)
- [`mobile-frontend/src/features/dashboards/components/HomeDashboard.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/dashboards/components/HomeDashboard.tsx)
- [`mobile-frontend/src/features/hrms/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/api.ts)
- [`mobile-frontend/src/features/hrms/screens/HrmsLeaveScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsLeaveScreen.tsx)
- [`mobile-frontend/src/features/hrms/screens/HrmsShiftsScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsShiftsScreen.tsx)

### Mobile Tests
- [`mobile-frontend/tests/unit/part13-attendance/timer-verification-i18n.test.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/tests/unit/part13-attendance/timer-verification-i18n.test.ts)
- [`mobile-frontend/tests/unit/part13-attendance/offline-sync-lifecycle.test.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/tests/unit/part13-attendance/offline-sync-lifecycle.test.ts)
- [`mobile-frontend/tests/unit/part13-attendance/deep-links-and-notifications.test.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/tests/unit/part13-attendance/deep-links-and-notifications.test.ts)
- [`mobile-frontend/tests/unit/part13-attendance/contracts-and-permissions.test.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/tests/unit/part13-attendance/contracts-and-permissions.test.ts)
- [`mobile-frontend/tests/unit/part13-attendance/screens-smoke.test.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/tests/unit/part13-attendance/screens-smoke.test.tsx)
