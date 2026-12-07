# Attendance 2.0 Platform Ecosystem Integration Report

## 1. Executive Summary
This integration connects **Attendance 2.0** (`HrModule`, `HrmsModule`) natively into Intellix.Bot's **Super Admin Operations**, **Modular Billing & Entitlements**, **Central Wallet** (`CentralWalletService`), **Notification Engine** (`NotificationEngineService` / `NotificationDeliveryService`), **Integrations Hub** (`ChannelRouterService`), **Automation Studio** (`AutomationCapabilityRegistry` / `AutomationRuntimeService`), and **Location Intelligence** (`LocationIntelligenceModule`) across `backend/`, `web-frontend/`, and `mobile-frontend/`.

Key design guarantees preserved throughout:
- **Zero Duplicate Billing/Payment Systems**: Platform notification channels and chargeable attendance automations share `CentralWalletService` (`SPEND_SCOPES = ['AUTOMATION', 'NOTIFICATION']`) alongside existing `UsageRate` meters and workspace billing APIs.
- **Workspace-Owned Channel Zero-Fee Exemption**: Deliveries routed over active workspace-owned `SMTP` (`EMAIL`) or `WHATSAPP_CLOUD` (`WHATSAPP`) connections set `billingMode = 'WORKSPACE_OWNED'` and `isWorkspaceOwnedChannel = true` with zero Intellix.Bot channel fee; platform-provided deliveries meter against `CentralWalletService` (`scope: 'NOTIFICATION'`).
- **Non-Blocking Attendance Resilience**: Wallet exhaustion, paused Notification/Automation spending, or monthly budget caps (`SUPPRESSED` + optional `IN_APP` fallback) never block or lose employee attendance punches, offline sync events, or payroll closing calculations.
- **Zero New Packages & Backward Compatibility**: Implemented strictly within existing architecture without adding new npm packages; `TASK_MANAGEMENT` + `ATTENDANCE_MANAGEMENT` preserve `'DRAFT'` status on seed and merge Attendance 2.0 keys only while in `DRAFT`.

---

## 2. Database Schema & Migration (`20261231040000_attendance_platform_billing_notifications`)
- **`backend/prisma/schema.prisma`**:
  - `AttendancePunchEvent.locationPurgedAt` (`DateTime? @map("location_purged_at")`): Tracks explicit coordinate scrubbing timestamps on historical punch events during retention sweeps.
  - `NotificationDelivery` billing telemetry columns: `billingMode`, `isWorkspaceOwnedChannel`, `holdReference` (indexed via `@@index([holdReference])`), `billingAmountMinor`, `billingCurrency`, `walletTransactionRef`.
- **Migration & Rollback**:
  - `backend/prisma/migrations/20261231040000_attendance_platform_billing_notifications/migration.sql` (and `rollback.sql`) deployed cleanly across `task_management_dev` and test DBs (`56` migrations applied cleanly).

---

## 3. Super Admin, Modular Billing & Central Wallet Controls
- **SaaS Catalog & Seeding (`backend/src/modules/saas/core/{catalog.ts, platform-settings.service.ts, saas-seed.service.ts}`)**:
  - Added and enabled sub-features: `attendance_geofencing`, `attendance_qr`, `attendance_selfie`, `attendance_offline`, `attendance_overtime`, `attendance_corrections`, `attendance_automation`, `hr_reports`, `fingerprint_devices`, `attendance_devices`.
  - Added monthly `LIMIT` meters `platform_email_messages`, `platform_push_messages`, and `attendance_automation_actions` alongside `whatsapp_messages` and `automation_runs`, seeding inactive zero-price `UsageRate` rows by default.
  - Added `attendance.platform.*` defaults (`enabled`, `allowedMethods`, `defaultOfflineMaxHours`, `locationConsentRequired`, `maxLocationRetentionDays`, `expiredAccess`).
- **Super Admin Endpoints (`backend/src/modules/saas/platform/`)**:
  - `GET /api/v1/platform/attendance/overview` (`@Can('settings.read')`): Exposes platform config, `ATTENDANCE_MANAGEMENT` billing module status/pricing/subscriptions, feature flags, usage rates, and 30d telemetry (`workspacesWithAttendance`, `activeDevices`, `punches30d`, `regularizations30d`, `outboxEvents30d`, `notifications30d`).
  - `PUT /api/v1/platform/attendance/config` (`@Can('settings.manage') @Sensitive()`): Updates `attendance.platform.*` settings with full audit trail and synchronous `EntitlementsService` cache invalidation.
