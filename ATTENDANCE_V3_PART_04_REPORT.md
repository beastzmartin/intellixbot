# Intellix.Bot — Attendance 3.0 Part 04: Smart Attendance Verification & Anti-Fraud Engine Report

- **Date**: 2026-12-07
- **Branch**: `feat/mobile-app` (uncommitted local implementation; not pushed/deployed)
- **Status**: Implemented and verified across Prisma PostgreSQL schema & additive migrations (`20270104000000_attendance_verification_trust_risk` and `20270105000000_attendance_v3_part04_trust_expiry_history`), Backend Domain/Services/DTOs/Controllers, OpenAPI Contract (`contracts/api/openapi.json`), Super Admin & Workspace Web Frontend, React Native Mobile Frontend, unit tests, and PostgreSQL 16 E2E suites.

---

## 1. Existing Working Features Skipped

Per governance rules ("Skip everything already complete and working; never create duplicate services, APIs, database models or attendance engines"), the following existing capabilities were reused directly without recreation:
- **Core Calculation & Operational Date Mapping**: `AttendanceCalculator` (`backend/src/modules/hr/domain/attendance-calculator.ts`), `calculateAttendanceOutcomeWithPolicy`, overnight operational date resolution, split/rotational/flex shift calculations, and derived-only punch rounding (`Attendance 3.0 Parts 01–03`).
- **Hierarchical Policy Engine & Reconciliation**: `AttendancePoliciesService`, `AttendancePoliciesController`, `AttendanceReconciliationService.resolveEffectivePolicyForEmployee`, and `AttendancePolicyWaiver` framework (`Part 02`), extended rather than duplicated for Part 04 verification rules and location exceptions.
- **Transactional Punch Engine & Outbox**: `AttendanceService.runWithEmployeeLock` (`pg_advisory_xact_lock` + threaded `TransactionClient`), `AttendanceSession`, immutable `AttendancePunchEvent`, `LocationAttendanceStamp`, and transactional `OutboxService` (`Part 01`).
- **Location Intelligence Core**: `WorkspaceLocation`, `LocationConsent`, `LocationOperationsService`, `LocationRetentionService`, and continuous schedule tracking (`schedule.ts`), kept strictly separated from punch-time verification capture.
- **Approval Engine, Private Storage & Notification Engine**: `ApprovalEngineService` (linked cleanly via `approvalRequestId` on verification reviews), `PlatformStorageService`, `NotificationEngineService`, `EntitlementsService`, and `SaasSchedulerService`.
- **Biometric Adapter Framework & Core Attendance Routes**: `AttendanceDeviceAdapter`, `AttendanceEmployeeCredential`, `AttendanceDeviceSyncLog`, `AttendanceWebhookController`, and standalone Attendance subscription isolation (`DEC-258`).
- **Automated Retention Sweeps in `AttendanceAutomationService`**: Already scheduled via workspace sweeps (`runWorkspaceSweep`: purges expired QR nonces, expired selfies honoring review holds, and expired location coordinates).

---

## 2. Bugs Fixed

