# Known Issues, Risks & Technical Constraints

## 1. External Blockers
- **ISSUE-001**: **Missing OTP Service Provider Documentation**
  - **Severity**: Critical (Previously blocked Phase 2)
  - **Status**: `RESOLVED` (IntellixAPI WhatsApp Meta integration implemented, tested, and verified).
- **ISSUE-002**: **Missing Mobile Application Master Prompt**
  - **Severity**: High (Blocks Phase 8)
  - **Status**: `BLOCKED`
  - **Impact**: Mobile frontend implementation is halted pending prompt delivery.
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
  - **Status**: `DOCUMENTED`
  - **Details**: No new npm packages were introduced by Parts 1–3, and `npm audit --omit=dev` flags pre-existing framework advisories (`web-frontend`: `2` vulnerabilities — `1 high` `postcss <=8.5.22`, `1 critical` `next <=16.3.0-preview.10`, remediated via major `next@16.4.6` upgrade; `backend`: `17` vulnerabilities — `10 moderate, 7 high` across `@nestjs/core`/`@nestjs/common`, `multer`, `js-yaml`, `lodash`, `body-parser`, `file-type`, `qs`, `uuid` via `exceljs`). Must be upgraded & regression-tested prior to public production deployment.
- **TS-001**: **Pre-Existing Optional DTO Errors in `auth.service.ts`**
  - **Severity**: Medium
  - **Status**: `RESOLVED` (Fixed `auth.service.ts`; full backend `npx tsc --noEmit` passes with 0 errors and all `21/21` Jest suites execute cleanly).
- **MOD-001**: **Ideas Backlog & Calendar Routes**
  - **Severity**: Informational
  - **Status**: `RESOLVED`
  - **Details**: Added `WorkspaceIdea` model, `/workspaces/:workspaceId/ideas` endpoints, `/ideas` UI with `"Convert to Task"` wired into `AdvancedAddTaskModal` (`IdeaDraftContext` / `sourceModule: 'IDEA'`), and `/calendar` workspace schedule view.
- **DEP-001**: **Platform Super Admin Module Integration Dependency (Prompt Section 21 / Part 2 Section 16)**
  - **Severity**: Informational (Architectural Dependency)
  - **Status**: `DOCUMENTED` (`NOT_IMPLEMENTED` by design)
  - **Details**: `backend/src/modules/` currently contains tenant-level workspace/organization roles (`OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `PROJECT_COLLABORATOR`, `GUEST`, `EXTERNAL_CLIENT`) and does not include a global Platform Super Admin module. No speculative platform portal was created in Parts 1–2; left as an explicit integration dependency.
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
- **IDEA-003** (`OPEN`): `main` at `5d4f2b5` still holds an unfinished copy of the Ideas migration and schema (from `8a74f3e`). The finished work is on `feature/ideas-innovation-module`; do not deploy `main` until that branch is merged.
- **IDEA-004** (`OPEN`): Ideas code is Prettier-formatted but keeps `any` in places (ESLint `no-explicit-any`), as do older modules.
- **QA-002** (`OPEN`): `multi-login-http` "lists devices..." failed once in a full serial run and passed on every rerun.
