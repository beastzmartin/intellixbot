# 02 — Repository Architecture & Complete Technical Inventory

> **Project**: Intellix.Bot — Project Phoenix Phase 01  
> **Git Branch & Commit**: `fix/bugs-and-misc-improvements` @ `47d2774edf20eac70ac8e0eb294bf5f87c11ed49` *(+ uncommitted Phase 02 working tree: `49` modified, `4` untracked files)*  
> **Historical Audited Commit**: `d7f9897`  
> **Verification Date**: `2026-12-14`

---

## 1. Repository Baseline & Counting Methodology

| Component / Artifact | Historical Count (`d7f9897`) | Current Count (`47d2774+M`) | Counting Methodology (Excludes Generated / Build Outputs) |
|---|---:|---:|---|
| **Backend Module Directories** | `48` | **`48`** | Direct subdirectories under `backend/src/modules/` (plus `AppModule` + `5` core infra `*.module.ts` files = `52` `*.module.ts` across `backend/src/`) |
| **Backend Controllers & Gateways** | `79` ctrls | **`79` ctrls + `1` WS Gateway** | `*.controller.ts` and `*.gateway.ts` across `backend/src/modules/` |
| **Backend Services** | `271` | **`272`** | `*.service.ts` across `backend/src/modules/` (`272` files matched; helper/domain files separate) |
| **Backend API Surface (`openapi.json` vs Nest)** | `~1,761` handlers | **`1,543` paths / `1,840` OpenAPI ops** | `1,845` single-decorator controller routes in `backend/src/` reconciles with `1,840` OpenAPI ops: `+3` multi-path array aliases (`AuthController` `@Post(['send-otp','otp/send'])` etc.) + multi-line/array decorators in `ReportCenter`, minus `8` `@ApiExcludeEndpoint()` OAuth/webhook routes, minus stacked `@Patch('workspaces/:workspaceId/workload/capacity')` (`WorkloadController:65`) |
| **Background Loops (`setInterval`)** | Quoted `21` files / `26` | **`25` files / `29` `setInterval` timers** | `grep` for `setInterval` / `@Cron` / `@Interval` in `backend/src/`: **zero** `@Cron`/`@Interval` or external queue daemon; all `29` loops run in-process |
| **Prisma Models & Migrations** | `398` models, `83` migs | **`399` models, `84` migs** | `LocationWorkspaceProviderUsage` (`PHX-011`) added in migration `20270125000000_phx011_workspace_map_allowance`; `66` `Float` fields; `503` `onDelete: Cascade` (`45` on payroll/audit/AI ledgers); `224`/`640` `@relation` FK groups lacking leading index |
| **Web Frontend Pages** | `120` | **`120` `page.tsx` routes** | Active `page.tsx` files inside `web-frontend/src/app/` (excludes `layout.tsx`, `loading.tsx`, `.next*` build artifacts) |
| **Mobile Screens** | `88` feature + `6` root | **`96` `*Screen*.tsx`** | `88` feature screens under `mobile-frontend/src/features/` + `6` root screens (`Bootstrap`, `Locked`, `Offline`, `Restoring`, `SessionPhoneGate`, `SignedOut`) + `2` design primitives (`Screen`, `ScreenState`) |
| **Runtime & Toolchain** | Node / npm / Next / RN | **Node `v22.23.1` / npm** | Backend TS `5.9` + NestJS + Prisma `6` / PG `16.16`; Web `package.json` declares `next ^16.5.1` (local `node_modules` currently has `next 14.2.35`); Mobile React Native `0.81` / Expo plugin |

---

## 2. Backend Module Classification Inventory (`48` Directories)

Every directory under `backend/src/modules/` was checked against `backend/src/app.module.ts` (`lines 85-134`) and `SaasModule`. **Zero modules are unregistered or orphaned.**