1. **Workspace Attendance Settings Dropping Part 04 Verification Configs**: Fixed `AttendanceReconciliationService.getAttendanceSettings`, `updateAttendanceSettings`, and `UpdateAttendanceSettingsDto` (`backend/src/modules/hr/dto/hr.dto.ts`) which previously omitted or dropped `selfieChallengeRequired`, `selfieRequireLiveCapture`, `livenessMode`, `deviceTrustMode`, `requireApprovalForNewDevice`, `maxRegisteredDevicesPerEmployee`, `autoTrustFirstDevice`, `deviceTrustExpiryDays`, `checkOutVerificationPolicy`, `verificationCombinations`, `checkOutVerificationCombinations`, `gpsMaxAgeSeconds`, `gpsFutureSkewSeconds`, `geofenceBoundaryToleranceMeters`, `networkFailurePolicy`, `networkVpnExceptionModes`, `branchNetworkCidrs`, and `riskPolicy` on `PUT /attendance/settings`.
2. **Single-Employee Kiosk Lockout & Replay Bug**: `attendance_qr_nonces` previously enforced `@@unique([terminalId, nonce])`, blocking the 2nd+ employee from scanning the same live rotating office QR frame; migrated to `@@unique([terminalId, employeeId, nonce])` so multiple employees can scan concurrently while blocking repeat scans by the same employee (`409 QR_TOKEN_REPLAYED`).
3. **`registerMyDevice` Response Shape & Status Drift (`PENDING` vs `PENDING_APPROVAL`)**: Aligned `AttendanceVerificationService.registerMyDevice` to return top-level `id`, `deviceLabel`, `platform`, `status`, `firstSeenAt`, `lastSeenAt`, `trustExpiresAt`, and aligned Web (`TrustedDevicesManager.tsx`), Web `/attendance/corrections`, Mobile (`AttendanceHomeScreen.tsx`), and Mobile `TeamAttendanceScreen.tsx` queries/badges cleanly on canonical `'PENDING'` and `'EXPIRED'` statuses.
4. **Offline `idempotencyKey` Mismatch Across Retry Boundaries**: Fixed Mobile `useTodayAttendance.ts` + `outboxQueue.ts` so failed online punches falling back to the offline outbox preserve the **exact same `idempotencyKey`** (alongside `deviceId`, `platform`, `isMocked`, `clientRecordedAt`, `selfieAssetId`, `captureChallengeId`, `accessibilityFallback`, `accessibilityReason`) rather than generating a divergent key.
5. **`sanitizeWaiverOverrides` Dropping Location Exception Keys**: Added `allowedLocationIds`, `geofenceBoundaryToleranceMeters`, `networkVerificationMode`, `networkVpnExceptionModes`, and `deviceTrustMode` to `sanitizeWaiverOverrides` in `attendance-policy.domain.ts` so temporary authorized location exception waivers apply correctly at runtime.
6. **Direct Generic File Upload Bypass for Attendance Selfies**: Blocked `entityType = 'ATTENDANCE_SELFIE'` in generic `/workspaces/:workspaceId/files/upload` (`FilesController`), forcing all selfie uploads through the security-hardened `/attendance/selfie` endpoint.
7. **DTO Validation Under `enableImplicitConversion`**: Added `@ValidateIf` + nullable handling on optional policy fields (`deviceTrustExpiryDays`) and removed unsupported `limit` query arg from Web `/attendance/corrections` `listAttendance` call.

---

## 3. Features Upgraded & Added

