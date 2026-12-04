# Known Issues, Risks & Technical Constraints

## 1. External Blockers
- **ISSUE-001**: **Missing OTP Service Provider Documentation**
  - **Severity**: Critical (Previously blocked Phase 2)
  - **Status**: `RESOLVED` (IntellixAPI WhatsApp Meta integration implemented, tested, and verified).
- **ISSUE-002**: **Missing Mobile Application Master Prompt**
  - **Severity**: High (Blocks Phase 8)
  - **Status**: `RESOLVED` (2026-12-03) — the mobile master prompt series is being supplied in parts (Parts 1–3 received and implemented in `mobile-frontend/`).
  - **Impact**: None; see section 25 for mobile issues.
- **ISSUE-003**: **Missing IntellixAPI Invitation Template Documentation & Email Provider Config**
  - **Severity**: Medium (Impacts Automated WhatsApp & Email Invitation / Scheduled Report Delivery)
  - **Status**: `CONFIGURABLE / BLOCKED FOR LIVE SEND WITHOUT CREDENTIALS`
  - **Impact**: `authentication_template` remains reserved solely for OTP auth. WhatsApp workspace invitations require setting `INTELLIX_INVITATION_TEMPLATE` (and `INTELLIX_ACCESS_TOKEN`), client portal invitations require `INTELLIX_CLIENT_INVITATION_TEMPLATE` (with `INTELLIX_INVITATION_TEMPLATE` fallback), project notifications require `INTELLIX_PROJECT_UPDATE_TEMPLATE`, task deadline reminders require `INTELLIX_TASK_REMINDER_TEMPLATE`, scheduled WhatsApp reports require `INTELLIX_REPORT_TEMPLATE`, and email invitations/scheduled reports require `EMAIL_API_URL`, `EMAIL_API_KEY`, and `EMAIL_FROM` in `backend/.env`. When unconfigured, the backend returns a clear `CONFIGURATION_ERROR` rather than faking delivery and provides direct copyable invitation/report links (`acceptUrl` / `downloadUrl`).

---

## 2. Infrastructure & Environment Notes
- **ENV-001**: **Docker Daemon Not Installed on Local Development Machine**
  - **Severity**: Low (Operational)
  - **Status**: `DOCUMENTED`
  - **Details**: `backend/Dockerfile` and `backend/compose.yaml` have been created and validated syntactically. Local execution of `docker compose` requires installing Docker Desktop / Colima if running locally.
- **ENV-002**: **Database & Redis Server Availability on Bare Host**
  - **Severity**: Low (Operational)
  - **Status**: `MITIGATED` — Dev-fallback system active
  - **Details**: When running without local Postgres or Redis daemons, the backend operates in dev-fallback mode:
    - Auth: Dev admin (`+919876543210` / OTP `123456`) works via in-memory store.
    - Authorization: `AuthorizationService.can()` auto-grants permissions for dev user IDs.
    - Projects: `ProjectsService` uses an in-memory `devProjects` Map for CRUD operations.
    - `OutboxService` logs database connection errors every polling interval (cosmetic noise, non-blocking).
    - `/api/v1/health/ready` reports `503 Service Unavailable` with `DEPENDENCY_UNAVAILABLE`.
- **ENV-003**: **INTELLIX_ACCESS_TOKEN Configuration for Live WhatsApp Delivery**
  - **Severity**: Medium (Operational)
  - **Status**: `CONFIGURABLE`
  - **Details**: In local/CI testing, controlled test doubles and mocks are used so no unsolicited messages are dispatched. For live WhatsApp message delivery to real mobile devices, the customer/admin must configure `INTELLIX_ACCESS_TOKEN` in `backend/.env`.
- **ENV-004**: **Unfinished Phase 8 Automations Drafts Outside Approvals, Task Settings & Reports**
  - **Severity**: Low (External Work-in-Progress)
  - **Status**: `CONTAINED`
  - **Details**: Pre-existing drafts in `backend/src/modules/{analytics,automations,dashboards}` remain WIP or supplemental. `approvals`, `task-settings`, `workload`, and `reports` are implemented, wired in `app.module.ts`, unit tested, and verified.
- **ENV-005**: **Pending Prisma Migrations & Live `next dev` Build Directory Separation**
  - **Severity**: Low (Environment / Local Tooling)
  - **Status**: `DOCUMENTED`
  - **Details**: PostgreSQL daemon is offline locally, so migrations `20261127140000_advanced_task_settings_engine`, `20261127160000_unified_add_task_system`, `20261128120000_advanced_reports_analytics`, `20261129120000_multi_workspace_personal_unified_invitations`, `20261129150000_part1_context_dashboard_navigation_foundation`, `20261129180000_part3_widget_engine_layouts_filters_action_center`, `20261129210000_part08a_task_editing_checklists_views_filters`, and `20261129230000_part08b_scheduling_recurrence_reminders_location_proof_dependencies` require running `npx prisma migrate deploy` once Postgres is running (`prisma validate` and `prisma generate` already pass). When a background `next dev` process uses `web-frontend/.next`, run `NEXT_DIST_DIR=.next-verify npm run build` for isolated production build verification without clobbering `.next`, and remove `.next-verify/types/**/*.ts` if added to `web-frontend/tsconfig.json`.
- **SEC-001**: **Pre-Existing Third-Party Dependency Advisories (`npm audit --omit=dev`)**
  - **Severity**: High / Critical (Upstream Frameworks Prior to Major Upgrade)
  - **Status**: `DOCUMENTED` (`OPEN` for cutover)
  - **Details**: No new npm packages were introduced in Parts 1–3A, and Phase 16 `npm audit --omit=dev` flags pre-existing framework advisories (`web-frontend`: `5` vulnerabilities — `4 high, 1 critical`; `backend`: `17` vulnerabilities — `10 moderate, 7 high, 0 critical` across `@nestjs/core`/`@nestjs/common`, `multer`, `js-yaml`, `lodash`, `body-parser`, `file-type`, `qs`, `uuid` via `exceljs`). Must be upgraded & regression-tested prior to public production cutover.
- **TS-001**: **Pre-Existing Optional DTO Errors in `auth.service.ts`**
  - **Severity**: Medium
  - **Status**: `RESOLVED` (Fixed `auth.service.ts`; full backend `npx tsc --noEmit` passes with 0 errors and all `21/21` Jest suites execute cleanly).
- **MOD-001**: **Ideas Backlog & Calendar Routes**
  - **Severity**: Informational
  - **Status**: `RESOLVED`
  - **Details**: Added `WorkspaceIdea` model, `/workspaces/:workspaceId/ideas` endpoints, `/ideas` UI with `"Convert to Task"` wired into `AdvancedAddTaskModal` (`IdeaDraftContext` / `sourceModule: 'IDEA'`), and `/calendar` workspace schedule view.
- **DEP-001**: **Platform Super Admin Module Integration Dependency (Part 1 Historical Note)**
  - **Severity**: Informational (Historical Baseline -> Resolved by SaaS Platform Module)
  - **Status**: `SUPERSEDED / IMPLEMENTED` (SaaS Platform Admin implemented in `backend/src/modules/saas/platform/` & `web-frontend/src/components/admin/`; **Section 21** `docs/architecture/SUPER_ADMIN_SYSTEM_HEALTH_PROPOSAL.md` captures future Release Readiness Control Center enhancements strictly as `PROPOSED`)
  - **Details**: Early Part 1 planning preceded the `saas/platform` Super Admin implementation (`PlatformAdminController`, `OperationsService.health()`, `/super-admin/*`). Core Platform Super Admin exists and is MFA-guarded; Section 21 Release Readiness cards remain conceptual.
- **DEP-002**: **Biometric / Fingerprint Hardware Registry Backend Absence (Part 2 Section 13.5)**
  - **Severity**: Low (Informational / Dependency Disclosure)
  - **Status**: `DOCUMENTED`
  - **Details**: While `/attendance/devices` exists as a frontend page shell, no biometric hardware tables or backend sync service exist in `backend/src/modules/hr/` or `schema.prisma`. Per Part 2 non-fabrication rules, `HR_ATTENDANCE_OVERVIEW` returns `{ available: false, reason: 'BIOMETRIC_DEVICE_MODULE_UNAVAILABLE' }` and renders an honest dependency banner instead of fake hardware telemetry.
- **QA-001**: **Pre-Existing `app.e2e-spec.ts` Phase Label & `web-frontend` Interactive `next lint`**
  - **Severity**: Low
  - **Status**: `DOCUMENTED`
  - **Details**: `backend/test/e2e/app.e2e-spec.ts` asserts substring `"Phase 1"` while `/api/v1/system/info` now returns `"Phase 3 - Organizations, Workspaces & Multi-Tenant RBAC"` (all `auth.e2e-spec.ts` and `cross-tenant-security.e2e-spec.ts` security checks pass). In `web-frontend/`, `npm run lint` (`next lint`) prompts interactively because no `.eslintrc.json` has been initialized yet; ESLint initialization was left untouched (`tsc --noEmit` and `next build` validate strict TypeScript cleanly).

- **DEP-003**: **Part 08B Advanced Scheduling & Location/Hardware Verification Telemetry Boundary**
  - **Severity**: Informational (Phase Scope Boundary)
  - **Status**: `RESOLVED` (Implemented & Verified in Part 08B)
  - **Details**: Part 08B implemented workspace-timezone scheduling, `Until Done` carry-forward, recurrence rules, reminder/WhatsApp logs, real browser geolocation verification (`LocationVerificationModal.tsx`) + supervisor exception approval, binary upload + voice capture (`VoiceNoteRecorder.tsx`) + proof review (`TaskProofModal.tsx`), dependencies, and 8-gate completion readiness without fabricating GPS coordinates, media files, or live WhatsApp sends (live WhatsApp delivery requires configuring `INTELLIX_ACCESS_TOKEN` and `INTELLIX_TASK_REMINDER_TEMPLATE` per `ISSUE-003`/`ENV-003`).