| Module | Registration | Controllers / Gateway | Services | Classification | Operational / Risk Notes |
|---|---|---|---:|---|---|
| `activity` | `AppModule` | `ActivityController` | `1` | `ACTIVE` | `PHX-008` activity export auth/sanitization fixed in `47d2774+M` (`task-684` PASS) |
| `ai` | `AppModule` | `5` AI/Control/Billing ctrls | `18` | `ACTIVE_WITH_LIMITATIONS` | Nano-dollar `::float8` billing (`PHX-031`), OpenRouter runtime unverified offline |
| `analytics` | `AppModule` | `AnalyticsController` | `1` | `ACTIVE` | Scoped project access (`task-684`, `probe_phoenix.js` PASS); cached 20s with hash key |
| `approvals` | `AppModule` | `ApprovalsController`, `ApprovalRulesController`, `HierarchyController` | `11` | `ACTIVE` | Approval Engine V2 transactional (`task-661` `18/18` PASS); uses in-process worker timer |
| `audit` | `AppModule` | `AuditController` | `1` | `ACTIVE_WITH_LIMITATIONS` | `ApprovalAuditLog` / audit models have `onDelete: Cascade` (`PHX-033`) |
| `auth` | `AppModule` | `AuthController`, `AccountSecurityController`, `GoogleController`, `WorkspaceAuthPolicyController` | `21` | `PARTIALLY_IMPLEMENTED` | Primary Mobile+OTP SMS/WA vendor docs `STATUS: BLOCKED` (`AGENTS.md`); `PHX-017` resend locked; mobile Google nonce unsupported on SDK 13.3.1 |
| `automations` | `AppModule` | `AutomationsController`, `AutomationWebhookController`, `PlatformAutomationsController` | `6` | `ACTIVE_WITH_LIMITATIONS` | **`PHX-031`**: `AutomationRuntimeService` executes active rules for disabled modules |
| `backups` | `AppModule` | `—` | `1` | `ACTIVE` | Backup monitor `setInterval` + R2 backup encryption helpers |
| `checklists` | `AppModule` | `ChecklistsController` | `1` | `ACTIVE` | `PHX-023` assignee & team scope fixed (`47d2774+M`; `task-661` PASS) |
| `clients` | `AppModule` | `ClientsController` | `3` | `ACTIVE` | `PHX-022` client sign-off lock & multi-client approval fixed (`task-661` PASS) |
| `custom-fields` | `AppModule` | `CustomFieldsController` | `1` | `ACTIVE` | Transaction-aware required field evaluation in completion engine (`DEC` completion 2.0) |
| `dashboards` | `AppModule` | `DashboardsController` | `5` | `ACTIVE` | Scoped dashboard cache & project hash verified (`task-684` section 20 PASS) |
| `data-retention` | **`SaasModule`** *(indirect)* | `DataRetentionController` | `1` | `ACTIVE` | Reached via `SaasModule`; uses in-process `setInterval` sweep |
| `departments` | `AppModule` | `DepartmentsController` | `1` | `ACTIVE` | **`PHX-003` FIXED in `47d2774+M`** (`readableTaskStats`, verified `task-684` & `probe_phoenix.js`) |
| `events` | `AppModule` | `—` (`OutboxService`) | `1` | `ACTIVE_WITH_LIMITATIONS` | Transactional outbox polling via in-process `setInterval` (single-replica safe only) |
| `folders` | `AppModule` | `FoldersController` | `1` | `ACTIVE` | Hierarchical project folders |
| `health` | `AppModule` | `HealthController` | `0` | `ACTIVE_WITH_LIMITATIONS` | **`PHX-034`**: `Dockerfile:62` probes `/health/live`, NOT `/health/ready` |
| `hr` | `AppModule` | `5` controllers (`Hr`, `AttendanceOps`, `Policies`, `Webhook`, `FieldWorkforce`) | `12` | `LEGACY_ACTIVE` | Co-exists with `hrms` module (`PHX-005` HR docs fixed on `47d2774+M`; `PHX-028` SQL landed) |
| `hrms` | `AppModule` | `6` controllers (`Hrms`, `Payroll`, `Lifecycle`, `PortalAdmin`, `PublicCareers`, `MyWorkplace`) | `28` | `ACTIVE_WITH_LIMITATIONS` | **`PHX-024`, `PHX-025`, `PHX-026` OPEN P0s**; **`PHX-027` OPEN P1**; `hrms-ecosystem-postgres` `4/4` PASS |
| `ideas` | `AppModule` | `IdeasController`, `IdeaAiController` | `6` | `ACTIVE` | Ideation + conversion timer (`setInterval`) |
| `infrastructure` | `AppModule` | `DatabasesController` | `4` | `ACTIVE` | External DB registry + connection/health monitors |
| `integrations` | `AppModule` | `FilesController` | `3` | `ACTIVE` | R2 / local upload storage + presigned TTL 30-900s + asset authz (`HIER-004`) |
| `integrations-hub` | `AppModule` | `4` controllers (inc. `WhatsAppInboundController`, `PublicIntegrationsController`) | `25` | `DUPLICATED_IMPLEMENTATION` | **`PHX-029`** `.slice(-10)` WA STOP/START collision & split webhooks; **`PHX-030`** DNS TOCTOU & MCP CORS |
| `invitations` | `AppModule` | `InvitationsController` | `2` | `ACTIVE` | Transactional seat check & existing-user consent (`DEC-350`) |
| `labels` | `AppModule` | `LabelsController` | `1` | `ACTIVE` | Workspace-validated via `PHX-006` (`task-684` PASS) |
| `location-intelligence` | `AppModule` | `LocationIntelController` | `12` | `ACTIVE_WITH_LIMITATIONS` | **`PHX-011` FIXED** (`task-684` `3/3`); **`PHX-028` (`LocationRetentionService:69`)** misses orphan `LocationPoint`s |
| `notifications` | `AppModule` | `3` controllers (incl. `NotificationWebhooksController`) | `19` | `PARTIALLY_IMPLEMENTED` | **`PHX-029`** `.slice(-8)` webhook match; **`PHX-036`** APNs direct rejected & FCM `PROPOSED` |
| `onboarding` | `AppModule` | `OnboardingController` | `2` | `ACTIVE` | Workspace onboarding checklist |
| `organizations` | `AppModule` | `OrganizationsController` | `1` | `ACTIVE` | `PHX-016` org cache eviction & suspended check hardened (`47d2774+M`) |
| `people` | `AppModule` | `People`, `TeamAccess`, `Activation` | `4` | `ACTIVE` | People directory & `/activate` flow (`DEC-350`) |
| `productivity-views` | `AppModule` | `ProductivityViewsController` | `1` | `ACTIVE` | **`PHX-007` FIXED** (`searchWorkspace` filters `projectId:null` & private attachments; `task-684` PASS) |
| `projects` | `AppModule` | `ProjectsController` | `4` | `ACTIVE` | **`PHX-019` FIXED** in `47d2774+M` (`RESTRICTED` list/detail parity & creator membership rule) |
| `rbac` | `AppModule` | `RbacController` | `4` | `ACTIVE` | `320` canonical permission keys; **`PHX-013`/`014` FIXED** (`task-685` & `auth-membership` PASS) |
| `realtime` | `AppModule` | `RealtimeGateway` (WS) | `2` | `ACTIVE_WITH_LIMITATIONS` | Depends on Redis pub/sub adapter across nodes (`PHX-032`) |
| `reports` | `AppModule` | `Reports`, `GeneratedReports`, `ReportAi` | `14` | `DUPLICATED_IMPLEMENTATION` | Dual Legacy Reports + Report Center; **`PHX-039` FIXED** (`task-684` `2/2` shared token tests PASS) |
| `saas` | `AppModule` | `Platform`, `PlatformNotifications`, `ImpersonationSession` (+ sub-ctrls) | `30` | `DUPLICATED_IMPLEMENTATION` | Dual Classic + Modular Billing portals (`PHX-037`); Platform Super Admin + Wallets + Holds (`DEC-353`) |
| `system` | `AppModule` | `SystemController` | `1` | `ACTIVE` | System seeding & info |
| `task-lists` | `AppModule` | `TaskListsController` | `1` | `ACTIVE` | Destination checks enforced via `PHX-001` (`task-684`) |
| `task-relations` | `AppModule` | `TaskRelationsController` | `1` | `ACTIVE` | Dependency & parent privacy checks (`PHX-002` `task-684`) |
| `task-settings` | `AppModule` | `TaskSettingsController` | `4` | `ACTIVE` | Due reminders sweep (`setInterval`) & workspace policy defaults |
| `task-statuses` | `AppModule` | `TaskStatusesController` | `1` | `ACTIVE` | Category `DONE` integrity checks (`F11` fixed) |
| `tasks` | `AppModule` | `Tasks`, `AiTaskCreator`, `TaskLocation` | `7` | `ACTIVE` | **`PHX-001`, `002`, `006`, `020`, `021` FIXED** (`task-684`, `task-661`); post-commit checklists/deps `PHX-N02` |
| `teams` | `AppModule` | `TeamsController` | `1` | `ACTIVE` | Unified workspace/org teams (`HIER-009` fixed) |
| `time-tracking` | `AppModule` | `TimeTrackingController` | `1` | `ACTIVE` | **`PHX-009` FIXED** in `47d2774+M` (`task-684` PASS) |
| `user-context` | `AppModule` | `UserContextController` | `1` | `ACTIVE` | 4-layer navigation + module visibility authority |
| `users` | `AppModule` | `UsersController` | `1` | `ACTIVE` | `/users/me` profile |
| `workload` | `AppModule` | `WorkloadController` | `1` | `ACTIVE` | **`PHX-004` FIXED in `47d2774+M`** (`task-684`, `probe_phoenix.js` PASS) |
| `workspaces` | `AppModule` | `WorkspacesController` | `2` | `ACTIVE` | `PHX-015` seat checks & guest conversion hardened (`47d2774+M`) |