- **Centralized Multi-Factor Verification Orchestrator (`evaluateVerificationRequirements`)**: Evaluates `AND`/`OR` factor combinations across `GPS`, `GEOFENCE`, `QR`, `SELFIE`, `LIVENESS`, `DEVICE_TRUST`, `NETWORK`, `BIOMETRIC`, `MANUAL`, and `OFFLINE_SYNC`; enforces shift `requiredMethods` and check-out modes (`GPS_ONLY`, `INHERIT`, `CUSTOM`); returns structured `VerificationFactorResult[]` (`PASSED`, `FAILED`, `UNAVAILABLE`, `EXPIRED`, `PENDING`, `REVIEW_REQUIRED`); guarantees Super Admin platform restrictions (`allowedMethods`, `maxLocationRetentionDays`, `maxSelfieRetentionDays`, `locationConsentRequired`, `trustedProxyCidrs`) are non-bypassable.
- **Advanced GPS & Geofence Tolerance**: Enforces server-side geofencing across multi-location `WorkspaceLocation` records with configurable `geofenceBoundaryToleranceMeters` (`0–250`m), `maxGpsAccuracyMeters`, `gpsMaxAgeSeconds`, `gpsFutureSkewSeconds`, `mockLocationPolicy` (`ALLOW_LOG`, `WARN`, `REQUIRE_ADDITIONAL_VERIFICATION`, `FLAG_REVIEW`, `BLOCK`), temporary `LOCATION_EXCEPTION` waivers, and location consent isolation from continuous background tracking.
- **Dynamic QR Kiosk Upgrade + Verification History**: Pure-TypeScript ISO-18004 SVG QR renderer (`renderQrSvg.ts`), automatic countdown/rotation, optional action constraint (`?action=CHECK_IN|CHECK_OUT`), workspace/terminal/branch/location containment validation, pause/activate toggles, atomic nonce consumption inside `runWithEmployeeLock`, and scoped `GET /attendance/qr-terminals/history` + Web scan history table (`/attendance/devices`).
- **Live Selfie Hardening & Optional Liveness Interface**: Live webcam capture on Web (`getUserMedia` + `<canvas>`), fail-closed native camera adapter (`attendanceCaptureAdapter.ts`) + Web preview support on Mobile, preview & retake, short-lived single-use `AttendanceCaptureChallenge`, pure-Node magic-byte + dimension validation (`inspectImageBuffer`), duplicate SHA-256 checksum & `SELFIE_ALREADY_USED` cross-punch blocking, `SELFIE_FALLBACK` accessibility routing, authorized binary streaming (`GET /attendance/selfie/:assetId`) with `attendance.selfie_viewed` audit logs, hold-aware expiry purge, and non-fabricated `livenessMode` (`OFF` | `RANDOMIZED_PROMPT` | `PROVIDER` — keeps facial recognition disabled by default with zero biometric identity templates).
- **Privacy-Preserving Trusted Device Registry + Expiry & Activity History**: Salted HMAC-SHA256 `installation_id_hash` storage (zero raw IMEI/MAC collection), `deviceTrustMode` (`OFF`, `OPTIONAL_REGISTER`, `REQUIRED_EXISTING`, `REQUIRE_APPROVAL`), `maxRegisteredDevicesPerEmployee`, `requireApprovalForNewDevice`, `deviceTrustExpiryDays` (`trustExpiresAt` check returning `403 TRUSTED_DEVICE_EXPIRED` when lapsed), device replacement linking, self-revocation (`My Devices`), admin `APPROVE` / `REVOKE` / `BLOCK` / `Renew Trust`, and `GET /attendance/trusted-devices/:deviceId/activity`.
- **Office Network IPv4/IPv6 Verification**: Pure-Node IPv4/IPv6 CIDR & single-IP matching (`evaluateNetworkPolicy`, `isIpInCidr`), branch-specific CIDRs (`branchNetworkCidrs`), remote/VPN mode exemptions (`networkVpnExceptionModes`), configurable step-up/review/block actions (`networkFailurePolicy`), and fail-closed trusted proxy header validation (`extractTrustedClientIp` honoring platform `trustedProxyCidrs`, flagging spoofed `X-Forwarded-For` with `UNTRUSTED_PROXY_HEADER_IGNORED`).
- **Explainable Anti-Fraud Risk Engine (`assessAttendanceRisk`)**: Evaluates deterministic signals (`OS_MOCK_LOCATION_SIGNAL`, `ABNORMALLY_LOW_GPS_ACCURACY`, `STALE_GPS_FIX`, `IMPOSSIBLE_TRAVEL_DETECTED`, `UNTRUSTED_PROXY_HEADER_IGNORED`, `REPEATED_DEVICE_CHANGES`, `REVOKED_OR_BLOCKED_DEVICE`, `REUSED_SELFIE_EVIDENCE`, `QR_REPLAY_ATTEMPT`, `OFFLINE_CONFLICTS`) into `LOW`/`MEDIUM`/`HIGH`/`CRITICAL` risk levels, configurable response actions, explicit `confidenceLimitations`, and `neverAutoDeductOrDiscipline: true`.
- **Verification & Exception Center, Effective Preview & Super Admin Controls**: Unified review queues (`FAILED_VERIFICATION`, `SUSPICIOUS`, `PENDING_OFFLINE`, `DEVICE_TRUST`, `LOCATION_DISCREPANCY`, `SELFIE_FALLBACK`), `ApprovalEngineService` linking, locked-period `409` guards, employee appeals, redacted evidence timeline drawer, Effective Verification Preview in `AttendancePoliciesHub`, and Super Admin `maxSelfieRetentionDays` + `trustedProxyCidrs` UI controls (`AttendanceAdminPage`).

---

## 4. Verification Architecture

