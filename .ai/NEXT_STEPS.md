# Prioritized Next Steps Queue

### Next (Ideas):
1. Sign in on port 3000 and check Ideas with real workspace data.
2. Merge `feature/ideas-innovation-module` into `main`.
3. Owner: decide on an AI provider before AI assistance is built.

### Next (Team access):
1. Owner: review People > Team access and add each person to their projects.

### Before deployment:
1. Remove `DEFAULT_TEST_OTP` and `PLATFORM_ADMIN_MFA_OPTIONAL`; configure IntellixAPI.

### Next (SaaS Platform):
1. ~~Apply `20261130180000_saas_platform` to the development database and restart port 4000~~ (done 2026-11-30).
2. Owner: `npm run platform:grant-owner`, turn on two-factor, set prices, publish plans, fill tax and seller details.
3. Owner: configure Razorpay or Stripe (sandbox first), webhook URL, `INTELLIX_ANNOUNCEMENT_TEMPLATE`.
4. Publish approved privacy policy and terms; link them in Platform Settings.

## Current Phase: Part 08B Complete — Ready for Production DB/Infra Validation & Future Mobile Phase

### Next (People & Accounts):
1. ~~Restart the backend on port 4000 with the new build~~ (done 2026-11-30).
2. Provide IntellixAPI templates and email credentials, then verify one real activation on each channel.
3. Consider an avatar upload endpoint (PEOPLE-003).

### Next (Authentication):
1. ~~Baseline migration and PostgreSQL verification~~ (done 2026-11-30).
2. Configure email, then optionally Google and the WhatsApp alert template (`docs/security/MULTI_LOGIN_AUTHENTICATION.md`).
3. Decide on Argon2id and passkey dependencies (DEC-031, DEC-032).