---

## 3. Background Timers & Scheduled Operations (`25` Files / `29` `setInterval` Call Sites)

Zero `@Cron` or `@Interval` decorators or external BullMQ workers exist. All background work executes inside the single NestJS API runtime:

1. `ai/management/ai-control-scheduler.service.ts:26`
2. `ai/services/ai-scheduler.service.ts:30`
3. `approvals/services/approval-worker.service.ts:32`
4. `automations/services/automation-runtime.service.ts:139, 143`
5. `backups/backup-monitor.service.ts:37`
6. `data-retention/data-retention.service.ts:172`
7. `events/services/outbox.service.ts:27`
8. `hr/services/attendance-automation.service.ts:47`
9. `hrms/services/hrms-automation.service.ts:51`
10. `ideas/services/idea-conversion.service.ts:38, 49`
11. `infrastructure/databases/database-connection-manager.service.ts:83`
12. `infrastructure/databases/database-health-monitor.service.ts:26`
13. `integrations-hub/core/hub-jobs.service.ts:37`
14. `integrations-hub/google/google-calendar.service.ts:88`
15. `integrations-hub/messaging/whatsapp-inbound-worker.service.ts:95`
16. `location-intelligence/services/location-retention.service.ts:39`
17. `notifications/services/notification-delivery.service.ts:475`
18. `reports/center/report-generation.service.ts:95`
19. `reports/center/report-worker.service.ts:46, 47`
20. `reports/services/reports.service.ts:118`
21. `saas/platform/saas-scheduler.service.ts:30`
22. `task-settings/services/task-reminders.service.ts:57`
23. `tasks/location/task-location.service.ts:101`
24. `tasks/services/task-evidence-retention.service.ts:31`
25. `tasks/services/tasks.service.ts:203, 243`