1. **Pre-Punch**: Client gathers optional/required evidence (GPS fix w/ `clientRecordedAt`, rotating QR token, live selfie via consumed `AttendanceCaptureChallenge`, privacy-preserving installation header `X-Device-Id`, single `Idempotency-Key`).
2. **Authoritative Evaluation (`AttendanceService.runWithEmployeeLock` + `AttendanceVerificationService`)**:
   - Validates `EntitlementsService` feature entitlements (`attendance`, `attendance_qr`, `attendance_selfie`, `attendance_geofencing`, `attendance_offline`).
   - Resolves `EffectiveAttendancePolicy` via `AttendanceReconciliationService` (`Platform -> Waivers -> Hierarchy -> Default`) and operational date key.
   - Extracts trusted client IP (`extractTrustedClientIp`) and evaluates network allowlists.
   - Evaluates trusted device binding (`evaluateOrRegisterDeviceForPunch`, checking revocation/blocking/approval/max limit/expiration).
   - Evaluates GPS freshness/accuracy/`isMocked` and server-side `WorkspaceLocation` geofences (`allowedLocationIds` + `geofenceBoundaryToleranceMeters`).
   - Executes `evaluateVerificationRequirements` + `assessAttendanceRisk`.
3. **Atomic Persistence & Downstream Triggers**: Writes `AttendanceRecord`, `AttendanceSession`, `AttendancePunchEvent`, `AttendanceQrNonce`, `AttendanceVerificationReview`, `ApprovalRequest`, and `OutboxService` domain events inside a single `TransactionClient`, followed cleanly by `recalculateEmployeeDay`.

---

## 5. Security Improvements

- **Anti-Spoofing**: Ignores client `insidePlace` / distances / risk flags; strips spoofed `X-Forwarded-For` unless peer IP matches platform `trustedProxyCidrs`; blocks renamed executable/malformed uploads via `inspectImageBuffer` magic-byte & dimension verification.
- **Anti-Replay & Ownership**: Enforces single-use expiring `AttendanceCaptureChallenge` + `SELFIE_ALREADY_USED` cross-punch lock + same-workspace uploader ownership check; enforces per-employee `(terminalId, employeeId, nonce)` QR uniqueness and timing-safe HMAC verification.
- **Privacy & Retention Minimization**: Stores HMAC-hashed `installationIdHash` & `ipHash` instead of raw identifiers; redacts `selfieAssetId` & coordinates on multi-employee list views and for unauthorized viewer roles; purges expired selfie binaries (`purgeExpiredSelfieEvidence`) and expired GPS coordinates while respecting active review legal holds and preserving `workMinutes`/`verificationStatus`.
- **Non-Punitive Safeguard & Period Immutability**: Enforces `neverAutoDeductOrDiscipline: true` across risk scoring and blocks review mutations on finalized payroll or `LOCKED` attendance periods (`409`).

---

## 6. Policy & HRMS Integrations

- Reuses `HrmsWorkforcePolicy` & Part 02 `AttendancePolicy` profiles cleanly across standalone Attendance workspaces and HRMS-enabled workspaces (`syncHrmsPolicy` syncs WorkspaceSettings updates to active workspace policies).
- Honors HRMS shift `requiredMethods`, roster overrides, holiday/weekly-off schedules, and `HrmsAttendancePeriod` / `HrmsPayrollRun` period locks across `decideVerificationReview` and `syncOfflineEvents`.
- Reuses `ApprovalEngineService` (`ATTENDANCE_VERIFICATION_REVIEW`) and `NotificationEngineService` / `AutomationCapabilityRegistry` (without activating unverified Central Wallet `PER_USE` billing per `DEC-215`).

---

## 7. API & Database Changes

- **Migrations & Rollbacks (`backend/prisma/`)**:
  - [`20270104000000_attendance_verification_trust_risk`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/migrations/20270104000000_attendance_verification_trust_risk/migration.sql) (+ [down.sql](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/rollbacks/20270104000000_attendance_verification_trust_risk.down.sql)): extends `attendance_records`, `attendance_sessions`, `attendance_punch_events`, `stored_file_assets`, updates `attendance_qr_nonces` unique index, creates `attendance_trusted_devices`, `attendance_capture_challenges`, and `attendance_verification_reviews`.
  - [`20270105000000_attendance_v3_part04_trust_expiry_history`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/migrations/20270105000000_attendance_v3_part04_trust_expiry_history/migration.sql) (+ [down.sql](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/rollbacks/20270105000000_attendance_v3_part04_trust_expiry_history.down.sql)): adds `trust_expires_at` + index on `attendance_trusted_devices`.