- **PROJ-001**: **Projects Portfolio `ProjectActionMenu` Permission Key Alignment & Tablet Layout Width**
  - **Severity**: Medium (`RESOLVED` 2026-12-02)
  - **Status**: `RESOLVED`
  - **Details**: `ProjectAccessService.evaluateBatchPermissions()` returns snake_case `ProjectAction` keys (`edit_project`, `manage_members`, `manage_settings`, `archive_project`, `delete_project`, `view_reports`). Updated `ProjectActionMenu.tsx` and Kanban drag-and-drop checks in `projects/page.tsx` to read snake_case keys (with camelCase fallback), switched portfolio header stacking to `lg:` (`768px` tablet safety), and switched Kanban columns to horizontal scroll (`min-w-[252px]`), verified visually in headless Chrome CDP across `1440px`, `768px`, and `390px`.

---

## 3. Dev-Fallback Limitations (Without PostgreSQL)
- **DEV-001**: In-memory store (`DevFallbackStore`) is ephemeral — data created offline in non-production mode is lost on backend restart.
- **DEV-002**: `IsEntityId` accepts both standard UUIDs and dev-mode alphanumeric IDs (`ws_dev_...`, `dev_...`) to support offline dev workflows while rejecting empty strings and invalid formats.
- **DEV-003**: `MITIGATED` for Core Flows — Shared `DevFallbackStore` supports offline Auth, Workspaces, Unified Invitations, Projects, Tasks, TaskLists, TaskStatuses, Departments, Labels, CustomFields, Clients, Approvals, TaskDrafts, TaskTemplates, Reports, Ideas, Employees, Attendance (workspace-timezone check-in/out/list), Leave Requests, Dashboard Overviews (`DashboardStatisticsService`), Part 3 Saved Layouts (`userDashboardLayouts`), Smart Action Center States (`actionCenterStates`), Notifications (`notifications`), and TaskSettings with fail-closed cross-tenant `403` isolation (`AuthorizationService` + `SubscriptionService`) and zero fake employees/attendance. Full PostgreSQL SQL query plans (`EXPLAIN ANALYZE`) and multi-instance Redis pub/sub require live DB/Redis daemons (`ENV-002`).
- **DEV-004**: `OutboxService` polls every second and logs DB errors — cosmetic noise only, doesn't affect functionality.

---

## 4. Multi-Login Authentication
- **DB-001**: **No Baseline Migration** - Severity: High - `RESOLVED` (2026-11-30: `20261126000000_baseline`; existing databases run `prisma migrate resolve --applied 20261126000000_baseline`). No migration creates `users`, `workspaces`, etc., so `prisma migrate deploy` fails on an empty database. Create/resolve a baseline before first deployment.
- **AUTH-001**: **Migration `20261130000000_multi_login_authentication_security` not run on PostgreSQL** - `RESOLVED` (2026-11-30: applied on PostgreSQL 16). Generated by `prisma migrate diff`; schema validates.
- **AUTH-002**: **One-time re-login** - The web app previously kept its token in localStorage and never stored the refresh cookie; web users sign in once after upgrade.
- **AUTH-003**: **Deployment now requires `AUTH_ENCRYPTION_KEY`** in staging/production, and startup fails if `DEFAULT_TEST_OTP` is set there.
- **AUTH-004**: **Passkeys not implemented** - needs an approved WebAuthn dependency.
- **AUTH-005**: **WhatsApp security alerts** need `INTELLIX_SECURITY_ALERT_TEMPLATE`; email alerts need the email provider.
- **AUTH-006**: **Workspace policy coverage** - Enforced by URL/query/header workspace id, `can`/`assertPermission`, the effective permission matrix and security context, project access, client portal, switching, and realtime subscribe. Background jobs have no session and are not subject to it. Services added later must authorize through `AuthorizationService`.

## 5. People & Accounts (2026-11-30)
- **PEOPLE-001**: Activation and notices need `INTELLIX_INVITATION_TEMPLATE`, `INTELLIX_CLIENT_INVITATION_TEMPLATE`, `INTELLIX_ACCOUNT_NOTICE_TEMPLATE`, and an email provider for live sends. Without them the UI says the message was not sent and offers the link. `OPEN` (credentials).
- **PEOPLE-002**: Temporary passwords are intentionally not supported (DEC-034). `BY DESIGN`.
- **PEOPLE-003**: Profile photos are set by URL; no avatar upload endpoint exists. `OPEN` - Low.
- **PEOPLE-004**: Removing a person does not transfer pending approvals or automations automatically; the count is shown before confirming. `OPEN` - Low.
- **PEOPLE-005**: The local PostgreSQL does not start on reboot (`~/.atmp-postgres/start.sh`). `OPEN` - Low.

## 6. SaaS Platform (2026-11-30)
- **SAAS-001**: Live Razorpay, Stripe, WhatsApp, and email not verified; no credentials. `OPEN` - High before launch.
- **SAAS-002**: No automatic recurring charges; customers pay each renewal. `OPEN` - Medium.
- **SAAS-003**: Not built, therefore never granted: fingerprint devices, public API access, webhooks for customers, white label and custom domains, attendance corrections, HR reports, mobile push, workspace-owned WhatsApp numbers. `OPEN`.
- **SAAS-004**: Entitlement cache is per process (15 s); other instances see a change within 15 seconds. `OPEN` - Low.
- **SAAS-005**: Location/proof plan checks apply to task create and update, not to bulk workspace task-settings defaults. `OPEN` - Low.
- **SAAS-006**: Platform colour applies to public pages; the signed-in app uses its own theme. Favicon, default language, and default timezone are stored but not applied everywhere. `OPEN` - Low.
- **SAAS-007**: Seat checks at exactly simultaneous invitations can exceed the limit by one. `OPEN` - Low.
- **SAAS-008**: Backups are not managed by the app; the health page reports only what hosting records in `ops.lastBackupAt`. `OPEN`.
- **SAAS-009**: Owner request (2026-11-30): administrator two-factor is optional locally (`PLATFORM_ADMIN_MFA_OPTIONAL=true`); backend bound to 127.0.0.1. Staging/production refuse to start with it. Remove before deployment. `OPEN`.
- **TASK-001**: Records that earlier builds kept only in memory (some comments, reminders, settings) were never saved and are gone after the restart. `CLOSED` by DEC-044.
- **ACC-001**: A mistyped number in "Add now" gives access to whoever owns that number. Remove the member to undo. `OPEN` - Low.
- **ACC-002**: Clients still use portal invitations. `OPEN` - by design.

## 7. Team Access (2026-11-30)
- **TEAM-001** (Low): tasks without a project are still listed by each person's task scope, not by project access.
- **TEAM-002** (Low): someone on a public project only through an assigned task gets view access to that whole project.
- **TEAM-003** (Low): project and task-status services still return offline placeholder data on unexpected server errors outside production (access denials are now passed through).
- **TEAM-004** (Low): a team member's older personal tasks stay stored but hidden; opening Workspaces for Team shows them again. Leaving a company stays available by API only.

## 8. Parallel edits (2026-11-30)
- **CONFLICT-001** (`RESOLVED` in source, 2026-11-30): another editor saved `tasks.service.ts` from an older copy. Atomic task keys, plan checks, `listRemovedTasks`, `SELECTED_PROJECTS` scope, storage quota check and dependency `createdBy` restored; the new `PlatformStorageService` code kept. Verified on the test database: 253/253, E2E 171/172 (QA-001).
- **CONFLICT-002** (`RESOLVED`, 2026-11-30): integrations migration applied to the development database and port 4000 restarted; unused `ReasonModal` import removed from `integrations.tsx`, production build passes, all five tabs open.

## 9. Ideas Module (2026-11-30)
- **IDEA-001** (`OPEN`): AI assistance not built; no AI provider or settings exist.
- **IDEA-002** (`RESOLVED`, 2026-11-30): migration applied to the development database and backend restarted. A signed-in browser check on port 3000 is still pending.
- **IDEA-003** (`RESOLVED`, 2026-11-30): the finished Ideas work (`bd34ce5`) was pushed to `main` at the owner's request, without a pull request, replacing the unfinished copy.
- **IDEA-004** (`OPEN`): Ideas code is Prettier-formatted but keeps `any` in places (ESLint `no-explicit-any`), as do older modules.
- **QA-002** (`OPEN`): `multi-login-http` "lists devices..." failed once in a full serial run and passed on every rerun.