---

## 4. Web Frontend Architecture (`120` `page.tsx` Routes)

| Feature Group | Route Count & Key Paths | Guard / Navigation & API Client Posture |
|---|---|---|
| **Public, Auth, Onboarding & Invites** | `19` routes: `/`, `/(public)/*` (`10`), `/(auth)/*` (`6`), `/(onboarding)/onboarding`, `/invitations/*` (`2`), `/activate` | Public entry; `/activate` supports `PhoneGateStep` + password setup; `/careers/[workspaceSlug]` consumes un-filtered public careers API (`PHX-027`) |
| **Account, Affiliate & Support** | `3` routes: `/account`, `/affiliate`, `/support` | User-scoped routes |
| **Super Admin** | `1` route: `/super-admin/[[...section]]` | Protected by platform admin verification |
| **Core Work & Tasks** | `13` routes: `/dashboard`, `/dashboards`, `/tasks`, `/tasks/[taskId]`, `/my-tasks`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/calendar`, `/checklists`, `/templates`, `/ideas` | `tasks.api.ts`, `dashboards.api.ts`, `ideas.api.ts`; **`TaskDetailDrawer.tsx` (`3,787`L)** still holds `6` `window.alert()` calls (`lines 731, 751, 766, 799, 816, 950`); zero local TS errors in `src/` |
| **Projects, Approvals, Clients & Workspace Admin** | `10` routes: `/projects`, `/projects/[projectId]`, `/approvals`, `/clients`, `/client-portal`, `/client-portal/reports`, `/archive`, `/trash`, `/people`, `/members`, `/workspaces`, `/billing` | `/people` & `/members` require dual `employees.view` + `workspace.members.read`; `/client-portal/reports` relies on `/client-portal` parent prefix (`PHX-N03`); `/billing` renders overlapping Classic + Modular views |
| **Reports, Analytics, Activity, Departments & Workload** | `7` routes: `/analytics`, `/reports`, `/reports/analytics`, `/reports/approvals`, `/activity`, `/departments`, `/departments/[departmentId]`, `/workload` | **`/reports/approvals`** lacks explicit `ROUTE_PERMISSIONS` prefix in `route-access.ts` (`PHX-N03`); `activity.api.ts`, `reports.api.ts`, `report-center.api.ts` contain raw `fetch()` calls outside `client.ts` |
| **Attendance & Leave** | `11` routes: `/attendance/*` (`10`), `/leave` | `PHX-035` fixed (`AdjustmentLedgerPanel.tsx:52`, `ImportWizardPanel.tsx:165` now use `apiDownloadBlob`); **`/attendance/corrections`** lacks explicit `ROUTE_PERMISSIONS` entry (`PHX-N03`) |
| **HRMS & Employee Self-Service** | `29` routes: `/hrms/*` (`28`), `/my-workplace` | **`5` HRMS sub-pages** (`/hrms/{approvals,holidays,leave,policies,shifts}`) rely on broad parent or lack explicit prefix in `route-access.ts`; Payroll pages back onto `PHX-024/025/026` backend defects |
| **Location Intelligence, Automations, Integrations, Alerts & Settings** | `17` routes: `/location-intelligence/*` (`7`), `/automations/*` (`3`), `/integrations/*` (`5`), `/notifications`, `/alerts-wallet`, `/settings/*` (`5`) | **`4` sub-pages** (`/location-intelligence/{me,places}`, `/integrations/{activity,connected}`, `/settings/data-retention`) lack explicit `route-access.ts` prefix (`PHX-N03`); `13` client/component modules still call raw `fetch()` (`30` call sites); unused `src/lib/api-client.ts` remains in repo |

**Local Build/Type Status (`PHX-037`)**: `npm test` **PASS (`71/71` suites, `319/319` tests)**, **but** `npm run typecheck` and `npm run build:next` fail locally due to `package.json` `next ^16.5.1` vs installed `next 14.2.35`, missing `@opennextjs/cloudflare` (`open-next.config.ts`), and stale `.next-location-qa`/`.next-notif-qa`/`.tmp` build dirs (`8` TSC errors).

---

## 5. Mobile Application Architecture (`88` Feature + `6` Root + `2` Primitives = `96` Files)

- **Navigation & Auth**: `AuthNavigator` (`11` auth feature screens + `SessionPhoneGateScreen`) -> `TenantNavigator` (`5` tabs + drawer/hub covering `77` remaining feature screens across `24` feature folders, including `18` HRMS, `9` Account, `5` Attendance, `5` Daily, `4` Tasks, `3` Leave/Ideas/People/Reports/Workspaces, `2` Location/AI/Approvals/Directory/Invitations/Notifications/Projects/Workload, `1` Analytics/Billing/Onboarding/Workplace/NotificationCenter).
- **Capabilities & Contracts**: `check:permissions-drift` (`320/320` keys PASS), `check:api-drift` (PASS), `tsc --noEmit` (`0` errors), Jest unit suite (`88/88` suites / `1,361` tests PASS; targeted post-edit `8/8` / `119` PASS). **However**: `npm run lint` FAILS (`4` `import/order` errors in `TaskDetailScreen.tsx:14-15` & `attendance-security.test.ts:4`, `888` warnings), `12` env-gated integration suites skipped.

### Mobile Feature Classification (`§08` Strict Taxonomy — Zero Fabricated Device Results)

| Feature Area | Implementation / Platform State | Classification | Exact Verification / Blocker |
|---|---|---|---|
| Authentication, PIN/Vault (`CredentialVault.ts`), Token Storage | Keychain / Keystore source verified; unit tested | **`SOURCE_VERIFIED`** | Google Sign-In nonce blocked by `@react-native-google-signin/google-signin` 13.3.1 (`PHX-017`); OTP SMS vendor `BLOCKED` |
| Tenant Navigation, Capabilities, Offline FIFO Queue (`syncEngine.ts`) | 4-layer capability gate + epoch/workspace cache wipe + offline queue unit tests | **`API_CONNECTED` / `SOURCE_VERIFIED`** | Requires live device radio transition QA |
| Tasks, Projects, Approvals, Inbox, Analytics, Workload, Reports, AI, HRMS UI | Type-checked + Jest smoke tested (`1,361` unit tests) | **`API_CONNECTED` / `SOURCE_VERIFIED`** | Visual runtime simulator & backend payroll fixes (`PHX-024..026`) pending |
| Background Geolocation (`AtmpLocationService.kt` / Swift) | Native Android Kotlin + iOS Swift written & parsed (`swiftc -parse` PASS) | **`PARTIALLY_SUPPORTED`** | Zero physical Android/iOS battery-kill or background OEM survival test executed (`PHX-036`) |
| Push Notifications (`AtmpPushModule.kt` / `AtmpPlatformModules.swift`) | Android missing Firebase SDK (`MISSING_PROPOSED_SDK`); iOS emits `'APNS'` rejected (`APNS_DIRECT_NOT_SUPPORTED`) | **`BLOCKED`** | Blocked on Founder **FD-03** & **FD-04** (`PHX-036`) |
| QR Attendance Scanner (`AtmpQrScannerModule.kt` / iOS) | Android stubbed (`MISSING_PROPOSED_SDK`); iOS `AVFoundation` Swift parsed | **`BLOCKED`** *(Android)* / **`SOURCE_VERIFIED`** *(iOS parse only)* | Android blocked on ML Kit/CameraX `PROPOSED` approval; iOS `ios/` lacks `Podfile`/`.xcodeproj` (`expo prebuild` not run) |
| Native Android APK & iOS IPA Store Builds | Zero native builds generated or executed | **`NOT_IMPLEMENTED` / `BLOCKED`** | `PHX-036` hardware & toolchain gate (`FD-03`, `FD-04`) |