- **Backend Endpoints Added / Extended (`HrController`, `Platform/OperationsService`, OpenAPI `contracts/api/openapi.json`)**:
  - `POST /workspaces/:workspaceId/attendance/capture-challenges`
  - `GET/POST /workspaces/:workspaceId/attendance/trusted-devices/me`, `POST .../me/:deviceId/revoke`
  - `GET /workspaces/:workspaceId/attendance/trusted-devices`, `GET .../trusted-devices/:deviceId/activity`, `POST .../:deviceId/decide`
  - `GET /workspaces/:workspaceId/attendance/verification-reviews`, `POST .../:reviewId/decide`, `POST .../:reviewId/appeal`
  - `GET /workspaces/:workspaceId/attendance/:recordId/verification-timeline`
  - `POST /workspaces/:workspaceId/attendance/purge-expired-selfies`
  - `GET /workspaces/:workspaceId/attendance/qr-terminals/history`, optional `?action=CHECK_IN|CHECK_OUT` on `POST .../qr-terminals/:terminalId/token`
  - `PUT /workspaces/:workspaceId/attendance/settings` (all Part 04 policy fields persisted)
  - `PUT /platform/attendance/config` (`maxSelfieRetentionDays`, `trustedProxyCidrs`)

---

## 8. Web & Mobile Implementation Status

- **Web Frontend (`web-frontend/`)**:
  - Added `src/lib/qr/renderQrSvg.ts` (zero-dependency QR encoder), `src/lib/attendance/deviceIdentity.ts`, `src/components/attendance/verification/{QrSvgRenderer,LiveSelfieCapturePanel,QrScannerDialog,VerificationEvidenceDrawer,VerificationReviewQueue,TrustedDevicesManager}.tsx`, and `tests/unit/attendance-v3-part04.test.ts`.
  - Upgraded `src/lib/api/hr.api.ts`, `src/app/attendance/page.tsx` (checklist, `getUserMedia` selfie + challenge, QR scan dialog, evidence drawer), `src/app/attendance/devices/page.tsx` (rotating QR SVG + countdown + QR scan history + Trusted Devices + Telemetry), `src/app/attendance/corrections/page.tsx` (Exception & Verification Center overview KPIs + Pending Device/Discrepancy quick actions + Review Queue + proof upload), `src/app/attendance/settings/page.tsx`, `src/components/attendance/policies/{PolicyRuleEditor,AttendancePoliciesHub}.tsx` (Part 04 controls, Effective Verification Preview, `LOCATION_EXCEPTION` waiver), and `src/components/admin/pages/attendance.tsx` (`maxSelfieRetentionDays`, `trustedProxyCidrs`).
- **Mobile Frontend (`mobile-frontend/`)**:
  - Regenerated `src/api/generated/openapi.ts` (`check:api-drift` OK) and updated `src/access/capabilities.ts` (`attendance.approve`, `attendance.manage`, `attendance.reviews`), `src/config/api.ts`, and `src/features/attendance/api.ts`.
  - Added `src/infrastructure/camera/attendanceCaptureAdapter.ts` (fail-closed native bridge + Web preview capture).
  - Upgraded `src/infrastructure/offline/outboxQueue.ts`, `attendanceOfflineService.ts`, `useTodayAttendance.ts`, `TodayAttendanceCard.tsx` (checklist, offline expiry indicator, local capture proof & retry/discard, fallback), `AttendanceHomeScreen.tsx` (trusted device management + `EXPIRED` renewal), `AttendanceHistoryScreen.tsx` (verification timeline & inline appeal), `TeamAttendanceScreen.tsx` (inbox category filters, inline Evidence Timeline inspector, review decisions, device approvals), and `tests/unit/part9/{attendance-leave,hooks}.test.ts`.

---

## 9. Actual Test Results (Verified Post-Final Code Edits)