- **Entitlement & Method Enforcement (`entitlements.service.ts`, `attendance.service.ts`, `attendance-channels.service.ts`)**:
  - `EntitlementsService.assertAttendanceAccess(workspaceId, mode, featureKey?)` enforces global kill switch (`attendance.platform.enabled`), expired access policy (`INHERIT` / `READ_ONLY` / `BLOCKED`), and plan/module grants across `attendance_qr`, `attendance_selfie`, `attendance_geofencing`, `attendance_offline`, `attendance_automation`, `attendance_corrections`, and `fingerprint_devices`.
- **Central Wallet Spend Controls (`central-wallet.service.ts`, `portal.service.ts`, `customer.controllers.ts`)**:
  - Expanded `SPEND_SCOPES = ['AUTOMATION', 'NOTIFICATION']`.
  - Added `GET /workspaces/:ws/billing/spend-controls`, `GET/PUT /workspaces/:ws/billing/spend-controls/:scope`, and `GET/PUT /workspaces/:ws/billing/notification-spend` using `{ monthlyBudgetMinor, paused, pausedReason }`.

---

## 4. Workspace Policies, Location Consent, Masking & Retention Privacy
- **Settings & Bounds (`backend/src/modules/hr/dto/hr.dto.ts`, `attendance-reconciliation.service.ts`)**:
  - Extended workspace Attendance settings with `allowedMethods`, `approvalChainConfig`, and `locationPolicy` (`consentRequired`, `storeRawCoordinates`, `retentionDays`, `coordinateViewerRoles`).
  - Clamps workspace `locationPolicy.consentRequired` with the platform floor (`locationConsentRequired`) and rejects `retentionDays` exceeding `maxLocationRetentionDays` (`400 RETENTION_EXCEEDS_PLATFORM_MAX`).
- **Write-Time Consent & Offline Sync Parity (`attendance.service.ts`, `location-operations.service.ts`)**:
  - Enforces `403 LOCATION_CONSENT_REQUIRED` when GPS/geofence-required or explicit `method: 'GPS'` punches occur without `GRANTED` `LocationConsent`; preserves non-GPS punches by redacting coordinates (`locationData: null` + `locationPurgedAt`) when consent is absent or `storeRawCoordinates === false`.
  - Applied identical location privacy resolution across online punches, Location Intelligence stamps, and `syncOfflineEvents`.
- **Read-Time Role Coordinate Masking & Retention Purge (`attendance.service.ts`, `location-retention.service.ts`, `hr.controller.ts`)**:
  - `GET /attendance`, `GET /attendance/punch-events` mask raw `{ latitude, longitude }` with `{ redacted: true, coordinatesMasked: true }` for callers whose role lacks `locationPolicy.coordinateViewerRoles` permission.
  - Added `GET /attendance/privacy`, `POST /attendance/location-consent` (consent status persisted on `LocationConsent` with optional note audited via `AuditService`), and `POST /attendance/purge-expired-locations` + background retention purging on `AttendancePunchEvent` (`locationData = NULL`, `locationPurgedAt`).

---

## 5. Notifications, Automation Studio & Wallet Metering
- **Notification Event Registry & Engine (`notification-event-registry.ts`, `notification-engine.service.ts`)**:
  - Registered all `16` `attendance.*` notification events (`checked_in`, `checked_out`, `late_arrival`, `early_departure`, `missing_checkout`, `absent`, `geofence_violation`, `overtime_threshold_reached`, `regularization.{requested,approved,rejected}`, `shift_starting_soon`, `period.{closing,locked,reopened}`, `repeated_exceptions`) and Outbox subscriptions.
  - Added Outbox emissions from `AttendanceService`, `AttendanceReconciliationService.runMissingPunchSweep` (deduped via `OutboxEvent.findUnique`), `HrmsAttendancePeriodService.submitPeriodForApproval`, and `AttendanceAutomationService.runSweepInternal`.
- **Channel Routing & Central Wallet Billing (`channel-router.service.ts`, `notification-provider.service.ts`, `notification-delivery.service.ts`)**:
  - `ChannelRouterService.hasActiveWorkspaceConnection(workspaceId, channel)` + `NotificationProviderService` `usedWorkspaceChannel` telemetry identify workspace-owned SMTP/WhatsApp sends cleanly.
  - `NotificationDeliveryService.prepareChannelBilling` / `settleChannelBilling` reserve on `CentralWalletService` (`scope: 'NOTIFICATION'`), commit settled holds, release failed/workspace-routed holds, and suppress + `IN_APP`-fallback on `INSUFFICIENT_FUNDS` / `BUDGET_EXCEEDED` / `SPEND_PAUSED`.