## 10. Report Center (2026-12-01)
- **REPORT-001** (`OPEN`, Low): no data for Branch and Break Duration, so these columns do not exist. "Collaborators" are task followers.
- **REPORT-002** (`OPEN`, Low): approval reports cover approvals attached to tasks, not those of projects or other modules.
- **REPORT-003** (`RESOLVED`, 2026-12-02 — Part 02): Fixed `ReportsService.runScheduleNow()` so scheduled exports execute per authorized `targetUserId` rather than stripping `userId` ownership, keeping download links strictly bound to recipient and workspace.
- **REPORT-004** (`OPEN`, Low): needs PostgreSQL; there is no offline fallback.
- **REPORT-005** (`PARTIALLY RESOLVED`, 2026-12-02 — Part 02): Replaced whole-file `readFile` buffering in `CloudflareR2Driver` with disk-to-network `fs.createReadStream` (`UNSIGNED-PAYLOAD`) and `Readable.fromWeb` streaming verified over real local HTTP server (`r2-streaming-security.spec.ts` 3/3); live external Cloudflare R2 account credentials remain untested locally (`CONFIGURABLE`).
- **REPORT-006** (`RESOLVED`, 2026-12-02 — Part 02): Rewrote `ReportAccessService.assertContents()` to query `DISTINCT project_id` / `subject_user_id` backed by `generated_report_rows_report_id_project_id_idx` & `generated_report_rows_report_id_subject_user_id_idx` (`Index Only Scan` verified on 50k rows).
- **REPORT-007** (`OPEN`, Low): tests and screens cover Chromium; downloaded `.xlsx` workbooks were validated programmatically (`exceljs`), not yet opened interactively in native desktop Excel / Google Sheets.
- **REPORT-008** (`OPEN`, Low): missed recurring dates are not recorded by the recurrence engine, so "Missed" is Not available unless an occurrence is marked skipped.
- **REPORT-009** (`RESOLVED`, 2026-12-02 — Part 01 Phase 04): Fixed by bundling 28 SIL `OFL-1.1` fonts in `backend/assets/fonts/` and upgrading `report-pdf.ts` (`Intl.Segmenter`, emoji cluster matching, RTL bracket mirroring, LTR Eastern Arabic digits, `AnekGurmukhi`/`AnekMalayalam`) plus unifying legacy PDF (`report-export.helper.ts`, `reports.service.ts`) and invoice (`portal.service.ts`) generators; visually verified in rendered CoreGraphics PNGs (`0` glyph fallback `?`).
- **REPORT-010** (`OPEN`, Low): clients have generated reports but no live report pages.
- **REPORT-011** (`RESOLVED`, 2026-12-02 — Part 02): Aligned `ReportQueryEngineService`, `report.dto.ts` (15 presets), `report-insights.service.ts` (`namesOf('DEPARTMENT')` hierarchy), and `reports/analytics/page.tsx` (`null` -> `'N/A'`, `AbortController`) onto unified Report Center time/period/scope definitions.
- **REPORT-012** (`RESOLVED`, 2026-12-02 — Part 03A Phase 15): Both Site and Workspace 48×48 uploaded binary PNG logos verified rendering inside generated PDF PNG pages (`verify_exports.ts` + `pdf2png.swift`) alongside dynamic website/workspace header titles.

## 11. Custom fields and default due time (2026-12-01)
- **FIELD-001** (`OPEN`, Low): older types (formula, file, department, project, client) stay readable and fillable but are not offered in the builder; formulas are not calculated.
- **FIELD-002** (`OPEN`, Low): duplicating a whole project does not copy custom answers (it leaves out due dates too).
- **FIELD-003** (`OPEN`, Low): the automations module has no task actions or field conditions to connect to; `typedValues` is the extension point.
- **FIELD-004** (`OPEN`, Low): the report builder compares a custom field with typed text (choices and people by name), not with a picker.
- **FIELD-005** (`OPEN`, Low): the workspace due time cache lives 10 s per process; with several API processes a change reaches the others within that time.
- **FIELD-006** (`OPEN`, Low): mobile screens are not built (mobile is blocked).

## 12. Centralized Notification Management System (2026-12-01)
- **NOTIF-001** (`OPEN`, Operational): Live external email/WhatsApp/Web Push/Mobile Push dispatch to external recipients requires Super Admin provider credentials (SMTP host/auth, IntellixAPI `accessToken` + approved templates, VAPID keys + `NotificationDeviceToken`, or FCM/APNs service account). Unconfigured push channels remain enforced disabled (`SUPPRESSED`) by design rather than mocking sends.
- **NOTIF-002** (`OPEN`, Low): Mobile push client registration SDK integration in `mobile-frontend/` remains blocked until delivery of the official Mobile Master Prompt; backend `/notifications/device-tokens` APIs, `atmp://` deep links, and `docs/architecture/MOBILE_INTEGRATION_HANDOFF.md` are ready.
- **NOTIF-003** (`RESOLVED`, 2026-12-02 — Part 01 Phase 05): Verified `/super-admin/notification-management` interactively in Chrome 158 and fixed filter panel right-edge overflow (`notification-management.tsx`).

## 13. Dashboard, Sidebar & Top Navigation Unslop Redesign (2026-12-01)
- **UI-001** (`RESOLVED`, 2026-12-02 — Part 01 Phase 05): Inspected live rendered dark/light screenshots and keyboard accessibility in Chrome 158 across desktop, tablet, mobile, and ultrawide viewports; fixed `/analytics` contract crash and dark `@media print` `--*-rgb` tokens (`globals.css`).

## 14. Reports Module Audit, Dynamic Branding & Part 01 Fixation (2026-12-02)
- **REPORT-013** (`RESOLVED`, 2026-12-02 — Part 01 Phase 02): Migrated `web-frontend/src/app/layout.tsx` to `next/font/local` with self-hosted SIL `OFL-1.1` `.woff2` files in `web-frontend/src/app/fonts/`. Offline-proxied (`HTTP_PROXY=http://127.0.0.1:1 HTTPS_PROXY=http://127.0.0.1:1`) `next build` passes (`71` routes, `0` Google Font requests).
- **REPORT-014** (`RESOLVED`, 2026-12-02 — Part 01 Phase 03): Fixed `SUBSCRIPTION_ENDING` reminder delivery across `NotificationDeliveryService`, `MeteringService`, `SubscriptionsService`, `SaasSchedulerService`, and `NotificationEngineService`; `saas-platform.e2e-spec.ts` passes cleanly.
- **REPORT-015** (`RESOLVED`, 2026-12-02 — Part 01 Phase 05): Completed full interactive headless Chrome 158 browser audit (`31/31` checks + Light Mode & Client Portal follow-ups, `0` console/page/network/500 errors). `web-frontend/src/app/attendance/reports/page.tsx` remains an isolated HR Attendance view outside Task & Project Reports scope, and `mobile-frontend/` remains `BLOCKED`.
- **QA-001** (`OPEN` baseline, `team-access` & `saas-platform` & `analytics` RBAC restored 2026-12-02): Note `AnalyticsService` had an earlier uncommitted loss of `ANALYTICS_READ` / `ProjectAccessService` / `getEffectiveScope` which was restored and verified (`team-access.e2e-spec.ts` PASS). Pre-existing `app.e2e-spec.ts` line 73 `"Phase 1"` assertion remains `OPEN` under `QA-001`.

- **QA-002**: **Idea notification `type` expectations (`ideas.e2e-spec.ts`)**
  - **Severity**: Low
  - **Status**: `RESOLVED` (`2026-12-02` — Part 03A Phase 14; `SUBSCRIPTION_ENDING` previously resolved under `REPORT-014`)
  - **Details**: Fixed `IdeaCoreService.dispatchIdeaEvent()` (`backend/src/modules/ideas/services/idea-core.service.ts`) to emit canonical registry event keys (`idea.converted_to_task`, `idea.comment.added`, `idea.user.mentioned`, `idea.rejected`, `idea.status.changed`) with `legacyType` metadata, `comment_preview`/`idea_status`/`task_title` variables, and `jest.setTimeout(60_000)` in `ideas.e2e-spec.ts` (`8/8` PASS). Note: line 128 above tracks an older transient `multi-login-http` device-list E2E occurrence.
- **APR-001**: **Two agents shared this folder and the test database on 2026-12-01**
  - **Severity**: Medium (Process)
  - **Status**: `MITIGATED`
  - **Details**: Report branding (`20261207000000_report_branding_snapshot`) was edited while approvals were built. `report-audit-branding.e2e-spec.ts` had type errors at that time. Run suites with `TEST_DATABASE_URL` set to a database of your own.
- **APR-002**: **Unit test of the SMTP transport fails under heavy machine load**
  - **Severity**: Low
  - **Status**: `DOCUMENTED`
  - **Details**: `notification-engine-core.spec.ts` (AUTH PLAIN) failed once at a load average above 20 and passes alone and on rerun.

## Onboarding (2026-12-01)
- **ONB-001** (`OPEN`): live email and WhatsApp invitation delivery was not exercised; without credentials the flow reports "Not delivered" and offers the link (see ISSUE-003).
- **ONB-002** (`OPEN`): no native screens (ISSUE-002); phones use the responsive web.