### Completed (Latest):
- **Part 08B — Implement Advanced Task Scheduling, Recurrence, WhatsApp Reminders, Location Verification, Completion Proof & Dependencies**:
  - Delivered schema & SQL migration (`20261129230000_part08b_scheduling_recurrence_reminders_location_proof_dependencies`), fixed `ProofAttachmentItemDto` & `CustomFieldFilterItemDto` nested ValidationPipe serialization, `TaskRelationsService.checkDependencyCycle` unseeded DevStore mode, `TasksService.generateTaskKey` DevStore support & dependency type/lag persistence, `TaskCompletionEngineService` exclusion of non-blocking `RELATED_TO`/`RELATES_TO` links from blockers, `TaskRemindersService.cancelTaskReminders` DevStore early return & `resolveReminderConfigSafe` fallback, `ApprovalsService` safe Promise wrapping, and structured `HttpExceptionFilter`/`client.ts` completion-gate error forwarding (`code`, `blockers`, `actionRequired`, `canSubmitForApproval`, `requiresApprovalFlow`, `missingTypes`).
  - Built accessible `<dialog>` `NativeModalDialog.tsx`, `LocationPinPickerMap.tsx`, `LocationVerificationModal.tsx`, `VoiceNoteRecorder.tsx`, `TaskProofModal.tsx`, `TaskCompletionGateModal.tsx`, `useTaskCompletionAction.tsx`, and `scheduling-helpers.ts`, upgraded `task-creation-adapters.ts`, `AdvancedAddTaskModal.tsx`, `TaskDetailDrawer.tsx`, and `/checklists`, and wired `useTaskCompletionAction` + `Until Done`/`Carried +Nd` indicators across all 14 completion callers (`TaskTableView`, `TaskKanbanView`, `TaskMoreActionsMenu`, `WorkspaceTasksHub`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/projects/[projectId]`, `DashboardRoleViews`, `SmartActionCenterWidget`, `CustomizableDashboardCanvas`).
  - Verified across Backend (`typecheck` `0`, `33/33` unit/integration suites `224/224` PASS incl. `part08b-scheduling-recurrence-proof-location-gates.spec.ts`, `4/5` E2E suites `19/20` PASS incl. `part08a-http.e2e-spec.ts` & `part08b-http.e2e-spec.ts`, `nest build` `0`, OpenAPI exported), Web Frontend (`typecheck` `0`, `19/19` unit suites `69/69` PASS incl. `part08b-tasks-ui.test.ts`, isolated `next build` `47/47`), rebuilt API daemon on port `4000` (`/api/v1/health` `200`), and `10/10` live routes `HTTP 200`.
- **Part 08A — Upgrade Existing Task Management, Task Views, Filtering & Editing System**:
  - Delivered schema & SQL migration (`20261129210000_part08a_task_editing_checklists_views_filters`), 12 extended `DevFallbackStore` Maps, non-destructive task/checklist/subtask editing (`PATCH/PUT /tasks/:taskId`, `expectedVersion` `409` OCC, `ChecklistsService` material-edit approval invalidation, reorder, duplicate, archive/restore, RBAC separation), `ApprovalsService` checklist/proof/clientApproval completion gate check, `TaskRemindersService` `SPECIFIC_TIME` w/o `dueDate` fix, `POST /tasks/query` (scopes `ALL`/`MINE`/`DEPT`, 12 status chips w/ live facet counts, 19 filters, 8 sorts, `groupBy`, `Personal` isolation), `POST /tasks/bulk` partial error reporting, and Saved Views + `UserTaskTablePreference` persistence.
  - Built shared Create/Edit `AdvancedAddTaskModal`, upgraded inline `TaskDetailDrawer`, `TaskMoreActionsMenu`, `TaskTableView`, `TaskKanbanView`, `TaskCalendarView`, `TaskAdvancedFilterDrawer`, `BulkActionToolbar`, `SavedViewsModal`, and unified `WorkspaceTasksHub` powering `/tasks` and `/my-tasks` with live sync across `Sidebar`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/checklists`, `/calendar`, and `/projects/[projectId]`.
  - Verified across Backend (`tsc` `0`, `25/25` unit `187/187`, `7/7` integration `31/31`, `3/3` auth/security/Part 08A HTTP E2E `15/15` + full `test:e2e` `17/18`, `nest build` `0`, OpenAPI exported), Web Frontend (`typecheck` `0`, `18/18` unit `66/66`, `next build` `47/47`), rebuilt API daemon on port `4000`, and `10/10` live routes `HTTP 200`.
- **Part 3 of 3 — Advanced Customizable Dashboards, Intelligent Action Center, Global Filters, Real-Time Synchronization, Enterprise Scalability & Comprehensive QA**:
  - Delivered additive schema & SQL migration (`20261129180000_part3_widget_engine_layouts_filters_action_center` w/ rollback SQL), `PART3_WIDGET_REGISTRY` (`37` widgets), Custom Role dynamic layouts, `DashboardLayoutService` w/ optimistic concurrency (`409`), `SmartActionCenterService` w/ non-dismissible critical items, 12-preset timezone Global Filter Engine w/ `403 FILTER_SCOPE_FORBIDDEN` enforcement, native DnD + keyboard `CustomizableDashboardCanvas`, `RealtimeGateway` room revocation + `eventId` LRU dedup, `AuthorizationService.secCtxCache` + fail-closed cross-tenant guard, and `DashboardTelemetryService`.
  - Verified across Backend (`24/24` unit `180/180`, `7/7` integration `31/31`, `2/2` E2E security `14/14`, `tsc` 0, `nest build` 0, OpenAPI export) and Web Frontend (`typecheck` 0, `17/17` unit `64/64`, `next build` `47/47`), plus live HTTP E2E Workflows A–G, `120`-request concurrency benchmark (`0` errors, `10.94ms` avg / `14.62ms` P95 warm), and `11/11` web routes `HTTP 200`.
- **Part 2 of 3 — Enterprise-Grade Role-Based Dashboards, Dedicated Client Portal, Business Intelligence & Personalized Workspace Experience**:
  - Delivered centralized `DashboardStatisticsService` + pure `dashboard-metrics.helper.ts`, Part 3-ready `DASHBOARD_WIDGET_CATALOG` + layout descriptors, reusable widget/chart/quick-action UI system (`DashboardWidgetShell.tsx`, `DashboardCharts.tsx`, `DashboardQuickActions.tsx`, `DashboardRoleViews.tsx`), full `/dashboard` integration with `TaskDetailDrawer` drilldowns & real-time updates, HR timezone & `DevFallbackStore` resilience + `/attendance` dashboard upgrade, `/client-portal` multi-business/task-attachment/notification upgrades, `preferredDashboard: null` reset fix, OpenAPI export, `23/23` backend unit suites (`168/168`), `7/7` integration suites (`31/31`), `16/16` frontend unit suites (`60/60`), `47/47` Next.js production routes, and `PART2_LIVE_E2E_ALL_PASSED`.
- **Part 1 of 3 — Enterprise Role-Based Dashboard Architecture, Authorization, Dynamic Navigation & Multi-Workspace Foundation**:
  - Delivered schema/migration (`20261129150000_part1_context_dashboard_navigation_foundation`), centralized `UserWorkspaceSecurityContext` (`AuthorizationService.resolveUserSecurityContext`), `permissionRevision` real-time `'permissions.changed'` invalidation, `DASHBOARD_REGISTRY` (10 perspectives) with server-verified preference persistence & `/dashboard?view=...` fallback, centralized `NAVIGATION_REGISTRY` (`navigation-fallback.ts` / `navigation-registry.ts`), `DashboardViewSwitcher`, deep-link login redirects, collapsible `Sidebar` / `MobileNav` parity, OpenAPI update, and `PART1_LIVE_E2E_ALL_PASSED`.

### Remaining Production Validation & Blocked Modules:
1. **Production Database, Cache & Infrastructure Validation (`PHASE 10 / 11`)**:
   - Provision PostgreSQL 16+ & Redis 7.2+, run `cd backend && npx prisma migrate deploy` (applies migrations through `20261129230000_part08b_scheduling_recurrence_reminders_location_proof_dependencies`), execute `EXPLAIN ANALYZE` on high-volume workspace queries, and run sustained multi-tenant soak tests across live DB/Redis instances.
   - Address pre-existing `npm audit --omit=dev` advisories (`next` major security patch in `web-frontend`, `@nestjs/*`/`multer`/`lodash`/`js-yaml` in `backend`) prior to public production cutover.
   - Configure production payment gateway, live IntellixAPI templates/tokens, and SMTP credentials; integrate Platform Super Admin (`DEP-001`) & Biometric Hardware Backend (`DEP-002`) when supplied.
2. **Mobile Application Development (`PHASE 9`)**:
   - Strictly `BLOCKED` pending delivery of official Mobile Master Prompt per `AGENTS.md`.
- **Advanced Project Management, Project Teams, Departments, Task Assignment Controls & Client Portal**:
  - Streamlined project creation modal with automatic redirect to `/projects/[projectId]`, plus `/projects` quick filters (`Favorites`, `Recent`, `Client Projects`, `Internal Only`).
  - Upgraded `/projects/[projectId]` header & 8 core tabs (`Overview`, `Tasks`, `People` [`Team` | `Clients`], `Comments`, `Files`, `Milestones`, `Activity`, `Settings`).
  - Dual Automatic/Manual progress mode (excluding cancelled and approval-pending tasks), `DYNAMIC` vs `SELECTED_ONLY` department membership syncing, and strict server-side `taskAssignmentPolicy` enforcement.
  - External Client separation (`Client`, `ClientContact`, `ProjectClient`, `ClientInvitation`, `ClientApproval`), `/clients` directory, `/invitations/client/accept` OTP onboarding, and isolated `/client-portal` workspace.
  - Verified across 12 backend Jest suites (`82/82` PASS, 0 `tsc` errors), 8 frontend unit suites (`33/33` PASS, 0 `tsc` errors), Next.js production build (`35/35` routes), and updated `contracts/api/openapi.json`.
- **Advanced Approvals & Workflow Management**:
  - Full-stack multi-module approval engine & `/approvals` workspace verified.
- **Part 23 — Advanced Task Settings & Centralized Workspace Configuration Engine**:
  - Centralized 7-tab `/settings/tasks`, `/checklists`, hierarchical resolver (`TaskConfigurationService`), responsible-only Intellix reminders, prioritized `TaskApprovalRule` & `TaskTimeTrackingRule` engines, 4-tier deduplicated `WorkloadService`, timezone-aware due times & 12 predefined filters, and 23 Custom Field types with formula evaluator & client privacy controls implemented and verified.
- **Unified Add Task System & Relationship Bug Fixes**:
  - Repaired DTO validators (`IsEntityId`, `@Allow()` on JSON/object fields), department envelope unwrapping, `ProjectsService.listProjects` OR/leak bugs, active/internal assignee filtering, `TaskDepartment`/`TaskWatcher` foreign keys, shared `DevFallbackStore`, and hardcoded mock removal across `DepartmentModals`, `departments/page.tsx`, and `departments/[departmentId]/page.tsx`.
  - Delivered `GET /workspaces/:id/tasks/create-context`, `POST /workspaces/:id/tasks/unified` (`COLLABORATIVE`/`INDIVIDUAL`, `assignToDepartmentMembers`), drafts, templates, completion proof, and project-move conflict resolution, wired through `AdvancedAddTaskModal` across all workspace entrypoints.
- **Advanced Reports & Analytics Module**:
  - Implemented database schema/migration (`20261128120000_advanced_reports_analytics`), server-authoritative `ReportQueryEngineService`, `ReportsService`, `ReportsController`, sanitized CSV/XLSX & pure-TS multi-page PDF 1.4 exports (`report-export.helper.ts`), Daily/Weekly/Monthly schedules (`IN_APP`, `EMAIL`, `WHATSAPP` via `INTELLIX_REPORT_TEMPLATE`), `/reports` 8-tab Studio with interactive SVG charts, Report Builder/Share/Schedule modals, Dashboard Quick Action link, and strict separation from Attendance → HR Reports (`/attendance/reports`).
- **Advanced Multi-Workspace Management, Private Personal Workspace & Unified Invitation System**:
  - Implemented Prisma migration `20261129120000_multi_workspace_personal_unified_invitations`, owner-isolated `PERSONAL` workspaces, temporary `GUEST` auto-expiry & conversion, per-member `moduleAccess`, `PROJECT_COLLABORATOR` role, clean `duplicateWorkspace`, module disable impact warnings, `/ideas` (with Convert-to-Task), `/calendar`, tab-isolated `WorkspaceContext` with abortable switching, unified `<InviteMemberModal>` across all 7 workspace/task/project/dept/client/employee triggers, Account Center w/ Global My Work, `/workspaces`, `/people`, `MemberDetailDrawer`, and `/settings` (`Branding`, `Modules`, `Integrations`, `Billing & Wallet`). Verified across `21/21` backend Jest suites (`144/144`), backend `tsc` (0 errors), `14/14` frontend suites (`55/55`), and `47/47` Next.js production routes.

- **Part 1 of 3 — Enterprise Role-Based Dashboard Architecture, Authorization, Dynamic Navigation & Multi-Workspace Foundation**:
  - Delivered schema/migration (`20261129150000_part1_context_dashboard_navigation_foundation`), centralized `UserWorkspaceSecurityContext` (`AuthorizationService.resolveUserSecurityContext`), `permissionRevision` real-time `'permissions.changed'` invalidation, `DASHBOARD_REGISTRY` (10 perspectives) with server-verified preference persistence & `/dashboard?view=...` fallback, centralized `NAVIGATION_REGISTRY` (`navigation-fallback.ts` / `navigation-registry.ts`), `DashboardViewSwitcher`, deep-link login redirects, collapsible `Sidebar` / `MobileNav` parity, OpenAPI update, `22/22` backend unit suites (`158/158`), `7/7` integration suites (`31/31`), `15/15` frontend suites (`58/58`), `47/47` Next.js production routes, and live `PART1_LIVE_E2E_ALL_PASSED`.

### Completed (Latest):
- **Part 2 of 3 — Enterprise-Grade Role-Based Dashboards, Dedicated Client Portal, Business Intelligence & Personalized Workspace Experience**:
  - Delivered centralized `DashboardStatisticsService` + pure `dashboard-metrics.helper.ts`, Part 3-ready `DASHBOARD_WIDGET_CATALOG` + layout descriptors, reusable widget/chart/quick-action UI system (`DashboardWidgetShell.tsx`, `DashboardCharts.tsx`, `DashboardQuickActions.tsx`, `DashboardRoleViews.tsx`), full `/dashboard` integration with `TaskDetailDrawer` drilldowns & real-time updates, HR timezone & `DevFallbackStore` resilience + `/attendance` dashboard upgrade, `/client-portal` multi-business/task-attachment/notification upgrades, `preferredDashboard: null` reset fix, OpenAPI export, `23/23` backend unit suites (`168/168`), `7/7` integration suites (`31/31`), `16/16` frontend unit suites (`60/60`), `47/47` Next.js production routes, and `PART2_LIVE_E2E_ALL_PASSED`.
- **Part 1 of 3 — Enterprise Role-Based Dashboard Architecture, Authorization, Dynamic Navigation & Multi-Workspace Foundation**:
  - Delivered schema/migration (`20261129150000_part1_context_dashboard_navigation_foundation`), centralized `UserWorkspaceSecurityContext` (`AuthorizationService.resolveUserSecurityContext`), `permissionRevision` real-time `'permissions.changed'` invalidation, `DASHBOARD_REGISTRY` (10 perspectives) with server-verified preference persistence & `/dashboard?view=...` fallback, centralized `NAVIGATION_REGISTRY` (`navigation-fallback.ts` / `navigation-registry.ts`), `DashboardViewSwitcher`, deep-link login redirects, collapsible `Sidebar` / `MobileNav` parity, OpenAPI update, and `PART1_LIVE_E2E_ALL_PASSED`.

### Ready for Next Implementation:
1. **Part 3 of 3 — Dashboard Customization, Drag-and-Drop Widget Layout, Global Filters & Full Real-Time Sync** *(Awaiting explicit Part 3 Master Prompt from user)*.
2. **Database Migration Apply & Payment/Messaging Provider Setup (Environment Setup)**:
   - Run `cd backend && npx prisma migrate deploy` once PostgreSQL daemon is started on host (applies all pending migrations through `20261129150000_part1_context_dashboard_navigation_foundation`).
   - Connect production payment gateway & live IntellixAPI / SMTP credentials when ready for automated billing and external messaging.
3. **Mobile Application Development (Phase 9)**:
   - Blocked pending delivery of Mobile Master Prompt per `AGENTS.md`.