- **Attendance Automation Studio Capabilities (`attendance-automation.service.ts`, `condition-evaluator.ts`, `automation-runtime.service.ts`)**:
  - Registered verified chargeability policy `attendance.central_wallet.v1` (`meterKey: 'attendance_automation_actions'`), `10` Attendance `TRIGGER` capabilities (`attendance.employee_checked_in`, `attendance.employee_checked_out`, `attendance.late_or_early`, `attendance.missing_checkout_or_absent`, `attendance.geofence_violated`, `attendance.overtime_threshold_reached`, `attendance.regularization_event`, `attendance.shift_starting_soon`, `attendance.period_lifecycle`, `attendance.repeated_exceptions`), `attendance.action.send_notification@1` (`PER_USE`), and `attendance.action.flag_exception@1`.
  - Exposed `GET /attendance/automation/overview` (extracting Studio v1 `n.capability.key` and legacy trigger definitions cleanly) and `POST /attendance/automation/sweep`, plus dual hydration of `attendance.*` condition expressions and `{{trigger.*}}` runtime template variables (`AutomationRuntimeService`).

---

## 6. Web & Mobile Updates
- **Web (`web-frontend/`)**:
  - Super Admin **Attendance 2.0** console (`src/components/admin/pages/attendance.tsx`, `lib/admin/navigation.ts`, `app/super-admin/[[...section]]/page.tsx`) + new meters in `UsagePage` (`commerce.tsx`) and Central Wallet delivery billing columns in `notification-management.tsx`.
  - Workspace **Billing & Plan** (`src/app/billing/page.tsx`, `lib/api/saas.api.ts`): Central Wallet Spend Controls supporting both `AUTOMATION` and `NOTIFICATION` scopes (`monthlyBudgetMinor`, `paused`).
  - Workspace **Attendance Settings** (`src/app/attendance/settings/page.tsx`, `lib/api/hr.api.ts`): Allowed methods toggles, location consent/storage/retention/viewer-role policies, manual coordinate purge, approval chain rules, and Automation Studio sweep trigger. *(Modern Web Guidance informed the updated semantic `<label>`-bound forms and responsive tabular layouts.)*
- **Mobile (`mobile-frontend/`)**:
  - Regenerated OpenAPI types (`src/api/generated/openapi.ts`, `check:api-drift` OK) and permission registry (`check:permissions-drift` 300 keys OK).
  - Updated `src/config/api.ts`, `src/features/attendance/api.ts`, `TodayAttendanceCard.tsx` (`allowedMethods` gating QR and offline buttons), and `AttendanceHomeScreen.tsx` (Location Privacy & Consent status + Grant/Withdraw toggle).

---

## 7. Verification Summary
| Scope | Command / Suite | Result |
| --- | --- | --- |
| Schema & Migration | `prisma validate`, `prisma generate`, `prisma migrate deploy` | Clean (`56` migrations on dev & all test DBs) |
| OpenAPI & Mobile Drift | `openapi:export`, `generate:api`, `check:api-drift`, `check:permissions-drift` | Pass (`0` API drift, `300/300` permissions) |
| Backend Build | `npm run build` (`nest build`) | Verified post-final edit (see latest build check) |
| Backend Unit (`15` suites) | `attendance-platform-integration.spec.ts` (`12/12`) + `hr`, `hrms`, `saas`, `automations`, `notifications`, `location-intelligence` | **15/15 suites, 187/187 PASS** |
| Backend PG16 E2E (New) | `attendance-platform-ecosystem.e2e-spec.ts` | **4/4 PASS** |
| Backend PG16 E2E (Attendance + HRMS) | `attendance-workforce-v2`, `hrms-attendance-deep-integration`, `hrms-attendance-v2-deep-integration` | **3/3 suites, 14/14 PASS** |
| Backend PG16 E2E (Automation + Location) | `automation-studio-foundation-postgres`, `automation-runtime-postgres`, `location-intelligence-postgres` | **3/3 suites, 33/33 PASS** |
| Backend PG16 E2E (SaaS Pre-existing Drift) | `saas-platform.e2e-spec.ts`, `modular-billing.e2e-spec.ts` | `55 PASS / 30 FAIL` (pre-existing `HRMS` draft seed & `DEC-221` 3-seat allowance / 5s timeout drift in untouched specs) |
| Web Frontend | `tsc --noEmit`, `npm test` | `0` TS errors on touched files (`4` pre-existing Automation Builder TS errors); **211/212 PASS** across `37/38` suites (`1` pre-existing `automation-advanced-graph.test.ts` failure) |
| Mobile Frontend | Targeted `eslint`, `tsc --noEmit`, `jest --runInBand` | `0` lint errors on touched files, `0` TS errors; **60/61 active suites PASS** (`1055/1056` tests; `1` pre-existing `hooks.test.ts:120` offline notice `'info'` vs `'error'` mismatch; `12` skipped live suites) |

*Note*: Live interactive signed-in browser walkthroughs and physical iOS/Android device walkthroughs remain deferred (see `.ai/KNOWN_ISSUES.md` §65).