## Dashboard and tasks (2026-12-02)
- **DASH-001** (`RESOLVED` 2026-12-02): overdue and due-today on dashboards now ignore the period filter (owner's decision) and keep every other filter (`withCurrentDueCounts`). The card says "all dates".
- **PERF-001** (`OPEN`): `POST /workspaces/:id/tasks/unified` took 1.5 to 2.8 s and `/tasks/query` about 0.5 s (p50) on a machine with load average 22; `/tasks/query` filters every workspace task in memory. Profile on a quiet machine before optimizing.

## 15. Master Fixation Part 02 — Hardening & Scalability (2026-12-02)
- **REPORT-016** (`RESOLVED`, 2026-12-02 — Part 02): Removed `REPORT_MANAGE`, `TASK_EXPORT`, and `PROJECT_EXPORT` bypasses in `ReportsService.assertExportPermission()`, enforced `visibility: 'PRIVATE'` finality against `sharedWithUserIds`, bound `getExportDownload()` strictly to `workspaceId` & user, and scoped `listSchedules()`/`listScheduleDeliveries()`.
- **REPORT-017** (`RESOLVED`, 2026-12-02 — Part 02): Added `assertAndExtendInTx` (`FOR UPDATE` row fencing) in `ReportGenerationService` across cleanup, `stage()`, and every `createMany` row batch, post-upload cancel cleanup, and atomic retry-reset transactions in `ReportWorkerService`.
- **REPORT-018** (`OPEN` — Hardware Envelope Boundary): Single-tenant `50k` task baseline and `10`-workspace x `5,500`-task (`55,000` tasks + `55,000` report rows) concurrent benchmarks, `EXPLAIN (ANALYZE, BUFFERS)` index-only plan checks, and `25k`-row streaming exports passed locally on Apple A18 Pro (8 GB RAM). Full `500`-organization / `100k+`-row concurrent worker saturation soak tests remain to be executed on multi-node staging infrastructure in Part 03.
- **REPORT-019** (`RESOLVED`, 2026-12-02 — Part 02): Replaced hardcoded mock `sampleReportRows` (`685h 15m`, `96.3%`, `EMP-001`) and `setTimeout` export in `web-frontend/src/app/attendance/reports/page.tsx` with real `hrApi` employee/attendance/leave aggregation, honest `N/A` punctuality on zero check-ins, and formula-neutralized CSV export.

## 16. Master Fixation Part 03A — Regression, Export Integrity & Deployment Readiness (2026-12-02)
- **REPORT-020** (`RESOLVED`, 2026-12-02 — Part 03A Phase 15): Reused `neutraliseFormula()` inside `backend/src/modules/reports/services/report-export.helper.ts` (`sanitizeSpreadsheetCell`) so leading-space (`' =SUM(1,2)'`), tab/newline, and full-width `＝` spreadsheet formula payloads are escaped safely in legacy CSV/XLSX exports (regression test in `report-accuracy-timezones.spec.ts`).
- **UI-002** (`RESOLVED`, 2026-12-02 — Part 03A Phase 14): Eliminated `tablet_768` (`768px`) top header overflow in `web-frontend/src/components/layout/Header.tsx` (`922px` -> `768px`, `overflow: false` verified across all 7 Chrome CDP viewport checks).
- **OPS-001** (`RESOLVED`, 2026-12-02 — Part 03A Phase 16): Added `assets/` copy stages to `backend/Dockerfile`, exposed `Content-Disposition` via CORS in `backend/src/main.ts`, documented missing WhatsApp/Maps env vars in `backend/.env.example`, created `web-frontend/.env.example`, authored `docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, and aligned health probe paths in `docs/development/DEPLOYMENT_STRATEGY.md`.
- **ENV-006** (`OPEN` — Host Tooling Limit): OS `pg_dump`/`pg_restore` CLI and Docker daemon (`ENV-001`) are absent on this macOS host (`@embedded-postgres` bundles `initdb`/`pg_ctl`/`postgres` only). Logical transactional backup + drop/re-migrate/restore FK integrity passed on `task_management_backup_verify`; real `docker build` and `pg_dump` testing require Docker/PostgreSQL client tooling in staging.
- **QA-003** (`OPEN` — Baseline Lint Only; Outbox Timing Moved to `OUTBOX-001`): `backend` `npm run lint` fails with `11,446` pre-existing errors (`8,841` Prettier formatting + `@typescript-eslint/no-explicit-any` + TS `5.9.3` version warning); left un-reformatted outside touched files.
- **REPORT-021** (`OPEN`, Low — PDF Cherokee Fallback): Cherokee syllabary (`ᏣᎳᎩ`) preserves cleanly in UTF-8 CSV and XLSX exports; unbundled Cherokee font glyphs render honestly as `?` in PDF without throwing or corrupting the 22+ bundled scripts.

## 17. Master Fixation Part 03B — Global Quality Audit & Final Engineering Certification (2026-12-02)
- **OUTBOX-001** (`RESOLVED`, 2026-12-02 — Part 03B Phase 17): Fixed `OutboxService.processPendingEvents()` (`backend/src/modules/events/services/outbox.service.ts`) so concurrent flush callers wait on active `inFlight` runs (`while (this.inFlight) await this.inFlight;`) rather than returning `0` while notification writes are still mid-batch (`realtime-notifications.spec.ts` `279/279` PASS, `approvals.e2e-spec.ts` `54/54` PASS).
- **ASSET-001** (`RESOLVED`, 2026-12-02 — Part 03B Phase 17): Replaced raw `<img>` workspace logo tags on `web-frontend/src/app/workspaces/page.tsx` and `web-frontend/src/app/client-portal/page.tsx` with `<AssetImage fallback={...} />` so JWT-protected `/api/v1/files/assets/...` logos load cleanly without broken image glyphs (`69/69` `next build`, Chrome E2E pass).

## 18. Unified Authentication & Google Sign-In Upgrade (2026-12-02)
- **AUTH-001** (`OPEN` — External Runtime Credentials Pending): Local `backend/.env` does not configure live `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET` or live `EMAIL_API_*`/SMTP credentials, so `GET /api/v1/auth/providers` advertises `google: false` and `emailOtp: false` until a Platform Owner saves runtime credentials in `/super-admin/authentication` (`GOOGLE_OAUTH`, `TRANSACTIONAL_EMAIL_SMTP`) or `backend/.env`. Live Google OAuth 2.0 / OIDC & SMTP code paths are verified via unit (`google-oauth-and-policy.spec.ts`) and HTTP E2E (`multi-login-http.e2e-spec.ts` `46/46`) test doubles; live Google Cloud Console redirect & SMTP send await real credentials at cutover.
- **AUTH-002** (`RESOLVED`, 2026-12-02): Fixed teardown `PrismaClientInitializationError` in offline-DB `multi-login-http.e2e-spec.ts` by draining active `SecurityEventService.pendingNotifications` in `onModuleDestroy()` prior to `PrismaService.$disconnect()`, and guarded `ChallengeService.isLiveWhatsAppConfigured()` for sync unit/integration test doubles.
- **AUTH-003** (`DOCUMENTED` — Platform Owner Verification Boundary): `/super-admin/authentication` was typechecked (`0`), unit-tested (`140/140`), compiled cleanly in `next build`, and verified fail-closed in Chrome CDP using the seeded dev test account (which intentionally lacks `PlatformAdmin` privileges); authenticated `PLATFORM_OWNER` DOM rendering inside `/super-admin/authentication` requires signing in with the provisioned `PLATFORM_OWNER` account.

## 19. Modular Subscription & Billing (2026-12-02)
- **BILL-001** (`OPEN` — Operational): The two seeded modules (`TASK_MANAGEMENT`, `ATTENDANCE_MANAGEMENT`) are unpriced DRAFTS and no payment method exists in development or production databases. The platform owner must set prices, publish, add UPI/bank/QR methods and seller GST details at `/super-admin/billing/*` before customers can buy.
- **BILL-002** (`OPEN` — By design): Existing workspaces stay on their plan (`billing_mode = PLAN`, mostly GRANDFATHERED). Nothing migrates them to modular billing automatically; they move when they buy modules after their paid period or when an admin grants complimentary modules.
- **BILL-003** (`OPEN` — Low): Seat checks apply to permissions mapped by `getModuleForPermissionKey`; a few endpoints check permissions with `can()` and throw their own generic `PERMISSION_DENIED`, so the friendly `SEAT_REQUIRED` message appears only where `assertPermission` is used. Access is denied either way.
- **BILL-004** (`OPEN` — Low): Entitlement cache is per process for 15 s (as SAAS-004); seat changes reach other API instances within that time.
- **BILL-005** (`OPEN` — Low): Proration for an early-renewed period charges for all remaining time (can exceed one cycle) by design; mid-period cycle changes are scheduled for renewal only.
- **BILL-006** (`OPEN` — Low): Online gateway orders for modular purchases reuse the existing Razorpay/Stripe flow but have not been run against live providers (SAAS-001).
- **BILL-007** (`OPEN` — Test environment): Running a local server against `task_management_test` while an E2E suite runs makes its minute scheduler (renewals, expiry, sweeps) interfere; stop local servers on the test database before running E2E suites. Seen once (6 transient failures), 29/29 on rerun.
- **BILL-008** (`OPEN` — Low): Mobile billing screens are not built (`ISSUE-002`); the APIs are mobile-ready and documented in `docs/product/MODULAR_BILLING.md`.

## 20. Integrations Hub (2026-12-02)
- **HUB-001** (`OPEN` — Needs credentials): Google Calendar, WhatsApp Business Cloud, real SMTP servers and third-party MCP servers (OAuth and legacy SSE) are verified only against local protocol stand-ins in `backend/test/e2e/integrations-hub.e2e-spec.ts`. Live verification needs a Google OAuth client with the calendar redirect URI, a Meta WABA token + app secret + approved templates, a mailbox, and a remote MCP server.
- **HUB-002** (`OPEN` — Operational): The calendar redirect URI `${API_PUBLIC_URL}/integrations/oauth/google-calendar/callback` must be added to the platform Google OAuth client; set `API_PUBLIC_URL` in staging/production so OAuth callbacks and webhook URLs are correct.
- **HUB-003** (`OPEN` — By design): No AI feature consumes `mcp-ai-tools` / `ai-invoke` yet (AI provider undecided, IDEA-001). The endpoints enforce the same checks a person faces plus mandatory approval for write tools.
- **HUB-004** (`OPEN` — Low): Retrying a failed workspace message from the hub is possible only for messages that went through the notification queue; invitations, reports and tests sent directly must be resent from where they started (the UI says so).
- **HUB-005** (`OPEN` — Low): Tool rate limits count rows in `mcp_tool_executions`; the Intellix MCP endpoint also sits behind the global throttler (300/min per IP). A very busy token may see the global limit first.
- **HUB-006** (`OPEN` — Test environment): Other E2E suites truncate every table; running them against `task_management_integrations_test` (as this work did) wipes the hub's browser-test data. Use one database per running suite.

## 21. Intellix AI Engine (2026-12-03)
- **AI-001** (`OPEN` — Needs a key): The engine is verified only against a local OpenRouter stand-in (`backend/test/e2e/ai-engine.e2e-spec.ts`). A Super Admin must save a real OpenRouter key at `PUT /api/v1/platform/ai/key`, refresh the catalog and run one request of each kind before relying on it.
- **AI-002** (`OPEN` — Low): OpenRouter documents `usage.cost` as "credits" in one place and USD elsewhere; the engine treats it as USD (1 credit = 1 USD on OpenRouter today). Check against the OpenRouter activity page after the first live requests.
- **AI-003** (`OPEN` — Low): The fields of `GET /key` (limit, usage, limit_remaining, is_free_tier) are read defensively because the docs read for this work did not show its schema; missing fields come back as null.
- **AI-004** (`OPEN` — Decision): Platform `provider.dataCollection` defaults to `allow` so cheap models keep enough providers; switch to `deny` platform-wide or per workspace if customer data must never reach providers that log or train.
- **AI-005** (`OPEN` — Low): Per-minute AI rate limits use the shared `RateLimiterService`, which falls back to per-process memory when Redis is unavailable; with several API instances and no Redis the effective limit multiplies. Budgets and daily caps are database-enforced and unaffected.
- **AI-006** (`OPEN` — Scope): No web screens yet for workspace AI settings, usage or the Super Admin AI console; the APIs and OpenAPI contract are ready. Platform role editors in the web app may show the new `ai.read`/`ai.manage` keys without friendly labels until they are added there.
- **AI-007** (`OPEN` — Low): Audio length is only known before the call for WAV; for compressed formats it is estimated from size for the budget reservation and capped by `maxAudioSeconds`, and the real duration comes from OpenRouter afterwards.
- **AI-008** (`OPEN` — Test environment): `ai-engine.e2e-spec.ts` truncates every table of its database; run it only against `task_management_ai_test` (its default), not a database another suite or a browser check is using.

## 22. AI Task Creator (2026-12-03)
- **AITC-001** (`OPEN` — Needs a key, as AI-001): Drafting quality, Hinglish handling and Whisper transcription are verified only against local OpenRouter stand-ins (E2E and browser check). Try real voice notes and mixed-language instructions after a real OpenRouter key is saved.
- **AITC-002** (`OPEN` — Browser check limit): The in-app browser pane has no microphone, so live recording (waveform, pause/resume, timer) was checked through code paths and an uploaded WAV only. Record a voice note in Chrome or Safari before release.
- **AITC-003** (`OPEN` — Low): Dependencies can only point to other drafts in the same batch; linking to existing tasks is done afterwards in the task detail.
- **AITC-004** (`OPEN` — Low): Custom fields of type person, department, project, client, file and formula are never filled by AI; the person fills them in the task afterwards.
- **AITC-005** (`OPEN` — Low): The catalogue sent to the model is capped (150 members ranked by relevance to the instruction, 100 projects/departments/tags, 30 fields). In very large workspaces a person not in the top 150 may be reported as unmatched; they can still be picked by hand in the review.
- **TASKS-UI-002** (`RESOLVED`, 2026-12-03): The task table's visually hidden "Actions" header label escaped its horizontal scroll box (absolutely positioned, scroll box not positioned), widening every page with the table to about 1 500 px. On phones this zoomed the layout out and pushed side panels (New task, AI creator) partly off-screen; it also left the Tasks page scrolled sideways after a dialog closed. Fixed with `relative` on the scroll box in `TaskTableView.tsx`.
- **ENV-PAR-001** (`OPEN` — Environment, 2026-12-03): Another session was editing this folder at the same time (Google Calendar, platform integrations and the Super Admin integrations page) and running `next dev` servers that share `web-frontend/.next`; a verify server on the same folder got 404s until it used `NEXT_DIST_DIR=.next-aiverify`. Those files are not part of this work.
- **QA-003** (`OPEN` — Pre-existing test, 2026-12-03): `tasks-postgres.e2e-spec.ts` › "creates new accounts from a mobile number only" expects phone-only sign-up (test last changed 30 Nov), but the 2 Dec unified authentication deliberately allows email registration. Update or remove the test; not related to the AI work.

## 23. AI Ideas & AI Reports (2026-12-03)

- **AIR-001** (`OPEN`, verification): Not yet run against real OpenRouter models. Check that real models cite fact numbers and keep to the schemas (the engine repairs once, then falls back), and review the quality of Hindi/Hinglish idea structuring.
- **AIR-002** (`OPEN`, verification): Voice capture for ideas and reports reuses the AI Task Creator's recorder; tested with the stand-in only, not with a live microphone.
- **AIR-003** (`OPEN`, limitation): Similar-ideas first pass is word overlap (no embeddings); synonyms and other languages are only caught by "Explain with AI" among the word-matched candidates. A vector index would need an approved technology (`PROPOSED` only).
- **AIR-004** (`OPEN`, limitation): Feature daily limits are counted per member per UTC day across the ledger; cache hits do not count. The per-minute engine limits still apply on top.
- **AIR-005** (`OPEN`, limitation): CSV files never carry AI insights (data only); scheduled reports with `aiInsights` spend the report owner's AI allowance at generation time.
- **AIR-006** (`FIXED`): On a fresh database, concurrent first reads of the AI platform settings row raced on `upsert` and returned 500 (`P2002`). `loadPlatformRow` now reads, creates, and re-reads on a lost race.
- **AIR-007** (`MOSTLY RESOLVED`, 2026-12-03): Super Admin now has AI Management pages (feature rules, limits, models, money). The older JSON switches `disabledFeatures`/`featureDailyLimits` still work and still have no screen of their own; the new rules and limits cover the same needs (AICC-006).

## 24. AI Management & Control Center (2026-12-03)

- **AICC-001** (`OPEN`, verification): Verified only against a local OpenRouter stand-in. With a real key: rotate the key, sync the catalog, run the Testing page, compare the month's spend with OpenRouter's activity page, and check `/credits` (some keys cannot read it; the page then says "Not available").
- **AICC-002** (`OPEN`, limitation): Token limits refuse only once used up, because tokens are known after a call; request, spend and audio limits include the incoming request.
- **AICC-003** (`RESOLVED`, 2026-12-03): Workspace AI alerts (usage warnings, limits reached, low and exhausted credits) and billing events (credits added, request decided, usage invoice issued) go to the workspace owner through the notification engine. Platform-level alerts (key, provider limit, models) are still shown only in Super Admin (AIB-002).
- **AICC-004** (`OPEN`, limitation): Add-ons have no payment gateway by request: an administrator approves after confirming payment outside the app. The credit grant is idempotent.
- **AICC-005** (`OPEN`, limitation): Platform rules and limits for a person take a user id typed by the administrator (no picker across all users yet); the workspace panel uses a member picker.
- **AICC-006** (`RESOLVED`, 2026-12-03, DEC-108): both are now set by Super Admin only. Former text: Two ways to switch features off exist: the engine's JSON `disabledFeatures`/`featureDailyLimits` (phase 3 workspace settings) and the control center's rules/limits. Both are enforced; consider moving the phase 3 settings screen onto rules later.
- **AICC-007** (`OPEN`, verification): Feature routing sends OpenRouter `provider.only` and `provider.max_price`; confirm with a real key that providers honour them for the chosen models.
- **ENV-PAR-002** (`INFO`, 2026-12-03): Built while the AI Ideas & Reports session was finishing in the same folder; this work used its own database (`task_management_ai_control_test`), ports (:4106/:3106/:4198) and build folders, now removed.
- **AIB-001** (`OPEN`, limitation): The engine's monthly workspace budget refusal (`AI_BUDGET_EXCEEDED`) still states its USD limit, which is a provider-cost figure. Quota refusals measured in provider cost no longer show amounts; consider moving budgets to `CHARGE_USD` limits.
- **AIB-002** (`OPEN`, limitation): Platform-level AI alerts (rejected key, low OpenRouter limit, unavailable models) are not sent to platform administrators as notifications (notifications need a workspace); they show on the AI Overview and Usage pages.
- **AIB-003** (`OPEN`, limitation): No online payment gateway (by request). Credits and add-ons are granted when an administrator approves after confirming payment; AI invoices carry no tax lines.
- **AIB-004** (`OPEN`, behaviour change): Workspace owners can no longer change AI settings, keys, rules or limits themselves (DEC-108). Existing workspace-owned rules and limits stay in force and are now managed in Super Admin → Workspace management.
- **AIB-005** (`OPEN`, verification): Feature-level reasoning effort and temperature are sent to OpenRouter as given; confirm with a real key that the routed models accept `reasoning` (models that do not ignore it).
- **AIB-006** (`OPEN`, pre-existing): `http-exception.filter.ts` has three Prettier warnings on lines not touched by this work.

## 35. Mobile Part 4 — repo unit 14 (2026-12-04)
- **MOB14-001** (`OPEN`, backend): `GET /search` returns a fixed number per group (20 tasks, 10 of the rest) with no paging or total; the app shows what it gets and says which workspace was searched.
- **MOB14-002** (`OPEN`, backend): `GET /workspaces/{w}/views/preset/{key}` answers an unknown key with the PENDING_WORK preset instead of 400; the app only offers the server's known keys.
- **MOB14-003** (`OPEN`, product): saved-view filters / sorting / grouping are edited on the web; the phone edits name and layout and keeps existing filters.
- **MOB14-004** (`OPEN`, product): several default dashboard widgets (e.g. `operations_health`, `department_performance`, billing) have no mobile renderer and show the placeholder.

## 34. Mobile Part 4 — repo unit 13 (2026-12-04)
- **MOB13-001** (`OPEN`, owner decision + native): push delivery needs the PROPOSED messaging module (`@react-native-firebase/messaging` or `NativeModules.AtmpPush`) and native projects (MOB3-001); until then Settings shows "Push not available in this build" (DEC-150). Denied-permission handling is unit-tested only.
- **MOB13-002** (`OPEN`, backend): `PATCH /notifications/quiet-hours` stores any time zone string (live: `Nowhere/X` accepted); the app validates IANA zones before saving.
- **MOB13-003** (`OPEN`, backend): notifications carry `deepLink: null` and upper-case `resourceType` (`TASK`); the app maps resource types itself. Milestone / checklist-item notifications without a parent id open the nearest list screen.
- **MOB13-004** (`OPEN`, backend): the inbox list includes the actor's phone number; the app's schema drops it, but the API still sends it.
- QA note: `POST /auth/register` is rate-limited to 20 per IP per hour; live runs that register many identities need a backend restart (in-memory limiter when Redis is absent) or fewer registrations.

## 33. Mobile Part 5 — repo unit 16 (2026-12-04)
- **MOB16-001** (`OPEN`, backend): In a workspace created by `POST /workspaces` without a type (personal), the owner lacks `employees.view`, and `PATCH /departments/{d}/members/{u}/role` and `PUT /departments/{d}/structure` answered **500** instead of a clear 4xx. Business/organization workspaces work (live).
- **MOB16-002** (`OPEN`, backend): Bulk invitation / CSV results report `error` as the raw exception message (English, sometimes technical); the app shows it per row as given.
- **MOB16-003** (`OPEN`, carried MOB3-004): Organization grants (teams, organization invitations) are only settled by the server's answer; team admin actions are offered while unresolved and hidden after a 403. QA workspaces have no organization, so team writes are unit-tested only.
- **MOB16-004** (`OPEN`, backend): The CSV reader splits on commas and has no quoted-field support; the app refuses quoted files up front and rebuilds a clean CSV from valid rows.

## 32. Mobile Part 5 — repo unit 15 (2026-12-04)
- **MOB15-001** (`OPEN`, backend): `POST /account-activation/verify` returns an access token but no refresh token to native apps (`VerifyActivationDto` has no `clientPlatform`; the whitelist rejects it). Workaround in DEC-144 (accept with that token once, then sign in). Fix: accept `clientPlatform` on the DTO and pass it to `publicTokens()`.
- **MOB15-002** (`OPEN`, owner decision): No approved QR renderer; TOTP setup offers the `otpauth://` link and the key instead.
- **MOB15-003** (`OPEN`, owner decision + native): Screenshot / recording blocking needs the PROPOSED `AtmpScreenPrivacy` native module (Android FLAG_SECURE, iOS secure layer) and native projects (MOB3-001). Until then the screens disclose it; on Android the recents preview may show the screen.
- **MOB15-004** (`OPEN`, carried DEC-132): Avatar upload and CSV file picking need the PROPOSED document picker; both controls say so. CSV can be pasted.
- **MOB15-005** (`OPEN`, QA): Email registration and email recovery could not be run live (the QA backend has no email provider: 503 `EMAIL_PROVIDER_NOT_CONFIGURED`); covered by unit tests only.

## 31. Mobile Part 12 — repo unit 12 (2026-12-04)
- **MOB12-001** (`OPEN`, docs): `docs/product/FEATURE_MATRIX.md` has no Projects section; the backend source and ADR-011 were used.
- **MOB12-002** (`OPEN`, backend): `CreateProjectDto` has no idempotency key; mobile sends an `Idempotency-Key` header and guards double taps, but a retried create after a lost response can create a second project.
- **MOB12-003** (`PROPOSED` / verification): project files upload as JSON `contentBase64` (25 MB). Device upload needs the PROPOSED picker (DEC-132); `readPickedFileBase64` (fetch + FileReader) is untested on a device. Upload / version / download verified live via the API.
- **MOB12-004** (`INFO`, contract): the project list query uses `sortDirection` (not `sortOrder`); the global ValidationPipe (`forbidNonWhitelisted`) answers 400 for unknown query names — confirmed live.
- **MOB12-005** (`OPEN`, limitation): if a device is offline when access is revoked, the last saved project snapshot stays visible (labelled stale) until the next online read, which deletes it; sign-out / lock also clear it.
- **MOB12-006** (`OPEN`, limitation): project comment replies are counted but not threaded on mobile; mark-read marks the whole discussion. Milestone `taskCount` / `dependencies` fields were not present in the probed answers (empty project) and are optional in the schema — verify with populated data.
- **MOB12-007** (`BLOCKED`, verification): project realtime events and the `project:{id}` room subscription are unit-tested only (no live socket test); native builds, devices and browser preview not run (MOB3-001, MOB10-008).

## 30. Mobile Part 11 — repo unit 11 (2026-12-03)
- **MOB11-001** (`OPEN`, backend gap): `GET /tasks/{id}/recurrence` returns the rule row with one `nextOccurrenceAt`; there is no preview of further occurrences, so mobile shows only that server date (ready for up to five if the API adds them) and never computes dates.
- **MOB11-002** (`OPEN`, backend): `reviewCompletionProof` and `reviewLocationException` assert `task.approve` but do not stop the submitter from reviewing their own proof / exception (checklist review does block self-approval). Mobile shows review controls by capability only.
- **MOB11-003** (`OPEN`, backend): `PUT /tasks/{id}/reminders` takes an unvalidated inline body (an offset of 99,999 minutes was accepted live); custom reminders honour only `AT_DUE_DATE`/`BEFORE_DUE_DATE` (`SPECIFIC_TIME` ignored), are capped by the workspace maximum (live: 2 of 3 kept), go only to assignees / assigned departments, and the answer has no warnings. Mobile validates locally, re-reads and explains.
- **MOB11-004** (`PROPOSED`, dependency): device location needs a geolocation module (DEC-136); the adapter fails closed and the exception flow works without it. Real GPS readings were not tested.
- **MOB11-005** (`OPEN`, backend): `PATCH /checklists/{id}/items/reorder` ignores ids outside the checklist and accepts partial lists (possible duplicate positions). Mobile always sends the full active list and replays only on identical membership (DEC-137).
- **MOB11-006** (`OPEN`, contract): `POST /tasks/{id}/approval-requests` and `POST /tasks/{id}/approval/submit` call the same service; mobile binds the former. `apiPaths.taskApprovalSubmit` (Part 8) is unused.
- **MOB11-007** (`OPEN`, limitation): checklist proof files need a server `storageKey`, so mobile attaches them by stored file id; task proof reuses the task's own attachments. Device upload for either needs the PROPOSED picker (DEC-132). Mobile template authoring covers title/description/priority/checklist items only.
- Pre-existing, unchanged: 16 lint errors in `tests/unit/tasks/schemas.test.ts`, 7 type errors in Part 8 / Part 4 test fixtures. Native builds, devices and browser preview not run (MOB3-001, MOB10-008).

## 29. Mobile Part 10 — repo unit 10 (2026-12-03)
- **MOB10-001** (`OPEN`, backend bug): `tasks.service.ts bulkOperations` (per-task loop path) calls `removeAssignee` twice when `removeAssigneeId` is set, so the second call can report a failure for a removal that succeeded. Mobile never sends `removeAssigneeId` in bulk. The archive fast path (`isArchived` only) asserts `task.update` but not `task.archive`; mobile still gates Archive/Unarchive on `task.archive` / `task.restore`.
- **MOB10-002** (`OPEN`, RBAC catalog): `comment.create|read|delete` and `attachment.create|read|delete` exist in the permission catalog but no backend code asserts them; comments and attachments are checked with `task.read` / `task.update` (+ project access). Mobile follows the backend checks.
- **MOB10-003** (`OPEN`, backend gap): `GET /tasks/{id}/comments` and `/activity` are unpaged (mobile pages locally); mobile shows a reply count but no threaded replies; `GET /files/assets` has no list operation, so a stored file is linked by its id.
- **MOB10-004** (`OPEN`, platform): `fetch` in React Native reports no upload progress, so uploads show size and elapsed time, not a percentage. Cancel aborts the request; if the server finished first the re-read shows the file.
- **MOB10-005** (`PROPOSED` / verification): device file picking needs a document picker (DEC-132; adapter fails closed). Opening files other than images and small text needs `react-native-blob-util` (MOB9-002). Linking a stored file and downloading it was verified only with the local storage provider (`createTaskAttachment` records `LOCAL_STORAGE` for a linked key); check with a cloud provider on a QA environment.
- **MOB10-006** (`OPEN`, backend): the error filter does not forward `currentVersion` on `409 TASK_VERSION_CONFLICT`; mobile re-reads the task after every conflict.
- **MOB10-007** (`FIXED`, Part 4 defects found here): wrong paths for task query / inbox tasks / checklist item toggle / relationship and dependency delete, dependency create body, label list schema; `CreateTaskSheet` was never mounted (no create entry point); `InboxView` always rendered an empty list; `TaskDetailScreen` did not check the route's workspace; `CustomFieldsSection` used `tokens.sansRegular` (undefined font); duplicate `apiPaths.workspaceProjects`. `tests/integration/tasks/scopedApi.test.ts` now asserts the routed paths.
- **MOB10-008** (`BLOCKED`, verification): native builds/devices not run (MOB3-001); the browser preview launcher is still denied folder access by macOS; realtime typing/viewer presence is unit-tested only (no live socket test). Pre-existing, untouched: 16 ESLint errors in `tests/unit/tasks/schemas.test.ts`, 7 type errors in `tests/unit/part8/*.test.ts` and `tests/unit/tasks/idempotency.test.ts`.
- **Closed here**: MOB4-002, MOB4-003, MOB4-004, MOB9-004 (evidence: `mobile-frontend/docs/PART_10_IMPLEMENTATION_REPORT.md` §11).

## 28. Mobile Part 9 (2026-12-03)
- **MOB9-001** (`OPEN`, backend gap): Not supported by the backend, so not offered on mobile: attendance breaks, GPS/selfie evidence and correction requests; leave balances, half days, attachments and "request changes"; attendance/leave/workload report types; completed counts in `/workload`. Leave decisions are HR endpoints, not the Approval Engine. No `attendance.*`/`leave.*`/`report.*` Socket.IO events exist; mobile listens to `notification.created` (resourceType `LEAVE` / `report`). Personal analytics applies the date range to time tracked only (labelled in the UI).
- **MOB9-002** (`PROPOSED`, dependency): Saving/previewing PDF and XLSX report files needs a native file module (`react-native-blob-util` PROPOSED). Until approved, only CSV is shared as text through the system share sheet (512 KB cap, validated relative link, content-type check, nothing written to disk); PDF/XLSX are viewable in-app via the snapshot table.
- **MOB9-003** (`FIXED` + `OPEN`, Part 4): Fixed: `features/tasks/api/tasks.ts` sent `/api/v1/...` paths that the transport rejects, so every task request failed at runtime. Also fixed (2026-12-03, follow-up): `TaskDetailScreen`, `ChecklistsSection`, `DependenciesSection`, `RelationsSection`, `SubtasksSection`, `TimeTrackingSection` passed capability ids to `usePermission`, so complete/reopen/archive/restore/trash/edit, checklist, relation, dependency, subtask and time-tracking actions were always hidden; they now use `useCapability` (tsc errors 38 → 24). Also fixed: Part 4 `fetchMyTasks` did not send `workspaceId`, so the Tasks tab showed tasks from every workspace; it now sends it and drops any other workspace's row.
- **MOB9-004** (`CLOSED` 2026-12-03, Part 10): Workload member → Reassign uses the edit sheet's assignee flow; verified live (`live-part10` "assign → visible in workload → reassign").
- **MOB9-005** (`BLOCKED`, verification): Live HR write flows (check-in/out, leave apply/approve) not exercised: a default TEAM workspace has no attendance/leave modules and enabling them needs the billing portal or platform admin. Live dashboard/workload/report flows passed on an isolated DB. Native builds and devices not run (MOB3-001). `mobile-frontend/scripts/qa-backend.sh` fails because `source .env` breaks on an unquoted value with a space; the preview launcher is still denied folder access by macOS.
- **MOB9-006** (`OPEN`, low): Date inputs are validated YYYY-MM-DD text fields; no native date-picker dependency is approved.

## 27. Mobile Part 8 (2026-12-03)
- **MOB8-001** (`OPEN`, backend gap): `backend/src/modules/automations/controllers/automations.controller.ts` exposes neither rule duplication (`POST /automations/:id/duplicate`) nor execution retry (`POST /automations/:id/executions/:execId/retry`), supports triggers/actions enumerated in `automations.service.ts` (no `DELAY`/`BRANCH` nodes), and does not emit `automation.executed` to `outboxService`. Mobile omits unsupported mutation controls and uses pull/focus refresh + fallback rendering (`describeTrigger`/`describeAction`) for unknown future node types.
- **MOB8-002** (`OPEN`, backend gap): `approvals.controller.ts` does not provide `GET /approvals/:id/attachments` (supporting attachments arrive nested inside `GET /approvals/:id` via `task.attachments`), and `UpdateIdeaDto` lacks an `expectedVersion` OCC token (handled client-side via `source.updatedAt !== idea.updatedAt` guard before AI overwrite).
- **MOB8-003** (`BLOCKED`, native linking): Live microphone recording (`AudioRecorderAdapter` -> `NativeModules.AtmpAudioRecorder`) fails closed (`AUDIO_RECORDER_UNAVAILABLE`) and persistent offline storage uses `AsyncStorage` until `ios/` and `android/` native projects are generated (`MOB3-001`).
- **MOB8-004** (`BLOCKED`, verification): Live staging API, WebSocket `/realtime`, OpenRouter-backed transcription/drafting, and hardware voice capture not run against a live backend in this environment (`MOB3-006`).

## 26. Mobile Part 4 (2026-12-03)
- **MOB4-001** (`BLOCKED`, environment): Native builds and device checks for Part 4 views not run; same blocker as MOB3-001 (no Xcode / Android SDK on this machine).
- **MOB4-002** (`CLOSED` 2026-12-03, Part 10): `EditTaskSheet` built (dirty-field patch, move, assignees, labels, 409 recovery); unit `editing.test.ts` + live edit/409.
- **MOB4-003** (`CLOSED` 2026-12-03, Part 10): shared searchable pickers in create, edit, workload, bulk; late-answer hook tests + live create-context.
- **MOB4-004** (`CLOSED` 2026-12-03, Part 10): multi-select bulk bar in My Tasks / Inbox / Archive; `bulk.test.ts` + live bulk complete and refused bulk.

## 25. Mobile Parts 1–3 (2026-12-03)
- **MOB3-001** (`BLOCKED`, environment): Native builds and device checks not run. `ios/` and `android/` native projects were never generated (Part 1), and this machine has no Xcode, CocoaPods, JDK or Android SDK. Release JS bundles build for both platforms. Checklist: `mobile-frontend/tests/device/README.md`.
- **MOB3-002** (`OPEN`, contract): `openapi.json` reuses operationIds on path aliases (`AuthController_sendOtp`, `_verifyOtp`, `_resendOtp`, `ReportsController_listReports`). Mobile generation suffixes duplicates in a temporary copy (`scripts/normalize-spec.js`). Fix in the backend Swagger decorators.
- **MOB3-003** (`OPEN`, contract): `SwitchWorkspaceDto` in the contract omits the required `workspaceId` (no `@ApiProperty` on `@IsEntityId`). The mobile binding adds it; add the decorator in `user-context.controller.ts`.
- **MOB3-004** (`OPEN`, contract gap): No operation returns effective organization-scope permissions, so Teams visibility is settled only by `GET /organizations/{id}/teams` (403 = denied).
- **MOB3-005** (`OPEN`, contract): People list query parameters are all marked `required` in the contract though the backend treats them as optional; most operations declare no response schema (mobile uses runtime schemas in `src/api/responses.ts`).
- **MOB3-006** (`BLOCKED`, verification): Live integration/staging checks not run (no staging origin or QA accounts; the local QA backend launcher was denied folder access by macOS). Tests are ready: `mobile-frontend/tests/integration/live-contract.test.ts`.
- **MOB3-007** (`OPEN`, backend, low): `GET /me/invitations` and `/me/context.pendingInvitations` return full invitation rows including `tokenHash`; mobile strips it, but the API should select fields.
- **MOB2-001** (`CLOSED` 2026-12-04 by repo unit 15): Native registration and the resumable onboarding wizard are built and passed live (`live-part15.test.ts`).
- **MOB2-002** (`OPEN`, Part 1, low): The iOS vault uses `USER_PRESENCE` access control even without biometric lock, which may prompt on every refresh-token read. Review in Part 1 hardening.

## 36. Mobile Account & Security Center (2026-12-04)
- **ACC-001**: `GET /account/security-events` has no filter parameters, so history has no filters.
- **ACC-002**: the backend has no list of supported languages and the app is not translated; the language choice is only stored. The list in `features/account/logic.ts` is static, as is `timezones.ts` (the server validates the zone).
- **ACC-003**: native app sessions carry no usable user agent, so they appear as "iOS app" / "Android app" with no model. A device name would need a backend field.
- **ACC-004**: remote revocation is noticed on the next request (or app foreground), not pushed to the app.
- **ACC-005**: avatar change needs the PROPOSED document picker (DEC-132).
- **ACC-006**: connecting a Google account from the signed-in app is not offered (disconnect only), as before.
- **ACC-007**: existing behaviour noticed, not changed: any non-network refresh failure (including 429 or 5xx) signs the device out (`RefreshCoordinator.executeRefresh`).
- **ACC-008 (fixed 2026-12-04, not verified on a simulator or device)**: auth cookies set on native sign-ins would be replayed by the React Native cookie jar without an `Origin`, so `AuthRequestMiddleware` refused refresh and OTP send (`403 CSRF_ORIGIN_REJECTED`). The mobile client and its download fetches now use `credentials: 'omit'`; the server check is unchanged. Checked: the local backend answers 403 to both with a `refresh_token` cookie and no `Origin`, and not without the cookie; RN 0.76.5 iOS/Android source disables cookies when `withCredentials` is false; unit tests cover the option. The failure itself was never observed natively (no Xcode, Android tools or native projects here).
- **ACC-009 (fixed 2026-12-04, not verified on a device or a running server)**: with cookies omitted (ACC-008), native apps lost the `device_id` cookie, so later sign-ins would be recorded as `NEW_DEVICE_LOGIN`. The app now sends a stored per-install id as `X-Device-Id` on writes and the backend uses it when there is no `device_id` cookie. Covered by unit tests only; the header is not in the OpenAPI contract. The id comes from `Math.random` (alerts only, not a credential). Existing native users may see one new-device entry at their first sign-in after the update.
- **Fixed here**: the sign-in screen had no buttons after any sign-out (root navigator reset discarded the provider load).
- **Not verified**: email add/verify, expired step-up through the UI, offline behaviour in the UI, native iOS/Android and tablet runs, scanning the QR with a real authenticator, email identity flows (no email delivery locally), Google disconnect.


## 37. Mobile Approvals & Ideas (2026-12-04)

- Idea review decisions carry no submission version (backend): a decision applies to the latest submission.
- Not on mobile: bulk approve, standing delegations, reports, rules, review file upload, idea upload/board/bulk/stages. Full list in `mobile-frontend/docs/APPROVALS_IDEAS_REPORT.md`.
- Not verified: native runs, live realtime in the UI, notification taps, delegate/reassign/escalate/override/request-proof, held-change rendering with real data.

---

## 38. Organizational Hierarchy, RBAC & System Integrity Audit Findings (`HIER-001` – `HIER-030`, 2026-12-04)

Full evidence, line citations, reproduction steps, and remediation specs are documented in `docs/audits/organizational-hierarchy/MASTER_HIERARCHY_AUDIT_REPORT.md`:

- **Critical (`HIER-001` – `HIER-007`)**:
  - `HIER-001`: Direct task endpoints (`getTask`, `getTaskActivity`, `getTaskComments`, `getTaskAttachments`, `bulkOperations`, `ChecklistsService.listReviewQueue`) bypass `TASK_READ` `PermissionScope` (and `getTaskActivity`/`listReviewQueue` omit `ProjectAccessService`).
  - `HIER-002`: `ActivityFeedService.getWorkspaceActivity` / `getActivityDetails` / `exportActivity` expose `PRIVATE` & `RESTRICTED` project activity workspace-wide.
  - `HIER-003`: `EmployeesService.listEmployeeDocuments`/`downloadEmployeeDocument`, `AttendanceService.approveAttendance`, and `HierarchyService.getPerson` skip `getVisibleUserIdsForScope()`.
  - `HIER-004`: `WorkspacesController.getModuleDisableImpact` has no permission check; `FilesController.assertCanReadAsset` permits downloading `TASK_ATTACHMENT` / `EMPLOYEE_DOCUMENT` / `PROJECT_FILE` with only `WORKSPACE_READ`.
  - `HIER-005`: Reporting manager scope resolves only 1-hop (`reportingManagerId: actorId`) across HR, Report Center, and RBAC (`managedTeamScope`), omitting indirect subordinates.
  - `HIER-006`: `NotificationEngineService` dispatches 13+ underscore/prefixed `eventKey`s (`task.status_changed`, `task.comment_added`, `project.member_added`, etc.) that fail exact `NotificationRegistryService.getDescriptor()` lookup against dotted `CORE_NOTIFICATION_EVENTS`, dropping default recipients and workspace rules.
  - `HIER-007`: `OrganizationsService.suspendMember`/`removeMember` do not cascade to `WorkspaceMembership`, `Employee`, or cache invalidation; `WorkspacesService.removeMember` leaves dangling subordinate `reportingManagerId` and role-assignment rows.
- **High (`HIER-008` – `HIER-018`)**:
  - `HIER-008`: `AuthorizationService.can()` grants Org Owners `OWNER_ONLY_PERMISSIONS` and skips `PermissionScope` on `ORG_INHERITED`, while `UserContextService` & `ProjectAccessService` hide org workspaces from non-member Org Admins/Owners.
  - `HIER-009`: `Team`/`TeamMember` is org-only and orphaned from Workspaces, Departments & RBAC, while `PermissionScope.TEAM` conflates Departments, 1-hop Managers, and combined sets across modules.
  - `HIER-010`: `TasksService.createTask` omits `TASK_ASSIGN` for non-self assignees; `createSubtask` skips `projectAccess`, `validateActiveInternalAssignees`, `validateAssigneesForProject`, and workload checks.
  - `HIER-011`: Reporting cycle validation omitted on `secondaryManagerId`, `teamLeadId`, `EmployeesService.createOrLinkEmployee`, and bulk provisioning scopes.
  - `HIER-012`: `DepartmentsService` & `HierarchyService` mutations never invalidate `AuthorizationService` caches (`secCtxCache`/`matrixCache`).
  - `HIER-013`: Socket.IO `SubscriptionService.verifyTaskAccess` / `verifyDepartmentAccess` omit `TASK_READ`/scope for non-project tasks; `RealtimeGateway.revokeUserWorkspaceSubscriptions` over-evicts cross-workspace rooms.
  - `HIER-014`: `ProjectAccessService` omits `createdBy` in `getAccessibleProjectIds`, skips `scopedProjectSet` in `evaluateBatchPermissions`, and `NotificationRecipientService` exposes `PRIVATE` projects to `ADMIN` `memberType`.
  - `HIER-015`: `AutomationsService` bypasses assignee/project checks in `ASSIGN_USER` and counts `ROUND_ROBIN` assignments across ALL workspaces globally.
  - `HIER-016`: `AnalyticsService` (`getOperationalInsights`, `getDepartmentAnalytics`, `getOrganizationOverview`) leaks `PRIVATE` project tasks/approvals.
  - `HIER-017`: Project `customPermissions` overrides skip workspace RBAC intersection on 8 of 12 project actions.
  - `HIER-018`: `EmployeesService.updateEmployee` does not verify `reportingManagerId` belongs to active member of target `workspaceId`.
- **Medium & Low (`HIER-019` – `HIER-030`)**: Hardcoded depth bounds & cross-workspace `parentDepartmentId` update gap (`HIER-019`), `PRIVATE` org workspace list leak (`HIER-020`), `PeopleDirectory` perm-vs-scope split & dashboard member fallback leak (`HIER-021`), non-retryable non-tx outbox & empty guest `scopedProjectIds: "[]"` (`HIER-022`), WhatsApp inbound & Mobile admin parity gaps (`HIER-023`), Web `route-access.ts` missing prefixes (`HIER-024`), missing `TEAM_LEADER` system role (`HIER-025`), duplicate `removeAssignee` call & dept fallback (`HIER-026`), stale notification deep-link/titles (`HIER-027`), `DevFallbackStore` drift (`HIER-028`), legacy v1 approval adoption (`HIER-029`), and 6 TS errors in mobile test fixtures (`HIER-030`).

## 39. Location-Based Task Management (2026-12-04)
- **LOC-001** (`OPEN`, inherent): Location evidence is client-reported; mock/rooted devices or modified clients can fake readings. Server rules are conservative but not spoof-proof. No Play Integrity / App Attest (needs an approved dependency).
- **LOC-002** (`OPEN`, blocked): `AtmpLocation` native module not implemented — `mobile-frontend/ios` and `android` contain no native projects. Real-device GPS untested.
- **LOC-003** (`OPEN`): No browser walkthrough yet of `TaskLocationEditor`, `TaskLocationPanel`, `/settings/locations` or the mobile `LocationPanel` (isolated QA stack: API :4105 via `scratchpad/loc-backend.sh`, web :3105 config `location-qa-web`).
- **LOC-004** (`OPEN`): No nearby-tasks screen (API only); no mobile screens to configure location rules or saved locations.
- **LOC-005** (`OPEN`): Offline location readings are stored unencrypted in AsyncStorage until synced.
- **LOC-006** (`OPEN`): Address search uses public Nominatim (pre-existing); needs an approved geocoder for production.
- **QA-004** (`OPEN`, pre-existing): `part08b-http.e2e-spec.ts` fails at its first request (403 instead of 400) on HEAD as well; unrelated to location.

## 40. Unified Task Creation (Part 02, 2026-12-04)

- **TC-001** Teams and a reviewer role have no field on `Task`; needs a schema decision. Approvers come from the approval workflow.
- **TC-002** Mobile Full Create lacks milestone, task type, assignment mode/primary assignee, departments, approval workflow choice, custom fields, links, instructions, visibility, client fields, saved sites, map pin and checkpoints (all set on web, or on the task afterwards).
- **TC-003** Mobile does not attach files at create; attachments are added on the task.
- **TC-004** Web in-flight attachment uploads cannot be cancelled (`apiUploadWithProgress` takes no abort signal).
- **TC-005** AI creation does not ask the person to choose between ambiguous name or date matches.
- **TC-006** Not verified: PostgreSQL E2E for create-with-dependencies; signed-in web/mobile walkthrough; native runs.

## 43. Voice Intelligence Engine (Part 03, 2026-12-04)

- **VOICE-001** `fish-audio/transcribe-2-pro:free` is not on OpenRouter (checked 2026-12-04); no free transcription model is listed. Not enabled.
- **VOICE-002** Native Android/iOS live recognition needs a native speech library: PROPOSED, not adopted.
- **VOICE-003** Local whisper.cpp provider: PROPOSED (needs binary, models, deployment decision).
- **VOICE-004** No chunked near-real-time cloud transcription or VAD; cloud is post-recording only.
- **VOICE-005** No transcription benchmarks (needs representative recordings and an approved paid budget).
- **VOICE-006** WhatsApp inbound audio is ignored by the webhook (only STOP/START consent); voice-note-to-draft pipeline not built.
- **VOICE-007** AI drafts do not generate reminders or location requirements.
- **VOICE-008** Circuit breaker state is per process (not shared across instances).

## 44. Part 04 integration (2026-12-04)

- **P4-001** Transcription runs in the request handler (bounded by a per-instance gate); no job/poll/cancel API.
- **P4-002** Gate and circuit breaker are per instance, not cluster-wide (Redis limiter proposed).
- **P4-003** No signed-in browser check of the two-column web form, admin Voice tab or live dictation; QA backend start script refused by the session sandbox.
- **P4-004** Mobile ESLint: 4 `import/order` errors in `TaskDetailScreen.tsx` and `TenantNavigator.tsx` (not from Part 04).
- **P4-005** No device, live-provider, load or Postgres E2E testing for Part 04.
