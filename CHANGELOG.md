# Project Changelog & Architectural Mutation Record

## [Unreleased] — Super Admin Billing Console (2026-12-19)

Uncommitted. DEC-498. Doc `docs/billing/unified-commerce/11_BILLING_CONSOLE.md`.

### Added
- One "Billing Console" admin menu group with a section bar; all existing billing URLs unchanged.
- Billing overview with defined metrics (`GET /platform/billing/overview`); Reconciliation & audit page (shortfall queue + retry, wallet ledger check, migration/validation runs, run validation).
- Workspace drawer tab "Plan, modules & wallet" (`GET /platform/billing/workspaces/:id/commerce`) with step-up, reason-required, idempotent quick actions (`POST …/intents`, `POST …/engine`).
- Tests: `billing-console-postgres.e2e-spec.ts` (5), web `billing-console.test.ts` (4), resolver unit case.

### Fixed
- Revenue analytics counted wallet top-ups as revenue and missed wallet-paid purchases.
- An unpaid module trial that ended lifted its member cap under the unified resolver.

## [Unreleased] — Unified Checkout: wallet and split payments, coupon reservation, three-tab billing (2026-12-19)

Uncommitted. Migration `20270209000000_unified_checkout` (additive). DEC-497. Docs 09 and 10 in `docs/billing/unified-commerce/`.

### Added
- `CheckoutService` (server wallet contribution, quote expiry/versions, `QUOTE_CHANGED`); `provider: WALLET`, `useWallet`, `expectedTotalMinor`, `expectedSubscriptionVersion` on plan, seat, module, allowance and renewal checkout.
- Wallet-only orders in one transaction; split orders with order reservations, release on fail/cancel/expire, `RECONCILIATION_REQUIRED` on late success without funds; `GET /platform/billing/reconciliation`, `POST /platform/billing/orders/:id/retry-fulfilment`.
- `test/e2e/unified-checkout-postgres.e2e-spec.ts` (20 PostgreSQL tests, synthetic gateway).
- Web: three primary billing tabs, wallet option in checkout, wallet summary (total, reserved, available for usage/purchases), wallet part and reconciliation state on orders.

### Fixed
- Coupons could be used past their limit by concurrent checkouts (exhausted coupons were honoured); now reserved at order creation.
- Usage holds could take cash reserved for an order; bucket-aware reservation accounting.
- Wallet tab claimed promotional credit is spent first for everything and showed a removed Automation Studio scope.

### Changed
- Part 6 suspended-workspace unit test now asserts DEC-496 (owner keeps billing access only).

## [Unreleased] — Unified Commerce Phase 01: composition, entitlement resolver, wallet ledger engine, exact AI settlement (2026-12-19)

Uncommitted, not deployed. New migration `20270208000000_unified_commerce_foundation` (additive). Docs: `docs/billing/unified-commerce/`. DEC-491..496.

### Added
- Per-workspace `entitlement_engine` (LEGACY/UNIFIED), `base_plan_terms`, item provenance and own validity (`source`, `anchor`, `starts_at`, `ends_at`, `removal_at`), `commerce_mutations`, append-only `entitlement_grant_events`, `commerce_migration_runs`/`_exceptions`, `wallet_spend_delegations`, wallet ledger metadata columns, `billing_modules.price_configured`.
- `saas/commerce/`: entitlement resolver, delta-intent `SubscriptionCompositionService`, `CommerceMigrationService` (backfill/validate/switch/rollback), money, wallet bucket policy and catalog contract; `core/unified-entitlements.service.ts`, `core/wallet-ledger.engine.ts`; `npm run commerce:migrate`.
- Tests: `test/unit/unified-commerce.spec.ts` (23), `test/e2e/unified-commerce-postgres.e2e-spec.ts` (29, real PostgreSQL incl. 13 concurrency races).

### Changed
- UNIFIED workspaces: plan changes keep modules; module purchases keep the base plan; admin complimentary module grants become per-module grants.
- Module catalog for purchase requires a deliberately configured price; publishing at 0 allowed only when configured.

### Fixed
- AI usage invoices: exact BigInt settlement replaces float8 + `Math.ceil` (could add one paisa/cent).
- Owner of a platform-suspended workspace can again view and pay billing (only those permissions); `saas-platform` E2E 57/57 (was 48/57).

## [Unreleased] — Modular Billing Preservation, Coupon Modules & Super Admin User Controls (2026-12-19)

Uncommitted backend + Web frontend fixes (no DB migration).

### Fixed
- **Modular Subscription Overwrite Bug (`modular-billing.service.ts`, `modular-subscription.service.ts`, `ModularBilling.tsx`)**: Included `COMPLIMENTARY` + valid `currentPeriodEnd` in `running()` (`CHANGE` mode), preserved live items on open-ended `ACTIVE`/`COMPLIMENTARY` `NEW` checkouts, transitioned paid `COMPLIMENTARY` `CHANGE` fulfillments to `ACTIVE` without losing `currentPeriodEnd`, deferred `SCHEDULED_REMOVAL` blocks when quoting additional modules, and synced `picked`/`cycle` state in Web `Marketplace` with explicit warnings for unchecked items in non-locked states.
- **Zero-Total Checkout (`billing.service.ts`)**: Allowed `MODULAR` and `ALLOWANCE` checkouts alongside `SUBSCRIPTION` when `intent.totalMinor === 0`.
- **Coupon `moduleCodes` Persistence (`platform.dto.ts`, `commerce.service.ts`, `commerce.tsx`)**: Added `moduleCodes` validation, storage, listing, and Web `CouponEditor` module checkboxes.
- **Active Paid Plan Assignment & `periodEnd` (`commerce.service.ts`, `workspace-drawer.tsx`)**: Fixed `periodEnd` calculation on `ACTIVE` plan assignments and added `AssignPlanDto.bypassPayment` so Super Admin can assign any plan directly as `ACTIVE` while preserving the `400 PAYMENT_REQUIRED` default when `bypassPayment` is omitted.

### Added
- **Super Admin User Wallet Credit & Plan Assignment (`directory.service.ts`, `commerce.service.ts`, `platform.controller.ts`, `accounts.tsx`, `commerce.tsx`, `workspace-drawer.tsx`)**: Added `POST /platform/users/:id/wallet/adjust` and `POST /platform/users/:id/subscription/assign`, enriched `GET /platform/users/:id` memberships with `subscription` + `walletBalanceMinor` + `wallets`, added header `Credit / Adjust wallet` workspace lookup button in `WalletsPage`, and wired shared `WalletAdjust` / `AssignPlan` controls directly into `UserDrawer` (with workspace creation fallback).
- **Tests**: Added `backend/test/unit/billing-preservation.spec.ts` (`6` unit tests) and `module preservation, zero-total checkout and user billing controls` E2E specs (`3` PG16 tests) plus 5-module seed alignment in `backend/test/e2e/modular-billing.e2e-spec.ts`.

## [Unreleased] — Android EAS APK Build (Production Backend) (2026-12-19)

Uncommitted mobile Android Gradle/config updates for EAS Build (`85b656c3-a61d-42d3-9125-7ff73991f73f`).

### Fixed & Changed
- **EAS Release Signing Compatibility (`mobile-frontend/android/app/build.gradle`)**: Recognized EAS Build's injected `eas-build-inject-android-credentials.gradle` and `credentials.json` alongside `MYAPP_UPLOAD_*` / `ANDROID_KEYSTORE_*` in `buildTypes.release`, preserving fail-closed local release validation and zero debug-keystore fallback.
- **Android SQLCipher Build Flag (`mobile-frontend/android/gradle.properties`)**: Enabled `expo.sqlite.useSQLCipher=true` directly in committed Gradle properties so `expo-sqlite` compiles with SQLCipher under EAS `Workflow.GENERIC`.

## [Unreleased] — Master Prompt 03 Stage 03: Records on Tasks, Task Material Requirements, Service Kits (2026-12-19)

Uncommitted. Migration `20270207000000_task_resources` (additive). Spec and tests: `docs/product/connected-operations/03_STAGE03_TASK_RESOURCES.md`.

### Added
- **Records on tasks** (`resources/task-links/*`, `TaskRecordLinksController`): link customers, sites, equipment and other records to tasks (primary + related, role), execution snapshot, soft unlink, record timeline of tasks the reader may open. Feature `records_task_links`, permission `records.task_links.manage`.
- **Task material requirements** (`inventory/requirements/task-requirements.service.ts`): revisioned planning lines with fulfilled floor, progress from material requests, availability, readiness, cost estimates for cost readers, draft request for the unrequested remainder. Feature `inventory_task_requirements`, permissions `inventory.requirements.read/manage`.
- **Service kits** (`inventory/requirements/service-recipes.service.ts`): versioned, immutable (DB trigger) kits of materials/tools; apply to a task with merge-by-item and multiplier. Permission `inventory.recipes.manage`.
- **Web**: task drawer Resources panel, record "Work on this record" card, `/inventory/kits` page; route guard and nav tab.
- **Tests**: `backend/test/e2e/task-resources-postgres.e2e-spec.ts` (11 tests, real PostgreSQL, races included).

### Changed
- Mobile `permissionKeys.generated.ts` regenerated (372 keys).

## [Unreleased] — Part 10: Missing & Disconnected Web Features (2026-12-18)

Uncommitted; preserves Parts 1–8, Mobile Parts 1–16, Master Prompts 01–05, and `AGENTS.md` §1.4 OTP vendor block.

### Added
- **Inventory Stock Operations & Scan Deep-Links (`inventory-ops.api.ts`, `components/inventory/stock/*`, `app/inventory/stock/page.tsx`, `app/inventory/scan/page.tsx`)**: Added `/inventory/stock` 7-tab operations workbench (overview/location availability with physical/reserved/available/restricted/in-transit quantities, opening/receipt/issue/adjustment/wastage/condition-change/return/reversal postings, inter-location transfers, reservations, ledger, valuation, point-in-time history, cycle-count reconciliation), payload-scoped `StockCommandKeyManager` idempotency, UOM decimal validation, and scan deep-links.
- **Project Folder Management (`lib/projects/folder-tree.ts`, `lib/api/folders.api.ts`, `components/projects/ProjectFoldersPanel.tsx`, `app/projects/[projectId]/page.tsx`)**: Added nested folders (`MAX_FOLDER_DEPTH = 5`), breadcrumbs, folder/task-list create/edit/archive/restore/move, safe drag handles & Move dialogs with cycle/depth/cross-project guards, and task filtering by folder/list.
- **AI Workspace Ask, Proof Summary & Expense Extraction (`ai-workspace.api.ts`, `WorkspaceAiAssistantDrawer.tsx`, `ProofAiSummarySection.tsx`, `ExpenseReceiptAiPanel.tsx`)**: Connected `POST /workspaces/:id/ai/ask` in `Header` / `CommandPalette`, `POST /tasks/:taskId/proofs/ai-summary` in `TaskProofModal` / `ReviewPanel`, and `POST /hrms/payroll/expenses/ai-extract` (+ `/ai/extract` wrapper) across `hrms/payroll/expenses`, `hrms/me`, and `MyWorkplacePayBenefitsPanel` with advisory notices, image validation, and explicit confirmation gates.
- **Organizations & Teams Management (`/organizations`, `/teams`, `organizations.api.ts`, `teams.api.ts`, `OrganizationDialogs.tsx`, `TeamDialogs.tsx`, `TeamDetailDrawer.tsx`)**: Implemented admin-gated `/organizations` portal (settings, archive/restore, ownership transfer, leave, workspaces, member roles/suspend/reactivate/remove, lifecycle reconciliation) and `/teams` portal (cross-functional teams distinct from departments/projects, member roles, `scope-policy` matrix, legacy migration backfill/rollback), integrated into `WorkspaceSwitcher`, `CommandPalette`, `Header`, and synced backend/Web nav registries.
- **Test Coverage (`web-frontend/tests/unit/part10-missing-features.test.ts`)**: Added `15` integration/unit tests across all Part 10 domains.

### Changed & Hardened
- **Web Push Subscriptions (`notifications.api.ts`, `webPush.ts`, `NotificationPreferencesTab.tsx`)**: Wired `/push/subscriptions` (`POST/GET/DELETE`) registration and cleanup with non-reprompting after denial and expired/stale subscription reconciliation while preserving Mobile FCM, SMTP, and WhatsApp channels.
- **Data Retention UI & Route Access (`app/settings/data-retention/page.tsx`, `route-access.ts`, `client.ts`)**: Added `/settings/data-retention` route rule, explicit `ATTENDANCE_AND_TASK_CORE_CSVS` non-DR backup disclosure & excluded categories, `BUILDING` auto-polling, `manifest.json` badge, `setPeriods` retention override editor (`12–120` months), and removed `15` redundant inner `<RouteAccessGate>` wrappers under `<AppShell>` layouts.

## [Unreleased] — Mobile Parts 15 & 16: Integrations & Inventory (2026-12-18)

### Added
- Mobile Integrations hub: catalog, connections with server health, connection test, pause/resume, disconnect with consequences, job history, activity log, MCP tool-call approvals, personal Google Calendar connect and resync.
- Mobile Stock: dashboard, stock list, item stock by location, movements ledger, and receive / issue / adjust posted with idempotency keys.
### Fixed
- Feature parity registry no longer claims a webhook integration; missing inventory capabilities are listed as planned.


## [Unreleased] — Mobile Parts 13 & 14: AI & Notifications (2026-12-18)

### Added
- Mobile "Ask about my work": AI answers from read-only lookups of your own data, with stop, edit, ask again, share, voice input and on-device history (per account and workspace, 30 days, cleared on sign-out).
- Mobile writing assistant: the server's eight rewrite styles, language chips, original-vs-result review.
- Mobile notification Delivery center (filters, pagination, detail, permitted retry, unknown-outcome decision) and Notification analytics (7/30/90 days, errors, send time, sender split, wallet reconciliation).
### Fixed
- Mobile AI usage & credits (AI Assistant and Billing) showed "—" because the app read fields the server never sends; it now reads the real response.
- Feature parity registry: honest rows for Ask, AI receipt extraction (not available), delivery center, analytics and Web-only notification configuration.


## [Unreleased] — Mobile Parts 11 & 12: Approvals & Automations (2026-12-18)

### Added
- Mobile approval reports (summary, overdue, pending, approvers, turnaround, departments, rework, escalations).
- Mobile Automations: plan usage, rules, recent runs, switch on / pause.
### Fixed
- Feature registry no longer describes the removed canvas automation builder.

## [Unreleased] — Part 8: Backend Reliability, Distributed Concurrency & Data Integrity (2026-12-18)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed. No schema migration required for Part 8.

### Fixed & Changed
- **Distributed Worker Claims & Lease Ownership (`worker-lease.util.ts`, `outbox.service.ts`, `task-reminders.service.ts`, `notification-escalation.service.ts`, `task-evidence-retention.service.ts`, `data-retention.service.ts`, `data-retention.controller.ts`)**: Replaced process-local locks and unlocked selection with PostgreSQL `FOR UPDATE SKIP LOCKED` CTE claims, owner+executionId CAS `system_settings` leases (`acquireSystemLease`/`releaseSystemLease`), stale `PROCESSING` recovery, multi-pass progress without batch starvation, fail-closed DB claim handling (removed fake `.catch(() => ({ count: 1 }))` claims), `PROCESSING`-inclusive cancellation/resolution, same-level escalation retry before terminal `'FAILED'`, keyset cursor progression for evidence retention, and accurate `ON_DEMAND` CSV-only export descriptions (`ATTENDANCE_AND_TASK_CORE_CSVS`).
- **Recurring Tasks, Task Update & Checklist Atomicity (`tasks.service.ts`, `labels.service.ts`, `task-relations.service.ts`, `checklists.service.ts`)**: Made `generateNextRecurrenceOccurrence()` (task, checklist reset clone, rule advance, outbox) atomic in one `$transaction`; removed swallowed recurrence/helper errors; unified `updateTask()` PG path into one `$transaction` (move, scalars, labels, watchers, checklists, subtasks, dependencies, recurrence, `clientApproval`, series propagation, `completeInTransaction`, `refreshSignOff`, transactional `emitTaskEvent`); locked checklist/item writes with `FOR UPDATE`; aligned Prisma `assertNoBlockingOpenChecklists` with mandatory proof validation; processed `proofSubmission` updates on completed checklist items.
- **Notification Delivery, Central Wallet, Digest & Pagination (`notification-delivery.service.ts`, `notification-provider.service.ts`, `notification-engine.service.ts`, `notification-template.service.ts`, `notifications.service.ts`)**: Captured `prev_status` in SQL `FOR UPDATE SKIP LOCKED` claim CTE (`PROCESSING` `EMAIL`/`WHATSAPP` -> `UNKNOWN_OUTCOME`), reconciled pre-existing `WalletHold` records in `authorizeOfficial()`, classified transient vs terminal provider failures, fixed `bulkRetryFailed` (`retryCount` preserved, `maxRetries` bumped, `holdReference: null`, blocked categories skipped), added distributed deadline sweep lease + per-digest advisory-locked `appendDigestScheduleItem()`, derived WhatsApp fallback `bodyParams` from template/descriptor variables when empty `[]`, and paginated/counted authorized notifications across cursor batches beyond 500 records.
- **Automation Runtime, Time Tracking, Approvals, Backups, Redis Throttling & Super Admin Monitoring (`automation-runtime.service.ts`, `time-tracking.service.ts`, `approval-actions.service.ts`, `approval-engine.service.ts`, `backup-status.ts`, `backup-monitor.service.ts`, `redis.service.ts`, `redis-throttler.storage.ts`, `cache.module.ts`, `app.module.ts`, `rate-limiter.service.ts`, `notification-usage.service.ts`, `operations.service.ts`)**: Enforced workspace active state and module entitlements before `enqueue()` and in `process()`, added pre-reservation dedupe + `P2002` allowance release, serialized per-user timer ops with `pg_advisory_xact_lock`, computed/validated `durationSeconds` server-side across timers & manual entries, fixed `ACTIVATE_DEPENDENTS` (`CANCELLED`/`RELATED_TO`/`RELATES_TO`), preserved non-`TASK` `entityType` in `seat()` and refreshed pending client sign-off on `closeStage()`, serialized `mutateBackupStatus` via `pg_advisory_xact_lock`/CAS and flagged missing restore drill >35 days (`firstBackupAt`), wired shared `RedisThrottlerStorage` with bounded fallback + atomic Lua `incrementWindow()`, and exposed worker telemetry/stale claims/safe recovery in `OperationsService`.

### Added & Verified
- Fixed `whatsapp-drafting-postgres.e2e-spec.ts` `gate.created` TX spy contract (`36/36` PASS) and added `backend/test/e2e/part8-reliability-concurrency-postgres.e2e-spec.ts` (`14/14` PASS on PG16).
- Verified post-final production edit: `npx prisma validate`, `npx tsc -p tsconfig.build.json --noEmit` (`0`), `npm run build` (`BUILD_OK`), `35/35` unit suites (`535/535` PASS), and `10` PG16 E2E suites (`146/146` PASS); `saas-platform.e2e-spec.ts` `48/57` PASS (`dashboard, audit, and operations` pass; `9` failures trace to pre-existing `authorization.service.ts:1046` suspension behavior outside Part 8 scope).

## [Unreleased] — Part 7: Intelligent User-Wise Dashboards, Custom Dashboard Builder & Smart Action Center (2026-12-18)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed. No schema migration added.

### Security & Fixed
- **Dashboard & Widget Registry Authorization (`dashboard-registry.constant.ts`, `dashboard-widget-registry.constant.ts`, `dashboards.controller.ts`)**: Replaced unregistered permission strings with canonical `PermissionKey` definitions; enabled delegated billing (`BILLING_DELEGATE_PERMISSIONS`) on `ADMIN_OVERVIEW` (`subscription_usage_card`, `manage_billing`); added attendance widgets to `HR_ATTENDANCE_OVERVIEW` while separating `HR_ADMIN`/`HR_EXECUTIVE`/`PAYROLL_MANAGER` from `REPORTING_MANAGER`/`DEPARTMENT_HEAD`; tightened biometric/command-center widget checks and added `validateDashboardRegistryPermissions()`.
- **Perspective Dataset & Filter Isolation (`dashboard-statistics.service.ts`)**: Enforced project boundaries (`resolveProjectBoundary`), permission scopes, and async filter validation (`assertFiltersWithinScope`, scoped `getAuthorizedFilterOptions`) across `OWNER`, `ADMIN`, `MANAGER` (`TEAM` isolated from `DEPARTMENT`), `DEPARTMENT_HEAD` (M2M `TaskDepartment`), `PROJECT_MANAGER` (authorized project members + `workload.read`), `MY_WORK` (`task.read`/`notifications.view`), `HR_ATTENDANCE_OVERVIEW` (`fetchHrDataset(secCtx, ...)`), `CLIENT_PORTAL` (active workspace filter), and fail-closed `GUEST_WORKSPACE`.
- **External Client & Hybrid Workspace Isolation (`user-context.service.ts`, `mobile-frontend/src/access/capabilities.ts`)**: Implemented `UserContextService.computeExternalClientOnly()`, removed hardcoded `isExternalClientOnly: false` flags in `switchWorkspace()`/`resolveDashboards()`, standardized `CLIENT`/`CLIENT_EXTERNAL`/`EXTERNAL_CLIENT` and `GUEST`/`PROJECT_COLLABORATOR` checks via `isClientMemberType`/`isScopedMemberType`, and added `excludeForClient: true` on Mobile `analytics.read`, `analytics.departments`, and `workload.read`.
- **Custom Dashboard Builder & Layout Concurrency (`dashboard.dto.ts`, `dashboards.service.ts`, `dashboard-layout.service.ts`, `smart-action-center.service.ts`)**: Validated `CreateWidgetDto.widgetType` (`8` types) and scope bindings; prevented non-owner `PRIVATE` lockouts; made `isDefault` exclusivity transactional; enforced `!task.read`/`SELECTED_PROJECTS`/M2M `TaskDepartment`/`PROJECT`/`DEPARTMENT` bounds across `LINE_CHART`, `WORKLOAD_SUMMARY`, `RECENT_ACTIVITY`, and `APPROVAL_QUEUE`; enforced atomic `expectedRevision` / `P2002` `409` concurrency and `isCustomized: false` fallback in `DashboardLayoutService`; scoped `SmartActionCenterService` tasks/`loadHrActionSources(secCtx, ...)` and rejected critical/required action dismissals server-side regardless of `categoryHint`.

### Changed
- **Web & Mobile Custom Dashboards & Ops UI (`dashboard/page.tsx`, `dashboards/page.tsx`, `DashboardQuickActions.tsx`, `DashboardFilterBar.tsx`, `CustomizableDashboardCanvas.tsx`, `ScheduleShareModals.tsx`, `dashboards.api.ts`, `mobile-frontend/src/features/dashboards/*`)**: Wired Web `/dashboards` with `queryDashboardData`, authorized scope selectors, board settings modal, `<ConfirmDialog>`, `PROJECT_COLLABORATOR` guards, all `8` widget renderers, and semantic ink tokens; added permission gating and delegated billing on `DashboardQuickActions`, strict `supportedFilters` gating on `DashboardFilterBar`, error banners/tablet `md:col-span-6`/attendance unavailability banner on `CustomizableDashboardCanvas`, `<ConfirmDialog>` + `409` reload recovery on `/dashboard`, and native support for `TASK_LIST`, `LINE_CHART`, `WORKLOAD_SUMMARY`, and `RECENT_ACTIVITY` on Mobile.

### Added
- Regression suites: `backend/test/unit/part7-dashboards-security.spec.ts`, `backend/test/e2e/part7-dashboards-postgres.e2e-spec.ts` (`2/2` PASS on PG16 under `diagnostics: false` bypassing 3 unrelated broken TS files), `web-frontend/tests/unit/part7-dashboards.test.ts`, and `mobile-frontend/tests/unit/security/part7-dashboard-access.test.tsx` (also updated `mobile-frontend/tests/unit/part9/dashboards-workload.test.ts` for native `TASK_LIST` support).

## [Unreleased] — Mobile Parts 9 & 10: HRMS & Payroll (2026-12-18)

### Fixed
- Mobile expense claims can attach a receipt (photo or PDF); previously claims above a category's receipt threshold could not be submitted from the app.
### Added
- Mobile: fill an expense claim from a receipt photo with AI (advisory; check before submitting).
- Mobile: request and withdraw your own salary advance or loan.
- Test: `tests/unit/mobile-p910-expenses-loans.test.ts`.

## [Unreleased] — Mobile Parts 7 & 8: Attendance & Location (2026-12-18)

### Added
- Mobile: managers with location history permission can open a person's journey (Today / 7 days) from Team location; views are audited by the server.
### Changed
- Mobile: journey distance is labelled "Estimated distance" / "about …", with a note on excluded low-accuracy and flagged readings and a truncation notice.
- Test: `tests/unit/mobile-p78-location-journey.test.tsx`.

## [Unreleased] — Mobile Parts 5 & 6 + Web workload confirmation (2026-12-18)

### Fixed
- Backend: organization profile no longer exposes the owner's phone number to ordinary members.
- Web: task assignee changes ask for workload confirmation instead of silently skipping it.
- Mobile: project list stated no limit while the server capped it at 100; now explicit with a notice.

### Added
- Mobile project views: Managed by me, Recently viewed, Client, Internal, On hold.
- Mobile Organization hub (members, workspaces, structure shortcuts; suspend/reactivate/remove).
- Tests: backend `mobile-p56-organization-privacy-postgres`, mobile `mobile-p56-projects-organization`, Web `workload-confirmation`.

## [Unreleased] — Mobile Parts 3 & 4: Tasks (2026-12-18)

Uncommitted; not deployed; not run on a device.

### Fixed
- Backend: concurrent generation of a recurring occurrence could create duplicates across instances; now claimed atomically before creation (released on failure).
- Backend: `POST /tasks/:id/assignees` could never confirm a CONFIRM workload warning (`overrideOverloadWarning` added); `PATCH /tasks/:id` no longer hard-codes the override when a client opts in with `false`.
- Mobile: workload confirmation is asked and honoured on create, edit and the assignee sheet.

### Added
- Mobile task views Assigned by me, Watching, Team; filters Recurring, Needs proof, Approval state.
- Mobile advisory AI summary of completion evidence for reviewers.
- Tests: backend `mobile-p34-recurrence-workload-postgres.e2e-spec.ts`; mobile `tests/unit/tasks/mobile-p34-tasks.test.tsx`.

## [Unreleased] — Part 6: Advanced RBAC, Effective Permissions & Navigation Authorization (2026-12-18)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed. No schema migration added.

### Security & Fixed
- **Role & MemberType Consistency (`member-types.ts`, `people.constants.ts`, `team-access.service.ts`, `roles.service.ts`, `workspaces.service.ts`, `invitations.service.ts`)**: Added missing `memberTypeForRole()` mappings for `OWNER`, `HR_ADMIN`/`HR_EXECUTIVE`/`PAYROLL_MANAGER` (`'EMPLOYEE'`), `REPORTING_MANAGER` (`'MANAGER'`), `CLIENT*`, and non-system custom roles (`'EMPLOYEE'`); propagated consistent `memberType` + `permissionRevision` updates across bulk role assignment, individual role updates, guest conversions, team-access diagnosis, and employee invitations (`RESTRICTED_MEMBER_TYPES`).
- **Atomic Role Cloning & Safe Cloned System Role Sync (`audit.service.ts`, `roles.service.ts`, `rbac-seed.service.ts`)**: Unified `RolesService.updateWorkspaceRole()` into one advisory-locked transaction covering clone-on-write, membership migration, complete `rolePermission` persistence, `permissionRevision` increments, and transactional audit logging (`AuditService.logEvent(..., tx)`), with cache invalidation strictly post-commit. Upgraded `RbacSeedService.seedPermissionsAndRoles()` using `rbac.system_role_baseline.v1` + skip tracking + role audit history to sync non-sensitive additions & unmodified default scopes onto cloned workspace roles idempotently while blocking silent sensitive grants and preserving customer customizations and `HIER-025` reseed stability.
- **Effective Access, Suspensions & External Client Context (`tenant-security.service.ts`, `authorization.service.ts`, `analytics.service.ts`, `user-context.service.ts`)**: Blocked `SUSPENDED` workspaces in `TenantSecurityService` and `AuthorizationService`, expanded `disallowClient`/`disallowGuest` via `isClientMemberType`/`isScopedMemberType`, blocked `PROJECT_COLLABORATOR` from personal analytics & `workplace.*`, and fixed `UserContextService.computeExternalClientOnly()` across `getContext()`, `switchWorkspace()`, and `resolveDashboards()` to exclude expired memberships, suspended/archived/deleted workspaces/orgs, inactive `OrganizationMembership`s, and `CLIENT_MEMBER_TYPES`.
- **Navigation, Route Boundaries & Polling Gating (`navigation-registry.constant.ts`, `navigation-fallback.ts`, `route-access.ts`, `RouteAccessGate.tsx`, `client-portal/layout.tsx`, `Sidebar.tsx`, `Header.tsx`, `MobileNav.tsx`, `ModuleContext.tsx`, `CommandPalette.tsx`, `WorkspaceContext.tsx`, `mobile-frontend/src/access/capabilities.ts`)**: Fixed permission/module requirements on `/analytics`, `/notifications`, `/workload`, and `/location-intelligence`; aligned `GUEST`/`PROJECT_COLLABORATOR`/`CLIENT` restrictions; preserved `/account` and `/super-admin` outside workspace-only blocks; guarded `/client-portal` layout for non-portal users while preserving hybrid `clientPortalAccess`; gated Web sidebar/header counters and inbox checks on settled context, non-restricted access, permissions, and enabled modules.

### Changed
- **Role Management & Permission Matrix UI (`RolesPermissionsPanel.tsx`, `PermissionMatrix.tsx`, `role-matrix-helpers.ts`)**: Added permission/module/key search, filter pills (`All`, `Granted`, `Changed`), expand/collapse controls, `Default`/`Workspace Override`/`Custom Role` badges, pending change highlights, unsaved-change bar + switch confirmation dialog, delegation ceiling checks & owner-only badges, assigned member counts/impact messaging, and admin-only Effective Access Explanation inspection.

### Added
- Regression tests: `backend/test/unit/part6-rbac-navigation-security.spec.ts` (`9/9` PASS within `10/10` / `99/99` suite pass), `backend/test/e2e/part6-rbac-navigation-postgres.e2e-spec.ts` (`4/4` PG16 PASS), `web-frontend/tests/unit/part6-rbac-navigation.test.ts` (`3/3` PASS within `6/6` / `22/22` RBAC/nav suites), and `mobile-frontend/tests/unit/security/part6-collaborator-workload.test.ts` (`2/2` PASS within `4/4` / `120/120` Jest pass).

## [Unreleased] — Mobile Parts 1 & 2: Production Readiness, Native Architecture & Premium UX (2026-12-18)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed; not built on a device. No backend change.

### Fixed
- Mobile Google sign-in: nonce now reaches Google through the new `AtmpGoogleIdentity` native module (Android Credential Manager, iOS GoogleSignIn 7.1); tokens without the challenge nonce are never sent. Previously every mobile Google sign-in failed.
- Push: raw APNs tokens are no longer offered for registration (backend is FCM-only).
- Audio file picking works through `@react-native-documents/picker` (no native `pickAudioFile` existed).
- Android attendance QR uses the expo-camera scanner instead of an unlinked ML Kit SDK.
- Typography no longer names unbundled font files; uses system faces with explicit weights.
- iOS: added `NSFaceIDUsageDescription`.
- Realtime: background suspend, foreground/network resume, resync events after reconnect, no reconnect on repeated `ready`.
- Deep links: web links must be `https://app.atmp.io` (no `http:`, ports or credentials).
- Feature registry: removed Slack claim, Calendar marked `Planned`, push/https links partial.
- 24 ESLint errors.

### Added
- `@react-native-firebase/app` + `@react-native-firebase/messaging` 21.14.0, `installFirebasePush()` in `index.js`, `app.config.js` (Firebase plugins only when config files exist), `firebase.json`, Android notification channels.
- Restored iOS project (`ios/IntellixBot.xcodeproj`, Podfile, entitlements, Info.plist).
- Universal Quick Create sheet (root header +) and recent destinations in More.
- Bengali in the voice fallback languages.
- Tests: `mobile-production-readiness.test.ts`, `more-hub/quick-create-and-recents.test.ts`, `more-hub/quick-create-render.test.tsx`.

## [Unreleased] — Google OAuth Cross-Origin Callback & Registration Fix (2026-12-18)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed. No schema migration required.

### Fixed
- **Cross-Origin Google OAuth State & Session Cookies**: Added `TicketType.OAUTH_EXCHANGE` (`60s` single-use) and `POST /auth/google/exchange` (`backend/src/modules/auth/{auth.constants.ts,dto/multi-login.dto.ts,services/google-oauth.service.ts,controllers/google.controller.ts}`), captured validated caller `webUrl` and `crossOriginCallback` in `OAUTH_STATE`, and updated `web-frontend/src/app/(auth)/auth/callback/page.tsx` + `web-frontend/src/lib/api/{auth.api.ts,client.ts}` to redeem `#code=` on the frontend's own origin so `HttpOnly` `access_token`/`refresh_token` cookies are set as first-party cookies even when `GOOGLE_OAUTH_REDIRECT_URI` targets a separate backend domain.
- **Google Registration When Phone Verification Is Optional**: Updated `web-frontend/src/app/(auth)/register/page.tsx` so `providers.requirePhoneVerification === false` completes Google registration via `authApi.completeRegistration()` instead of forcing WhatsApp OTP.

### Added
- Unit tests in `backend/test/unit/google-oauth-and-policy.spec.ts` (`16/16` PASS) covering cross-origin `start`/`callback` and single-use `createExchangeCode`/`redeemExchangeCode`.

## [Unreleased] — Part 5: Authentication, Account Activation & Session Security (2026-12-17)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed. No schema migration added.

### Security & Fixed
- **Privileged Authentication & Recovery Assurance (`SEC-14`, `SEC-15`)**: Consolidated `PRIVILEGED_ROLE_KEYS`, `PRIVILEGED_ROLES`, `PRIVILEGED_PERMISSION_KEYS`, and `isPrivilegedRoleKey` in `backend/src/modules/auth/auth.constants.ts` covering `HR_ADMIN`, `HR_EXECUTIVE`, `PAYROLL_MANAGER`, `REPORTING_MANAGER`, sensitive custom-role permissions, and active `ORG_INHERITED` admins; fixed `AuthRepository.isPrivilegedAnywhere()`, bound `RecoveryService` `secondChannel` verification, and passed `memberMethods`, `now`, and resolved privilege in `WorkspaceAuthPolicyAdminService.status()`/`.update()`.
- **Account Activation Lifecycle & Integrity (`SEC-16`)**: Replaced email-or-phone-only claim logic with atomic `AuthRepository.claimOrActivatePendingAccount()` (covering pending users and open non-expired `Invitation.provisionedUserId` contacts, preserving `PROJECT_COLLABORATOR`/`GUEST` `accountType`, blocking contact conflicts, and keeping `SUSPENDED`/`DISABLED`/deleted accounts untouched); updated `AuthService`, `GoogleOAuthService`, `AccountActivationService`, and `InvitationsService`.
- **Workspace Context, Membership Expiry & Refresh Identity (`SEC-17`)**: Updated `JwtAuthGuard` to resolve `body.workspaceId`, reject cross-source/resource workspace mismatches (`400`/`403`), verify active non-expired memberships, reject `deletedAt` accounts, and exempt `PROJECT_COLLABORATOR` alongside `EXTERNAL_CLIENT`/`GUEST` from phone gates; enforced membership active/expiry checks in `RestrictedScopeService`, rejected deleted accounts and returned `presentUser` on `POST /auth/refresh` (`SessionService`, `AuthController`), and clamped `AuthorizationService.secCtxCache` TTL against `guestExpiresAt`.
- **Centralized Web API Auth Transport & Auth UX (`SEC-18`)**: Added `apiFetch`, `isTrustedApiUrl`, `parseApiErrorResponse`, and `parseContentDispositionFilename` in `web-frontend/src/lib/api/client.ts` (single-flight 401 refresh, bounded safe-method/`Idempotency-Key` retries, `401` vs `403` separation, external-origin header/cookie stripping, and XHR `withCredentials` + 401 refresh retry in `apiUploadWithProgress`); migrated raw `fetch()` wrappers across `activity`, `hrms-payroll`, `my-workplace`, `hrms`, `hrms-lifecycle`, `hrms-part05`, `reports`, `billing`, `report-center`, `approvals`, `saas`, and `components/saas/download.ts`; polished session-expired notices and workspace policy hints across `AuthContext.tsx`, `login/page.tsx`, `auth-helpers.ts`, and `WorkspaceSignInPolicy.tsx`.
- **Mobile Auth, Outbox, Realtime, Biometric & Android Signing (`SEC-19`)**: Removed `signingConfigs.debug` from `release` in `mobile-frontend/android/app/build.gradle` (failing release tasks when `MYAPP_UPLOAD_*`/`ANDROID_KEYSTORE_*` are absent); persisted/verified `userId` in `CredentialVault`, `RefreshSchema`, `RefreshCoordinator`, and `SessionManager`; blocked empty/unattributed outbox entries and preserved per-account outbox isolation in `outboxQueue`; wired `POST /auth/google/native/start` challenge + nonce verification into `coordinator.ts` and `operations.ts`; added bounded `onRefreshToken` / `MAX_AUTH_RETRIES` handling to `RealtimeClient` & `useRealtimeEvents`; persisted `BiometricLock` and wired `LockedScreen` -> `completeBiometricUnlock` + `PreferencesScreen` App Lock toggle.

### Added
- Regression tests: `backend/test/unit/part5-auth-session-security.spec.ts` (`7/7` within `8/8` / `107/107` suite PASS), `backend/test/e2e/part5-auth-session-security-postgres.e2e-spec.ts` (`3/3` PG16 PASS), `web-frontend/tests/unit/part5-centralized-api-auth.test.ts` (`5/5` within `9/9` / `26/26` PASS), and `mobile-frontend/tests/unit/part5-mobile-auth-security.test.ts` (`6/6` within `7/7` / `91/91` PASS).

## [Unreleased] — Mobile UI Guide Replacement: Graphite 3.0 (2026-12-17)

### Added
- [`.ai/MOBILE_UI_GUIDE.md`](.ai/MOBILE_UI_GUIDE.md): Added the `INTELLIX.BOT — GRAPHITE 3.0` Premium Mobile UI Refinement Master Prompt as the mandatory mobile UI guide, enforced via `AGENTS.md`, `.ai/RULES.md`, `docs/design/DESIGN_SYSTEM.md`, and `docs/design/DESIGN_TOKENS.md`.

### Removed
- Removed the previous mobile UI guide files: `.ai/MOBILE_DESIGN_SYSTEM.md`, `.ai/MOBILE_UI_UX_RULES.md`, `.ai/MOBILE_COMPONENT_STANDARDS.md`, `.ai/MOBILE_DASHBOARD_WIDGETS.md`, `.ai/MOBILE_SCREEN_SPECIFICATIONS.md`, `.ai/MOBILE_NAVIGATION_STANDARDS.md`, `.ai/MOBILE_SVG_ICON_GUIDELINES.md`, `.ai/MOBILE_ACCESSIBILITY.md`, `.ai/MOBILE_DESIGN_QA.md`, `.ai/MOBILE_DESIGN_REFERENCE.md`, and `docs/design/MOBILE_UX_GUIDELINES.md`.

## [Unreleased] — Part 4: Network, Integration, Notification & Webhook Security (2026-12-17)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed. No schema migration required.

### Security & Fixed
- **Outbound SSRF & Database TLS Pinning (`SEC-08`, `SEC-09`)**: Expanded `backend/src/modules/integrations-hub/core/net-guard.ts` with RFC 4291 / IPv4-mapped / IPv4-compatible / 6to4 / Teredo / ULA / NAT64 / zoned link-local IPv6 blocks, single-DNS-resolution IP pinning via `makePinnedLookup` preserving TLS SNI and `rejectUnauthorized: true` (`>= TLSv1.2`), `REDIRECT_REFUSED` handling, byte caps, and buffered JSON reading for `stream: true` MCP calls; enforced `assertPublicDestination` / `guardedFetch` / manual redirect refusal across Web Push registration & delivery, Google Calendar client, WhatsApp inbound media, Email invitations, notification providers, and platform integrations; added `backend/src/modules/infrastructure/databases/database-tls-tunnel.ts` (`openPinnedVerifyFullTunnel`) + single-flight `DatabaseConnectionManager` support so `VERIFY_FULL` pins the vetted IP while enforcing CA + SAN verification.
- **CORS, CSP, Realtime, MCP & Secret Validation (`SEC-10`)**: Added `cors-policy.util.ts` and `jwt-secret.util.ts`; strengthened `main.ts` Helmet CSP (`script-src 'self'`) and credentialed CORS (rejecting `*` and empty allowlists, returning `callback(null, false)` cleanly without Express 500s), gated Socket.IO `/realtime` via both CORS and Engine.IO `allowRequest` (`403` upgrade abort) + active non-deleted session validation, failed closed on MCP requests bearing disallowed `Origin` even when `CORS_ALLOWED_ORIGINS` is empty (keeping CLI Bearer clients working), and removed hardcoded production/staging JWT/OTP fallback secrets across config/auth guards; updated `backend/.env.example`.
- **Signed Email Webhooks, Canonical WhatsApp Identity & Template XSS Protection (`SEC-11`, `SEC-12`, `SEC-13`)**: Added raw-body `TIMESTAMP_HMAC`/`SVIX` verification (`email-webhook-auth.util.ts`) with `300s` replay protection, transactional `P2002` dedupe, cross-workspace/provider/recipient validation, monotonic status transitions, exact-once wallet/usage counters, and secret-redacted payloads; replaced suffix phone matching with canonical E.164 resolution (`WhatsAppIdentityService`); escaped untrusted HTML fields, filtered CSS/image/action URLs (`javascript:` scheme-prefix fix), sanitized custom template HTML, and stripped CR/LF subject injection.

### Added
- Tests: `backend/test/unit/part4-network-integration-webhook-security.spec.ts` (`11/11` PASS) & `backend/test/e2e/part4-security-hardening-postgres.e2e-spec.ts` (`4/4` PG16 PASS), alongside passing `integrations-hub` (`26/26`), notification (`8/8`, `12/12`, `3/3`), auth/core (`4/4`, `3/3`, `46/46`, `12/12`), `web-frontend` (`362/362` + Next 16.5.1 build `128/128`), and `mobile-frontend` checks (`tsc` `0`, drift checks OK).
- Web: added Inbound Email Webhook Security & Events panel and signature/reason columns in `web-frontend/src/components/admin/pages/notification-management.tsx`.

All notable changes, architectural decisions, and project milestones are recorded in this document in accordance with [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased] — Master Prompt 05: mobile scanner and encrypted offline queue (2026-12-17)

Uncommitted; not pushed or deployed. New mobile dependencies approved by the owner: `expo-camera` ~16.0.18, `expo-sqlite` ~15.1.4 (SQLCipher).

### Added
- Mobile: encrypted offline storage (SQLCipher, key in the device keychain) behind the existing storage adapter, with one-time migration of existing offline data.
- Mobile: inventory command queue on the existing outbox, replayed through the server sync gateway with a fixed command id; safe discard.
- Mobile screens: Scan (camera, handheld scanner, typing), My materials, request detail with "I received these" and "Record use", New request, Offline work; Inventory group in More.

### Fixed
- Mobile: workspace revalidation treated identical "My Workplace" feature maps as changed, remounting screens on every revalidation and looping while offline entries were waiting.

## [Unreleased] — Master Prompt 05: unified experience, scanner and offline sync gateway (2026-12-17)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed. Adds migration `20270204000000_offline_sync_gateway` (new `sync_operations` table only).

### Added
- Universal scan resolver `GET /workspaces/:ws/inventory/scan/resolve` (`inventory/scan/*`): validates every scanned value, never opens links, returns every match, hides quantities in counting context, never posts.
- Offline capability registry and sync gateway `GET .../inventory/sync/capabilities`, `POST .../inventory/sync/commands`, `GET .../inventory/sync/commands/:id` (`inventory/sync/*`): three allowlisted material commands, re-authorised on arrival, idempotent per device command id, per-command outcomes.
- Web: `/inventory/stock`, `/inventory/scan` (keyboard wedge + browser camera where supported), `/inventory/requests`, `/inventory/replenishment`, `/inventory/labels` (true-size QR labels), `/inventory/templates`; inventory section tabs on existing inventory pages; sidebar entries Stock, Material Requests and Scan, hidden when their feature is off.

### Fixed
- `GET inventory/identifiers/lookup` no longer picks one of several matching items; it answers 409 `AMBIGUOUS_IDENTIFIER`.

### Proposed (not installed)
- Mobile `expo-camera` and `expo-sqlite` (SQLCipher) for native scanning and an encrypted offline queue, pending owner approval.

## [Unreleased] — Part 3: Secure File Uploads, Attachments & Storage Authorization (2026-12-17)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed. No schema migration required.

### Security & Fixed
- **Centralized File Security, Containment & Storage Quota Concurrency**: Added `backend/src/modules/integrations/file-security.util.ts`; hardened `LocalStorageDriver` (`LOCAL_STORAGE_PATH` resolution, normalized key validation, ancestor & dangling-symlink containment across `putObject`/`putFile`/`resolveSafePath`), `CloudflareR2Driver` + `integration-crypto.util.ts` (`30–900s` presigned TTL clamp, safe disposition/type response params), `PlatformStorageService` (signature + MIME inspection, strict base64 decoding, `withStorageReservation` + metadata rollback cleanup), `FilesController` (`ATTENDANCE_CORRECTION_PROOF` owner check, draft/expired gates, `id` alias, active-content presign block, `applySafeDownloadHeaders`), and `EntitlementsService` (deduplicated `storageBytes()`, per-workspace `withStorageReservation()` async mutex, byte-accurate `assertStorage()` fixing `Math.ceil` MB precision gaps).
- **Tasks & Checklists Attachment Authorization (`SEC-06`, `SEC-05`)**: Hardened `TasksService`, `TasksController`, `CreateTaskAttachmentDto`, and `ChecklistsService` to block raw unbacked `storageKey` persistence, verify `assetId`/`storageKey` ownership and project/workspace visibility (blocking HRMS/payroll/attendance/billing/export and inaccessible project asset reuse), consume `GENERAL` draft assets into `TASK_ATTACHMENT`, deduplicate task-edit attachments, roll back uploaded objects on DB write failure, authorize PostgreSQL checklist proof storage references, and enforce safe download headers (`nosniff`, `Cache-Control: private, no-store`, `X-Frame-Options: DENY`, CSP, RFC 5987 `Content-Disposition`, safe inline allowlist).
- **Client Portal & Project Collaboration Security (`SEC-07`)**: Added validated `UploadClientPortalFileDto` & `UpdateClientPortalProfileDto` in `ClientsController`, removed `.svg` support from `ClientPortalService` & `ProjectCollaborationService`, enforced decoded byte sizes, magic signatures, concurrent quota reservation, upload rollback cleanup, client portal visibility isolation, missing-buffer 404 guards, and `applySafeDownloadHeaders`.
- **Cross-Module Backend & Web/Mobile Integration**: Applied `inspectAndValidateUpload` + cleanup to `UsersService.uploadAvatar`, `WorkspacesService.uploadBrandingLogo`, and `ManualPaymentsService`; standardized safe download/stream headers across `HR`, `HRMS`, `Ideas`, `SaaS`, and `ApprovalRules` controllers; added Web `uploadValidation.ts`, authenticated blob downloads (`projects.api.ts`, `clients.api.ts`), and progress/retry/error UX across `ProjectFilesTab.tsx`, `client-portal/page.tsx`, `TaskDetailDrawer.tsx`, `TaskProofModal.tsx`, `EvidenceCapture.tsx`, and `AdvancedAddTaskModal.tsx`; aligned Mobile `uploadRules.ts`.

### Added
- `backend/test/unit/file-security-hardening.spec.ts` covering magic-byte/MIME validation, traversal/symlink containment, `EntitlementsService` storage deduplication/concurrency, and safe response headers (`11/11` backend unit suites, `101/101` PASS).
- `backend/test/e2e/part3-files-storage-portal-security-postgres.e2e-spec.ts` covering `SEC-05`, `SEC-06`, and `SEC-07` end-to-end against PostgreSQL 16 (`3/3` PASS).
- `web-frontend/tests/upload-validation.test.ts` covering client pre-upload checks, double-extension/MIME/size rules, and human-friendly quota/validation error messages (`78/78` web test suites, `362/362` PASS).

## [Unreleased] — Part 2: Multi-Tenant Security, Project Isolation & Analytics Authorization (2026-12-17)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed.

### Security & Fixed
- **Project Access Ceiling (`ProjectAccessService`)**: Added `FOLDER_CREATE`, `FOLDER_UPDATE`, `FOLDER_DELETE`, and `TASK_LIST_DELETE` to `PROJECT_ACTION_WORKSPACE_CEILINGS.manage_groups` in `backend/src/modules/projects/services/project-access.service.ts`.
- **Folders Isolation & Integrity (`SEC-01`, `FoldersService`)**: Imported `ProjectsModule` into `FoldersModule`; enforced active workspace, `ProjectAccessService`, `OWN` scope filtering, ancestor cycles & subtree 5-level max-depth checks, source/destination `manage_groups` permissions, cross-project task/subtask/assignee/department/workflow-status validation, `INTERNAL_ONLY` reset on cross-project move, atomic `$transaction` moves, and atomic recursive folder/list/task soft-delete.
- **Task Lists Isolation & Integrity (`SEC-02`, `TaskListsService`)**: Imported `ProjectsModule` into `TaskListsModule`; enforced active workspace (preserving offline `DevFallbackStore` `P1001` fallback in `getOrCreateInbox`), personal Inbox & external client isolation, `defaultStatusId` validation, `readableTaskWhere`-scoped `_count.tasks`, cross-project `CANNOT_SPLIT_PARENT_SUBTASK_PROJECT` + assignee/department/status validation + atomic `$transaction` moves, and atomic deletion.
- **Analytics Isolation & `PHX-003` (`SEC-03` & `SEC-04`, `AnalyticsService`)**: Rebuilt `getPersonalAnalytics`, `getProjectAnalytics`, `getDepartmentAnalytics`, `getOrganizationOverview`, and `getOperationalInsights` using `readableTaskWhere` / `resolveTaskReadContext` / `isTaskEligibleForReadScope`, M2M `TaskDepartment`, authorized project-less tasks, active/non-expired/non-suspended/non-archived workspace & membership filtering, consistent date range filtering across tasks and time entries in `getPersonalAnalytics`, and DB-level filtering before aggregation/slicing.

### Added
- `backend/test/e2e/part2-project-folders-lists-analytics-postgres.e2e-spec.ts` covering `SEC-01`..`SEC-04`, `OWN`/`TEAM`/`DEPARTMENT`/`SELECTED_PROJECTS`/`ALL` scopes, custom roles, removed/expired/suspended memberships and workspaces, `PRIVATE`/`RESTRICTED` projects, external clients/guests, M2M `TaskDepartment`, project-less tasks, parent-subtask split guard, and atomic rollback (`4/4` PG16 PASS).

## [Unreleased] — Part 1: Platform Foundation, Build Stability & Global Design System Repair (2026-12-17)

Uncommitted on `fix/bugs-and-misc-improvements`; not pushed or deployed.

### Fixed & Changed
- **Web Dependency & Build Stability (`PHX-037`)**: Reconciled `web-frontend/node_modules` via `npm ci` with locked `next@16.5.1`, `react@19.3.1`, `@opennextjs/cloudflare@1.20.20`, and `wrangler@4.173.1`; removed stale `.next-*` QA directories and `web-frontend/private/`; excluded `.next-*` / `private/` / `tsconfig.tsbuildinfo` in `web-frontend/tsconfig.json` and `.gitignore`.
- **Global Semantic Design Tokens**: Added WCAG AA-compliant `--success-ink[-rgb]`, `--warning-ink[-rgb]`, `--destructive-ink[-rgb]`, and `--info-ink[-rgb]` across light, dark, and print themes (plus print `--primary-ink` override) in `web-frontend/src/app/globals.css`.
- **Redis Reconnection & Health Reliability**: Removed permanent 3-attempt cutoff in `backend/src/core/cache/redis.service.ts` in favor of configurable capped exponential backoff + equal jitter (`computeRedisRetryDelay`), `'ready'`-gated state and fast-fail helpers, bounded `checkHealth()` / `quit()`, throttled JSON logging, and `'ready'` subscriber re-attachment in `AuthorizationService`.
- **Production Health, Release Metadata & Rollback Safety**: Centralized release metadata in `backend/src/config/release-metadata.ts` (`getReleaseMetadata()`) across `HealthController`, `SystemController`, `app.config.ts`, `env.validation.ts`, `main.ts`, and `export-openapi.ts`; bounded `PrismaService.checkHealth()` timeout; pointed `backend/Dockerfile` `HEALTHCHECK` (`GET`) to `/api/v1/health/ready`; added `:rollback` image tagging, `_prisma_migrations` destructive SQL rollback guards (never auto-reversing migrations), automatic previous-release container rollback, and public `/health/ready` enforcement in `infrastructure/deploy/deploy-backend.sh`.

### Added
- `web-frontend/tests/unit/semantic-tokens.test.ts` validating theme CSS variable completeness and WCAG AA contrast across light/dark surfaces and tinted fills.
- `backend/test/unit/redis.service.spec.ts` testing backoff bounds, TCP disconnect/recovery, bounded health timeout, and graceful shutdown.
- Extended `backend/test/integration/health.controller.spec.ts` and `backend/test/e2e/app.e2e-spec.ts`.

## [Unreleased] — Master Prompt 04/05: templates and deterministic replenishment checkpoint (2026-12-17)

Uncommitted; not pushed or deployed. Docs: `docs/product/intelligence/`.

### Added
- Industry template marketplace with 30 starter configurations, read-only preview (conflicts, dependencies, unavailable features, quota impact) and idempotent selective installation through existing resource services; migration `20270203000000_template_marketplace`; permissions `resources.templates.view` / `resources.templates.install`.
- `GET /workspaces/:ws/inventory/stock/replenishment`: deterministic shortage, transfer and purchase-unit suggestions.
- Tests: `template-marketplace-postgres` (11), `replenishment-postgres` (1), `industry-templates` unit (4).

## [Unreleased] — Master Prompt 03/05: Connected Operations checkpoint — task materials (2026-12-17)

Uncommitted; not pushed or deployed. Docs: `docs/product/connected-operations/`.

### Added
- Material requests for tasks with revisions, approval through the existing engine (partial approval), source-linked reservations, custody issue and acknowledgement, refused handover, consumption and wastage at ledger cost, storekeeper returns, direct-consumption model, cancel/close, task reconciliation.
- Migration `20270202000000_task_materials` (custody locations, requests, lines, append-only events, open-reservation-per-source index).
- `inventory.materials.*` permissions (7) and feature `inventory_task_materials`.
- Tests: `task-materials-postgres` (10).

### Changed
- Task completion readiness gains a `MATERIALS` blocker (only when the workspace requires reconciliation).
- Inventory reconciliation counts materials awaiting handover as transit and checks custody balances.
- Ordinary stock commands refuse employee custody locations.

## [Unreleased] — Master Prompt 02/05: Inventory Core Engine checkpoint (2026-12-17)

Uncommitted; not pushed or deployed. Docs: `docs/product/inventory/`.

### Added
- Immutable stock ledger, balance and weighted-average valuation projections, idempotent posting engine and migration `20270201000000_inventory_core_engine` (composite workspace FKs, CHECKs, immutability trigger).
- Stock APIs under `/workspaces/:ws/inventory/`: opening, receipts, issues, adjustments, condition changes, returns, reversals, reservations, transfers, stock directory, item breakdown, ledger, valuation, wastage, history, reconciliation, feature-impact preview.
- 15 `inventory.*` permissions; features `inventory_stock_ledger`, `inventory_reservations`, `inventory_transfers`; batches/serials/stock counts registered as not yet available.
- Tests: `inventory-core-engine-postgres` (19), `inventory-stock-math` unit.

### Changed
- Prompt 01: item base unit/tracking mode/currency lock after stock history; item/location archive guards; feature dependency and safe-disable checks; bulk rollback keeps stock-referenced rows.
- Error filter allows a structured `stock` details key.

## [Unreleased] — Groq Integration Part 04 of 04: Enterprise AI Control Center, Intelligent Routing, Observability & Security (2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements` @ `2401b668`; not pushed or deployed. Completes the 4-part Groq AI Integration program. Report: [`docs/product/GROQ_PART_04_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_04_REPORT.md).

### Added
- **Telemetry, routing & key-audit schema (`20270130000000_groq_control_center_telemetry`):** Added `speechChars`, nullable `queueMs`/`promptMs`/`completionMs`/`providerTotalMs` to `AiRequest`/`AiRequestAttempt`, `selectionStrategy` to `AiFeatureRoute`, `provider` index on `AiKeyEvent`, and `'SPEECH_CHARS'` to `ai_limit_policies_check`, plus manual rollback SQL.
- **Control Center backend APIs:** Added `GET /platform/ai/providers/health`, `POST /platform/ai/providers/:provider/circuit/reset`, `PUT /platform/ai/control/models/override` (supporting `groq:*` IDs without `/`), `GET /platform/ai/control/tests/preflight`, `POST /platform/ai/control/tests/run` (7 controlled modes), and `GET /platform/ai/control/audit`; added `transport_provider` and `key_source` analytics breakdowns and `credentialGovernance` on workspace billing views.
- **Unit, E2E & Contract coverage:** Added `backend/test/unit/groq-control-center.spec.ts` (`6/6`), `backend/test/e2e/groq-control-center-postgres.e2e-spec.ts` (`6/6`), Part 04 web helper tests in `web-frontend/tests/unit/ai-control-center.test.ts` (`6/6`), regenerated `contracts/api/openapi.json` (`1,584` paths), and synced `mobile-frontend/src/api/generated/openapi.ts`.

### Fixed & Changed
- **Routing & Safety:** Implemented unit-safe `COST_FIRST` and sample-gated (`>= 5`) `LATENCY_FIRST` route ordering (`AiEngineService`), `expectedUpdatedAt` optimistic concurrency (`409 AI_ROUTE_CONFLICT`), `affectedRoutes` disable warnings, `maxToolHops` `1–3` configurability (default `3`), `SPEECH_CHARS` quotas, deduplicated `RATE_LIMITED` / `PROVIDER_FAILURES` / `CIRCUIT_OPEN` alerts, `text.extract` `instructions` variable in Controlled Playground (`ai-ops.service.ts`), and case-insensitive internal pricing/key-hint redaction (`redact-internals.interceptor.ts`).
- **Web Admin & Workspace UI:** Extended `ai-ops.tsx`, `ai-models.tsx`, `ai-usage.tsx`, `ai-workspaces.tsx`, `ai-limits.tsx`, `ai-billing.tsx`, `AiUsageBilling.tsx`, `shared.tsx`, and `kit.tsx` (`Field` a11y + `Tabs` keyboard navigation) to consume the live multi-provider backend endpoints cleanly.

## [Unreleased] — Phoenix phase 07 part 2 of 2: Historical Location Retention (`PHX-028`, 2026-12-16) — Phase 07 complete

### Fixed
- Location retention now cleans history for workspaces with no trackers or config, honours legal holds and open attendance reviews/requests, and deletes in bounded, restartable, lock-safe batches with exact UTC cutoffs.
- Task-location and attendance location purges now respect legal hold.

### Added
- `location-retention.domain.ts` policy helper; `location-retention-domain.spec.ts`; `phx028-location-retention-postgres.e2e-spec.ts`; admin sweep counters (`visitsDeleted`, `stampsPurged`, `legalHoldSkippedWorkspaces`, `unresolvedWorkspaces`).

## [Unreleased] — Phoenix phase 07 part 1 of 2: Workspace Maps Quotas, Consent/Geofencing, Attendance Scope & Mobile Location Replay (`PHX-011`, `PHX-021`, `PHX-036` Partial, 2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements` @ `2401b66` (atop preserved uncommitted Phase 02–06 and Groq Parts 01–03 work); not pushed or deployed; no new migration created (`20270125000000_phx011_workspace_map_allowance` already present). **`PHX-028` Facet 2 (`LocationRetentionService`) intentionally deferred to Part 7.2.**
Reports: [`docs/project-phoenix/phase-07/part-01/{01..05}.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-07/part-01/05-PART-01-COMPLETION-REPORT.md).

### Fixed
- **Google Places shared pool, deadlock-free locks & `estimatedRoutes` `P2002` recovery (`PHX-011`):** Pooled `PLACES_AUTOCOMPLETE` and `PLACE_DETAILS` inside `LocationQuotaService.reserve()` (`sharedKinds`, positive integer `units` validation, negative allowance clamp, `lq:ws` → `lq:pf` advisory locks) and `LocationGoogleService` (`PLACES_POOL_KINDS`, `P2002` re-read recovery on concurrent `estimatedRoutes()` misses).
- **Geocoding outage vs limit distinction & admin usage attribution (`PHX-011`):** Separated `QUOTA_UNAVAILABLE`, `WORKSPACE_WEEKLY_LIMIT`, `DAILY_LIMIT`, and `PROVIDER_ERROR` in `LocationGeocodingService.reverse()` without calling external HTTP or inflating `failures`; exposed per-workspace `workspaceUsage` and `limits` in `LocationPlatformService.usage()`; updated Web `HistoryView.tsx` messaging.
- **Consent versioning, geofence locking, multi-session tracking & unassigned geofence containment:** Updated `TrackingPolicyService.authorisedIntervals()` to evaluate non-`BREAK` `AttendanceSession` windows and anchor open ceilings at `Math.max(Date.now(), to.getTime())`; serialized `LocationIngestService.ingest()` + `LocationTrackerState` + `GeofenceService.processInTx()` under per-`(workspaceId, userId)` `li:ingest` PG advisory locks with post-commit `flushSideEffects`; hardened `LocationOperationsService.attendanceWithLocation()` (`disclosureVersion` + active/assigned place scope + `AttendanceChannelsService` alignment) and closed `AttendanceChannelsService.evaluateCoordinates()` unassigned-geofence bypass (`OUTSIDE` / `NO_PERMITTED_GEOFENCES`).
- **Mobile background stop guards & Android O+ teardown (`PHX-036` partial):** Added online `decisionRefreshMs` re-check and `stopNativeBackground()` on `handleBackgroundCapture()` and `flush()` refusal in `TrackingEngine`, `stillCurrent` check in `useLocationTracking.ts`, and safe `stopService()` in `AtmpLocationModule.kt`.

### Added & Verified
- Added PG16 E2E suite `backend/test/e2e/phx011-location-quotas-privacy-postgres.e2e-spec.ts` (`9/9` PASS) and extended `mobile-frontend/tests/unit/location/tracking-engine.test.ts`; verified backend `prisma validate` (`0`), clean `nest build` (`0`), units (`7/7`, `89/89`), PG16 E2E (`10/10` suites), Web `npm test` (`77/77`, `351/351`), Web `tsc --noEmit` (`0` errors in `src/`/`tests/`), Mobile `typecheck` (`0`), Mobile Jest (`10/10`, `81/81`), and `swiftc -parse` / `node -c` (`exit 0`); updated all 5 canonical Phoenix registries (`PHX-011` `10/10`, `PHX-021` regression PASS, `PHX-036` remains `PARTIALLY_FIXED`).

## [Unreleased] — Phoenix phase 06 part 4 of 4: Employee Lifecycle, HR Documents, Recruitment, Public Careers & Offboarding (`PHX-005` & `PHX-027`, 2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements` @ `2401b66` (atop preserved uncommitted Phase 02–06 Part 3 and Groq Parts 01–03 work); not pushed or deployed; no schema migration required. Completes Project Phoenix Phase 06 (Parts 6.1–6.4).
Reports: [`06-PART-04-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-04/06-PART-04-COMPLETION-REPORT.md) | [`07-PHASE-06-FINAL-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-04/07-PHASE-06-FINAL-COMPLETION-REPORT.md).

### Added
- **Pure lifecycle consistency & public eligibility helper (`PHX-027`):** Added `backend/src/modules/hrms/domain/hr-lifecycle-consistency.ts` (`validateRequisitionTransition`, `validateOfferActionTransition`, `validateOffboardingDecisionTransition`, `assertOffboardingEligibleForRevocation`, SHA-256 reviewed-payload hashers, `isWorkspaceActiveForPublicCareers`, `isOpeningPubliclyEligible`, `serializePublicJobOpening`, `assertIndependentRecruitmentOrExitActor`) and extended `HrApprovalEntityType` in `hr-approval-consistency.ts`.
- **Public job detail endpoint & strict DTO fields:** Added `GET /public/careers/:workspaceSlug/jobs/:openingId` (`hrms-public-careers.controller.ts`) and added `expectedReviewHash`, `expectedAnnualCtc`, `WITHDRAW` offer action, and `idempotencyKey` fields (`hrms.dto.ts`, `hrms-lifecycle.dto.ts`).
- **Transactional onboarding/employee helpers:** Added `HrmsEmployeesService.createEmployeeInTx`, TX-aware `HrmsAccessService.assertEmployeeSeatCapacity(..., tx)`, and `HrmsOnboardingService.startOnboardingPlanInTx`.
- **Verification & documentation suites:** Added `backend/test/unit/hrms/hr-lifecycle-part04.spec.ts` (`7/7`), `backend/test/e2e/employee-lifecycle-part04-postgres.e2e-spec.ts` (`6/6`), `web-frontend/tests/unit/phx027-hr-lifecycle.test.ts` (`4/4`), and `docs/project-phoenix/phase-06/part-04/{01..07}.md`; updated all 5 canonical Phoenix registries (`PHX-005` & `PHX-027` -> `VERIFIED_FIXED`).

### Fixed
- **Employee documents & storage integrity (`PHX-005`):** Enforced `deletedAt: null` and pre-storage employee scope/empty validation in `EmployeesService`; aligned `/files/assets/:assetId*` downloads on `HrmsAccessService.resolveVisibleEmployeeIds` for account-less employees (`files.controller.ts`); enforced `HRMS_DOCUMENTS_CONFIDENTIAL` on confidential uploads/versions/deletes/templates/acks in `HrmsDocumentsService`, added single-TX upload+version+`logInTx`, `idempotencyKey` dedup under PG advisory locks, replacement `deleteObject` rollback preserving prior versions, and serialized conditional soft-delete.
- **Recruitment, public careers, onboarding & offboarding (`PHX-027`):** Removed swallowed `catch {}` approval submissions via `submitLinkedApprovalInTx` and coordinated decisions via `decideLinkedApproval`, state machines, person-level Maker-Checker SoD/CoI (`no !isOwner bypass`), department/employee scope, reviewed-payload hash binding, and TX locks across `HrmsRecruitmentService`, `HrmsOnboardingService`, `HrmsOffboardingService`, and `HrmsWorkforceCoordinatorService`; gated public careers portal/detail/apply on active workspace/org/settings/opening eligibility under `FOR SHARE`/`FOR UPDATE` + resume cleanup on TX abort; made candidate conversion atomic with `OFFER_NOT_ACCEPTED` (when offers exist), live seat-limit checks, duplicate onboarding plan prevention, and owner self-probation block; blocked premature exit revocation & F&F while verifying historical payroll/payslip/expense/audit preservation.
- **Minimal Web UI updates:** Updated `web-frontend/src/lib/api/hrms-lifecycle.api.ts`, `app/hrms/recruitment/page.tsx`, `app/hrms/offboarding/page.tsx`, and `app/hrms/documents/page.tsx` with self-approval button hiding, status-gated offer/exit controls, error handlers, and per-upload `idempotencyKey`.

## [Unreleased] — Phoenix phase 06 part 3 of 4: HR Approval & Financial Effect Consistency (`PHX-026`, 2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements` @ `2401b66` (atop preserved uncommitted Phase 02–06 Part 2 and Groq Parts 01–03 work); not pushed or deployed; no schema migration required.
Report: [`docs/project-phoenix/phase-06/part-03/05-PART-03-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-03/05-PART-03-COMPLETION-REPORT.md).

### Added
- **Pure HR approval consistency domain helper (`PHX-026`):** Added `backend/src/modules/hrms/domain/hr-approval-consistency.ts` (`isDocumentedNoWorkflowError`, `submitLinkedApprovalInTx`, `assertAuthoritativeLinkedApproval`, `deterministicHrEventId`, `deterministicSubmissionCode`, `computeExpenseReviewPayloadHash`, `computeLoanReviewPayloadHash`, `computeRecommendationReviewPayloadHash`).
- **Generic transactional authority lock:** Added `HrmsAccessService.lockAndReassertAccess(tx, ...)` (`backend/src/modules/hrms/services/hrms-access.service.ts`) alongside explicit `expectedEntityType`/`expectedEntityId` verification in `decideLinkedApproval` (`linked-approval.helper.ts`).
- **Pending lifecycle routes & strict DTOs:** Added `PATCH /hrms/payroll/expenses/:claimId`, `POST /hrms/payroll/expenses/:claimId/{withdraw,resubmit}`, `POST /hrms/payroll/loans/:loanId/withdraw`, `POST /hrms/payroll/benefits/enrollments/:enrollmentId/decide`, and `POST /hrms/performance/reviews/:reviewId/recommendation/withdraw` across `hrms-payroll.controller.ts`, `hrms-lifecycle.controller.ts`, `hrms-payroll.dto.ts`, `hrms-lifecycle.dto.ts`, and `my-workplace.dto.ts`.
- **Verification & documentation suites:** Added `backend/test/unit/hrms/hr-approval-consistency-part03.spec.ts`, `backend/test/e2e/hr-approval-consistency-part03-postgres.e2e-spec.ts` (`4/4`), `web-frontend/tests/unit/phx026-hr-approvals.test.ts` (`3/3`), and `docs/project-phoenix/phase-06/part-03/{01..05}.md`; updated canonical `PHX-026` registries to `VERIFIED_FIXED`.

### Fixed
- **Eliminated swallowed submission failures & bypassed linked approvals (`PHX-026`):** Replaced `catch {}` blocks and unlinked manual overrides across `HrmsExpensesBenefitsService` (Expenses, Loans/Advances, Benefits) and `HrmsPerformanceService` with atomic `$transaction` boundaries, sorted PG advisory locks (`hrms_expense:`, `hrms_loan:`, `hrms_benefit:`, `hrms_perf_review:`), `decideLinkedApproval` coordination (respecting multi-stage `IN_REVIEW`), and explicit `APPROVALS_DISABLED`-only `NO_WORKFLOW` handling.
- **Person-level SoD, CoI, payment separation & idempotent side effects:** Removed `!isOwner` SoD bypasses across HR decisions, enforced reviewed-payload hash binding (`409 REVIEWED_PAYLOAD_MISMATCH`), separated loan approval from bank disbursement (`disbursedAt: null`, `APPROVED_PENDING_DISBURSEMENT`), prevented duplicate `HrmsEmploymentHistory` creation (`INCREMENT` keeps `EmployeeCompensation` untouched), forwarded callback context in `HrmsWorkforceCoordinatorService`, and recorded in-TX `HrmsAuditService.logInTx` & deterministic `OutboxEvent` rows.
- **Minimal Web UI updates:** Updated `web-frontend/src/lib/api/hrms-payroll.api.ts`, `hrms-lifecycle.api.ts`, `components/hrms/PayrollSubNav.tsx`, `app/hrms/payroll/expenses/page.tsx`, and `app/hrms/performance/page.tsx` with withdraw/resubmit/decide controls, `expectedReviewHash` forwarding, payment/disbursement separation badges, and self-approval SoD guards.

## [Unreleased] — Phoenix phase 06 part 2 of 4: Payroll Maker-Checker, Independent Financial Approval, Retro Adjustments, Reversals & Concurrency (`PHX-025`, 2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements` @ `2401b66` (atop preserved uncommitted Phase 02–06 Part 1 and Groq Parts 01–03 work); not pushed or deployed; no schema migration required.
Report: [`docs/project-phoenix/phase-06/part-02/05-PART-02-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-02/05-PART-02-COMPLETION-REPORT.md).

### Added
- **Pure maker-checker domain helper (`PHX-025`):** Added `backend/src/modules/hrms/domain/payroll-maker-checker.ts` (`assertPayrollMakerCheckerIndependence`, `computeRetroReviewPayloadHash`, `assertRetroReviewPayloadMatches`, `deterministicPayrollEventId`).
- **Live authority lock helper:** Added `HrmsAccessService.lockAndReassertPayrollAccess(tx, ...)` (`backend/src/modules/hrms/services/hrms-access.service.ts`) wrapping `AuthorizationService.lockActorAuthority` inside financial decision transactions.
- **Two-step retro & reversal API endpoints & strict DTOs:** Added `POST /retro-adjustments`, `PATCH /retro-adjustments/:adjustmentId`, `POST /retro-adjustments/:adjustmentId/cancel`, `POST /runs/:runId/reversal/decide`, and `POST /runs/:runId/reversal/cancel` (`hrms-payroll.controller.ts`, `hrms-payroll.dto.ts`, `hrms-part10.dto.ts`).
- **Verification & documentation suites:** Added `backend/test/unit/hrms/payroll-maker-checker-part02.spec.ts` (`5/5`), `backend/test/e2e/payroll-maker-checker-part02-postgres.e2e-spec.ts` (`MC-01..10`, `RETRO-01..08`, `REV-01..10`, `CT-01..11`, `FAIL-01..06`, `SEC-01..10`, `§46` A/B/C: `4/4`), `web-frontend/tests/unit/phx025-payroll-maker-checker.test.ts` (`4/4`), and `docs/project-phoenix/phase-06/part-02/{01..05}.md`; updated canonical `PHX-025` registries to `VERIFIED_FIXED`.

### Fixed
- **Maker-checker separation of duties & conflict of interest (`PHX-025`):** Removed `HRMS_PAYROLL_PREPARE` from `HrmsPayrollRunsService.decideRetroAdjustment` (strictly `HRMS_PAYROLL_APPROVE` only); removed implicit workspace-owner self-approval bypasses (`!auth.isOwner`, `ws?.ownerId !== actorId`) from `approveRun` and `reconcileApprovalOutcome` (fail-closed pending Founder decision `FD-02`); enforced person-level `User.id` SoD (`403 PAYROLL_MAKER_CHECKER_VIOLATION`) and affected-employee conflict-of-interest (`403 SELF_APPROVAL_DISALLOWED`) across retro adjustments, retro reversals, and full payroll-run reversals.
- **Two-step pending reversals, transactional atomicity & concurrency safety:** Converted `reverseRetroAdjustment` and `reverseRun` into non-mutating pending requests (`PENDING_REVIEW` / `PENDING_APPROVAL`) with independent approval required before compensating postings; added deterministic sorted advisory locks (`acquireSortedRetroLocks`, `acquireSortedRunLocks`), atomic conditional source reversal claims preventing duplicate reversals, reviewed-payload hash binding (`409 REVIEWED_PAYLOAD_MISMATCH`), terminal-state conflict protection (`409 RETRO_ALREADY_DECIDED` / `PAYROLL_REVERSAL_ALREADY_DECIDED`), in-TX `HrmsAuditService.logInTx` & deterministic-ID `OutboxEvent` writes, premature replacement run blocking (`409 ORIGINAL_RUN_NOT_REVERSED`), `resolveVisibleEmployeeIds` scoping on `listRetroAdjustments` / `previewRetroAdjustmentValuation`, and `reversalOfId: null` guard in `AttendanceReconciliationService`.
- **Minimal Web UI updates:** Updated `web-frontend/src/lib/api/hrms-payroll.api.ts`, `hrms.api.ts`, and `src/app/hrms/payroll/runs/page.tsx` with self-approval UI disablement (`useAuth()`), `Approve reversal` / `Reject reversal` actions passing `expectedSnapshotHash`, and `expectedReviewHash` payload binding on retro review decisions.

## [Unreleased] — Phoenix phase 06 part 1 of 4: Payroll Run Lifecycle, Payslip Identity, Finalization Idempotency & Concurrency (`PHX-024`, 2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements` @ `2401b66` (atop preserved uncommitted Phase 02–05 and Groq Parts 01–03 work); not pushed or deployed; no production migration executed.
Report: [`docs/project-phoenix/phase-06/part-01/05-PART-01-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-01/05-PART-01-COMPLETION-REPORT.md).

### Added
- **Schema & additive migration (`PHX-024`):** Added `@@unique([workspaceId, payrollRunId, employeeId])` on `HrmsPayslip` (`backend/prisma/schema.prisma`), forward migration `backend/prisma/migrations/20270129000000_phx024_payslip_issuance_identity/migration.sql` (index-only, zero data mutation), and reversible rollback `backend/prisma/rollbacks/20270129000000_phx024_payslip_issuance_identity.down.sql`.
- **Pure payslip identity module:** Added `backend/src/modules/hrms/domain/payroll-payslip-identity.ts` (`buildCandidatePayslipNumber`, `classifyPayslipUniqueConstraintError`, `sanitizePayslipToken`, `sanitizePayslipPdfFilename`).
- **Transactional audit helpers:** Added `HrmsAuditService.logInTx(tx, input)` and `logSecondary(input)` (`backend/src/modules/hrms/services/hrms-audit.service.ts`).
- **Verification & documentation suites:** Added `backend/test/unit/hrms/payroll-payslip-identity-part01.spec.ts` (`9/9`), `backend/test/e2e/payroll-payslip-identity-part01-postgres.e2e-spec.ts` (`PAY-01..13`, `CT-01..09`, `SEC-01..08`, `§31`, `§40`, `§42`), `backend/test/e2e/payroll-payslip-migration-part01-postgres.e2e-spec.ts` (`MIG-01..10`), `web-frontend/tests/unit/phx024-payroll-payslips.test.ts` (`5/5`), and `docs/project-phoenix/phase-06/part-01/{01..05}.md`; updated canonical `PHX-024` registries to `VERIFIED_FIXED`.

### Fixed
- **Multi-run & post-reversal payslip collision (`PHX-024`):** Anchored visible payslip numbers to immutable payroll run identity (`PS-<runNumber>-<employeeCode>` with deterministic `runId` fallback on visible-number collision) and isolated `P2002` handling with PostgreSQL `SAVEPOINT`s inside `HrmsPayrollRunsService.finalizeRun` so `REGULAR`, `OFF_CYCLE`, and post-reversal replacement runs coexist cleanly within one pay period without overwriting or renumbering historical payslips.
- **Finalization & publication idempotency and concurrency safety:** Serialized payroll run mutations/finalization/publication/reversal with dual-key PostgreSQL advisory locks (`hrms_payroll_run`, `hrms_payroll_period`, `hrms_loan`); converted expense, arrear, retro, and loan repayment settlement inside `finalizeRun` to atomic conditional claims with ownership count verification (`409 PAYROLL_FINANCIAL_ITEMS_ALREADY_CONSUMED`); moved `PAYROLL_RUN_FINALIZED` audit and deterministic-ID `OutboxEvent` writes into the finalization transaction (zero duplicates on retry); restricted `publishRunPayslips` to newly published rows (`isPublished: false`) preserving `publishedAt` and preventing duplicate notifications; rejected finalizing/publishing/bank-exporting `REVERSAL` runs.
- **Reversed-run financial totals, self-service visibility & export scope:** Excluded `runType: 'REVERSAL'` from active net pay aggregates in `HrmsPayrollRunsService.calculateRun` (`ytdPriorItems`), `HrmsWorkforceIntegrationService`, `HrmsAnalyticsService.getDashboard`, and `HrmsPayrollPdfService.generateSalaryStatementPdf`; added `payrollRunId` filtering and immutable run identity metadata across `HrmsPayrollController`, `HrmsPayrollRunsService`, `MyWorkplaceService`, `HrmsSelfServiceService`, and `HrmsPayrollPdfService`; enforced `resolveVisibleEmployeeIds` employee scope across `getRunDetail`, `getRunReport`, and `exportBankTransferAdvice`; applied minimal Web UI updates across `hrms-payroll.api.ts`, `payslips/page.tsx`, `runs/page.tsx`, `MyWorkplacePayBenefitsPanel.tsx`, and `hrms/me/page.tsx`.

## [Unreleased] — Groq integration Part 03 of 04: structured intelligence, tools, vision (2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements`; not deployed. Report: [`docs/product/GROQ_PART_03_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_03_REPORT.md).

### Added
- Capability-aware structured output (strict schema / JSON object / permitted text extraction) with `meta.outputStrategy`.
- Provider-neutral tool calling and image content for Groq and OpenRouter; server-owned read-only tool registry; `POST /workspaces/:id/ai/ask` (`assistant.ask`).
- Vision with validated, metadata-stripped images; `PUT /platform/ai/providers/intelligence` (tools/vision switches and limits, off by default).
- `POST /workspaces/:ws/tasks/:taskId/proofs/ai-summary` (`tasks.ai_proof_summary`, advisory) and `POST /workspaces/:ws/hrms/payroll/expenses/ai-extract` (`hrms.ai_expense_extract`, draft only).
- Idea `assumptions` and invented-figure `reviewNotes`; task-draft `UNKNOWN_ASSIGNEE`, `PROJECT_NOT_AVAILABLE`, `DEPARTMENT_NOT_AVAILABLE` warnings.

### Changed
- Truncated structured answers are rejected; Groq receives a strict schema without undocumented keywords (server still validates all).
- HRMS recruitment AI requests carry protected-characteristic and no-decision safeguards.

### Security
- Tool identity from the authenticated context only; per-execution permission checks; bounded rounds, results, time and spend; image requests cached per user and logged as hashes only.

## [Unreleased] — Groq integration Part 02 of 04: voice intelligence (2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements`; not deployed. Report: [`docs/product/GROQ_PART_02_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_02_REPORT.md).

### Added
- Groq speech: multipart transcription with segment timestamps, explicit English translation (`POST /workspaces/:id/ai/translate-audio`), opt-in text-to-speech (`POST /workspaces/:id/ai/speech`, `PUT /platform/ai/providers/speech`); per-unit admin prices (audio hour, million characters).
- Voice-comment transcript retry and edit (`POST …/transcript/retry`, `PATCH …/transcript`), segments, original transcript, background transcription for long notes; web and mobile UI for them.
- Bengali voice language; Hinglish romanised style prompt; audio MIME allowlist and PCM WAV codec check; duplicate-recording single-flight.
- Migration `20270128000000_groq_voice_intelligence` (widens `ai_models_kind_check`; voice-comment transcript columns).

### Changed
- A spoken first name shared by several members is no longer auto-assigned; the draft lists the candidates (WhatsApp asks who).

### Fixed
- Groq catalog sync would have failed on real model lists containing TTS/guard models (Part 01 kind check).

## [Unreleased] — Groq integration Part 01 of 04: multi-provider AI infrastructure (2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements`; not deployed. Report: [`docs/product/GROQ_PART_01_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_01_REPORT.md).

### Added
- Groq as a second AI transport behind `AiEngineService`: `GroqClient` (chat completions, model discovery, Bearer auth, timeouts, AbortSignal, trusted-host check, strict response validation, `x_groq.id`, cached tokens, timings), provider transport contracts and registry, `OpenRouterTransport` adapter.
- Provider-namespaced Groq catalog (`groq:<id>`) with capability metadata, admin prices with source and snapshots, availability without deletion.
- Per-provider encrypted platform and workspace (BYOK) keys with hint, status, verification, rotation and disable metadata.
- Provider routing (`AUTO`/`OPENROUTER`/`GROQ`), cross-provider and text paid-fallback authorisation, per-feature route overrides, provider-scoped circuit breaker.
- `ai_request_attempts` per-attempt attribution; `transport_provider`, `provider_request_id`, `uncertain_cost_nanos`, `usage_uncertain` on `ai_requests`.
- 14 platform endpoints under `/api/v1/platform/ai/providers`; `GROQ_API_KEY`, `GROQ_API_BASE` in `.env.example`.
- Migration `20270127000000_groq_provider_foundation` (additive; widens the `cost_source` check to allow `UNKNOWN`).

### Fixed
- Partial updates of platform, workspace and control-center AI settings no longer reset unsent fields to defaults.

## [Unreleased] — Phoenix phase 05 part 4 of 4: Offline Attendance, QR/Permissions, Authenticated CSV Downloads (`PHX-035`, `PHX-036` partial) & Final Phase 05 Reconciliation (2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements` @ `2401b66` (atop uncommitted Phase 02–05 part 3 work). No Prisma schema/migration changes, no new npm dependencies, and no production deployment/migrations run.
Report: [`docs/project-phoenix/phase-05/part-04/06-PHASE-05-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-04/06-PHASE-05-COMPLETION-REPORT.md).

### Fixed
- **Mobile offline persistence, deduplication & session/workspace isolation:** Updated `outboxQueue.ts` (single-flight `loadPromise`, atomic write-before-memory commit `commitItems`/`commitReceipts`, per-account `auth_required` pause/resume, `getPendingForAccountCount`, `clearForAccount`), `syncEngine.ts` (executor crash recovery, exponential backoff `15s * 2^(n-1)` max `8` retries, `'reauth_required'` pause, predecessor `attendanceHaltedInScope` blocking), `attendanceOfflineService.ts` (`401`/`REAUTH_REQUIRED` classification), `SessionManager.ts` & `navigation/index.tsx` (explicit sign-out per-account wipe vs expiry preservation + foreground sync), `AccountHomeScreen.tsx` & `DevicesScreen.tsx` (pending punch sign-out warnings), `useTodayAttendance.ts` & `MobileFieldDutyPanel.tsx` (`generateUuidV4()`, storage-error refusal, single `occurredAt` capture), `TodayAttendanceCard.tsx` (`canInitiatePunch`, offline policy gating, `authRequiredOfflineCount`), and `i18n/index.ts` (`'sync.authRequired'`).
- **Backend offline replay determinism & predecessor ordering:** Updated `AttendanceService.syncOfflineEvents` (`backend/src/modules/hr/services/attendance.service.ts`) with lifecycle event sorting, `maxOccurredAtSkewMs: 1_000`, `verificationStatus` preservation across `DUPLICATE_IDEMPOTENT`/`P2002` retries, and `failedCheckInDates` `PREDECESSOR_PUNCH_FAILED` guards.
- **QR native capability honesty & permission recovery:** Updated `AtmpQrScannerModule.kt`, `AtmpCameraModule.kt`, `AtmpLocationModule.kt`, `AtmpMediaAndLocationModules.swift`, `AtmpNativeBridge.m`, `attendanceCaptureAdapter.ts`, `locationAdapter.ts`, `attendancePermissions.ts`, `verification.ts`, and `TodayAttendanceCard.tsx` with non-prompting capability/permission status (incl. Android/iOS `"approximate"` location), `scanInProgress` single-flight locks, `viewDidDisappear` AVFoundation teardown, structured cancel/denial results, `AppState` `'active'` Settings recovery, and single-flight UI scan guards while keeping Android ML Kit/CameraX strictly `MISSING_PROPOSED_SDK`.
- **Web authenticated CSV downloads (`PHX-035`) & export precision:** Hardened `apiDownloadBlob`, `parseContentDispositionFilename`, and `triggerBrowserBlobDownload` in `web-frontend/src/lib/api/client.ts` (in-memory `accessToken`, `401` single refresh retry, `workspaceEpoch` abort discard, `INVALID_BINARY_RESPONSE` for HTTP `200` HTML/JSON errors, traversal-safe filenames, deferred `revokeObjectURL`); wired `hr.api.ts`, `AdjustmentLedgerPanel.tsx`, `ImportWizardPanel.tsx`, and `operations/page.tsx` with `employeeId`/`from`/`to` filters, `AbortSignal`, and double-click locks; preserved signed numeric cells in `attendance-operations.domain.ts` (`sanitizeSpreadsheetCell`) and added `workMinutesDelta` / `payableUnitsDelta` columns in `attendance-operations.service.ts` (`exportAdjustmentsCsv`).

### Added
- Integration & regression tests: `backend/test/e2e/attendance-offline-part04-postgres.e2e-spec.ts` (`5/5` PASS), `backend/test/e2e/attendance-qr-part04-postgres.e2e-spec.ts` (`2/2` PASS), `backend/test/e2e/attendance-final-reconciliation-part04-postgres.e2e-spec.ts` (`1/1` PASS), `mobile-frontend/tests/unit/part13-attendance/phx036-offline-sync.test.ts` (`6/6` PASS), `mobile-frontend/tests/unit/part13-attendance/phx036-qr-and-permissions.test.tsx` (`4/4` mocked bridge PASS), `web-frontend/tests/unit/phx035-csv-downloads.test.ts` (`4/4` PASS), plus live Chromium verification (`BROWSER-01..10`: `10/10` PASS), documentation suite `docs/project-phoenix/phase-05/part-04/{01..06}.md`, and registry updates (`PHX-035` -> `VERIFIED_FIXED`, `PHX-036` -> `PARTIALLY_FIXED`, `PHX-009`/`PHX-028` updated).

## [Unreleased] — Phoenix phase 05 part 3 of 4: Decimal precision, reconciliation & migration safety (2026-12-16)

Uncommitted on `fix/bugs-and-misc-improvements` (atop uncommitted Phase 02–05 part 2 work). Runtime Decimal arithmetic & serialization fixes + verification suites (`PHX-028` precision facet **VERIFIED_FIXED**; location retention facet kept **OPEN** -> `PHX-028` **PARTIALLY_FIXED**). No production migration run; no npm dependency changes.
Report: [`docs/project-phoenix/phase-05/part-03/05-PART-03-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-03/05-PART-03-COMPLETION-REPORT.md).

### Fixed
- **Attendance & leave fractional precision (`4dp`):** Eliminated native JS binary float math and premature 2dp rounding on hourly leaves (`1h/8h = 0.125`) and attendance units across `attendance-calculator.ts`, `workforce-calculator.ts`, `leave.service.ts`, `hrms-leave.service.ts`, `attendance-calendar.domain.ts`, and `attendance-calendar.service.ts`; added `@Min(0)` on `CreateWorkforceRequestDto.compOffDays`.
- **Adjustment, retro & allowance precision:** Standardized `payableUnitsDelta` and post-lock `HrmsPayrollRetroAdjustment` deltas (`deltaPayableDays`, `deltaLopDays`, `deltaOvertimeHours`) to exact 4dp/2dp `Decimal` arithmetic across `attendance-reconciliation.service.ts` (also removing `Number.EPSILON` pay estimation), `attendance-operations.service.ts`, `attendance-policies.service.ts`, `attendance.service.ts`, and `hrms-shifts-holidays.service.ts`.
- **Payroll accumulation, period snapshots & UTC-midnight `calendarDays`:** Removed premature per-day 2dp rounding in `HrmsPayrollRunsService.calculateRun` (so paired `0.125 + 0.125` sums to `0.25` before period boundary), converted F&F / `reverseRetroAdjustment` (`D(...).negated()`) & `HrmsAttendancePeriodService` / `hrms-attendance-integration.domain.ts` loops to `Decimal`, and fixed the `+1` `calendarDays` off-by-one bug (`23:59:59.999Z` `Math.round`) across `hrms-payroll-runs.service.ts`, `hrms-workforce-integration.service.ts`, `hrms-employees.service.ts`, and `hrms-self-service.service.ts`.
- **Self-service portal serialization (`IT-11`):** Applied `@UseInterceptors(DecimalNumberInterceptor)` to `HrmsPortalAdminController` (`GET /hrms/me/portal`) so Prisma `Decimal` attendance/leave fields serialize as JSON numbers cleanly while `HrmsPayrollInput` / `HrmsPayrollRunItem` retain explicit numeric-string contracts.

### Added
- `backend/src/modules/hr/domain/attendance-precision-reconciliation.ts` (independent Level 1–6 reconciliation verifier & restartable bounded cursor backfill helper), `backend/test/unit/hr/attendance-leave-decimal-part03.spec.ts` (`11/11` PASS), `backend/test/e2e/attendance-decimal-part03-postgres.e2e-spec.ts` (`7/7` PASS on PG16), disposable migration rehearsal (`MIG-01..10`), `docs/project-phoenix/phase-05/part-03/{01..05}.md`, and `PHX-028` facet-split updates across canonical registries (`PARTIALLY_FIXED`).

## [Unreleased] — Phoenix phase 05 part 2 of 4: attendance adjustments, missing punches & PHX-009 (2026-12-15)

Uncommitted on `fix/bugs-and-misc-improvements` (atop uncommitted Phase 02–05 part 1 work). No Prisma schema/migration or npm dependency changes.
Report: [`docs/project-phoenix/phase-05/part-02/04-PART-02-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-02/04-PART-02-COMPLETION-REPORT.md).

### Fixed
- **Adjustment lifecycle, missing-punch validation & queue scoping:** Added optional `idempotencyKey` to `CreateAttendanceCorrectionDto`, `SubmitManualAttendanceV3Dto`, `ResolveMissingPunchDto`, and `CreateAttendanceDisputeDto`; enforced single-punch ordering against existing punches & future-time checks inside `runWithEmployeeLock`; scoped `getOperationsOverview`, `getMissingPunchQueue`, `listUnifiedApprovals`, and `getUnifiedApprovalDetail` via `tryApproverScope`/`isEmployeeInScope`; fixed `AttendanceSession.durationMinutes` field name and stopped swallowing ledger write failures; moved `recalculateEmployeeDay(..., { prismaTx })` and ledger creation inside atomic advisory-locked transaction in `HrmsShiftsHolidaysService.reconcileWorkforceRequest` (removing hardcoded `480` fallback); enforced `{ employeeId }` period locks across manual/dispute/resubmit/withdraw/reversal/non-approved paths.
- **Approval provenance & transactional rollback recovery (`CT-08`):** Added `synchronousLinkedDecide` (`AsyncLocalStorage`) in `approval-support.ts` / `linked-approval.helper.ts` to suppress duplicate inline outbox dispatch during synchronous linked decisions; queued `HRMS_WORKFORCE` approval actions under `run.actorId` (`approval-engine.service.ts` & `approval-actions.service.ts`); updated `HrmsWorkforceCoordinatorService` & `AttendanceOperationsService` to propagate `event.actorId` and surface `hrms.approval.apply` failures; added `approvalDecision.approverId` fallback and `CT-08` recovery guards; added `lockActorAuthority` live scope re-check inside decision transactions (`CT-06`).
- **Timesheet visibility & approved entry immutability (`PHX-009`):** Extracted `resolveVisibleTimeUserIds` (`time-visibility.helper.ts`) and intersected `TIME_TRACKING_READ` + task/project visibility across `TimeTrackingService.listTaskTimeEntries`, new direct lookup `GET /time-tracking/time-entries/:entryId` (`getTimeEntry`), `AnalyticsService.getPersonalAnalytics`, `ProjectsService.{getProjectOverview, getProjectWorkload, getProjectReports}`, `WorkloadService.getWorkloadOverview`, `DashboardStatisticsService`, and `ApprovalQueryService.details`; serialized `updateTimeEntry`, `deleteTimeEntry`, and `decideTimeEntryApproval` with `runWithTimeEntryLock` (`FOR UPDATE`), conditional `NOT_APPROVED_BY_REVIEWER` / `PENDING_APPROVAL` updates (`CT-04`, `CT-05`), `endedAt > startedAt` validation, decision metadata in `revisionHistory`, and `this.audit?.logEvent?.(...)` optional chaining.
- **Minimal UI compatibility & compile fix:** Updated Mobile `TimeEntrySchema` / `TimeTrackingSection.tsx` and Web `UnifiedApprovalCenterPanel.tsx` / `TaskDetailDrawer.tsx` to clear stale state, hide delete on reviewer-approved entries, and refresh on conflict/failure; added null-safe guard in `tasks.service.ts:2302` (`(!linked?.id || !hiddenBelow.has(linked.id))`).

### Added
- `backend/src/modules/time-tracking/helpers/time-visibility.helper.ts`, `backend/test/unit/hr/attendance-adjustments-part02.spec.ts` (`5/5`), PG16 integration & concurrency suite `backend/test/e2e/attendance-adjustments-time-part02-postgres.e2e-spec.ts` (`13/13`), extended `backend/test/unit/time-tracking.service.spec.ts` (`7/7`), and `docs/project-phoenix/phase-05/part-02/{01..04}.md`; marked `PHX-009` verified fixed in `audits/full-project-reaudit/23_CONSOLIDATED_FINDINGS_REGISTRY.md`.

## [Unreleased] — Integrations & Administration premium UI upgrade (2026-12-15)

Committed `2401b66`, live via `beastzmartin/web-frontend` `main` `104f638`. Web only; no API, schema, route, permission or dependency change.

### Fixed
- `/my-workplace` had no layout and rendered without the sidebar and header; added `app/my-workplace/layout.tsx` (ProtectedRoute + AppShell).

### Changed
- **Shared premium kit** (`web-frontend/src/components/premium/kit.tsx`): ambient dot-grid and mesh canvas, page hero with breadcrumbs and squircle icon badge, tinted stat cards with watermark icons, recessed segmented tabs with counts, status pills, progress ring and track, empty states. Colours come from theme tokens.
- **Integrations** (All, Connected, Activity logs, Settings, WhatsApp assistant): hero headers; live KPI cards (available, connected, healthy, need attention); category pills with counts and `/` to search; premium integration cards with gradient Connect action; health pills that pulse when healthy; Connected table with scope pills and action icons; Activity as a timeline with outcome badges and outcome pills; usage table with share bars; assistant settings as titled cards with monthly figures as stat cards. Brand marks unchanged.
- **Administration**: Workspaces (KPI cards that filter, pill tabs, cards with brand-colour accent and owner pill), Workspace settings (hero, pill section tabs, premium cards, billing tiles), Tasks settings (hero with save-state pills, scope bar, pill nav), Billing (tinted subscription ledger, premium surfaces), Notification Command Center (hero, icon pill nav, panels, status pills, empty states), Add member dialog (tinted method cards, "Fastest" tag, gradient-topped sheet).
- Shared `admin/kit` (header icon, panel shadow, pill `Tabs`, gradient `Meter`, focus ring) and `integrations/kit` (pill `StatusLamp`, `rounded-xl` inputs, gradient `Toggle`) also restyle the platform-admin pages and integration drawers that use them.

### Verification
- `tsc --noEmit` 0 errors in `src/`+`tests/`; `npm test` 73/73 suites, 330/330; `next build` (local Next 14.2.35) compiles, its type step stops on the known missing `@opennextjs/cloudflare` (PHX-037) and on stale `.next-location-qa`/`.next-notif-qa` type dirs listed in `tsconfig.json`. Signed-in browser check at 1440 px against a local backend on `task_management_phx05_test`: all 10 pages plus the Add member dialog. Dark mode, phone width and populated data (connections, activity, invitations) not checked.

## [Unreleased] — Phoenix phase 05 part 1 of 4: attendance core, shift resolution, work-date & concurrency (2026-12-15)

Uncommitted on `fix/bugs-and-misc-improvements` (atop uncommitted Phase 02–04 work). Backend + isolated verification suites only; no Prisma schema/migration, dependency, or API contract changes.
Report: `docs/project-phoenix/phase-05/part-01/04-PART-01-COMPLETION-REPORT.md`.

### Fixed
- **Shift, office timing & DST resolution:** Updated `resolveEffectiveShift` and `mergeShiftAndAttendancePolicy` so synthetic `DEFAULT_WS` honors `WorkspaceSettings.attendanceRules`; upgraded `localDateTimeInTzToUtc` to two-pass DST convergence; eliminated server-UTC date defaults across `attendance.service.ts`, `attendance-operations.service.ts`, `hrms-shifts-holidays.service.ts`, `hrms-attendance-period.service.ts`, and `my-workplace.service.ts`.
- **Overnight work-date integrity:** Fixed `resolveOperationalDateKeyForEmployee` to preserve pinned overnight `shiftId`/`shiftVersion` across mid-shift roster swaps and prevent fresh morning `CHECK_IN` past yesterday's shift end from mis-binding to yesterday.
- **Employee locking, punch ordering & idempotency:** Upgraded `runWithEmployeeLock` to dual-key PostgreSQL `pg_advisory_xact_lock(hashtext('att:' + ws), hashtext(empId))` without error suppression; sampled server `now` and validated `findIdempotentPunchRecord` payload consistency (`eventType`, `workMode`, `clientEventId`, `occurredAt` -> `IDEMPOTENCY_CONFLICT`) inside the lock; enforced `CHECKOUT_BEFORE_CHECKIN`, `BREAK_END_BEFORE_START`, and active employee/membership checks (`ensureEmployeeRecord`, `ingestBiometricWebhook`).
- **Finalized payroll protection:** Extended `isDatePeriodLocked` to enforce finalized non-reversed `HrmsPayrollRun` coverage (`{ employeeId }` aware) across punches, breaks, `approveAttendance`, bulk `APPROVE_RECORDS`, `resolveDiscrepancy`, and `resolveMissingPunch`; propagated `options?.prismaTx` to `outbox.recordEvent` in `recalculateEmployeeDay`.

### Added
- `backend/test/unit/hr/attendance-core-part01-shift-tz.spec.ts` (`UT-01`..`UT-07`, `UT-11`), `backend/test/unit/hr/attendance-core-part01-lifecycle.spec.ts` (`UT-08`..`UT-10`, `UT-12`), and PostgreSQL 16 integration/concurrency suite `backend/test/e2e/attendance-core-part01-postgres.e2e-spec.ts` (`IT-01`..`IT-10`, `CT-01`..`CT-09`).
- `docs/project-phoenix/phase-05/part-01/{01..04}.md` documenting baseline, shift/work-date, punch integrity/concurrency evidence, and Part 5.2 handoff (`PHX-028` and `PHX-036` kept partial; `PHX-035` deferred to Part 5.4).

## [Unreleased] — Phoenix phase 04: task lifecycle, approvals and evidence (2026-12-15)

Uncommitted on `fix/bugs-and-misc-improvements`. Backend only; one additive migration (`20270126000000`), no dependency, environment or contract change.
Report: `docs/project-phoenix/phase-04/12-PHASE-04-COMPLETION-REPORT.md`.

### Fixed
- **New tasks (PHX-020):** checklists and dependency links sent with a task are saved in the same transaction as the task and its approval hold. A failure leaves no task; a retry with the same key creates it once, complete.
- **Completion rules (PHX-021):** a save that carries proof, location or client rules is written only if nobody changed the task since it was checked, so an old form cannot switch tightened rules back off (409 `TASK_VERSION_CONFLICT`).
- **Completion vs proof review (PHX-021):** a completion and a rejection of the same proof can no longer both succeed.
- **Checklist proof (PHX-023):** proof from a person the item was just taken from is refused (409 `CHECKLIST_ITEM_CHANGED`); the same proof delivered twice is stored once.

### Fixed (owner decisions of 15 Dec)
- **Client sign-off after a reopen (PHX-022, FD-P4-1):** approvals of an earlier completion cycle no longer count for reopened work; an answer to an earlier request is refused (409 `CLIENT_APPROVAL_STALE`). Needs migration `20270126000000_phx022_client_approval_cycle` (one nullable column).
- **Repeat rule and reminders (FD-P4-2):** saved with a new task or not at all; a failure no longer leaves a task without them.
- **Checklist review (FD-P4-3):** the review queue and review follow the item's assignee; the assignee cannot approve their own item; a reassignment during a review refuses it.
- **Completion vs rule change:** a completion is refused (409 `COMPLETION_CYCLE_CHANGED`) when proof, location or client rules, or the client sign-off, change while it runs.
- **Milestones:** completing a milestone twice at once completes and announces it once; a client request that arrives first refuses the completion.

### Known
- Rows from before the new column count as cycle 1 only; see `docs/project-phoenix/phase-04/10-DATA-INTEGRITY-AND-MIGRATION.md` for a read-only check.

## [Unreleased] — Phoenix phase 03: authentication, roles and membership (2026-12-15)

Uncommitted on `fix/bugs-and-misc-improvements`. Backend only; no migration, dependency, environment or contract change.
Report: `docs/project-phoenix/phase-03/10-PHASE-03-COMPLETION-REPORT.md`.

### Fixed
- **Role grants (PHX-013):** creating, editing, cloning or resetting a role, bulk role assignment, personal overrides and organization roles now check the actor's authority again inside the transaction, with the actor's membership and role rows locked. A demotion committed while a grant was being saved can no longer let it through.
- **Suspension (PHX-016):** suspending a member only writes if the membership still has the status that was checked; a removal made meanwhile is kept (409 `MEMBERSHIP_CHANGED`).
- **OTP (PHX-017-A):** a code check that loses to a resend now answers `OTP_REPLACED` instead of "too many attempts" or "already used".
- **Startup (PHX-018):** the R2 storage migration script validates the environment like the API.

### Added
- `test/e2e/phoenix-phase03-concurrency-postgres.e2e-spec.ts` (C03–C06, C08, C09 on PostgreSQL; 6 of 13 fail on the previous code) and `test/unit/phx012-throttle-boundary.spec.ts` (exact one-minute boundary).
- `docs/project-phoenix/phase-03/` (10 documents and startup evidence); registry rows PHX-012…019 updated.

## [Unreleased] — Dashboard SaaS Visual & Widget Upgrade (2026-12-15)

Committed on `fix/bugs-and-misc-improvements` @ `e701af6` and synced to `beastzmartin/web-frontend` `main` (`c9edb72`). Web only; zero backend, API contract, Prisma schema, permission, or dependency changes.

### Added
- **Modular Operational Widgets (`DashboardOperationalWidgets.tsx`)**: Added 4-column responsive `DepartmentOverviewWidget` bento grid (top gradient strips, rounded icon badge, real member `AvatarStack` + 0-state preservation, completion progress bar, proportional task micro-bar, and workload pill), `ProjectHealthWidget` (SVG circular progress ring, `On-Track`/`Warning`/`Steady`/`Delayed` status pills, relative timestamp, lazy `ProjectFormModal` `+ Create Project` CTA in populated & empty states), `TeamWorkloadWidget` (horizontal capacity bar + `Optimal`/`Balanced`/`Busy`/`Heavy Load` pills), `ApprovalReviewQueueWidget` (tinted category badges, clickable attachment/details preview dialog, permission-gated inline Approve/Reject with inline reason prompt), `OperationsHealthWidget` (WhatsApp/Email cards with API-backed `role="switch"` toggles / `/integrations` Configure action and gradient `Manage` suite bar), and `RecentActivityFeedWidget` (color-coded event icon, descriptive action label, inline actor pill, tabular timestamp).

### Changed
- **Global Canvas, Elevation & Top Navbar**: Tuned `:root` canvas (`#F8FAFC` / `#F6F8FC`), ambient radial depth (`--canvas-ambient`), layered `--shadow-card` (`0 4px 20px -2px rgba(15, 23, 42, 0.04)`), Indigo→Violet `brand-gradient` (`#6366F1` → `#8B5CF6`), elevated `rounded-2xl` `DashboardSection` cards (`bg-surface/95`, `15px` title + left icon pill + `12px` subtitle + right action link), and refined `Header.tsx` hover/blur/bottom border states.
- **Spline Area & Multi-Layered Donut Charts (`ReportCharts.tsx`)**: Upgraded `VelocityTrendChart` to a multi-series smooth cubic spline area chart with translucent gradient fills, crosshair, floating hover tooltip, and preserved summary stat (`X created · Y done in N days`); upgraded `DistributionDonut` to a multi-layered rounded-cap ring (`Total Tasks`), paired status rows with mini horizontal progress bars, compact pill legend, and **Total Volume / Success Rate** footer.

## [Unreleased] — Dashboard redesign (/dashboard) & web mirror release (2026-12-14)

Committed on `fix/bugs-and-misc-improvements` @ `091cdaf` and synced to `beastzmartin/web-frontend` `main` (`d1ede6c`). Web only; zero backend, API contract, Prisma schema, dependency, or RBAC changes.

### Added
- **KPI cards & route skeleton**: `web-frontend/src/components/dashboards/DashboardKpiCards.tsx` (Tasks-style tinted gradient wash cards with semantic accents, watermark SVG/`Wave`, top-right status pills, bottom accent bar, and `canOpenRoute` gating across all 6 KPI presets + `CommandCenterKpisWidget.tsx` Band 1 alignment) and `web-frontend/src/app/dashboard/loading.tsx` + `DashboardPageSkeleton`.
- **Alerts, SWR cache, shortcuts & tests**: Surface server `overview.alerts` strip with `TONE_CLASSES`, `canOpenRoute` links, and dismiss controls; `queryCache` SWR caching keyed by `[workspaceId, 'dashboard', perspective, permissionRevision, filters]`; `useShortcuts` (`/`, `j`/`k`, `n`, `r`, `e`); and `web-frontend/tests/unit/dashboard-redesign.test.ts`.

### Changed
- **Header, tabs, filter bar & quick actions**: Replaced header card with borderless `PageHeader` and updated `isBrandNewOwner` checklist ("Add member"); upgraded `DashboardViewSwitcher.tsx` to scrollable `border-b` underline tabs with `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard nav; compacted `DashboardFilterBar.tsx` with `data-page-search` and a floating filter popover honoring `supportedFilters` + non-empty options; styled `DashboardQuickActions.tsx` with a single `bg-brand-gradient` primary CTA and lazy modals.
- **Tasks-grade rows, operational widgets & charts**: Upgraded `CustomizableDashboardCanvas.tsx` (`WidgetTaskRow` with `useTaskCompletionAction` optimistic completion/rollback, 2px overdue accent, `data-row-open`, 180 ms hover detail prefetch, `DueLabel`, `AvatarStack`, underline queue tabs, `/my-tasks?mine=MY_WORK` links, workspace-timezone `checkInAt` formatting, `StatusPill` + `ProgressBar` health cards, and live reduced-motion-safe `LiveTimerCard`); upgraded `SmartActionCenterWidget.tsx` priority filter pills and hover prefetch; added interactive hover/focus readouts on `DistributionDonut` (`ReportCharts.tsx`) and `AttendanceDailyTrendBars` (`DashboardCharts.tsx`).
- **AA contrast & code-splitting**: Updated `Badge.tsx` (`success`, `warning`, `destructive`), `DashboardCharts.tsx`, `SmartActionCenterWidget.tsx`, `DashboardQuickActions.tsx`, `DashboardWidgetShell.tsx`, `CommandCenterKpisWidget.tsx`, and `dashboard/page.tsx` to `*-ink` tokens; lazy-loaded `TaskDetailDrawer` and dashboard/quick-action modals via `next/dynamic({ ssr: false })` mounted only when open (`/dashboard/page` First Load JS reduced `333.12 kB -> 256.47 kB` gz in local Next 14 build measurement).

### Removed
- Deleted unused `web-frontend/src/components/dashboards/DashboardRoleViews.tsx` and updated `web-frontend/tests/unit/member-lifecycle.test.ts` to check `CustomizableDashboardCanvas.tsx`.

## [Unreleased] — Project Phoenix Phase 01: Repository Intelligence, Historical Verification & Readiness Audit (2026-12-14)

Docs-only foundational verification audit on `fix/bugs-and-misc-improvements` @ `47d2774edf20eac70ac8e0eb294bf5f87c11ed49` (+ uncommitted Phase 02 remediation tree). Zero source files, migrations, or concurrent developer changes modified.

### Added
- Created canonical Phase 01 engineering deliverables under `docs/project-phoenix/phase-01/` (`01-EXECUTIVE-SUMMARY.md` through `12-PHASE-01-COMPLETION-REPORT.md` plus validated machine-readable `findings-registry.json` & `findings-registry.csv` preserving all `39` canonical findings `PHX-001`–`PHX-039` and adding `4` newly surfaced operational/governance findings `PHX-N01`–`PHX-N04`).
- Updated historical & P0 verification status from real PostgreSQL 16 HTTP E2E runs (`task_management_phx06_test`) and rebuilt diagnostics: **`PHX-001`..`004`, `012`, `020`, `021` (`7/10` P0s)** and `PHX-005`..`011`, `013`..`023`, `039` verified passing locally; **`PHX-024`, `PHX-025`, `PHX-026` (`3/10` Payroll/HRMS P0s)** confirmed `NOT_FIXED` and reproduced live against `backend/dist` + PostgreSQL 16. Overall platform verdict remains **`NO_GO`** pending Phase 02 commit/push (`PHX-N01`), Gate A payroll/finance repairs, OTP vendor documentation (`STATUS: BLOCKED`), Redis/CI/Web build hardening (`PHX-032`, `034`, `037`), and mobile native blocks (`PHX-036`).

## [Unreleased] — Phoenix phase 02: tenant isolation and confidentiality (2026-12-14)

Details and evidence: `docs/audits/phoenix-phase-02/`. Includes migration `20270125000000_phx011_workspace_map_allowance` (additive).

### Security
- Subtasks inherit the privacy of every task above them, in details, lists, search, time, watchers, links, labels, custom fields and approvals (PHX-002).
- Department counters, dashboards, action centre, workspace overview and project workload count only work the reader may open (PHX-003, PHX-004).
- Moving a task follows the same destination rules as copying it, and takes its whole tree along (PHX-001).
- Employee documents can no longer be added through the general upload route; manage scope is checked (PHX-005).
- Labels, watchers, subtask owners, move targets and templates accept only valid references (PHX-006).
- Downloading the activity feed needs `audit.export` (PHX-008).
- Closing a shared report also closes files exported from it, and its link for good (PHX-039).
- Each workspace has its own weekly share of map and address calls, resetting Monday 00:00 UTC (PHX-011).

### Fixed
- An assigned employee sees their own time entries on the task (PHX-009).
- Changing a task's project in the edit form no longer leaves it in the old project's list.
- The employee report has a fixed row order.

## [Unreleased] — Web frontend mirror push (2026-12-14)

### Changed
- The web app at `517e9e4` is pushed to `beastzmartin/web-frontend` `main` (`579e27c`) and live on dash.intellix.bot. Task duplicate and client approval decisions need the matching backend, which is not deployed yet. `AGENTS.md` section 4 records the standing rule.

## [Unreleased] — Tasks page and sidebar redesign (2026-12-14)

Web only. Routes, API contracts, filters, sorting, column resize/reorder and permissions are unchanged. Uncommitted, not deployed.

### Changed
- **Sidebar**: navy surface in light and dark themes (`.sidebar-midnight` tokens in `globals.css`), gradient active item, coloured icons, uppercase group headers, counter pills, Owner pill and a profile card that opens `/account`. The phone drawer matches. "Add person" reads "Add member".
- **Header** (all signed-in pages): workspace tile and breadcrumb replace the app name, workspace status pill, outlined My work, gradient New task.
- **Tasks page**: tinted KPI cards (`TaskKpiCards.tsx`; the curves are ornament, not data), indigo tab underline, colour-coded status pills.
- **Table**: pill status and priority, tagged project and department, name tooltips on assignees, a dashed "+" that opens the task editor when unassigned, indigo checkboxes, larger rows. The actions column is pinned to the right edge.

- **Font**: the web app uses Inter (self-hosted variable file, SIL OFL 1.1) instead of IBM Plex Sans; the unused Plex files are removed. Numbers and IDs stay in JetBrains Mono. The mobile app is unchanged.

### Added
- Purple dot on Inbox when a task was added there since the person last opened the Inbox page (remembered per workspace on the device).

### Fixed
- Esc in the row menu no longer also closes the task drawer behind it, and the menu shows inside native modals.

## [Unreleased] — Task row "more actions" menu clipping fix (2026-12-14)

### Fixed
- The 3-dot menu on task rows (tasks list, table, kanban and task detail) was cut off by the list's `overflow-hidden` container, especially for rows near the bottom of the screen. The menu now renders in a portal with fixed positioning, opens upward when there is no room below, stays within the viewport and follows the trigger on scroll or resize. Web only; no API or migration change.
- The open `⋮` trigger shows a selected background. The menu has a 1px border, a layered shadow, 12px corners and a short fade-in. Esc closes it and returns focus to the trigger. Primary actions are grouped above a divider; the destructive "Move to Trash" action is muted red.

## [Unreleased] — Phoenix section 06: tasks, evidence and approvals (2026-12-14)

Details and the transition table: `docs/audits/PHOENIX_06_TASK_LIFECYCLE_RESULTS.md`. No migration.

### Fixed
- A task, its subtasks and the approval that holds it are saved together, for new tasks, subtasks, copies and tasks that come with a project. Nothing can be started, finished or timed while it is held, subtasks included (PHX-020).
- Copying a task keeps its subtasks, checklists, proof, evidence, location and client sign-off rules, never the proof itself. Copying a task with several proof types no longer fails with a server error.
- Sending the same create or copy again returns the first task. Deliveries at the same moment no longer fail with a server error.
- People hear about a held task when it is approved, not before, and once.
- An assignee can no longer switch off stored proof, evidence, location or client sign-off rules (`403 COMPLETION_RULES_LOCKED`) (PHX-021).
- A client request and a checklist submission are decided once per review cycle (PHX-022).
- Checklist proof comes from the person the item belongs to; a lead's review list shows their own people and is no longer cut off early (PHX-023).
- Task details list only the time entries the reader may see (PHX-009). Owner, checklist people, requesting client and staged files must belong to the workspace (PHX-006).

### Changed
- A request a client sends through the portal waits for approval when new tasks need one.
- Work is signed off when every client who was asked approved it. "All project clients" asks each of them; one rejection is no longer hidden by a later approval.

### Added
- `idempotencyKey` on `POST /tasks/:id/duplicate`, `submissionCount` on the client decision, `actionCapabilities.canChangeCompletionRules`. Web and mobile send the first, the web client portal the second.

## [Unreleased] — Phoenix section 05: sign-in, roles and membership (2026-12-14)

Details, role matrix and deployment checks: `docs/audits/PHOENIX_05_AUTH_RBAC_RESULTS.md`. Uncommitted, not deployed.

### Fixed
- **PHX-012** The request limit window is one minute, not 60 ms. Signed-in traffic is counted per verified session.
- **PHX-013** One delegation rule for grants, clones, resets, assignments, invitation edits and lifted denials, in workspaces and organizations. System role keys are reserved.
- **PHX-014** External clients are restricted everywhere, and can open the files shared with them (the access query named a missing column and failed silently in the file route, search and activity feed).
- **PHX-015** Reactivation, extending expired access, organization reactivation, account creation and invitations decide the seat inside the write.
- **PHX-016** Cached rights are checked against PostgreSQL revisions when Redis is down. Organization role edits and invitation acceptance invalidate before answering. Open links never change an active member.
- **PHX-017** One resend sends one code. Native Google sign-in needs a server-issued single-use challenge (`POST /auth/google/native/start`).
- **PHX-018** `NODE_ENV` is required. Development behaviour needs an explicit `development` or `test`.
- **PHX-019** Project lists, detail and batch checks share one rule. Creating a project gives no lasting access.

### Verification
- Unit and integration: 114 suites, 1284 tests. Real PostgreSQL: 20 suites, 220 tests. Types clean.

---

## [Unreleased] — Phoenix authorization remediation (2026-12-14)

Base commit `d7f9897`. Backend only. Nothing committed, deployed or migrated.

### Fixed
- **PHX-001 / PHX-020** `duplicateTask`: the destination list is resolved inside the source workspace, must be active, and must pass createTask's project checks. The copy's project comes from the list. Project-bound fields reset on a project change. A shared-lock re-read runs in the same transaction as the insert. The creation/assignment approval gate runs before the copy is published, and the copy is withdrawn if the gate fails.
- **PHX-002** `assertTaskReadable`: a subtask's parent project is resolved from storage (workspace-scoped) whenever the caller did not supply a loaded parent. Missing or unreadable parent context fails closed.
- **PHX-003 / PHX-004** Department task and report views and the workload aggregation share one read predicate (TASK_READ scope, project boundary, projectless policy) applied before any count or sum. Workload requires project access and fails closed without it.
- **PHX-005** HR and HRMS employee document writes (upload, new version, delete) check the employee visibility decision before any storage write. Upload and delete audit after success with identifiers only. Storage: metadata-first delete; uploaded object withdrawn if the metadata write fails.
- **PHX-006** (partial) `assertTaskReferencesInWorkspace` checks taskGroup, milestone, approval workflow, labels, watchers and visible clients set-wise in createTask and updateTask. The default approval workflow is checked in the approval policy.
- **PHX-007** (partial) Projectless task lists are visible to their creator, or to workspace-wide task scope. Project attachments: the first version used a query Prisma rejects and never applied; corrected in the section 05 entry.
- **PHX-008** Activity CSV: explicit column allowlist, every cell through `sanitizeCsvCell`, contact details redacted in CSV and JSON, `charset=utf-8` content type.
- **PHX-009** Time entries: listing and workspace totals respect TIME_TRACKING_READ scope (OWN, TEAM, DEPARTMENT, ALL). Entries a reviewer approved are locked against edit and delete through conditional writes; entries that never needed review stay editable (the first version locked those too). Decisions apply only to pending entries.
- **PHX-010** Personal template deletion requires creator ownership. The write is conditional on tenant, scope and creator.
- **PHX-039** Legacy shared-report links resolve only for a currently SHARED report. Refusals are neutral. Disabling a link revokes its token.

### Not done
- **PHX-011** Per-workspace Maps quota: needs a schema change (workspace key on `location_provider_usage`) and a per-plan allowance decision from the owner.
- Report Center share/PDF paths, cached variants, and the PHX-006 dev-store paths: not reviewed or changed.

### Verification
- `tsc --noEmit`: 0 errors. Full backend unit suite: 106 suites, 1242 tests, all pass.
- New `backend/test/unit/phoenix-authz-policy.spec.ts`: 25 tests on synthetic fixtures and doubles. Against a HEAD copy (with the new resolver import and its call removed, since that helper does not exist at HEAD), 23 of 25 fail, which shows they detect the defects.
- Not run: PostgreSQL E2E, HTTP tests, concurrency on a real database, provider calls.

---

## [Unreleased] — Project issue audit (2026-12-14)

### Added
- Targeted project audit (`docs/audits/PROJECT_ISSUE_AUDIT_2026_12_14.md`) with ten prioritized findings, source references, verification evidence and remediation order; synchronized AI memory.
- Verification recorded: backend targeted 38/38; web 317/317; mobile contract/permission drift passed. Full-check and environment limits documented. No runtime code, dependencies, migrations or deployments changed.

---

## [Unreleased] — 2026-12-14 — Mobile Native Platform Readiness & Feature Parity (`DEC-369`)

### Added
- **Android Pure-OS Kotlin Modules & Manifest Configuration** (`mobile-frontend/android/`): Implemented `AtmpNativePackage` (`NativeErrors`, `AtmpAudioRecorderModule`, `AtmpAudioPlayerModule`, `AtmpSpeechRecognizerModule`, Camera2 live front-camera `AtmpCameraActivity` + `AtmpCameraModule`, `AtmpQrScannerModule`, `AtmpLocationService` + `AtmpLocationModule`, `AtmpDocumentPickerModule`, `AtmpDocumentViewerModule`, `AtmpPushModule`, `AtmpScreenPrivacyModule`), `res/xml/file_paths.xml`, runtime permissions, `atmp://` and `https://app.atmp.io` deep-link filters, and `MainApplication.kt` package registration.
- **iOS Swift Native Modules & Expo Config Plugin** (`mobile-frontend/ios/AtmpNative/`, `mobile-frontend/plugins/withAtmpNative.js`, `mobile-frontend/app.json`): Added pure Apple SDK Swift implementations (`AVAudioRecorder`, `AVPlayer`, `SFSpeechRecognizer`, `UIImagePickerController`, `AVCaptureMetadataOutput`, `CLLocationManager`, `UIDocumentPickerViewController`, `QLPreviewController`, `UNUserNotificationCenter` with `AtmpApnsTokenReceived` observer, `AtmpScreenPrivacy`) + `AtmpNativeBridge.m`, Expo prebuild linking plugin (`Info.plist`, `Entitlements`, `withAppDelegate` APNs token forwarding, `XcodeUtils`), and `applinks:app.atmp.io` entitlements.
- **Mobile Infrastructure & Feature Parity Registry**: Added `nativeErrors.ts`, `speechRecognizer.ts` (`VoiceCaptureBar.tsx` & `CommentsTab.tsx`), `documentViewer.ts`, `connectivityState.ts` (captive-portal guard across `useConnectivity.ts`, `syncEngine.ts`, and `useLocationTracking.ts`), `audioRecorder.ts` / `attendanceCaptureAdapter.ts` / `filePicker.ts` structured cancellation & error hardening, `CredentialVault.getVaultSecurityStatus()`, disclosure+Always background location lifecycle (`TrackingEngine`, `useLocationTracking.ts`, `MyTrackingScreen.tsx`), `featureParityRegistry.ts`, and `tests/unit/native-platform-readiness.test.ts` ([docs/architecture/MOBILE_NATIVE_PLATFORM_READINESS_REPORT.md](docs/architecture/MOBILE_NATIVE_PLATFORM_READINESS_REPORT.md)).

## [Unreleased] — 2026-12-14 — Personal Workspace, Analytics, Team Access & Public Project Parity (`DEC-368`)

### Added
- **Personal Billing Separation**: Added `PermissionKey.PERSONAL_BILLING_MANAGE`, `GET/PUT /workspaces/:workspaceId/billing/personal[/consents]`, personal AI credits overview for personal workspace owners, Web `PersonalBilling` reachability on `/billing`, and `backend/test/e2e/personal-team-access-postgres.e2e-spec.ts` + `web-frontend/tests/unit/personal-team-access-parity.test.ts`.
- **Team Access Custom Roles & Non-Impersonating Permission Preview**: Added `GET /workspaces/:workspaceId/team-access/roles` and `GET /workspaces/:workspaceId/team-access/preview` with 8-category access explanations and 4-mode `AccessPreviewPanel` UI (Team tiers, Lead roles, Custom roles, Individual member).
- **Public Project Contributor Request Workflow**: Added `POST /projects/:projectId/membership-request` (with 24h deduplication and manager notifications) plus Web and Mobile request cards (`isExplicitMember`, `membershipPendingRequest`).

### Security & Fixed
- Preserved `ALWAYS_ALLOWED_MODULES` (`billing`, `activity`) for organizational workspaces inside `AuthorizationService.isModuleAllowedForActor()` while keeping `ORGANIZATIONAL_ONLY_MODULES` disabled in `PERSONAL` workspaces; enforced `assertOrgBillingScope()` (`NO_SUBSCRIPTION`) on org billing mutations inside personal spaces.
- Decoupled personal analytics (`/me/analytics`) from organizational `analytics.read` and `reports` module for non-guest/non-client users across Backend, Web, and Mobile (`analytics.personal`).
- Enforced strict `PRIVATE`/`PERSONAL` dashboard isolation in `DashboardsService` (`403 SHARED_DASHBOARD_FORBIDDEN_IN_PERSONAL` in Personal workspaces).
- Tightened non-member `PUBLIC` project access to require `PermissionScope.ALL` on `PROJECT_UPDATE` before granting edit rights, fixed missing `PermissionScope` import in `ProjectAccessService`, and aligned `Notification.createMany()` schema fields in `ProjectCollaborationService`.

---

## [Unreleased] — 2026-12-14 — Bug fixes and contract updates

### Fixed
- **OpenAPI contract** (`contracts/api/openapi.json`): two notification-webhook channel endpoints now correctly declare their `:channel` path parameter (was listed as `parameters: []`); fixes client SDK generation for those routes.
- **Mobile API types** (`mobile-frontend/src/api/generated/openapi.ts`): regenerated from updated contract so TypeScript types for channel endpoints are accurate.

---

## [Unreleased] — 2026-12-14 — My Workplace Employee Self-Service Experience (`DEC-367`)
## [Unreleased] — 2026-12-13 — Permanent backend address

### Changed
- Deployment docs and `deploy-backend.sh` use `https://backend.intellix.bot`; the retired temporary tunnel address is removed.
## [Unreleased] — 2026-12-13 — Next 16 and Cloudflare config on main

### Fixed
- Cloudflare builds from `main` no longer fail with a missing `open-next.config.ts`: the Next 16 / OpenNext branch (DEC-353) is merged into `main`.

---

## [Unreleased] — 2026-12-11 — Mobile Graphite 2.0, More hub and Alerts & wallet

### Added
- **Backend Self-Service API & Registry**: Added `my-workplace.constant.ts` (`resolveMyWorkplaceFeatures` 16-feature registry), `my-workplace.dto.ts`, `my-workplace.service.ts`, and `my-workplace.controller.ts` (`/workspaces/:workspaceId/my-workplace/*`) supporting personal profile self-edit + corrections, attendance + regularizations, shifts + open-shift claims, leave, holidays, payslips + tax declarations, expenses/benefits/loans, assigned asset acknowledgments, non-confidential documents, published policies, HR helpdesk (internal HR notes excluded), encrypted confidential/anonymous grievances (investigation notes excluded), onboarding tasks, training/skills, Unified Request Center (`/requests` reusing existing workflow & approval stages), personal reports, and workspace admin configuration (`GET/PUT /config`).
- **Granular `workplace.*` Permissions & Dual RBAC Resolution**: Registered 8 `WORKPLACE_*` permissions (`PermissionScope.OWN`), mapped plan entitlements in `EntitlementsService`, added `selfServicePermissions` / `workplacePermissions` / `myWorkplace` to `AuthorizationService` & `UserContextService` (`getContext` + `switchWorkspace`), and introduced `HrmsAccessService.assertWorkplaceSelfServiceAccess` bypassing only `hrms.view` and `memberModuleAccess.hrms` without modifying default `MEMBER` or `PROJECT_MANAGER` role templates.
- **Web & Mobile My Workplace UI**: Added Web `/my-workplace` (`page.tsx`, `my-workplace.api.ts`, `my-workplace-access.ts`, 6 self-service panels, and `MyWorkplaceAdminConfigCard` in Settings / HRMS Settings) + Sidebar/Command Palette integration, and Mobile `MyWorkplaceScreen`, `MyWorkplaceSectionViews`, `workplace.*` capabilities (`capabilities.ts`), `MoreHub` group, `WorkspaceHomeScreen` quick tile, `atmp://my-workplace` deep-link support, and navigation recovery rules.
- **Regression Suites**: Added `backend/test/unit/my-workplace.spec.ts`, `backend/test/e2e/my-workplace-security-postgres.e2e-spec.ts`, `web-frontend/tests/unit/my-workplace.test.ts`, and `mobile-frontend/tests/unit/my-workplace-capabilities.test.ts`.

### Fixed
- Unified `UserContextService.buildAccessContract()` across `/me/context` and `/me/context/switch-workspace` so workspace switching returns complete `workplacePermissions`, `myWorkplace`, and `myWorkplaceConfig` state.
- Fixed stale `secCtx.isExternalClientOnly` TypeScript reference in `backend/src/modules/dashboards/services/dashboards.service.ts:78` (`secCtx.accessRestrictions?.isClient` / `memberType`).

## [Unreleased] — 2026-12-13 — Enterprise Mobile Authorization, Deep Linking, Offline Isolation & Navigation (`DEC-366`)

### Security
- Enforced strict `=== 'allowed'` capability evaluation across `capabilities.ts`, `moreHub.ts`, `DirectoryHomeScreen`, `TeamDetailScreen`, `OrganizationInvitationsScreen`, `StructureAdminPanels`, and `WorkspaceHomeScreen`, preventing `'unresolved'` organization checks from granting access and isolating `DirectoryHomeScreen` tabs (`People`, `Departments`, `Teams`) individually.
- Hardened `deepLinkParser.ts` (`?workspaceId=` query parsing and path-vs-query conflict rejection), `targetRoutes.ts` (`attendance.field`, `attendance.ops`, `attendance.team`, `leave.reject`, `leave.decide`, `hrms.managerHub`, `hrms.selfService`, `hrms.directory`, `directory.people`, `search.read`, `dashboard.read`), `TenantNavigator.tsx` (`!states.some(st => st === 'allowed')`), and entry/resource guards across `HrmsEmployeeProfileScreen`, `SearchScreen`, `DashboardScreen`, `TeamAttendanceScreen`, `TaskDetailScreen`, `ApprovalDetailScreen`, `ProjectDetailScreen`, `ReportDetailScreen`, and `IdeaDetailScreen`.
- Added `navigationRecovery.ts` to automatically recover from focused tabs/routes that become unauthorized mid-session, tightened `withMountedScope` (`navigation/index.tsx`), cleared stale snapshots synchronously in `useCachedScopedQuery`, and enforced per-epoch/per-item scope and capability checks across `offlineSyncEngine` and all 5 offline replay services.

### Fixed
- Eliminated `?? true` fail-open UI defaults and aligned contextual delete/edit/pin/review/timer/linked-task actions in `TaskDetailScreen`, `CommentsTab` (including fixing nested reply delete targeting the reply ID instead of the parent comment ID), `FilesTab`, `DiscussionTab`, `ChecklistItemPanel`, `TimeTrackingSection`, and `ApprovalDetailScreen`.
- Hardened attendance verification and UX states (`verification.ts` explicit `=== true` for `TRUSTED_DEVICE` & `NETWORK`, `TodayAttendanceCard` check-out proof gate and offline retry guard, `AttendanceHomeScreen` appeal notice feedback, and `MobileOperationsInboxPanel` per-action flags).

## [Unreleased] — 2026-12-13 — Enterprise Web Authorization, Navigation & UX Hardening (`DEC-365`)

### Security
- Removed `ROUTE_MODULE_FALLBACK` in `web-frontend/src/lib/workspace/route-access.ts` and assigned explicit permissions, modules, personal/guest exclusions, resource scopes, and `accountLevel` access rules across `/alerts-wallet`, `/dashboards`, `/dashboard`, `/notifications`, `/support`, `/affiliate`, `/my-tasks`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/projects`, `/calendar`, `/integrations/*`, `/settings/tasks`, `/attendance/operations`, `/attendance/field`, and `/attendance/reports`.
- Hardened backend `DashboardsService` and Web `/dashboards` (`DashboardsPage`) to eliminate unauthorized automatic creation of workspace-visible dashboards, enforce `dashboard.manage` (`PermissionKey.DASHBOARD_MANAGE`) for shared workspace dashboards and widget mutations, and cleanly separate Personal (`PRIVATE`) vs Shared Workspace (`WORKSPACE`) dashboards.
- Synchronized backend `navigation-registry.constant.ts`, Web `navigation-fallback.ts`, `Sidebar`, `MobileNav`, `Header`, `AppShell`, and `CommandPalette` (`command-palette.ts`) to resolved workspace capabilities: hiding Integrations when disabled/unavailable/unauthorized or in Personal workspaces, blocking plain employees from attendance operations, field workforce console, and Tasks Settings, and gating Quick Actions, Client Portal, and `/search` targets.
- Replaced fail-open `: true` / `!== false` permission fallbacks across `ProjectActionMenu`, `useProjectsHub`, `ProjectsArchivedView`, `projects/[projectId]/page.tsx`, `ProjectCommentsTab`, `ProjectTasksSectionsTab`, `ProjectTeamModals`, `ReportBuilderModal`, and `TaskMoreActionsMenu` (`resolveProjectActionPermissions()`), and gated create/edit/delete/member/reschedule/connection controls across Departments, Tasks views, Calendar, Notification Command Center (`CommandCenter`), and Connected Integrations.

## [Unreleased] — 2026-12-13 — Task Management Security Hardening & UI Capabilities Sync (`DEC-364`)

### Security
- Added server-authoritative 27-flag `actionCapabilities` resolution (`resolveTaskActionCapabilities`) on `GET /tasks/:taskId` and synchronized Web (`TaskMoreActionsMenu`, `TaskDetailDrawer`) and Mobile (`CommentsTab`, `FilesTab`, `TaskDetailScreen`) action visibility.
- Enforced comment and attachment own-vs-moderator deletion (`COMMENT_CREATE`/`ATTACHMENT_CREATE` for own items; `COMMENT_DELETE`/`ATTACHMENT_DELETE` for moderating others' content; `TASK_UPDATE` alone no longer permits foreign deletion), validated client-supplied attachment `storageKey` ownership/prefixes, and gated `ProjectCollaborationService.downloadFile` `taskAttachment` downloads with `assertTaskReadable(..., ATTACHMENT_READ)`.
- Applied `assertTaskReadable` + `projectAccess.assertProjectAction` + `TASK_ARCHIVE`/`TASK_RESTORE`/`TASK_REOPEN` consistently across task reorder, archive, restore, status updates, and bulk actions.
- Split `ChecklistsService.assertChecklistPermission` into distinct `view`, `complete`, `submit_proof`, `edit`, `configure`, `review`, and `approve` modes with parent task/project visibility and archive/delete checks, and gated `TaskCompletionEngineService.submitCompletionProof` with `CHECKLIST_SUBMIT_PROOF`/`TASK_COMPLETE`/`TASK_UPDATE`.
- Hardened `ApprovalGateService` against concurrent open approval bypasses, orphan holds, `NOT_STARTED -> DONE` `START`-gate skips, and stale `CREATION` holds; surfaced `TASK_APPROVAL_PENDING`, `CHECKLIST_APPROVAL_PENDING`, `APPROVAL_SUBMITTED`, and `APPROVAL_PENDING` cleanly in Web `useTaskCompletionAction`.
- Wired `ProjectsModule` into `TimeTrackingModule` and hardened `TimeTrackingService` with `assertTaskReadable`, `timeTrackingEnabled` / `CREATION` hold / approval gate enforcement, anti-self-approval (`TIME_ENTRY_SELF_APPROVAL_DISALLOWED`), and scope-filtered listing.

### Fixed
- Fixed broken `Submit Proof` menu item in `web-frontend/src/components/tasks/TaskDetailDrawer.tsx` to open the real `TaskProofModal` workflow via `completionGate.openProofModal(task)` instead of showing a static notice.
## [Unreleased] — 2026-12-13 — Attendance & HRMS security repair (`DEC-366`)

### Security
- Approval engine refusals end the operation in attendance, leave, workforce and period decisions; they used to be overridden.
- `submitForApproval` can no longer switch off approval policies; older manual, bulk and approval endpoints follow the same policy.
- Evidence, devices and workspace counts need their own permission; purging needs workspace-wide evidence management.
- Pay, payslips, tax records and performance reviews follow the scope of the permission.
- A role change can no longer be undone for a few seconds by a permission check that was already running.

### Added
- Five attendance permission keys, `GET attendance/capabilities`, `GET attendance/my/unresolved-punches`, `GET hrms/policies/:id`, setting `unresolvedPunchPolicy`.
- Missing-punch notice and policy reader on Web and Mobile.

### Fixed
- Typed attendance times are converted from the workspace timezone instead of being marked as UTC.
- Attendance requests with several approval levels stay pending until the last one, so closing, payroll checks and the next approver see them.
- Offline break events use valid platform names; repeated or interrupted syncs neither duplicate nor lose punches.

---

## [Unreleased] — 2026-12-13 — Enterprise Tenant Security, HRMS IDOR & IAM Standardization (`DEC-363`)

### Security
- Added global `TenantSecurityService` (`RbacModule`) enforcing active workspace membership, organization isolation, cross-tenant reassignment blocks, foreign/parent FK validation, atomic tenant-scoped updates (`updateMany` / verified lookup), row-level employee scopes, maker-checker rules, administrative audits, and zero-leak errors.
- Removed public HTTP execution of global reminder processing (`POST /workspaces/:workspaceId/task-settings/reminders/dispatch-due` now executes workspace-scoped only with admin permission + audit; global worker remains internal-only).
- Hardened `GET /workspaces/:workspaceId/task-settings/effective` & `predefined-filters` (active membership, FK checks, sanitized execution-only view for non-admin employees), `GET /workspaces/:workspaceId/hrms/status` (active membership + HRMS/Billing/Admin read permission, blocking outsiders/guests/clients/plain members), and `POST /workspaces/:workspaceId/attendance/purge-expired-selfies` (`ATTENDANCE_MANAGE` + workspace-scoped punch updates).
- Eliminated IDOR updates, null-employee impersonation/ack bypasses, foreign reference injection (`templateId`, `linkedSkillIds`, branch/department/policy/override FKs), self-probation approval bypasses, cross-tenant rule existence oracles (`task-settings`), missing row-level scope filters, and non-atomic bulk failures (`enrollEmployees`, `startOnboardingPlan`, `importManualAttendance`) across all 7 HRMS modules (`hrms-assets-helpdesk`, `hrms-learning`, `hrms-onboarding`, `hrms-expenses-benefits`, `hrms-leave`, `hrms-scheduling`, `hrms-shifts-holidays`), `task-settings.service.ts`, and `hr.controller.ts`.
- Unified `AuthorizationService.can()` onto `resolveEffectivePermissionMatrix()`, aligned `ARCHIVED` & `EXPIRED` & `CLIENT` isolation, restored `canDelegatePermissionScope()` in delegation checks, updated `team-access` `LEAD_ROLES` and `CLIENT` handling, cleared `matrixCache` on entitlement invalidation, ensured synchronous DB `permissionRevision` updates on role/settings/module/seat/project changes, and exposed `accessContract` across `/me/context`, `/me/context/switch-workspace`, Web, and Mobile.

## [Unreleased] — 2026-12-13 — Permanent backend address

### Changed
- Deployment docs and `deploy-backend.sh` use `https://backend.intellix.bot`; the retired temporary tunnel address is removed.

## [Unreleased]

### Added — WhatsApp assistant: tap through the whole conversation (`DEC-370`, 2026-12-14)

- Headers, footers and grouped lists; ready-made edits for a task draft; next steps under every answer; a list to pick one of several drafts; a button that opens the app for unknown numbers.
- Long previews keep their buttons (sent as a list).

### Fixed — WhatsApp assistant (`DEC-370`)

- Messages that got no answer: the provider delivers each one through two webhooks, and when the copy without a key came first, the proven copy was dropped as a duplicate. The proven copy now replaces it and is answered once.
- One refused button message no longer turns buttons off for an hour; three in a row do.
- An error that arrives with HTTP 200 is no longer counted as sent.
- After tapping "Edit details" and answering, the next message is no longer read as a change of the old draft.

### Added — WhatsApp conversational workspace 3.0 (`DEC-368`, 2026-12-14, live)

- Personal greeting with real task counts, menu, task lists with pages, task details and my ideas.
- Start and complete existing tasks after a confirmation; approvals, proof and permissions apply as in the app.
- Reply buttons and lists with numbered text as the fallback (off until tested on a real phone).
- Corrections in plain words, mostly without AI; an idea can become a task draft; quoting a preview changes that draft.
- Answers in English, Hindi or Hinglish. Workspace settings for language and for changing tasks.
- A general hint for numbers without a linked account, once a day. Migration `20270123000000`, additive.


### Changed — WhatsApp assistant without prices (`2026-12-14`)

- Assistant replies are not charged. The price, wallet, cost confirmation and the Billing tab are removed.
- Limits apply to every workspace and are set in Super Admin, Integrations Hub, WhatsApp assistant. Customers do not see them.


### Changed — one merged release (`2026-12-14`)

- The site root opens the login page (dashboard when signed in). The landing page is removed and `/home` redirects to `/login`.
- My Workplace, attendance and HRMS security, WhatsApp assistant, Next 16 and the Android build are on one code line.

### Fixed

- Personal and read-only workspaces, and skipping onboarding, no longer fail with 403.
- WhatsApp template mapping accepts invitation templates with up to four values.

### Added
- WhatsApp AI Tasks & Ideas Phase 1 foundation (`DEC-362`): default-OFF `WHATSAPP_ASSISTANT_*` config gates, `IntellixService.sendTextMessage()` (isolated from OTP), `WhatsAppCloudService.sendSessionText()` (workspace-pinned), `WhatsAppAssistantPolicyService` (24h customer-service window + 60s safety margin, fail-closed timestamps, zero automatic template fallback), `WhatsAppAssistantReplyService` (`Phase2ReplyTransport` with channel isolation and idempotent reply claims), and contract matrix/handoff (`docs/architecture/WHATSAPP_PHASE1_CONTRACT_MATRIX.md`).
- Platform WhatsApp inbound webhook (`/integrations/webhooks/whatsapp`) with signature verification and a durable, idempotent event inbox; WhatsApp integration audit doc.

## [Unreleased]

### Fixed — WhatsApp assistant number (`2026-12-13`)

- Messages to the IntellixBot number were ignored (`UNKNOWN_RECEIVER`), because login codes leave from another number. `WHATSAPP_ASSISTANT_PHONE_NUMBER_ID` names the number members write to; replies always leave from it. Empty keeps the old behaviour. Login codes and notifications are unchanged.

### Added — WhatsApp assistant in Billing (`2026-12-13`)

- **Web**: Billing has a "WhatsApp assistant" tab with the switch, price per reply, who pays the next reply, replies and cost this month. Costs must be accepted before switching on.
- **Backend**: `GET /workspaces/:id/integrations/whatsapp-assistant` also returns `billing` (price, next reply, wallet covers it). A price that is not set is `null`, never free. No migration.

### Added — WhatsApp assistant phase 4 (`2026-12-13`, `DEC-365`)

- **Web**: WhatsApp Assistant settings page under Integrations; health and "Pause everywhere" for platform staff in Super Admin.
- **Backend**: workspace settings for the WhatsApp assistant, daily and monthly limits, cost record per reply, removal of message text after at most 90 days, platform pause without restart, health figures. Additive migration `20270122000000_whatsapp_assistant_controls`.
- **Fixed**: assistant replies on the platform number were charged only after sending and went out with an empty wallet.

### Added — WhatsApp assistant phase 3 (`2026-12-13`, `DEC-364`)

- **Backend**: create tasks and ideas from WhatsApp by text or voice. The person reviews one draft and nothing is created until they confirm it; drafts can be changed, cancelled, resumed and expire after 15 minutes. Off by default. Additive migration `20270121000000_whatsapp_assistant_actions`.

### Added — WhatsApp assistant phases 1 and 2 (`2026-12-13`, `DEC-362`, `DEC-363`)

- **Backend**: durable worker for inbound WhatsApp messages on the platform number and on workspace numbers; verified sender and workspace resolution; numbered workspace choice; voice notes to text; free-text replies inside the 24-hour window. Off by default; creates no tasks or ideas yet. Additive migration `20270120000000_whatsapp_inbound_worker`.
- **Security**: webhook route with a secret in the URL for IntellixAPI, which cannot sign; unsigned messages are never acted on.
- **Security**: the request log masks the key in the platform webhook address.
- **Fixed**: assistant replies got the country code twice and would have gone to a wrong number.

### Changed — Premium UI phase 7: polish (`2026-12-12`, `DEC-360`)

- **Web**: keyboard shortcuts (`/` search, `N` new task, `P` new project, `J`/`K` to move between tasks and Enter to open); "reduce motion" now stops all transitions; status text (green, amber, red, blue) is darker where needed so it is readable in light and dark mode; the task form loads only when opened on every page, so Today, Upcoming, Overdue, Inbox, Calendar, Templates, Clients, Members and the dashboard also ship 13–46 % less JavaScript up front. Full report: `docs/audits/PREMIUM_UI_UPGRADE_REPORT.md`.

### Changed — Premium UI phase 6: Departments (`2026-12-12`, `DEC-359`)

- **Web**: Departments page shows real figures (including people not in any department, which always read 0 before) and calmer cards with completion, open and overdue work, the head and a quick "assign task" button. Dialogs and the task form load only when used: the page ships 49 % less JavaScript up front (265 → 135 kB) and a department's page 58 % less (338 → 143 kB); it also loads faster by fetching people in parallel.
- **Mobile**: Departments has its own entry in More; department rows show the head and open/overdue work; a department's screen shows its progress and members and has "Assign task".

### Changed — Premium UI phase 5: Ideas (`2026-12-12`, `DEC-358`)

- **Web**: one way to add an idea. "New idea" now has "Fill with AI" and "Speak" inside the form (title, description, category, priority and tags, with Undo, and a note if similar ideas already exist); the separate "Capture with AI" dialog is gone. Shared header and headline figures; idea cards lead with the vote count and keep the rest quiet. The page ships 48 % less JavaScript up front (305 → 159 kB).
- **Mobile**: review status wording matches the web ("Awaiting review").

### Changed — Premium UI phase 4: Projects (`2026-12-12`, `DEC-357`)

- **Web**: Projects page uses the shared header and headline figures; project cards are calmer and clearer (status, health only when it matters, progress with overdue and approvals, next milestone, due date, people). The 2,000-line page is now a small page plus separate parts; table, board, timeline and dialogs load only when used. A project's page ships 43 % less JavaScript up front (380 → 218 kB); its tabs load when opened.
- **Mobile**: projects at risk or delayed are tagged in the list and on the project; "Add task" on a project opens New task inside that project.

### Changed — Premium UI phase 3: Tasks pages (`2026-12-11`, `DEC-356`)

- **Web**: Tasks page uses the shared header, headline figures and filter bar. List view groups work into Overdue, Today, Next 7 days, Later and No due date, with cleaner rows (instant complete, counts, due label, people) and an "Add a task" line (Enter to add, Tab for the full form). Calendar now loads the month you are looking at (tasks could be missing before); board loads each column separately. The task form, detail drawer, board and calendar load only when used: `/tasks` ships 35 % less JavaScript up front (351 → 227 kB). The detail drawer shows the task straight away and fills comments/activity after; hovering a row preloads it.
- **Mobile**: opening a task starts loading it as your finger touches the row.

### Changed — Premium UI phase 2: one way to create tasks, with AI inside (`2026-12-11`, `DEC-355`)

- **Web**: "New task" is the only way in. Type a title or describe the work and press "Fill with AI" (or speak): one task fills the same form (assignees, dates, checklist, subtasks, repeat, tags, custom fields, proof) with an Undo; several tasks are reviewed and created in the same panel. The separate "Create with AI" button and dialogs are gone; ideas turn into tasks through the same form.
- **Mobile**: the New task sheet has the same "Fill with AI" and "Speak". AI no longer keeps only the first task's title, description, priority and due date: one task fills the whole form, and several tasks (or details the phone form can't hold) open the review screen with nothing lost. Proof-of-completion rules from AI drafts are no longer dropped.

### Added — Premium UI phase 1: shared foundation (`2026-12-11`, `DEC-354`)

- **Web**: shared work-page components (`components/workspace-ui`: page header, clickable stat strip, view switcher, filter bar, entity row, status dot/pill, avatar stack, due label, progress bar, skeletons); one status/priority token map; dependency-free workspace query cache (`useWorkspaceQuery`) with de-duplication, stale-while-revalidate and reset on workspace switch/sign-out; page-shaped loading skeletons for Tasks, Ideas, Projects and Departments routes.
- **Mobile**: shared status tokens; cached screens show the previous copy instantly and refresh in the background; `prefetchScoped` for opening details faster.

### Added — Premium UI upgrade prompt (`2026-12-11`)

- **Docs**: `docs/audits/PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md` — analysis and execution prompt for redesigning Tasks, Ideas, Projects and Departments on web and mobile, merging AI and manual task creation into one composer, and loading optimisations. No code changed.

### Added — Notification Command Center (`2026-12-11`, `DEC-351`)

- **Web**: `/alerts-wallet` with Overview, Wallet & Spend, Messaging Channels, Notification Policies, Rules & Automation, Template Studio, Delivery Explorer (server-side filters, detail drawer, safe retry, resolve unknown outcomes) and Usage & Analytics. Legacy routes unchanged.
- **Mobile**: More → Workspace administration → Alerts & wallet (attention items, wallet, pause/resume, low-balance threshold, sender modes, channel health, recent failures).
- **API**: overview, sender modes, analytics, delivery detail/resolve, wallet alert, WhatsApp test message; new delivery filters; event `billing.wallet_low_balance`.
- **Database**: additive migration `20270118000000_notification_command_center` (sender modes, delivery attribution, `wallet_alert_configs`).

### Fixed — Notification billing and safety (`DEC-351`)

- Official (paid) WhatsApp/email messages are authorized against the wallet before they are sent; a failed own channel can no longer fall back to a free official message.
- Webhook verification and signature checks no longer crash (HTTP 500) on malformed tokens or signatures.
- Low-balance alerts fire for every wallet debit, once per crossing, and re-arm after a recharge.
- Turning off the official sender no longer stops workspaces' own WhatsApp/SMTP; the emergency stop still stops everything.
- Quota warnings and NOTIFY_ADMIN alerts are sent; failover renders the target channel's template; manual retry refuses deliveries that may already have been sent; delivery lists no longer return message bodies.

### Fixed — Member lifecycle: consent, seats, departure, activation (`2026-12-11`, `DEC-350`)

- **Security**: "Add now" for someone who already has an account no longer joins them without consent; it sends an invitation they accept or decline (`EXISTING_USER_INVITED`).
- **Billing**: member-seat limits are enforced inside the transaction that accepts an invitation or promotes a draft, safe under concurrent acceptance; leaving or being removed releases paid module seats at once.
- **Departure**: workspace teams, task watchers and the remembered workspace are cleaned up; voluntary leave keeps the membership as REMOVED (history kept); administrators can unassign open tasks (`unassignOpenTasks`).
- **Reactivation**: a returning member gets exactly the access of the new invitation; old scopes, module settings and permission overrides no longer come back.
- **Ownership transfer**: refuses guests and collaborators and cannot race with a second transfer.
- **Web**: activation completes the mobile-verification step inline (shared `PhoneGateStep` with sign-in); Leave workspace in Account › My workspaces; account center invitation links open the inbox; module visibility fails closed while the workspace loads; `/workspaces` Settings guarded and Leave confirmed; "My work" list filter matches the dashboard.
- **Mobile**: activation behind the phone gate hands off to sign-in instead of failing; Leave workspace in Switch workspace › Manage; invitation notifications open Received invitations; module access lists every module the workspace uses (incl. HRMS, automation, integrations, billing).
- **Tools**: `npm run members:integrity-audit` (dry run; `-- --apply` releases departed members' seats and repoints stale remembered workspaces).
- **Contract**: `unassignOpenTasks`, `mineMode=MY_WORK` added; mobile types regenerated. Report: [docs/audits/MEMBER_LIFECYCLE_UPGRADE_REPORT.md](docs/audits/MEMBER_LIFECYCLE_UPGRADE_REPORT.md).

### Audited — Notification Systems, Alerts & Wallet, and Customer WhatsApp API (`2026-12-11`)

- **Notification, Alerts & Wallet, and Customer WhatsApp API Audit & Master Upgradation Prompt ([docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md))**: Read-only cross-stack audit across `backend/`, `web-frontend/`, and `mobile-frontend/` covering Notification Engine, Policy/Rules/Escalations, Integrations Hub BYO WhatsApp Cloud (`WHATSAPP_CLOUD`) vs Official `WHATSAPP_INTELLIX`, Central Wallet & Spend Controls, cataloging 13 verified bugs/gaps (`4 P0`, `6 P1`, `3 P2`) and a 5-phase implementation prompt uniting Alerts, Wallet, WhatsApp channel routing, and Notification Settings. Zero app files or DBs mutated.

### Audited — Complete Member Flow, Lifecycle, RBAC, Seats & Runtime (`2026-12-11`)

- **End-to-End Member Flow Audit & Master Upgradation Prompt ([docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md))**: Read-only cross-stack audit across `backend/`, `web-frontend/`, and `mobile-frontend/` mapping both Member Lifecycle (provisioning, invitations, activation, phone gate, onboarding, `/me/context`, role/module/seat updates, suspend/leave/remove/transfer) and Member Runtime (`MY_WORK`, `/my-tasks`, Attendance/Leave post-`DEC-337`, Notifications/Deep Links), cataloging 14 verified bugs (`4 P0`, `7 P1`, `3 P2`), architectural improvements, and a 5-phase Master Solutions & Upgradation Prompt. No application code or database modified.

### Changed — Projects, Approvals & Ideas Redesign (`DEC-347`, 2026-12-11)

- **Shared Card Primitive (`mobile-frontend/src/components/RecordCard.tsx`, `components/charts/ProgressBar.tsx`)**: Added `RecordCard` / `RecordCardTitle` with outer hairline/surface framing, optional semantic accent stripe, and structurally isolated sibling `trailing`, `onOverflow`, and `footer` slots so tapping secondary actions never triggers card navigation; added `compact` height variant to `ProgressBar`.
- **Projects (`features/projects/{schemas,logic,screens/ProjectsHomeScreen,screens/ProjectDetailScreen,tabs/OverviewTab}`)**: Answered *"How is this project progressing?"* with 2-line project titles first, owner/deadline context, aligned progress labels and `%` above `ProgressBar compact`, explicit `"Not set"` empty-progress state (`knownProgress`, nullable `progress`), role-gated `'Edit project'` overflow actions, layout-matched loading skeletons, and all 7 retained `ProjectDetailScreen` tabs (`Overview`, `Tasks`, `Discussion`, `Files`, `Milestones`, `People`, `Reports`).
- **Approvals (`features/approvals/{components/ApprovalRow,components/ApprovalActionSheet,screens/ApprovalsInboxScreen,screens/ApprovalDetailScreen}`)**: Answered *"What decision do I need to make?"* with request title, requester + time, readable `Overdue`/`Escalated`/`Delegated` badges, visibly distinct `Needs review` / `My requests` / `History` descriptors, `outboxQueue`-backed `"Unsent offline: <Decision> (not confirmed)"` pills & detail warnings distinct from `"Server-confirmed decisions"`, isolated overflow `ActionMenuSheet`, and explicit `(required)` reason prompts & confirm validation in `ApprovalActionSheet`.
- **Ideas (`features/ideas/{logic,screens/IdeasHomeScreen,screens/IdeaDetailScreen,screens/IdeaConvertScreen}`)**: Answered *"What is the idea, and where does it stand?"* with title + excerpt (`excerpt`/`description`), one quiet `Space · Stage` line (`ideaSpaceLabel`, `stageName`), conditional engagement signals (omitted when zero/absent), isolated converted-task destination links in `RecordCard.footer` and `IdeaDetailScreen` (with `linkedTaskId` fallback), `capabilities`-gated overflow actions, and `prominent` title + hairline card border + SVG button icons + keyboard insets in `IdeaConvertScreen`.
- **Tests & Docs**: Added `mobile-frontend/tests/unit/projects-approvals-ideas-redesign.test.tsx` (`6/6` PASS), updated `.ai/{MOBILE_COMPONENT_STANDARDS,MOBILE_SCREEN_SPECIFICATIONS,MOBILE_DESIGN_QA,DECISIONS,PROGRESS,CURRENT_TASK,HANDOFF}.md`, and verified `79/91` Jest suites (`1,280` tests, `12` env-gated suites skipped), `0` typecheck/lint/drift/static-hygiene errors, Vite build (`2,586` modules), and Metro iOS/Android bundles.

### Fixed — Known-issues sweep (`DEC-346`, 2026-12-11)

- **Wallet holds (AUTO-RT-002)**: usage charges, admin wallet debits and recharge refunds no longer take money reserved by active holds (`backend/src/modules/saas/core/wallets.service.ts`); real-DB test `test/e2e/wallet-holds-postgres.e2e-spec.ts`.
- **Demo "Checked in" vs break error (UIX-026)**: attendance live state treats an open check-in older than 24 h as a missing punch and keeps session-less check-ins working after a break; mobile Today card follows the server live state.
- **Dark-mode on-break clock (UIX-028)**: new mobile token `warningOnInverse` for warning text on the graphite hero.
- **Attendance analytics keys (WEB-KEY-001)**: unique React keys in `AttendanceAnalyticsWidget`.
- **RBAC-HRMS-002**: `npm run rbac:report-member-hrms:prod` / `docker exec … node dist/scripts/report-member-hrms-access.js`, documented in `docs/operations/VPS_DEPLOYMENT.md`.

### Changed — Mobile Everyday Task Workflow Redesign (`DEC-345`, 2026-12-10)

- **One-Glance Task Rows, View Density & My Work (`mobile-frontend/src/features/tasks/views/{TaskRowItem,TasksHomeScreen}.tsx`, `workspace/{logic,TaskListView,BoardView}.ts[x]`, `api/schemas.ts`, `features/daily/{logic,screens/MyWorkScreen}.ts[x]`)**:
  - Updated `TaskRowItem` with completion circle vs square selection checkbox + accent rail + `selectionSurface` row background, right-aligned explicit due label (`Overdue · <date>`, inline fallback at `fontScale >= 1.3`), and one concise secondary metadata line (restrained SVG priority + accessible label, project, assignee first name, checklist `done/total` or subtask count).
  - Exposed `Saved views` (`layers`) and `Select several tasks` (`list-checks`) directly in the `TasksHomeScreen` toolbar alongside an active selection banner; refined `TaskListView` sections (`Overdue`, `Today`, `Upcoming`, `Completed`), roomier `BoardView` cards (`checklistProgress`, assignee, explicit due date, `Move`), and `MyWorkScreen` layout-matched loading skeleton + top `"Next dated"` item (`pickNextDatedItem`).
- **Task Detail Hierarchy, Manual/Voice/AI Creation & Conflict Resolution (`detail/TaskDetailScreen.tsx`, `editor/{CreateTaskSheet,EditTaskSheet}.tsx`, `features/ai/{components/VoiceCaptureBar,components/AiDraftCard,screens/AiTaskCreatorScreen}.tsx`, `design/components/{TextField,Sheet}.tsx`)**:
  - Promoted interactive Status/Deadline/Priority pills into `TaskDetailScreen`'s header above the 4 `Segmented` tabs, grouped secondary metadata (`Start date`, `List`, `Creator`, `Owner`, `Estimate`) inside `More details`, added a layout-matched loading skeleton, and ensured scroll clearance above safe-area primary actions (`Complete task`, `Reopen task`, `Unarchive`, `Restore from trash`).
  - Added `prominent` `TextField`, `automaticallyAdjustKeyboardInsets` on `Sheet`/editors, synchronous `CreateTaskSheet` draft flushing on early dismiss, 409 `onReapply` `estimateText`/`startText` sync behind a sticky safe-area `"Save changes"` footer in `EditTaskSheet`, distinct voice recording/paused/transcribing/retry states in `VoiceCaptureBar`, editable per-card save/failure+Retry state on `AiDraftCard`, and a `beforeRemove` draft-preservation sheet in `AiTaskCreatorScreen`.
- **Tests & QA**: Added `mobile-frontend/tests/unit/task-workflow-redesign.test.tsx` (`8/8` PASS), updated `tests/unit/design/part1-graphite-screens.test.tsx`, and verified `77/89` active Jest suites (`1,265` tests, `12` env-gated skipped), `0` typecheck/lint/drift/static hygiene errors, Vite build (`2,585` modules), and Metro iOS/Android bundles.

### Changed — Mobile Home Redesign ("What needs my attention today?", `DEC-341`, 2026-12-10)

- **Graphite Hero & Progress Ring (`mobile-frontend/src/components/charts/HeroMetricCard.tsx`, `src/features/dashboards/components/HeroProgressRing.tsx`, `HomeDashboard.tsx`)**: Recomposed the hero around a short metric label (`Open tasks`), tabular value, one explanation line, `loading` skeleton, `fontScale >= 1.3` vertical stacking, and denominator-gated `HeroProgressRing` (omitted when `total <= 0`, showing `"No tasks"` in words; eliminated duplicate `%` badges and duplicate `"Open tasks"` CTAs).
- **Today at a Glance, Needs You & Supporting Widgets (`src/components/Panel.tsx`, `src/features/dashboards/components/{HomeWidgets,QuickAccessGrid}.tsx`, `src/features/daily/screens/ActionCenterPanel.tsx`, `src/features/attendance/components/TodayAttendanceCard.tsx`, `src/features/notifications/AnnouncementsCard.tsx`, `src/features/onboarding/ChecklistCard.tsx`, `src/features/workspaces/screens/WorkspaceHomeScreen.tsx`)**:
  - Unified Home surfaces onto quiet hairline-bordered `Panel quiet` cards with consistent `16pt` insets and compact `headingMd` greeting.
  - Replaced nested metric tiles in `Today at a glance` with one composed `GlanceBody` + `StatStrip` (`Due today`, `Overdue` [danger color + `alert` SVG only when `> 0`], `Completed`) on a shared baseline plus segmented `ProgressBar` written summary and preserved drill-downs.
  - Upgraded compact `ActionCenterPanel` (`Needs you`) rows with leading module/urgency SVG, title, context, trailing action menu, and unconditional `useCapability` source-module filtering; styled `AnnouncementsCard`, `ChecklistCard`, and `"All tools"` as quiet secondary surfaces while retaining dismiss/hide hooks.
  - Added layout-matched loading skeleton & error retry to `TodayAttendanceCard`, extracted aligned `TeamWorkloadRows` and compact 2-column `QuickAccessGrid`, and preserved `Timeline`, custom `DashboardWidget`s, and the Customize Home sheet (reorder, visibility, reset).
- **Tests**: Added `mobile-frontend/tests/unit/home-redesign.test.tsx` and updated `tests/unit/design/part1-graphite-screens.test.tsx` (`76/88` suites passing, `1,257` tests passing, `0` typecheck/eslint errors).

### Added — 12-month data retention with admin exports (`DEC-344`, 2026-12-10, branch `feat/r2-storage-retention`)

- Monthly retention job (report-only by default): attendance, trashed tasks and task activity older than 12 months are exported to workspace owners/admins (CSV + files, verified), e-mailed as a download link and deleted 14 days later; monthly attendance totals are kept; completed tasks are only archived; legal hold; keep-longer overrides; "Export now"; 90-day notification cleanup.
- New tables (migration `20270117000000_data_retention`), Settings → Data & retention page, Super Admin data retention panel (mode switch, retry), endpoints under `/workspaces/:id/data-retention` and `/platform/data-retention`, runbook `docs/operations/DATA_RETENTION.md`.

### Added — Encrypted offsite database backups to Cloudflare R2 (`DEC-343`, 2026-12-10, branch `feat/r2-storage-retention`)

- `backup-to-r2` / `backup-restore` scripts (AES-256-GCM, manifest, HEAD check, completion marker), `infrastructure/backup/` host scripts and systemd timers (daily 02:30 IST, monthly restore drill), pre-deploy dump copied offsite, hourly `BackupMonitorService` alert e-mails, backup details in Super Admin → Dashboard, runbook `docs/operations/BACKUP_AND_RESTORE.md`, tests `test/unit/offsite-backups.spec.ts`.

### Changed — Uploads go only to Cloudflare R2 once it is the default (`DEC-342`, 2026-12-10, branch `feat/r2-storage-retention`)

- Removed the silent fallback to local disk in `PlatformIntegrationsService.getDefaultStorageProvider()`; uploads now fail with 503 `STORAGE_PROVIDER_UNAVAILABLE` when R2 is unavailable and local uploads are switched off. Setting R2 as default switches local uploads off (audited).
- Task attachments, project files and client-portal uploads no longer write to `uploads/` directly.
- Added `npm run storage:migrate-local-to-r2` (dry run / `--apply`), `GET /platform/integrations/storage/status`, a Super Admin storage banner, and `test/unit/r2-only-storage.spec.ts`.

### Added — Implementation prompt for R2-only storage, backups and data retention (2026-12-10)

- Created [`docs/operations/R2_STORAGE_BACKUP_RETENTION_PROMPT.md`](docs/operations/R2_STORAGE_BACKUP_RETENTION_PROMPT.md): agent prompt to make Cloudflare R2 the only upload target (removes the silent `LOCAL_STORAGE` fallback and direct disk writes), add encrypted daily PostgreSQL backups to a separate R2 bucket, and a 12-month retention job that exports each workspace's old data, emails owners/admins a secure link, then deletes it. Includes production sizes measured on 2026-12-10. No code changed.

### Added — Codebase-Verified Screen-by-Screen Reference (`docs/product/SCREEN_REFERENCE.md`, 2026-12-10)

- Created [`docs/product/SCREEN_REFERENCE.md`](docs/product/SCREEN_REFERENCE.md) after full verification against `mobile-frontend/src/` (`15` `RootStack` states, `5` bottom tabs, `47` unique `ModuleStackParamList` routes mounted across `WorkspaceTab` [`48`] and `MoreTab` [`62`] = `126` `<Stack.Screen>` registrations across `74` unique routes, `12` `AccountStack` routes, updated `AuthStack` for `DEC-340` `LoginScreen` + `AuthVerificationSheet` + `AccountFlow`, `OnboardingWizard` in `RootStack`, plus un-truncated mobile tab/toggle labels) and all `116` Next.js App Router pages under `web-frontend/src/app/**/page.tsx` (reconciling `DEC-337` HRMS/`workload.read` gates, `/verify-otp` redirect, `/tasks`, `/projects`, `/departments/[departmentId]`, `/people`, `/reports/analytics`, `/attendance/settings`, `/automations*`, `/settings`, `/workspaces`, `/billing`, `/hrms/**`, `/client-portal`, and `/super-admin` `57` route keys).

### Changed — Graphite 2.0 Single-Screen Mobile Login Redesign & Auth UX Consolidation (`DEC-340`, 2026-12-10)

- **Unified Single-Screen Login (`mobile-frontend/src/features/auth/screens/LoginScreen.tsx`, `MethodPickerScreen.tsx`, `navigation/AuthNavigator.tsx`, `components/AuthBrandHeader.tsx`)**: Replaced multi-screen sign-in hopping with one `390×844` single-viewport Graphite 2.0 `LoginScreen` (`MethodPickerScreen` preserved as re-export compatibility alias, `440pt` column, `16pt`/`20pt` adaptive padding) featuring a compact `44×44` `AuthBrandHeader` lockup, `<Segmented>` method switcher (`WhatsApp` | `Password` | `Email Code`, hidden when ≤ 1 credential method exists), inline validation & `<Notice tone="danger">`, `LoginSkeleton`, `<ScreenState>` provider-error fallback, Google-only primary elevation, and `registrationEnabled`-gated `"Create account"` footer.
- **In-Place Verification & Auth Input Bug Fixes (`components/{AuthVerificationPanels,PhoneInput,OtpInput}.tsx`, `design/components/{Sheet,TextField}.tsx`, `screens/*`, `accountFlows/AccountFlowScreen.tsx`, `features/auth/{types,coordinator}.ts`)**:
  - Combined Email/Mobile identifier + Password with a `48×48` Show/Hide password eye toggle, inline `"Forgot password?"`, ephemeral password state cleared on failure/switch/reset/unmount, and removed italic email styling in `PasswordScreen`.
  - Fixed `MfaScreen` recovery code bug so `recovery_code` renders `<TextField autoCapitalize="characters" autoCorrect={false} placeholder="XXXX-XXXX" />` instead of numeric `<OtpInput>`, while `totp` keeps 6-digit `<OtpInput>`.
  - Unified `PhoneInput` default country (`DEFAULT_PHONE_COUNTRY = 'IN'`), `forwardRef`, `48pt` height, and `TextField`-matching error border + alert hint; extended `OtpInput` with `error` styling and `useReducedMotion()`-gated horizontal shake; added `"Edit"` destination action preserving entered phone/email alongside live expiry & resend timers inside `<Sheet tabletCentered maxWidth={440}>` (`AuthVerificationSheet`).
  - Added display-safe `registrationEnabled` boolean in `AuthCoordinatorState` without exposing any private tokens/challenge IDs, added `<Icon name="alert">` hint alert in `TextField`, and added `?theme=light|dark|system` URL override support in `web-preview/main.tsx`.
- **Tests & QA**: Added `mobile-frontend/tests/unit/auth-login-screen.test.tsx`, extended `auth-coordinator.test.ts` & `otp-input.test.tsx`, updated `part2-graphite-screens.test.tsx`, and scored `96/100` (`18/20` PASS, 2 physical native hardware checks pending `REL-BLK-001`) on `.ai/MOBILE_DESIGN_QA.md` across Light & Dark Chromium previews (`320×720`, `390×844`, `430×932`, `768×1024`).

### Fixed — Default White Theme Preference & Attendance Check-in `allowOffline` Payload Parity (2026-12-10)

- **Appearance & White Default (`mobile-frontend/src/design/theme.ts`, `src/app/App.tsx`, `src/navigation/index.tsx`, `src/features/account/screens/{AccountHomeScreen,PreferencesScreen}.tsx`, `web-preview/{index.html,main.tsx}`)**: Added persisted `ThemePreference` (`'light' | 'dark' | 'system'`) defaulting app startup & Vite Web Preview to Light/White (`#FFFFFF`) with an in-app **Account → Preferences → Appearance** selector and synced HTML root theme / native `StatusBar`.
- **Attendance DTO Parity (`mobile-frontend/src/features/attendance/{api.ts,useTodayAttendance.ts}`)**: Added `pickPunchRequestBody()` whitelist helper inside `checkIn` / `checkOut` and `useTodayAttendance.act()` so client-only `allowOffline` (passed by `TodayAttendanceCard`) is never sent to NestJS `CheckInDto`/`CheckOutDto` (`ValidationPipe` `forbidNonWhitelisted`), eliminating HTTP `400 "property allowOffline should not exist"`. Added regression test in `tests/unit/validation-payloads.test.ts`.

### Changed — Graphite 2.0 Flagship Mobile UI/UX Part 2 (`DEC-339`, 2026-12-10)

- **Shared Primitives & Complete Legacy UI Kit Retirement (`mobile-frontend/`)**: Elevated Dark-mode `Button variant="secondary"` onto `surfaceElevated` (`#24262B`), created `src/components/Notice.tsx` and `src/design/components/CompletionCircle.tsx` (`48pt` checkbox target), bumped `Segmented` height (`minHeight: 42` inside `3pt` wrap = `48pt`) and `CommentsTab` reaction targets (`48pt`), flattened `DateField`/`TimeField` and `BulkSelection` `result`, and migrated **all** remaining `src/` and `tests/` callers off deprecated `components/forms.tsx`, `components/workflow.tsx`, and `tasks/workspace/ui.tsx`.
- **Enterprise Modules (`Attendance`, `HRMS`, `Leave`, `Projects`, `Approvals`, `Ideas`, `Intellix AI`, `Reports/Analytics/Workload`, `Notifications`, `Directory/People/Invitations/Workspaces`, `Account/Onboarding/Billing`)**: Upgraded `TodayAttendanceCard` (`hero` Signature Graphite card, `monoMetric` timer, shift progress track, 3-step verification status badge, `UIX-028` resolved) and all Attendance field/crew/ops/matrix panels; eliminated duplicate metrics on `HrmsHomeScreen`, added SVG `BarChart` department breakdown in `HrmsAnalyticsScreen`, flattened & added `sizes.maxContent` (`720pt`) centering across all 18 HRMS screens (`UIX-027` resolved) and Leave/Projects/Approvals/Ideas/AI/Analytics/Reports/Workload/Notifications/People/Directory/Invitations/OrgChart/Workspaces/Account/Billing.
- **Auth & Responsive Polish (`AUTH-UI-320` resolved)**: Fixed `PhoneInput.tsx` `minWidth: 0` overflow and `OtpInput.tsx` flex digit tiles + `fontFamilies.monoRegular`, switched `MfaScreen.tsx` onto shared `<Segmented>`, normalized `12px` vertical spacing on `MethodPickerScreen`, centered Auth/Onboarding screens (`440pt`), added `tests/unit/design/part2-graphite-screens.test.tsx` (`9/9`), and published `.ai/GRAPHITE_2_COMPLETION_REPORT.md`.

### Changed — Graphite 2.0 Flagship Mobile UI/UX Part 1 (`DEC-338`, 2026-12-10)

- **Design System & Primitives (`mobile-frontend/src/design/*`, `src/components/*`)**: Reconciled Graphite 2.0 light (`#FFFFFF` / `#F5F5F7` / `#FAFAFC`, `#202124`, `#E8E9ED`, `#15803D`, `#B45309`, `#DC2626`, AA-validated `#666B75` & `#C42F3A`) and dark (`#111214` / `#1A1B1F` / `#24262B`, `#F2F3F5`, `#A1A1AA`, `#292B30`) tokens plus `chartTrack`/`chartGrid`/`focusRing`/`selectionSurface`; added `heroMetric` (`32pt`), `monoMetric`, and `monoSm` tabular typography; converged `Segmented`, `Chip`, `Disclosure`, `Badge`, `StatusTag`, `TextField`, `SearchField`, `ScreenState`, `ActionMenuSheet`, `SyncNotice`, and `HeroMetricCard` (`trailing` SVG ring slot); added 8 SVG Lucide icons (`archive`, `bookmark`, `link`, `list-checks`, `message`, `paperclip`, `repeat`, `volume`).
- **Navigation & Flagship Home**: Upgraded `TenantRootTopBar`, `WorkspaceHeaderTitle` monogram pill, Graphite `surfaceInverse` `WorkspaceModuleBar`, borderless `WorkspaceSwitcherSheet`, and `TenantNavigator` active indicator; upgraded `HomeDashboard` with `HeroProgressRing`, full-width `ProgressBar`, and `codeMedium` metrics, alongside `DashboardScreen`, `MyWorkScreen`, `ActionCenterPanel`, `SearchScreen` (per-entity icons & group chips), `SavedViewsScreens`, and `ActivityFeedScreen`.
- **Tasks Workspace, Detail & Voice Comments**: Upgraded `TasksHomeScreen` (`Segmented` tabs + toolbar List/Board toggle), `TaskRowItem` (server `_count` counts), borderless `BoardView` cards, searchable `FilterSheet` (`sheets.tsx`), tablet-centered task views, independent scrolling panes in `TaskDetailScreen`, pinned composer + `VoiceNoteBubble` (authenticated Web audio / fail-closed native playback adapter `audioPlayer.ts`, transcript toggle, replies) in `CommentsTab`, and `FilesTab`.

### Changed — Members never see HRMS (2026-12-10, `DEC-337`)

- The "Employee / Member" role no longer includes HRMS permissions; existing workspaces lose them on the next backend start. Members keep Tasks, Attendance check-in and Leave.
- HRMS (module switcher, sidebar, Home, More, pages, deep links) opens only for people with `hrms.view` (HR, managers, admins, owner, or an explicit grant). Attendance, leave and approval permissions no longer open HRMS screens.
- HRMS-only notifications go only to people who can open HRMS.
- Web Workload follows `workload.read`, like the server and mobile.
- New read-only report `npm run rbac:report-member-hrms` lists roles and overrides that still give members HRMS.

### Changed — Mobile tab bar, More hub and member/admin parity (2026-12-10, `DEC-336`)

- Mobile bottom tabs are now Home, Tasks, Approvals (live "awaiting you" badge), Projects and More. Ideas and Directory moved into More; new `projects` and `more` glyphs (Lucide, stroke 1.75).
- New searchable More hub: the active module's shortcuts first, then productivity, attendance/leave/field, people & HR, dashboards/reports, Workspace administration (admin capabilities only) and account. The TasksHome `•••` utilities are reachable there too.
- Read-only admin viewers on existing endpoints: Roles (`GET /workspaces/{id}/roles`), Workspace settings & modules (from `/me/context`), Attendance settings (`GET /workspaces/{id}/attendance/settings`). Edits stay on the web.
- Home: hero and first section follow the active module; HRMS shows My HR Portal, Manager Hub or HRMS Hub (never Team attendance). The "More workspace tools" list is gone. Guests and external clients no longer call `GET /me/analytics`; Home no longer requests the tracking snapshot on mount.
- Capabilities `billing.read`, `settings.workspace`, `settings.tasks`, `clients.read`, `audit.read`, `calendar.read`, `analytics.personal`; Billing and Account screens use `billing.read` instead of raw grant checks. Directory is no longer locked behind `employees.view` for members with `team.read` or `hrms.directory.view`.
- Backend: the server navigation item `workload` requires `workload.read`, the key the workload endpoints assert.

### Fixed

- Mobile Home "Needs you" rows no longer nest the menu button inside the row button (React `validateDOMNesting` warning on web).

### Fixed — Graphite hero, task count labels, preview back arrow (2026-12-10)

- Mobile `HeroMetricCard` defaults to the graphite hero from the design docs (`DEC-335`); Home and HRMS home use it. New tokens `surfaceInverseRaised`, `textInverseSecondary`, `brandOnInverse`.
- Home "My tasks" figure renamed "Owned or assigned" (it never matched the Tasks tab's assigned-only "My Tasks", `UIX-024`).
- Web preview: React Navigation back arrow rendered blank; preview-only Vite plugin exports `uri` for library images (`UIX-025`).

### Added & Fixed — Mobile UX Redesign, Top-Bar Module Switcher & Payload Validation Fix (2026-12-10)

- **Validation Payload & Error Clarity (`DEC-334`)**: Added missing `class-validator` decorators across `backend/` DTOs (`task-settings`, `workspaces`, `hr`, `approvals`, `projects`, `teams`, `reports`, `dashboards`, `user-context`, `tasks`), aligned Mobile `fetchTaskDraft`/`saveTaskDraft`/`deleteTaskDraft` & `CreateTaskSheet` auto-save onto `SaveTaskDraftDto` (`{ contextKey, title?, draftData }`), stripped read-only response metadata on Web `/attendance/settings` updates, and formatted server `details[]` field issues inside `ProblemDetails.detail` on Mobile & Web (`VALIDATION_FAILED`).
- **Mobile Top-Bar Module Switcher (`DEC-333`, `UIX-014`)**: Mounted 4-layer gated `WorkspaceModuleBar` directly below `WorkspaceHeaderTitle` inside `TenantRootTopBar`, enforced `CLIENT` + `navigationItemIds` exclusions, removed the duplicate mid-page bar from `WorkspaceHomeScreen.tsx`, and updated `withMountedScope` (`navigation/index.tsx`) so live active-module switches propagate without tearing down workspace state.
- **Canonical Graphite Mobile Redesign (`DEC-326`, `DEC-333`)**: Migrated `tokens.ts`, `theme.ts`, and `typography.ts` (`UIX-018`), implemented `ScreenContainer`, unified `Avatar` + `AvatarStack` (`UIX-015`), `HeroMetricCard`, `SemiGauge`, single-value `DonutChart`, segmented `ProgressBar`, `Timeline`, dark-pill `TenantNavigator` tabs with `dangerFill` badges & `Glyph` stroke `1.75` (`UIX-017`), `'module-off'` `ScreenState`, borderless `surfaceSecondary` panels/rows, `FormSheet` alignment (`UIX-016`), and virtualized HRMS/Reports lists (`FlatList`/`SectionList`, `UIX-020`) with zero new npm dependencies.
- Quota warnings and NOTIFY_ADMIN alerts are sent; failover renders the target channel's template; manual retry refuses deliveries that may already have gone out; delivery lists no longer return message bodies.
### Changed — Site root opens sign-in (2026-12-11)

- `/` now sends visitors to `/login` and signed-in users to `/dashboard`; the product overview moved from `/` to `/home`, and the public header logo links to `/home`.

### Changed — Web frontend deployable to Cloudflare Workers (2026-12-11)

- Upgraded `web-frontend` to Next.js 16.5.1 and React 19.3 (from 14.2.35 / 18.3) so `@opennextjs/cloudflare` accepts it (DEC-353).
- Added `wrangler.jsonc`, `open-next.config.ts` (static-assets cache), `public/_headers`, and `cf:build` / `cf:preview` / `cf:deploy` / `cf:upload` / `cf:typegen` scripts; `typecheck` now runs `next typegen` first.
- Removed the `lint` script: `next lint` no longer exists in Next 16 and the project had no ESLint config.
- Fixed React 19 `useRef` typing in `src/app/ideas/page.tsx`.
- Added `docs/operations/CLOUDFLARE_WORKERS_DEPLOYMENT.md`.

### Fixed & Security — Completion & Approval Engine 2.0 (2026-12-11)

- Fixed: Evidence V2 (GPS, signature, form values) sent with completion proof was dropped before validation; it is now validated and stored.
- Security: completion readiness requires read access to the task, never changes approvals and no longer returns raw proof (notes, files, GPS, signature) or names of prerequisites the caller cannot see.
- Fixed: proof decisions are recorded once and cannot be overwritten; proof can only be submitted by people who may edit the task, while it is open.
- Added: completion cycles — a reopen starts a new cycle that needs fresh proof and a fresh client approval; history is kept. Reopening an open task is refused.
- Fixed: concurrent completions, reviews, proof submissions and reopens resolve to exactly one outcome with truthful answers (409 `COMPLETION_IN_PROGRESS`, `PROOF_ALREADY_REVIEWED`, `PROOF_VERSION_CONFLICT`, `TASK_NOT_COMPLETED`, `COMPLETION_CYCLE_CHANGED`).
- Fixed: a completion status must be a DONE status of the task's own workspace at the moment of completion; approved completions that do not complete the task are no longer recorded as done.
- Added: optional `idempotencyKey`, `expectedProofVersion`, `completionCycle` on proof submission and `proofId` on review; readiness contract fields (`readiness`, `requirements`, `proof.verificationMode`, `nextAction`); read-only `report-completion-integrity.ts`.
- Migration: `20270118000000_task_completion_cycle` (additive).
- Fixed: an edit that also completes the task is saved and completed in one transaction; when completion is refused nothing of the edit is kept. Moves and label changes are saved separately (`COMPLETE_SEPARATELY`).
- Added (mobile): evidence capture in the proof panel — GPS reading, form answers, photo slots from the task's photos; live-camera slots and signatures point to the web app.

### Added & Fixed — Notifications overhaul and member lifecycle alerts (2026-12-10)

- Added notifications for comment reactions, proof approved / sent back, temporary work locations, finished field visits, comp-off credit and expiry, leave/attendance conflicts, retro pay decisions, offboarding, workforce sync, module-access and permission changes, guest conversion, archiving, new direct reports and workload overload.
- Fixed: org-shared teams as audiences; overdue milestones dropped once closed; voice-comment previews; join/invite notices naming the reader instead of the new member; "Assigned to me" tab always empty; HR notices reaching members without HR access.
- Security: proof files must belong to the task (EVD-003); HR module gate on notifications; evidence retention sweep (report-only by default, EVD-002).
- Web inbox: views, module/priority filters, grouping, acknowledge, mute, cross-workspace open. Department page shows section load errors (DEPT-004).
- Tests: cross-tenant suite moved onto the real-database app (TEST-002). Report: `docs/audits/NOTIFICATIONS_MEMBER_LIFECYCLE_REPORT.md`.

### Security & Fixed — Module Switcher Hardening & End-to-End RBAC Security Remediation (2026-12-10)

- **Backend Authorization, Scope & IDOR Remediation (`DEC-327`, `DEC-328`)**: Enforced delegation scope partial order (`canDelegatePermissionScope`) and `OWNER_ONLY_PERMISSIONS`/`NO_ACCESS` blocking (`AuthorizationService`), unified `enabledModules` / `GUEST` / `memberModuleAccess` / custom-role field policy fallbacks (`HrmsAccessService`), secured `POST /attendance/approvals/sla-sweep` (`AttendanceOperationsController`/`Service`), enforced hierarchy scoping and `SELF_APPROVAL_FORBIDDEN`/`SELF_APPROVAL_DISALLOWED`/`SELF_APPROVAL_BLOCKED` maker-checker invariants across HR/HRMS services, scoped HRMS upserts & secondary managers by `workspaceId`, removed blind `ADMIN` project restriction bypasses (`ProjectAccessService`), redacted unauthorized employee PII in `ProductivityViewsService.searchWorkspace()`, enforced member-management ceiling checks (`WorkspacesService`), and aligned server `/me/context` module availability, seat checks, and `lastModule: 'hrms'` switching (`UserContextService`, `navigation-registry.constant.ts`).
- **Web & Mobile 4-Layer Module Switching (`UIX-014` Resolved)**: Synchronized `Tasks`, `Attendance`, and `HRMS` module switching across 4 authorization layers (`Platform` -> `Plan/Seats` -> `enabledModules x memberModuleAccess` -> `RBAC`), fail-closed empty `enabledModules: []`, safe `contextSettled` deep-link settlement, role-aware `getLandingRoute` navigation, honest `RouteAccessGate` recovery CTAs (`Open Tasks`), gated `TaskDetailDrawer` metadata/members fetching (stopping Guest `/dashboard` `403 GET /members` calls), permission key parity (`/people`, `/members`, `/billing`, `/attendance/reports`, `/workspaces`), and Mobile segmented switcher + capability/cache invalidation (`capabilities.ts`, `contextStore.ts`, `WorkspaceHomeScreen.tsx`, `AttendanceHomeScreen.tsx`, `responses.ts`). Report: `docs/security/RBAC_AND_MODULE_SWITCH_AUDIT_REPORT.md`.

### Added — Evidence on templates and AI drafts, voice comments (2026-12-10)

- Task templates keep proof settings and evidence rules (validated on save) and apply them to new tasks.
- AI task drafts can carry proof requirements (photo, before/after, on-site location, signature, written note, manager approval) when the instruction asks for them; editable before creating.
- Voice comments on tasks with optional AI transcript (metered; can be switched off as "Voice comment transcription"). Migration `20270116000000_task_voice_comments` adds four columns to `task_comments`.

### Added — Completion evidence rules v2 and AI drafting hints (2026-12-10)

- Tasks can require GPS within a geofence, before/after or selfie photos (camera-only optional), a signature, answers to questions, a maximum capture age and supervisor approval; enforced by the server on submit and on completion. Migration `20270115000000_task_evidence_rules_v2` adds two nullable columns.
- Web task form "More evidence rules" editor; proof modal captures location, live camera photos, signature and answers; proof history shows them.
- AI task creator: Quick / Detailed / Step-by-step (SOP) formats, busy-assignee hints with less busy colleagues, warnings for day/month-ambiguous dates.

### Fixed — Department dashboard shows real data (2026-12-10)

- Web department list and detail pages now read the API's `taskStats`, `totalMembers`, report `summary`/`memberWorkload` and member `activeTasks` through `web-frontend/src/lib/api/departments.normalize.ts` instead of falling back to zeros.
- Backend department task counts exclude soft-deleted tasks; member active-task counts are limited to the department's workspace; department head e-mail is returned.
- Reports leaderboard uses department-scoped workload (active, done, overdue).

### Added — Business Ops, Automation & UX upgrade audit (2026-12-10)

- `docs/audits/BUSINESS_OPS_UPGRADE_AUDIT.md`: feature audit, gap matrix and five-phase plan. No feature code yet.

### Added — Mobile design system & AI design governance docs (2026-12-09)

- Ten canonical mobile design documents under `.ai/` (`DEC-326`): design system (tokens with WCAG AA evidence, light + derived dark, typography, spacing, radius, elevation, motion), UI/UX rules with `ANTI_AI_SLOP_RULES`, component standards mapped to existing components, dashboard widget library with verified data sources, per-screen specifications for every existing screen, navigation standards built on the server's `/me/context` access model, icon/SVG guidelines, accessibility standard, design QA (20-item checklist + 100-point rubric), and a design-reference file (image pending).
- `docs/design/MOBILE_UX_GUIDELINES.md` marked superseded; `docs/design/DESIGN_SYSTEM.md` and `DESIGN_TOKENS.md` scoped to the web app.
- Known issues UIX-014 to UIX-023 recorded. No application code changed; `AGENTS.md` §5 entry drafted for the owner to apply.

### Changed & Added — Mobile App Graphite v2 UI/UX Transformation & Approved Native Libraries (2026-12-09)

- **Owner-Approved SVG Icons/Charts, Official Brand SVGs, Dashboard Customization, Pickers & Haptics (`DEC-325`)**: Added `react-native-svg@15.11.2`, `lucide-react-native@0.475.0`, `@react-native-community/datetimepicker@8.1.1`, `@react-native-documents/picker@10.1.7`, and `react-native-haptic-feedback@2.3.4`; upgraded `Icon.tsx` (**57** Lucide icons), `Glyph.tsx` (**8** tab glyphs), `features/account/icons.tsx` (**14** SVG mappings), `ScreenState.tsx` SVG ring art, `DonutChart.tsx`, `LineChart.tsx`, `BarChart.tsx`, and added `Sparkline.tsx` + `BrandIcon.tsx` (Google, WhatsApp, Microsoft, Slack SVGs + `Button.leading` wired on `MethodPickerScreen`) + reduced-motion `ProgressBar` animation; added `useDashboardPrefs.ts` & `"Customize home"` sheet in `HomeDashboard.tsx`, `InPanelContext` + `Chip` perspective selector in `DashboardScreen.tsx`, and `<IconButton>` month buttons in `AttendanceHistoryScreen.tsx`; wired native picker & haptic guards via `src/infrastructure/native/turboModule.ts`, Vite Web shims (`assetsRegistry`, `datetimepicker`, `documentPicker`, `hapticFeedback`), and Jest mocks while keeping `ios/` & `android/` as `NATIVE_CONFIG.md` specs.
- **Unified Graphite v2 Design System & WCAG AA Contrast (`mobile-frontend/src/{design,components}/`)**: Added `<MoreOptionsToggle>`, `<ActionMenuSheet>`, `<ConfirmActionSheet>`, `<FloatingActionButton>` (`useToastBottomClearance`), `<DateTimePickerSheet>` (`TimePickerSheet`, `SearchableSelectSheet`), and fail-closed `hapticsAdapter.ts`; fixed dark-mode `tokens.brandPrimary` + white label fills onto `tokens.brandFill`; removed direct `'react-native'` `Text` imports in features/screens/navigation, cut explicit `fontSize:` overrides to intentional chrome/PIN specs, and replaced `Alert.alert` option/confirm menus and UI `JSON.stringify` dumps (`DEC-323`, `DEC-324`).
- **Navigation, Workspaces, Tasks, Projects, Ideas, AI & Auth**: Consolidated bottom navigation to 5 spaced tabs + Header Search/Notifications/Account chrome; redesigned Workspace Home & Home Dashboard with Quick Access grid, progressive `"More workspace tools"`/`"More dashboard insights"`, and `<SkeletonList>` loaders; added `<SkeletonList>` + `<ScreenState kind="error" onRetry>` recovery on `MethodPickerScreen`; decluttered `TasksHomeScreen`, `CreateTaskSheet` (`Manual | AI Text | Voice` selector at top), `EditTaskSheet`, `TaskDetailScreen`, `ProjectDetailScreen` (`OverviewTab`, `PeopleTab`, `StructureTab`, `MilestonesTab`), `QuickIdeaCaptureSheet`, `AiDraftCard`, and `AiTaskCreatorScreen`.
- **Attendance, Field Duty, Location Intelligence, HRMS, Leave, Approvals, Notifications, Reports, Directory & Account**: Fixed `TeamAttendanceScreen` Daily tab leakage and collapsed filter walls into `<Sheet>`s; decluttered `TodayAttendanceCard` around live timers + Break `<Sheet>` + `"More options"`; added human snapshot diffs (`snapshotDiff.ts`); grouped `HrmsHomeScreen`, lazy-fetched `HrmsShiftsScreen`, enforced preview/confirmation `<ConfirmActionSheet>` flows before HR/legal/destructive mutations, added `accessibility*` attributes across all **18/18** HRMS screens, unified Leave entry points, and upgraded Approvals, Notifications, Directory/People/OrgChart, Reports/Analytics/Workload/Billing, Daily/SavedViews/Search, Account, and `SignedOutScreen`.
- **Verification**: Expanded `tests/unit/design/graphite-v2-ui.test.tsx` (`12/12`); verified `typecheck` (0 errors), `eslint` (0 errors), `check:api-drift` (OK), `check:permissions-drift` (`306/306`), Jest (`66` passed / `12` env-gated skipped suites; `1,117` passed / `72` skipped tests in `5.998 s`), Vite web build (`2,579` modules, `5.61 s`), Live Vite Web Preview (`http://127.0.0.1:5173/`, `2` SVGs, `0` console errors), and Metro iOS (`5.9M`) & Android (`5.9M`) release JS bundles.

### Operations — Voroa move attempted, rolled back (2026-12-09)

- Production data copied to Voroa and verified identical, but the ~215 ms round trip kept the backend from booting; production returned to the VPS database with no data loss.

### Fixed — Mobile e-mail sign-in and attendance risk flags (2026-12-09, e9432c1)
- Mobile "Continue with Email" now opens the password screen and signs in with e-mail + password; "Sign in with Email Code" requests an e-mail code (MOB-AUTH-001).
- Mobile attendance reads `riskFlags = null` (days without a punch) as no flags instead of rejecting the response (MOB-ATT-001).

### Added — Multi-industry demo data generator (2026-12-09)

- `backend/src/scripts/generate-demo-data.ts` (`npm run demo:generate`): 20 fictional industry workspaces with people, shifts, holidays, attendance, leave, projects, tasks and HRMS records; dry run, seed, sizes, resume, demo-only reset, validation report, production guard. Guide: `docs/operations/DEMO_DATA_GENERATOR.md`.
- Production: demo workspaces generated for `loginpass306@gmail.com` (e-mail only, password set by the owner), outbound channels locked for them, complimentary billing.

### Changed — Production go-live (2026-12-09)

- Backend runs in production mode: no test OTP, mandatory admin MFA, rotated OTP secret, real OTP rate limits, stricter CORS; WhatsApp and email OTP both live.
- Production password/session policy: 60 s OTP resend, passwords need uppercase + number, max 10 sessions per account.

### Fixed

- Attendance governance and entitlement summaries now read location tracking from the correct field.

### Added — Admin "log in as user", billing catalog (2026-12-09)

- Super Admin can sign in as a user for 5–120 minutes with a reason; the user is emailed, everything is audited, credentials/payments/admin console stay locked, and a red banner offers Exit back to the admin session.
- Published billing catalog: 4 paid plans, priced Task/HRMS/Attendance modules, 2 bundles, 3 coupons, 14-day trial, GST 18%.
- Turning WhatsApp OTP off in platform settings now applies to every OTP flow.

### Changed — Release: all branches merged into `main`, backend + web deployed (2026-12-08)

- Merged Attendance 3.0 Parts 04–07, 09, 10, 13, 14, HRMS payroll integration, Quick Rules / Automation Part 2, Multi-PostgreSQL Phase 1, AI feature switches (`feat/ai-phase`) and Notifications Part 5A into `main` (`8e79f16`).
- Restored platform loading-screen setting validation; regenerated OpenAPI contract and mobile API types.
- Deployed backend to the VPS (migrations 20270104–20270110, 20270113) and web to Vercel production.

### Added — Attendance 3.0 Part 14: Super Admin & Platform Governance (2026-12-08)

- Extended SaaS `catalog.ts`, `platform-settings.service.ts` (`11` `attendance.platform.*` keys), `saas-seed.service.ts`, and `entitlements.service.ts` with granular Attendance sub-features (`attendance_policies`, `attendance_shifts`, `attendance_calendar`, `attendance_manual`, `attendance_bulk_import`, `attendance_field`), capacity caps (`policies`, `shifts`, `locations`, `trustedDevicesPerEmployee`, `bulkRecords`, `importRows`, `selfieSizeKb`), `WEB`/`MOBILE` channel controls, suspension enforcement, and non-overridable security/privacy floors without creating duplicate billing or admin engines (`DEC-308`, `DEC-309`).
- Implemented `AttendanceGovernanceService` and `/platform/attendance/*` Super Admin endpoints (`overview`, `workspaces`, `detail`, `updateGovernance`, `runWorkspaceMaintenance`, `auditLogs`, `invalidateCaches`) excluding `PERSONAL` workspaces and PII, plus non-destructive maintenance actions and OpenAPI contract sync (`contracts/api/openapi.json`).
- Enforced server-authoritative ceilings, security floors, and channel restrictions across HR & HRMS services (`AttendanceReconciliationService`, `AttendanceService`, `AttendancePoliciesService`, `HrmsShiftsHolidaysService`, `AttendanceCalendarService`, `AttendanceOperationsService`, `AttendanceVerificationService`, `AttendanceChannelsService`, `FieldWorkforceService`).
- Built Web Super Admin `Attendance Governance` console (`web-frontend/src/components/admin/pages/attendance.tsx`), added `Attendance` tab to `WorkspaceDrawer`, and updated customer Web (`/attendance/settings`, `/attendance`) and Mobile (`TodayAttendanceCard`, `useTodayAttendance`, `AttendanceHomeScreen`, `AttendancePolicyScreen`) to surface `platformLocks`, channel restrictions, offline batch caps, and read-only governance banners (`DEC-310`, report: `ATTENDANCE_V3_PART_14_REPORT.md`).

### Added — Multi-PostgreSQL Phase 1: Database Registry (2026-12-08)

- Super Admin → Infrastructure → Databases: totals, control-plane status, regions, registered databases, detail drawer (health, latency trend, provider notes, history) and a seven-step Add database wizard.
- `/platform/databases` API (permissions `databases.read`, `databases.manage`; step-up and reason on changes; audit-logged): register, edit, test, check now, rotate credentials, maintenance/disable, re-encrypt secrets.
- `DatabaseConnectionManager`, AES-256-GCM credential vault (`DB_REGISTRY_ENCRYPTION_KEYS`), SSRF host guard, read-only probe with schema comparison, and a leased health monitor.
- Prisma models `DatabaseServer`, `DatabaseHealthSample`; additive migration `20270113000000_database_registry`.
- `docs/database/MULTI_DATABASE_PLAN.md`: compatibility audit, setup, security notes, deploy/rollback and Phases 2–6.
- Workspace routing is intentionally not active yet.

### Added — Attendance 3.0 Part 13 (Advanced Native Mobile Attendance & Workforce Experience) (2026-12-08)

- **Backend DTO & Metadata Alignment + OpenAPI Regeneration**:
  - Extended `OfflineAttendanceEventDto` (`backend/src/modules/hr/dto/hr.dto.ts`) with optional `breakCategory`, `captureChallengeId`, `accessibilityFallback`, and `accessibilityReason`, persisting `breakCategory` during `BREAK_START` offline sync in `backend/src/modules/hr/services/attendance.service.ts`.
  - Extended `backend/src/modules/hr/services/attendance-policies.service.ts` with `workspaceTimezone`, `policyMeta`, and `authorizedLocations`, and `backend/src/modules/hr/services/attendance-command-center.service.ts` with `tomorrowSchedule` and `openExceptionsCount`; re-exported `contracts/api/openapi.json` and regenerated `mobile-frontend/src/api/generated/openapi.ts`.
- **Native Mobile Attendance & Workforce Architecture (`mobile-frontend/`)**:
  - Updated `src/config/api.ts`, `src/features/attendance/api.ts`, `src/features/hrms/api.ts` (`HrmsHolidayCalendarSchema`, `fetchHrmsHolidayCalendars`), and `src/infrastructure/permissions/attendancePermissions.ts`.
  - Added server-anchored live timers (`src/features/attendance/timer.ts`), fail-closed verification requirement evaluation (`src/features/attendance/verification.ts`), and i18n helper (`src/i18n/index.ts`), plus updates in `src/components/dates.ts`, `src/api/responses.ts`, and `src/features/workspaces/contextStore.ts`.
  - Upgraded offline attendance & outbox lifecycle (`useTodayAttendance.ts`, `attendanceOfflineService.ts`, `cacheStore.ts`, `outboxQueue.ts`, `syncEngine.ts`) with `useCachedScopedQuery`, offline break toggle, `SyncedReceipt` tracking, sign-out offline wipe (`clearAllOfflineStateOnSignOut`), and server-timestamp-gated expiry sweeps.
  - Added `AttendancePolicyScreen.tsx` and `AttendanceRequestsScreen.tsx`; upgraded `TodayAttendanceCard.tsx`, `AttendanceHomeScreen.tsx`, `AttendanceCalendarPanel.tsx`, `AttendanceHistoryScreen.tsx`, `TeamAttendanceScreen.tsx`, `MobileOperationsInboxPanel.tsx`, `MobileSupervisorCrewPanel.tsx`, `MobileFieldDutyPanel.tsx`, `MobileTeamFieldBoardPanel.tsx`, `HrmsLeaveScreen.tsx`, `HrmsShiftsScreen.tsx`, `HomeDashboard.tsx`, `useHomeDashboard.ts`, `PreferencesScreen.tsx`, `ProfileScreen.tsx`, `src/infrastructure/deep-linking/deepLinkParser.ts`, `src/features/notifications/logic.ts`, `src/navigation/types.ts`, `src/navigation/TenantNavigator.tsx`, and `src/navigation/index.tsx`.
  - Added 5 Jest test suites under `mobile-frontend/tests/unit/part13-attendance/` and verified full backend (`16/16` unit suites, `6/6` PG16 E2E suites) + mobile (`check:api-drift`, `check:permissions-drift` `300/300`, `tsc`, `eslint`, Jest `69` passed / `12` skipped of `81` suites, Vite `999 modules`, Metro `v0.81.5` iOS & Android JS bundles).

### Added — Attendance 3.0 Part 10 (Advanced HRMS, Attendance, Leave & Payroll Deep Integration) (2026-12-08)

- **Schema & Domain Engine (`20270110000000_hrms_attendance_payroll_deep_integration`):**
  - Additive-only PostgreSQL migration (`67/67`) extending `attendance_records`, `leave_requests`, `hrms_leave_policies`, `hrms_leave_ledgers`, `hrms_shift_definitions`, `hrms_workforce_requests`, `hrms_payroll_settings`, `hrms_payroll_retro_adjustments`, `hrms_attendance_periods`, and `hrms_attendance_period_snapshots`.
  - Pure integration domain engine (`hrms-attendance-integration.domain.ts`) with dynamic hourly leave conversion (`resolveLeaveDurationUnits`), IANA-timezone night-window overlap (`computeNightWindowOverlapMinutes`), exclusive 4-bucket overtime categorization (`categorizeOvertimeMinutes`), `computeLateDeductionDays`, itemized `computeShiftAndWorkAllowances`, `classifyLeaveAttendanceConflicts`, `evaluateCompOffLotsFifo`, `computeUnifiedPayableAndLop`, `evaluatePeriodReadiness`, and strictly advisory `computeAttendanceTaskUtilization` (`payrollImpact: 'NONE'`).
- **Services, APIs, Automation & Verification:**
  - Added [`HrmsWorkforceIntegrationService`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-workforce-integration.service.ts) and new routes for leave conflicts (`GET .../hrms/leave/conflicts`, `POST .../hrms/leave/conflicts/resolve`), Comp-Off FIFO lots (`GET .../hrms/leave/comp-off/ledger`, `POST .../hrms/leave/comp-off/sweep-expiry`, `POST .../hrms/leave/comp-off/adjust`, `GrantHolidayCompOffDto`), payroll readiness (`GET .../hrms/payroll/readiness`), RBAC-gated salary simulator (`POST .../hrms/payroll/salary-impact-preview`), canonical SHA-256 snapshot verification & diffs (`GET .../hrms/attendance-periods/:periodKey/verify-snapshots`), retro valuation & counter-entry reversal (`GET .../hrms/payroll/retro-adjustments/:adjustmentId/preview`, `POST .../reverse`), cross-module consistency scan/repair (`GET/POST .../hrms/integration/consistency(/repair)`), and advisory utilization (`GET .../hrms/analytics/attendance-utilization`).
  - Registered Part 10 triggers in `HRMS_AUTOMATION_CAPABILITIES` (`hrms.leave_conflict_detected`, `hrms.compoff_lifecycle`, `hrms.attendance_period_integration`, `hrms.payroll_lifecycle`).
  - Fixed live PG16 defects in `listLeaveAttendanceConflicts` (`prisma.hrmsAuditLog`), `lockPeriod` + canonical sorted-key `JSONB` SHA-256 verification, exit-leave TX `cancelledAt`/`idempotencyKey` guards, default `COMPENSATORY` `compOffEnabled`, and non-wall-clock retro `resolvedTargetPeriod`.
- **Web & Mobile Frontend (`contracts/api/openapi.json`, `web-frontend/`, `mobile-frontend/`):**
  - Updated Web pages (`payroll/settings`, `payroll/runs`, `leave`, `employees/[employeeId]`, `me`, `analytics`, `attendance/operations`) and Mobile screens (`HrmsEmployeeProfileScreen`, `HrmsSelfServiceScreen`, `HrmsLeaveScreen`, `HrmsAnalyticsScreen`) plus regenerated `mobile-frontend/src/api/generated/openapi.ts`.
  - Verified post-final-edit: Backend `tsc`/`build` + `15/15` unit suites (`136/136`), PG16 E2E `14/14` suites (`62/62`, incl. `attendance-v3-part10-postgres` `4/4`), Web `48/48` unit suites (`246/246`) + `next build` (`115/115` pages), and Mobile drift/tsc/eslint + Jest (`64` passed / `12` pre-skipped).

### Added — Attendance 3.0 Part 09 (Field Workforce & Location-Based Attendance Integration) (2026-12-07)
- **Database Schema & Migration (`20270109000000_field_workforce_location_attendance`)**:
  - Extended `WorkspaceLocation` (`referenceCode`, `status`, `effectiveFrom`, `effectiveTo`, `permittedMethods`, `verificationRules`, `assignedDepartmentIds`, `assignedEmployeeIds`, `isTemporary`, `isRemoteAuthorized`), `AttendanceRecord` (`fieldWorkMinutes`, `officeMinutes`, `travelMinutes`, `waitingMinutes`, `unclassifiedFieldMinutes`, `activeLocationId`, `activeLocationName`), and `AttendanceSession` (`locationId`, `fieldVisitId`, `isPayableTravel`), plus added `FieldLocationAuthorization` and `FieldClientVisit` with clean rollback in `migration.down.sql` (`66` PostgreSQL migrations verified clean on all 3 test DBs).
  - Restored truncated schema blocks in `backend/prisma/schema.prisma` (`HrmsTeamTransferRequest` through `HrmsEmployeeAvailability` plus Part 04 and Part 07 models).
- **Field Workforce Domain, Backend APIs & Automation Triggers**:
  - Added pure interval/geofence/anomaly domain (`field-workforce.domain.ts`: `mergeMsIntervals`, `subtractMsIntervals`, `distanceToGeofenceMeters`, `isPointInPolygon`, `evaluateTemporaryGeofenceAuthorizations`, `normalizeFieldPolicyConfig`, `detectFieldVisitAnomalies`, `classifyFieldAvailabilityState`) and integrated mutually exclusive office/field/travel/waiting calculation into `AttendanceCalculator`.
  - Added `FieldWorkforceService` and `FieldWorkforceController` (`/api/v1/workspaces/:workspaceId/attendance/field/{overview,board,exceptions,timeline/:employeeId,locations,authorizations,visits,work-mode/switch,work-mode/requests}`), enforcing `PENDING_APPROVAL` + maker-checker (`SELF_APPROVAL_FORBIDDEN`), scheduled `FieldClientVisit` lifecycle + outcome gate (`VISIT_OUTCOME_REQUIRED`) without auto-completing `Task` (`TaskActivity` recorded instead), strict `TimeEntry` & `HrmsAttendancePeriod` isolation, Location Intelligence OFF fallback, and remote coordinate redaction (`REMOTE_PRIVACY_PROTECTED`).
  - Registered 4 implemented Automation Studio triggers in `AttendanceAutomationService` (`attendance.field_work_mode_changed`, `attendance.field_visit_checked_in`, `attendance.field_visit_completed`, `attendance.temporary_location_requested`) and exported `contracts/api/openapi.json`.
- **Web & Mobile Field Workforce UI**:
  - Built `/attendance/field` (`FieldLocationsAuthPanel`, `FieldClientVisitsPanel`, `FieldTimelinePanel`, `FieldExceptionsPanel`), added mid-shift mode transitions, updated `PolicyRuleEditor`, `TaskLocationPanel`, `places/page.tsx`, `route-access.ts`, `navigation-fallback.ts`, and restored `<CommandCenterFilterBar>` in `/attendance/page.tsx`.
  - Built `MobileFieldDutyPanel` (`AttendanceHomeScreen`) and `MobileTeamFieldBoardPanel` (`TeamAttendanceScreen` `'FIELD'` tab), regenerated `mobile-frontend/src/api/generated/openapi.ts` (`300/300` permissions, `0` API drift), and added Part 09 unit tests (`tests/unit/part9/attendance-leave.test.ts`).
- **Fixed**:
  - Fixed `TrackingPolicyService` querying non-existent `attendanceRules` on `hrmsWorkspaceSettings` instead of `workspaceSettings` (caught by PG16 E2E).
  - Added `WORKING_REMOTE` state classification and aligned mobile `OFFLINE_MODE_MAP` `sessionType` values.


### Added & Changed (Attendance 3.0 Part 07: Advanced Workforce Operations, Attendance Corrections & Approval Center — 2026-12-07)
- **Schema & Migration (`backend/prisma/`)**: Added additive migration `20270108000000_attendance_workforce_ops_approval_center` (with companion `migration.down.sql`) extending `HrmsWorkforceRequest` (`before_snapshot`, `after_snapshot`, `snapshot_hash`, `evidence_urls`, `attachment_asset_id`, `dispute_category`, `sla_due_at`, `last_reminder_at`, `last_escalated_at`, `escalation_count` + SLA index `hrms_workforce_requests_workspace_id_status_sla_due_at_idx`) and adding `AttendanceImportBatch`, `AttendanceImportTemplate`, `AttendanceBulkOperationJob`, and `AttendanceAdjustmentEntry`. Verified `npx prisma validate`, `schema.prisma` (`10,928` lines), and `65` migrations up to date across both PG16 test databases.
- **Workforce Operations & Approval Center Backend (`backend/src/modules/hr/`, `hrms/`, `user-context/`)**: Added `attendance-operations.domain.ts` (`sanitizeSpreadsheetCell`/`sanitizeImportedText`, RFC 4180 CSV parser, ExcelJS XLSX template/report generator & parser, `suggestColumnMapping`, `buildBeforeAfterDiff`, `computeAttendanceStateHash`, `evaluateMakerCheckerRequirement`, `generateMissingPunchSuggestion`), `attendance-operations.dto.ts`, `AttendanceOperationsService`, and `AttendanceOperationsController` (33 endpoints registered before `HrController`). Delivered operations overview + payroll closing blockers, side-effect-free `manual/preview` + `manual/v3` (multi-session + paid/unpaid categorized breaks via `AttendanceReconciliationService.computeDayCalculation`/`previewEmployeeDay`), 8-action bulk engine (`ALL_OR_NOTHING`/`PARTIAL_SUCCESS`/idempotency/`LOCKED` protection), guided CSV/XLSX import pipeline with saved mapping templates & formula-neutralized `.csv`/`.xlsx` error downloads, 9-category Smart Missing Punch queue (`isSuggestionOnly: true`), disputes + unified approval center (`APPROVE`/`REJECT`/`REQUEST_CHANGES`/`REQUEST_PROOF`, comments, resubmit, withdraw, delegate, escalate, `SELF_APPROVAL_DISALLOWED` `403`, `APPROVAL_STALE` `409`), deduplicated SLA sweep (also wired into `AttendanceAutomationService.triggerWorkspaceSweep`), supervisor crew roll call (including `userId: null` accountless workers under scoped `ATTENDANCE_APPROVE | EDIT | MANAGE`), immutable `AttendanceAdjustmentEntry` ledger + compensating reversals (`reversalOfId`), `HrmsWorkforceCoordinatorService` event isolation (`ATTENDANCE_*` skip + `approval.changes_requested`), and `attendance-operations` navigation entry (`/attendance/operations`, order `242`).
- **Web & Mobile UI (`web-frontend/`, `mobile-frontend/`, `contracts/api/openapi.json`)**: Exported updated `contracts/api/openapi.json` and regenerated `mobile-frontend/src/api/generated/openapi.ts`. Built Web `/attendance/operations` 7-tab Workforce Operations & Approval Center (`BeforeAfterComparisonCard`, `ManualAttendanceOperationsPanel`, `BulkOperationsPanel`, `ImportWizardPanel`, `MissingPunchResolutionPanel`, `SupervisorCrewPanel`, `UnifiedApprovalCenterPanel`, `AdjustmentLedgerPanel`), added `Maker-Checker & SLA` tab in `PolicyRuleEditor`, linked Operations from `/attendance` and `/attendance/corrections`, and added `tests/unit/attendance-v3-part07.test.ts`. Extended Mobile `api.ts`/`config/api.ts`, added `MobileOperationsInboxPanel.tsx` & `MobileSupervisorCrewPanel.tsx`, upgraded `AttendanceHistoryScreen.tsx` (dispute submission) & `TeamAttendanceScreen.tsx` (`Approvals` & `Crew` tabs), and extended `tests/unit/part9/attendance-leave.test.ts`.
- **Verification**: Backend `prisma validate`, `prisma migrate status` (`65` migrations OK on `task_management_hierarchy_test` and `task_management_location_intel_test`), `tsc --noEmit` `0`, `nest build` `0` (`task-6009`); Backend Unit Batch (`13` suites run, `task-6009`) **11/13 PASS (`107/109`)** (`attendance-operations.domain.spec.ts` **7/7 PASS**, 2 pre-existing unrelated failures); PG16 E2E sequential (`task-5776`, `task-5881`, `task-5927`, `task-5952`) **13/13 Attendance/HRMS/Location/Prompt6 suites (`60/60` PASS)** + `approvals.e2e-spec.ts` (`task-5972`) **52/54 PASS** (2 pre-existing `APPROVALS-2` failures); Web `tsc --noEmit` `0`, `node --test` **47/47 suites, 244/244 PASS**, Next.js `14.2.35` build (`121` route entries, `/attendance/operations` `14.6 kB` / `144 kB`) `0` errors (`task-6030`); Mobile `tsc --noEmit` `0`, `check:permissions-drift` `300/300` OK, `check:api-drift` OK, targeted ESLint `0` errors (`7` warnings), Jest **64 passed, 12 skipped / 1,080 passed, 72 skipped** (`task-6038`). Detailed report in `ATTENDANCE_V3_PART_07_REPORT.md`.

### Added & Changed (Attendance 3.0 Part 06: Advanced Attendance Calendar, Employee Timeline & Attendance Matrix — 2026-12-07)
- **Schema & Migration (`backend/prisma/`)**: Added additive index migration `20270107000000_attendance_calendar_matrix_indexes` (and rollback `backend/prisma/rollbacks/20270107000000_attendance_calendar_matrix_indexes.down.sql`) adding 4 composite PostgreSQL range/filter indexes across `leave_requests`, `hrms_shift_roster_entries`, and `hrms_workforce_requests`. Verified `npx prisma validate`, `schema.prisma` (`10,779` lines), and `64` migrations up to date across both PG16 test databases.
- **Calendar, Timeline & Matrix Backend (`backend/src/modules/hr/`, `productivity-views/`, `user-context/`)**: Added `attendance-calendar.domain.ts` (`deriveCalendarDayCell`, `summarizeEmployeeCalendarPeriod`, `buildYearlyHeatmap`, `buildDailyTimelineSegments`, `matchesCalendarCellFilters`, `escapeCalendarCsvCell`, `buildMatrixCalendarCsv`, `buildEmployeeCalendarCsv`), `attendance-calendar.dto.ts`, `AttendanceCalendarService`, and 9 `/attendance/calendar/*` endpoints (`employee`, `heatmap`, `matrix`, `day-detail`, `export`, `views`, `views/:viewId`, `preferences`) placed ahead of `:recordId` wildcard routes. Enforced non-punitive future/leave/holiday status derivation, leap-year `366`-day heatmaps, full-month summaries on paginated matrix slices, split-shift gap & overnight cross-midnight timelines with raw vs adjusted timestamps, strict `403 FILTER_SCOPE_FORBIDDEN` & raw coordinate redaction (`redactRecordForScopedActor`), `409 DUPLICATE_CORRECTION_REQUEST` + `correctionCategory` on `submitCorrection`, `lockedByPeriod`/`retroAdjustmentCreated` + `attendance.bulk_corrected` on `bulkCorrect`, `hrms.attendance_period*`/`hrms.payroll*` cache epoch invalidation, isolated `ATTENDANCE_CALENDAR` `SavedView`s, and `attendance-calendar` navigation registration (`/attendance/calendar`).
- **Web & Mobile UI (`web-frontend/`, `mobile-frontend/`, `contracts/api/openapi.json`)**: Exported updated `contracts/api/openapi.json` and regenerated `mobile-frontend/src/api/generated/openapi.ts`. Built Web `/attendance/calendar` (`src/components/attendance/calendar/*` + `CalendarSummaryAndLegend`, `EmployeeCalendarGrid`, `YearlyHeatmapGrid`, `OrganizationAttendanceMatrix`), upgraded `EmployeeAttendanceDrawer` (Daily Breakdown + Interactive Timeline tabs + deep-link CTA) and `/attendance/corrections` (URL prefill + category + target employee), added navigation route access + `attendance-v3-part06.test.ts`. Extended Mobile `api.ts`/`config/api.ts`, added `AttendanceCalendarPanel.tsx` & `TeamMatrixPanel.tsx`, upgraded `AttendanceHistoryScreen` (Calendar swipe grid / Punch list / Corrections + Day Timeline & Correction modals + offline cache) and `TeamAttendanceScreen` (Team Matrix toggle + cell inspection), and extended `tests/unit/part9/attendance-leave.test.ts`.
- **Verification**: Backend `prisma validate`, `prisma migrate status` (`64` migrations OK on `task_management_hierarchy_test` and `task_management_location_intel_test`), `tsc --noEmit` 0, `nest build` 0, `export-openapi.ts` OK; Backend Unit Batch **14/14 suites, 127/127 PASS** (`task-5159`); PG16 E2E sequential (`task-5167`, `task-5182`): **11/11 suites (`53/53` tests PASS)**; Web `tsc --noEmit` 0, `node --test` **46/46 suites, 241/241 PASS**, Next.js `14.2.35` build (`119` route entries) `0` errors (`task-5123`); Mobile `generate:api` + `check:api-drift` OK, `check:permissions-drift` `300/300` OK, targeted ESLint `0` errors (`3` warnings), `tsc` 0, Jest **64 suites passed, 12 skipped / 1,079 tests passed, 72 skipped** (`task-5155`). Detailed report in `ATTENDANCE_V3_PART_06_REPORT.md`.

### Added & Changed (Attendance 3.0 Part 05: Advanced Attendance Command Center & Live Workforce Dashboard — 2026-12-07)
- **Schema & Migration (`backend/prisma/`)**: Added additive index migration `20270106000000_attendance_command_center_indexes` (and rollback `backend/prisma/rollbacks/20270106000000_attendance_command_center_indexes.down.sql`) adding 8 composite indexes across `attendance_records`, `attendance_sessions`, `attendance_punch_events`, and `attendance_verification_reviews`. Restored truncated trailing lines in `schema.prisma` (`AutomationStepRun`, `AutomationStepAttempt`, `AutomationEventInbox`, `AutomationSchedule`, etc.) and regenerated Prisma Client `v5.22.0`.
- **Command Center Domain, DTOs, Service & API (`backend/src/modules/hr/`)**: Added `attendance-command-center.domain.ts` (`resolveAttendanceExperienceMode`, `isEmployeeEligibleOnDateKey`, `resolveScheduleForEmployeeOnDate`, `buildLiveWorkforceAndMetrics`, `buildOrgUnitBreakdown`, `buildCommandCenterAnalytics` with 14 server-side charts, `buildUnifiedExceptionInbox`), `attendance-command-center.dto.ts` (period presets, multi-org/status/work-mode/verification filters, sort/pagination, `fresh`, `format`), `AttendanceCommandCenterService` (overview, live board, activity feed, org breakdown, analytics, exception inbox, server-paginated records, formula-injection-safe JSON/CSV export, employee detail drawer, filter options, Redis/memory cache epoch invalidated via `OutboxService`, strict `403 FILTER_SCOPE_FORBIDDEN` scope checks & raw coordinate/selfie redaction), and 10 `/attendance/command-center/*` routes in `HrController`. Lifted hardcoded `take: 250` truncation in `AttendanceService.listAttendance` (up to `5000` with optional `limit`), added outbox events on breaks/manual adjustments/discrepancies/offline sync/verification decisions, and enriched `RealtimeGateway` `attendance.*` / `leave.*` envelopes with `branchId` + direct `user:` delivery (`invalidationOnly: true`).
- **Dashboards & Web/Mobile UI (`backend/src/modules/dashboards/`, `web-frontend/`, `mobile-frontend/`, `contracts/api/openapi.json`)**: Registered 9 `att_*` widgets and `'ATTENDANCE_COMMAND_CENTER'` layout perspective (`dashboard-widget-registry.constant.ts`, `DashboardLayoutService`, `DashboardsModule`), and enriched `HR_ATTENDANCE_OVERVIEW` (`DashboardStatisticsService.buildHrAttendanceOverview`). Upgraded Web `/attendance` with 12 modular Command Center components under `src/components/attendance/command-center/` (global filter bar, KPI strip, self-service command hero, live workforce board, WebSocket activity feed, org breakdown, device/payroll health, unified exception inbox, 14-chart analytics suite, server-paginated records table, employee detail drawer, layout customizer modal), removed `/attendance/reports` 250-row cap (`limit: 5000`), and wired `CustomizableDashboardCanvas.tsx` + `DashboardRoleViews.tsx`. Regenerated Mobile OpenAPI types and upgraded `TodayAttendanceCard.tsx`, `AttendanceHomeScreen.tsx`, `TeamAttendanceScreen.tsx`, `useHomeDashboard.ts`, and `HomeDashboard.tsx` (`attendance.`/`leave.` realtime invalidation, 7-day summary, holiday/device strip, live board KPIs, org breakdown, unified exceptions, employee detail drawer).
- **Verification**: Backend `prisma validate`, `prisma generate`, `prisma migrate status` (`63` migrations up to date on `task_management_hierarchy_test`; `63` deployed on `task_management_location_intel_test`), `tsc --noEmit`, `nest build`, `export-openapi.ts` exit 0; Backend Unit **10/10 suites, 99/99 PASS** (`task-4629`); PG16 E2E sequential post-edit (`task-4624`, `task-4629`, `task-4635`): **9/9 Attendance/HRMS suites (`40/40` PASS)** (`part05` `3/3`, `workforce-v2` `5/5`, `hrms-attendance-deep` `5/5`, `part04` `6/6`, `part03` `4/4`, `part02` `6/6`, `part01` `3/3`, `platform-ecosystem` `4/4`, `hrms-attendance-v2-deep` `4/4`) + `location-intelligence-postgres` **10/10 PASS** (**10/10 suites, 50/50 PASS**); Web `tsc --noEmit` 0, `node --test` **45/45 suites, 237/237 PASS**, Next.js `14.2.35` build `112/112` pages `0` errors; Mobile `check:api-drift` OK, `check:permissions-drift` `300/300` OK, targeted ESLint `0` errors (`3` warnings), `tsc` 0, Jest **64 suites passed, 12 skipped / 1,078 tests passed, 72 skipped**. Detailed report in `ATTENDANCE_V3_PART_05_REPORT.md`.

### Added & Changed (Attendance 3.0 Part 04: Smart Attendance Verification, Device Trust & Anti-Fraud Engine — 2026-12-07)
- **Schema & Migrations (`backend/prisma/`)**: Added additive migrations `20270104000000_attendance_verification_trust_risk` and `20270105000000_attendance_v3_part04_trust_expiry_history` (with rollbacks in `backend/prisma/rollbacks/`) adding `AttendanceTrustedDevice` (with `trustExpiresAt`), `AttendanceCaptureChallenge`, and `AttendanceVerificationReview`, upgrading `AttendanceQrNonce` uniqueness to `(terminalId, employeeId, nonce)` for multi-employee kiosk frame scanning, and extending `AttendanceRecord`, `AttendanceSession`, `AttendancePunchEvent`, and `StoredFileAsset` (`expiresAt`).
- **Verification Orchestrator, Network CIDR & Explainable Risk Engine (`backend/src/modules/hr/`, `main.ts`, `saas/`, `location-intelligence/`, `notifications/`)**: Implemented `attendance-verification.domain.ts`, `AttendanceVerificationService`, full Part 04 settings persistence in `UpdateAttendanceSettingsDto` & `AttendanceReconciliationService` (including `geofenceBoundaryToleranceMeters` `0–250`m, `deviceTrustExpiryDays`, and `LOCATION_EXCEPTION` waiver override keys), centralized `evaluateVerificationRequirements` (`AND`/`OR` factor combinations, non-bypassable Platform constraints, `checkOutVerificationPolicy`, `TRUSTED_DEVICE_EXPIRED`), fail-closed trusted proxy CIDR resolution (`attendance.platform.trustedProxyCidrs`), mock/stale/impossible-travel/replay risk signals (`neverAutoDeductOrDiscipline: true`), `x-device-id` CORS header, and privacy redaction on multi-employee views & verification timelines.
- **Selfie Hardening, Device Trust, QR History, Reviews/Appeals & Biometric Webhooks (`AttendanceChannelsService`, `FilesController`, `PlatformStorageService`, `AttendanceService`)**: Blocked `/files/upload` bypasses for `ATTENDANCE_SELFIE`, validated image magic bytes/dimensions (`inspectImageBuffer`), enforced short-lived single-use `AttendanceCaptureChallenge` + accessibility fallback (`SELFIE_FALLBACK`), logged selfie views (`attendance.selfie_viewed`), added hold-aware selfie expiry purging (`purgeExpiredSelfieEvidence`), added privacy-preserving HMAC trusted device lifecycle + trust expiry + `GET .../trusted-devices/:deviceId/activity`, scoped `GET .../qr-terminals/history` (+ optional `?action=` on token issuance), verification review appeals/decisions respecting `LOCKED` periods, offline deferred verification review (`PENDING_OFFLINE`), and HMAC-signed accountless biometric webhook summaries.
- **Web & Mobile Frontends (`web-frontend/`, `mobile-frontend/`, `contracts/api/openapi.json`)**: Added pure-TS QR SVG kiosk rendering (`renderQrSvg.ts`), QR scan history, browser identity (`deviceIdentity.ts`), `LiveSelfieCapturePanel`, `QrScannerDialog`, `VerificationEvidenceDrawer`, `VerificationReviewQueue`, `TrustedDevicesManager` (with expiry/renewal & punch activity drawer), `/attendance/corrections` Exception & Verification Center KPIs/quick actions, Policy Hub Effective Verification Preview & Temporary Location Exception waiver, Super Admin `maxSelfieRetentionDays` & `trustedProxyCidrs` UI (`AttendanceAdminPage`), regenerated Mobile OpenAPI types, fail-closed native `attendanceCaptureAdapter.ts`, `attendance.reviews` capability, `PENDING` & `EXPIRED` device trust management, single-key online/offline `idempotencyKey` preservation across `outboxQueue.ts`/`useTodayAttendance.ts`, offline expiry status notice (`offlineMaxAgeHours`) + retry/discard UI, and Mobile Manager category filters + inline Verification Evidence timeline inspector (`TeamAttendanceScreen`).
- **Verification**: Backend `prisma validate`, `prisma generate`, `prisma migrate deploy` (`62` migrations on both PG16 test DBs), `tsc --noEmit`, `nest build`, `openapi:export` exit 0; Backend Unit **5/5 suites, 50/50 PASS** (`task-3657`); PG16 E2E sequential (`task-3688`): **8/8 Attendance/HRMS suites (`37/37` PASS)** + `location-intelligence-postgres` **10/10 PASS** (**9/9 suites, 47/47 PASS**); Web `tsc` 0, Next.js `14.2.35` build `112/112` pages, Vitest **44/44 suites, 234/234 PASS** (`task-3664`); Mobile `generate:api` + `check:api-drift` OK, `check:permissions-drift` (`300/300` OK), `tsc` 0, targeted ESLint `0` errors (`21` warnings), Jest **64 suites passed, 12 skipped (`1,076` tests passed, `72` skipped)** (`task-3676`). Detailed report in `ATTENDANCE_V3_PART_04_REPORT.md`.
### Added (Automation Studio Part 2 — 2026-12-08, DEC-302, not deployed)
### Added (Automation Studio Part 2 — 2026-12-08, DEC-302, deployed 2026-12-08 `a7ae65e`)
- **Actions**: send email (workspace SMTP), send WhatsApp template (workspace WhatsApp Cloud number, approved templates, value mapping with fallbacks, live preview), richer notifications (push, priority, link), call a webhook (credentials, headers, JSON mapping, response value). New recipients: project manager, current approvers, a whole team (with audience preview).
- **Triggers**: incoming signed webhook with declared fields. Integration registry for contributed triggers and actions.
- **Safety**: per-recipient hourly limit, recipients cap, workspace hourly cap, cross-rule cycle stop, webhook circuit breaker, timeout → outcome unknown, manual retry and reconcile in Run history, WhatsApp receipts can no longer move a message backwards.
- **Insight and control**: analytics, plan usage, plan limits (`automations_max`, `automations_active_max`, `automation_runs`, `automation_actions_max`, `automation_premium`, `automation_condition_groups`), test runs in history, 19-example gallery, Super Admin → Automations (kill switch, availability, limits, retention, health). Migration `20270112000000_automation_studio_part2`.

### Added (Automation Studio Part 1: Quick Rules — 2026-12-07, DEC-301, deployed 2026-12-08 `a7ae65e`)
- **Backend**: `modules/automations` with a trigger/action catalog (15 available triggers, 14 actions; CRM, WhatsApp, commerce and Part 2 items listed as unavailable), condition evaluation with plain explanations, draft and published versions, publish/activate/pause/duplicate/archive/restore/delete, dry-run testing (`runSimulated`), run history, a polling worker with leases, retries, waits, cooldowns, run limits, loop protection, schedule and due-date sweeps. Migration `20270111000000_automation_quick_rules` (4 new tables). Permissions `automation.read/create/edit/test/activate/history/delete/messaging`; notification event `automation.message`; idea events now carry the action.
- **Web**: `/automations` (My rules, Examples, Run history), `/automations/new` and `/automations/{id}` rule editor (When / If / Then, live summary, variable picker, timing and safety settings, test panel, unsaved-change protection).

### Removed (Automations module — 2026-12-07, owner request, DEC-300)
- **Backend**: `modules/automations` (rules, Studio runtime, governance, channel and domain packs), AI automation actions, Studio capability registration in Attendance and HRMS services, approval action `TRIGGER_AUTOMATION`, automation dashboard and report metrics, `automation` workspace module, `automation.read/manage` and platform `automations.*` permissions, `automations_max`, `automation_runs` and `attendance_automation_actions` billing keys, the `AUTOMATION` wallet spend scope, `automation.failed`/`automation.message` notification events.
- **Database**: migration `20270110000000_remove_automations` drops 13 `automation_*` tables and their usage rates, counters and spend controls. The deploy backup is the only copy afterwards.
- **Web**: `/automations` pages, Studio editor, Super Admin automations page, nav and route entries, dashboard tiles, `@workflowbuilder/sdk`, `@xyflow/react`, `zustand`.
- **Mobile**: automation screens, deep links, API paths and capabilities.
- **Docs**: `docs/architecture/AUTOMATION_STUDIO_*.md`, `docs/operations/AUTOMATION_STUDIO_RELEASE_REPORT.md`.

### Changed (Automation Studio canvas on Workflow Builder SDK — 2026-12-07, branch `feat/automation-studio-redesign`)
- **Workflow Builder SDK** (`@workflowbuilder/sdk` 3.0.0, Apache-2.0) now provides the editor's palette and canvas, with Studio node cards rendered through its template slot; added `@xyflow/react` 12 and `zustand` 5 (peers). New `lib/automations/wb.ts` (definition ↔ SDK mapping, id normalisation), `studio/WorkflowCanvas.tsx`, `studio/workflow-builder.css`, `studio/fields.tsx` (schema inputs moved out of the old editor). `DEC-272`.
- **Removed** the form-style editor: simple view (`SimpleFlow.tsx`), classic `AutomationBuilder.tsx`, the old in-house canvas (`StudioCanvas.tsx`) and `TestingStudio.tsx`. `/automations/{id}` and `/automations/new` open the canvas editor (`/advanced` kept as an alias). Classic rules open read-only with **Move to Studio**.
- **Verification**: web `tsc` 0; `npm test` 266/266 (new `automation-studio-wb.test.ts`, 10 tests); `next build` 112/112; production-build walkthrough against the local backend: palette drag-and-drop, connect, `+` insert of a condition with yes/no exits, `{{` variables, save → create → reload persistence, recovery restore with UUID → engine id rename, dark mode.

### Released to branch (2026-12-07)
- `3ba0340` Automation Studio full-screen editor pushed to `feat/mobile-app`; Vercel branch build succeeded. Production web alias not yet promoted (DEPLOY-WEB-001, needs owner Vercel login). No backend deploy needed (web-only change).

### Added & Changed (Automation Studio full-screen editor redesign — 2026-12-07, branch `feat/automation-studio-redesign`, not deployed)
- **Web editor**: full-screen builder on `/automations/{new,id}` and `/automations/{new,id}/advanced` (app navigation hidden while editing) with a toolbar (breadcrumb, editable name, live/draft badge, autosave status, Simple/Canvas switch, undo/redo, version history, Test, Publish, overflow with pause/resume, duplicate, shortcuts); searchable, collapsible, resizable step library grouped by module with favourites, recents and server lock reasons; infinite canvas with multi/box select, group drag with grid snap and alignment guides, copy/paste/duplicate/delete, context menus, inline insert on connections, labelled branch edges, minimap, run overlay; semantic node component; quick picker; inspector with `{{` variable autocomplete and per-step chargeability; WHEN → IF → THEN → NEXT simple view on the same definition; execution console (problems, server dry run, permission-gated live run, run timeline with output/billing/deliveries); publish review grouped by area. New `lib/automations/canvas.ts`, `components/automations/studio/*`; removed `AdvancedBuilder.tsx`. Doc: `docs/architecture/AUTOMATION_STUDIO_EDITOR.md`; `DEC-270`, `DEC-271`.
- **Cost UX**: cost tab and publish review show only server figures (estimate range, wallet balance where billing.view, budget, paused spending) plus channel billing from the adapter matrix: own SMTP/WhatsApp carry no Intellix.Bot charge, platform senders blocked pending Central Wallet approval (AUTO-BLK-001).
- **Mobile editor**: steps can be reordered; the edit screen shows the server cost estimate (`POST /workspaces/{ws}/automations/estimate`).
- **Verification**: web `tsc` 0, `npm test` 55 suites / 256 tests pass (new `automation-studio-canvas.test.ts`, 25 tests), `next build` 112/112 pages; mobile `tsc` 0, ESLint 0 on touched files, new `automation-mobile-cost.test.ts` + `automation-mobile-editor.test.ts` 10/10, permissions drift 300/300 (api drift fails at the base commit, pre-existing); signed-in browser walkthrough against a local backend and a disposable test DB at 1440, 768 and 375 px, light and dark. Known gaps in `.ai/KNOWN_ISSUES.md` §73.

### Deployed (2026-12-07)
- Backend `feat/mobile-app@20151ae` live on the VPS: Automation Studio Parts 2–8, Attendance 3.0 Parts 01–03 (policy engine, scheduling engine), Attendance 2.0/HRMS period closing, Google Calendar import. Migrations `20261231020000`–`20270103000000` (6) applied after a database backup.
- Google Calendar decision renumbered `DEC-245` → `DEC-269` (collided with Automation Part 5).

### Fixed (Automation Studio Part 8 known issues — 2026-12-07)
- **Mobile lint (`REL-NOTE-001`)**: fixed the 19 pre-existing ESLint errors — import order in `TaskDetailScreen.tsx` and `tests/unit/location/tracking-engine.test.ts`; unused imports and `any` casts in `tests/unit/tasks/schemas.test.ts` (now a typed `parsed()` helper). Mobile lint 0 errors, tsc 0, Jest 64 suites / 1,073 tests passed.

### Added & Changed (Attendance 3.0 Part 03: Advanced Shift, Roster & Workforce Scheduling Engine — 2026-12-07)
- **Schema & Migration (`backend/prisma/`)**: Added additive migration `20270103000000_attendance_scheduling_engine` (with companion `backend/prisma/rollbacks/20270103000000_attendance_scheduling_engine.down.sql`) adding `HrmsShiftDefinitionVersion`, `HrmsRotationPattern`, `HrmsRosterPublication`, `HrmsStaffingRequirement`, `HrmsOpenShift`, and `HrmsEmployeeAvailability`, plus extensions on `AttendanceRecord` (`shiftVersion`), `HrmsWorkspaceSettings` (`schedulingConfig`), `HrmsShiftDefinition`, `HrmsShiftAssignment`, `HrmsShiftRosterEntry`, and `HrmsWorkforceRequest`.
- **Shift, Split-Window & Rotation Engine (`hr/domain/attendance-calculator.ts`, `hr/domain/attendance-policy.domain.ts`, `hrms/domain/scheduling-engine.domain.ts`, `hr/services/attendance-reconciliation.service.ts`)**: Completed fixed, flex (`flexCoreStart`/`flexCoreEnd`), rotational, automatic cross-midnight, multi-segment split (`resolveSplitSegmentAnchors` with paid/unpaid/optional segments, midpoint-clamped session matching, gap exclusion, per-segment lateness/early-exit, and `MISSING_SEGMENT_PUNCH`/`OPTIONAL_SKIPPED`), part-time, and temporary shift calculation; completed DTO/DB mappings for `paidBreakMinutes`, `halfDayMinutes`, `flexCoreStart`, `flexCoreEnd`, `requiredMethods`, `earlyDepartureGraceMinutes`, and `maxDailyWorkMinutes`; pinned historical `shiftVersion` (`HrmsShiftDefinitionVersion`) across attendance reconciliation and payroll (`PER_HOUR` & versioned allowances); gave published roster overrides (`WORKING`/`OFF`/`HOLIDAY`) precedence over default weekend rules.
- **Roster Planning, Publishing, Open Shifts, Swaps & Availability (`HrmsSchedulingService`, `HrmsShiftsHolidaysService`, `HrmsAutomationService`, `HrmsController`)**: Added explicit nested DTO classes (`@ValidateNested` + `@Type`) across `hrms-workforce.dto.ts` and `hrms-scheduling.dto.ts`; implemented shift duplication/status/version history, rotation preview/apply, bulk assign, period copy, draft batch isolation, publish diff preview (`getPublicationDiff`), immediate/scheduled `HrmsRosterPublication` with selective affected-only `hrms.roster.published` notifications, acknowledgment, locked-period guards, staffing coverage & deterministic zero-AI candidate ranking (`rankSchedulingCandidates`), concurrency-safe `pg_advisory_xact_lock` open-shift claim/assign/cancel, peer-accepted swap & atomic replacement/open-shift workflows, employee availability CRUD, conflict center, scheduling analytics, and `HrmsAutomationService` Domain 9 sweep (`processScheduledPublications`, expired swaps/open shifts, `hrms.shift.upcoming`).
- **Web & Mobile UI (`web-frontend/`, `mobile-frontend/`)**: Upgraded `/hrms/shifts` into a 6-tab Scheduling Studio (`RosterPlannerTab`, `ShiftTemplatesTab`, `RotationsTab`, `StaffingOpenShiftsTab`, `SchedulingRequestsAvailabilityTab`, `OverviewConflictsSettingsTab`) with Daily/Weekly/Monthly planner views, grouping, pagination, drag/drop, undo, bulk/copy, draft/diff/publish, coverage bars, deterministic candidate suggestions, peer swaps, availability, holidays, and conflicts/analytics; added `hrms.shiftsManage` capability and upgraded Mobile `HrmsShiftsScreen` with Today's Shift Hero + split-segment breakdown + Weekly/Monthly roster + Acknowledge, Open Shifts claim, Peer Swap Accept/Decline/Withdraw + Manager Decide, Availability editor, and Manager Coverage & Conflicts tab.
- **Verification**: Backend `prisma validate`, `prisma generate`, `prisma migrate deploy` (`59` migrations on `task_management_hierarchy_test`), `tsc --noEmit`, `nest build`, `openapi:export` exit 0; Unit `4/4` suites (`36/36` PASS); PG16 E2E `7/7` Attendance/HRMS suites (`31/31` PASS); Web `npm run build` (`112/112` pages) & `typecheck` exit 0, `npm run test` `43/43` (`231/231` PASS); Mobile `check:api-drift`, `check:permissions-drift` (`300/300`), `typecheck`, touched ESLint (`0` errors/`0` warnings), `tests/unit/hrms.test.ts` + `capabilities.test.ts` (`15/15` PASS), `npm test` `64` passed / `12` skipped (`1,073` passed / `72` skipped). Detailed report in `ATTENDANCE_V3_PART_03_REPORT.md`.

### Added & Changed (Attendance 3.0 Part 02: Advanced Attendance Policy & Rules Engine — 2026-12-07)
- **Schema & Migration (`backend/prisma/`)**: Added additive migration `20270102000000_attendance_policy_engine` (with companion `backend/prisma/rollbacks/20270102000000_attendance_policy_engine.down.sql`) introducing `AttendancePolicy`, `AttendancePolicyVersion`, `AttendancePolicyAssignment`, and `AttendancePolicyWaiver` plus `AttendanceSession.breakCategory` and `HrmsLeaveLedger.expiresAt`.
- **Policy Engine & API (`backend/src/modules/hr/`)**: Added `attendance-policy.domain.ts`, `attendance-policy.dto.ts`, `AttendancePoliciesService`, and `AttendancePoliciesController` (`/workspaces/:workspaceId/attendance/policies/*`) supporting lazy default fallback initialization from `WorkspaceSettings.attendanceRules`, 4 built-in templates (`STANDARD_OFFICE`, `HYBRID_FLEX`, `FIELD_FORCE`, `SHIFT_MANUFACTURING`), immutable policy versioning & scheduled activations (`AttendanceAutomationService`), 10-scope hierarchical assignments with configurable middle precedence & overlap conflict detection, time-bounded employee waivers, effective-policy inspector, `my-allowances`, manager `team-overview`, zero-side-effect simulator, and `recalculate-unlocked` skipping `LOCKED` attendance periods and finalized payroll records.
- **Runtime Rule Enforcement & Calculation (`attendance-reconciliation.service.ts`, `attendance.service.ts`, `attendance-calculator.ts`)**: Threaded `resolveEffectivePolicyForEmployee` (with historical `policyVersionId` pinning) and `calculateAttendanceOutcomeWithPolicy` (derived-only punch rounding preserving raw evidence, flexible/fixed/shift work modes, categorized break caps, monthly late budgets & progressive warning levels, OT categories/multipliers & caps preserving raw holiday `overtimeMinutes` under post-approval, Comp-Off qualification, `regularizationSubmissionWindowDays: null` default when unconfigured, multi-method `verificationCombinations`, `allowedLocationIds`, and `manualEntryMode`).
- **Web & Mobile UI (`web-frontend/`, `mobile-frontend/`)**: Added 5-tab `/attendance/settings` Policy Hub (`AttendancePoliciesHub`, `PolicyRuleEditor`), `/attendance` & `/attendance/corrections` `EmployeePolicySummaryCards` + regularization quota/window banners, Mobile break-category chips & My Policy/Allowances card (`AttendanceHomeScreen`), and Manager Team Policies & Exceptions panel (`TeamAttendanceScreen`).
- **Verification**: Backend `prisma validate`, `tsc --noEmit`, `nest build` exit 0; Unit `3/3` suites (`29/29` PASS); PG16 E2E `6/6` suites (`27/27` PASS); Web `next build` (`112/112` pages), `tsc --noEmit` 0, `npm test` `42/42` (`229/229` PASS); Mobile `check:api-drift`, `check:permissions-drift` (`300/300`), `tsc --noEmit` 0, attendance ESLint `0` errors/`0` warnings, `npm test` `64` passed / `12` skipped (`1,072` passed / `72` skipped). Detailed report in `ATTENDANCE_V3_PART_02_REPORT.md`.

### Added & Fixed (Automation Studio Part 8: Mobile completion and release engineering — 2026-12-07)
- **Mobile**: Studio dashboard card, "New" automation, simplified create/edit/publish (one trigger, optional priority check, up to five comment/message steps), advanced workflows opened read-only and saved back unchanged, stale-draft conflict handling, double-tap protection, run timeline with delivery states and authorized ledger links to Billing, `/automations/runs/{id}` deep link.
- **Fixed**: Studio rule re-activation now applies the automation policy and publish access, and the classic activate/pause/archive endpoints hand Studio rules to Studio (P8-001); web history rows are keyboard reachable and errors are announced (P8-002).
- **Tests**: `automation-release-postgres` (cross-client journeys, workspace isolation of every surface, delayed-message access recheck, funds-for-one race, balance statement, burst/backlog/outage measurements); mobile `automation-mobile-editor.test.ts`.
- **Docs**: `docs/operations/AUTOMATION_STUDIO_RELEASE_REPORT.md` (traceability, reconciliation, load, rollout, rollback, verdict READY FOR NAMED SCOPE).

### Added & Fixed (Attendance 3.0 Part 01: Core Engine Stabilization, Security & Data Integrity — 2026-12-07)
- **Server-Authoritative Capture & Geofence Security (`backend/src/modules/hr/` + `location-intelligence/`)**: Eliminated client `insidePlace`, verification flag, and calculated total trusting; updated `LocationOperationsService.attendanceWithLocation` to pass actual coordinates, accuracy, `isMocked`, `clientRecordedAt`, and `method: 'GPS'`; added `WorkspaceLocation` geofence evaluation, GPS accuracy/staleness/`MOCKED` rejection, and structured RFC 7807 fields in `HttpExceptionFilter`.
- **Atomic Transactions & Live Session State (`attendance.service.ts`, `attendance-channels.service.ts`, `attendance-calculator.ts`)**: Threaded Prisma `TransactionClient` (`txClient`) across `runWithEmployeeLock`, QR token verification + single-use nonce consumption, punches, sessions, recalculation, manual/discrepancy/correction/bulk/offline/biometric flows, and `OutboxService.recordEvent`; added `deriveAttendanceLiveState` (`NOT_CHECKED_IN`, `WORKING`, `ON_BREAK`, `CHECKED_OUT`, `MISSING_PUNCH`, `PENDING_VERIFICATION`, `PENDING_OFFLINE_SYNC`), multi-session `checkOutAt: null` clearing on re-check-in, `checkoutDuringBreakPolicy` (`AUTO_CLOSE_BREAK` vs `BLOCK`), and `liveState` on `startBreak`/`endBreak`.
- **Calculation Accuracy & Automated Absence Engine (`attendance-calculator.ts`, `attendance-reconciliation.service.ts`, `attendance-automation.service.ts`)**: Replaced the implicit break deduction cliff with a monotonic ramp plus inter-session gap crediting, zeroed 0-min checkouts, prioritized employment boundaries before holidays, added `HOURLY` `startTime`/`endTime` fallback, and added lease-guarded `runAbsenceSweep` (`AUTO_ABSENT_LOP` / `FLAG_FOR_REVIEW`, excluding approved leaves/holidays/weekoffs/pre-join/active overnight/approved `ON_DUTY`/offline punches, emitting `attendance.absent`).
- **HRMS, Leave, Dashboards & Governance (`hrms-attendance-period.service.ts`, `hrms-payroll-runs.service.ts`, `leave.service.ts`, `dashboard-metrics.helper.ts`, `dashboard-statistics.service.ts`, `saas-seed.service.ts`, `entitlements.service.ts`, `attendance-automation.service.ts`)**: Excluded unlogged past working days from `payableDays` when `attendanceModuleSubscribed`, paid strictly `approvedOvertimeMinutes` without `empOt` double-counting, blocked period lock on pending leaves/workforce requests, guarded `LeaveService` impersonation (`403`), restored manager accountless leave scoping + transactional overlap/totalHours checks, updated `computeAttendanceSummary` (`REMOTE` + `employeeId` + dynamic `biometricDevices`), blocked `PERSONAL` workspaces from all attendance keys/endpoints, added `READ` entitlement gates, and enforced `DEC-215` (`verified: false` on `ATTENDANCE_CENTRAL_WALLET_POLICY_REF`).
- **Web & Mobile (`web-frontend/`, `mobile-frontend/`, `contracts/api/openapi.json`)**: Fixed `/attendance/employees` Rules-of-Hooks `useMemo` inside `useEffect`, updated Web `/attendance` and Mobile `deriveTodayState` / `useTodayAttendance` / `TodayAttendanceCard` / `AttendanceHomeScreen` for multi-session/break parity, offline queued/conflicted/rejected state, and online network error surfacing (`notice.kind = 'error'`); exported `openapi.json` and regenerated Mobile OpenAPI types.
- **Verification**: Backend Unit `11/11` suites (`128/128` PASS), PG16 E2E `6/6` Attendance/HRMS/Location suites (`31/31` PASS; pre-existing `modular-billing.e2e-spec.ts` `2/29` at 2-vs-3 module seed expectation), Web `42/42` suites (`229/229` PASS) + `next build` exit 0, Mobile `63` suites (`1,067` tests PASS, `12` suites / `72` tests skipped) + `tsc`/`check:api-drift`/`check:permissions-drift` (`300/300`) clean.

### Added & Fixed (Automation Studio Part 7: Templates, Testing Studio, analytics, administration and financial controls — 2026-12-07)
- **Templates**: global (built-in overdue escalation, approval reminder, low-balance alert; Super Admin managed) and workspace templates; save-as-template replaces workspace ids with placeholders and drops connection ids and secrets; clone checks every value against the destination workspace and creates a private draft; publish revalidates.
- **Testing Studio**: `POST /automations/{id}/simulate` runs the same graph rules, condition evaluator and variable resolver as the worker with simulated actions, read-only quotes and funds checks, recipient previews and a replay fingerprint. A simulation guard makes the outbox, notifications, wallet and worker throw if anything tries to write during a simulation. Web "Test" panel in the builder.
- **History and analytics**: paged history (who it ran as, status, failure, retries, timing, charges and ledger links for billing.view), metrics (performance, reliability, failures, blocked runs, module/workflow breakdowns, daily/monthly spend, pending reconciliation, budget, allowances) by local day in any IANA time zone, and a ledger reconciliation report. Web `/automations/history`; mobile "Recent runs" with delivery states.
- **Controls**: platform, per-workspace platform and workspace layers (most restrictive wins) for availability, modules, capabilities, active rules, schedule interval, workflow size, concurrency, AI/message quotas, channels, templates, retention, builder/publish access and low-balance behaviour; emergency execution pause (worker claim boundary) and spending pause; central spending limits extended with daily, per-run and per-workflow limits and alert thresholds (deduplicated). Web `/automations/settings`, Super Admin › Automations (policy, workspace, queue, charges, global templates); platform permissions `automations.read|manage|finance`. Ownership transfer.
- **Migration**: `20270101000000_automation_studio_governance` (+ rollback).
- **Docs**: `docs/architecture/AUTOMATION_STUDIO_GOVERNANCE.md`.

### Added & Fixed (Automation Studio Part 6: Notifications, AI, integrations and provider metering — 2026-12-06)
- **Channels**: "Send a message" through the notification engine (in-app, the workspace's own email/WhatsApp, free push); platform paid channels stay blocked (DEC-215, DEC-249). Google Calendar queue step. AI steps (classify, summarize, extract, enhance task, suggest assignee) through the Intellix AI Engine, charged by the AI credit ledger.
- **Fixed**: provider timeouts and interrupted sends no longer release the hold and re-send (now held for review, resolved once by an admin); WhatsApp status webhooks fail closed without a signing secret; run details hide hold, receipt and ledger references without billing.view.
- **API**: adapter matrix, per-step delivery states, delivery resolve. Web run panel; mobile delivery states (Part 7).
- **Docs**: `docs/architecture/AUTOMATION_STUDIO_CHANNELS_AI.md`.

### Added & Fixed (Automation Studio Part 5: Cross-module triggers, conditions and actions — 2026-12-06)
- **Domain pack** (`backend/src/modules/automations/domain/`): event contracts with tenant, required-data, producer and consent checks before any run starts; 22 domain triggers (tasks, projects, departments, approvals, workspace, HRMS lifecycle, reports, location, billing) and 3 actions (`tasks.action.create_task`, `departments.action.notify_managers`, `reports.action.deliver_report`) executed through their owning services; `task.overdue` sweep.
- **Origin propagation**: events recorded inside a Studio step carry the rule, run and chain depth; a rule never re-triggers itself.
- **Producers**: geofence entry/exit/dwell and billing alerts now reach the outbox (ids only / no amounts, deterministic ids).
- **API**: `GET /workspaces/{ws}/automations/module-matrix`; web "What automations can connect to" panel and mobile coverage section; builders pick task lists and reports.
- **Fixed**: round-robin advisory-lock failures were swallowed (AUTO-004); suspended workspaces no longer start event runs; PROJECT-scoped rules now match project events.
- **Docs**: `docs/architecture/AUTOMATION_STUDIO_DOMAIN_PACK.md`.

### Added & Fixed (Automation Studio Part 4: Advanced Visual Builder & Workflow Lifecycle — 2026-12-06)
- **Schema & Migrations (`backend/prisma/`)**: Integrated `20261230000000_automation_runtime_wallet_holds` and `20261231000000_automation_version_lineage` (`restored_from_version`, `change_note` on `automation_rule_versions`, plus `prisma/rollbacks/*.down.sql`) onto `feat/mobile-app`.
- **Backend Graph Semantics, Lifecycle & Runtime (`AutomationsModule` + `SaasCoreModule`)**:
  - Added trigger-seeded reachability (`UNREACHABLE` / `ALWAYS` / `CONDITIONAL`), `ANY`/`ALL` join analysis (`JOIN_ALL_UNSATISFIABLE`, `JOIN_POLICY_UNUSED`, `TIMEOUT_PATH_MISSING`), branch-guaranteed variable checks (`VARIABLE_NOT_ON_ALL_PATHS` across both `{{...}}` templates and `core.condition.expression` paths), layout-independent `definitionHash`, and `diffDefinitions` (`graph-analysis.ts`, `definition-validator.ts`, `definition-diff.ts`, `workflow-definition.ts`).
  - Added `POST /automations/:id/publish-check`, `GET /automations/:id/versions`, `GET /automations/:id/versions/:version`, `GET /automations/:id/versions/compare`, and `POST /automations/:id/rollback` (revalidates historical definitions under live permissions, entitlements, references, sub-workflows, and budgets, then publishes append-only `v(N+1)` while in-flight runs remain pinned to their starting `versionId`).
  - Enforced pinned `flow.subworkflow` (`{ ruleId, version }`) workspace ownership, input compatibility, cycle/recursion rejection, depth `<= 3`, `SUBWORKFLOW_FAILED` vs `failed`-port recovery routing, and cascade cancellation across open `WAITING` steps and child sub-workflow runs.
  - Added recursive sub-workflow cost roll-up in `AutomationCatalogService.costBounds`, sub-workflow budget enforcement in `AutomationStudioService.spendPolicy` (`ESTIMATE_EXCEEDS_BUDGET`), and read-only `CentralWalletService.getSpendSummary` (`walletAvailableMinor`, `monthlyRemainingMinor`, `runAllowance`) in `/workspaces/:ws/automations/estimate`. Restored accidentally dropped `LOADER_STYLES` / `ui.loader.*` validation in `OperationsService.checked`.
- **Web Advanced Visual Builder (`web-frontend/`)**: Built `/automations/new/advanced` and `/automations/[ruleId]/advanced` (`AdvancedBuilder.tsx`, `lib/automations/graph.ts`, `automation-studio.api.ts`) with HTML5 palette drag-and-drop, pointer & keyboard canvas manipulation, zoom/fit/minimap/auto-layout, 100-step undo/redo, typed nested branch editor (`conditionFieldsAt`), variable selector, node/field/edge/policy validation highlighting, `localStorage` autosave recovery, version diff/rollback drawer, live wallet/budget cost card, and lossless simple ↔ advanced round trips.
- **Mobile Read-Only Studio Outline (`mobile-frontend/`)**: Added `StudioWorkflowOutline.tsx` and `.passthrough()` `AutomationRuleDefinitionViewSchema` (`studioDefinition.ts`, `AutomationDetailScreen.tsx`) so mobile displays advanced Studio graphs with reach/join badges and preserves them read-only when `basicEditBlockers` are present.
- **Verification**: Backend `tsc` `0`, `nest build` `0`, ESLint `0`, OpenAPI exported, Unit + Integration `75/75 suites (705/705 PASS)`, PG16 E2E `automation-advanced-builder-postgres` `9/9 PASS` + Parts 1–3 & security E2E `61/61 PASS`; Web `tsc` `0`, `npm test` `39/39 suites (221/221 PASS)`, `next build` `0`; Mobile `tsc` `0`, ESLint `0` errors, `check:api-drift` & `check:permissions-drift` (`300/300`) `OK`, automation unit suites `3/3 PASS` (`automation-studio-definition.test.ts` `5/5`).

### Added & Fixed (Attendance 2.0 + HRMS Deep Integration & Period Closing — 2026-12-06)
- **Schema & Migration (`backend/prisma/migrations/20261231030000_hrms_attendance_period_closing/`)**: Added `HrmsAttendancePeriod` and `HrmsAttendancePeriodSnapshot` tables, period closing/reopen relations on `HrmsPayrollRun`, and `is_on_duty`, `raw_overtime_minutes`, `approved_overtime_minutes`, `locked_period_id`, `period_locked_at` on `attendance_records` (with companion `rollback.sql`).
- **Attendance 2.0 Fixes & Integration (`HrModule` + `HrmsModule`)**: Exported shared `resolveAssignedShiftAssignment` for rotational shift cycles; enforced `joiningDate`/`exitDate` employment boundaries, approved `ON_DUTY` reconciliation, and `overtimeRequiresApproval` split; added monthly attendance period closing (`prepare` -> blocker gate -> `ApprovalEngineService` -> SHA-256 `LOCKED` snapshot -> mandatory-reason `REOPENED`), payroll snapshot consumption, idempotent holiday/weekly-off comp-off credits, and `POST /hrms/employees/sync-workspace`.
- **Defect Fixes During Verification**: Allowed `ATTENDANCE_APPROVE` or `ATTENDANCE_EDIT` (scoped) in `AttendanceService.bulkCorrections`; guarded webhook `processedCount` for locked periods and added `rawBody: true` fallback; restored self-service `updateEmployee` (`assertAnyAccess` + `RESTRICTED_FIELD_CORRECTION_REQUIRED`); extended `getEmployeeAttendanceSummary` lookback window up to `365` days; preserved `scopedEmployeeIds` across `HrmsPayrollRunsService.calculateRun` recalculations.
- **Web & Mobile**: Added Monthly Attendance Closing UI (`app/hrms/payroll/runs/page.tsx`), rotational shift & `ON_DUTY` controls (`app/hrms/shifts/page.tsx`), Attendance 2.0 metrics on Employee/ESS/Team pages, workspace member/attendance sync (`app/hrms/settings/page.tsx`), and synced Mobile OpenAPI client + HRMS screens (`HrmsShiftsScreen`, `HrmsEmployeeProfileScreen`, `HrmsSelfServiceScreen`, `HrmsManagerHubScreen`).
- **Verification**: `nest build` exit 0; OpenAPI exported (`contracts/api/openapi.json`); Backend Unit `7/7 suites (81/81 PASS)`; Backend PG16 E2E `3/3 suites (14/14 PASS)` across `attendance-workforce-v2`, `hrms-attendance-deep-integration`, and `hrms-attendance-v2-deep-integration`; Mobile `check:api-drift` + `check:permissions-drift` (300 keys) + ESLint (0 errors) + `tsc` (0 errors) + Jest `3/3 suites (23/23 PASS)`; Web HRMS/Attendance `tsc` 0 errors (4 unrelated concurrent Automation Studio errors) & `npm test` `37/38 suites (211/212 PASS; 1 unrelated concurrent failure)`.

### Changed (Deploys keep existing data — 2026-12-06)
- **Deploy script**: `infrastructure/deploy/deploy-backend.sh` backs up the database to `/opt/intellixbot/backups/` before migrating (keeps the newest 10) and stops the deploy if the backup fails.
- **Docs**: `AGENTS.md` §4 and `docs/operations/VPS_DEPLOYMENT.md` state that a deploy, redeploy, rehost or update must never reset existing data, and list the commands that are forbidden on the server.
- **VPS test server**: OTP request limits raised to 1000000 at the owner's request (see KNOWN_ISSUES §63).

### Added & Fixed (Web frontend on Vercel — 2026-12-06)
- **Deployment**: `web-frontend/` hosted on Vercel (project `intellixbot-web`), API URL configured through `NEXT_PUBLIC_API_BASE_URL` / `NEXT_PUBLIC_API_URL`.
- **Fixed**: `web-frontend/src/app/notifications/page.tsx` restored the mark read/unread and snooze actions lost in `fc896fd`, which had broken `next build`.
### Security / Fixed (Part 5A notifications, increment 1 — 2026-12-06, branch `feat/notifications-5a`)
- Customer SMTP now connects to the IP address that passed the private-network check (TLS still verified against the host name), closing a DNS-rebinding gap; hex IPv4-mapped IPv6 addresses (`::ffff:7f00:1`) are blocked; only SMTP ports 25, 465, 587 and 2525 are accepted.
- An email or WhatsApp send that may already have been accepted (timeout after the message was handed over) is no longer retried or failed over; it ends as `UNKNOWN_OUTCOME` and can only be retried by an operator after a duplicate warning. SMTP timeouts before the message was sent stay retryable.
- Queued deliveries are dropped right before sending when the recipient opted out of the channel meanwhile, or when the task, approval or project behind a reminder/overdue/pending notice was finished, decided or removed.
- Automation Studio "Send notification" steps are idempotent: a re-sent step reuses the same deliveries.

### Added (Part 5A notifications, increment 1)
- `GET /notifications/provider-capabilities`: what each notification provider supports and what blocks the rest.
- Workspace notification usage includes `billingOwnership` (messages per channel by who bears the external cost); usage is recorded only, nothing is charged.
- Web: "Outcome unknown" status in workspace and Super Admin delivery logs.
- Report: `docs/architecture/PART_05A_NOTIFICATION_IMPLEMENTATION_REPORT.md`.

### Added (Google Calendar → tasks — 2026-12-06)
- Events added to the Intellix.Bot calendar in Google become tasks assigned to the connected person; editing an event's title, time or length in Google updates its task. Deleting an event keeps the task; repeating events are skipped. New settings `importFromGoogle` (default on) and `importWorkspaceId`, shown under "From Google Calendar" in the calendar panel. Migration `20270101000000_calendar_google_import`.
- OpenAPI regenerated; also picks up the `channel` path parameter on two platform notification routes that the contract was missing.

### Merged (Automation Studio into feat/mobile-app — 2026-12-06)
- Merged `feat/automation-studio-runtime` (Automation Studio runtime, wallet holds, simple and advanced canvas builder, workflow lifecycle) into `feat/mobile-app`; resolved additive conflicts in `schema.prisma` and `saas-core.module.ts`; fixed web type errors in `lib/automations/graph.ts` and `AdvancedBuilder.tsx`.

### Added & Changed (Deep Integration: Existing Attendance Module with HRMS — 2026-12-05)
- **Schema & Migration (`backend/prisma/migrations/20261231010000_hrms_attendance_deep_integration/`)**: Separated immutable raw punch evidence (`raw_check_in_at`, `raw_check_out_at`, `raw_source`, `raw_evidence`) from calculated attendance outcomes (`payable_units`, `break_minutes`, `paid_leave_minutes`, `unpaid_leave_minutes`, `discrepancy_code`, `discrepancy_status`, `payroll_run_id`, `payroll_locked_at`); added `AttendanceSession` and `HrmsPayrollRetroAdjustment`; added shift allowance rules on `HrmsShiftDefinition` and attendance reconciliation cutoff fields on `HrmsPayrollRun` (with companion `rollback.sql`).
- **Backend (`HrModule` + `LocationIntelModule` + `HrmsModule`)**: Added `attendance-calculator.ts` and `AttendanceReconciliationService` (overnight shift date-key resolution, DST-safe elapsed math, policy precedence `EMPLOYEE > TEAM > DEPARTMENT > BRANCH > WORKSPACE > WorkspaceSettings`, explicit break deductions, half-day/hourly leave reconciliation without erasing raw punches); added `break-start`/`break-end`, persisted `/attendance/settings`, real Approval-Engine-backed `/attendance/corrections`, `/attendance/sources`, and `/attendance/:recordId/resolve-discrepancy`; integrated `LocationOperationsService` geofence enforcement & stamps; eliminated Leave/Attendance double-counting in `HrmsPayrollRunsService`, added shift allowances, policy late-arrival deductions, payroll cut-off discrepancy gate, finalization attendance locking, and post-finalization retro adjustments; synced transfers, offboarding/archive cleanup, employee attendance summaries, and `HrmsAccessService.attendanceModuleSubscribed`.
- **Web & Mobile**: Fixed workspace timezone & `employeeId` null handling in Attendance Dashboard and Reports; replaced fake local-only UI in `/attendance/{settings,corrections,devices}` with real backend workflows and honest capture-source status; added half-day/hourly & approved-leave cancellation in `/leave`; added **Attendance & Shifts** tab on `/hrms/employees/[employeeId]` and **Attendance cut-off / Retro adjustments** tab on `/hrms/payroll/runs`; added mobile Break toggle, Shift/Discrepancy history details, nullable `userId` leave compatibility, and Employee Profile Attendance summary.
- **Verification**: Added `backend/test/unit/hr/attendance-calculator.spec.ts` (`7/7`) and `backend/test/e2e/hrms-attendance-deep-integration.e2e-spec.ts` (`5/5` PG16 E2E); exported `contracts/api/openapi.json`; added `docs/product/HRMS_ATTENDANCE_DEEP_INTEGRATION_REPORT.md`.

### Added (HRMS Part 04: Employee Lifecycle & Talent Management Platform — 2026-12-05)
- **Schema & Migration (`backend/prisma/`)**: Added `20261229000000_hrms_lifecycle_talent` with 26 models (`HrmsJobRequisition`, `HrmsJobOpening`, `HrmsCandidate`, `HrmsCandidateApplication`, `HrmsInterview`, `HrmsCandidateOffer`, `HrmsOnboardingTemplate`, `HrmsOnboardingPlan`, `HrmsOnboardingTask`, `HrmsPerformanceCycle`, `HrmsEmployeeGoal`, `HrmsPerformanceReview`, `HrmsPerformancePip`, `HrmsSkill`, `HrmsRoleCompetency`, `HrmsEmployeeSkill`, `HrmsTrainingProgram`, `HrmsTrainingEnrollment`, `HrmsEmployeeCertification`, `HrmsSuccessionPlan`, `HrmsAsset`, `HrmsAssetAssignment`, `HrmsHelpdeskTicket`, `HrmsGrievance`, `HrmsOffboardingCase`, `HrmsOffboardingClearanceItem`) and extended `HrmsWorkspaceSettings` (`careersPortalEnabled`, `careersConfig`, `employeeRetentionMonths`).
- **SaaS, RBAC Isolation, Private Storage, AI & Notifications**: Added 7 HRMS sub-features (`hrms_recruitment`, `hrms_onboarding`, `hrms_performance`, `hrms_learning`, `hrms_assets`, `hrms_helpdesk`, `hrms_offboarding`), 16 RBAC permissions (`HRMS_GRIEVANCES_MANAGE` strictly isolated to `OWNER` & `HR_ADMIN`; `PermissionScope.OWN` on submit keys), private storage guards (`403 USE_HRMS_RECRUITMENT` / `403 USE_HRMS_HELPDESK`), `RELIEVING_LETTER` document category, `hrms` AI feature flags (`hrms.ai_jd`, `hrms.ai_resume_summary`, `hrms.ai_review_draft`), 8 notification events, and 7 navigation entries (`order` 341–347).
- **Backend Lifecycle Services & APIs (`backend/src/modules/hrms/`)**: Added `dto/hrms-lifecycle.dto.ts`, `services/hrms-recruitment.service.ts` (requisitions, openings, Kanban pipeline, interviews, offer PDFs, opt-in public careers portal, zero-duplicate candidate-to-employee conversion, human-reviewed AI drafts), `services/hrms-onboarding.service.ts` (scoped templates, Tasks module integration with standalone fallback, probation tracking/approvals), `services/hrms-performance.service.ts` (OKRs/KPIs, weighted 360 cycles, PIPs, read-only non-auto-rating Task insights, promotion/increment recommendations), `services/hrms-learning.service.ts` (skills, competency matrices, department skill gap analysis, mandatory trainings, certifications, succession plans), `services/hrms-assets-helpdesk.service.ts` (asset lifecycle & employee acknowledgment, HR helpdesk tickets, AES-256-GCM encrypted grievances with conflict-of-interest exclusion), `services/hrms-offboarding.service.ts` (exit approvals, auto-linked asset recovery clearance, open Task handover, Last Owner Rule access revocation, F&F Payroll run integration, Relieving/Experience PDFs), `controllers/hrms-lifecycle.controller.ts`, `controllers/hrms-public-careers.controller.ts`, and `backend/test/unit/hrms-lifecycle.spec.ts`; updated `hrms-workforce-coordinator.service.ts`, `hrms-access.service.ts`, `hrms.module.ts`, and `contracts/api/openapi.json`.
- **Web Frontend (`web-frontend/`)**: Added `lib/api/hrms-lifecycle.api.ts`, `components/hrms/LifecycleSubNav.tsx`, 7 authenticated screens (`/hrms/recruitment`, `/hrms/onboarding`, `/hrms/performance`, `/hrms/learning`, `/hrms/assets`, `/hrms/helpdesk`, `/hrms/offboarding`), 1 public careers portal (`/careers/[workspaceSlug]`), longest-prefix `route-access.ts` guards, navigation updates, and expanded `tests/unit/hrms.test.ts`.
- **Mobile Frontend (`mobile-frontend/`)**: Synced 297 permission keys and OpenAPI types; added 9 `notInPersonal` lifecycle capabilities, canonical API paths & Zod schemas, 4 parity screens (`HrmsOnboardingScreen`, `HrmsPerformanceScreen`, `HrmsLearningAssetsScreen`, `HrmsHelpdeskScreen`), and expanded `tests/unit/hrms.test.ts`.

### Changed (Mobile premium UI/UX — 2026-12-05)
- **Design tokens v2** (`mobile-frontend/src/design/`): AA contrast for secondary/muted/semantic text, dark-mode filled buttons legible, new pressed/fill/tint/skeleton tokens, `sizes` and `motion` scales (DEC-225).
- **Shared components**: Icon (26 drawn icons), IconButton, Sheet with grabber, Toast, Skeleton, Chip, TextField, SearchField, CountBadge/StatusDot, reduced-motion Modal, ListGroup; Button gains tertiary variant, icons, 36/44/52 sizes; ScreenState gains marks and actions.
- **Screens**: Tasks home/list/filter sheet/create sheet, auth back buttons, Workspace home (grouped with icons), home metric tiles, My location tracking and Team locations brought into the new design; behaviour unchanged.
- **Accessibility**: Reduce Motion honoured by 15 sheets and the auth stack; labelled time-entry delete; readable placeholders in 20 files.
- Report: `mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md`. SVG libraries PROPOSED (DEC-226).

### Added (Platform allowances & Billing & Plan — 2026-12-05)
- **Free workspace and member allowance**: 5 business workspaces per owner and 3 members per workspace by default, editable with monthly per-slot prices in Super Admin → Billing → Settings; `platform_allowance_grants` ledger (migration `20261230000000_platform_allowances`).
- **Buy more**: `GET /workspaces/{id}/billing/modular/allowances`, `POST .../allowances/quote`, `POST .../allowances/checkout` (manual or online; granted when paid). Admin: `GET/POST /platform/billing/allowances`.
- **Monthly billing for extra slots**: prorated to the running period, renewal invoices issued before it ends, renew or change the count from Billing & Plan; unpaid slots make the workspace read-only after the grace period (migration `20261230010000_platform_allowance_periods`).
- **Billing & Plan** in the sidebar (Administration) and a "Workspaces & members" tab on `/billing`.

### Changed
- Creating a workspace beyond the allowance returns `WORKSPACE_PAYMENT_REQUIRED`; member-limit messages point to Billing & Plan.
- Workspace Settings → Integrations shows only the customer's own WhatsApp API and SMTP (Integrations hub). WhatsApp (IntellixAPI), outbound email, Google Calendar and webhooks are platform-managed; `integrationConfigs` updates are refused with `PLATFORM_MANAGED_INTEGRATIONS`.
- A new manual order cancels only open orders of the same purpose.


### Added (Automation Studio Part 4: advanced builder and workflow lifecycle — 2026-12-05)
- **Web**: canvas builder at `/automations/[ruleId]/advanced` and `/automations/new/advanced`: palette, drag-and-drop steps and connections, port chips, nested condition editor, value picker limited to outputs guaranteed on the path, step policies (attempts, timeout, join ANY/ALL, funds policy), sub-workflow picker with pinned version, zoom/fit/minimap/auto-arrange, undo/redo, full keyboard alternatives, server checks placed on the step and field, local recovery of unsaved edits, version history with compare and rollback, per-run cost range. Simple builder links to it and keeps advanced graphs read-only.
- **API**: `POST /automations/{id}/publish-check`, `GET /automations/{id}/versions`, `GET /automations/{id}/versions/{version}`, `GET /automations/{id}/versions/compare`, `POST /automations/{id}/rollback`; estimate returns step reach and a min–max range.
- **Validation**: explicit join policy, branch-only outputs, unsatisfiable joins, missing timeout paths, sub-workflow recursion/depth/input checks across pinned versions, worst-case cost vs monthly budget at publish and rollback.
- **Database**: migration `20261231000000_automation_version_lineage` (`restored_from_version`, `change_note`; additive, rollback script included).
- **Mobile**: `basicEditBlockers` and `outlineDefinition` helpers; regenerated API types.

### Fixed (Automation Studio Part 4)
- A run whose only active step is a wait (later steps pending) is now `WAITING`, not `RUNNING`.
- Semantic definition hash ignores edge ids and list order and includes step policies.

### Added (Automation Studio Part 3: dashboard and simple builder — 2026-12-05)
- **Web**: `/automations` dashboard (window selector, active/total rules, runs, success rate with its denominator, failed, in progress, runs-per-day chart, latest runs) and rule list (search, status/module/owner filters, paging, edit, activate/pause, duplicate, archive, delete for never-run drafts); guided builder at `/automations/new` and `/automations/[ruleId]` (trigger incl. schedules and scope, typed conditions incl. "due date before now", ordered actions with typed fields, pickers and previous-step variables, plain-language preview, cost panel, draft save with conflict handling, publish with field-level errors, read-only view of advanced graphs, move classic rules to Studio).
- **API**: automation catalog, dashboard, executions, cost estimate, duplicate, delete, status (compare-and-set); publish and activation re-check plan, permissions, active-rule limit and schedules on fresh data; audit entries for publish, status, duplicate and delete.

### Fixed (Automation Studio Part 3 — 2026-12-05)
- The old web automations page sent payloads the API rejected and called routes that do not exist; it is replaced by the dashboard and builder.

### Added (Automation Studio Part 2: durable runtime — 2026-12-05)
- **Runtime** (`backend/src/modules/automations/runtime/`): PostgreSQL-backed runs, step instances, attempts, waits, schedules and an event inbox; atomic claims with leases and recovery; dataflow graph execution (branches, parallel joins, skips); event, manual, schedule (DST-aware), webhook (HMAC, freshness, replay, schema) and pinned sub-workflow triggers; delays (incl. business hours), event and approval waits with timeouts; declarative conditions (AND/OR/NOT, previous values, custom fields, business time); bounded retries with jitter, dead letter and recovery; cancellation, resume, review of unknown outcomes; redacted outputs.
- **Central Wallet contract (PROPOSED, DEC-230)**: `CentralWalletService` with quotes, included allowances, holds (reserve/commit/release/expire/extend), refunds, spend pause and monthly budget, reconciliation; migration `20261230000000_automation_runtime_wallet_holds`.
- **API**: Studio drafts/publish/cutover/manual runs/webhook endpoints, run list/detail/cancel/resume/retry/resolve, automation spend controls, signed webhook intake.

### Fixed (Automation Studio Part 2 — 2026-12-05)
- Raw SQL timestamps are passed as UTC (the database session zone shifted JS Date parameters by 5.5 h).

### Added (Automation Studio Part 1: foundation — 2026-12-05)
- **Workflow definition schema v1** (`backend/src/modules/automations/foundation/workflow-definition.ts`): one versioned document for web, mobile and the worker, extending the approval engine graph; stable node ids, typed capability references, variable references, scope, policy references, presentation; semantic `definitionHash` and `executionKey`.
- **Capability registry** (`capability-registry.ts`, global `AutomationRegistryModule`): modules register owned triggers, conditions and actions with typed inputs/outputs, recipient resolvers, permissions, module/feature/integration requirements, billing mode and implementation state; automations registers 16 capabilities, the AI module registers `ai.action.generate_text` (unavailable: no billing contract, no executor).
- **Validation and legacy compatibility** (`definition-validator.ts`, `legacy-adapter.ts`): CONFIGURE/PUBLISH/EXECUTE modes, workspace reference checks, lossless legacy ↔ v1 conversion, idempotent backfill.
- **Event envelope v1** (`automation-event-envelope.ts`).
- **API**: `GET /workspaces/{workspaceId}/automations/capabilities`, `POST /workspaces/{workspaceId}/automations/definitions/validate`, `GET /automations/{automationId}/definition`.
- **Migration** `20261226000000_automation_studio_foundation` (additive: `engine`, draft columns, version `definition`/`schema_version`/`definition_hash`, execution `engine`/unique `execution_key`, CHECK constraints) with a rehearsed rollback script.
- **Clients**: mobile capability contract (zod) and fetcher; web automation contract helper.

### Fixed (Automation Studio Part 1 — 2026-12-05)
- Classic automation create/update now reject unknown trigger/action types, foreign workspace ids, wrong setting types and WhatsApp delivery without a billing contract (400 `AUTOMATION_DEFINITION_INVALID` with `fieldIssues`).
- A stored action type no code implements now fails the run (`AUTOMATION_ACTION_UNSUPPORTED`) instead of being recorded as succeeded.
- The classic engine and approval-triggered runs only execute `engine = 'LEGACY'` rules, so no rule can run on two engines.
- Web automations client called non-existent routes and sent a payload the backend rejected; it now uses the real routes and shape, shows real run statuses, and asks for a task before simulating.

### Added (HRMS Part 03: Payroll & Compensation Engine — 2026-12-05)
- **Schema & Migration (`backend/prisma/`)**: Added `20261228000000_hrms_payroll_compensation` with 20 Decimal-based models (`HrmsPayrollSettings`, `HrmsSalaryComponent`, `HrmsSalaryTemplate`, `HrmsEmployeeCompensation`, `HrmsSalaryRevision`, `HrmsPayrollArrear`, `HrmsStatutoryRuleSet`, `HrmsPayrollInput`, `HrmsPayrollRun`, `HrmsPayrollRunItem`, `HrmsPayrollAdjustment`, `HrmsPayslip`, `HrmsPayslipAccessLog`, `HrmsBankExportBatch`, `HrmsExpenseCategory`, `HrmsExpenseClaim`, `HrmsLoanAdvance`, `HrmsLoanRepayment`, `HrmsBenefitPlan`, `HrmsEmployeeBenefitEnrollment`).
- **SaaS, RBAC Isolation, Storage & Notifications**: Registered `hrms_payroll`, `hrms_expenses`, and `hrms_payslips` under `'HRMS'` in `catalog.ts`, `saas-seed.service.ts`, and `entitlements.service.ts`; added 11 payroll permissions in `permissions.constant.ts` strictly isolated from ordinary admins, managers, and non-payroll HR roles with separate preparation (`PAYROLL_MANAGER`) and approval (`OWNER`) grants and `PermissionScope.OWN` self-service defaults; isolated `HRMS_PAYSLIP` and `HRMS_PAYROLL_RECEIPT` files from `/files/assets/*` (`403 USE_HRMS_PAYROLL`); added 5 payroll notification events and 3 HRMS navigation entries.
- **Backend Payroll Engine & Services (`backend/src/modules/hrms/`)**: Added `domain/payroll-calculator.ts` (Decimal math, restricted AST formula engine with zero `eval`, monthly/hourly/daily/LOP/overtime calculator, configurable Indian PF/ESI/PT/TDS calculators, loan schedules, retroactive arrears, variance detection, SHA-256 snapshot hashing, INR `amountInWords`), `dto/hrms-payroll.dto.ts`, `services/hrms-statutory.service.ts` (effective-dated rule sets & `STATUTORY_CONFIG_UNVERIFIED` gate), `services/hrms-compensation.service.ts`, `services/hrms-expenses-benefits.service.ts`, `services/hrms-payroll-runs.service.ts` (full Draft-to-Finalized/Reversed lifecycle, maker-checker separation, off-cycle/F&F runs, CSV/XLSX reports, bank transfer advice CSV & manual UTR reconciliation), `services/hrms-payroll-pdf.service.ts` (branded `pdfkit` payslips, salary statements, compensation letters), `controllers/hrms-payroll.controller.ts`, and `backend/test/unit/hrms-payroll.spec.ts`; updated `hrms-workforce-coordinator.service.ts`, `hrms.module.ts`, and `contracts/api/openapi.json`.
- **Web Frontend (`web-frontend/`)**: Added `lib/api/hrms-payroll.api.ts`, `components/hrms/PayrollSubNav.tsx`, longest-prefix `/hrms/payroll/*` isolation in `route-access.ts`, 7 Payroll screens (`/hrms/payroll`, `/structures`, `/compensation`, `/runs`, `/expenses`, `/payslips`, `/settings`), and `tests/unit/hrms-payroll.test.ts`; updated `hrms.api.ts`, navigation registries, `app/hrms/page.tsx`, and `tests/unit/hrms.test.ts`.
- **Mobile Frontend (`mobile-frontend/`)**: Synced permissions (`281` keys) and regenerated `src/api/generated/openapi.ts`; added payroll/payslip/expense capabilities, API path builders, Zod schemas, `HrmsPayslipsScreen.tsx`, `HrmsExpensesScreen.tsx`, navigator/home wiring, and expanded `tests/unit/hrms.test.ts`.

### Added (HRMS Part 02: Advanced Workforce Management — 2026-12-05)
- **Schema & Migration (`backend/prisma/`)**: Added `20261224000000_hrms_workforce_management` extending `AttendanceRecord` & `LeaveRequest` (optional `userId`, duration modes, hourly/half-day/sandwich/holiday breakdowns, attendance reconciliation & shift fields) and adding 13 workforce models (`HrmsLeaveType`, `HrmsLeavePolicy`, `HrmsLeaveBalance`, `HrmsLeaveLedger`, `HrmsBlackoutDate`, `HrmsHolidayCalendar`, `HrmsHoliday`, `HrmsShiftDefinition`, `HrmsShiftAssignment`, `HrmsShiftRosterEntry`, `HrmsWorkforceRequest`, `HrmsWorkforcePolicy`, `HrmsPolicyAcknowledgment`).
- **SaaS, RBAC, Notifications, Approvals & Navigation**: Registered `hrms_leave`, `hrms_shifts`, `hrms_policies`, and `hrms_attendance_sync` under `'HRMS'` in `catalog.ts` and `entitlements.service.ts`; added 11 `HRMS_*` permissions in `permissions.constant.ts`; added 5 notification events in `notification-event-registry.ts`; registered `/hrms/leave`, `/hrms/shifts`, `/hrms/holidays`, `/hrms/policies`, `/hrms/approvals` in `navigation-registry.constant.ts`; wired `ApprovalActionsService` (`HRMS_WORKFORCE` outbox `hrms.approval.apply`) and `ApproverResolverService` (HRMS manager fallbacks).
- **Backend Services & Controller (`backend/src/modules/hrms/`)**: Added `workforce-calculator.ts`, `hrms-workforce.dto.ts`, `hrms-leave.service.ts`, `hrms-shifts-holidays.service.ts`, `hrms-policies.service.ts`, and `hrms-workforce-coordinator.service.ts`; updated `hrms-access.service.ts`, `hrms-audit.service.ts`, `hrms-settings.service.ts`, `hrms.module.ts`, `hrms.controller.ts`, and `backend/test/unit/hrms-workforce.spec.ts`.
- **Web Frontend (`web-frontend/`)**: Updated `hrms.api.ts`, `navigation-fallback.ts`, `navigation-registry.ts`, `ApprovalCenter.tsx`, `src/app/hrms/page.tsx`, and `tests/unit/hrms.test.ts`; added `/hrms/leave`, `/hrms/shifts`, `/hrms/holidays`, `/hrms/policies`, and `/hrms/approvals` pages.
- **Mobile Frontend (`mobile-frontend/`)**: Synced permissions (`270` keys) and regenerated `src/api/generated/openapi.ts`; updated `api.ts`, `capabilities.ts`, `types.ts`, `TenantNavigator.tsx`, `features/hrms/api.ts`, `HrmsHomeScreen.tsx`, and `tests/unit/hrms.test.ts`; added `HrmsLeaveScreen.tsx`, `HrmsShiftsScreen.tsx`, `HrmsPoliciesScreen.tsx`, and `HrmsApprovalsScreen.tsx`.

### Added (Location Intelligence — Google Maps — 2026-12-05)
- Google Maps as the Location Intelligence base map, selectable by the Super Admin when the Google Maps integration has Maps JavaScript and a browser key; optional Map ID; XYZ fallback.
- `GET map-config` (browser key only when Google is the map), server-proxied Google place search and place details, labelled estimated road routes across gaps (off by default, never counted), per-API daily caps, usage per Google API, connection tests per service, workspace kill switch.
- Web Google renderer behind the existing map component (markers, accuracy rings, places editable on the map, recorded/no-data/estimated paths, heat cells) with automatic fallback; Google place search in the places editor.
- Migration `20261225000000_location_intel_google_maps` (additive).

### Added (Organizational Hierarchy Remediation — Prompt 7 — 2026-12-05)
- **Web Route, Module, Loading & Role Gating (`HIER-024`)**: Expanded `ROUTE_PERMISSIONS` and added `evaluateRouteAccess` in `web-frontend/src/lib/workspace/route-access.ts` covering all Prompt 7 route families and nested routes (`/approvals`, `/ideas`, `/clients`, `/checklists`, `/tasks/*`, `/attendance/*`, `/leave`, `/hrms/*`, `/location-intelligence/*`, `/settings/*`, `/billing`, `/workspaces`, `/client-portal`) with longest-prefix matching; added `hasResolvedContext` loading hold and full-route switch evaluation in `WorkspaceContext.tsx` + `RouteAccessGate.tsx`; replaced broken `currentRole === 'OWNER' || 'ADMIN'` checks with `hasPermission(...)` grants across `/settings/notifications`, `/settings/locations`, and `/workspaces`.
- **Cross-Platform Notification Deep Links, Cache Wipe & Offline Replay Reauth (`HIER-027`, `023`)**: Wired server-reauthorized `POST /notifications/:id/open` across Web (`NotificationsPopover.tsx`, `notifications/page.tsx`) and Mobile (`InboxScreen.tsx`), added `clearWorkspaceCache` on workspace revocation/grant reduction (`cacheStore.ts`, `contextStore.ts`), gated mobile deep-link dispatch in `TenantNavigator.tsx` via `evaluateCapability`, and added capability reauthorization (`PERMISSION_REVOKED`) during offline outbox replay in `syncEngine.ts`.
- **Mobile Build Hygiene & Test Coverage (`HIER-030`)**: Fixed all mobile test fixture TS errors (`tests/unit/part8/{ai,approvals,infrastructure}.test.ts`, `tasks/idempotency.test.ts`, `hrms.test.ts`, `location/tracking-engine.test.ts`) to reach `tsc` **0 errors**, added `web-frontend/tests/unit/route-access-prompt7.test.ts` & `mobile-frontend/tests/unit/prompt7-parity-cache-offline.test.ts`, and documented the Web/Mobile feature parity matrix.
- **Verification**: Web `tsc` (**0**), `npm test` (**35/35 suites, 198/198 PASS**); Mobile `tsc` (**0**), `check:permissions-drift` (**259/259 OK**), Jest (**59/71 passed, 12 live skipped; 1,044 passed / 72 skipped, 0 failed**).

### Added (Organizational Hierarchy Remediation — Prompt 6 — 2026-12-05)
- **Workspace & Department `Team` Unification (`20261224000000_team_workspace_unification`, `HIER-009`)**: Extended `Team` in `schema.prisma` with nullable `workspaceId`, `departmentId`, `migrationBatchId`, and `migratedAt`, backed by staged cleanup and same-org / same-workspace composite FKs (`fk_teams_workspace_id`, `fk_teams_workspace_same_org`, `fk_teams_department_id`, `fk_teams_dept_same_ws`), `chk_team_visibility`, and `chk_team_member_role`. Added workspace team routes (`POST/GET workspaces/:workspaceId/teams`), org migration endpoints (`migration-preview`, `migration-backfill`, `migration-rollback`, `scope-policy` gated by `TEAM_READ`), `PRIVATE` visibility filtering, active internal `WorkspaceMembership` validation, `UpdateTeamMemberRoleDto`, `LAST_TEAM_LEADER` / `TEAM_NOT_ACTIVE` guards, and `invalidateTeamCaches`.
- **Cross-Domain Led-Team Isolation (`HIER-009`)**: Implemented `resolveLedWorkspaceTeamMemberIds` in `hierarchy-graph.helper.ts` (including strictly active `workspaceId`-linked teams and excluding unmapped `workspaceId = null` org-only teams) and wired it across `employee-scope.helper.ts`, `task-read-policy.helper.ts`, `task-write-policy.helper.ts`, `TasksService`, `AuthorizationService`, `ReportScopeService`, and `ReportQueryEngineService`; updated `NotificationRecipientService` (`SELECTED_TEAMS`/`TEAM_LEADERS`) and `ApprovalRulesService` (`options().teams`) to restrict strictly to active workspace-linked teams.
- **Role Evaluation & `TEAM_*` Workspace Grants (`HIER-025`)**: Published `TEAM_AND_DEPARTMENT_SCOPE_MATRIX` and `ROLE_TEMPLATE_EVALUATION` (`GET /permissions/role-evaluation`) documenting `TEAM_LEADER` as `COVERED_WITHOUT_DUPLICATION`; added least-privilege `TEAM_*` grants to `WORKSPACE_ROLE_PERMISSIONS` (`ADMIN` gets `TEAM_CREATE`/`READ`/`UPDATE`/`ARCHIVE`/`RESTORE`/`MEMBERS_MANAGE`; non-admin roles get `TEAM_READ`) without altering existing roles on reseed.
- **Legacy Approvals Inventory & Idempotent Adoption (`HIER-029`)**: Added `GET /workspaces/:workspaceId/approvals/legacy-inventory` and fixed `ApprovalEngineService.adoptLegacy` (`legacyDefinition(r.workflow)` fallback and accurate `moved` counters) while retaining `engineVersion < 2` compatibility when active or historical v1 rows remain (`safeToRetireV1: false`).
- **Verification**: Added `prompt6-teams-roles-legacy-approvals.spec.ts` (**6/6 PASS**) and `prompt6-teams-roles-approvals-postgres.e2e-spec.ts` (**2/2 PASS** on PG 16.16); verified `tsc --noEmit` (**0**), unit (**58/58 suites, 547/547**), integration (**7/7 suites, 33/33**), **8/8** core PG/HTTP E2E suites (**43/43**), plus `approvals.e2e-spec.ts` (**53/54**) and `tasks-postgres.e2e-spec.ts` (**8/9**).

### Added (Organizational Hierarchy Remediation — Prompt 5 — 2026-12-05)
- **Hierarchy Graph Utility & Inventory (`backend/src/modules/hr/hierarchy-graph.helper.ts`)**: Documented all 7 hierarchy/department storage locations (`HIERARCHY_FIELD_INVENTORY`), `MAX_HIERARCHY_DEPTH = 64`, `resolvePrimaryDepartmentId` (unambiguous single-department fallback, `null` when multi-department without explicit primary instead of oldest `joinedAt`), `resolveDescendantDepartmentIds`, `resolveManagedAndMemberDepartmentIds`, `resolvePrimaryReportSubtreeUserIds` (`PRIMARY` active internal reporting only; excludes `SECONDARY_MANAGER`/`TEAM_LEAD`), `resolveAncestorChainUserIds`, `acquireHierarchyLock` (`pg_advisory_xact_lock`), `assertValidReportingMutations`, and read-only `generateHierarchyConsistencyReport`.
- **PostgreSQL Graph Constraints (`20261223000000_hierarchy_graph_constraints`)**: Additive migration deploying self-link `CHECK` constraints (`chk_wm_no_self_reporting`, `chk_emp_no_self_reporting_user`, `chk_emp_no_self_primary_manager_emp`, `chk_emp_no_self_secondary_manager_emp`, `chk_err_no_self_reporting`, `chk_dept_no_self_parent`), composite same-workspace FKs (`fk_wm_reporting_manager_same_ws`, `fk_err_member_same_ws`, `fk_err_manager_same_ws`, `fk_emp_primary_mgr_same_ws`, `fk_emp_secondary_mgr_same_ws`, `fk_dept_parent_same_ws`), and filtered traversal indexes.
- **Audit Endpoint, Deep Departments & Multi-Hop Invalidations**: Added `GET workspaces/:workspaceId/hierarchy/consistency-report` (`ORG_HIERARCHY_MANAGE`); lifted legacy department depth cap `5` to `MAX_HIERARCHY_DEPTH = 64` with archived/deleted/foreign parent validation and transactional locking across `HierarchyService`, `EmployeesService`, `HrmsEmployeesService`, `AccountProvisioningService`, `InvitationsService`, and `DepartmentsService`; invalidated pre+post reporting ancestor chains multi-hop in `AuthorizationService`.
- **Transitive Read Scope & 1-Hop Approval/Notification Boundaries**: Enabled transitive primary reporting (`A -> B -> C -> D`) and sub-department visibility across `employee-scope.helper.ts`, `HrmsAccessService`, `task-read-policy.helper.ts`, `TasksService`, `ActivityFeedService`, `AuthorizationService`, `ReportScopeService`, and `ReportQueryEngineService`, while keeping `REPORTING_MANAGER` notifications (`NotificationRecipientService`), `REPORTING_MANAGER` (1-hop), and `MANAGERS_MANAGER` (2-hop) non-transitive and using `resolvePrimaryDepartmentId` in `ApproverResolverService`.
- **Verification**: Added `prompt5-hierarchy-graph-transitive.spec.ts` (**10/10**) and `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` (**3/3** on PostgreSQL 16.16); verified `tsc --noEmit` (**0**), unit (**56/56 suites, 533/533**), integration (**7/7 suites, 33/33**), and 7 core PG E2E suites (**7/7 suites, 41/41**).

### Added (Location Intelligence & Workforce Tracking — 2026-12-05)
- New module with its own platform → workspace availability, `location_intel.*` permissions (tracked, live view, history, places, settings, reports view/export, exceptions) and manager-scope limits on every API, export and realtime signal.
- Tracking policies (working hours, custom, attendance-based, task-based) assigned to members, departments or roles; per-version employee consent; employee pause; server-side schedule enforcement per reading.
- Batch ingestion with de-duplication and suspicious-reading flags; live map with status, accuracy and stale marking; travel history with stops, journeys, explicit no-data segments and playback; places with circle/polygon geofences, entry/exit/dwell events and notifications; attendance check-in/out locations; task-site visits; gap explanations with review.
- Dashboard and CSV/PDF reports (audited), opt-in heatmap, retention sweep, per-person erasure, audit of access/exports/config; interchangeable tile and geocoding providers set by the Super Admin.
- Web section `/location-intelligence` and Super Admin page; mobile foreground tracking engine with offline buffer, *My location tracking* and *Team locations*.
- Migration `20261219000000_location_intelligence` (additive).

### Added (Independent HRMS Module — 2026-12-05)
- **Modular Subscription & Entitlements**: Registered `HRMS` module (`sortOrder: 30`) inside the existing modular billing engine (`billing_modules`), with 7 feature keys (`hrms_directory`, `hrms_org_structure`, `hrms_documents`, `hrms_custom_fields`, `hrms_bulk_ops`, `hrms_confidential`, `hrms_audit`), `hrms_employees_max` employee/seat capacity enforcement, Super Admin `billing.hrms.expiredPolicy` (`INHERIT` / `READ_ONLY` / `RESTRICTED_SELF_SERVICE` / `BLOCKED`) preserving employee records on expiry, unified `/billing` management, and strict exclusion of personal workspaces.
- **Database & Schema**: Additive migration [`20261222000000_hrms_module`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/migrations/20261222000000_hrms_module/migration.sql) extending `employees` in-place (nullable `user_id` for employees with or without login accounts, org structure FKs, primary/secondary managers, probation/confirmation/exit dates, tags, JSONB personal/emergency/qualifications/previous employment, AES-256-GCM encrypted bank & confidential fields, custom field values, archival metadata) and adding 13 `hrms_*` tables (legal entities, branches, job grades, designations, teams, employee categories, custom field definitions, employment history, document templates, employee documents, document versions, workspace settings, audit logs).
- **RBAC, Security & Audit**: Added 15 `hrms.*` permissions and 4 HR system roles (`HR_ADMIN`, `HR_EXECUTIVE`, `PAYROLL_MANAGER`, `REPORTING_MANAGER`); field-level and document-level access policies; `HRMS_DOCUMENT` private storage isolation blocking direct `/files/assets/*` downloads (`403 USE_HRMS_DOCUMENTS`); AES-256-GCM bank & confidential data encryption with default masking and audited reveal; dedicated `HrmsAuditLog` + `AuditService` trail.
- **Backend API (`backend/src/modules/hrms/`)**: Complete REST API under `/workspaces/:workspaceId/hrms/*` covering subscription status, dashboard KPIs & watchlists, directory search/filter/sort/pagination, account-less employee records, safe member link/unlink without duplication, transfers/promotions with employment history, archival/restore, bulk update/transfer/archive/restore, dry-run bulk import, formula-safe CSV export, interactive cycle-safe org chart & org-unit CRUD, document upload/versioning/download/acknowledgment/expiry reminders/templates, workspace HR settings, and audit logs; exported to `contracts/api/openapi.json`.
- **Web & Mobile UI**: First-class `HRMS` module switcher & sidebar group; 6 web pages (`/hrms`, `/hrms/directory`, `/hrms/employees/[employeeId]`, `/hrms/org-chart`, `/hrms/documents`, `/hrms/settings`) and Super Admin `HRMS after expiry` control; 5 native mobile screens (`HrmsHomeScreen`, `HrmsDirectoryScreen`, `HrmsEmployeeProfileScreen`, `HrmsOrgChartScreen`, `HrmsDocumentsScreen`) with synced OpenAPI types and 259 permission keys.

### Added (Unified billing — 2026-12-05)
- Granular billing permissions `billing.subscription.manage`, `billing.seats.manage`, `billing.payments.make`, `billing.invoices.download`, `billing.details.update`, `billing.ai.request` (`billing.manage` still allows all); every billing endpoint enforces its action; overviews return `permissions`. Data migration `20261221000000_billing_granular_permissions` keeps invoice downloads for roles that could view billing.
- Web `/billing`: one page with Overview, Plans, Modules, Seats, Usage and limits, AI credits, Wallet, Payments and invoices, Billing details; linkable tabs; actions hidden per permission; personal workspaces get a free-plan page with limits, features, AI credits and "Create a business workspace".
- Mobile Account → Billing (read-only): subscription, open orders, modules and seats, limits, wallet, AI credits, invoices.

### Changed (Unified billing — 2026-12-05)
- Settings → AI usage & billing and AI notification links now open `/billing?tab=ai`.

### Added (Admin-managed loading screen — 2026-12-05)
- Platform settings `ui.loader.*` (on/off, style BAR/SPINNER/DOTS/LOGO/SKELETON, colour, message, delay, logo) in Super Admin → Platform Settings with a live preview; served in `GET /public/site` as `loader`.
- Web: global `app/loading.tsx`, top progress bar on every in-app navigation (user app and Super Admin), shared `PageLoader` for the sign-in gate and workspace switching; config cached in localStorage so it shows instantly.

### Changed (performance — 2026-12-05)
- Super Admin loads each of its 49 pages on demand; the app shell loads the task creator, AI task creator and add-person dialogs only when opened.

### Added (Notification Engine V2 — 2026-12-04)
- Audience engine: all workspace members, selected teams, team leaders, selected departments (with sub-departments), department heads, skip-level manager, direct and indirect reports, people with a permission, client contacts (client-facing events only); exclusions by person, role, department, team, audience or external users; `POST /workspaces/{id}/notifications/audience/preview` with reachable channels and exclusion reasons; `audience` on event-matrix rows and rule actions.
- Inbox: `view` (unread, mentions, important, needs_ack), module and resource filters, `POST /notifications/{id}/acknowledge`, per-item mutes (`/notifications/mutes`), push delivery receipts (`POST /notifications/push/receipts`).
- Firebase Cloud Messaging: Android/APNs message blocks (priority, TTL, collapse, channel, badge, thread), data-only mode, error classification with invalid-token cleanup and retry only when retryable, OAuth token cache, Application Default Credentials, credential verification, service-account key import, test push to the admin's own devices, environment and default channel/TTL settings.
- Devices: Firebase Installation ID and environment, one active token per installation (revokes the previous account's token on account switch), 20 active devices per person, 60-day stale expiry.
- Web: rewritten notification center, browser push (service worker, opt-in switch, receipts), devices and muted items in settings, rule audience builder with live preview, push channels in rules, Firebase admin panel.
- Mobile: Important and Needs acknowledgement views, acknowledge and mute, Firebase messaging adapter and bootstrap (native build pending), receipts and installation id.
- Migration `20261220000000_notification_engine_v2` (additive).

### Fixed (Notification Engine V2 — 2026-12-04)
- Inbox and bell popover listed only archived notifications: `isArchived=false` and `isRead=false` in the query string were read as true.
- Muted items show the item name (only while the person can still open it).
- Push acceptance was counted as delivered; it is now `ACCEPTED`/`SENT` until the app confirms receipt.
- iOS registrations were stored as raw APNs tokens and sent to FCM.
- `GET /notifications/devices` always returned 400 (route order).
- `GET /notifications/push-status` never returned the VAPID public key, so browsers could not subscribe.
- Web inbox "Open" links never appeared (lower-case resource type checks) and search fired on every keystroke; off-site deep links are now ignored.
- Rule builder could not choose recipients; private push copy hardcoded the product name.

### Security & Fixed (Organizational Hierarchy Prompt 4 — 2026-12-05)
- Unified action-aware task write, subtask, reparent, move, duplicate, assign/unassign, bulk-operation, and AI/Voice/MCP parity authorization across `TasksService`, `TaskUnifiedService`, `AiTaskCreatorService`, and `DevFallbackStore` via [`task-write-policy.helper.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/tasks/services/task-write-policy.helper.ts); removed the duplicate `removeAssignee` invocation in bulk operations so unassignment emits a single audit/outbox event.
- Enumerated all 12 `ProjectAction` workspace capability ceilings (`ALL_PROJECT_ACTIONS` / `PROJECT_ACTION_WORKSPACE_CEILINGS`) in `ProjectAccessService` and enforced ceilings plus explicit `DENY` overrides on both custom-permission writes (`ProjectCollaborationService.updateMemberPermissions`) and runtime single/batch evaluations.
- Hardened `AutomationsService` with execution-time principal & per-action RBAC rechecks (`automation.failed` on demotion/revocation), persistent `(ruleId, causationId)` execution dedup, `$transaction` + `pg_advisory_xact_lock` `ROUND_ROBIN` assignment over active eligible candidates and active workspace open task counts, and fixed `createRule`/`updateRule` reading outside `$transaction`.
- Hardened `TaskCompletionEngineService` / `TaskLocationService` proof and location-exception reviews (`assertTaskReadable(..., TASK_APPROVE)` + non-owner self-review guards) and fixed `completeTaskAuthoritatively(..., { skipPermissionCheck: true })` via `resolveCompletedTaskView`.

### Security & Fixed (Organizational Hierarchy Prompt 3 — 2026-12-04)
- **Canonical Notification Event Aliases & Registry Consistency (`HIER-006`)**: Added explicit `NOTIFICATION_EVENT_KEY_ALIASES`, `LEGACY_EVENT_KEYS_BY_CANONICAL`, `resolveApprovalOutcomeEventKey`, `normalizeNotificationEventKey`, and `getEquivalentNotificationEventKeys` in `backend/src/modules/notifications/constants/notification-event-aliases.ts` (avoiding global `_`->`.` so underscored canonical keys `task.due_date.changed`, `approval.level_activated`, `approval.changes_requested`, `employee.joined_workspace`, `billing.*`, `idea.converted_to_task`, `ai.*`, and `task.client_request.created` stay intact); marked dormant descriptors `isImplemented: false` while keeping the 6 active `ai.*` billing keys enabled; added `project.comment.added`, `client.invitation.accepted`, `task.client_request.created`, `automation.failed`; updated `NotificationRegistryService`, `NotificationRuleService`, `NotificationTemplateService`, `NotificationPolicyService`, `NotificationEscalationService`, and `NotificationEngineService` for alias normalization + legacy rule compatibility + observable unknown-event suppression (`UNKNOWN_EVENT_SUPPRESSED`); emitted missing events in `automations.service.ts`, `departments.service.ts`, `workspaces.service.ts`, `employees.service.ts`, and `tasks.service.ts`.
- **Resource-Scoped Notification Recipients, Pre-Send Reauth, Digest Redaction & Deep-Link Gating (`HIER-014`, `022`, `027`)**: Rewrote `NotificationRecipientService` (`WORKSPACE_ADMINS` via owner/ADMIN + delegated `SETTINGS_UPDATE`/`WORKSPACE_MEMBERS_MANAGE_ROLES`, `"[]"` -> zero access, `PRIVATE` project exclusion for non-member `ADMIN`s, author-only `PRIVATE` ideas, preloaded `stages.approvers` for approval concern checks, `canUserAccessNotificationTarget`, batched `filterAuthorizedNotifications`); updated `NotificationDeliveryService` for cross-alias dedup, pre-send revocation suppression (`ACCESS_REVOKED_BEFORE_DELIVERY`), minimal push copy (`WEB_PUSH`/`MOBILE_PUSH`) on private resources, per-item digest redaction, and stale lock recovery; updated `NotificationsService` & `NotificationsController` (`GET /notifications/:id`, `POST /notifications/:id/open`) to filter inbox lists/unread badge counts and return `403 NOTIFICATION_TARGET_ACCESS_DENIED` on revoked targets.
- **Retry-Safe Outbox Persistence (`HIER-022`)**: Updated `OutboxService` to persist both standalone and transactional events as `PENDING` before dispatch, use atomic `updateMany` multi-worker claims + `__completedHandlerIndices` partial-handler retry + bounded exponential backoff + `DEAD_LETTER` after 5 attempts + stale `PROCESSING` recovery.
- **Verification**: Added `prompt3-notifications-rbac-outbox.spec.ts` and `prompt3-notifications-postgres.e2e-spec.ts`; verified `tsc --noEmit` (0 errors), unit **50/50 suites (474/474)**, integration **7/7 (33/33)**, and live PG 16.16 E2E (`prompt3-notifications-postgres` **3/3**, `prompt2-lifecycle-postgres` **3/3**, `hierarchy-baseline-postgres` **4/4**, `team-access` **14/14**, `cross-tenant-security` **11/11** PASS; `approvals.e2e-spec.ts` **53/54 PASS, 1 FAIL** on pre-existing Prompt 1/4 `continues after a server stopped between approval and completion` line 718).

### Security & Fixed (Organizational Hierarchy Prompt 2 — 2026-12-04)
- **HIER-007 / HIER-012**: Implemented atomic scoped org-to-workspace suspension (`suspensionReason: ORG_SUSPENDED`, preserving separate `WORKSPACE_SUSPENDED` / `DEACTIVATED` / `REMOVED` / `EXPIRED` states on org reactivation and blocking workspace reactivation while org membership is inactive) and permanent operational cleanup (`membership-lifecycle.helper.ts`, `OrganizationsService`, `WorkspacesService`, `UserContextService`), clearing subordinate `reportingManagerId`, `EmployeeReportingRelationship`, `Department`/`Project` role assignments & memberships, active `ApprovalDelegation`s, repairing pending `ApprovalStageApprover` seats post-commit via `ApprovalEngineService.repairSeat`, and exposing `GET/POST /organizations/:organizationId/lifecycle/reconcile-preview` + `reconcile`.
- **HIER-008 / HIER-020 / HIER-021**: Constrained `ORG_INHERITED` workspace capabilities to `ORG_INHERITED_WORKSPACE_CAPABILITIES` (excluding `OWNER_ONLY_PERMISSIONS`, domain data, and non-member `PRIVATE` workspaces), fixed `custom-field-visibility.ts` for non-members (`hasMembership: false`), tightened `DashboardStatisticsService.getAuthorizedFilterOptions` dual-permission scoping, defaulted org workspace creation ownership to `org.ownerId` (`ADMIN` membership for non-owner creator), and filtered `PRIVATE` workspaces from `OrganizationsService.getOrganizationWorkspaces`.
- **HIER-012 / HIER-013**: Added Redis PubSub (`atmp:authz:invalidate`) + Redis version-stamp validation (`authz:wsver`/`authz:uver`) and `invalidateOrganizationCache` in `AuthorizationService`, post-commit invalidation across `DepartmentsService` (including clearing matching primary `departmentId` on member removal), `HierarchyService`, `ProjectCollaborationService`, and `ProjectAccessService`; converted Socket.IO resource rooms to `ws:${workspaceId}:${scope}:${resourceId}`, enforced canonical `assertTaskReadable` + `DEPARTMENT_VIEW` scope in `SubscriptionService`, and scoped `RealtimeGateway` eviction per workspace and per resource across multi-device sockets.
- **Migration**: Added nullable `suspension_reason` column to `organization_memberships` and `workspace_memberships` (`20261218000000_hierarchy_membership_suspension_reason`).

### Added (Part 04 — 2026-12-04)
- Super Admin Voice settings (transcription and dictation switches, paid fallback, recording length, concurrency, languages, retention overview) and per-workspace voice privacy in the admin.
- Usage: free, paid and unconfirmed-cost request counts; text vs transcription split.
- Two-column web task creation; full-screen mobile creation with a persistent Create button; location "Try again".

### Fixed (Part 04 — 2026-12-04)
- Web realtime listeners could apply another workspace's events after a workspace switch.
- Unbounded concurrent transcriptions per server.

### Added (Voice Intelligence Engine, Part 03 — 2026-12-04)
- Live browser dictation with interim text on web (AI tasks, ideas, reports, task comments, approval review comments, voice search), with pause/resume, cancel, edit, copy and clear.
- Workspace voice privacy setting (cloud or device only), platform setting for free-to-paid transcription fallback, voice capabilities endpoint, per-model circuit breaker, Assamese in voice language lists.
- Warning when an AI-drafted assignee name matches several members.
- Report `docs/product/VOICE_ENGINE_REPORT.md`.

### Fixed (Voice — 2026-12-04)
- A timed-out transcription could be retried on the same model and billed twice.
- Mobile generated API types were out of date with the contract (location routes from Part 01).

### Added (Organizational Hierarchy Remediation — Prompts 0 & 1 — 2026-12-04)
- Baseline symbol-to-test ledger `docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md` and reusable multi-org/multi-workspace PostgreSQL E2E fixture `backend/test/fixtures/hierarchy-rbac.fixture.ts` with `test/e2e/hierarchy-baseline-postgres.e2e-spec.ts`.
- Canonical task read-policy helper (`backend/src/modules/tasks/services/task-read-policy.helper.ts`) and HR scope helper (`backend/src/modules/hr/services/employee-scope.helper.ts`), plus `DevFallbackStore` regression coverage (`backend/test/unit/prompt1-read-access-fallback.spec.ts`).

### Security & Fixed (Organizational Hierarchy Prompt 1 — 2026-12-04)
- **HIER-001 / HIER-014 / HIER-028**: Enforced `TASK_READ` scope and `ProjectAccessService` across `TasksService` (`getTask`, linked subtasks/dependencies filtering, `listRemovedTasks`, `getTaskActivity`, `getTaskComments`, `getTaskAttachments`, `getTaskAttachmentForDownload`, `bulkOperations`, `applyFacetFiltersSortCountsAndPaginate`), `TaskCompletionEngineService` (`listCompletionProofs`, `reviewCompletionProof`, `listLocationVerifications`), and `ChecklistsService.listReviewQueue` (both Prisma and `DevFallbackStore`); added `createdBy` and `scopedProjectSet` fixes in `ProjectAccessService`.
- **HIER-002 / HIER-016**: Enforced item-level authorization before counts, pagination, details, or exports in `ActivityFeedService`; enforced `ANALYTICS_READ`, `TASK_READ`, `DEPARTMENT_VIEW`, and project privacy across `AnalyticsService` (`getDepartmentAnalytics`, `getOrganizationOverview`, `getOperationalInsights`).
- **HIER-003 / HIER-021**: Added HR scope checks to `EmployeesService` (`listEmployeeDocuments`, `downloadEmployeeDocument`, `DevFallbackStore` `listEmployees`), `AttendanceService.approveAttendance`, and `HierarchyService.getPerson` (preserving self-service); intersected `EMPLOYEES_VIEW` and `WORKSPACE_MEMBERS_READ` scopes in `PeopleDirectoryService`; returned `[]` on empty `managedTeamScope` in `DashboardStatisticsService`.
- **HIER-004**: Required `SETTINGS_READ` on `WorkspacesController.getModuleDisableImpact`; enforced asset resource-level authorization (`TASK_ATTACHMENT`, `TASK_PROOF`, `COMMENT_ATTACHMENT`, `PROJECT_ATTACHMENT` incl. `ProjectClient.canDownloadFiles`, `EMPLOYEE_DOCUMENT`, uploader-only `GENERAL` until linked, fail-closed default) and clamped signed URL expiry (`30..900s`) in `FilesController`.

### Added (Unified Task Creation, Part 02 — 2026-12-04)
- Mobile Full Create: collapsed sections for followers, start date, estimate, reminders, subtasks, checklist, recurrence with a readable preview, dependencies, location requirement, completion evidence and approval; Today / Tomorrow / Next week presets; "This task will…" summary before Create.
- Task-creation feature-parity matrix `docs/product/TASK_CREATION_PARITY.md`.

### Fixed (Task creation — 2026-12-04)
- Creating a task with unknown, deleted or other-workspace dependency ids silently dropped them; dependency cycles were not checked on create. Both now return 400.
- Web Add Task accepted files over the stated 25 MB limit, showed no upload progress, and reported "Failed to create task" when only an upload failed after the task was created.

### Added (Location-Based Task Management — 2026-12-04)
- Task location modes (none, informational, required to start, to complete, or both) with a site, up to 20 checkpoints and server-clamped geofence thresholds; version 1 configs read unchanged.
- Check-in, checkpoint and check-out endpoints; start blocked until check-in on every status path; completion blocked until check-out and required checkpoints.
- Conservative geofence decision (accuracy circle, `UNCERTAIN` at the boundary, server-clock freshness, mock-location risk flag), assignee-only recording, idempotent retries, replay and duplicate protection, advisory-lock concurrency control.
- Saved workspace locations (snapshot into tasks), nearby assigned tasks API, location retention settings with purge, coordinate privacy in history.
- Web: location editor in Add/Edit Task, task drawer location panel, Settings → Locations. Mobile: location panel with every capture state, browser preview fallback labelled `BROWSER`, offline `location.reading` outbox kind.
- Migration `20261217000000_task_location_management` (additive); OpenAPI re-exported; report `docs/product/LOCATION_TASKS_REPORT.md`.

### Fixed (Location verification — 2026-12-04)
- Future client capture times counted as fresh; any task reader could verify; boundary readings ignored accuracy; any task reader saw employee coordinates; reviewers could approve their own exception.

### Added (Organizational Hierarchy, RBAC & System Integrity Audit — 2026-12-04)
- Completed read-only platform-wide organizational hierarchy, RBAC, task access, notification, approval, HRMS, real-time, and cross-platform parity audit across `backend/`, `web-frontend/`, `mobile-frontend/`, and `backend/prisma/schema.prisma`.
- Authored 17 structured audit reports (`00_EXECUTIVE_SUMMARY.md`–`15_IMPLEMENTATION_ROADMAP.md` and `MASTER_HIERARCHY_AUDIT_REPORT.md`) in `docs/audits/organizational-hierarchy/` with 12 Mermaid architecture diagrams, full RBAC & Notification Recipient matrices, 18-category System Health Scorecard, 30 verified findings (`HIER-001`–`HIER-030`), verified unit/integration/typecheck execution ledger, 30-case edge-test evaluation matrix, and an 8-phase remediation roadmap (`DEC-158`).

### Changed (Mobile Approvals & Ideas — 2026-12-04)
- Approvals is a decision inbox with all web views, server filters, a full review screen with level timeline, confirmation sheets for every server-offered action and a tab badge.
- Ideas has a compact list and a full detail screen with review, discussion, history and conversion controls.
- Approval decisions are no longer queued offline. Fixed: idea review from the phone sent a canned rejection text; department-visibility capture sent no departments.

### Fixed (Mobile cookie handling, ACC-008 — 2026-12-04)
- The mobile app no longer sends or stores cookies (`credentials: 'omit'`), so the cookies set at sign-in cannot get refresh or OTP send rejected with `403 CSRF_ORIGIN_REJECTED`. The server check is unchanged. Not verified on a simulator or device. 
- ACC-009: so that native sign-ins are not each treated as a new device, the app sends a per-install `X-Device-Id` header and the backend accepts it when there is no `device_id` cookie.

### Changed (Mobile Account & Security Center — 2026-12-04)
- The Account tab is one overview (identity, active workspace) with grouped rows: Profile, Preferences, Invitations, Sign-in identities, Sign-in methods, Two-factor, Devices and sessions, Security history, Sign out.
- Profile has searchable time zone and language selectors, unsaved-change protection, and Save only for a valid change; uploaded avatars now display.
- Password shows server requirements with show/hide; it can also be removed when another method remains.
- Two-factor draws the QR code on the device (port of the web encoder, no new dependency).
- Devices and sessions: current session separated, overflow menu and confirm dialogs for one / others / this / everywhere.
- Security history is grouped by day with event icons; the workspace switcher is searchable.
- Fixed: the sign-in screen showed no buttons after signing out.
- Fixed: sign-out with an expired access token left the server session alive; "sign out of all devices" cleared the phone even when the server refused.

### Changed (Mobile Tasks module redesign — 2026-12-04)
- Tasks home is now one workspace with All Tasks, My Tasks and Created by Me over `POST /tasks/query`: server counts, debounced search, filter sheet with removable chips, sorting, grouping, paging, grouped list or status board, remembered view per workspace.
- My Tasks groups Overdue, Today, Upcoming, No due date and a collapsible Completed section, with today's progress.
- Rows complete or reopen in place (with Undo), offer quick reschedule and status change, and support swipe and long-press selection.
- Task details: tappable properties, persistent Complete button, secondary actions in an overflow menu.
- New task: title first, assignee/project/priority/due visible, the rest under More options; unfinished input is restored.
- Not included: drag and drop on the board, haptics, AI creator redesign. No dependencies or backend changes.

### Changed (Mobile tab bar redesign — 2026-12-04)
- `mobile-frontend/src/navigation/TenantNavigator.tsx`: the bottom tab bar uses the brand colour for the active tab with a soft pill behind its icon, a hairline top border, safe-area-aware height, and labels always stacked below icons (no more side-by-side labels on tablet or web widths). Inactive tabs use the secondary text colour.
- `mobile-frontend/src/design/components/Glyph.tsx`: redrawn tab glyphs (grid, checklist, approval check, bulb, contact card, person) with a heavier 2pt stroke sized for 22pt icons. Still plain Views; no icon library added.

### Changed (Web topbar redesign — `IntellixBot` header, 2026-12-04)
- `web-frontend/src/components/layout/Header.tsx`: refreshed the workspace topbar. Brand mark and name link to the dashboard (name from Site Admin branding, default `IntellixBot`); breadcrumb shows workspace and current page with progressive disclosure by breakpoint; the search field collapses to an icon on small screens; the notification badge shows the unread count; the bar gains a soft elevation on scroll; all icon controls share a 36px target with a visible focus ring. Handlers, permissions and notification logic are unchanged.

### Added (Mobile Part 4 / repo units 13–14 — Notifications, search and the daily workspace, 2026-12-04)
- **Inbox**: All, Unread, Mentions and Archived; filter by type and workspace; mark read or unread, archive or restore, snooze and mark all read, with buttons and swipe. Unread counts come from the server and update live, including on the Home screen and the workspace switcher. Reading and archiving work offline and sync later.
- **Notification settings**: choose what reaches you in the app, by email, WhatsApp or push, for all workspaces or just this one; quiet hours with a checked time zone; product announcements; registered devices. Push turns on once the native module is approved; until then the app says so.
- **Opening notifications, search results and My Work items** goes straight to the task, project, approval, idea, leave or report, and asks before switching workspace. Removed access or deleted items end on a clear message.
- **Search** across tasks, projects, lists, ideas, people, departments, clients and files in the current workspace, with recent searches that never keep personal details.
- **My Work** across every workspace; pin and reorder workspaces in the switcher.
- **Saved views** in Tasks (create, rename, duplicate, delete, reorder, ready-made views, sort order), a **workspace dashboard** you can rearrange or reset, an **action center** with snooze and dismiss, and an **activity feed** with filters, counts, details, CSV export and insights.
- Docs and tests: `mobile-frontend/docs/PART_13_IMPLEMENTATION_REPORT.md`, `PART_14_IMPLEMENTATION_REPORT.md`, `tests/unit/part13/` (49 tests), `tests/unit/part14/` (59 tests), `tests/integration/live-part13.test.ts` (5/5) and `live-part14.test.ts` (6/6) live.

### Added (Mobile Part 5 / repo units 15–16 — Sign-up, onboarding, account security and people administration, 2026-12-04)
- **Create an account in the app** with a mobile number (WhatsApp code) or email and password (email code, then mobile code), with country selection, consent, the server's password rules and resend timers the server controls. **Forgot password** works by mobile or email, with the extra proof the server asks for.
- **Activate an account an administrator created** straight from the activation link, then sign in. Invitation links show who invited you and to what.
- **Set up your workspace in the app**: a step-by-step setup that resumes where you left off after closing the app, plus a getting-started checklist you can hide.
- **Profile and security**: edit name, time zone, language and time format; change or remove your email or mobile; turn sign-in methods on or off; disconnect Google; set up an authenticator app with recovery codes shown once; see your security history; sign out of all devices.
- **People administration**: add one person (check, create or invite, send or share the activation link), several people at once (checked before creating) or a CSV; change a member's role, departments, projects, sign-in access, module access and reporting line; suspend, deactivate or remove only after seeing what they own; reactivate; resend or fix pending activations; manage invitations (edit, extend, retry, revoke); department and team administration; an org chart as a tree or an accessible list.
- Docs and tests: `mobile-frontend/docs/PART_15_IMPLEMENTATION_REPORT.md`, `PART_16_IMPLEMENTATION_REPORT.md`, `tests/unit/part15/` (81 tests), `tests/unit/part16/` (71 tests), `tests/integration/live-part15.test.ts` and `live-part16.test.ts` (6/6 each, live).

### Changed (Mobile Part 5)
- The onboarding screen that sent people to the web is replaced by the native setup; "No account uses these details" now points to **Create account**.

### Added (Mobile Part 12 / repo unit 12 — Project portfolio and delivery, 2026-12-04)
- **Projects on mobile** (Workspace → Projects): portfolio with summary, search, filters, sort and stars as a list, board or timeline; create projects (optionally from a template) and edit them.
- **Project detail**: overview with charts and manual progress, folders → lists → tasks with safe moves and reordering, task groups, milestones with status, dependencies and tasks, people and access (roles, permissions, departments, who can be assigned, approval structure), versioned files with secure preview, discussion with pins, reactions, mentions and read state, activity, reports and workload.
- **Lifecycle**: archive, restore, duplicate, save as template, export and delete (with an impact preview that is checked again before deleting).
- Project links (`atmp://projects/…`), live updates, offline viewing, and offline project messages / milestone status that sync safely. A person removed from a project cannot reopen it from a link.
- Docs and tests: `mobile-frontend/docs/PART_12_IMPLEMENTATION_REPORT.md`, `tests/unit/part12/` (107 tests), `tests/integration/live-part12.test.ts` (7/7 live).

### Added (Mobile Part 11 / repo unit 11 — Recurring work, proof and checklists, 2026-12-03)
- **Completing a task shows what it still needs**: proof (note, link or the task's files), an on-site check with an exception request when location is unavailable or denied, and approval requests that open in the approvals inbox. Reviewers accept, ask for changes or reject proof and decide location exceptions on the phone.
- **Repeat and reminders** on the task screen: set up, pause, stop or create the next occurrence on request; reminders show what the workspace actually scheduled and a delivery log.
- **Checklists**: rename, duplicate, delete and reorder (with buttons), edit, archive and restore items, submit item proof, see submissions and review them; a workspace review queue; ticks and reorders made offline sync safely.
- **Templates**: start a task from a template (resolved by the server, editable before creating) and manage templates.
- Docs and tests: `mobile-frontend/docs/PART_11_IMPLEMENTATION_REPORT.md`, `tests/unit/part11/` (75 tests), `tests/integration/live-part11.test.ts` (8/8 live with two accounts).

### Added (Mobile Part 10 / repo unit 10 — Task editing & collaboration, 2026-12-03)
- **Edit tasks on mobile**: Edit sheet on the task screen with only-changed-field saves, project/list moves, assignees and labels; when someone else changed the task first, it shows what changed and lets you use the latest version or reapply your changes. Title, description, status, priority, dates and estimate can be saved offline.
- **Pickers**: searchable member, label, project, list, status and priority pickers in create, edit, workload and bulk actions, with inline creation of labels, projects and lists for people allowed to create them.
- **Collaboration**: Comments (mentions, reactions, typing indicator, delete, offline queue), Files (upload from the device where supported, cancel, retry, link a stored file, image/text preview, remove) and Activity tabs; watchers; duplicate; move under another task; reorder subtasks with buttons; dependency lag edit; workspace label manager.
- **Bulk actions**: select several tasks in My Tasks, Inbox and Archive to complete, archive, unarchive, trash, assign, label or move; results are shown per task, failed ones stay selected and only confirmed failures can be retried.
- **Workload → Reassign** for each task (closes MOB9-004). Tasks home has a **New** button; Inbox lists its tasks and has **Capture**.
- Docs and tests: `mobile-frontend/docs/PART_10_IMPLEMENTATION_REPORT.md`, `tests/unit/part10/` (132 tests), `tests/integration/live-part10.test.ts` (9/9 live).

### Fixed (Mobile, found in repo unit 10)
- Part 4 task calls that used routes the backend does not have (task query, inbox tasks, checklist item toggle, relationship and dependency removal, dependency create body) and the label list schema.
- The create sheet was never shown anywhere and the Inbox always looked empty; the task screen now refuses a link for another workspace; the Tasks view row scrolls instead of overflowing.

### Added (Mobile roadmap prompts, 2026-12-03)
- `mobile-frontend/docs/NEXT_PARTS_MASTER_PROMPTS.md`: contract coverage analysis (mobile calls about 260 of 1,177 operations; 252 platform-admin operations are excluded) and master prompts for mobile Parts 10–24, covering only operations that are not yet built.

### Added (Mobile Part 9 — Dashboards, Analytics, Workload, Attendance, Leave & Reports, 2026-12-03)
- **Dashboard**: Workspace home now opens with a server-driven dashboard (overview, progress, today's attendance with check-in/out, upcoming tasks, pending approvals, permission-gated team task summary, team workload, department overview, team attendance, recent activity, default custom dashboard widgets) above the "More" list.
- **Analytics**: personal/project/department/organization views with Today / This week / This month / Custom filters, metric cards, donut, bar and progress charts.
- **Team workload**, **Attendance** (history, team day view), **Leave** (apply with offline drafts, history, cancel, approvals) and **Report Center** (types, generate with idempotency key, status polling, snapshot viewer, CSV share, AI summary).
- Shared `src/components/charts/` (no SVG dependency), `useCachedScopedQuery` offline snapshots, secure report download validation, deep links for the new screens, `tests/unit/part9/` (80 tests) and `tests/integration/live-part9.test.ts`.

### Fixed (Mobile Part 9)
- Part 4 task API sent `/api/v1`-prefixed paths that the transport rejects; every task request failed at runtime.
- Part 4 task detail sections checked capability ids with `usePermission`, which always answered denied, so task actions (complete, archive, checklists, time tracking, …) never showed; they now use `useCapability`.
- Part 4 Tasks tab (`fetchMyTasks`) did not send `workspaceId`, so it listed tasks from every workspace the person belongs to; it now sends it and filters rows to the confirmed workspace.

### Added (Mobile Part 8 — Enterprise Approvals, Automations, Ideas & AI Assistant, 2026-12-03)
- **Module A — Enterprise Approval Engine (`src/features/approvals/`)**: Native Approval Center (`ApprovalsInboxScreen`), Approval Detail (`ApprovalDetailScreen`) with `ApprovalStageTimeline` supporting sequential/parallel/conditional/blocked/external stage rendering, `ApprovalDecisionSheet` (`APPROVE`, `REJECT`, `REQUEST_CHANGES`), `ApprovalHandoverSheet` (delegate/escalate), `TaskApprovalSection` embedded in `TaskDetailScreen`, HTTP 409 conflict reconciliation, and policy-gated FIFO offline decision queuing.
- **Module B — Workflow Automation Management (`src/features/automations/`)**: `AutomationsListScreen` (`ALL`/`ACTIVE`/`PAUSED`), `AutomationDetailScreen` with `WorkflowNodeGraph` (`WHEN`/`IF`/`THEN`/`AND` + graceful fallback for unknown nodes), online-only status toggles with confirmation, `AutomationSimulateScreen` (`POST /automations/simulate`), and `AutomationExecutionsScreen`.
- **Module C — Ideas Management & Conversion (`src/features/ideas/`)**: `IdeasHomeScreen` (`ALL`/`SKETCHPAD`/`OPEN`/`TEAM`, search, sort, multi-tenant local `ideaDraftStore`), `QuickIdeaCaptureSheet` (text + voice transcription + optional AI structuring preserving raw text on error), `IdeaDetailScreen` (inline edits, vote, follow, comments, review decision, `IdeaAiEnhanceSheet` with explicit overwrite confirmation), and `IdeaConvertScreen` (single-task `/convert` and multi-task AI plan via `/ai/ideas/:id/task-plan` -> `AiTaskCreator` -> `/link-tasks`, enforcing approval and `PRIVATE` share confirmation).
- **Module D — AI Assistant & Voice Task Creation (`src/features/ai/`)**: Centralized `aiCapabilityRegistry`, explicit 14-state `aiProcessingStateMachine`, scope-isolated `aiDraftStore`, reusable `AiTextActionMenu` with side-by-side Original vs Proposed comparison, `Manual | AI text | Voice` mode bar integrated into `CreateTaskSheet`, `AiTaskCreatorScreen` (`GET /tasks/ai/context`, JSON base64 or `FormData` upload transcription, NL drafting, inline card editing, regeneration, server/local validation, idempotent batch create), and `AiAssistantScreen` (`/ai/generate`, `/summarize`, `/rewrite`, `/translate`, read-only `/ai` & `/ai/billing` allowance telemetry without provider keys).
- **Infrastructure & Reports (`src/infrastructure/`, `mobile-frontend/docs/`)**: Persistent scope-keyed cache & FIFO outbox sync engine (`offline/`), lightweight Engine.IO v4 / Socket.IO `/realtime` WebSocket transport with `eventId` LRU dedupe (`realtime/`), fail-closed native audio adapter (`audio/`), and `atmp://` / `https://app.atmp.io` scope-checked deep linking (`deep-linking/`); [`PART8_CONTRACT_MATRIX.md`](mobile-frontend/docs/PART8_CONTRACT_MATRIX.md), [`PART_08_IMPLEMENTATION_REPORT.md`](mobile-frontend/docs/PART_08_IMPLEMENTATION_REPORT.md), and 102 new Part 8 unit & contract tests across 6 suites (`tests/unit/part8/`, total suite 289/289 passing).
- **Localhost React Native Web Preview (`mobile-frontend/web-preview/`, `vite.web.config.ts`)**: Owner-approved `react-native-web` + Vite preview (`npm run web:preview` at `http://127.0.0.1:5173/`) proxying `/api` & `/socket.io` to `http://localhost:4000`, with browser shims (`web-preview/shims/*`); also fixed browser `fetch` body abort in `src/api/client.ts`, initial bootstrap `authCoordinator.reset()` race in `src/navigation/index.tsx`, and live branding subscription in `src/features/auth/components/AuthBrandHeader.tsx`.

### Added (Mobile Part 4 — Core Task Engine, 2026-12-03)
- Seven productivity views under a Tasks tab: My Tasks, Today, Upcoming, Overdue (all via `GET /me/tasks?filter=`), Inbox, Archive, Trash; view picker in `TasksHomeScreen`, capability-gated.
- Full create→detail path: `CreateTaskSheet` with UUID v4 idempotency key (stable per action across retries), debounced draft persistence to `saveTaskDraft`, RFC 7807 `fieldIssues` shown inline per field, unsaved-change guard on dismiss; `TaskDetailScreen` with all lifecycle actions (complete, reopen, archive, restore, trash, restore-from-trash) gated by capabilities.
- Task structure: `SubtasksSection` (create with idempotency), `ChecklistsSection` (progress display, toggle, add items), `RelationsSection` (BLOCKS/BLOCKED_BY/RELATES_TO/DUPLICATES/IS_DUPLICATED_BY), `DependenciesSection` (predecessors/successors).
- 14 custom field types in `src/features/tasks/fields/fieldTypes.ts` (TEXT, TEXTAREA, NUMBER, CURRENCY, PERCENTAGE, DATE, DATETIME, CHECKBOX, SELECT, MULTI_SELECT, MEMBER, MULTI_MEMBER, LABEL, URL); `CustomFieldsSection` renders native controls per type, batch-saves, shows field history.
- Timezone-safe deadline input: `DeadlinePicker` reads workspace default from `resolveDueTime`, presents YYYY-MM-DD / HH:MM / all-day toggle / IANA timezone picker; stores wall-clock + zone (UTC conversion on the server).
- Time tracking: `TimeTrackingSection` ticks from server `startedAt` (never local clock), reconciles on `AppState` foreground, timer exclusivity hint when active timer belongs to another task; start/stop/manual entry/delete with `time.manageOthers` gate.
- 34-operation API binding in `src/features/tasks/api/tasks.ts`; all reads/writes scoped to accountId + workspaceId + organizationId; zero Socket.IO connections.
- 62 new tests: schema round-trips (46), field-type specs (14), idempotency (4), scoped-API integration (16), timer reconciliation (5); total unit 187/187.
- `mobile-frontend/README.md` updated with 34-operation inventory, 14-row field matrix, Part 4 architecture notes.

### Added (Mobile Part 3, 2026-12-03)
- Mobile app shell: confirmed workspace context, Personal/Organization switching in a native sheet, keyed navigation reset per scope, native bottom tabs (Workspace, Directory, Account) with a stack per tab.
- Dual-scoped RBAC on mobile: backend permission keys mirrored (230), one capability map and `usePermission` / `useCapability` hooks driving tabs, routes, row actions and requests.
- People, Departments and Teams directories with search, pagination and distinct empty/denied/offline/error states; invitations (Received/Sent, create with review, accept, decline, resend, revoke); Account Security (sessions, password change with step-up).
- Contract tooling: OpenAPI type generation with drift check, permission registry drift check, live contract integration tests.

### Fixed (Mobile Parts 1–2, 2026-12-03)
- Parts 1–2 moved into the repository and rebound to the contract: double `/api/v1` prefix, request/response shapes, refresh parsing, step-up and phone-gate endpoints, onboarding gate no longer fails open or submits empty steps, provider discovery fails closed, branding `logoUrl`, type errors, package configuration and exact dependency pins.
### Added (AI gap closure, 2026-12-03)
- Separate AI switches for description improvement and for subtasks/checklists in the Task Creator; one switch for voice transcription across Tasks, Ideas and Reports; one for AI Business Insights.
- Platform AI alerts from live requests (rejected key, exhausted OpenRouter credit, outages), e-mailed to platform administrators with AI access, with an open-alert count in the Super Admin sidebar and settings for the e-mails and the outage threshold.
- Live refresh of the AI overview, usage, request log and the workspace AI usage & billing page while they are open.

### Changed (AI gap closure, 2026-12-03)
- Task help requests are recorded as `tasks.ai_assist.improve` or `tasks.ai_assist.breakdown`; rules for `tasks.ai_assist` still apply to both.

### Added (AI Pricing & Billing, 2026-12-03)
- AI pricing: markup, fee per successful request and feature-specific rates, platform-wide and per workspace; every charge stored on the request and in the ledger with the rule it used.
- Billing modes: prepaid credits, usage-based (postpaid, invoiced monthly), included and free; unlimited workspaces; refunds; credit and limit-increase requests with approval; paid and usage invoices in the normal invoice series with PDF download.
- Quotas on charges, input and output tokens, per day, week, month or year, with a monthly reset day; reset times in refusals.
- Per-feature temperature, reasoning effort, timeout and retries.
- Super Admin: Workspace Management, AI Pricing & Billing, Usage & Analytics (revenue, refunds, profit, retries, weekly/monthly/yearly trends, forecast, CSV export).
- Settings → AI usage & billing for workspace owners and admins: allowance, credits, limits and what is left, next reset, voice minutes, charges by feature and member, activity, transactions, invoices, requests and feature availability, with CSV export.
- AI usage, limit, credit and billing notifications through the notification system.

### Changed (AI Pricing & Billing, 2026-12-03)
- Workspace AI settings, keys, rules and limits are managed by Super Admin only; workspace endpoints refuse changes with `AI_MANAGED_BY_PLATFORM`.
- Provider costs, prices and markups are removed from every workspace-facing AI response, including AI answers in Tasks, Ideas and Reports.
- The credit ledger is append-only (database trigger).

### Added (AI Management & Control Center, 2026-12-03)
- Super Admin → AI Management: Overview, API Connections (OpenRouter key with live check, rotate, disable, health, limit and credits), Models (live catalog and prices, switch on/off, tiers, price history, per-feature primary and fallback models, routing profiles, price ceilings, output caps, provider rules, defaults), Feature Controls (global switch; allow/deny by plan, module, workspace, role or person; "Check a person"), Usage & Costs (spend in USD and INR at historical rates, tokens, audio, latency, success, by workspace, member, model, feature and provider; estimated vs actual; budgets, alerts, markup), Limits & Plans (daily/monthly request, spend, token and audio-minute limits, hard or soft; AI per plan with included and trial credit; add-on packs with manual approval; credit accounts and ledger), Prompt Templates (versions, drafts, playground comparing up to three models with schema validation, activate and roll back), Request Logs (diagnostics, redacted previews, retention, retries and timeouts) and Testing (live smoke tests).
- Settings → AI features: who in the workspace may use which AI feature, workspace limits within the platform's, AI credits and add-on requests, alerts and use by member.
- AI credit ledger with one debit per request, idempotent grants and automatic cost corrections; budget, credit, quota, key and model alerts.
- Migration `20261215000000_ai_control_center` (additive).


### Added (AI Ideas & AI Reports, 2026-12-03)
- Ideas: Capture with AI (typed or spoken rough thoughts → structured idea with objective, benefits, approach, effort, risks, next steps → normal idea form, space chosen by the person) and an AI tab on every idea: Improve, Expand, Summarise, Alternatives, Feasibility, Action plan with confirmed save, discussion summaries with exact counts and cited comments, similar ideas among the ideas you can see, Plan tasks with the AI Task Creator (idea linked and marked converted after you confirm), and editable project proposals that open the project form.
- Reports: Ask AI (plain-language or voice request → validated report configuration and preview → builder), AI insights on every report page and saved report (executive summary, completion trends, overdue, workload, project health, approval bottlenecks, recommendations, previous-period comparison), each finding showing the figures it rests on, and an optional AI insights section in PDF and Excel files.
- Settings → AI features: switch AI features on or off per feature, per-person daily limits, monthly spend against budget and 30-day usage and cost per feature.

### Changed (AI Ideas & AI Reports)
- AI Engine: per-feature switches and daily limits for the platform and each workspace, availability checks before work starts (`AI_FORBIDDEN` for roles without AI), voice features always use speech-to-text models.

### Fixed (AI Ideas & AI Reports)
- AI Engine: a fresh database could answer 500 when two requests read the AI platform settings for the first time at once.

### Added (Intellix AI Task Creator, 2026-12-03)
- Create tasks with AI from the Tasks page, the Add Task modal (including global quick-create) and the command palette: type or speak an instruction (English, Hindi, Hinglish), review complete drafts and confirm.
- Voice input with live waveform, timer, pause and resume, playback, discard, re-record, audio upload and transcription with retry; the transcript is editable before drafting.
- Drafts with professional titles, descriptions, objectives, deliverables, acceptance criteria, assignees, project, department, priority, type, start and deadline in the workspace time zone with the default due time, estimate, tags, checklist, subtasks, dependencies between drafts, recurrence and custom fields; several tasks from one instruction.
- AI actions on fields (Improve, Expand, Shorten, Fix grammar, Translate, Generate checklist, Generate subtasks, each with Undo), selective regeneration of chosen parts, missing-field warnings, server re-check and a confirmation step; partial failures can be retried without duplicates.
- Only real workspace members, projects, departments, tags and fields can be used: the model sees catalogue keys only and every draft is re-checked on the server; tasks are created through the normal task service, so approvals, notifications and audit logs apply.

### Changed
- AI Engine: structured answers that omit optional fields are accepted; the platform output-token setting is a default rather than a cap; platform settings check only newly added models; platform settings writes create the row when missing.
- Web API client accepts a per-request timeout for long AI calls.

### Fixed
- Task table no longer widens the whole page (hidden "Actions" header label escaped its scroll box), which pushed side panels off-screen on phones.

### Added (Intellix AI Engine, 2026-12-03)
- Migration `20261213000000_ai_engine`: platform and workspace AI settings with sealed OpenRouter keys, live model catalog, prompt versions, AI request ledger and workspace-scoped response cache, with CHECK constraints and a one-active-version index.
- Global AI Engine (`backend/src/modules/ai/`) on OpenRouter: text generation, rewriting (improve, expand, shorten, fix grammar, formal, friendly, simplify, bulletize), summaries with key points, translation including Hinglish, structured extraction validated against a JSON Schema subset, and speech-to-text from uploads or base64 audio.
- Live model availability and pricing from OpenRouter; defaults GPT-OSS 20B (fallbacks Gemini 2.5 Flash Lite, GPT-4.1 Nano) and Whisper Large V3 Turbo (fallback Whisper Large V3); per-feature, per-workspace and per-request model choice, allow-lists, provider routing, timeouts, retries and model fallback.
- English, Hindi, Hinglish and multi-script input detection with answers in the input language.
- Versioned prompt templates with publish, activate and rollback for Super Admins.
- Rate limits, member daily caps and workspace and platform monthly budgets enforced under concurrency; ledger of tokens, audio seconds, actual cost, latency and status with cost reconciliation.
- Permissions `ai.use`, `ai.read`, `ai.manage` (workspace) and `ai.read`, `ai.manage` (platform); workspace and platform APIs under `/workspaces/:id/ai` and `/platform/ai`; `docs/product/AI_ENGINE.md`; unit and PostgreSQL E2E tests.

### Added (Integrations Hub, 2026-12-02)
- Migration `20261212000000_integrations_hub`: provider policies, connections, activity log, daily usage and cost, job queue, OAuth states, calendar event links, WhatsApp templates, message log, MCP capabilities, tool executions and MCP server tokens, with partial unique indexes and CHECK constraints.
- Integrations sidebar group with All integrations, Connected, Activity logs and Settings; configuration drawers with brand marks, health status, loading, empty and error states.
- Google Calendar sync to a dedicated Intellix.Bot calendar (calendar.app.created scope, PKCE, token refresh, filters, reminders, recurring and overdue tasks, duplicate-free idempotent sync, reconciliation sweep, history, secure disconnect).
- Workspace-owned WhatsApp Business Cloud and SMTP channels: tests, template sync and mapping, signed webhooks with delivery status and opt-outs, delivery logs, retries, usage, and platform fallback by policy.
- MCP client (Streamable HTTP and HTTP+SSE; bearer, header and OAuth with discovery and dynamic registration) with per-tool permissions, approvals, AI gating, rate limits, execution logs and an outbound network guard.
- Authenticated Intellix.Bot MCP server at `POST /api/v1/mcp` with hashed personal tokens and eight permission-checked tools.
- Super Admin Integrations Hub: global switches, workspace-owned connection control, plan and module availability, fallback and credential policies, limits, cost per call, monitoring, connection pause and queue retry, all audited.

### Changed
- Notification, invitation, client portal, reminder and report senders use a workspace's own SMTP or WhatsApp channel when it has one; `TasksService.removeAssignee` now emits `task.assignee.removed`.


### Added (Modular Subscription & Billing, 2026-12-02)
- Migration `20261211000000_modular_billing`: billing modules, bundles, subscription items, seat assignments, payment methods, manual payment submissions, receipts, trial claims; `billing_mode`, `expires_at`, `module_codes` columns; integrity CHECKs, partial unique indexes and an invoice immutability trigger.
- Per-module pricing engine with monthly/yearly prices, per-seat charges, module and bundle discounts, coupons, GST (CGST/SGST/IGST), prorated additions and renewal scheduling (`backend/src/modules/saas/modular/`).
- Seat assignment and enforcement in the central authorization path; `403 SEAT_REQUIRED`, `409 SEAT_LIMIT_REACHED`.
- Free modular trial with configurable length, member limit, withheld features and one-trial-per-identity guard.
- Manual payments (UPI, QR, bank transfer) with reference/UTR and proof submission, platform verification queue (approve, reject, request correction), OPEN → PAID invoices, receipts, renewal invoices and order expiry jobs.
- Super Admin billing console: Payment Verification, Revenue (MRR, ARR, seats, outstanding, conversion, churn, revenue by month and module), Modules & Pricing, Payment Methods, Billing Settings, per-workspace modules, seats, negotiated prices, complimentary access and extensions.
- Workspace `/billing` rebuilt for modules, seats, checkout with GSTIN, payment submission, invoices and receipts.
- `billing.*` notification events in the central notification engine; `docs/product/MODULAR_BILLING.md`; unit and PostgreSQL E2E tests.

### Fixed (Modular Subscription & Billing, 2026-12-02)
- Payment confirmation notifications were dispatched under the usage-alert event key; they now use `billing.payment_confirmed`.
- Assigning a plan to a workspace now ends module billing cleanly; plan quotes refuse to discard a running modular period.

### Added (Unified Authentication & Google Sign-In Upgrade, 2026-12-02)
- Added additive Prisma migration `20261210000000_unified_auth_google_signin` (`OAuthAccount.displayName` & `OAuthAccount.avatarUrl`) applied to development and test databases, plus regenerated `contracts/api/openapi.json`.
- Added mobile-ready `POST /api/v1/auth/google/native` ID token verification and guided `OAUTH_LINK_CHALLENGE` endpoints (`POST /auth/google/link/{challenge,confirm}`) in `GoogleOAuthService` / `GoogleController`.
- Added staged unified registration endpoints (`POST /auth/register/{email-start,email-verify,phone-send,phone-verify}`) and mandatory returning mobile verification endpoints (`POST /auth/phone-gate/{send,verify}`) with `JwtAuthGuard` `403 PHONE_VERIFICATION_REQUIRED` route enforcement (`EXTERNAL_CLIENT` & `GUEST` preserved).
- Added encrypted runtime provider storage (`GOOGLE_OAUTH`, `INTELLIX_WHATSAPP`, `TRANSACTIONAL_EMAIL_SMTP`) in `PlatformIntegrationsService`, dynamic `auth.*` policy defaults in `PlatformSettingsService`, and Super Admin endpoints (`GET/PUT /platform/auth-settings`, `GET /platform/auth-logs`) plus `/super-admin/authentication` UI (`AuthenticationPage`).
- Added embedded `PersonalAccountSecurityPanel` inside `/settings?tab=security`, consolidated `/terms` and `/privacy` under `web-frontend/src/app/(public)/`, searchable `CountrySelect` + `GoogleSignInButton` (`fields.tsx`), `atmp:phone-verification-required` client guard handling (`client.ts`, `ProtectedRoute.tsx`), `web-frontend/tests/unit/unified-auth-google.test.ts`, and updated `docs/security/MULTI_LOGIN_AUTHENTICATION.md` & `backend/.env.example`.

### Fixed
- Resolved offline-DB E2E teardown `PrismaClientInitializationError` in `SecurityEventService` by awaiting active `pendingNotifications` in `onModuleDestroy()` before `PrismaService.$disconnect()`, and guarded `ChallengeService.isLiveWhatsAppConfigured()` against sync unit/integration test doubles.
- Removed unverified-phone registration bypasses in `/auth/register/verify` and `/auth/register/complete` and eliminated duplicate Next.js route group conflicts for `/terms` and `/privacy`.

### Added (Enterprise Projects Module Redesign & Real Metrics, 2026-12-02)
- Added `ProjectAccessService.evaluateBatchPermissions()` (`backend/src/modules/projects/services/project-access.service.ts`), `projectType` filter (`ProjectListQueryDto`), and batched real `activeTaskCount`, `overdueTaskCount`, `pendingApprovalCount`, `milestoneCount`, `completedMilestoneCount`, `nextMilestone`, `milestones`, and `latestActivity` telemetry in `ProjectsService.listProjects()` with unit coverage (`backend/test/unit/advanced-projects.spec.ts`) and regenerated `contracts/api/openapi.json`.
- Added `web-frontend/src/components/projects/ProjectEmblem.tsx` (custom SVG architectural presets + configured project emoji renderer, status/priority/visibility/deadline/activity formatters), `ProjectTeamModals.tsx` (`ManageProjectMembersModal`, `ManageProjectDepartmentsModal`), and `ProjectCard.tsx`.

### Changed
- Rebuilt `ProjectActionMenu.tsx` (portal viewport-aware positioning, keyboard arrow navigation, nested `Change status` & `Change visibility` submenus, snake_case `ProjectAction` permission checks, non-blocking archive & incomplete-task confirmations) and upgraded `ProjectFormModal.tsx` & `ProjectLifecycleModals.tsx` (`ArchiveProjectModal`, `IncompleteTasksCompletionModal`).
- Redesigned `web-frontend/src/app/projects/page.tsx` with a white/Graphite enterprise palette supporting Light & Dark modes, 6 interactive KPI metrics, primary quick tabs + `More views`, instant search, advanced Filter drawer w/ active filter chips, per-workspace `localStorage` preferences, Templates picker, sortable `Table`, DnD `Kanban`, milestone-diamond `Timeline`, and `Archived` restore workflows.
- Unified `web-frontend/src/app/projects/[projectId]/page.tsx` and project tabs (`ProjectOverviewTab`, `ProjectMilestonesTab`, `ProjectTimelineTab`, `ProjectActivityReportsSettingsTabs`, `ProjectFilesTab`, `ProjectCommentsTab`, `ProjectPeopleTab`) onto crisp `bg-surface` styling, `<ProjectEmblem>`, neutral zero-task indicators, and non-blocking confirmation modals.

### Fixed
- Resolved a permission key mismatch (`edit_project`/`manage_members`/`manage_settings`/`archive_project`/`delete_project`) in `ProjectActionMenu.tsx` and Kanban card dragging, and fixed `768px` tablet header compression and Kanban column card truncation on `/projects`.

### Added (Workspace Pages Unslop & SVG Architecture, 2026-12-02)
- Added `web-frontend/src/components/ui/EmptyIllustration.tsx` providing 13 lightweight, theme-aware hairline SVG schematic illustrations (`EmptyIllustration` and `EmptyStatePanel`).

### Changed
- Redesigned and aligned `/today`, `/upcoming`, `/projects`, `/calendar`, `/ideas`, `/checklists`, `/templates`, `/people`, `/departments`, `/clients`, `/workload`, `/reports/analytics`, `/automations`, `/archive`, `/trash`, and `ReportCenter.tsx` empty states onto the Graphite Light/Dark token system with sentence-case statuses (`humanize`, `priorityLabel`, `formatDue`), `tabular-nums`, Lucide icon consistency, `<Skeleton>` loading placeholders, retryable error states, and keyboard-focusable table/card triggers while preserving `backend/`, routes, RBAC, and API contracts intact.

### Fixed
- Eliminated Dark-mode hardcoded `bg-white`/`slate-*` surface breakage across `web-frontend/src/app/departments/page.tsx`, `DepartmentCard.tsx`, and `DepartmentModals.tsx`; fixed modal state staleness via `useEffect` synchronization and migrated all department & automation modals onto accessible `<Dialog>` containers.
- Replaced blocking native browser `window.prompt()` and `alert()` dialogs in `web-frontend/src/app/templates/page.tsx`, `web-frontend/src/app/projects/page.tsx`, and `web-frontend/src/app/reports/analytics/page.tsx` with non-blocking dialogs and `role="status"` toasts.

### Added (Master Fixation Part 03B — Global Code Quality, Documentation & Engineering Certification, 2026-12-02)
- Design-only Super Admin Release Readiness & System Health Control Center proposal `docs/architecture/SUPER_ADMIN_SYSTEM_HEALTH_PROPOSAL.md` (`Section 21`; `NOT_IMPLEMENTED`), plus Section 22 workflow/architecture refinements in `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md`.
- Single-flight concurrency unit regression test in `backend/test/unit/realtime-notifications.spec.ts`.

### Changed
- Updated `docs/development/TESTING_STRATEGY.md`, `docs/development/ENVIRONMENTS.md`, and `docs/architecture/REPORT_CENTER.md` to match verified tooling, fail-closed environment rules, and Part 03A/03B hardening.
- Removed stale `.next-onboarding/types/**/*.ts` include entry from `web-frontend/tsconfig.json`.

### Security & Fixes
- Fixed `OUTBOX-001` in `backend/src/modules/events/services/outbox.service.ts` by serializing `processPendingEvents()` via an `inFlight` promise and skipping overlapping timer ticks so explicit callers never observe premature `0` returns while notifications write to PostgreSQL.
- Fixed `ASSET-001` in `web-frontend/src/app/workspaces/page.tsx` and `web-frontend/src/app/client-portal/page.tsx` by switching plain `<img>` workspace logo elements onto `<AssetImage fallback={...} />` so Bearer-authenticated `/api/v1/files/assets/...` logos load reliably and degrade gracefully.

### Added (Master Fixation Part 03A — Regression, Export Integrity & Production Deployment Readiness, 2026-12-02)
- Non-secret web frontend environment template `web-frontend/.env.example` and expanded missing WhatsApp/Maps variable docs in `backend/.env.example`.
- Production operational guide `docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md` covering build, fail-closed env validation, `CONCURRENTLY` index deployment, worker fencing, health checks, DB/R2 recovery, and rollback.
- Legacy leading-whitespace formula sanitization regression test in `backend/test/unit/report-accuracy-timezones.spec.ts`.

### Changed
- Aligned health check probe paths in `docs/development/DEPLOYMENT_STRATEGY.md` (`/api/v1/health/live`, `/api/v1/health/ready`).
- Added `COPY assets ./assets/` in `backend/Dockerfile` so bundled SIL `OFL-1.1` PDF fonts are included inside production container builds.
- Exposed `Content-Disposition` header in `backend/src/main.ts` CORS `exposedHeaders` so cross-origin browsers can read report download filenames.
- Added `jest.setTimeout(60_000)` to `backend/test/e2e/ideas.e2e-spec.ts` to match PostgreSQL E2E suites without modifying any assertions.

### Security & Fixes
- Resolved `QA-002` in `backend/src/modules/ideas/services/idea-core.service.ts` by mapping Idea notification dispatches to canonical notification registry keys (`idea.converted_to_task`, `idea.comment.added`, `idea.user.mentioned`, `idea.rejected`, `idea.status.changed`) while supplying `legacyType` metadata (`ideas.e2e-spec.ts` `8/8` PASS).
- Unified legacy export sanitization in `backend/src/modules/reports/services/report-export.helper.ts` onto `neutraliseFormula()` so leading-whitespace, control-char, and full-width `＝` spreadsheet formula payloads are escaped cleanly.
- Fixed `tablet_768` (`768px`) header horizontal overflow in `web-frontend/src/components/layout/Header.tsx` via responsive search width (`w-28 sm:w-44 md:w-36 lg:w-56 xl:w-64`), `hidden lg:inline` on user display name/chevron, and `min-w-0`.

### Added (Master Fixation Part 02 — Enterprise Hardening, Security, Performance & Scalability, 2026-12-02)
- Additive PostgreSQL migration `20261209000000_report_performance_indexes` (`backend/prisma/schema.prisma`) adding composite B-tree indexes across `generated_report_rows`, `generated_reports`, and `tasks`.
- Design-only architecture proposal `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md` (Section 14 Sketch Idea Canvas; `NOT_IMPLEMENTED` pending owner approval).
- Dedicated regression suites `backend/test/unit/report-accuracy-timezones.spec.ts`, `backend/test/unit/r2-streaming-security.spec.ts`, and `backend/test/e2e/report-worker-reliability.e2e-spec.ts`.

### Changed
- Aligned `ReportQueryEngineService`, `ReportFilterQueryDto` (all 15 presets), `report-insights.service.ts` (child/grandchild department hierarchy), and `web-frontend/src/app/reports/analytics/page.tsx` on unified half-open `[startDate, endDate)` IANA timezone windows, deduplicated approved time sums, `this.within()` scope filtering, and `null` (`N/A`) zero-denominator reporting.
- Replaced mock `sampleReportRows` and simulated export timers in `web-frontend/src/app/attendance/reports/page.tsx` with real `hrApi` employee/attendance/leave aggregation and formula-neutralized CSV export.
- Upgraded `CloudflareR2Driver` + `integration-crypto.util.ts` (`UNSIGNED-PAYLOAD`) to stream disk-to-network uploads (`fs.createReadStream`) and downloads (`Readable.fromWeb`) without reading objects into heap (`REPORT-005`).
- Added caller-initiated `AbortController` (`REQUEST_ABORTED` / `isRequestAborted`) request cancellation and extracted shared `CustomFieldFilterList` across web report views, plus regenerated `contracts/api/openapi.json`.

### Security & Fixes
- Fixed `ReportsService.runScheduleNow()` to execute scheduled exports per authorized `targetUserId` instead of clearing `userId` (`REPORT-003`), removed `REPORT_MANAGE`/`TASK_EXPORT`/`PROJECT_EXPORT` bypasses from `assertExportPermission()`, enforced `visibility: 'PRIVATE'` finality, and bound export download tokens cleanly to workspace and user.
- Rewrote `ReportAccessService.assertContents()` using `DISTINCT` subqueries backed by new composite indexes (`Index Only Scan` vs global `Seq Scan`, resolving `REPORT-006`) and eliminated empty-ID/duplicate-scope queries in `generated-reports.service.ts` / `report-scope.service.ts`.
- Hardened `ReportGenerationService` and `ReportWorkerService` with `assertAndExtendInTx` (`SELECT ... FOR UPDATE` row-write lock fencing) across cleanup, staging, `createMany` row batches, retry resets, and post-upload cancel cleanup.

### Added (Master Fixation Part 01 — System Stability, Multilingual PDFs & Branding Consistency, 2026-12-02)
- Self-hosted SIL `OFL-1.1` `.woff2` font files in `web-frontend/src/app/fonts/` (`IBM Plex Sans` 400–700, `JetBrains Mono` 400–600) loaded via `next/font/local` so offline/air-gapped production builds (`REPORT-013`) succeed without outbound Google Fonts network requests.
- 28 static SIL `OFL-1.1` fonts + `SIL-OFL-1.1.txt` in `backend/assets/fonts/` (Indic un-subsetted TTFs, `fontkit`-compatible `AnekGurmukhi`/`AnekMalayalam`, Hebrew, SubsetOTF CJK `SC`/`TC`/`JP`/`KR`, Math, Symbols, Emoji) and `generateUnicodeReportPdfBuffer` in `backend/src/modules/reports/center/report-pdf.ts` (`REPORT-009`).
- `web-frontend/src/lib/analytics/normalize.ts` normalizing `/me/analytics` and `/analytics/insights` payloads and query range presets (`today|week|month|quarter`).

### Changed
- Unified legacy ad-hoc PDF exports (`report-export.helper.ts`, `reports.service.ts`) and billing invoice PDFs (`portal.service.ts`) through `generateUnicodeReportPdfBuffer` with dynamic `PlatformSettingsService` branding (`IntellixBot`).
- Replaced leftover `TaskFlow` runtime defaults across `auth.config.ts`, `env.validation.ts` (`AUTH_MFA_ISSUER` made optional without hardcoded default injection so `MfaService` reads live Site Admin branding), `backend/.env.example`, `account-notice.service.ts`, `notification-{engine,template,delivery,provider}.service.ts`, `(auth)/login/page.tsx`, `settings/page.tsx`, and `notification-management.tsx` (`SmtpSection`), and regenerated `contracts/api/openapi.json`.

### Fixed
- Fixed `SUBSCRIPTION_ENDING` expiration reminder scheduling and delivery (`REPORT-014`) across `NotificationDeliveryService` (`legacyType`, `P2002` idempotency), `MeteringService`, `SubscriptionsService.endingSoon()` (cursor pagination, `deletedAt: null`, `cancelAtPeriodEnd: false`), `SaasSchedulerService.remind()`, and `NotificationEngineService`.
- Fixed `/analytics` HTTP `400 VALIDATION_FAILED`, React `f.map is not a function` crash, missing workspace time-entry scoping (`analytics.dto.ts`, `analytics.service.ts`, `analytics.api.ts`), and restored `PermissionKey.ANALYTICS_READ`, `ProjectAccessService`, and `getEffectiveScope` isolation in `AnalyticsService` / `AnalyticsModule` (verified in `team-access.e2e-spec.ts`).
- Fixed dark-mode `@media print` `--*-rgb` Tailwind tokens (`globals.css`), Super Admin notification filter card overflow (`notification-management.tsx`), and verified all interactive routes/viewports in Chrome 158 (`REPORT-015` / `UI-001` / `NOTIF-003`).

### Changed (dashboard and tasks refinement, 2026-12-02)
- Tasks and My tasks: headline figures that filter, quieter filters and table, readable dates and priorities, loading, empty and error states, toasts. My tasks opens on tasks assigned to you.
- Add New Task: visible subtasks, inline title validation, Escape and single-picker behaviour.
- Dashboard: action center and lists as flat rows, readable reasons and dates.

### Fixed
- Dashboard overdue and due-today count every overdue task, not only those in the selected period.
- Dashboard and checklist now refresh after task edits and deletions; Columns menu closes on outside click; sort direction is shown.


### Added (onboarding flow, 2026-12-01)
- Resumable onboarding with owner, invited-member and personal tracks, `/me/onboarding` API, dashboard getting-started checklist, migration `20261208000000_user_onboarding`; docs `docs/architecture/ONBOARDING.md`.

### Changed
- Invited and owner-added people follow a role-specific path at first sign-in. The profile photo is uploaded instead of entered as a URL.

### Fixed
- Duplicate workspaces from repeated or parallel onboarding and personal workspace requests; onboarding marked complete when workspace creation failed; uploaded logos and photos not displayed; protected pages flashing before the onboarding redirect.


### Added (task approvals and workflow automation, 2026-12-01)
- Versioned approval rules with a basic and a visual builder, conditions, scopes, templates, simulator and rule history; multi-level execution with votes, delegation, deadlines, escalation, revisions and post-approval actions.
- Approval inbox, review panel, task approval section, delegations, reports with CSV, audit trail, settings.
- Department positions, reporting lines, project approval roles, organization chart; task category.
- Migration `20261206000000_approval_workflow_automation`; docs `docs/architecture/APPROVAL_ENGINE.md`.

### Changed
- Managers no longer hold `approval.manage` by default. Approval requests are visible only to the people concerned.

### Fixed
- Approval bypasses (owner decisions, completed status on create, duplicate and status changes, bulk assignment, client approval), unlocked concurrent decisions, approval notification links, outbox retries.


### Reports Module Audit, Analytics Hardening & Dynamic Website Branding (`IntellixBot`) (2026-12-01)

#### Added
- Additive Prisma migration `20261207000000_report_branding_snapshot` adding nullable `branding_snapshot` JSONB column on `generated_reports` (`GeneratedReport.brandingSnapshot`) to preserve historical website & workspace branding on generated reports when Site Admin rebrands the platform.
- `Archived Reports` 9th status summary counter (`archived`) in `GET /workspaces/:workspaceId/generated-reports/summary` and interactive 9th filter card in `ReportCenter.tsx`.
- Accessible inline validation with `aria-invalid`, `aria-describedby`, and `role="alert"` in `ReportBuilderModal.tsx` (replacing blocking `alert()`), `@media print` light-paper stylesheet overrides in `web-frontend/src/app/globals.css`, and dedicated E2E audit suite `backend/test/e2e/report-audit-branding.e2e-spec.ts` (`4/4` PASS including 5,500-task benchmark).

#### Changed
- Updated `PlatformSettingsService` default `branding.appName` to `IntellixBot` (preserving customized DB overrides), enforced trim/length/control-character validation for `branding.appName`, `branding.tagline`, and URL keys in `OperationsService`, added `no-store` + `invalidateSiteCache()` in `saas.api.ts`, and updated `layout.tsx`, `AuthShell.tsx`, `PublicShell.tsx`, `ReportCenter.tsx`, `ReportViewer.tsx` (header, Information panel, isolated Print iframe), and `reports/analytics/page.tsx`.
- Separated Website Branding (`IntellixBot` / Site Admin controls) cleanly from Workspace Branding (`workspace.name` / workspace logo) across `report-exporters.ts`, `report-pdf.ts`, `report-generation.service.ts` (including local `workspaceId: null` SSRF-safe `siteLogo` loading), `report-export.helper.ts`, and `reports.service.ts`.
- Regenerated `contracts/api/openapi.json` via `npm run openapi:export`.

#### Security & Fixes
- Fixed `ReportAccessService.canExport()` and `ReportsService.assertExportPermission()` so `PDF` export checks `REPORTS_EXPORT_PDF`, `XLSX` checks `REPORTS_EXPORT_XLSX`, and `CSV` checks `REPORTS_EXPORT_CSV`/`REPORTS_EXPORT` instead of falling back to Excel permissions.
- Excluded `module = 'IDEA'` approvals and enforced `this.within(scopeInfo, ...)` private/project filtering across legacy `ReportQueryEngineService` (`getOverviewAnalytics`, `getDepartmentPerformance`, `getEmployeePerformance`).
- Fixed `GeneratedReportsService.listWhere()` / `summary()` so active status counters filter `archived_at IS NULL` accurately while `archived` tracks archived reports, and added duplicate-click disabled guards on Duplicate / Edit & regenerate actions in `ReportCenter.tsx`.

---

### Dashboard, Sidebar & Top Navigation Redesign (2026-12-01)

#### Added
- Accessible portal-rendered `Tooltip` (`web-frontend/src/components/ui/Tooltip.tsx`) with `role="tooltip"`, `aria-describedby`, Escape dismissal, and viewport-clamped `position: fixed` placement for collapsed sidebar items and icon-only controls.
- Pre-hydration theme initialization script (`THEME_INIT_SCRIPT`) in `web-frontend/src/app/layout.tsx`, `IBM Plex Sans` + `JetBrains Mono` font variables (`next/font/google`), and `--*-rgb` triplet CSS custom properties in `globals.css` / `tailwind.config.js` so Tailwind alpha opacity utilities compile across semantic tokens.

#### Changed
- Redesigned navigation shell (`AppShell`, `Header`, `Sidebar`, `MobileNav`, `ModuleSwitcher`, `WorkspaceSwitcher`, `CommandPalette`, `NotificationsPopover`, `AccountCenterModal`, `AdminShell`): persisted sidebar collapse state, unified single `h-14` responsive header with `#main-content` skip link and workspace breadcrumb, sentence-case sidebar group headers w/ hairline dividers, `2px` active indicator, fixed `16px` `1.5px`-stroke icon column, and `tabular-nums` mono counters.
- Redesigned `/dashboard`, `/dashboards`, `/analytics`, and dashboard widgets/charts (`DashboardWidgetShell`, `DashboardViewSwitcher`, `DashboardQuickActions`, `DashboardFilterBar`, `SmartActionCenterWidget`, `CustomizableDashboardCanvas`, `DashboardRoleViews`, `DashboardCustomizationModals`, `DashboardCharts`, `ReportCharts`) using Graphite neutral light/dark ramps, typographic KPI cards, calm velocity charts, segmented queue/filter tabs, and sentence-case data tables while preserving all routes, permissions, APIs, and business logic.

### Centralized Notification Management System (2026-12-01)

#### Added
- Multi-channel `NotificationEngineService` supporting `IN_APP`, `EMAIL` (pure-Node RFC 5321/5322 `SmtpTransportService` with SSL/TLS, STARTTLS, base64 MIME multipart HTML+text templates, Primary/Fallback failover, credential rotation), `WHATSAPP` (IntellixAPI `https://crmapi.intellixapi.com/api/meta` configurable `v19.0`, template sync/registration, parameter mapping, HMAC-signed monotonic webhooks & `"STOP"` opt-out), `WEB_PUSH` (VAPID ECDSA P-256), and `MOBILE_PUSH` (FCM/APNs) guarded disabled until configured and active client registrations exist.
- Database migration `20261205000000_centralized_notification_management_system` adding 21 notification models (`NotificationEventDefinition`, `NotificationProvider`, `NotificationChannelConfig`, `NotificationTemplate`, `NotificationTemplateVersion`, `NotificationWorkspaceSetting`, `NotificationWorkspaceEventConfig`, `NotificationUserPreference`, `NotificationRule`, `NotificationRuleCondition`, `NotificationRuleAction`, `NotificationDelivery`, `NotificationDeliveryAttempt`, `NotificationSchedule`, `NotificationEscalationPolicy`, `NotificationEscalationState`, `NotificationWebhookEvent`, `NotificationUsage`, `NotificationConsent`, `NotificationDeviceToken`, `NotificationAuditLog`) plus additive columns on existing notification/reminder tables.
- Platform Super Admin `/super-admin/notification-management` (14 sections), Workspace `Settings -> Notifications` (`/settings/notifications` & `/settings?tab=notifications`, 11 tabs + Event Matrix + Visual Rule Builder + Escalations), Account Preferences (`/account?tab=notifications`), and upgraded `/notifications` inbox (`ARCHIVED`, search, realtime cross-device read/update sync).
- Domain integrations (`LeaveService`, `TaskRemindersService`, `IdeaCoreService`, `AutomationsService` `SEND_NOTIFICATION`, `WorkspacesService` ownership transfer, `ReportGenerationService`, `ReportsService`, `TimeTrackingService`, `ChecklistsService`, `SessionService` device token revocation, `EmailService` SMTP relay preference) and extensible `NotificationRegistryService`.
- Documentation (`docs/architecture/NOTIFICATION_MANAGEMENT_SYSTEM.md`, updated `docs/architecture/MOBILE_INTEGRATION_HANDOFF.md`), updated `contracts/api/openapi.json`, unit suites, and real-protocol `notification-management.e2e-spec.ts`.

#### Changed
- `RealtimeGateway` now routes `notification.*` events exclusively to targeted `user:${targetUserId}` rooms rather than broadcasting to entire workspace rooms.
- `GET /api/v1/webhooks/notifications/whatsapp` returns plain-text `hub.challenge` bypassing JSON envelope transformation per Meta Cloud API webhook verification protocol.

#### Security
- Encrypted provider secrets (`SecretBoxService` AES-GCM) never exposed in API responses or logs; approved WhatsApp template bodies locked against workspace tampering; explicit user `OPTED_OUT` consent respected even for mandatory notifications; WhatsApp OTP (`authentication_template`) kept strictly isolated from workspace policies, quotas, kill switches, and notification failures.

### Custom fields and default due time (2026-12-01)

#### Added
- Custom fields engine with 14 types, scopes, required rules, options, lifecycle, columns, filters, sorting and report columns; default due time for the workspace and per person.
- Permissions `custom_field.view/create/update/archive/restore`; migration `20261204000000_custom_fields_due_time`.

#### Changed
- Managers no longer manage custom fields by default. Type changes that break stored answers and deletion of answered fields are refused.
- Moving only the date of a task keeps its time.

#### Fixed
- Custom values lost on recurrences and duplicates; server-zone reading of local times; personal due time shared across workspaces; silent failure of time edits in task details; drifting completion-based series; all-day and daylight saving deadlines.

#### Security
- Fields limited to some roles are hidden from task reads, history, feeds, filters, sorting and live analytics; guests see only fields shared with clients.

### Demo data (2026-12-01)

- `npm run demo:seed` and `npm run demo:remove` (local database only) add and exactly remove demo people, departments, projects, tasks, time, approvals, recurrence, attendance, leave, clients, ideas and notifications. Applied to the development database at the owner's request.

### Report Center, Part 02 (2026-12-01)

#### Added
- Team Workload, My Tasks Report and eight live report pages with charts, drill-down and shared filters.
- Employee, department, project and until-done reports; time subtotals; PDF export; summary view; print; report settings and personal preferences.
- `reports.export_pdf`; migration `20261203000000_report_insights`; packages `pdfkit`, `@fontsource/noto-sans`, `-arabic`, `-devanagari`, `@types/pdfkit` (dev).

#### Changed
- Report navigation: Task Reports, Team Workload, My Tasks Report, Saved Templates, Report History. My Reports is now in Report History, Time Reports in Task Reports.

#### Security
- Reports with time totals open only for people who may see other people's sessions; totals reports only for people who see all tasks and projects behind them.

### Report Center, Part 01 (2026-12-01)

#### Added
- Reports & Analytics center: quick reports, 7-step builder, column selection and ordering, background generation, immutable snapshots, CSV/XLSX, viewer, sharing, templates, favourites, history, settings, activity, client reports.
- 14 `reports.*` permissions; Team access section "My reports"; migration `20261202000000_report_center`.

#### Changed
- Live analytics moved from `/reports` to `/reports/analytics`; old links redirect.
- Storage drivers gained `putFile` and `getStream`.

#### Security
- Live analytics no longer includes private projects without membership or other people's private tasks.
- Export files of live analytics can be collected only by their creator (scheduled deliveries unchanged).

### Ideas & Innovation module (2026-11-30)

#### Added
- Idea spaces (private, workspace, department), board with custom columns and limits, list, grid and calendar views, voting, suggestions, threaded comments, mentions, reactions, files, follow, timeline.
- Review with history; promote to task through the existing task form; scheduled and after-approval conversion.
- Permissions `idea.share`, `collaborate`, `suggest`, `review`, `promote`, `schedule`, `stages.manage`; migration `20261201000000_ideas_innovation_module`.

#### Changed
- Old `/workspaces/:id/ideas` handlers moved to the Ideas module (create now defaults to private; `status` and `linkedTaskId` can no longer be set by clients).
- Search and dashboard show only ideas the person may see; idea files and idea reviews are excluded from generic endpoints.

### Task fixes restored (2026-11-30)

- Fixes lost from `tasks.service.ts` to a parallel edit were merged back beside the new storage code.
- Migration `20261130180000_admin_api_integrations_r2_gmaps` applied to the development database; backend restarted.
- Web production build fixed (unused import in `integrations.tsx`).

### Assign New Task form redesign (2026-11-30)

- **Status**: `IMPLEMENTED` (web only). Existing `AdvancedAddTaskModal` rearranged; payload, validation and APIs unchanged.
- **Form**: "Assign New Task": borderless title, full-width assignee and project, two-column due date / priority / tags / reminders / repeat / until done, attachments, description, checklist, rules, "More options" for the rest, sticky footer with "Also save as template". Proof and On-site stay enabled because their backend exists.
- **Sidebar**: task counts removed from Tasks and My Tasks.
- **Verification**: web 89/89; browser: create with template, edit, 1280/768/375 px, dark theme. Owner sees all tasks, including other people's private projects and inbox tasks; administrators do not see private projects they are not in.

### Workspace system closed to the team (2026-11-30)

- **Status**: `IMPLEMENTED`, live on port 4000. No migration.
- People below administrator no longer create, duplicate or switch into personal workspaces, or create organizations (`WORKSPACE_SYSTEM_RESTRICTED`, `AuthorizationService.canUseWorkspaceSystem`). Exempt: owners of a company, the Workspaces section in Team access, people in no company. `GET /me/context` returns `workspaceSystem`. Personal data is kept, only hidden.
- Web: static workspace name instead of the switcher; no create, manage, personal, cross-workspace work, billing or workspace settings entries; `/workspaces`, `/billing`, `/settings/tasks` and the workspace tabs of `/settings` are blocked by link.
- Fixed: any member could duplicate the company workspace's setup into one they own; workspace overview and the owner's contact details were readable by every member.
- **Verification**: backend 253/253; `team-access.e2e-spec.ts` 14/14; full E2E 171/172 after updating one old expectation (employee has no personal workspace); web 89/89; browser check as member.

### Team access and assigned-only projects (2026-11-30)

- **Status**: `IMPLEMENTED`, live on port 4000. `mobile-frontend/` remains `BLOCKED`. No migration (policy lives in `workspace_settings.access_policy.teamAccess`).
- **Access**: members, viewers, guests and collaborators no longer reach Members & Roles, Departments, Workload, Reports, Activity, Automations, Archive, Trash or Workspaces; managers keep people, departments, workload and reports as their role allows. Enforced in `AuthorizationService`, menu, command palette, dashboard, project tabs and by direct link (`RouteAccessGate`).
- **Projects**: below administrator, people see only projects they own, created, belong to (directly or by department), have work in, or manage a linked department of. Applies to list, detail, tasks, search, create form, dashboard, realtime.
- **Control**: People > Team access (`GET/PUT /workspaces/:id/team-access`, `GET .../members/:memberId`): open or close each section for Team and Managers, all-projects switch, per-person preview with reasons and add/remove project. Audited; effective at once. Individual overrides still win.
- **Fixed**: seven permissions (automation, workload, analytics, reports, dashboards) were never seeded, so administrators and managers could not hold them; project APIs turned access denials into fake data outside production; search leaked task titles from hidden projects; organization analytics had no permission check; workload and insights were not scoped; phone and HR details went to everyone through member pickers; Archive and Trash pages listed nothing or live tasks (new `GET /workspaces/:id/tasks/archived|trash`).
- **Verification**: backend 253/253; E2E 166/167 (`team-access.e2e-spec.ts` 9/9; the one failure is pre-existing QA-001); web 89/89; browser check as member and owner.

### Task fixes, number-only accounts, direct add, side panels (2026-11-30)

- **Status**: `IMPLEMENTED`, live on port 4000. `mobile-frontend/` remains `BLOCKED`.
- **Root cause fixed**: every non-production run behaved as "database offline" and mixed in-memory data with PostgreSQL. `DevFallbackStore.isDevModeActive()` is now false once PostgreSQL has connected, in local development only.
- **Task fixes**: completion query used columns that do not exist (500 on complete); task keys came from memory and collided (500 on create), now atomic; dependencies on create were dropped silently; comment/link proof wrongly required an attachment; report schedules and template copying used unknown fields.
- **Accounts**: new accounts start from a mobile number (`saas.phoneOnlyRegistration`, default on; people invited by email may still join with it); "Add now" (`DIRECT`) adds members without invitations in People, bulk, pending accounts, and Super Admin. The first one-time-code sign-in verifies the number.
- **Web**: task create/edit in a right side panel with every option; rebuilt filter panel (search across filters, counts, chips, live result count, local-day dates); `Dialog` renders in a portal with focus trap and single Escape; missing `card`/`popover`/`secondary`/`accent` theme colours added (panels were transparent).
- **Verification**: backend 253/253; E2E 157/158 (`tasks-postgres.e2e-spec.ts` 9/9 fails on any rejected query; the one failure is pre-existing QA-001); web 87/87; production build; browser check of filters, task panel, complete, Add now.

### Administrator two-factor optional in local development (2026-11-30)

- `PLATFORM_ADMIN_MFA_OPTIONAL` (refused in staging/production); backend bound to 127.0.0.1 locally; shown as off on the Security page.

### SaaS Platform & Super Admin (2026-11-30)

- **Status**: `IMPLEMENTED` for backend, contracts, and web; verified on PostgreSQL 16 (`task_management_test`). `mobile-frontend/` remains `BLOCKED`. Development database migrated and port 4000 restarted on the new build (2026-11-30); copy kept as database `task_management_dev_backup_20261130`.
- **Backend**: new `saas` module (entitlement engine, plans, subscription lifecycle, billing, Razorpay/Stripe hosted checkout and webhooks, wallets, metering, coupons, affiliates, support, announcements, flags, health, jobs, audit); 85 `/platform` paths plus billing, support, affiliate, public, and webhook routes.
- **Web**: `/super-admin` (33 pages), `/billing`, `/support`, `/affiliate`, public site (`/`, features, tasks, attendance, pricing, about, contact, help, privacy, terms), platform banners.
- **Migration**: `20261130180000_saas_platform` (additive; triggers and checks for ledger and audit).
- **Fixed**: any workspace owner could switch to any paid plan through `PATCH /workspaces/:id/subscription` without paying; hardcoded plan catalog; seat limits skipped for workspaces created at onboarding; public `/system/dev-credentials` endpoint; no platform suspension of workspaces; excluded modules visible in navigation.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **7/8 suites, 147/148** (`saas-platform.e2e-spec.ts` 54/54; the one failure is pre-existing QA-001). Web `tsc` 0, **87/87**, production build passes; all 33 admin pages, flag change, billing, support, affiliate, pricing checked in a browser (light, dark, mobile). **Not verified**: live Razorpay/Stripe, WhatsApp, email credentials.

### Owner-Controlled People & Accounts Management (2026-11-30)

#### Added, Fixed & Upgraded
- **Status**: `IMPLEMENTED` for backend, contracts, and web, verified on live PostgreSQL 16 (`task_management_test`). `mobile-frontend/` remains `BLOCKED`.
- **Backend**: new `people` module (`AccountProvisioningService`, `AccountActivationService`, `PeopleDirectoryService`; 13 routes) built on the existing invitation, client, membership, and auth services; `AccountNoticeService`; `RestrictedScopeService`; system roles `DEPARTMENT_HEAD`, `PROJECT_MANAGER`, `HR_MANAGER`.
- **Web**: `/people` People & Accounts Center (12 tabs + roles), one `AddPersonModal` used by every module (create, invite, existing, bulk/CSV), permission matrix, 10-tab member drawer, confirmations with impact and reassignment, public `/activate`.
- **Migrations**: `20261126000000_baseline` and `20261130120000_owner_controlled_account_provisioning` (additive).
- **Fixed**: unverified accounts could be reactivated; admins could manage peers and themselves; stale member type after role change; removal and archive lost records; cross-tenant ids in invitations; failed delivery invalidated links; duplicate clients; report scope failing open; guests and collaborators reaching public projects and project-less tasks; WhatsApp numbers sent with `+`; unenforced guest permissions; wrong client permission keys (`client.*` instead of `clients.*`); one person's permission change reloading every client and cancelling saves in flight.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **6/7 suites, 93/94** (`people-accounts.e2e-spec.ts` 31/31 on real PostgreSQL; the one failure is pre-existing QA-001). Web `tsc` 0, **82/82**, production build passes; browser walkthrough of creation, activation with password setup, bulk, client, guest, permissions, suspend/reactivate, reset request. Live WhatsApp and email delivery `NOT VERIFIED` (captured locally).

### Unified Multi-Login Authentication, Account Security & Role-Based Access (2026-11-29)

#### Added, Fixed & Upgraded
- **Backend**: `AuthRepository`, `ChallengeService` (one OTP engine for WhatsApp + email), `LoginService`, `RecoveryService`, `PasswordService` (scrypt), `MfaService` (TOTP + recovery codes), `GoogleOAuthService` (PKCE/state/nonce, JWKS), `AccountSecurityService`, `SecurityEventService`, `WorkspaceAuthPolicyService`, `RecentAuthGuard`, CSRF middleware, rotating sessions. 32 new OpenAPI paths, none removed.
- **Web**: `/login`, `/register`, `/forgot-password`, `/auth/callback`, `/select-workspace`, `/account` (10 tabs), workspace sign-in policy, step-up and policy dialogs, in-memory access token with cookie refresh.
- **Migration**: `20261130000000_multi_login_authentication_security` (additive; `users.phone_number` and `otp_challenges.phone_number` become nullable).
- **Fixed**: OTP exposed in logs and API responses; simulated WhatsApp delivery success; implied `123456` universal OTP (including staging); default admin seeded for a hard-coded number; OTP double-consumption and attempt races; cross-purpose OTP replay; refresh-token replay undetected after rotation; web sessions dying after 15 minutes; access token in localStorage; email-invitation recipient check bypass; client-invitation identity bypass; link invitations accepted by id without token; invitations reactivating suspended members; unverified email writes in profile, onboarding, client portal, and client acceptance; revoked/expired sessions accepted by realtime; offline dev context and authorization leaking admin workspaces to every user; open redirect after login; fake profile save, fake session list, and fake statistics in the UI; `/dashboard` shell visible while signed out.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **5/6 suites, 62/63** (new `multi-login-http.e2e-spec.ts` 43/43 over the real AppModule with real HTTP delivery to local capture servers; the one failure is pre-existing QA-001 `"Phase 1"`). Web `tsc` 0, **76/76**, isolated build 52/52 pages, browser-checked (register, verify, onboard, password login, TOTP enrolment, MFA login, step-up, sessions, activity, mobile, light/dark). **Not run**: migration against a live PostgreSQL, real WhatsApp/email/Google credentials.

### Part 08B — Advanced Task Scheduling, Recurrence, WhatsApp Reminders, Location Verification, Completion Proof & Dependencies (2026-11-29)

#### Added, Fixed & Upgraded
- **Schema Migration & Backend Engines (`backend/prisma/`, `backend/src/`)**:
  - Verified migration `20261129230000_part08b_scheduling_recurrence_reminders_location_proof_dependencies` paired with `TaskCompletionEngineService` 8-gate readiness/execution, geofence verification + supervisor exception approval, binary upload/download + multi-format proof submission/review, `Until Done` carry-forward preservation, recurrence generation, and WhatsApp/reminder delivery logs.
  - Fixed `ProofAttachmentItemDto` and `CustomFieldFilterItemDto` nested `@ValidateNested` + `@Type(...)` decorators in `task.dto.ts` for strict `ValidationPipe` (`enableImplicitConversion: true`) fidelity.
  - Fixed `TaskRelationsService.checkDependencyCycle` unseeded DevStore mode, `TasksService.generateTaskKey` DevStore fallback + dependency type/`lagMinutes` persistence, `TaskCompletionEngineService` exclusion of non-blocking `RELATED_TO`/`RELATES_TO` links from blockers, `TaskRemindersService.cancelTaskReminders` DevStore early return & `resolveReminderConfigSafe` fallback, `ApprovalsService` safe `Promise.resolve(...)` guards, `HttpExceptionFilter` + `api-response.interface.ts` structured error metadata forwarding (`code`, `blockers`, `actionRequired`, `canSubmitForApproval`, `requiresApprovalFlow`, `missingTypes`), and `realtime-notifications.spec.ts` immediate `'PUBLISHED'` vs transactional `'PENDING'` outbox verification.
- **Web Frontend Part 08B Components, Capture & Unified Completion Flows (`web-frontend/src/`)**:
  - Added accessible `<dialog>` `NativeModalDialog.tsx` (`globals.css` `dialog:modal`), `LocationPinPickerMap.tsx`, `LocationVerificationModal.tsx`, `VoiceNoteRecorder.tsx` (`MediaRecorder` + `AnalyserNode`), `TaskProofModal.tsx`, `TaskCompletionGateModal.tsx`, `useTaskCompletionAction.tsx`, and `scheduling-helpers.ts`.
  - Upgraded `task-creation-adapters.ts`, `AdvancedAddTaskModal.tsx`, `TaskDetailDrawer.tsx`, `/checklists`, `client.ts`, added `tasks/layout.tsx`, `analytics/layout.tsx`, and `dashboards/layout.tsx` wrapping with `<ProtectedRoute><AppShell>{children}</AppShell></ProtectedRoute>` (streamlining `tasks/[taskId]/layout.tsx` to `<>{children}</>`) to provide standard sidebar/header/command-palette navigation on `/tasks`, and wired `useTaskCompletionAction` + `Until Done`/`Carried +Nd` indicators across all 14 task-completion surfaces (`TaskTableView`, `TaskKanbanView`, `TaskMoreActionsMenu`, `WorkspaceTasksHub`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/projects/[projectId]`, `DashboardRoleViews`, `SmartActionCenterWidget`, `CustomizableDashboardCanvas`).
- **Verification**:
  - Added `backend/test/unit/part08b-scheduling-recurrence-proof-location-gates.spec.ts`, `backend/test/e2e/part08b-http.e2e-spec.ts`, and `web-frontend/tests/unit/part08b-tasks-ui.test.ts`; regenerated `contracts/api/openapi.json`.
  - Backend: `npm run typecheck` (`0`), `33/33` unit & integration suites (`224/224` PASS), `4/5` E2E suites (`19/20` PASS — `auth.e2e-spec.ts`, `cross-tenant-security.e2e-spec.ts`, `part08a-http.e2e-spec.ts`, `part08b-http.e2e-spec.ts` PASS; pre-existing `app.e2e-spec.ts` asserts `"Phase 1"`), `nest build` (`0`).
  - Web Frontend: `npm run typecheck` (`0` after `tsconfig.json` cleanup), `19/19` unit suites (`69/69` PASS), isolated `next build` (`47/47` routes), restarted backend on port `4000` (`/api/v1/health` `200`), and `10/10` live routes `HTTP 200`.

### Part 08A — Upgrade Existing Task Management, Task Views, Filtering & Editing System (2026-11-29)

#### Added, Fixed & Upgraded
- **Database Schema, Migration & Offline Dev Store (`backend/prisma/`, `dev-fallback.store.ts`)**:
  - Added additive migration `20261129210000_part08a_task_editing_checklists_views_filters` introducing `Task.instructions`, `Task.links`, `Task.requiresLocationVerification`, `Task.locationVerificationConfig`, `ChecklistItem.instructions`/`dueDate`/`proofTypes`/`isArchived`, and `UserTaskTablePreference` (`npx prisma validate` & `npx prisma generate` verified).
  - Extended `DevFallbackStore` with 12 task/checklist/preference/view/client-approval Maps (`checklistSubmissions`, `recurrenceRules`, `taskReminders`, `taskDependencies`, `taskRelationships`, `taskWatchers`, `taskComments`, `taskAttachments`, `taskActivities`, `savedViews`, `userTaskTablePreferences`, `clientApprovals`).
- **Backend Task Editing, Checklist Governance, Query Engine & Views (`backend/src/modules/`)**:
  - Separated RBAC checklist permissions (`CHECKLIST_CONFIGURE`, `CHECKLIST_COMPLETE`, `CHECKLIST_SUBMIT_PROOF`) and added `/tasks` nav item (`navigation-registry.constant.ts`, `navigation-fallback.ts`).
  - Upgraded `TasksService`, `TasksController`, and `task.dto.ts`: added `PUT tasks/:taskId`, `UpsertTaskRecurrenceDto` (`GET/PUT/DELETE /tasks/:taskId/recurrence`), `VOICE_NOTE`/`FILE` completion proof types, `expectedVersion` `409` OCC, non-destructive `syncChecklistsForTask` & `syncSubtasksForTask`, `validateActiveInternalAssignees` DevFallbackStore parity, `hydrateMutationResult` helper, unified `POST /tasks/query` (RBAC resource scopes, `ALL`/`MINE`+`mineMode`/`DEPT`, 12 status filter chips + live counts, 19 filters, 8 canonical sorts, server-assisted `groupBy`, `Personal` isolation), and partial-error-reporting `POST /tasks/bulk`.
  - Upgraded `ChecklistsService` (material-change approval invalidation resetting `reviewedById`/`reviewedAt`, reorder `orderedChecklistIds`/`orderedItemIds`, duplicate, archive/restore), `TaskRemindersService` (`SPECIFIC_TIME` w/o `dueDate` persistence), `ApprovalsService` (checklist/proof/clientApproval completion gate check on final approval), `TaskRelationsService` (safe Prisma task version bump), and `ProductivityViewsService` (`GET /views/:viewId/tasks`, `GET/PUT /workspaces/:workspaceId/task-table-preferences` w/ parsed JSON column configs, `where.OR` overwrite & `REPEATING` predefined filter fixes).
- **Web Frontend Unified Editors, Tasks Hub & Live Cross-Page Sync (`web-frontend/src/`)**:
  - Upgraded `client.ts` workspace scoping, `tasks.api.ts`, and `task-creation-adapters.ts` (`buildTaskUpdatePayload`).
  - Unified `AdvancedAddTaskModal.tsx` into Create & Edit modes (`populateFromTask`, `409` Conflict Reload Latest, snapshot dirty check, non-destructive checklist/subtask/link/location/recurrence editing) and upgraded `TaskDetailDrawer.tsx` inline editors + `SavedViewsModal.tsx` + `BulkActionToolbar.tsx`.
  - Built `TaskMoreActionsMenu.tsx` (23 actions), `TaskTableView.tsx` (resize/reorder/visibility/grouping), `TaskKanbanView.tsx`, `TaskCalendarView.tsx`, `TaskAdvancedFilterDrawer.tsx` (19 filters + custom fields), and `WorkspaceTasksHub.tsx` backing `/tasks` and `/my-tasks`, and wired live cross-module synchronization across `Sidebar.tsx`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/checklists`, `/calendar`, and `/projects/[projectId]`.
- **Verification**:
  - Added `backend/test/unit/part08a-tasks-checklists-views.spec.ts`, `backend/test/e2e/part08a-http.e2e-spec.ts`, and `web-frontend/tests/unit/part08a-tasks-ui.test.ts`; regenerated `contracts/api/openapi.json`.
  - Backend: `npx tsc --noEmit` (0), `25/25` unit suites (`187/187` PASS), `7/7` integration suites (`31/31` PASS), `3/3` auth/security/Part 08A HTTP E2E suites (`15/15` PASS w/ strict `forbidNonWhitelisted`; full `npm run test:e2e` `17/18` w/ pre-existing `app.e2e-spec.ts` `"Phase 1"` string check), `nest build` (0).
  - Web Frontend: `npm run typecheck` (0), `18/18` unit suites (`66/66` PASS), isolated `next build` (`47/47` routes), restarted backend on port `4000` (`/api/v1/health` `200`), and `10/10` live routes `HTTP 200`.

### Part 3 of 3 — Advanced Customizable Dashboards, Intelligent Action Center, Global Filters, Real-Time Synchronization, Enterprise Scalability & Comprehensive QA (2026-11-29)

#### Added & Upgraded
- **Database Schema & Performance Migration (`backend/prisma/`)**:
  - Added `UserDashboardLayout` and `UserActionCenterState` models along with 5 composite indexes (`tasks`, `notifications`, `approval_requests`, `client_approvals`) and rollback SQL in `backend/prisma/migrations/20261129180000_part3_widget_engine_layouts_filters_action_center/migration.sql`.
- **Widget Authorization, Layout Persistence & Custom Roles (`backend/src/modules/dashboards/`)**:
  - Added `PART3_WIDGET_REGISTRY` (`37` widgets across `PERSONAL`, `TEAM`, `PROJECT`, `BUSINESS`, `HR`, `CLIENT`, `GENERAL`), `resolveAuthorizedWidgetsForContext`, Custom Role adaptive layout builder (`buildDynamicDefaultLayoutForContext`), and saved-layout reconciliation (`reconcileSavedLayout`).
  - Added `DashboardLayoutService` (`GET/PUT/POST` `widgets/catalog`, `layout`, `layout/reset`) enforcing per-`(userId, workspaceId, perspective)` isolation, `403 WIDGET_FORBIDDEN`, `400 UNKNOWN_WIDGET_ID`, and optimistic concurrency (`409 LAYOUT_REVISION_CONFLICT`).
- **Global Timezone Filter Engine & Smart Action Center (`backend/src/modules/dashboards/`)**:
  - Extended `dashboard-metrics.helper.ts` (`12` IANA date presets + `CUSTOM` range validation `INVALID_DATE_RANGE`/`DATE_RANGE_TOO_LARGE`, `applyGlobalFiltersToTasks`) and enforced strict `403 FILTER_SCOPE_FORBIDDEN` validation (`GET /workspaces/:workspaceId/dashboards/filters/options`).
  - Built `SmartActionCenterService` (`action-center`, `snooze`, `dismiss`, `restore`) ranking urgent overdue, approvals, blocked/returned tasks, checklists, attendance, leave, and client items with deduplication and non-dismissible `CRITICAL` protection (`400 ACTION_DISMISS_FORBIDDEN`).
- **Security, Performance & Real-Time Hardening**:
  - Added `secCtxCache` + fail-closed cross-tenant offline guard (`403`) in `AuthorizationService`, `preferredPrefCache` + `DashboardTelemetryService` (`GET /dashboards/telemetry`) + `@Throttle` rate limiting in `DashboardsModule`, `AnalyticsService` `onTimeRate: null` empty-dataset fix, `SubscriptionService` fail-closed DevFallback enforcement, `RealtimeGateway` minimized broadcasts & subscription revocation (`MEMBERSHIP_SUSPENDED`/`MEMBERSHIP_REVOKED`/`PERMISSIONS_UPDATED`), `NotificationsService` workspace-preference isolation, and `WorkspacesService` revocation wiring.
- **Customizable Web Dashboard Canvas, Modals & Client Realtime Hardening (`web-frontend/src/`)**:
  - Built `CustomizableDashboardCanvas.tsx` (native HTML5 drag-and-drop, keyboard arrow reordering, colSpan resizing, zero new npm dependencies), `DashboardCustomizationModals.tsx`, `DashboardFilterBar.tsx`, and `SmartActionCenterWidget.tsx`.
  - Upgraded `/dashboard` & `/client-portal` with customizable canvas & Action Center integration, fixed `dashboards.api.ts` `/dashboard-widgets/:id` URL bug (`P3-BUG-01`) & `/analytics` rate display, added WebSocket `eventId` LRU dedup + `resourceVersion` guard (`useRealtime.ts`), reconnect resync (`RealtimeProvider.tsx`), and workspace-scoped unread counts (`NotificationsPopover.tsx`).
- **Verification**:
  - Added `backend/test/unit/part3-dashboard-ecosystem.spec.ts` and `web-frontend/tests/unit/part3-dashboards-ui.test.ts`; regenerated `contracts/api/openapi.json`.
  - Backend: `tsc --noEmit` (0), `24/24` unit suites (`180/180` PASS), `7/7` integration suites (`31/31` PASS), `2/2` E2E security suites (`14/14` PASS), `nest build` (0).
  - Frontend: `npm run typecheck` (0), `17/17` unit suites (`64/64` PASS), isolated Next.js build (`47/47` routes).
  - Live HTTP E2E + Concurrency Benchmark (`localhost:4000` & `localhost:3000`): Workflows A–G PASS, `120` concurrent requests (`0` errors, `10.94ms` avg / `14.62ms` P95 warm overview), backend `36.0 MB` RSS, `11/11` web routes `HTTP 200`.

### Part 2 of 3 — Enterprise-Grade Role-Based Dashboards, Dedicated Client Portal, Business Intelligence & Personalized Workspace Experience (2026-11-29)

#### Added & Upgraded
- **Centralized Dashboard Statistics Engine & Registry (`backend/src/modules/dashboards/`)**:
  - Created `dashboard-metrics.helper.ts` with timezone-aware boundaries (`resolveWorkspaceTimeBoundaries`), duplicate join elimination (`deduplicateById`), standardized metrics (`computeStandardizedTaskMetrics`, null-safe rates avoiding false `100%` on empty workspaces), deterministic project health (`computeProjectHealth`), deterministic Today's Focus scoring (`scoreFocusTask`), and shift-end-aware attendance metrics (`computeAttendanceSummary`).
  - Created `DashboardStatisticsService` (`GET /workspaces/:workspaceId/dashboards/overview`, `GET /workspaces/:workspaceId/dashboards/catalog`, `DashboardOverviewQueryDto`) enforcing RBAC & resource scopes before aggregation across all 10 perspectives (`OWNER_OVERVIEW`, `ADMIN_OVERVIEW`, `DEPARTMENT_HEAD_OVERVIEW`, `MANAGER_OVERVIEW`, `PROJECT_MANAGER_OVERVIEW`, `HR_ATTENDANCE_OVERVIEW`, `MY_WORK`, `CLIENT_PORTAL`, `GUEST_WORKSPACE`, `PERSONAL_OVERVIEW`) with `(workspaceId, userId, permissionRevision, perspective, period, filters)` cache isolation, `OutboxService` invalidation, and `?fresh=1` bypass.
  - Extended `DASHBOARD_REGISTRY` with `supportedWorkspaceTypes`, `requiredCapabilities`, `requiredModules`, `resourceScope`, `defaultLayout`, `availableWidgets`, `quickActions`, `supportedFilters`, and `DASHBOARD_WIDGET_CATALOG` for Part 3 compatibility.
- **HR Module Timezone Fix, Offline Resilience & Preference Bug Fix (`backend/src/modules/hr/`, `user-context/`)**:
  - Added offline `DevFallbackStore` parity to `EmployeesService`, `AttendanceService`, and `LeaveService` without seeding fake records, and aligned `AttendanceService.checkIn`/`checkOut` with workspace IANA timezones.
  - Fixed `UserContextService.updateWorkspaceUserState` handling of `preferredDashboard: null` to allow resetting preferences without returning `403`.
- **Shared Frontend Widget Suite, Role Dashboards, HR Console & Client Portal (`web-frontend/src/`)**:
  - Built `DashboardWidgetShell.tsx`, `DashboardCharts.tsx`, `DashboardQuickActions.tsx`, and `DashboardRoleViews.tsx`, upgraded `dashboards.api.ts`, and refactored `/dashboard` to connect every perspective to real data, functional quick actions, clickable KPI/task drilldowns (`TaskDetailDrawer`), `?view=` validation, and live Socket.IO/mutation synchronization.
  - Upgraded `/attendance` (`HrAttendanceOverviewView` analytics, inline leave review, fixed today-only stats, explicit biometric hardware unavailability notice) and `/client-portal` (business switcher, summary cards, task attachment downloads, `readAt` unread badge fix, 25MB validation, live socket updates).
- **Verification**:
  - Added `backend/test/unit/part2-dashboards-engine.spec.ts` and `web-frontend/tests/unit/part2-dashboards-ui.test.ts`; regenerated `contracts/api/openapi.json`.
  - Backend: `tsc --noEmit` (0 errors), `23/23` unit suites (`168/168` PASS), `7/7` integration suites (`31/31` PASS), `nest build` clean (`2/3` `test:e2e` suites passing including security/auth).
  - Frontend: `npm run typecheck` (0 errors), `16/16` unit suites (`60/60` PASS), isolated Next.js build (`47/47` routes).
  - Live HTTP E2E (`PART2_LIVE_E2E_ALL_PASSED`) verified cold/warm cache metrics, task/attendance/personal workflows, `403` isolation boundaries, and `HTTP 200` on all 13 verified routes.

### Part 1 of 3 — Enterprise-Grade Role-Based Dashboard Architecture, Authorization, Dynamic Navigation & Multi-Workspace Foundation (2026-11-29)

#### Added
- **Database Schema & Migration (`backend/prisma/migrations/20261129150000_part1_context_dashboard_navigation_foundation`)**:
  - Added `permissionRevision` (`Int @default(1)`) to `Workspace` and `WorkspaceMembership`, plus `preferredDashboard` and `navigationPrefs` to `UserWorkspaceState`.
  - Documented rollback SQL and added membership query indexes on `department_members` and `project_members`; validated schema and regenerated Prisma Client `v5.22.0`.
- **Centralized Security Context, Dashboard Resolution & Dynamic Navigation (`backend/src/modules/`)**:
  - `AuthorizationService`: Added `UserWorkspaceSecurityContext`, `resolveUserSecurityContext`, `permissionRevision` tracking, and real-time `'permissions.changed'` event emission via optional `OutboxService` (`invalidatePermissionCache` & `invalidateAndNotify`).
  - `DashboardsModule`: Created `DASHBOARD_REGISTRY` (10 perspectives: `OWNER_OVERVIEW`, `ADMIN_OVERVIEW`, `DEPARTMENT_HEAD_OVERVIEW`, `MANAGER_OVERVIEW`, `PROJECT_MANAGER_OVERVIEW`, `HR_ATTENDANCE_OVERVIEW`, `MY_WORK`, `CLIENT_PORTAL`, `GUEST_WORKSPACE`, `PERSONAL_OVERVIEW`) with `resolveDashboardsForContext`, added `GET /workspaces/:workspaceId/dashboards/resolve`, and added authorization checks on widget mutations (`addWidget`, `updateWidget`, `deleteWidget`).
  - `UserContextModule`: Added `NAVIGATION_REGISTRY` + `resolveAuthorizedNavigation`, enriched `GET /me/context` & `POST /me/context/switch-workspace` with `{ securityContext, dashboardContext, navigation }`, added `GET /me/dashboards/resolve`, and enforced authorized `preferredDashboard` validation (`403 DASHBOARD_PERSPECTIVE_FORBIDDEN`) & `navigationPrefs` persistence in `PUT /me/workspaces/:workspaceId/preference`.
- **Web Frontend Architecture, Deep Links & Navigation Parity (`web-frontend/src/`)**:
  - Added `DashboardViewSwitcher`, `navigation-fallback.ts`, and `navigation-registry.ts`; upgraded `WorkspaceContext` (`securityContext`, `dashboardContext`, `navigationGroups`, `navigationItems`, `permissionRevision`, `selectDashboardPerspective`), `RealtimeProvider` (`'permissions.changed'` / `'member.invitation.accepted'` listeners -> `atmp:permissions-changed`), `ProtectedRoute` + `(auth)/verify-otp` (`?redirect=` preservation + `dashboardContext.redirectPath` / `/client-portal` / `/onboarding` auto-routing), `/dashboard` (`?view=` resolution fallback), `Sidebar`, and `MobileNav` (collapsible groups, role & active perspective badge, permission skeleton, desktop/mobile parity, Attendance/Tasks `ModuleSwitcher`).
- **Verification & Contracts**:
  - Regenerated `contracts/api/openapi.json`; added `backend/test/unit/part1-role-dashboard-navigation.spec.ts` and `web-frontend/tests/unit/part1-navigation-dashboard.test.ts`.
  - Backend: `npx tsc --noEmit` (0 errors), `22/22` unit suites (`158/158` PASS), `7/7` integration suites (`31/31` PASS), `nest build` clean (`2/3` `test:e2e` suites passing including security/auth; pre-existing `app.e2e-spec.ts` asserts legacy `"Phase 1"` label).
  - Frontend: `npm run typecheck` (0 errors), `15/15` unit suites (`58/58` PASS), isolated Next.js build (`47/47` routes cleanly built).
  - Live Part 1 HTTP E2E (`PART1_LIVE_E2E_ALL_PASSED`) across backend (`4000`) and frontend (`3000`).

### Complete Workspace-Wise Data Isolation, Dynamic Module Integration & Real-Time Synchronization (2026-11-29)

#### Changed & Fixed
- **Backend Security, Isolation & Offline Resilience**:
  - `ActivityFeedService`: Removed unconditional dev bypass in `assertWorkspaceAccess`, required `ACTIVE` membership/client contact status, enforced `WORKSPACE_READ`, and filtered `INTERNAL_ONLY` items for client users.
  - `NotificationsController` & `NotificationsService` & `NotificationDto`: Added `AuthorizationService` checks on workspace-scoped notification operations, added `workspaceId` query support to `unread-count`, added `GET /notifications/unread-by-workspace`, migrated `workspaceId` DTO validation to `@IsEntityId()`, and added offline fallbacks to `getNotifications` and `markAllAsRead`.
  - `TasksService` & `ProductivityViewsService`: Added `projectAccess.assertProjectAction` on task comments/reactions/attachments, blocked cross-workspace `bulkOperations`, applied workspace timezone + `untilDone` carry-forward in `getMyTasks('today')`, enforced `projectAccess` on `getPredefinedFilterTasks`, enforced `SPECIFIC` share scope in `getSavedView`, and expanded `searchWorkspace` across Tasks, Projects, TaskLists, Ideas, Employees, Departments, Clients, and Files.
  - `ProjectsService`, `ProjectCollaborationService`, `ChecklistsService`, `WorkspacesService`, `ReportsService`, `RealtimeGateway`, `SubscriptionService`: Validated cross-workspace member/department/task links, prevented unsubscribed task room presence spoofing and private-project workspace room broadcasts, removed production fail-open in `verifyDepartmentAccess`, and added offline fallbacks for `dev_ws_*` project creation and checklist review queues.
- **Web Frontend Context, Sidebar, Search & Page Sync**:
  - Updated `apiClient` (`client.ts`) with full workspace endpoint abort coverage and `workspaceEpoch` stale-response rejection, `RealtimeProvider` with `atmp:workspace-switched` room cleanup, `Sidebar` with dynamic workspace-scoped count pills, `Header` & `WorkspaceSwitcher` with workspace-scoped and per-workspace unread badges, `CommandPalette` with module/permission filtering + live `/search`, and fixed `/notifications`, `/activity`, `/projects/[projectId]`, `/tasks/[taskId]`, `/approvals`, `/automations`, `/workload`, and `ProjectFormModal`.
- **Verification**:
  - Backend: `npx tsc --noEmit` (`0` errors), `npm run test:unit` (`21/21` suites, `146/146` PASS), `npm run build` (`0` errors).
  - Web Frontend: `npm run typecheck` (`0` errors), `npm test` (`14/14` suites, `55/55` PASS).
  - Live Multi-Workspace E2E (`MULTI_WORKSPACE_ISOLATION_E2E_PASSED`): Verified zero leakage across Business A, Business B, and Personal Workspace plus `HTTP 200` on all 15 web routes.

### AppShell Sidebar Layout for Approvals, Automations & Workload Routes (2026-11-29)

#### Added
- Created `layout.tsx` (`ProtectedRoute` + `AppShell`) for `web-frontend/src/app/approvals/layout.tsx`, `web-frontend/src/app/automations/layout.tsx`, and `web-frontend/src/app/workload/layout.tsx` so all three pages render with the shared workspace sidebar and header.
- Verified with `npm run typecheck` (`0` errors), `npm test` (`14/14` suites, `55/55` tests PASS), and live Next.js route checks (`HTTP 200` on `/approvals`, `/automations`, `/workload`).

### Workspace Creation Bad Request & Offline Multi-Workspace / Invitations Stabilization (2026-11-28)

#### Fixed
- **DTO Normalization & Web Payload Alignment (`backend/src/modules/workspaces/dto/`, `web-frontend/src/`)**:
  - Normalized `timeFormat` (`'12H' | '24H'`), uppercase `type`, and empty-string `contactEmail` (`""` -> `undefined`) in `CreateWorkspaceDto` and `UpdateWorkspaceDto`; accepted `moduleWarningsAck` alongside `acknowledgeDependencyWarnings` on `UpdateWorkspaceSettingsDto`.
  - Updated `CreateWorkspaceWizardModal.tsx` and `web-frontend/src/app/settings/page.tsx` payloads (`businessName`, `industryType`, `'12H'|'24H'`, `workingDays: number[]`, `acknowledgeDependencyWarnings`).
- **CommonJS Circular Dependency Fix (`default-statuses.constant.ts`)**:
  - Extracted `DEFAULT_STATUSES` into `backend/src/modules/task-statuses/constants/default-statuses.constant.ts` so `DevFallbackStore` avoids importing `TaskStatusesService -> AuthorizationService`, restoring proper Nest DI injection of `AuthorizationService.devStore` (`sameInstance: true`) when switching into newly created `dev_ws_*` workspaces offline.
- **Offline `DevFallbackStore` Parity (`WorkspacesService`, `AuthorizationService`, `InvitationsService`)**:
  - Added offline fallbacks across `WorkspacesService` (`updateWorkspace`, `duplicateWorkspace`, `getModuleDisableImpact`, `getWorkspaceSettings`, `updateWorkspaceSettings`, `getWorkspaceSubscription`) and stripped `undefined` keys before spread so `PATCH /workspaces/:id` retains `enabledModules`.
  - Added `invitations` in-memory store to `DevFallbackStore`, added offline fallbacks in `AuthorizationService` (`validateDelegationCeiling`, `assertCanDelegatePermissions`, `getSystemRoleId`), and hardened `InvitationsService` (`createInvitation`, `resolveRoleIdFromDto`, `listInvitationsForScope`, `verifyInvitationToken`, `getPendingInvitationsForUser`, `declineInvitation`, `revokeInvitation`) so `PERSONAL` workspace invitations deterministically return HTTP `400` and Business/Team invitations return HTTP `201` even when PostgreSQL is offline.
- **Verification**:
  - Backend: `npx tsc --noEmit` (0 errors), `npm run test:unit` (`21/21` suites, `146/146` tests PASS), `npm run build` (0 errors), and live compiled server on port `4000` verified via HTTP E2E (`ALL_E2E_CHECKS_PASSED`).
  - Frontend: `npm run typecheck` (0 errors), `npm test` (`14/14` suites, `55/55` tests PASS).

### Advanced Multi-Workspace Management, Private Personal Workspace & Unified Invitation System (2026-11-28)

#### Added
- **Database Schema & Migration (`backend/prisma/migrations/20261129120000_multi_workspace_personal_unified_invitations`)**:
  - Extended `Workspace` (`country`, `workspaceSize`, `enabledModules`), `WorkspaceMembership` (`memberType`, `moduleAccess`, `scopedProjectIds`, `scopedTaskIds`, `guestPermissions`, `expiresAt`, `taskAssignmentEligible`), `Invitation` (`invitationType`, `departmentIds`, `departmentRole`, `projectIds`, `projectRole`, `moduleAccess`, `scopedTaskIds`, `guestPermissions`, `taskAssignmentEligible`, `isReusableLink`, `maxUses`, `useCount`, `clientId`, `clientPermissionsJson`), `WorkspaceSettings` (`enabledModules`, `moduleWarningsAck`, `integrationConfigs`), `UserWorkspacePreference` (`lastActiveModule`), and `WorkspaceSubscription` (`walletBalanceCents`, `walletCurrency`).
  - Added models `UserWorkspaceState` (favorites, pinning, sort order, last visited tracking) and `WorkspaceIdea` (`workspace_ideas`).
- **Backend Multi-Workspace, Isolation, Lifecycle & Unified Invitations (`backend/src/modules/`)**:
  - `RbacModule`: added `IDEA_*` & `INTEGRATIONS_*` permissions, `PROJECT_COLLABORATOR` system role (`SELECTED_PROJECTS`), module catalog helpers, strict `PERSONAL` owner-only isolation, automatic temporary `GUEST` expiration enforcement, and per-member `moduleAccess` gating in `AuthorizationService`.
  - `UserContextModule` & `UsersModule`: `@IsEntityId()` workspace switch validation, `PUT /me/workspaces/:workspaceId/preference`, `PUT /me/workspaces/reorder`, `GET /me/my-work` cross-workspace aggregator, and guaranteed private Personal Workspace onboarding without forcing redundant organization creation on invited users.
  - `WorkspacesModule`: `duplicateWorkspace()` (settings, modules, roles, and templates only; zero operational/secret copying), `getModuleDisableImpact()`, masked secret handling on integrations, extensible wallet/seat capacity in `getWorkspaceSubscription()`, `getMemberOffboardingImpact()`, `updateMemberModuleAccess()`, `convertGuestToMember()`, department/project cleanup on remove/leave, and Workspace Ideas CRUD (`/workspaces/:id/ideas`).
  - `InvitationsModule`: unified 7-preset engine (`EMPLOYEE`, `MANAGER`, `ADMIN`, `DEPARTMENT_MEMBER`, `PROJECT_COLLABORATOR`, `EXTERNAL_CLIENT`, `GUEST`), Personal Workspace invite blocking, direct active-member scope assignment, reusable non-privileged invite link enforcement, token rotation on permission edits, retry delivery endpoint, and isolated `EXTERNAL_CLIENT` delegation to `ProjectClientsService` via `forwardRef` without creating `Employee` records.
- **Web Frontend Multi-Workspace UX, Unified Invite Modal & New Routes (`web-frontend/src/`)**:
  - Per-tab `sessionStorage` active workspace isolation paired with `abortStaleWorkspaceRequests()` and `workspaceEpoch` in `apiClient` & `WorkspaceContext`, `module-visibility.ts`, `CreateWorkspaceWizardModal`, keyboard-accessible `WorkspaceSwitcher` (collapsed + expanded), module-aware `Sidebar` & `MobileNav`, `AccountCenterModal` with cross-workspace My Work, cross-workspace `NotificationsPopover`, `AppShell` switching skeleton overlay, `/dashboard` Launch Checklist, `/ideas` (w/ Convert-to-Task), `/calendar`, and `/settings` (`Branding`, `Modules w/ Dependency Warnings`, `Integrations`, `Billing & Wallet`).
  - Single reusable `<InviteMemberModal>` integrated across Header, Sidebar, AppShell, `/people`, `/attendance/employees`, `/departments`, `/departments/[departmentId]`, `ProjectPeopleTab`, `/clients`, and `AdvancedAddTaskModal` Assignee picker; upgraded `/workspaces`, `/people` (category tabs, retry, reusable badge), `MemberDetailDrawer` (offboarding impact, module access toggles, guest promotion), `/invitations/accept`, and `/onboarding`.
- **Verification**:
  - Backend: `npx tsc --noEmit` (0 errors), `21/21` Jest unit suites (`144/144` tests PASS including `test/unit/multi-workspace-unified-invites.spec.ts`), and `contracts/api/openapi.json` regenerated.
  - Frontend: `npm run typecheck` (0 errors), `npm test` (`14/14` suites, `55/55` tests PASS including `tests/unit/multi-workspace-invitations.test.ts`), and isolated production build (`NEXT_DIST_DIR=.next-verify npm run build`, `47/47` routes).

### Reports Internal Server Error & Dev Fallback Shielding Fix (2026-11-28)

#### Fixed
- **Resolved 500 Internal Server Error Across Reports Endpoints**:
  - Fixed 3 type error blockers in `backend/src/modules/auth/services/auth.service.ts` (`normalizeToE164` and `dto.otp` / `dto.code` checks) that prevented `nest build` from updating the production `dist/` bundle.
  - Recompiled backend distribution with `npm run build` so that the modern `ReportsController`, `ReportsService`, and `ReportQueryEngineService` routes (`/overview`, `/metadata`, `/tasks`, `/employees`, `/departments`, `/projects`, `/time-logs`, `/approvals`) are present in `dist/`.
  - Added in-memory `reports` and `reportSchedules` collections to `DevFallbackStore` and guarded `listReports`, `getReport`, `createReport`, `updateReport`, `deleteReport`, `listSchedules`, `createSchedule`, `updateSchedule`, `deleteSchedule`, and `processDueSchedules` with try/catch dev-store fallbacks when PostgreSQL is offline.
  - Mapped `@Get(['', 'definitions'])` on `listReports` in `ReportsController` so both `/reports` and `/reports/definitions` route directly without falling through to `:reportId`.
  - Verified 12/12 reports endpoints returning HTTP 200 OK and frontend routes `/reports` and `/attendance/reports` returning HTTP 200 OK.

### Advanced Reports & Analytics Module (2026-11-28)

#### Added
- **Database Schema & Migration (`backend/prisma/migrations/20261128120000_advanced_reports_analytics`)**:
  - Extended `ReportDefinition` (`reportType`, `sharedWithUserIds`, `shareToken`, `isDefault`, `lastRunAt`), `ReportExport` (`metadataJson`), and `ReportSchedule` (`frequency`, `dayOfWeek`, `dayOfMonth`, `hour`, `minute`, `timezone`, `channels`, `filterConfig`, `lastStatus`, `lastError`), and introduced `ReportScheduleDelivery`.
- **Backend Reporting, Export & Scheduled Delivery Engine (`backend/src/modules/reports/`)**:
  - `ReportQueryEngineService`, `ReportsService`, `ReportsController`, and `report.dto.ts` powering 8 report tabs (`Overview`, `Task`, `Employee`, `Department`, `Project`, `Time Log`, `Approval`, `Saved`) with live PostgreSQL analytics, period-over-period comparisons, clickable task metric drilldowns, deduplicated employee/department attribution, transparent workload tiers (`FREE`, `BALANCED`, `BUSY`, `OVERLOADED` via `TaskConfigurationService` with zero arbitrary scores), project milestone/deadline/client-approval metrics, and task working time strictly isolated from HR Attendance.
  - `report-export.helper.ts`: formula-injection-sanitized CSV and `.xlsx` (`exceljs`), plus pure-TypeScript multi-page landscape PDF 1.4 (`generateStructuredPdf`) with metadata header blocks and permission/workspace-verified download tokens.
  - Scheduled delivery across `IN_APP` (`NotificationsService`), `EMAIL` (`EmailService.sendScheduledReportEmail`), and `WHATSAPP` (`IntellixService.sendScheduledReportTemplate` gated on `INTELLIX_REPORT_TEMPLATE` and strictly isolated from OTP `authentication_template`), plus `WORKSPACE_ROLE_PERMISSIONS` alignment in `permissions.constant.ts`.
  - Regenerated `contracts/api/openapi.json` via `--transpile-only` and added `backend/test/unit/advanced-reports.spec.ts`.
- **Web Frontend Reports Studio (`web-frontend/src/app/reports/`, `web-frontend/src/components/reports/`)**:
  - Added `/reports` `<AppShell>` layout (`layout.tsx`) and upgraded `reports/page.tsx` with all 8 interactive tabs, period comparison indicators, interactive SVG charts (`ReportCharts.tsx`), `ReportBuilderModal.tsx` (8 date presets, multi-select filters, custom fields, grouping), `ScheduleShareModals.tsx` (Share, Schedule, Pin to Dashboard), Bearer-authenticated `downloadExportFile()`, print view, `TaskDetailDrawer` drilldown, Dashboard Quick Action shortcut, strict Attendance → HR Reports separation (`/attendance/reports`), and `web-frontend/tests/unit/advanced-reports.test.ts`.

### Project Workspace Sub-Resources Dev-Fallback Shielding & Port 4000 Daemon Stabilization (2026-11-27)

#### Fixed
- **Project Sub-Resources HTTP 500 Internal Server Errors in Offline Mode**:
  - `ProjectClientsService`: Guarded `listProjectClients` with try/catch returning `{ clients: [], invitations: [], approvals: [] }` when PostgreSQL is offline.
  - `ProjectCollaborationService`: Guarded `listMembers`, `listDepartments`, `listFiles`, `listProjectComments`, and `listActivity` with try/catch returning in-memory dev entities or empty arrays without throwing 500 errors.
  - `ProjectsService`: Guarded `getProgressHistory`, `getEligibleAssignees`, `getNotificationPreferences`, `getProjectOverview`, `getProjectWorkload`, `getProjectReports`, `exportProjectData`, and `getDeleteImpact` with try/catch and devStore fallbacks.
  - `TasksService`: Added devStore fallback for `reopenTask` to toggle completed tasks back to active status seamlessly in offline mode.
  - `TaskRemindersService`: Added `devModeLogged` suppression for background 30-second polling DB warnings.
- **Query Tasks DTO Limit & Offline Project Endpoint Resilience**:
  - `QueryTasksDto`: Increased `@Max(100)` to `@Max(500)` on `limit` in `task.dto.ts` to support frontend views (such as project boards, tables, and sections) requesting batches of up to 200 tasks without payload validation rejection.
  - Terminated orphan node processes, built backend cleanly, and verified all 28 API routes with end-to-end Python test suite returning 200 OK.
  - Shielded `ProjectFilesTab`, `ProjectCommentsTab`, `ProjectActivityReportsSettingsTabs`, and `ProjectWorkloadTab` with `.catch()` fallbacks so sub-resource load failures do not trigger unhandled runtime errors.
- **Port 4000 Daemon & Process Lifecycle**:
  - Terminated orphan node processes holding port 4000, rebuilt backend distribution (`npm run build`), and successfully started NestJS daemon (`npm run start:prod`).
  - Verified 100% pass across all 12 project endpoints, authentication, task unified creation, and task completion/reopening lifecycle.

### Task Detail Drawer UI Redesign & Glass Effect Elimination (2026-11-27)

#### Changed
- **Zero Glassmorphism & Solid High-Contrast Styling**:
  - Replaced translucent blurry overlay (`bg-black/40 backdrop-blur-[2px]`) with a solid, crisp dark backdrop (`bg-slate-900/60 transition-opacity duration-200`).
  - Replaced translucent drawer header (`bg-card/60 backdrop-blur-sm`) with a solid sticky card header (`bg-card border-b border-border`).
  - Upgraded drawer panel to solid `bg-background` with crisp 1px borders (`border-l border-border`) and strong shadow (`shadow-2xl`).
- **Superb Linear / ClickUp-Style Two-Column Task Details Layout**:
  - **Quick Action Ribbon**: Added top status ribbon featuring a 1-click "Mark Complete" / "Completed" toggle button, status selector with colored category dot, priority badge with urgency colors, and relative due date urgency indicator (`Overdue by Xd`, `Due Today`, `Due Tomorrow`).
  - **Prominent Title Input**: Seamless, borderless `text-2xl font-bold tracking-tight text-foreground` title editor with instant save on blur or Enter.
  - **Desktop 2-Column Split (Stacked on Mobile)**:
    - *Left / Work Column*: Description card with markdown preview/editor, subtasks with progress bar and inline quick-add, checklists with proof submission/reviewer actions, dependencies cards ("Blocked by" & "Blocking"), attachments grid with drag-and-drop trigger, and tabbed Comments & Activity Feed with emoji reaction pills and typing indicator.
    - *Right / Properties Sidebar*: Dedicated properties card with Assignees avatar stack and search picker, Due Date picker, Until Done toggle, Project Group & Milestone selectors, Client Visibility & Sign-off toggles, and live Time Tracker with active stopwatch. Custom fields, approval governance, and time log cards are neatly stacked on the right.

### Task Detail Drawer React Hook Ordering & Dev-Fallback 500 Error Resolution (2026-11-27)

#### Fixed
- **React Rules of Hooks Violation in `TaskDetailDrawer.tsx`**:
  - Relocated custom field state, proof modal state, and approval submission `useState` & `useEffect` hooks declared after an early `if (!isOpen) return null;` to the top of the component body.
  - Moved `if (!isOpen) return null;` to the end of the function body just before the JSX return block, guaranteeing that every React hook runs unconditionally in the same exact order on every render cycle.
- **Backend 500 Errors on Task Detail Drawer Endpoints**:
  - `TasksService`: Added `devStore` checks and try/catch guards returning empty arrays (`[]`) in `getTaskComments()`, `getTaskAttachments()`, and `getTaskActivity()` when PostgreSQL is offline, and added a safe `NotFoundException` (404) fallback in `getTask()`.
  - `TaskRelationsService`: Injected `DevFallbackStore` and returned `{ predecessors: [], successors: [] }` in `listDependencies()` during offline dev mode.
  - `TimeTrackingService`: Injected `DevFallbackStore` and returned `[]` in `listTaskTimeEntries()` and `null`/`[]` in `getActiveTimer()` / `getAllActiveTimers()` during offline dev mode.
  - `NotificationsService`: Wrapped `getUnreadCount()` in a try/catch returning `{ unreadCount: 0 }` during offline dev mode.
  - `WorkspacesService`: Added in-memory `getDevOverview()` fallback aggregating memberships, departments, projects, and tasks for `getWorkspaceOverview()`.
  - `OutboxService`: Suppressed repeat background database connection error logging in offline development mode.
- **Frontend Task Drawer Metadata Loading & Status Guards**:
  - Passed `workspaceId={activeWorkspaceId || workspace?.id || ''}` to `TaskDetailDrawer` in `my-tasks/page.tsx` and `today/page.tsx` to ensure metadata (custom fields, labels, statuses) loads during workspace hydration.
  - Guarded `task.status?.category` and `task.status?.name` across List, Kanban, and Table views to prevent undefined property access errors.

### Workflow Automations, Enterprise Reporting Engine & Approval Management Sidebar Integration & Instant Task Visibility Resolution (2026-11-27)

#### Added
- **Sidebar & Mobile Navigation Prominence**:
  - Promoted **Approvals** (`/approvals`, `CheckCircle2`), **Automations** (`/automations`, `Zap`), and **Reports** (`/reports`, `BarChart3`) into `tasksMainNav` in `Sidebar.tsx` and `MobileNav.tsx` directly beneath `Dashboard` and `My Tasks`.
  - Removed restrictive permission gates (`approval.view`, `automation.view`) that caused items to hide when workspace permissions were initializing or unmatched.
  - Added `/tasks` route alias redirecting cleanly to `/my-tasks` with fallback loader to avoid 404 errors.
- **Instant Task Creation & Live Visibility Pipeline**:
  - **Dev Fallback Store Auto-Attribution**: Defaulted assignees to `[userId]` (creator) when `assigneeIds` is omitted, and defaulted `ownerId` to `userId`, guaranteeing that newly created tasks are attributed to the active user.
  - **Real-Time Outbox Emission**: Added `outboxService.recordEvent({ eventType: 'task.created', ... })` in `createTaskInDevStore` to dispatch WebSocket notifications to `workspace:${workspaceId}` immediately upon creation.
  - **Productivity Views 'Today' Inclusion**: Modified `getMyTasks('today')` in `ProductivityViewsService` (both Prisma query and dev fallback) so tasks created today without an explicit due date (`dueDate === null && createdAt is today`) appear under the `Today` view.
  - **Frontend CustomEvent Broadcast & Subscriptions**:
    - `AdvancedAddTaskModal`: Dispatches `window.dispatchEvent(new CustomEvent('task:created', { detail: result.primaryTask }))` upon successful task creation.
    - `AppShell`: Dispatches `task:created` on global quick-create completion.
    - `my-tasks`: Subscribes to `task:created` and `useRealtimeChannel`, auto-selects newly created tasks in the drawer, displays tab count badges across all 9 views, and provides an empty state shortcut to view all tasks.
    - `dashboard` and `today`: Added `task:created` listeners and `useRealtimeChannel` subscriptions for instant live updates without page reloads.

### Advanced Activity Feed & Real-Time Workspace Activity Tracking (2026-11-27)

#### Added
- **Centralized Activity Backend Engine (`backend/src/modules/activity/`)**:
  - `ActivityModule`: Registered in `AppModule`.
  - `ActivityQueryDto` & `ExportActivityDto`: Full query specification supporting search, 20 activity categories, quickTabs, date presets (`today`, `yesterday`, `last7days`, `last30days`, `custom`), entity filters, priority, source, and pagination.
  - `ActivityFeedService`: Centralized activity engine aggregating task, project, and system events with role-based visibility, dynamic category count computation, CSV/JSON export, and in-memory `devActivities` fallback store.
  - Real-time WebSocket outbox dispatch: Broadcasts event `'activity.created'` to Socket.IO room `workspace:${workspaceId}` on new activities.
  - `ActivityController`: Endpoints for listing activities, dynamic counts, detailed activity item with diffs/related events, and CSV/JSON export.
- **OpenAPI Specification**:
  - Regenerated `contracts/api/openapi.json` with all `/workspaces/:workspaceId/activity*` endpoints.
- **Web Frontend Activity Feed & Interactive UI (`web-frontend/src/`)**:
  - `activity.api.ts`: API client for feed, dynamic category counts, details, and file export.
  - Sidebar & Mobile navigation: Added `Activity` (`/activity`, icon: `Activity`) to Tasks module navigation items.
  - `ActivityLayout` (`app/activity/layout.tsx`): Wrapped in `ProtectedRoute` and `AppShell`.
  - `ActivityFeedPage` (`app/activity/page.tsx`): Real-time activity feed with live WebSocket connection badge, live stream toggle, dynamic category tabs, search input, date range pills, chronological timeline (Today/Yesterday/Earlier), floating new activity pill, pagination, and empty state.
  - `ActivityTimelineItem`: Component with category icons/color themes, diff pills, clickable deep links, relative time, and source badges.
  - `ActivityDetailDrawer`: Slide-over drawer with value diffs, associated context deep links, proof previews, automation run details, related history, and token sanitization.
  - `ActivityFilterDrawer`: Advanced filter builder with localStorage-persisted saved filter views.
  - `ActivityExportModal`: Modal for CSV and JSON exports.
  - `activity-feed.test.ts`: Automated unit test suite verifying category mapping, date filters, metadata sanitization, and grouping.

### Unified Add Task System & Project / Team / Department Integration Repair (2026-11-27)

#### Fixed
- **Root-Cause Project, Team Member & Department Selection Failures**:
  - Replaced strict `@IsUUID('4')` DTO validators on optional/dev IDs with shared `NormalizeOptionalId`, `NormalizeIdArray`, and `IsEntityId` validators (`backend/src/common/dto/id-validators.ts`) across `task.dto.ts`, `project.dto.ts`, `department.dto.ts`, `label.dto.ts`, `custom-field.dto.ts`, `checklist.dto.ts`, and `task-relation.dto.ts`, plus added `@Allow()` / `@IsDefined()` on `draftData`, `templateData`, and `proofData` for strict `forbidNonWhitelisted` compatibility.
  - Fixed `workspacesApi.getDepartments` in `web-frontend/src/lib/api/workspaces.api.ts` to unwrap paginated `{ data, meta }` envelopes into arrays.
  - Fixed `ProjectsService.listProjects` `where.OR` overwrite bug (`where.AND`) and empty `accessibleIds` tenant leak; added `forTaskCreation` filtering in `ProjectListQueryDto` + `ProjectsService`.
  - Filtered inactive/deleted/external-client (`CLIENT_EXTERNAL`) users in `ProjectAccessService.getEligibleAssignees`, `WorkspacesService.getMembers`, `DepartmentsService.listMembers`, and `TasksService`.
  - Fixed missing required schema fields (`TaskDepartment.assignedBy`, `TaskWatcher.workspaceId`) and registered `HrModule` in `AppModule`.
  - Removed hardcoded sample members/departments (`WORKSPACE_MEMBERS`, `INITIAL_DEPARTMENTS`, `SAMPLE_DEPARTMENT`, `SAMPLE_TASKS`, `SAMPLE_ACTIVITIES`) from `DepartmentModals.tsx`, `app/departments/page.tsx`, and `app/departments/[departmentId]/page.tsx`.
  - Fixed `activity-feed.service.ts` outbox `resourceVersion` and `prisma.workspaceMembership` compile errors.

#### Added & Upgraded
- **Database Schema & Migration (`backend/prisma/schema.prisma`, `20261127160000_unified_add_task_system`)**:
  - Extended `Task` with `assignmentMode`, `primaryAssigneeId`, `requiresCompletionProof`, `completionProofType`, `completionProofPrompt`, `completionProofData`, `completionProofNotes`, `completionProofSubmittedAt`, `sourceModule`, `sourceRecordId`, and `defaultDueTimeApplied`; extended `TaskTemplate` with `scopeType`, `departmentId`, `projectId`, `category`, `icon`, `color`, and `isActive`.
- **Shared `DevFallbackStore` & Unified Backend Orchestration (`backend/src/`)**:
  - Added global `DevFallbackStore` (`database.module.ts`) unifying PostgreSQL-offline resilience across Tasks, Projects, Departments, Workspaces, Lists, Statuses, Labels, Custom Fields, Clients, Approvals, TaskSettings, Drafts, and Templates.
  - Built `TaskUnifiedService` (`GET /workspaces/:workspaceId/tasks/create-context`, `POST /workspaces/:workspaceId/tasks/unified` supporting `COLLABORATIVE` vs `INDIVIDUAL` & `assignToDepartmentMembers`, persistent `TaskDraft` CRUD, and `TaskTemplate` CRUD + validated `resolveTemplateForAddTask`), plus upgraded `TasksService` (`idempotencyKey` deduplication, inline subtasks/attachments/labels/dependencies, `submitCompletionProof()`, and `moveTask` / `bulkMoveTasksToProject` with conflict resolution).
- **Web Frontend Unified Add Task & Contextual Entrypoints (`web-frontend/src/`)**:
  - Built `AdvancedAddTaskModal.tsx`, `task-creation-adapters.ts`, and `QuickCreateTaskModal.tsx` wrapper with grouped project picker + inline `+ Create Project` & `+ Add Members / Department`, live workload indicators, `COLLABORATIVE` vs `INDIVIDUAL` toggle, checklists/subtasks/recurrence/reminders/dependencies/approval/completion-proof/client-visibility, draft resume/save, and template saving.
  - Upgraded `TaskMoveModal.tsx` (Inbox detach & assignee conflict resolution actions), `TaskDetailDrawer.tsx` (task completion proof submission card & project-scoped statuses), `templates/page.tsx` (Task + Project templates bound to active workspace), and contextual Add Task triggers on Dashboard, My Tasks, Today, Upcoming, Overdue, Inbox, Departments, Department Details, MemberDetailDrawer, and Clients.
- **Verification**:
  - Backend: `npx tsc --noEmit` (0 errors), `npx jest` (`26/26` suites, `159/159` PASS including `unified-add-task.spec.ts`), `npm run openapi:export` (`contracts/api/openapi.json`), `npm run build` (`nest build` clean), and live HTTP E2E smoke test on `dist/main.js` passing.
  - Web Frontend: `npm test` (`11/11` suites, `44/44` PASS including `unified-add-task.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (`43/43` routes PASS), and final `npm run typecheck` (0 errors).

### Part 23 — Advanced Task Settings & Centralized Workspace Configuration Engine (2026-11-27)

#### Added & Upgraded
- **Database Schema & Migration (`backend/prisma/schema.prisma`, `20261127140000_advanced_task_settings_engine`)**:
  - Restored Part-17 `ApprovalWorkflowVersion`, `ApprovalSubmission`, `ApprovalComment`, `ApprovalDelegation`, `ApprovalSettings`, and `ApprovalAuditLog` models into `schema.prisma` and generated Prisma Client v5.22.0.
  - Added `WorkspaceTaskPolicy`, `ScopedTaskConfigOverride`, `TaskApprovalRule`, `TaskTimeTrackingRule`, `TaskSettingsAuditLog`, and `ChecklistItemSubmission` alongside extensions to `Task`, `ChecklistItem`, `CustomField`, `TaskReminder`, `TimeEntry`, `SavedView`, and `UserWorkspacePreference`.
- **Backend Configuration Engine & Modules (`backend/src/`)**:
  - Implemented `TaskSettingsModule` (`TaskConfigurationService`, `TaskSettingsService`, `TaskRemindersService`, `TaskSettingsController`) supporting hierarchical inheritance (Platform -> Workspace -> Department -> Project -> Template -> Personal -> Task) with non-bypassable admin security/approval/proof ceilings, WhatsApp usage estimation, audit logging, and IntellixAPI `INTELLIX_TASK_REMINDER_TEMPLATE` dispatch isolated from OTP `authentication_template`.
  - Extended `ChecklistsService` (proof validation for `COMMENT`/`PHOTO`/`VIDEO`/`DOCUMENT`/`MULTI`/`CUSTOM`, versioned `ChecklistItemSubmission`, anti-self-approval reviewer gate, blocking completion checks, and `OFF`/`RECURRING_ONLY`/`ALL_TASKS` auto-completion + occurrence reset), `CustomFieldsService` (23 field types, safe recursive-descent formula evaluator, scope/role/client privacy defaults, archive/restore preserving data), `TimeTrackingService` (rule-based `AUTO` timers on `In Progress`, simultaneous timer control, threshold alerts, manual revision history & approvals), `WorkloadService` (4 contiguous tiers, unique deduplicated attribution across direct & department assignments, warn/confirm/block evaluation), `ProductivityViewsService` (personal vs workspace saved views, pin/duplicate/reorder, 12 TZ-aware predefined filters), and `TasksService`.
  - Added `TASK_SETTINGS_*`, `CHECKLIST_REVIEW`, and `TIME_TRACKING_APPROVE` RBAC permissions; fixed TypeScript compilation issues in `projects.service.ts`, `project-access.service.ts`, `clients.service.ts`, and `tasks.service.ts`; regenerated `contracts/api/openapi.json`.
- **Web Frontend Experience (`web-frontend/src/`)**:
  - Built `/settings/tasks` with 7 modular configuration tabs (`RemindersTab`, `ApprovalTab`, `ChecklistsTab`, `FiltersDefaultsTab`, `WorkloadTab`, `TimeTrackingTab`, `FieldsTab`), origin badges, reset controls, and permission gating.
  - Built `/checklists` centralized checklist & proof review queue page, upgraded `my-tasks` with TZ-aware predefined filter preset pills, `QuickCreateTaskModal` (reminder count cap/suggestions, due time default, overload warning/block banner), `TaskDetailDrawer` (proof submission & revision history modal, reviewer actions, editable custom fields, time log approvals, next recurring occurrence action), `Sidebar`, `MobileNav`, `WorkspaceSwitcher`, `settings/page.tsx`, and `next.config.js` (`NEXT_DIST_DIR` override support).
- **Verification**:
  - Backend: `npx tsc --noEmit` (0 errors), `npm run test:unit` (`18/18` suites, `121/121` PASS including `task-settings-engine.spec.ts`), `npm run build` (0 errors).
  - Web Frontend: `npm run typecheck` (0 errors), `npm test` (`10/10` suites, `39/39` PASS including `task-settings.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (`43/43` routes PASS).

### Tasks and Attendance Dual-Module Architecture & Navigation Upgrade (2026-11-27)

#### Added
- **Module State & Context (`web-frontend/src/lib/module/ModuleContext.tsx`)**:
  - `ModuleProvider` and `useModule` hook managing `'tasks' | 'attendance'` active module state.
  - Automatic bidirectional route synchronization and persistent `localStorage` preference (`atmp_active_module`).
- **Module Switcher (`web-frontend/src/components/layout/ModuleSwitcher.tsx`)**:
  - Segmented control mounted directly below WorkspaceSwitcher header on both Desktop Sidebar and Mobile Nav Drawer.
- **Dedicated Attendance Module Sub-Routes (`web-frontend/src/app/attendance/`)**:
  - `/attendance` (Home Dashboard with live KPIs, punch actions, quick links, and filtered attendance log).
  - `/attendance/leave` (Leave Management re-using core leave engine).
  - `/attendance/corrections` (Punch adjustment requests, missed scan disputes, and review audit trail).
  - `/attendance/employees` (Roster displaying shift schedules, biometric status, and shared workspace employee profiles).
  - `/attendance/reports` (Punctuality, overtime audit, monthly timesheets, and export triggers).
  - `/attendance/devices` (ZKTeco, Anviz, Hikvision terminal status, ping connectivity, and biometric sync logs).
  - `/attendance/settings` (Shift timings, grace period, half-day thresholds, overtime policy, and weekend definitions).
- **Unit Test Suite (`web-frontend/tests/unit/module-switcher.test.ts`)**:
  - Verified routing destinations, module resolution, and clean isolation between Tasks and Attendance navigation items.

#### Changed
- **Tasks Module Sidebar (`web-frontend/src/components/layout/Sidebar.tsx`)**:
  - Removed `/attendance` and `/leave` links from the Tasks module view.
  - Kept all task features, projects tree, automations, approvals, templates, departments, and members intact.
- **Mobile Navigation (`web-frontend/src/components/layout/MobileNav.tsx`)**:
  - Added module switcher and dynamic navigation list for mobile viewports.

### Project Page Duplicate Sidebar Fix (2026-11-27)

#### Fixed
- **AppShell Layout Nesting (`web-frontend/src/app/projects/`)**:
  - Removed redundant nested `<AppShell>` inside `web-frontend/src/app/projects/[projectId]/layout.tsx`.
  - Promoted `<ProtectedRoute>` and `<AppShell>` to `web-frontend/src/app/projects/layout.tsx` so both project lists and project detail views inherit a single shared sidebar and navigation header.

### Dev-Fallback System for Project CRUD Without PostgreSQL (2026-11-27)

#### Added
- **`AuthorizationService` dev-fallback** (`backend/src/modules/rbac/services/authorization.service.ts`):
  - `isDevFallbackGranted()` helper identifies known dev actor/workspace IDs.
  - `can()` method: try-catch around Prisma workspace lookup; auto-grants permissions for dev users when DB is unreachable.
- **`ProjectsService` in-memory store** (`backend/src/modules/projects/services/projects.service.ts`):
  - `devProjects` Map and `devProjectCounter` for ephemeral in-memory project storage.
  - `createProject()`: Full try-catch with DB connection error detection; creates in-memory project with all fields when PostgreSQL is offline.
  - `listProjects()`: Returns in-memory projects filtered by workspace on DB failure.
  - `getProject()`: Returns in-memory project with full detail structure (owner, counts, permissions) when ID matches a dev project.
  - `getWorkspaceProjectSummary()`: Computes summary stats from in-memory projects on DB failure.

#### Fixed
- **`project.dto.ts`**: Added `Transform` import from `class-transformer`. Relaxed `@IsUUID('4')` to `@IsString()` on `UpdateProjectDto.ownerId`, `allowedAssigneeUserIds`, `allowedAssigneeDeptIds`, `labelIds`, and `accessRoleIds` for dev-mode non-UUID ID compatibility.
- **400 Bad Request on project creation**: Root cause was `@IsUUID('4')` validators rejecting dev-fallback IDs like `admin_dev_id_001`.
- **500 Internal Server Error on project creation**: Root cause was `AuthorizationService.can()` calling `prisma.workspace.findUnique()` which threw with PostgreSQL offline.
- **500 on `GET /projects` listing**: Root cause was `ProjectAccessService.getAccessibleProjectIds()` failing without DB.

### Web Frontend TypeScript & Compilation Fixes (2026-11-27)

#### Fixed
- **Workspaces API (`web-frontend/src/lib/api/workspaces.api.ts`)**:
  - Corrected syntax error in `DashboardSummary` interface where nested `metrics` and the outer interface were missing closing braces and had duplicated properties.
  - Removed duplicate method declarations (`removeMember`, `bulkMemberAction`, `getDepartments`) at the bottom of the module.
- **Client API (`web-frontend/src/lib/api/client.ts`)**:
  - Re-exported `API_CONFIG` from `./config` to satisfy imports in `clients.api.ts`.
- **Projects API & Modal (`web-frontend/src/lib/api/projects.api.ts`, `ProjectFormModal.tsx`)**:
  - Added `limit?: number; page?: number;` to `ProjectListQuery` for Sidebar recent project queries.
  - Guaranteed `name: string` type requirement in `createProject` and `updateProject` payload invocations.
- **Tasks API & Drawer (`web-frontend/src/lib/api/tasks.api.ts`, `TaskDetailDrawer.tsx`)**:
  - Added `requiresApproval?: boolean; approvalStatus?: string; approvalRequestId?: string | null;` to `TaskItem` interface for Phase 8 approval workflows.
- **Build & Verification**:
  - Clean `npx tsc --noEmit` passing with 0 errors.
  - Full `npm run build` completed with all 35 static/dynamic routes successfully generated.
  - Re-seeded development cache; verified dev server serves HTTP 200 OK for HTML and CSS stylesheets.

---

### Advanced Project Management, Project Teams, Departments & Client Portal (Completed 2026-11-27)

#### Added & Upgraded
- **Database Schema & SQL Migration (`backend/prisma/schema.prisma`, `20261127120000_advanced_project_clients_portal`)**:
  - Extended `User` (`accountType`), `Project` (`progressStatus`, `progressCalculationMode`, `taskAssignmentPolicy`, `allowedAssigneeUserIds`, `allowedAssigneeDeptIds`, `clientPortalEnabled`), `ProjectMember` (`customPermissions`), `ProjectDepartment` (`membershipMode`, `selectedUserIds`, `responsibilities`), `ProjectActivity` (`visibility`, `visibleClientIds`), `ProjectAttachment` (categories, descriptions, versions, visibility, `downloadEnabled`), `Task` (`visibility`, `visibleClientIds`, `requiresClientApproval`, `clientApprovalStatus`, `isClientRequest`, `requestedByClientId`), `Milestone` (`deliverables`, visibility, client approval), `TaskComment`, and `TaskAttachment`.
  - Added `MilestoneDependency`, `ProjectBookmark`, `ProjectRecentView`, `ProjectNotificationPreference`, `ProjectProgressHistory`, `ProjectComment`, `ProjectCommentMention`, `ProjectCommentReaction`, `ProjectCommentRead`, `Client`, `ClientContact`, `ProjectClient`, `ClientInvitation`, `ClientApproval`, `ClientApprovalHistory`, and `ClientNotificationDeliveryLog`.
- **Clients & Client Portal Module (`backend/src/modules/clients/`, `rbac/`, `user-context/`, `notifications/`, `auth/providers/intellix/`)**:
  - Built isolated workspace client directory, contact management, project client attachment/invitation workflow, deliverable approval requests & resubmissions, and dedicated `/client-portal/*` endpoints filtering strictly by client permissions and `CLIENT_VISIBLE` / `SELECTED_CLIENTS` visibility.
  - Updated `UserContextService` so `EXTERNAL_CLIENT`-only accounts skip personal workspace auto-provisioning and receive `clientPortalAccess` summaries.
  - Added `PROJECT_MANAGE_CLIENTS`, `PROJECT_REQUEST_CLIENT_APPROVAL`, and `CLIENT_*` permissions plus configurable `INTELLIX_CLIENT_INVITATION_TEMPLATE` & `INTELLIX_PROJECT_UPDATE_TEMPLATE` dispatchers (preserving OTP `authentication_template` strictly).
- **Project Teams, Progress, Task Assignment & Discussions (`backend/src/modules/projects/`, `tasks/`)**:
  - Added Automatic vs Manual progress engine (`ProjectProgressService` excluding cancelled and approval-pending tasks), `ProjectProgressHistory`, `SELECTED_ONLY` vs `DYNAMIC` department membership sync without duplicates, and strict `taskAssignmentPolicy` validation across task creation & assignment.
  - Added bookmarks, recent views, threaded `ProjectComment` discussions (`INTERNAL_ONLY` / `CLIENT_VISIBLE` / `SELECTED_CLIENTS`), file versioning & visibility, milestone dependencies, filterable activity, and JSON project export.
  - Regenerated OpenAPI 3.1 contract in `contracts/api/openapi.json`.
- **Web Frontend Experience (`web-frontend/src/`)**:
  - Added `clientsApi` and upgraded `projectsApi`, `tasksApi`, `workspacesApi`, `WorkspaceContext`, `ProtectedRoute`, `verify-otp`, `Sidebar`, `MobileNav`, and `CommandPalette`.
  - Simplified `ProjectFormModal` creation flow with automatic redirect to `/projects/[projectId]`, plus `/projects` quick filters (`Favorites`, `Recent`, `Client Projects`, `Internal Only`).
  - Redesigned `/projects/[projectId]` header controls and 8 live-counted navigation tabs (`Overview`, `Tasks`, `People` [`Team` | `Clients`], `Comments`, `Files`, `Milestones`, `Activity`, `Settings`) alongside assignee rule enforcement and client visibility in `QuickCreateTaskModal` and `TaskDetailDrawer`.
  - Built `/clients` directory, `/invitations/client/accept` OTP onboarding page, and standalone `/client-portal` workspace.
  - Verified with `backend/test/unit/project-clients-portal.spec.ts` (`9/9` PASS; 12 backend suites `82/82` PASS) and `web-frontend/tests/unit/project-client-portal.test.ts` (`33/33` tests PASS; `35/35` Next.js build routes).

### Advanced Approval Management & Workflow System (Completed 2026-11-27)

#### Added & Upgraded
- **Database Schema & SQL Migration (`backend/prisma/schema.prisma`, `20261127003000_advanced_approval_management`)**:
  - Added models: `ApprovalWorkflowVersion` (immutable version snapshots), `ApprovalSubmission` (multi-submission revision records), `ApprovalComment` (internal notes and discussion thread), `ApprovalDelegation` (out-of-office temporary approver delegations), `ApprovalSettings` (workspace governance policies), and `ApprovalAuditLog` (tamper-evident audit trail).
  - Extended models: `ApprovalWorkflow` (module category, versioning, conditions, policies, deadline hours, escalation rules), `ApprovalRequest` (dynamic approver target, multi-module linking, evidence URLs, revision notes, delegation), `ApprovalDecision` (mandatory rejection/revision reasons, delegated targets), and `Task` (`requiresApproval`, `approvalWorkflowId`, `approvalStatus`).
- **RBAC & Governance (`backend/src/modules/rbac/constants/permissions.constant.ts`)**:
  - Registered `APPROVAL_READ`, `APPROVAL_SUBMIT`, `APPROVAL_DECIDE`, `APPROVAL_MANAGE`, `APPROVAL_EXPORT` into system roles.
- **Backend Workflow Engine (`backend/src/modules/approvals/`)**:
  - Implemented `ApprovalsService` and `ApprovalsController` with 22 endpoints: multi-stage evaluation (`ANY_ONE`, `ALL_MUST_APPROVE`, `MINIMUM_COUNT`), conditions evaluation, dynamic approvers (`REPORTING_MANAGER`, `DEPARTMENT_HEAD`, `PROJECT_OWNER`, `WORKSPACE_OWNER`, `WORKSPACE_ADMIN`, `SPECIFIC_USER`), self-approval prevention with owner bypass, transactional outbox events, version snapshots, simulation test runner, and KPI analytics.
  - Exported updated OpenAPI 3.1 specification to `contracts/api/openapi.json`.
- **Web Frontend Approvals Workspace (`web-frontend/src/`)**:
  - Added dedicated `/approvals` page featuring 5 operational tabs: `ApprovalDashboardTab` (8 KPI metrics, average turnaround, upcoming deadlines, department breakdown), `ApprovalInboxTab` (8 subtabs, list/table views, module filters, bulk actions), `ApprovalWorkflowBuilder` (visual multi-stage builder, duplication, simulation modal), `ApprovalDelegationsTab` (temporary backup approvers), and `ApprovalSettingsTab` (workspace policies).
  - Added `ApprovalReviewDrawer` with multi-stage visual pipeline, evidence preview, comments thread, audit trail, and decision modals with mandatory feedback.
  - Integrated dynamic "Awaiting My Sign-off" badge count into `Sidebar.tsx` and `MobileNav.tsx`.
  - Integrated Approval Governance card and "Submit for Approval" action into `TaskDetailDrawer.tsx`.
  - Added real-time Socket.IO synchronization via `useRealtimeChannel`.
  - Added unit test suite `web-frontend/tests/unit/approvals-management.test.ts` (all 29 tests pass; Next.js 32/32 routes compile cleanly).

### Advanced Multi-Workspace Management, Members, Invitations, Granular RBAC & HR Upgrade (Completed 2026-11-26)

#### Added & Upgraded
- **Database Schema & Migration (`backend/prisma/schema.prisma`, `20261127000000_multi_workspace_members_rbac`)**:
  - Extended `User`, `Workspace`, `WorkspaceMembership`, `RolePermission`, `Permission`, `Invitation`, `AuditLog`, and `Department`.
  - Added `MemberPermissionOverride`, `WorkspaceSettings`, `UserWorkspacePreference`, `Employee`, `AttendanceRecord`, `LeaveRequest`, `WorkspaceSubscription`, and `WorkspaceInvoice`.
- **Granular RBAC & Permissions (`backend/src/modules/rbac/`)**:
  - Added `PermissionScope` (`NO_ACCESS`, `SELF`, `TEAM_DEPARTMENT`, `PROJECT`, `ASSIGNED`, `ALL`), expanded module/action `PermissionKey` matrix, explicit `DENY` per-member override precedence, clone-on-write custom workspace roles, role duplication/reset/bulk assignment, delegation ceiling checks, and archived workspace read-only enforcement.
- **Workspaces, Onboarding, User Context & Audit (`backend/src/modules/workspaces/`, `users/`, `user-context/`, `audit/`)**:
  - Added workspace branding, lifecycle operations (create, edit, archive, restore, transfer ownership, last-owner leave guard, confirmed permanent deletion), workspace overview statistics, 7-section workspace settings, extensible billing/subscription + invoice tracking without mock payment gateways, cross-session active workspace persistence (`UserWorkspacePreference`), conditional onboarding workspace creation (`skipWorkspaceCreation`), and recursive secret redaction in `AuditService` + `GET /workspaces/:workspaceId/audit-logs`.
- **HR & Multi-Channel Invitations (`backend/src/modules/hr/`, `invitations/`, `auth/providers/intellix/`)**:
  - Added `HrModule` (`EmployeesService`, `AttendanceService`, `LeaveService`, `HrController`) for workspace-scoped employees (`EMP-XXXX`), check-in/out & late detection, and overlap-validated leave approvals.
  - Upgraded `InvitationsModule` + `EmailService` + `IntellixService.sendWorkspaceInvitation` supporting WhatsApp (gated on `INTELLIX_INVITATION_TEMPLATE` without misusing `authentication_template`), Email (gated on `EMAIL_API_*`), shareable links, CSV/bulk invitations, edit/extend/resend with token rotation, and `Serializable` acceptance creating membership + employee profile + department link.
- **Workspace Isolation & Web Frontend (`web-frontend/src/`)**:
  - Fixed `ProductivityViewsService` workspace filtering and removed silent DB bypass in `Realtime` `SubscriptionService`.
  - Added `WorkspaceContext` (`activeWorkspaceId`, `workspaceEpoch`, `hasPermission`, `getScope`), `WorkspaceSwitcher`, `/workspaces`, `/members`, `/people`, `/invitations/accept`, `/settings` (7 sections including Security/Audit & Billing), `/attendance`, `/leave`, `InviteMemberModal`, `RolesPermissionsPanel`, `MemberDetailDrawer`, and workspace-reactive views.
  - Added `backend/test/unit/multi-workspace-rbac-hr.spec.ts`, `web-frontend/tests/unit/workspace-permissions.test.ts`, and refreshed `contracts/api/openapi.json`.

### Advanced Project Management — Full Module Upgrade & Integration (Completed 2026-11-26)

#### Added & Upgraded
- **Database Schema & Migration (`backend/prisma/schema.prisma`, `20261126220000_advanced_project_management`)**:
  - Extended `Project`, `Milestone`, and `Task` (`taskGroupId`, `milestoneId`, `untilDone`, `weight`), preserving `Task` as a single canonical entity.
  - Added `ProjectMember`, `ProjectMemberHistory`, `ProjectDepartment`, `ProjectAccessRole`, `ProjectTaskGroup`, `ProjectLabel`, `ProjectActivity`, `ProjectAttachment`, and `ProjectTemplate`.
- **Backend Project Engine (`backend/src/modules/projects/`, `rbac/`, `tasks/`, `departments/`, `productivity-views/`, `realtime/`, `notifications/`)**:
  - Added RBAC permissions (`project.manage_members`, `project.manage_milestones`, `project.view_reports`, `project.manage_settings`).
  - Implemented `ProjectAccessService` (`PUBLIC`, `PRIVATE`, `RESTRICTED` visibility + project-level role matrix `OWNER`, `MANAGER`, `TEAM_LEAD`, `MEMBER`, `VIEWER`, direct vs department-inherited membership deduplication and recalculation on department changes).
  - Implemented `ProjectProgressService` (`TASK_COUNT`, `MILESTONE_BASED`, `WEIGHTED`, subtask/archived/deleted/cancelled exclusion, `autoCompleteOn100` opt-in).
  - Implemented `ProjectCollaborationService` (custom task groups with safe ungrouping/reassignment on deletion, milestones with incomplete-task warnings, sanitized file uploads/authorized downloads, activity timeline, and project templates) plus 8 project reports + CSV export in `ProjectsService`.
  - Enforced project visibility and synchronized progress/activity across `TasksService`, `DepartmentsService`, `ProductivityViewsService` (search, my-tasks, dashboard summary `projectWidgets`), `SubscriptionService`, and `NotificationsService`.
- **Web Frontend Project Workspace (`web-frontend/src/`)**:
  - Upgraded `/projects` (heading, subtitle, `+ New Project`, 6 summary cards, Grid/List/Table/Kanban/Timeline/Archived views, search/filters/sorting with persisted preferences).
  - Implemented `ProjectFormModal` (template selector, rich details, dates validation, departments, members, tags, hours/budget), `ProjectLifecycleModals` (archive, duplicate, complete with incomplete-task warning, soft-delete impact preview), and `ProjectActionMenu`.
  - Built `/projects/[projectId]` 11-tab workspace (`Overview`, `Tasks` sections with drag-drop, `Board`, `Timeline` Gantt, `Milestones`, `Members`, `Workload`, `Files`, `Activity`, `Reports` + CSV export, `Settings`).
  - Integrated `/dashboard` live widgets, `Sidebar` live project directory, `/templates` project templates tab, `QuickCreateTaskModal`, `MobileNav`, and `TaskDetailDrawer` (`taskGroupId`, `milestoneId`, `untilDone`).
  - Added `backend/test/unit/advanced-projects.spec.ts` and `web-frontend/tests/unit/projects-management.test.ts`.

### Localhost Development & Auth Hotfix (Completed 2026-11-26)

#### Fixed & Added
- **CSS & Static Assets 404 Fix**:
  - Removed `output: 'standalone'` from `web-frontend/next.config.js` which caused Next.js dev server to misroute static bundles.
  - Added `./src/lib/**/*.{js,ts,jsx,tsx,mdx}` to `web-frontend/tailwind.config.js` content paths.
  - Purged stale `.next` build cache and restarted Next.js dev server, resolving the 404 errors on `/_next/static/css/app/layout.css` and client chunks.
- **Login Route & Endpoint Mismatch**:
  - Aliased backend auth routes to accept both `@Post(['send-otp', 'otp/send'])`, `@Post(['verify-otp', 'otp/verify'])`, and `@Post(['resend-otp', 'otp/resend'])`.
  - Updated frontend `web-frontend/src/lib/api/auth.api.ts` to call `/auth/send-otp`, `/auth/verify-otp`, and `/auth/resend-otp` with properly mapped payloads (`challengeId`, `phoneNumber`, `otp`, `code`, `clientPlatform: 'WEB'`).
  - Added optional fields `code` and `phoneNumber` in `VerifyOtpDto` and `ResendOtpDto` to ensure backward and forward compatibility with frontend clients.
  - Returned root-level `accessToken` and `expiresIn` in `verifyOtp` response to ensure seamless token storage across different frontend state stores.
  - Added development mode fallback in `UsersService.getProfile`, `updateProfile`, and `completeOnboarding` to check `AuthService.devUsers` when PostgreSQL is offline on local bare-metal machines.
  - Updated `contracts/api/openapi.json` with the new endpoint paths.

### Phase 7: Real-Time Collaboration, Advanced Notifications & Cross-Device Synchronization (Completed 2026-11-26)

#### Added
- **Transactional Outbox Event Pipeline**:
  - Created `OutboxEvent` schema in `backend/prisma/schema.prisma` with aggregate metadata, event versioning, status (`PENDING`, `PROCESSING`, `PUBLISHED`, `FAILED`, `DEAD_LETTER`), and retry attempts.
  - Implemented `OutboxService` in `backend/src/modules/events/` with transactional event logging, background poller (1s interval) with exponential backoff, and in-process subscriber dispatcher.
- **Authenticated Socket.IO WebSocket Gateway**:
  - Implemented `RealtimeGateway` on `/realtime` namespace with JWT handshake verification, personal user channel auto-join (`user:{id}`), and connection lifecycle hooks.
  - Implemented `SubscriptionService` enforcing strict multi-tenant authorization for channels (`workspace:{id}`, `project:{id}`, `task:{id}`, `department:{id}`).
  - Built domain event routing forwarding outbox events to appropriate room subscribers.
- **Collaborative Presence & Ephemeral State**:
  - Implemented `PresenceService` managing task viewing state (`viewing:start`, `viewing:stop`) and comment typing indicators (`typing:start`, `typing:stop`) with TTL auto-expiration.
- **Notification Engine & Quiet Hours**:
  - Added `Notification`, `NotificationPreference`, `NotificationQuietHours`, and `PushSubscription` models to Prisma schema.
  - Implemented `NotificationsService` with event listeners (`task.assignee.added`, `comment.created`, `comment.mention.created`, `department.member.added`), recipient resolution, deduplication, unread count caching, snooze, and archive.
  - Created `NotificationsController` with 15 endpoints for querying notifications, badge counts, read/unread toggles, archive/restore, snooze, preferences, quiet hours, and push subscriptions.
- **Collaborative Mentions & Comment Reactions**:
  - Added `CommentMention` and `CommentReaction` models to Prisma schema.
  - Updated `createTaskComment` to parse `@mentions`, persist `CommentMention`, and emit `comment.mention.created` events.
  - Added `toggleCommentReaction` method and `POST /tasks/:taskId/comments/:commentId/reactions` endpoint emitting `comment.reaction.added` events.
- **Web Frontend Real-Time Client & Presence**:
  - Created `web-frontend/src/lib/realtime/client.ts` with Socket.IO client factory and reconnect logic.
  - Created `RealtimeProvider.tsx` context provider managing connection lifecycle and tracking active room subscriptions.
  - Created `useRealtimeChannel` and `useRealtimeUser` hooks for declarative channel subscriptions.
  - Created `useTaskPresence` hook managing active task viewers and typing indicators.
- **Notifications UI & Center**:
  - Built `NotificationsPopover.tsx` in `Header.tsx` with live unread badge, interactive recent notifications stream, one-click read, and mark all read.
  - Created dedicated `/notifications` page with 5 filter tabs (All, Unread, Mentions, Assigned to Me, Reminders), snooze dropdown, archive, and resource navigation.
  - Added Notifications & Quiet Hours tab in `/settings` with category toggles and DND scheduler.
- **Live Task Collaboration**:
  - Added live viewers badge, typing indicators, and emoji reaction pills (`👍`, `❤️`, `🚀`, `👀`) to `TaskDetailDrawer.tsx`.
  - Added real-time event synchronization in `MyTasksPage` (`/my-tasks`).
- **Automated Tests & Quality**:
  - Added `backend/test/unit/realtime-notifications.spec.ts` (11 tests passing).
  - All 19 backend test suites passing (95 tests passing).
  - Web frontend typecheck and production build passing with 21 routes.

### Phase 7: Real-Time Collaboration, Advanced Notifications & Cross-Device Synchronization (Completed 2026-11-26)

#### Added
- **Transactional Outbox Event Pipeline**:
  - Created `OutboxEvent` schema in `backend/prisma/schema.prisma` with aggregate metadata, event versioning, status (`PENDING`, `PROCESSING`, `PUBLISHED`, `FAILED`, `DEAD_LETTER`), and retry attempts.
  - Implemented `OutboxService` in `backend/src/modules/events/` with transactional event logging, background poller (1s interval) with exponential backoff, and in-process subscriber dispatcher.
- **Authenticated Socket.IO WebSocket Gateway**:
  - Implemented `RealtimeGateway` on `/realtime` namespace with JWT handshake verification, personal user channel auto-join (`user:{id}`), and connection lifecycle hooks.
  - Implemented `SubscriptionService` enforcing strict multi-tenant authorization for channels (`workspace:{id}`, `project:{id}`, `task:{id}`, `department:{id}`).
  - Built domain event routing forwarding outbox events to appropriate room subscribers.
- **Collaborative Presence & Ephemeral State**:
  - Implemented `PresenceService` managing task viewing state (`viewing:start`, `viewing:stop`) and comment typing indicators (`typing:start`, `typing:stop`) with TTL auto-expiration.
- **Notification Engine & Quiet Hours**:
  - Added `Notification`, `NotificationPreference`, `NotificationQuietHours`, and `PushSubscription` models to Prisma schema.
  - Implemented `NotificationsService` with event listeners (`task.assignee.added`, `comment.created`, `comment.mention.created`, `department.member.added`), recipient resolution, deduplication, unread count caching, snooze, and archive.
  - Created `NotificationsController` with 15 endpoints for querying notifications, badge counts, read/unread toggles, archive/restore, snooze, preferences, quiet hours, and push subscriptions.
- **Collaborative Mentions & Comment Reactions**:
  - Added `CommentMention` and `CommentReaction` models to Prisma schema.
  - Updated `createTaskComment` to parse `@mentions`, persist `CommentMention`, and emit `comment.mention.created` events.
  - Added `toggleCommentReaction` method and `POST /tasks/:taskId/comments/:commentId/reactions` endpoint emitting `comment.reaction.added` events.
- **Web Frontend Real-Time Client & Presence**:
  - Created `web-frontend/src/lib/realtime/client.ts` with Socket.IO client factory and reconnect logic.
  - Created `RealtimeProvider.tsx` context provider managing connection lifecycle and tracking active room subscriptions.
  - Created `useRealtimeChannel` and `useRealtimeUser` hooks for declarative channel subscriptions.
  - Created `useTaskPresence` hook managing active task viewers and typing indicators.
- **Notifications UI & Center**:
  - Built `NotificationsPopover.tsx` in `Header.tsx` with live unread badge, interactive recent notifications stream, one-click read, and mark all read.
  - Created dedicated `/notifications` page with 5 filter tabs (All, Unread, Mentions, Assigned to Me, Reminders), snooze dropdown, archive, and resource navigation.
  - Added Notifications & Quiet Hours tab in `/settings` with category toggles and DND scheduler.
- **Live Task Collaboration**:
  - Added live viewers badge, typing indicators, and emoji reaction pills (`👍`, `❤️`, `🚀`, `👀`) to `TaskDetailDrawer.tsx`.
  - Added real-time event synchronization in `MyTasksPage` (`/my-tasks`).
- **Automated Tests & Quality**:
  - Added `backend/test/unit/realtime-notifications.spec.ts` (11 tests passing).
  - All 19 backend test suites passing (95 tests passing).
  - Web frontend typecheck and production build passing with 21 routes.

### Phase 6: Complete Advanced Task Management Web Experience (Completed 2026-11-26)

#### Added
- **Task Detail Experience (`TaskDetailDrawer.tsx` & `/tasks/[taskId]` page)**:
  - Built comprehensive slide-over drawer (`w-full md:w-[720px] lg:w-[800px]`) and standalone full-page view (`/tasks/:id`).
  - Implemented header with task key badge (`ENG-101`), project breadcrumb, favorite star toggle, share link button, fullscreen expand/collapse toggle, more actions dropdown (duplicate, move, archive, trash), and close button.
  - Added inline editable title with auto-save on blur or Enter.
  - Implemented core properties matrix: status dropdown with category dots (`NOT_STARTED`, `ACTIVE`, `DONE`, `CANCELLED`), priority dropdown (Urgent, High, Medium, Low, None), due date picker, assignees multi-picker with search, member avatars, and quick attach/detach.
  - Added live time tracking widget with running timer counting elapsed seconds, start/stop toggle, total tracked time vs estimate, and `LogTimeModal` for manual entries.
  - Implemented markdown description editor with view/edit toggle and auto-save.
  - Added subtasks hierarchy tree with progress bar roll-up (`X/Y (Z%)`), completion checkboxes, task key, priority badge, and inline quick subtask add (`+ Add subtask...`).
  - Added checklists section supporting multiple checklists, progress bars, item completion toggle, inline item add, and item deletion.
  - Added task dependencies section displaying predecessors ("Blocked by") and successors ("Blocking") with lag time and remove action.
  - Added file attachments section with upload picker, file size, mime-type, and delete action.
  - Added bottom tabs: Comments tab with threaded comments list, author avatar, timestamp, markdown rendering, reply composer, `@` mentions; Activity timeline tab displaying real backend `TaskActivity` audit log.
- **Personal Productivity Suite**:
  - `/inbox`: Quick-capture personal stream with fast inline task entry (`tasksApi.getOrCreateInbox`) and triage.
  - `/today`: Daily focused schedule with Overdue, Due Today, and Completed Today sections.
  - `/upcoming`: Deadlines grouped by time horizons (Tomorrow, Later This Week, Next Week & Later).
  - `/overdue`: Overdue tasks with days-overdue badge, reschedule to today quick action, and priority sorting.
  - `/my-tasks`: Unified task management with 9 view filters (Today, Upcoming, Overdue, Completed, Assigned by Me, Created by Me, Following, No Due Date, All), view mode switcher (List, Kanban Board, Table), search bar, and batch operations.
- **Project Detail & 8 Task Views (`/projects/[projectId]`)**:
  - Implemented project header with identifier prefix badge, accent color tag, name, description, favorite star, progress gauge, and 8 view switcher tabs:
    1. **Overview**: Project health gauge, metric cards (Total, Completed, Active, Overdue), priority breakdown bars, team members list.
    2. **List View**: Grouped task sections, subtask hierarchy, inline quick add, status checkboxes, column headers.
    3. **Kanban Board View**: Workflow columns by status (`To Do`, `In Progress`, `Done`), task cards with priority badges, assignee avatars, subtask progress, due dates.
    4. **Table View**: Spreadsheet-style dense grid, sticky column headers, inline status/priority editing, progress percentages, bulk row selection (`X` key).
    5. **Calendar View**: Monthly calendar grid with day cells, scheduled task pills, click-to-view detail drawer, Month navigation controls.
    6. **Timeline View**: Horizontal Gantt schedule bars showing task timeframes and task keys.
    7. **Gantt Chart**: Dependency connection indicators and milestone schedule bars.
    8. **Workload View**: Team member capacity allocation bars and task count metrics.
- **Projects Directory (`/projects`)**:
  - Real API integration via `projectsApi.getProjects(workspaceId)`.
  - Grid and List layout switcher.
  - Create Project dialog with name, key prefix generation, accent color, and description.
- **Productivity Controls & Modals**:
  - `FilterBuilder.tsx`: Multi-factor filter popover with field, operator (`equals`), value (`priority`, `statusCategory`), and active condition count.
  - `BulkActionToolbar.tsx`: Floating action toolbar for batch updates (`status`, `priority`, `due date`, `archive`, `trash`).
  - `SavedViewsModal.tsx`: Modal to save custom filter, sort, group, and view mode configurations with sharing and default toggles.
  - `TaskMoveModal.tsx`: Dialog to move a task across projects and task lists.
  - `TaskDuplicateModal.tsx`: Dialog to clone a task with options to preserve subtasks, checklists, and assignees.
  - `LogTimeModal.tsx`: Manual time tracking modal with duration (hours/minutes), description, and billable toggle.
  - `/templates`: Template directory with categorized project/task templates (Engineering, Product, Marketing) and "Use Template" action.
  - `/archive`: Archived tasks management with one-click restore.
  - `/trash`: Trash bin with soft-deleted tasks and restore action.
- **Backend Extensions**:
  - Added task comments endpoints: `GET /api/v1/tasks/:taskId/comments`, `POST /api/v1/tasks/:taskId/comments`, `DELETE /api/v1/comments/:commentId`.
  - Added task attachments endpoints: `GET /api/v1/tasks/:taskId/attachments`, `POST /api/v1/tasks/:taskId/attachments`, `DELETE /api/v1/attachments/:attachmentId`.
  - Real database persistence on Prisma models `TaskComment` and `TaskAttachment`.
- **Automated Testing Suite**:
  - Added unit test suite `web-frontend/tests/unit/task-management.test.ts` (15 total unit tests passing 100%).
  - TypeScript compilation (`tsc --noEmit`) passing with 0 errors across frontend and backend.
  - Next.js production build (`next build`) passing with all 20 routes compiled, optimized, and verified.
  - Backend test suite passing 100% (18 test suites, 84 tests passing).

---

### Phase 5: Premium Web Frontend Foundation, Design System, WhatsApp Auth & Application Shell (Completed 2026-11-26)

---

## [2026-11-29] — Premium Login & OTP Page Redesign

### Changed — `web-frontend`
- **`src/app/(auth)/login/page.tsx`**: Complete premium UI redesign.
  - Split two-panel layout: dark branding panel (desktop, left 52%) + clean form panel (right).
  - Branding panel: logo, "Work smarter. Ship faster. Together." headline, 4 feature highlights (Zap, Users, BarChart3, Clock icons), social proof stats (10K+ teams, 2M+ tasks, 99.9% uptime).
  - Form panel: mobile-first centered layout, country-code select + phone input fused in a single focus-within ring, WhatsApp hint with emerald icon, 3 trust badges (Encrypted / No password / WhatsApp), terms footer.
  - Removed glassmorphism. Solid `bg-card`, `border-border`, `bg-foreground` (branding panel).
  - All existing auth logic, `authApi.sendOtp`, session storage, redirect handling preserved unchanged.
- **`src/app/(auth)/verify-otp/page.tsx`**: Complete premium OTP page redesign.
  - Matching split-panel layout: branding panel with WhatsApp icon, security highlights; form panel with OTP boxes.
  - 6 individual `OtpInput` sub-components with: auto-advance on digit entry, Backspace clears and jumps back, ArrowLeft/Right navigation, paste fills all 6 boxes from clipboard, `onFocus` → `select()` for instant overwrite.
  - Progress bar shows how many digits are filled (0–100%).
  - Auto-submit when all 6 digits are entered (no manual button press required for fast flow).
  - Circular countdown SVG timer with per-second animated ring (replaces plain text).
  - Shake animation (`animate-shake`) on wrong OTP + clears all boxes + refocuses box 1.
  - Success banner with green check on verified state.
  - All existing auth logic (`authApi.verifyOtp`, `authApi.resendOtp`, `login()`, post-auth redirect, client-portal fork, onboarding redirect) preserved unchanged.
- **`tailwind.config.js`**: Added `keyframes.shake` and `animation.shake` for OTP error feedback.

### Verification
- `npx tsc --noEmit`: **0 errors**
- `npm test`: **14/14 suites, 55/55 tests PASS**

## [Unreleased] — HRMS Part 05
### Added
- Employee self-service portal, manager hub, HR analytics with CSV/XLSX/PDF export, centralized HR settings, scheduled HR automation, mobile self-service/manager/analytics screens.
- Migration `20261231000000_hrms_part05_self_service_admin_analytics` with rollback.
### Fixed
- Web Payroll/Lifecycle API clients now unwrap responses; `HrmsShell` export; sub-nav icon typing; self-service profile edit permissions.