| Scope | Command | Outcome | Observed Counts |
| --- | --- | --- | --- |
| **Prisma & DB Migrations** | `npx prisma validate`, `npx prisma generate`, `npx prisma migrate deploy` (`task-3573`) | **PASS** | `62` migrations applied cleanly on both `task_management_hierarchy_test` and `task_management_location_intel_test` |
| **Backend Types, OpenAPI & Build** | `npm run typecheck`, `npm run openapi:export`, `npm run build` (`task-3657`) | **PASS** | `0` TS errors; OpenAPI exported; `nest build` `0` errors |
| **Backend Unit Suites** | `npx jest test/unit/hr/attendance-verification.domain.spec.ts test/unit/hr/attendance-calculator.spec.ts test/unit/hr/attendance-policy.domain.spec.ts test/unit/hr/attendance-v3-part01.spec.ts test/unit/attendance-platform-integration.spec.ts --runInBand` (`task-3657`) | **PASS** | **5/5 suites, 50/50 tests PASS** |
| **Backend Part 04 PG16 E2E** | `npx jest --config test/jest-e2e.json test/e2e/attendance-v3-part04-postgres.e2e-spec.ts --runInBand` (`task-3657` & `task-3688`) | **PASS** | **1/1 suite, 6/6 tests PASS** (geofence tolerance, mock/stale GPS, multi-employee QR + replay + QR scan history, selfie bypass/magic bytes/fallback/audit, device trust + expiry + activity history + proxy XFF spoofing, offline expired QR + appeals + period lock + hold-aware purge + redaction, biometric webhooks) |
| **Full Sequential Attendance/HRMS & Location PG16 Regression** | `npx jest --config test/jest-e2e.json ... --runInBand` (`task-3688`) | **PASS** | **8/8 Attendance/HRMS suites (`37/37` tests PASS)** on `task_management_hierarchy_test` + **1/1 `location-intelligence-postgres` suite (`10/10` tests PASS)** on `task_management_location_intel_test` (**9/9 suites, 47/47 tests PASS**) |
| **Web Frontend** | `npm run typecheck`, `npm run build`, `npm run test` (`task-3664`) | **PASS** | `tsc --noEmit` `0` errors; Next.js `14.2.35` build `112/112` pages; Vitest **44/44 suites, 234/234 PASS**, `0` failed, `0` skipped |
| **Mobile Frontend** | `npm run generate:api`, `npm run check:api-drift`, `npm run check:permissions-drift`, `npm run typecheck`, targeted `eslint`, `npm test -- --runInBand` (`task-3676`) | **PASS (12 suites skipped by config)** | API drift OK; Permissions drift OK (`300/300` keys); `tsc --noEmit` `0` errors; targeted ESLint `0` errors (`21` warnings); Jest **64 passed, 12 skipped / 1,076 tests passed, 72 skipped** |

---

## 10. Remaining Blockers

1. **Physical Native Hardware Verification (`ATT-V3-P4-003`)**: `mobile-frontend/android` and `mobile-frontend/ios` remain unlinked placeholder directories without native camera/GPS/barcode SDK dependencies (prohibited without explicit owner approval). Native `AtmpCamera` / `AtmpQrScanner` bridge execution and physical device GPS mock-location / camera capture remain unverified on real iOS/Android hardware (`attendanceCaptureAdapter.ts` fails closed on native until linked).
2. **Interactive Browser & Dark/Light Theme Walkthrough (`ATT-V3-P4-001`)**: Signed-in manual browser QA across live webcam selfie capture, rotating SVG QR kiosk frames, `BarcodeDetector`, Super Admin settings, and mobile screens remains deferred (no Playwright/Detox runner installed per `REL-BLK-002`).
3. **Local Dev & Production Database Migration (`ATT-V3-P4-002`)**: Apply `npx prisma migrate deploy` on `task_management_dev` before local server runs, and follow `AGENTS.md` §4 (`git push` + `infrastructure/deploy/deploy-backend.sh` with pre-deploy `pg_dump` backup) when owner authorizes deployment.
4. **External Liveness Providers & Deferred Part 05/08/09 Scope**: No external biometric template engine or paid liveness vendor was added (`livenessMode` remains safe/non-fabricated); Part 05 Command Center, Part 08 hardware pull connectors, and Part 09 advanced field tracking were intentionally left untouched.
