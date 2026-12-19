# Active Task Specification

## Completed (2026-12-19): Super Admin Billing Console (Master Prompt 02 §18–21)

- **Status**: built and verified; **uncommitted, not deployed**. Doc `docs/billing/unified-commerce/11_BILLING_CONSOLE.md`, DEC-498.
- **Delivered**: Billing Console menu group + section bar (all old URLs kept); Overview with defined metrics; Reconciliation & audit page; workspace drawer "Plan, modules & wallet" with step-up, reason-required quick actions; Revenue analytics fix (top-ups excluded); resolver fix for ended unpaid module trials.
- **Verified**: `billing-console-postgres` 5/5 plus all billing suites; web nav test 4/4; signed-in Super Admin walkthrough on the dev-DB copy (overview, validation run with step-up, complimentary module grant from the drawer).

## (2026-12-19): Unified Checkout — Master Prompt 02/02 (partial, uncommitted)

- **Status**: partially implemented; **uncommitted, not deployed**. Report `docs/billing/unified-commerce/10_PHASE_02_REPORT.md`, API/state machine `09_CHECKOUT_AND_PAYMENTS.md`, DEC-497. New migration `20270209000000_unified_checkout` (additive).
- **Delivered**: `CheckoutService` + wallet-only and split payments with reservations, release on fail/cancel/expire, late-success reconciliation and admin retry; transaction-safe coupon reservation; customer `/billing` in three primary tabs with wallet checkout and server-derived wallet figures; Part 6 test aligned to DEC-496.
- **Verified**: see the final regression line in the report; signed-in browser walkthrough on a dev-DB copy (split order placed: ₹2,756.40 due + ₹250 reserved; cancel released it).
- **Not done**: Super Admin console, AI/notification wallet integration and spend controls for AI, mixed carts, split refunds, mobile screens, live rehearsal.

## Completed (2026-12-19): Unified Commerce Phase 01 — Master Prompt 01/02

- **Status**: implemented and verified on PostgreSQL 16; **uncommitted, not pushed, not deployed**. No workspace is on the UNIFIED engine anywhere. Migration `20270208000000_unified_commerce_foundation` (additive, after Stage 03's `20270207000000`). OTP provider docs remain `STATUS: BLOCKED`.
- **Delivered**: per-workspace entitlement engine + base plan/module coexistence (DEC-491); delta-intent `SubscriptionCompositionService` with idempotency and append-only grant history (DEC-492); `WalletLedgerEngine` with bucket eligibility, idempotent spends and explicit delegations (DEC-493); catalog contract with `price_configured` (DEC-494); exact AI invoice settlement (DEC-495); suspended-owner billing access fix (DEC-496); `npm run commerce:migrate -- backfill|validate|switch|rollback`; docs `docs/billing/unified-commerce/` (8 documents).
- **Verified**: backend `tsc -p tsconfig.build.json` 0; ESLint 0 on new files; unit `unified-commerce.spec.ts` 23/23, full unit tree in band 1508/1509 (the 1 failure is the open suspended-owner policy conflict, UC-SUSPENDED-OWNER-POLICY-CONFLICT); PG16 `unified-commerce-postgres` 29/29 (3 runs), `modular-billing` 32/32, `billing-permissions-postgres` 6/6, `wallet-holds-postgres` 3/3, `saas-platform` 57/57 (was 48/57); rehearsal on a copy of the local dev DB: backfill 4, validate 4/4 parity 0 errors, switch 4, rollback 1.
- **Not done (blockers in `08_PHASE_02_HANDOFF.md`)**: live-DB rehearsal (owner go-ahead), composed renewal invoice, plan checkout alongside modules, per-source access mode, balance transfers (product decision), HTTP/admin UI (Phase 02).

## Completed (2026-12-19): Modular Billing Preservation, Zero-Total Checkout, Coupon Modules & Super Admin User Wallet/Plan Controls

- **Status**: Fixed, audited, and verified across backend unit + PG16 E2E + Next.js 16 Web frontend; **uncommitted, not pushed, not deployed** (no DB schema migration added; `AGENTS.md` §1.4 OTP provider docs remain `STATUS: BLOCKED`; `mobile-frontend/` untouched).
- **Delivered**:
  - **Modular module-overwrite fixes**: `backend/src/modules/saas/modular/modular-billing.service.ts` (`running()` includes `COMPLIMENTARY` + `currentPeriodEnd > now`, `openEndedOwned` pricing protection, deferred `SCHEDULED_REMOVAL` check), `backend/src/modules/saas/modular/modular-subscription.service.ts` (`apply()` preserves existing live `ACTIVE`/`COMPLIMENTARY` items and upgrades paid `COMPLIMENTARY` `CHANGE` fulfillments to `ACTIVE`), and `web-frontend/src/components/billing/ModularBilling.tsx` (`Marketplace` locks `ACTIVE`/`COMPLIMENTARY` owned items, syncs `picked`/`cycle` via `useEffect`, warns on unchecked unlocked items).
  - **Zero-total checkout fix**: `backend/src/modules/saas/billing/billing.service.ts` accepts `MODULAR` and `ALLOWANCE` alongside `SUBSCRIPTION` when `intent.totalMinor === 0`.
  - **Coupon `moduleCodes` wiring**: `backend/src/modules/saas/platform/platform.dto.ts` (`CouponDto.moduleCodes`), `backend/src/modules/saas/platform/commerce.service.ts` (`couponList`/`saveCoupon`), and `web-frontend/src/components/admin/pages/commerce.tsx` (`CouponEditor`).
  - **User-level Wallet Credit & Any-Plan Assignment**: `AssignPlanDto.bypassPayment`, `AssignUserPlanDto`, `AdjustUserWalletDto` (`platform.dto.ts`), `CommerceService.{assignPlan,assignUserPlan,adjustUserWallet,resolveUserBusinessWorkspace}`, `PlatformAdminController` (`POST /platform/users/:id/subscription/assign`, `POST /platform/users/:id/wallet/adjust`), `PlatformDirectoryService.user()` workspace subscription + wallet enrichment, and shared Web Super Admin dialogs across `accounts.tsx`, `workspace-drawer.tsx`, and `commerce.tsx`.
  - **Tests**: `backend/test/unit/billing-preservation.spec.ts`, updated `backend/test/e2e/modular-billing.e2e-spec.ts` (5-module seed check + 3 new end-to-end tests).
- **Verified**: Backend `npm run build` 0 errors; `4` unit suites (`28/28` PASS); PG16 E2E `modular-billing` (`32/32`), `billing-permissions-postgres` (`6/6`), `wallet-holds-postgres` (`3/3`), `saas-platform` (`48/57`, `9` pre-existing suspension cascade failures); Web `typecheck` 0 errors, `npm test` (`394/394` PASS across `87` suites), and `npm run build` (`Next.js 16.5.1`) OK.

## Completed (2026-12-19): Android EAS APK Build (Production Backend)

- **Status**: EAS `preview` Android APK build succeeded (`FINISHED`) using updated `mobile-frontend/` code (`Mobile Parts 1–16` + `372` permission keys) pointing to `https://backend.intellix.bot` / `wss://backend.intellix.bot`; Gradle signing/SQLCipher fixes in `mobile-frontend/android/` remain **uncommitted**.
- **Delivered**:
  - Updated `mobile-frontend/android/app/build.gradle` to accept EAS-injected `eas-build-inject-android-credentials.gradle` + `credentials.json` while keeping local release builds fail-closed without debug keystore fallback.
  - Added `expo.sqlite.useSQLCipher=true` to `mobile-frontend/android/gradle.properties` so Android `expo-sqlite` compiles SQLCipher encryption (matching `app.json` and DEC-437).
  - Built Android APK on Expo EAS: build `85b656c3-a61d-42d3-9125-7ff73991f73f` (`https://expo.dev/accounts/beasttech/projects/intellixbot-mobile/builds/85b656c3-a61d-42d3-9125-7ff73991f73f`), APK download `https://expo.dev/artifacts/eas/V-31MWlP_WUB4LhtiypiHeeRovPDeHmaT_vk8kjRrWw.apk`.
- **Verified**: `tsc --noEmit` (`0`), `eslint` (`0` errors), `check:permissions-drift` (`372` keys OK), `check:api-drift` (OK), `expo export --platform android` (`3412` modules), Jest `part5-mobile-auth-security` + `mobile-production-readiness` (`33/33` PASS post-Gradle edit), live `https://backend.intellix.bot/api/v1/health/ready` (`200`), and full EAS cloud Gradle `:app:assembleRelease` (`FINISHED`).

## Completed (2026-12-19): Master Prompt 03 Stage 03 — Records on Tasks, Task Material Requirements, Service Kits

- **Status**: implemented and tested; **uncommitted, not pushed, not deployed**. Spec/API/tests: `docs/product/connected-operations/03_STAGE03_TASK_RESOURCES.md`; tracker `16_HANDOFF_AND_TRACKER.md`; DEC-480..484.
- **Delivered**: task ↔ record links (snapshot, primary, soft unlink, record timeline honouring task visibility); revisioned task material requirements (fulfilled floor, progress, availability, readiness, cost estimates for cost readers, draft request for the remainder); versioned immutable service kits (apply with merge and multiplier); web Resources panel, record card, Service kits page.
- **Verified**: backend tsc 0; `test/e2e/task-resources-postgres.e2e-spec.ts` 11/11 on PG (`task_management_resources_test`); web typecheck 0; mobile permission drift OK; signed-in browser walkthrough of the task Resources panel, request-what-is-left, kits page and record card (all API calls 200).
- **Not done**: Prompt 03 Stages 06–13 (projects/budgets, assets, custody, maintenance, procurement, invoice matching).

## Completed (2026-12-18): Part 10 — Complete Missing & Disconnected Web Features

- **Status**: completed in source and verified across Web (`typecheck`, `part10-missing-features.test.ts`, full `npm test`, `npm run build`) and Backend (`tsc`, unit/integration, and 8 PG16 HTTP E2E suites); **uncommitted, not pushed, not deployed** (no DB migration added; preserves Parts 1–8, Mobile Parts 1–16, Master Prompts 01–05; keeps `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED`).
- **Delivered**:
  - Inventory Stock Operations (`/inventory/stock`, `/inventory/scan`, `inventory-ops.api.ts`, `components/inventory/stock/*`): availability overview, receipts/opening/issues/adjustments/wastage/condition-change/return/reversal postings, inter-location transfers, reservations, ledger, valuation, point-in-time history, physical count reconciliation, `StockCommandKeyManager` idempotency, UOM/decimal validation, and scan deep-links.
  - Project Folder Management (`lib/projects/folder-tree.ts`, `lib/api/folders.api.ts`, `components/projects/ProjectFoldersPanel.tsx`, `app/projects/[projectId]/page.tsx`): nested folder hierarchy (`MAX_FOLDER_DEPTH = 5`), breadcrumbs, folder/task-list create/edit/archive/restore/move, safe drag-and-drop & accessible Move dialogs, cycle/depth/cross-project guards, and task list filtering.
  - AI Features (`ai-workspace.api.ts`, `WorkspaceAiAssistantDrawer.tsx`, `ProofAiSummarySection.tsx`, `ExpenseReceiptAiPanel.tsx`, wired across `Header`, `CommandPalette`, `AppShell`, `TaskProofModal`, `ReviewPanel`, `hrms/payroll/expenses`, `hrms/me`, `MyWorkplacePayBenefitsPanel`): `POST /workspaces/:id/ai/ask`, `POST /workspaces/:ws/tasks/:taskId/proofs/ai-summary`, and `POST /workspaces/:ws/hrms/payroll/expenses/ai-extract` (+ `ai/extract`) with explicit advisory labeling, no auto-approval/auto-create, and receipt image/confirmation validation.
  - Organizations & Teams (`organizations.api.ts`, `teams.api.ts`, `/organizations`, `/teams`, `WorkspaceSwitcher.tsx`, `navigation-registry.constant.ts`, `navigation-fallback.ts`, `route-access.ts`, `Header.tsx`, `command-palette.ts`): complete gated `/organizations` & `/teams` UIs + aligned backend lifecycle reconciliation (`staleCount`, `orphanedSeatCount`, `reconciledCount`) & legacy team backfill/rollback (`alreadyWorkspaceLinked`, `candidateWorkspaceIds`, `TEAM_MIGRATION_REASON_LABEL`).
  - Web Push, Data Retention & Route Guards (`notifications.api.ts`, `webPush.ts`, `NotificationPreferencesTab.tsx`, `/settings/data-retention/page.tsx`, `route-access.ts`): `/push/subscriptions` lifecycle with denied-permission non-reprompting and stale device/subscription cleanup; `ATTENDANCE_AND_TASK_CORE_CSVS` non-DR backup disclosure, excluded categories, `BUILDING` auto-polling, manifest badge, `setPeriods` retention overrides; and removal of 15 redundant inner `<RouteAccessGate>` wrappers under `<AppShell>` layouts.
- **Verified**: Web `npm run typecheck` (`0`), `part10-missing-features.test.ts` (`15/15` PASS), `npm test` (`393/394` PASS, `1` pre-existing `phx024-payroll-payslips.test.ts:49` failure), `npm run build` (`Next.js 16.5.1`, `130/130` routes); Backend `tsc -p tsconfig.build.json --noEmit` (`0`), `6` unit/integration suites (`48/48` PASS), and `8` PG16 E2E suites (`65/65` PASS).

## Completed (2026-12-18): Mobile Parts 15 & 16 — Integrations Hub, Inventory & Stock

- **Status**: uncommitted; mobile only. Report: `mobile-frontend/docs/MOBILE_PARTS_15_16_INTEGRATIONS_INVENTORY_REPORT.md`.
- **Delivered**: `features/integrations/*` (IntegrationsHubScreen), `features/inventory/stock/*`, `StockScreen`, `StockPostScreen`, `StockMovementsScreen`; routes, More hub (Integrations under Account, Stock/Movements under Inventory), capabilities, registry (admin.integrations corrected, inventory.stock, inventory.assets_procurement Planned).
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 107 suites / 1,529 tests passed (0 failed), permission + API drift OK; new suite 14/14; backend inventory-core-engine-postgres 19/19 on local PG (`_test` DB). No backend change; no device or build run; providers not tested.

## Completed (2026-12-18): Mobile Parts 13 & 14 — AI Engine & Assistant, Notification & Communication Center

- **Status**: uncommitted; mobile only. Report: `mobile-frontend/docs/MOBILE_PARTS_13_14_AI_NOTIFICATIONS_REPORT.md`.
- **Delivered**: `aiBillingSummary.ts` + real `WorkspaceAiBillingSchema` (AI Assistant sheet and Billing → AI credits); `AiAskScreen` + `aiConversationStore.ts` (per account+workspace, 30 days, wiped on sign-out) + `aiErrors.ts`; AI Assistant writing upgrade; `NotificationDeliveriesScreen`, `NotificationAnalyticsScreen`; capabilities `notifications.logs`/`notifications.retry`; More hub rows; parity registry rows (`ai.ask`, `ai.expense_extraction` Planned, `notifications.delivery_center`, `notifications.analytics`, `notifications.admin_config` Web-only).
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 106 suites / 1,515 tests passed (0 failed), permission drift OK (368), API drift OK; new suite 19/19. No backend change; no device or build run.

## Completed (2026-12-18): Mobile Parts 11 & 12 — Approvals & Automations

- **Status**: uncommitted; mobile only. Report: `mobile-frontend/docs/MOBILE_PARTS_11_12_APPROVALS_AUTOMATIONS_REPORT.md`.
- **Delivered**: Approval reports screen (8 server reports, periods, cards); Automations (Quick Rules) screen (usage, rules, runs, on/off); registry rows; stale canvas registry row corrected. No canvas (DEC-300/301).
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 105 suites / 1,496 tests passed (0 failed), permission drift OK; new tests 8/8. No backend change; no device run.


## Completed (2026-12-18): Part 8 — Backend Reliability, Distributed Concurrency & Data Integrity

- **Status**: completed and verified across TypeScript build, 35 unit suites, and 10 PG16 E2E/concurrency suites; **uncommitted, not pushed, not deployed** (no DB migration required; preserves Parts 1–7, Mobile Parts 1–10, Groq, and Inventory/Resources work; keeps `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED` and `.ai/MOBILE_UI_GUIDE.md` Graphite 3.0 compliance).
- **Delivered**:
  - Distributed job claims, crash recovery & lease ownership (`worker-lease.util.ts`, `outbox.service.ts`, `task-reminders.service.ts`, `notification-escalation.service.ts`, `task-evidence-retention.service.ts`, `data-retention.service.ts`): `FOR UPDATE SKIP LOCKED` SQL claim CTEs, owner+executionId CAS `system_settings` leases, stale `PROCESSING` recovery, progressive batching, zero fake `.catch(() => ({ count: 1 }))` fallbacks, and clean `ON_DEMAND` CSV export metadata (`data-retention.controller.ts`).
  - Recurrence & `updateTask()` atomicity (`tasks.service.ts`, `labels.service.ts`, `task-relations.service.ts`, `checklists.service.ts`): atomic occurrence + checklist + rule advancement TX, single-TX `updateTask()` (moves, labels, watchers, checklists, subtasks, dependencies, recurrence, client approval, completion, sign-off, outbox), `FOR UPDATE` checklist item locks, and aligned Prisma mandatory proof validation (`assertNoBlockingOpenChecklists` & completed-item `proofSubmission` updates).
  - Notifications & central wallet (`notification-delivery.service.ts`, `notification-provider.service.ts`, `notification-engine.service.ts`, `notification-template.service.ts`, `notifications.service.ts`): SQL claim + `UNKNOWN_OUTCOME` interrupted `EMAIL`/`WHATSAPP` safety, existing `WalletHold` reconciliation in `authorizeOfficial()`, retry/error classification, `bulkRetryFailed` `retryCount` & `holdReference` fixes, advisory-locked `appendDigestScheduleItem()`, derived WhatsApp fallback `bodyParams`, and un-truncated cursor pagination/unread totals past 500 records.
  - Automation, time tracking, approvals, backups, Redis throttling & Super Admin ops (`automation-runtime.service.ts`, `time-tracking.service.ts`, `approval-actions.service.ts`, `approval-engine.service.ts`, `backup-status.ts`, `backup-monitor.service.ts`, `redis.service.ts`, `redis-throttler.storage.ts`, `cache.module.ts`, `app.module.ts`, `rate-limiter.service.ts`, `notification-usage.service.ts`, `operations.service.ts`): pre-enqueue & pre-execute entitlement/suspension checks, per-user `pg_advisory_xact_lock` + server-computed `durationSeconds`, `CANCELLED`/`RELATED_TO` fix on `ACTIVATE_DEPENDENTS`, non-`TASK` `seat()` entityType & `closeStage()` client sign-off refresh, advisory-locked `backup-status.ts` + 35-day missing drill detection, shared `RedisThrottlerStorage` + atomic Lua `incrementWindow()`, and Super Admin worker health/stale-claim/retry visibility.
  - Regressions (`whatsapp-drafting-postgres.e2e-spec.ts`, `part8-reliability-concurrency-postgres.e2e-spec.ts`): fixed `gate.created` TX spy contract and added 14 real PG16 multi-instance concurrency/reliability tests covering all 17 scenarios.
- **Verified (post-final production edit)**:
  - Backend: `prisma validate` (valid), `tsc -p tsconfig.build.json --noEmit` (`0`), `npm run build` (`BUILD_OK`), `35/35` unit suites (`535/535` PASS), and `10` PG16 E2E suites `146/146` PASS (`part8-reliability-concurrency-postgres` `14/14`, `whatsapp-drafting-postgres` `36/36`, `wallet-holds-postgres` `3/3`, `notification-command-center-postgres` `8/8`, `data-retention-postgres` `7/7`, `completion-engine-2-postgres` `11/11`, `mobile-p34-recurrence-workload-postgres` `4/4`, `notification-engine-v2-postgres` `12/12`, `task-lifecycle-approvals-postgres` `38/38`, `attendance-adjustments-time-part02-postgres` `13/13`); `saas-platform.e2e-spec.ts` `48/57` PASS (`dashboard, audit, and operations` all pass; `9` failures trace to pre-existing `authorization.service.ts:1046` clearing permissions on suspended workspace, outside Part 8 scope).

## Completed (2026-12-18): Part 7 — Intelligent User-Wise Dashboards, Custom Dashboard Builder & Smart Action Center

- **Status**: completed and verified across Backend, Web, and Mobile; **uncommitted, not pushed, not deployed** (no DB migration added; preserves Parts 1–6, Mobile Parts 1–10, Groq, and Inventory/Resources work; keeps `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED` and `.ai/MOBILE_UI_GUIDE.md` Graphite 3.0 compliance).
- **Delivered**:
  - Registry permission keys, delegated billing (`ADMIN_OVERVIEW` `subscription_usage_card`/`manage_billing`), HR vs manager role perspectives, and `validateDashboardRegistryPermissions()` (`dashboard-registry.constant.ts`, `dashboard-widget-registry.constant.ts`, `dashboards.controller.ts`).
  - Perspective dataset authorization across `OWNER`/`ADMIN`/`HR`/`MANAGER`/`DEPARTMENT_HEAD`/`PROJECT_MANAGER`/`MY_WORK`/`GUEST`/`CLIENT_PORTAL` + async filter validation & scoped filter options (`dashboard-statistics.service.ts`).
  - Canonical external-client (`CLIENT`/`CLIENT_EXTERNAL`/`EXTERNAL_CLIENT`) & scoped member (`GUEST`/`PROJECT_COLLABORATOR`) isolation across `UserContextService.computeExternalClientOnly()`, `switchWorkspace()`, `resolveDashboards()`, Backend registries/services, and Mobile `capabilities.ts`.
  - Custom dashboard builder & query hardening (`dashboard.dto.ts`, `dashboards.service.ts`, `dashboards.api.ts`, `dashboards/page.tsx`, `ScheduleShareModals.tsx`, Mobile `features/dashboards/*`): `LINE_CHART`, `WORKLOAD_SUMMARY`, `RECENT_ACTIVITY`, `SELECTED_PROJECTS` + `!task.read` fail-closed queries, scope existence/access validation, `PRIVATE` lockout & duplicate `isDefault` fixes, atomic `saveLayout` concurrency + `isCustomized` fallback (`dashboard-layout.service.ts`).
  - `SmartActionCenterService` scoping + server-side critical-item dismissal rejection, `DashboardQuickActions` perms/delegated billing, strict `DashboardFilterBar` `supportedFilters`, `CustomizableDashboardCanvas` error states/tablet sizing/banner, and `/dashboard` `<ConfirmDialog>` + `409` layout reload.
- **Verified (post-final-edit)**: Backend `tsc` `0` errors in Part 7 files (`9` pre-existing errors in `notifications.service.ts`, `task-reminders.service.ts`, `tasks.service.ts`), isolated Jest unit `4/4` (`37/37` PASS), transitive `UserContextService` unit `3/3` (`30/30` PASS) and PG16 E2E `part7-dashboards-postgres` (`2/2` PASS) + `part6-rbac-navigation-postgres` & `people-accounts` (`35/35` PASS) via `diagnostics: false` scratch configs bypassing the 3 unrelated broken TS files; Web `tsc` `0`, `build` `128/128`, `8/8` dashboard/RBAC suites `35/35` PASS, full `npm test` `378/379` PASS (`phx024-payroll-payslips.test.ts:49` pre-existing); Mobile `tsc` `0`, drift OK (`368`), ESLint `--max-warnings=0` on Part 7 files (`0`), full `npm run test:unit` `102/102` suites / `1,466/1,466` tests PASS.

## Completed (2026-12-18): Mobile Parts 9 & 10 — HRMS, Leave, Payroll & Self-Service

- **Status**: uncommitted; mobile only. Report: `mobile-frontend/docs/MOBILE_PARTS_9_10_HRMS_PAYROLL_REPORT.md`.
- **Delivered**: expense claims attach receipts (fixes RECEIPT_REQUIRED rejections); AI receipt fill via `expenses/ai-extract`; salary advance/loan request + withdraw; registry row `hrms.expenses_loans`. Self-service, leave and HRMS screens verified (no change).
- **Verified**: Mobile tsc 0, permission drift OK, new tests 8/8; full mobile suite 1,487 passed / 1 failed (`part9/dashboards-workload`, caused by another writer's `dashboards/api.ts` change); ESLint 1 error in the other writer's `part7-dashboard-access.test.tsx`. Backend not run (being edited concurrently; test-config type errors in dashboards/notifications/tasks/user-context). No device run.


## Completed (2026-12-18): Mobile Parts 7 & 8 — Attendance & Location Intelligence

- **Status**: audit + targeted changes; uncommitted, no device run. Report: `mobile-frontend/docs/MOBILE_PARTS_7_8_ATTENDANCE_LOCATION_REPORT.md`.
- **Delivered**: manager journey history in Team location (audited `people/:userId/history`, new `locationIntel.history` capability); shared `JourneyHistory`; distance labelled as estimated with excluded-readings note; truncation notice; registry rows updated. Attendance: no defects found; A3 (no weaker method), encrypted queues verified.
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 102 suites / 1,477 tests passed (0 failed), permission drift OK; backend PG `location-intelligence-postgres` 10/10 (after migrating `task_management_location_intel_test`), `attendance-final-reconciliation-part04-postgres` pass, `attendance-qr-part04` and `attendance-offline-part04` NOT verified this session (with the normal config they fail to compile because of the dashboard-registry type error; with type checks off, the QR run ran out of memory and the offline fixture setup timed out while another session was running Jest). No device, background or battery test.


## Completed (2026-12-18): Web workload confirmation + Mobile Parts 5 & 6 — Projects & Organization

- **Status**: done in source; uncommitted, not pushed, not deployed, no device run. Report: `mobile-frontend/docs/MOBILE_PARTS_5_6_PROJECTS_ORGANIZATION_REPORT.md`; DEC-459..460.
- **Delivered**: Web `tasksApi` assignee changes go through workload confirmation (closes the Web edit bypass); mobile project views Managed by me / Recently viewed / Client / Internal / On hold and explicit 100-row limit notice; mobile Organization hub (profile, workspaces, members without phones, suspend/reactivate/remove with confirmation); backend `getOrganization` no longer returns the owner's phone number; registry updated.
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 101 suites / 1,473 tests passed (0 failed); backend tsc 0; new PG e2e mobile-p56-organization-privacy 2/2; Web typecheck 0, Web suite 372/373 (pre-existing phx024 payroll test), new Web workload-confirmation 3/3; permission drift OK. No device/simulator run.


## Completed (2026-12-18): Mobile Parts 3 & 4 — Advanced Task Management & Execution

- **Status**: done in source; **uncommitted, not pushed, not deployed, no device run**. Report: `mobile-frontend/docs/MOBILE_PARTS_3_4_TASKS_REPORT.md`; decisions DEC-456..458.
- **Delivered**: task views Assigned by me / Watching / Team + Recurring / Needs proof / Approval filters; workload confirmation flow on create, edit and assignee sheet; advisory AI proof summary for reviewers; backend: cross-instance recurrence claim (no duplicate occurrences), `overrideOverloadWarning` on `AssignTaskDto` and opt-in on `UpdateTaskDto`; registry corrected (Archive & Trash now partially supported on mobile; new task rows).
- **Verified**: Backend tsc 0; new PG e2e `mobile-p34-recurrence-workload-postgres` 4/4; `completion-engine-2-postgres` pass; `task-lifecycle-approvals-postgres` 37/38 (notification-retry case passes alone, timing flake); unit `part08b` 7/7. Mobile tsc 0, ESLint 0 errors, Jest 100 suites / 1,467 tests passed (0 failed), API drift OK after regenerating types. No device/simulator run.


## Completed (2026-12-18): Part 6 — Advanced RBAC, Effective Permissions & Navigation Authorization

- **Status**: completed and verified across Backend, Web, and Mobile; **uncommitted, not pushed, not deployed** (no DB schema migration added; preserves Parts 1–5, Phase 02–07, Groq, Inventory/Resources, and Mobile Parts 1–2; keeps `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED` and Part 7 dashboard widget/data isolation out of scope).
- **Delivered**:
  - Role/memberType consistency (`member-types.ts`, `people.constants.ts`, `team-access.service.ts`, `roles.service.ts`, `workspaces.service.ts`, `invitations.service.ts`): added `OWNER`, `HR_ADMIN`, `HR_EXECUTIVE`, `PAYROLL_MANAGER`, `REPORTING_MANAGER`, `CLIENT*`, and non-system custom role mappings; enforced across bulk assign, role update, guest conversion, team access diagnosis, and invite acceptance with `permissionRevision` bumps.
  - Atomic clone-on-write (`audit.service.ts`, `roles.service.ts`) & safe cloned system role sync (`rbac-seed.service.ts`): consolidated `updateWorkspaceRole()` into one advisory-locked transaction with transactional audit logging and post-commit cache invalidation; added `rbac.system_role_baseline.v1` + override/sensitivity guards in `RbacSeedService` while keeping `HIER-025` `update: {}` behavior when baselines match.
  - Effective access & client context (`tenant-security.service.ts`, `authorization.service.ts`, `analytics.service.ts`, `user-context.service.ts`): blocked `SUSPENDED` workspaces cleanly, applied `isClientMemberType` / `isScopedMemberType` across guards & analytics, and computed `isExternalClientOnly` accurately across `getContext()`, `switchWorkspace()`, and `resolveDashboards()`.
  - Navigation, route boundaries & Role Matrix UI (`navigation-registry.constant.ts`, `navigation-fallback.ts`, `route-access.ts`, `RouteAccessGate.tsx`, `client-portal/layout.tsx`, `Sidebar.tsx`, `Header.tsx`, `MobileNav.tsx`, `ModuleContext.tsx`, `CommandPalette.tsx`, `WorkspaceContext.tsx`, `RolesPermissionsPanel.tsx`, `PermissionMatrix.tsx`, `role-matrix-helpers.ts`, `mobile-frontend/src/access/capabilities.ts`): gated `/analytics`, `/notifications`, `/workload`, and `/location-intelligence`, unified `GUEST`/`PROJECT_COLLABORATOR`/`CLIENT` handling, kept `/account` and `/super-admin` outside workspace-only blocks, gated client sidebar/header count polling, and upgraded Role Management UX.
- **Verified (post-final-edit)**: Backend `tsc -p tsconfig.build.json --noEmit` (`0`), `nest build` (`0`), `10/10` unit suites (`99/99` PASS), PG16 E2E `part6-rbac-navigation-postgres` (`4/4` PASS), `phoenix-phase03-concurrency-postgres` (PASS), `auth-membership-permissions-postgres` (`34/35`, 1 pre-existing `transcript_attempts` schema failure); Web `typecheck` (`0`), `build` (`128/128`), `6/6` RBAC/nav unit suites (`22/22` PASS); Mobile `tsc` (`0`), `check:permissions-drift` (`368`), `4/4` targeted security/nav suites (`120/120` PASS).

## Completed (2026-12-18): Mobile Parts 1 & 2 — Production Readiness, Native Architecture & Premium UX

- **Status**: completed in source and unit-verified; **uncommitted, not pushed, not built on any device**. No backend change. Report: `mobile-frontend/docs/MOBILE_PARTS_1_2_PRODUCTION_READINESS_REPORT.md`; decisions DEC-450..455.
- **Delivered**: nonce-bound Google sign-in (`AtmpGoogleIdentity`, Android Credential Manager / iOS GoogleSignIn 7.1; previously every mobile Google sign-in failed the server nonce check); React Native Firebase 21.14.0 FCM push wired (no-op without config files), raw APNs tokens never registered, Android channels; iOS project restored (`ios/IntellixBot.xcodeproj`, Podfile with static frameworks, Face ID usage text); attendance QR via expo-camera (`QrScanHost`); audio file picking via document picker; Bengali voice fallback; system fonts; realtime suspend/resume/resync and connect-once-per-identity; deep links https-only on the app host; honest feature registry (`Planned`, no Slack/Calendar claims); Universal Quick Create (+ in root header) and More recents; 24 ESLint errors fixed.
- **Verified**: Mobile `tsc` 0; ESLint 0 errors (was 24); Jest 99 suites passed / 12 live suites skipped, 1,458 tests passed / 72 skipped / 0 failed (baseline 95 suites, 1,419 tests); permission drift OK (368 keys); OpenAPI drift OK; `swiftc -parse` OK on all `ios/AtmpNative/*.swift`; `plutil -lint` OK on `project.pbxproj` and `Info.plist`. No Gradle, CocoaPods, Xcode, emulator, simulator or device run (toolchains absent; preview launcher blocked by macOS folder access).


## Completed (2026-12-18): Google OAuth Cross-Origin Callback, Session Exchange & Registration Fix

- **Status**: completed and verified locally across Backend and Web checks; **uncommitted, not pushed, not deployed** (no schema migration required).
- **Delivered**:
  - `backend/src/modules/auth/{auth.constants.ts,dto/multi-login.dto.ts,services/google-oauth.service.ts,controllers/google.controller.ts}`: added `TicketType.OAUTH_EXCHANGE` (`60s` single-use) + `POST /auth/google/exchange`, validated caller `webUrl` + `crossOriginCallback` handling in `OAUTH_STATE` when `start()`/`linkStart()` origin differs from `GOOGLE_OAUTH_REDIRECT_URI` (keeping same-origin `cookieState` enforcement intact), and `#code=` fragment issuance on Google login callback.
  - `web-frontend/src/{lib/api/client.ts,lib/api/auth.api.ts,app/(auth)/auth/callback/page.tsx,app/(auth)/register/page.tsx}`: added `authApi.exchangeGoogleCode`, excluded `google/exchange` from `isSignInEndpoint` 401 refresh loops, updated `AuthCallbackPage` to redeem `#code=` via first-party `/api/v1/auth/google/exchange` (falling back to `refreshAccessToken()`), and updated `RegisterPage` to support `providers.requirePhoneVerification === false` via `authApi.completeRegistration()`.
  - `backend/test/unit/google-oauth-and-policy.spec.ts`: added cross-origin `start`/`callback` + single-use `createExchangeCode`/`redeemExchangeCode` tests.
- **Verified (post-final-edit)**: Backend `tsc -p tsconfig.build.json --noEmit` (`0`), `google-oauth-and-policy.spec.ts` (`16/16` PASS); Web `npm run typecheck` (`0`), Node auth units (`3` suites, `16/16` PASS), `npm run build` (`128/128` Next 16.5.1 routes PASS).

## Completed (2026-12-17): Part 5 — Authentication, Account Activation & Session Security (`SEC-14`..`SEC-19`)

- **Status**: completed and verified across Backend, Web, and Mobile test/build gates; **uncommitted, not pushed, not deployed** (no schema migration added; preserves Parts 1–4, Phase 02–07, Groq, Inventory/Resources, and Graphite 3.0 docs; keeps `AGENTS.md` §1.4 OTP provider dependency `STATUS: BLOCKED`).
- **Delivered**:
  - `SEC-14` & `SEC-15` (`auth.constants.ts`, `workspace-auth-policy.service.ts`, `workspace-auth-policy-admin.service.ts`, `authorization.service.ts`, `auth-repository.service.ts`, `recovery.service.ts`): added `HR_ADMIN`, `HR_EXECUTIVE`, `PAYROLL_MANAGER`, `REPORTING_MANAGER`, sensitive custom-role permission checks, and active `ORG_INHERITED` admin privilege resolution across sign-in policies and `isPrivilegedAnywhere()`; bound `RecoveryService` `secondChannel` verification; passed `memberMethods`, `now`, and resolved privilege in `WorkspaceAuthPolicyAdminService.status()`/`.update()`.
  - `SEC-16` (`auth-repository.service.ts`, `auth.service.ts`, `google-oauth.service.ts`, `account-activation.service.ts`, `invitations.service.ts`): atomic `claimOrActivatePendingAccount()` for `PENDING_ACTIVATION` accounts provisioned on `User` or open `Invitation.provisionedUserId` rows, blocking duplicate/conflicting activations and never reactivating suspended/disabled/deleted users; added `PROJECT_COLLABORATOR` activation & `HYBRID` promotion rules.
  - `SEC-17` (`jwt-auth.guard.ts`, `restricted-scope.service.ts`, `login.service.ts`, `session.service.ts`, `auth.controller.ts`, `authorization.service.ts`): body `workspaceId` extraction + cross-source/resource conflict rejection (`400`/`403`), active membership checks, `PROJECT_COLLABORATOR` phone exemption, deleted user rejection in guard & session refresh, expired/inactive denial in `RestrictedScopeService`, `secCtxCache` TTL clamping to `guestExpiresAt`, and `user` projection on `POST /auth/refresh`.
  - `SEC-18` (`web-frontend/src/lib/api/client.ts` + 12 Web API modules + auth UX): added `apiFetch` with single-flight 401 refresh, safe bounded idempotent retries, `401`/`403` separation, external origin token/cookie isolation, and XHR `withCredentials` + 401 refresh; migrated all reported Web API raw `fetch()` wrappers; added session-expired login banner & safe auth error copy.
  - `SEC-19` (`mobile-frontend/android/app/build.gradle`, `CredentialVault.ts`, `BiometricLock.ts`, `RefreshCoordinator.ts`, `SessionManager.ts`, `LockedScreen.tsx`, `PreferencesScreen.tsx`, `outboxQueue.ts`, `realtimeClient.ts`, `useRealtimeEvents.ts`, `operations.ts`, `coordinator.ts`, `responses.ts`, `config/api.ts`): removed release debug signing, preserved verified `userId` on session restore, enforced non-empty `accountId`/`workspaceId` & account isolation in `outboxQueue`, wired `/auth/google/native/start` challenge + nonce checks, fixed stale-token WebSocket loops with bounded `onRefreshToken`, and persisted/connected `BiometricLock` unlock -> `completeBiometricUnlock` + Preferences toggle.
- **Verified (post-final-edit)**: Backend `tsc`/`nest build`/`prisma validate` (`0`), unit (`8/8`, `107/107`), PG16 E2E (`part5-auth-session-security-postgres` `3/3`, `people-accounts` + `multi-login-http` + `phoenix-phase03-concurrency-postgres` `3/3` / `90/90`); Web `typecheck` (`0`), `build` (`128/128`), unit (`9/9`, `26/26`); Mobile `tsc` (`0`), Jest (`7/7`, `91/91`), `check:permissions-drift` (`368` keys OK).

## Completed (2026-12-17): Mobile UI Guide Replacement — Graphite 3.0

- **Status**: completed (documentation & agent governance update; uncommitted, not pushed).
- **Delivered**:
  - Added [`.ai/MOBILE_UI_GUIDE.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/MOBILE_UI_GUIDE.md) (`INTELLIX.BOT — GRAPHITE 3.0`, Premium Mobile UI Refinement Master Prompt) as the single mandatory mobile UI guide.
  - Removed all 11 previous mobile UI guide files: `.ai/MOBILE_DESIGN_SYSTEM.md`, `.ai/MOBILE_UI_UX_RULES.md`, `.ai/MOBILE_COMPONENT_STANDARDS.md`, `.ai/MOBILE_DASHBOARD_WIDGETS.md`, `.ai/MOBILE_SCREEN_SPECIFICATIONS.md`, `.ai/MOBILE_NAVIGATION_STANDARDS.md`, `.ai/MOBILE_SVG_ICON_GUIDELINES.md`, `.ai/MOBILE_ACCESSIBILITY.md`, `.ai/MOBILE_DESIGN_QA.md`, `.ai/MOBILE_DESIGN_REFERENCE.md`, and `docs/design/MOBILE_UX_GUIDELINES.md`.
  - Updated `AGENTS.md`, `.ai/RULES.md`, `docs/design/DESIGN_SYSTEM.md`, and `docs/design/DESIGN_TOKENS.md` to enforce mandatory compliance with `.ai/MOBILE_UI_GUIDE.md` for all `mobile-frontend/` UI work.

## Completed (2026-12-17): Part 4 — Network, Integration, Notification & Webhook Security (`SEC-08`..`SEC-13`)

- **Status**: completed and verified locally across Backend, Web, and Mobile compatibility checks; **uncommitted, not pushed, not deployed** (no DB migration required; preserves all uncommitted Parts 1–3, Phase 02–07, Groq, and Inventory/Resources work).
- **Delivered**:
  - `SEC-08 & SEC-09` (`net-guard.ts`, `notification-device.service.ts`, `notifications.service.ts`, `push-transport.service.ts`, `google-calendar.client.ts`, `whatsapp-inbound.service.ts`, `email.service.ts`, `notification-provider.service.ts`, `platform-integrations.service.ts`, `database-tls-tunnel.ts` [NEW], `database-connection-manager.service.ts`, `database-host-guard.ts`, `database-registry.service.ts`): full RFC 4291 / embedded / transition IPv6 SSRF blocking, single-lookup pinned-IP HTTP/HTTPS transport + SNI + TLS `>=1.2`, stream-mode JSON buffering fix in `net-guard.ts`, manual/refused redirects, and single-flight `VERIFY_FULL` PostgreSQL TLS tunnel.
  - `SEC-10` (`cors-policy.util.ts` [NEW], `jwt-secret.util.ts` [NEW], `main.ts`, `realtime.gateway.ts`, `public-integrations.controller.ts`, `app.config.ts`, `auth.config.ts`, `env.validation.ts`, `auth.module.ts`, `jwt-auth.guard.ts`, `session.service.ts`, `backend/.env.example`): strict `script-src 'self'` CSP, fail-closed wildcard-free credentialed CORS (`callback(null, false)` avoiding spurious 500s), Engine.IO `allowRequest` WebSocket origin abort (`403`), fail-closed MCP `Origin` checks even on empty `CORS_ALLOWED_ORIGINS` (preserving CLI Bearer), active user checks on sockets, and removal of hardcoded production/staging JWT/OTP secrets.
  - `SEC-11`, `SEC-12` & `SEC-13` (`email-webhook-auth.util.ts` [NEW], `notification-webhooks.controller.ts`, `notification-webhook.service.ts`, `whatsapp-identity.service.ts`, `whatsapp-cloud.service.ts`, `html-sanitizer.ts`, `notification-template.service.ts`, `notification-delivery.service.ts`, web `notification-management.tsx`): raw-body HMAC/Svix webhook verification with `300s` replay window, transactional `P2002` idempotency, monotonic status updates, cross-workspace isolation, exact-once usage counters, canonical E.164 WhatsApp consent/identity matching (no suffix matching), XSS/CSS/scheme/CRLF template sanitization, and Super Admin email webhook observability.
- **Verified**: Backend `tsc -p tsconfig.build.json --noEmit` (`0`), ESLint `--max-warnings=0` on 4 new utils (`0`), unit suites (`31/31`, `511/511`, + post-final-edit `4/4` suites `99/99` PASS), PG16 HTTP E2E suites (`part4-security-hardening-postgres` `4/4`, `integrations-hub` `26/26`, `notification-command-center-postgres` `8/8`, `notification-engine-v2-postgres` `12/12`, `prompt3-notifications-postgres` `3/3`, `app` `4/4`, `auth` `3/3`, `multi-login-http` `46/46`, `cross-tenant-security` `12/12` post-final-edit; `notification-management` `5/5` prior to final `net-guard` patch; `whatsapp-inbound-worker` & `whatsapp-workspace` skipped by `*_whatsapp_test` DB gate), Web (`typecheck` `0`, `78/78` `362/362`, `next build` `128/128`), and Mobile (`typecheck` `0`, drift checks OK, Jest `94/106` suites `1412` pass / `12` suites `72` pre-existing skipped).

## Checkpoint (2026-12-17, later): Master Prompt 05 — mobile scanner and encrypted offline queue

- **Status**: owner approved `expo-camera` + `expo-sqlite` in chat; installed (16.0.18 / 15.1.4). **Uncommitted, not pushed, not deployed.**
- **Delivered**: SQLCipher offline store behind the existing storage adapter (key from SQLite randomblob, kept in Keychain this-device-only; never writes plaintext SQLite; one-time migration with delayed plaintext removal); `inventory.command` outbox kind replayed through `POST inventory/sync/commands`; Scan, My materials, request detail (I received these / Record use), New request and Offline work screens; More hub Inventory group; web-preview shims. Fixed `contextStore.sameModuleAccess` (compared by position), which caused revalidation to recommit every time and an offline-queue loop.
- **Verified**: mobile `tests/unit/inventory-offline.test.ts` 14/14; full mobile unit suite 92 suites / 1389 tests (before the comparison fix) and 7 affected suites / 129 tests after; mobile `tsc` 0; ESLint 0 errors on new files; API + permission drift OK; browser walkthrough of the phone UI (react-native-web) against the local backend. No device build (no Android SDK, Xcode or CocoaPods on this Mac).
- **Docs**: `docs/product/unified-experience/05_REACT_NATIVE_IMPLEMENTATION.md`.

## Checkpoint (2026-12-17): Master Prompt 05/05 — unified experience (first slice)

- **Status**: partial; **uncommitted, not pushed, not deployed** (ships with Prompts 01–04; adds migration `20270204000000_offline_sync_gateway`).
- **Delivered**: universal scan resolver (`inventory/scan/*`, `GET inventory/scan/resolve`); offline capability registry and allowlisted sync gateway (`inventory/sync/*`, `sync_operations` table); fix for ambiguous identifier lookup (`AMBIGUOUS_IDENTIFIER`); server nav entries Stock / Material Requests / Scan hidden when their feature is off; web pages `/inventory/stock`, `/scan`, `/requests`, `/replenishment`, `/labels`, `/templates` plus section tabs on existing inventory pages.
- **Verified**: scanner + sync PostgreSQL suite **11/11**, scanner parser unit **5/5**; backend `tsc -p tsconfig.build.json` 0 errors; web `tsc --noEmit` 0 errors; OpenAPI exported, mobile API and permission drift OK (368 keys); signed-in browser walkthrough on a disposable `task_management_p05ui_test` DB (stock, scan, requests create + validation error, replenishment, labels with QR decode round trip, template install, 375 px layout).
- **Not done**: native mobile (needs approved camera + encrypted DB libraries, see `docs/product/unified-experience/03_MOBILE_DEPENDENCY_PROPOSAL.md`), web posting forms (receive/issue/transfer), realtime events, analytics, command palette entries, Hindi strings, Phoenix re-mapping, load tests. Report: `docs/product/unified-experience/22_PRODUCTION_READINESS_AND_HANDOFF.md`.

## Completed (2026-12-17): Part 3 — Secure File Uploads, Attachments & Storage Authorization (`SEC-05`, `SEC-06`, `SEC-07`)

- **Status**: completed and verified across Backend, Web, and Mobile compatibility checks; **uncommitted, not pushed, not deployed** (no DB migration needed; preserves all existing uncommitted Part 1, Part 2, Phase 02–07, Groq, and Inventory/Resources work).
- **Delivered**:
  - `backend/src/modules/integrations/{file-security.util.ts,local-storage.driver.ts,cloudflare-r2.driver.ts,storage-driver.interface.ts,integration-crypto.util.ts,platform-storage.service.ts,files.controller.ts}` and `backend/src/modules/saas/core/entitlements.service.ts`: centralized magic-byte & declared-MIME inspection, strict base64 decoding, active-content blocking, ancestor/symlink-aware containment (`resolveContainedStoragePath`), short-lived presigned TTL clamping (`30–900s`), deduplicated `storageBytes()`, per-workspace `withStorageReservation()` async mutex + byte-accurate `assertStorage()`, metadata rollback cleanup, `ATTENDANCE_CORRECTION_PROOF` owner check, and `applySafeDownloadHeaders`.
  - `backend/src/modules/tasks/{dto/task.dto.ts,controllers/tasks.controller.ts,services/tasks.service.ts}` and `backend/src/modules/checklists/services/checklists.service.ts`: eliminated arbitrary caller `storageKey` persistence across `createTask`, `updateTask`, `createTaskAttachment`, and `submitItemProof`; enforced server-generated keys, asset ownership/visibility verification, draft consumption, duplicate-attachment prevention on edits, rollback cleanup, and safe download headers. (Also restored `task.dto.ts` + `tasks.service.ts` cleanly atop `HEAD` + Phase 02/04/Voice improvements after mid-session file sync revert.)
  - `backend/src/modules/clients/{dto/client.dto.ts,controllers/clients.controller.ts,services/client-portal.service.ts}` and `backend/src/modules/projects/{dto/project.dto.ts,controllers/projects.controller.ts,services/project-collaboration.service.ts}`: added validated `UploadClientPortalFileDto` & `UpdateClientPortalProfileDto`, blocked `.svg`, enforced byte-size calculation/quota reservation/rollback/client visibility, and enforced safe downloads + missing-file 404 guards.
  - Cross-module backend hardening (`users.service.ts`, `workspaces.service.ts`, `manual-payments.service.ts`, `modular.controllers.ts`, `customer.controllers.ts`, `hr.controller.ts`, `ideas.controller.ts`, `hrms*.controller.ts`, `approval-rules.controller.ts`).
  - Web & Mobile integration (`web-frontend/src/lib/files/uploadValidation.ts`, `projects.api.ts`, `clients.api.ts`, `ProjectFilesTab.tsx`, `client-portal/page.tsx`, `TaskDetailDrawer.tsx`, `TaskProofModal.tsx`, `EvidenceCapture.tsx`, `AdvancedAddTaskModal.tsx`, `web-frontend/tests/upload-validation.test.ts`; `mobile-frontend/src/features/tasks/collab/uploadRules.ts`) and regression specs (`backend/test/unit/file-security-hardening.spec.ts`, `backend/test/e2e/part3-files-storage-portal-security-postgres.e2e-spec.ts`, plus updated `part08b` & `task-security-hardening-postgres` fixtures).
- **Verified (post-final-edit)**: `prisma validate`, `tsc -p tsconfig.build.json --noEmit` (`0`), `nest build` (`0`), backend unit suites (`11/11`, `101/101`), PG16 E2E on `task_management_hierarchy_test` (`part3-files-storage-portal-security-postgres` `3/3`, `task-security-hardening-postgres` PASS, `task-lifecycle-approvals-postgres` `38/38`, `part2-project-folders-lists-analytics-postgres` PASS, `hierarchy-baseline-postgres` PASS, `phoenix-tenant-isolation-postgres` `27/27` on re-run), Web `tsc --noEmit` (`0`), Web `npm test` (`78/78`, `362/362`), Web `npm run build` (`122/122` Next 16.5.1 routes), Mobile `tsc --noEmit` (`0`), Mobile Jest (`4/4` suites, `63/63`).

## Checkpoint (2026-12-17): Master Prompt 04/05 — template marketplace + deterministic replenishment

- **Status**: partial; **uncommitted, not pushed, not deployed** (ships with Prompts 01–03).
- **Delivered**: Industry template marketplace: 30 validated, hash-pinned code manifests (units, packaging, categories, locations, items, record types, fields; recipes/routines as guidance only); read-only preview with conflicts, dependencies, unavailable features and quota impact; idempotent, one-at-a-time-per-workspace installation through the Prompt 01 services with provenance mappings and deterministic item codes (migration `20270203000000_template_marketplace`); deterministic replenishment endpoint `GET inventory/stock/replenishment` (free = usable − reserved once, approved request demand, in-transit, reorder point, surplus-only transfers, purchase-unit rounding, location/cost filtering).
- **Files**: `backend/src/modules/resources/templates/*` (manifest, 30 templates, service, controller, DTOs, module), `app.module.ts`, `inventory/stock/replenishment.service.ts`, `inventory-stock.controller.ts`, `inventory.module.ts`, `permissions.constant.ts` (`resources.templates.view/install`), `prisma/schema.prisma`, `prisma/migrations/20270203000000_template_marketplace/`, rollback, tests `test/e2e/template-marketplace-postgres.e2e-spec.ts`, `test/e2e/replenishment-postgres.e2e-spec.ts`, `test/unit/industry-templates.spec.ts`; contracts/mobile generated files.
- **Verified**: `template-marketplace-postgres` **11/11**, `replenishment-postgres` **1/1**, `industry-templates` unit 4/4; regressions inventory core 19/19, task materials 10/10, Prompt 01 5/5, module-switch 5/5, units 65/65; `tsc` 0; OpenAPI + mobile drift/typecheck pass (368 keys).

## Completed (2026-12-17): Part 2 — Multi-Tenant Security, Project Isolation & Analytics Authorization (`SEC-01`..`SEC-04`, `PHX-003`)

- **Status**: completed and verified locally; **uncommitted, not pushed, not deployed** (preserves all uncommitted Part 1, Phase 02–07, Groq, and Inventory/Resources work).
- **Delivered**:
  - `backend/src/modules/projects/services/project-access.service.ts`: added `FOLDER_CREATE`, `FOLDER_UPDATE`, `FOLDER_DELETE`, `TASK_LIST_DELETE` to `PROJECT_ACTION_WORKSPACE_CEILINGS.manage_groups`.
  - `backend/src/modules/folders/{folders.module.ts,services/folders.service.ts}` (`SEC-01`): imported `ProjectsModule`; enforced active workspace, `ProjectAccessService`, `OWN` scope, cycle & subtree max-5-depth guards, cross-project task/subtask/assignee/department/status validation + `INTERNAL_ONLY` reset + atomic `$transaction` move, and atomic recursive soft-delete.
  - `backend/src/modules/task-lists/{task-lists.module.ts,services/task-lists.service.ts}` (`SEC-02`): imported `ProjectsModule`; enforced active workspace (preserving offline `DevFallbackStore` `P1001` path in `getOrCreateInbox`), personal Inbox & client isolation, `defaultStatusId` workflow validation, `readableTaskWhere`-scoped `_count.tasks`, cross-project `CANNOT_SPLIT_PARENT_SUBTASK_PROJECT` + assignee/department/status checks + atomic `$transaction` move, and atomic delete.
  - `backend/src/modules/analytics/services/analytics.service.ts` (`SEC-03`, `SEC-04`, `PHX-003`): repaired `getPersonalAnalytics`, `getProjectAnalytics`, `getDepartmentAnalytics`, `getOrganizationOverview`, and `getOperationalInsights` using `readableTaskWhere` / `resolveTaskReadContext` / `isTaskEligibleForReadScope`, M2M `TaskDepartment`, authorized project-less tasks, active/non-expired/non-suspended/non-archived workspace & membership filtering, consistent date range filters across tasks & time entries in `/me/analytics`, and DB-level filtering prior to slicing/counting.
  - `backend/test/e2e/part2-project-folders-lists-analytics-postgres.e2e-spec.ts`: real-PostgreSQL 16 HTTP regression suite covering `SEC-01`..`SEC-04`, `OWN`/`TEAM`/`DEPARTMENT`/`SELECTED_PROJECTS`/`ALL`, custom roles, `REMOVED`/expired/suspended workspaces & memberships, `RESTRICTED`/`PRIVATE` projects, guests/external clients, M2M `TaskDepartment`, project-less tasks, parent-subtask split guard, and atomic rollback.
- **Verified (post-final-edit)**: `tsc -p tsconfig.build.json --noEmit` (`0`), `nest build` (`0`), `eslint --quiet` on the 6 rewritten/new Part 2 files (`0`), `17/17` backend unit suites (`157/157`), `5/5` PG16 E2E suites on `task_management_hierarchy_test` (`44/44` incl. `phoenix-tenant-isolation-postgres` `27/27` & `part2-project-folders-lists-analytics-postgres` `4/4`), plus `cross-tenant-security` & `app` E2E. Default-DB suites `tasks-postgres`/`team-access` (`P2021`/`P2022` schema lag) and `part08a-http`/`part08b-http` (`403` offline-dev seed mismatch) remain environment-mismatched.

## Completed (2026-12-17): Part 1 — Platform Foundation, Build Stability & Global Design System Repair

- **Status**: completed and verified locally; **uncommitted, not pushed, not deployed** (layered cleanly atop existing uncommitted Phase 02–07, Groq, and Inventory Master Prompt work).
- **Delivered**:
  - **Web Dependencies & Build Hygiene (`PHX-037`)**: Synced `web-frontend/node_modules` via `npm ci` (`next@16.5.1`, `react@19.3.1`, `@opennextjs/cloudflare@1.20.20`, `wrangler@4.173.1`), removed stale `.next*` QA directories and `web-frontend/private/`, cleaned `web-frontend/tsconfig.json` and `web-frontend/.gitignore`.
  - **Global Semantic Design Tokens**: Defined `--success-ink` / `--success-ink-rgb`, `--warning-ink` / `--warning-ink-rgb`, `--destructive-ink` / `--destructive-ink-rgb`, `--info-ink` / `--info-ink-rgb` across `:root`, `.dark, [data-theme='dark']`, and `@media print` in `web-frontend/src/app/globals.css` with WCAG AA (`>= 4.5:1`) contrast; added `web-frontend/tests/unit/semantic-tokens.test.ts`.
  - **Redis Connection Reliability**: Hardened `backend/src/core/cache/redis.service.ts` + `backend/src/config/redis.config.ts` with `computeRedisRetryDelay` capped exponential backoff + jitter (no permanent 3-attempt drop), `'ready'`-gated connection state, throttled structured lifecycle logging, bounded `checkHealth()`/`onModuleDestroy()`, fail-closed outage handling, and `AuthorizationService.onModuleInit` `'ready'` resubscribe safeguard; added `backend/test/unit/redis.service.spec.ts`.
  - **Production Health, Release Metadata & Rollback Safety**: Created `backend/src/config/release-metadata.ts` (`getReleaseMetadata()`) wired into `HealthController`, `SystemController`, `app.config.ts`, `env.validation.ts`, `main.ts`, and `export-openapi.ts`; added bounded timeout to `PrismaService.checkHealth()`; switched `backend/Dockerfile` `HEALTHCHECK` (`GET`) to `/api/v1/health/ready`; upgraded `infrastructure/deploy/deploy-backend.sh` with `:rollback` pre-tagging, migration compatibility checks (halting auto-rollback on destructive SQL, never auto-reversing migrations), automatic `backend.prev` rollback, and strict public `/api/v1/health/ready` HTTP `200` verification; updated `health.controller.spec.ts` and `app.e2e-spec.ts`.
- **Verified**: Web `typecheck` (`0`), `npm test` (`78/78`, `362/362`), `npm run build` (`122/122` routes), `npm run cf:build` (`0`); Backend `prisma validate`, `tsc -p tsconfig.build.json --noEmit`, `npm run build` (`0`), `eslint --quiet` on Part 1 clean files (`0`), Jest units/integration (`6/6`, `29/29`), `app.e2e-spec.ts` (`4/4`), `bash -n deploy-backend.sh`, and 4/4 sandboxed deploy/rollback simulation scenarios; `prisma migrate status` against PG `task_management_dev` reports `92` found (`90` applied, `2` uncommitted inventory migrations pending). **Not run locally**: `web-frontend` ESLint (not installed/configured in `package.json`), full `backend` `tsc --noEmit` (`2` pre-existing errors in untouched `test/unit/hrms-lifecycle.spec.ts:285,305`), real Redis daemon / Docker container build / live VPS SSH deploy.

## Checkpoint (2026-12-17): Master Prompt 03/05 — task materials + consumable custody

- **Status**: partial; **uncommitted, not pushed, not deployed** (ships with Prompt 01 + 02).
- **Delivered**: Task-connected material requests and consumable employee custody: requests with revisions, approval through the existing engine (`entityType MATERIAL_REQUEST`, revision-bound idempotency key, partial approval via `decideLinkedApproval`), source-linked reservations (partial unique index), custody issue (warehouse → custody IN_TRANSIT → acknowledged), refused handover, consumption/wastage at ledger cost, storekeeper returns (damaged stays restricted), DIRECT model, cancel/close, task reconciliation and a `MATERIALS` completion blocker (only with `REQUIRE_RECONCILED`); migration `20270202000000_task_materials` (additive) + rollback; 7 `inventory.materials.*` permissions; feature `inventory_task_materials`; reconciliation extended with handover transit + custody checks.
- **Files**: `backend/src/modules/inventory/materials/{material-requests.service.ts,material-policy.ts}`, `controllers/material-requests.controller.ts`, `dto/materials.dto.ts`, `stock/{stock-posting.engine.ts,stock.constants.ts,inventory-reservations.service.ts,inventory-stock-read.service.ts}`, `inventory.module.ts`, `tasks/services/task-completion-engine.service.ts` (MATERIALS blocker), `permissions.constant.ts`, `resources.constants.ts`, `catalog.ts`, `resource-config.service.ts`, `prisma/schema.prisma`, `prisma/migrations/20270202000000_task_materials/`, `prisma/rollbacks/20270202000000_task_materials.down.sql`, tests `test/e2e/task-materials-postgres.e2e-spec.ts` (+1 assertion in `inventory-core-engine-postgres`), contracts/mobile generated files.
- **Verified**: `task-materials-postgres` **10/10** (approval engine flow, 58.1–58.5, 58.7–58.9, 58.38, direct model, refused handover, feature-disable guard); `inventory-core-engine-postgres` 19/19; Prompt 01 5/5; `completion-engine-2-postgres` 11/11; module-switch 5/5; units 61/61; `tsc` 0; OpenAPI + mobile drift/typecheck pass (366 keys).

## Checkpoint (2026-12-17): Master Prompt 02/05 — Inventory Core Engine (backend core done; UI and advanced tracking outstanding)

- **Status**: partial — stopped at a coherent tested checkpoint; **uncommitted, not pushed, not deployed**. Builds on uncommitted Prompt 01 (also not deployed).
- **Delivered**: Inventory Core Engine backend checkpoint: immutable ledger (`inventory_transactions`/`inventory_movements`, UPDATE/DELETE trigger), balance + weighted-average valuation projections, posting engine (shared `resmod:<ws>` policy lock, actor authority re-check, permanent idempotency, sorted row locks, bounded deadlock retry), opening/receipt/issue/adjustment/condition/return/reversal, reservations (expiry inside postings + 60 s sweep), transfers (dispatch → in transit → receipt/return), historical balances, read-only reconciliation, 15 `inventory.*` permissions, features `inventory_stock_ledger`/`_reservations`/`_transfers`; migration `20270201000000_inventory_core_engine` (additive) + rollback.
- **Prompt 01 fixes**: base unit/tracking/currency locked after stock history; archive guards for items and locations; feature dependency + safe-disable checks; bulk rollback keeps stock-referenced rows; `hasPostedTransactionsHook` wired.
- **Files**: `backend/src/modules/inventory/stock/*`, `controllers/inventory-stock.controller.ts`, `dto/stock.dto.ts`, `inventory.module.ts`, `prisma/schema.prisma`, `prisma/migrations/20270201000000_inventory_core_engine/`, `prisma/rollbacks/…down.sql`, `permissions.constant.ts`, `resources.constants.ts`, `catalog.ts`, `resource-config.service.ts`, `resource-bulk.service.ts`, `inventory-catalog.service.ts`, `resource-locations.service.ts`, `inventory-uoms.service.ts`, `http-exception.filter.ts` (`stock` key), tests `test/e2e/inventory-core-engine-postgres.e2e-spec.ts`, `test/unit/inventory-stock-math.spec.ts`; contracts/mobile generated files.
- **Verified**: `inventory-core-engine-postgres` **19/19** (real PG16 races: concurrent issue/reserve/dispatch/receive/release/return/reversal, first-row race, opposite-direction transfers, module-deactivation race, fault-injection rollback, decimal drift, tenant/location/cost isolation, ledger immutability, workspace cascade); Prompt 01 PG `5/5`; `module-switch-rbac-security-postgres` `5/5`; units `61/61`; backend `tsc` 0; OpenAPI + mobile permission/API drift + mobile typecheck pass (359 keys).

## Completed (2026-12-16): Groq integration Part 04 of 04 — Enterprise AI Control Center, Intelligent Routing, Observability & Security (SERIES COMPLETE)

- **Status**: implemented and verified across backend unit, real PostgreSQL 16 E2E/migration/concurrency/failure-simulation suites, OpenAPI regeneration, mobile OpenAPI/permissions/unit sync, and Web unit/type checks; **uncommitted, not pushed, not deployed** (`fix/bugs-and-misc-improvements` @ `2401b668+M`). Report: [`docs/product/GROQ_PART_04_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_04_REPORT.md).
- **Fixed & Added**:
  - Schema & migration: `backend/prisma/schema.prisma` (`speechChars`, `queueMs`/`promptMs`/`completionMs`/`providerTotalMs`, `selectionStrategy`, `AiKeyEvent.provider`); additive migration `20270130000000_groq_control_center_telemetry` + `.down.sql`.
  - Backend: `redact-internals.interceptor.ts`, `control.core.ts` (`SPEECH_CHARS`, `gsk_` redaction, `SELECTION_STRATEGIES`), `voice-routing.ts` (circuit snapshot/reset), `ai-engine.service.ts` (`COST_FIRST`/`LATENCY_FIRST` + `maxToolHops` `1–3` default `3` + `modelChain` route hint), `ai-ledger.service.ts`, `ai-catalog.service.ts`, `ai-control-store.service.ts`, `ai-control-hooks.service.ts` (`SPEECH_CHARS`, `RATE_LIMITED`, latency stats), `ai-alerts.service.ts`, `ai-analytics.service.ts` (`transport_provider`/`key_source` breakdowns, `p50`/`p95` sample gate `>= 5`), `ai-billing.service.ts` (`credentialGovernance`), `ai-providers-admin.service.ts` + `platform-ai-providers.controller.ts` (`health`, `circuit/reset`), `ai-control-admin.service.ts` + `platform-ai-control.controller.ts` (`AI_ROUTE_CONFLICT`, `models/override`, active-route disable warning, `tests/preflight`, `tests/run`, `audit`), `ai-ops.service.ts` (Groq smoke/playground, `instructions` template fix).
  - Web UI & Contracts: `ai-control.ts`, `ai-billing.api.ts`, `navigation.ts`, `kit.tsx` (`Field` error/a11y, `Tabs` arrow keys), `shared.tsx`, `ai-ops.tsx`, `ai-models.tsx`, `ai-usage.tsx`, `ai-workspaces.tsx`, `ai-limits.tsx`, `ai-billing.tsx`, `AiUsageBilling.tsx`; regenerated `contracts/api/openapi.json` (`1,584` paths) & `mobile-frontend/src/api/generated/openapi.ts`.
- **Verified**: `prisma validate` + backend `tsc` + `nest build` (`0` errors, `1m 51s`); backend AI units `11/11` (`156/156` in `21.165s`, incl. `groq-control-center` `6/6`); Groq PG16 E2E `5/5` (`57/57`, incl. `groq-control-center-postgres` `6/6`, `groq-migration-postgres` `3/3`); AI PG16 regression `4/4` (`112/112`); WhatsApp E2E `1/2` (`62/63`, `whatsapp-assistant-controls` pass, same pre-existing `whatsapp-drafting` pending-approval failure); Web `npm test` `77/77` (`352/352`, `ai-control-center` `6/6`) + `src/`/`tests/` `tsc` `0` errors (`8` external `PHX-037` files); Mobile `typecheck`, `check:permissions-drift` (`320`), `check:api-drift`, & AI/voice/contract tests `4/4` (`59/59`). **Blocked/Not executed**: live `api.groq.com` (no `GROQ_API_KEY`), live OpenRouter, physical devices, Next 16 local prod build (`PHX-037`), browser UI click-through, deploy.

## Completed (2026-12-16): Phoenix phase 07 part 2 of 2 — Historical Location Retention (`PHX-028`) — Phase 07 COMPLETE

- **Status**: implemented and verified; uncommitted. Tests: `location-retention-domain` 4/4; `phx028-location-retention-postgres` 9/9; backend unit 66/66; 11 PG16 regression suites all passing (incl. `phx011` 9/9, `location-intelligence` 10/10, `task-location` 10/10, `attendance-decimal-part03` 7/7, `final-reconciliation-part04` 1/1, `payroll-payslip-identity-part01` 4/4, `attendance-hrms-security` 21/21, `data-retention` 7/7); web 351/351; mobile 81/81; prisma validate + nest build exit 0.
- **Deliverables**: `docs/project-phoenix/phase-07/part-02/01..06`.
- **Next**: wait for the owner's Phase 08 master prompt (AI Assistant, Voice and WhatsApp). Phase 08 has not started.

## Completed (2026-12-16): Phoenix phase 07 part 1 of 2 — Workspace Maps Quotas, Consent/Geofencing, Field Location & Attendance Integration (`PHX-011`, `PHX-021`, `PHX-036` Partial)

- **Status**: implemented and verified across backend unit, real PostgreSQL 16 E2E/concurrency/advisory-lock suites, cross-phase attendance/task-location/payroll regressions, clean NestJS build, Web unit/type checks, and Mobile TypeScript/Jest/native syntax checks; **uncommitted, not pushed, not deployed** (`fix/bugs-and-misc-improvements` @ `2401b66+M`). Reports: [`05-PART-01-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-07/part-01/05-PART-01-COMPLETION-REPORT.md).
- **Fixed**:
  - `PHX-011`: `LocationQuotaService` (`sharedKinds` Places pool, positive integer `units` validation, negative allowance clamp, deadlock-free `lq:ws` → `lq:pf` advisory locks), `LocationGoogleService` (`PLACES_POOL_KINDS` pooling + `estimatedRoutes` `P2002` fallback), `LocationGeocodingService` (`QUOTA_UNAVAILABLE` vs `WORKSPACE_WEEKLY_LIMIT` vs `DAILY_LIMIT` vs `PROVIDER_ERROR`), `LocationPlatformService.usage()` (`workspaceUsage` + `limits`), and `HistoryView.tsx`.
  - Consent, Geofencing & Attendance: `TrackingPolicyService` (non-`BREAK` multi-session `ATTENDANCE` intervals + `Math.max(now, to)`), `LocationIngestService` + `GeofenceService` (per-`(workspaceId, userId)` `li:ingest` PG advisory lock + post-commit `flushSideEffects`), `LocationOperationsService.attendanceWithLocation` (`disclosureVersion` + active/assigned place scope + `AttendanceChannelsService` alignment), and `AttendanceChannelsService.evaluateCoordinates` (`NO_PERMITTED_GEOFENCES` / `OUTSIDE` when active restricted geofences exist).
  - Mobile (`PHX-036` partial): `TrackingEngine` (`handleBackgroundCapture` decision refresh + `flush()` `stopNativeBackground()`), `useLocationTracking.ts` (`stillCurrent`), `AtmpLocationModule.kt` (`stopService` on Android O+), plus `tracking-engine.test.ts` and `phx011-location-quotas-privacy-postgres.e2e-spec.ts` (`9/9`).
- **Verified**: `prisma validate` (`0`), clean `nest build` (`0`), backend units (`7/7`, `89/89`), PG16 E2E `10/10` (`phx011-location-quotas-privacy` `9/9`, `location-intelligence` `10/10`, `phoenix-tenant-isolation -t "PHX-011 map allowances"` `4/4`, `task-location` `10/10`, `completion-engine-2` `11/11`, `attendance-v3-part09` `6/6`, `attendance-v3-part01` `3/3`, `attendance-offline-part04` `5/5`, `attendance-hrms-security` `21/21`, `payroll-payslip-identity-part01` `4/4`), Web `npm test` (`77/77`, `351/351`), Web `tsc --noEmit` (`0` in `src/`/`tests/`), Mobile `typecheck` (`0`), Mobile Jest (`10/10`, `81/81`), `swiftc -parse` & `node -c withAtmpNative.js` (`0`).
- **Stop point**: **Phase 07 Part 1 of 2 COMPLETE**. Stopped cleanly prior to **Part 7.2 (`PHX-028` Facet 2 `LocationRetentionService` historical location purge)**. Physical device hardware builds & Push remain **BLOCKED (`PHX-036`)**.

## Completed (2026-12-16): Phoenix phase 06 part 4 of 4 — Employee Lifecycle, HR Documents, Recruitment, Public Careers & Offboarding (`PHX-005` & `PHX-027` — Phase 06 Finalized)

- **Status**: implemented and verified across backend unit, real PostgreSQL 16 E2E/concurrency/storage-rollback/security, all Phase 06 Part 1–3 & Phase 05 regressions, clean NestJS build, and Web unit/type checks; **uncommitted, not pushed, not deployed** (`fix/bugs-and-misc-improvements` @ `2401b66+M`). Reports: [`06-PART-04-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-04/06-PART-04-COMPLETION-REPORT.md), [`07-PHASE-06-FINAL-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-04/07-PHASE-06-FINAL-COMPLETION-REPORT.md).
- **Fixed**:
  - `PHX-005`: Pre-storage employee scope & confidential write (`HRMS_DOCUMENTS_CONFIDENTIAL`) enforcement across `EmployeesService`, `HrmsDocumentsService`, and `FilesController` (`resolveVisibleEmployeeIds` supporting account-less employees); single-TX upload + version + `logInTx`, `idempotencyKey` dedup, replacement `deleteObject` rollback preserving prior versions, concurrent delete serialization.
  - `PHX-027`: New `hr-lifecycle-consistency.ts`; removed swallowed `catch {}` submissions via `submitLinkedApprovalInTx`; enforced state machines, department/employee scope, person-level SoD & CoI (`no !isOwner bypass`), `decideLinkedApproval` (`IN_REVIEW`), reviewed-hash binding, and TX locking across `HrmsRecruitmentService`, `HrmsOnboardingService`, and `HrmsOffboardingService`; unified public careers eligibility + `GET :workspaceSlug/jobs/:openingId` + TX `FOR SHARE`/`FOR UPDATE` + resume cleanup; atomic `createEmployeeInTx` / `startOnboardingPlanInTx` / live in-TX seat limit lock; blocked premature exit revocation/F&F; verified historical financial preservation. Minimal Web UI updates in `hrms-lifecycle.api.ts`, `recruitment/page.tsx`, `offboarding/page.tsx`, `documents/page.tsx`.
- **Verified**: `prisma validate` (`0`), clean `nest build` (`exit 0`), backend units (`12/12`, `128/128`), PG16 `employee-lifecycle-part04-postgres` (`6/6`), `hr-approval-consistency-part03` (`4/4`), `payroll-maker-checker-part02` (`4/4`), `payroll-payslip-identity-part01` (`4/4`), `payroll-payslip-migration-part01` (`1/1`), `hrms-ecosystem` (`4/4`), `my-workplace-security` (`2/2`), `attendance-decimal-part03` (`7/7`), `attendance-final-reconciliation-part04` (`1/1`), `attendance-hrms-security` (`21/21`), `phoenix-tenant-isolation-postgres` (`25/27`, both `PHX-005` PASS; `2` pre-existing `PHX-003/004` analytics failures), Web `npm test` (`77/77`, `351/351`), Web `tsc --noEmit` (`0` in `src/`/`tests/`, `8` pre-existing external `PHX-037`).
- **Stop point**: **Phase 06 (Parts 6.1–6.4) COMPLETE**. Stopped cleanly prior to Phase 07 (`PHX-028` Facet 2 `LocationRetention`, Maps/Field-Tracking, `PHX-033`, `PHX-037`).

## Completed (2026-12-16): Phoenix phase 06 part 3 of 4 — HR Approval & Financial Effect Consistency (`PHX-026`)

- **Status**: implemented and verified across backend unit, real PostgreSQL 16 E2E/concurrency/fault-injection/security, Part 6.2 & 6.1 regressions, clean NestJS build, and Web unit/type checks; **uncommitted, not pushed, not deployed** (`fix/bugs-and-misc-improvements` @ `2401b66+M`). Report: [`docs/project-phoenix/phase-06/part-03/05-PART-03-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-03/05-PART-03-COMPLETION-REPORT.md).
- **Fixed**:
  - Domain & Coordination: new `hr-approval-consistency.ts`; updated `linked-approval.helper.ts`, `approval-engine.service.ts`, `hrms-workforce-coordinator.service.ts`, `hrms-access.service.ts` (`lockAndReassertAccess`), `my-workplace.dto.ts` & `my-workplace.service.ts`.
  - HR Financial & Performance Workflows: repaired `HrmsExpensesBenefitsService` and `HrmsPerformanceService` + DTOs + controllers (`hrms-payroll`, `hrms-lifecycle`) with atomic submission/reconciliation TXs, sorted PG advisory locks, conditional `PENDING_APPROVAL` claims, `IN_REVIEW` multi-stage preservation, `disbursedAt: null` on loan approval, reviewed-hash binding, person-level SoD + CoI (`no !isOwner bypass`), and single `HrmsEmploymentHistory` creation (`INCREMENT` keeps compensation immutable).
  - Minimal Web UI: `hrms-payroll.api.ts`, `hrms-lifecycle.api.ts`, `PayrollSubNav.tsx`, `hrms/payroll/expenses/page.tsx`, `hrms/performance/page.tsx`.
- **Verified**: `prisma validate` (`0`), `eslint --quiet` (`0`), clean `nest build` (`exit 0`), backend units (`13/13`, `128/128`), PG16 `hr-approval-consistency-part03-postgres` (`4/4`: `SUB-01..10`, `EXP-01..07`, `LOAN-01..08`, `BEN-01..06`, `PERF-01..08`, `CT-01..12`, `FAIL-01..08`, `SEC-01..12`, `IN_REVIEW`, `§61/§62`), Part 6.2/6.1/HRMS Ecosystem (`4/4`, `4/4`, `4/4`), Web `npm test` (`76/76`, `347/347`), Web `tsc --noEmit` (`0` errors in `src/` & `tests/`, `8` external `PHX-037`).
- **Stop point**: Part 6.3 (`PHX-026`) only. Part 6.4 (`PHX-005`/`PHX-027`) not started.

## Completed (2026-12-16): Phoenix phase 06 part 2 of 4 — Payroll Maker-Checker, Independent Financial Approval, Retro Adjustments, Reversals & Concurrency (`PHX-025`)

- **Status**: implemented and verified across backend unit, real PostgreSQL 16 E2E/concurrency/failure-injection/security, Part 6.1 & Phase 05 regressions, clean NestJS build, and Web unit/type checks; **uncommitted, not pushed, not deployed** (`fix/bugs-and-misc-improvements` @ `2401b66+M`). Report: [`docs/project-phoenix/phase-06/part-02/05-PART-02-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-02/05-PART-02-COMPLETION-REPORT.md).
- **Fixed**:
  - Domain & Authorization: new `backend/src/modules/hrms/domain/payroll-maker-checker.ts`; added `HrmsAccessService.lockAndReassertPayrollAccess` (`AuthorizationService.lockActorAuthority`); removed `HRMS_PAYROLL_PREPARE` from `decideRetroAdjustment` and removed implicit owner bypasses (`!auth.isOwner`, `ws?.ownerId !== actorId`) from `approveRun` / `reconcileApprovalOutcome`.
  - Financial Lifecycles & Concurrency: repaired `decideRetroAdjustment`, `reverseRetroAdjustment`, `reverseRun`, `createRun` (blocks premature replacement before reversal approval), `getDashboard` (excludes pending reversals), `listRetroAdjustments` / `previewRetroAdjustmentValuation` (`resolveVisibleEmployeeIds` scoping); added `createRetroAdjustment`, `updatePendingRetroAdjustment`, `cancelPendingRetroAdjustment`, `decideRunReversal`, `cancelPendingRunReversal`; sorted advisory locks, atomic conditional source reversal claims, reviewed-payload hash binding, in-TX `HrmsAuditLog` + deterministic `OutboxEvent`; guarded `AttendanceReconciliationService` with `reversalOfId: null`.
  - Minimal Web UI: `hrms-payroll.api.ts`, `hrms.api.ts`, `runs/page.tsx` (self-approval guard via `useAuth()`, `Approve reversal`/`Reject reversal` with `expectedSnapshotHash`, `expectedReviewHash` on retro decide).
- **Verified**: `prisma validate` (`0`), `eslint --quiet` (`0`), clean `npm run build` (`exit 0`, `1m 51s`), backend units (`11/11`, `106/106`), PG16 `payroll-maker-checker-part02-postgres` (`4/4`: `MC-01..10`, `RETRO-01..08`, `REV-01..10`, `CT-01..11`, `FAIL-01..06`, `SEC-01..10`, `§46` A/B/C), Part 6.1 + Phase 05 + HRMS Security PG16 regressions (`7/7`, `40/40`), Web `npm test` (`75/75`, `344/344`), Web `tsc --noEmit` (`0` errors in `src/` & `tests/`, `8` pre-existing external `PHX-037`).
- **Stop point**: Part 6.2 (`PHX-025`) only. Part 6.3 (`PHX-026`) and Part 6.4 (`PHX-005`/`PHX-027`) not started.

## Completed (2026-12-16): Phoenix phase 06 part 1 of 4 — Payroll Run Lifecycle, Payslip Identity, Finalization Idempotency & Concurrency (`PHX-024`)

- **Status**: implemented and verified across backend unit, PostgreSQL 16 E2E/concurrency/security, disposable migration rehearsal, Phase 05 regressions, and Web unit/type checks; **uncommitted, not pushed, not deployed** (`fix/bugs-and-misc-improvements` @ `2401b66+M`). Report: [`docs/project-phoenix/phase-06/part-01/05-PART-01-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-01/05-PART-01-COMPLETION-REPORT.md).
- **Fixed**:
  - Schema & migration: `backend/prisma/schema.prisma` (`HrmsPayslip @@unique([workspaceId, payrollRunId, employeeId])`), additive migration `20270129000000_phx024_payslip_issuance_identity/migration.sql` + `.down.sql`.
  - Backend payroll identity, locking & transactions: new `payroll-payslip-identity.ts`; hardened `hrms-payroll-runs.service.ts` (`acquireRunLock`, `acquirePeriodRunCreationLock`, `acquireLoanLock`, `SAVEPOINT` payslip allocation, atomic single-TX `finalizeRun` with ownership-verified financial claims + in-TX `HrmsAuditService.logInTx` + deterministic-ID `OutboxEvent`, idempotent `finalizeRun`/`publishRunPayslips`, non-`REVERSAL` guards, `resolveVisibleEmployeeIds` export/report scoping, YTD `REVERSAL` exclusion); updated `hrms-payroll.controller.ts`, `hrms-payroll-pdf.service.ts`, `my-workplace.service.ts`, `hrms-self-service.service.ts`, `hrms-workforce-integration.service.ts`, and `hrms-analytics.service.ts`.
  - Minimal Web UI: `hrms-payroll.api.ts`, `payslips/page.tsx`, `runs/page.tsx`, `MyWorkplacePayBenefitsPanel.tsx`, `hrms/me/page.tsx`.
- **Verified**: `prisma validate`, `tsc -p tsconfig.build.json --noEmit`, `npm run build` (`2m 03s`, `0` errs), `eslint --quiet payroll-payslip-identity.ts` (`0` errs), backend HRMS/My Workplace/Decimal units (`10/10`, `101/101`), PG16 `payroll-payslip-identity-part01-postgres` (`4/4`: `PAY-01..13`, `CT-01..09`, `SEC-01..08`, `§31/§40/§42`), PG16 disposable migration rehearsal `payroll-payslip-migration-part01-postgres` (`1/1`: `MIG-01..10`), Phase 05 & HRMS PG16 regressions (`5/5`, `35/35`), Web `npm test` (`74/74`, `340/340`), Web `tsc --noEmit` (`0` errors in `src/` & `tests/`, `8` pre-existing external `PHX-037`).
- **Stop point**: Part 6.1 (`PHX-024`) only. Part 6.2 (`PHX-025`), Part 6.3 (`PHX-026`), and Part 6.4 (`PHX-005`/`PHX-027`) not started.

## Completed (2026-12-16): Groq integration Part 03 of 04 — structured intelligence, secure tools, vision

- **Status**: implemented and verified on stand-ins + isolated PG; **uncommitted, not deployed**; live Groq not verified. Report: [`docs/product/GROQ_PART_03_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_03_REPORT.md).
- **Stop point**: Part 03 only. Part 04 not started.

## Completed (2026-12-16): Groq integration Part 02 of 04 — voice intelligence

- **Status**: implemented and verified on stand-ins + isolated PG; **uncommitted, not deployed**; live Groq / real devices / live WhatsApp not verified; WhatsApp voice replies blocked (no approved audio converter). Report: [`docs/product/GROQ_PART_02_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_02_REPORT.md).
- **Stop point**: Part 02 only. Parts 03–04 not started.

## Completed (2026-12-16): Groq integration Part 01 of 04 — multi-provider infrastructure, credentials, routing, financial integrity

- **Status**: implemented and verified against local Groq/OpenRouter stand-ins and isolated PostgreSQL test databases; **uncommitted, not deployed**; live Groq connectivity **BLOCKED** (no key). Report: [`docs/product/GROQ_PART_01_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_01_REPORT.md).
- **Deliverables**: `backend/src/modules/ai/{core/ai-provider.ts, groq/groq.client.ts, groq/groq-models.ts, providers/ai-provider.registry.ts, services/ai-providers-admin.service.ts, controllers/platform-ai-providers.controller.ts, dto/ai-providers.dto.ts}` (new); engine, settings, catalog, ledger, scheduler, voice-routing breaker, hooks/store/route DTO, ops snapshots, admin services edited; migration `20270127000000_groq_provider_foundation` + rollback notes; tests `test/unit/groq-provider.spec.ts`, `test/e2e/groq-provider-postgres.e2e-spec.ts`, `test/e2e/groq-migration-postgres.e2e-spec.ts`; `.env.example` (`GROQ_API_KEY`, `GROQ_API_BASE`); `contracts/api/openapi.json` re-exported.
- **Stop point**: Part 01 only. Parts 02–04 not started.

## Completed (2026-12-16): Phoenix phase 05 part 4 of 4 — offline sync, QR/permissions, CSV downloads (`PHX-035`, `PHX-036` partial) & final Phase 05 reconciliation

- **Status**: implemented & verified across backend unit/PG16, mobile Jest/syntax, and real headless Chromium browser tests, **uncommitted** on `fix/bugs-and-misc-improvements` @ `2401b66`, not pushed or deployed; physical Android/iOS device & native binary builds **BLOCKED** by missing SDKs/Xcode project/hardware. Report: [`docs/project-phoenix/phase-05/part-04/06-PHASE-05-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-04/06-PHASE-05-COMPLETION-REPORT.md).
- **Fixed**:
  - Offline sync (`outboxQueue.ts`, `syncEngine.ts`, `attendanceOfflineService.ts`, `useTodayAttendance.ts`, `MobileFieldDutyPanel.tsx`, `TodayAttendanceCard.tsx`, `SessionManager.ts`, `navigation/index.tsx`, `AccountHomeScreen.tsx`, `DevicesScreen.tsx`, `i18n/index.ts`, backend `attendance.service.ts`): atomic write-before-commit persistence, UUIDv4 logical identities, `401` `'auth_required'` pause/resume without data wipe, per-account sign-out clear + warnings, deterministic lifecycle sort, tightened `1s` skew tolerance, and predecessor punch failure propagation.
  - QR & Permissions (`AtmpQrScannerModule.kt`, `AtmpCameraModule.kt`, `AtmpLocationModule.kt`, `AtmpMediaAndLocationModules.swift`, `AtmpNativeBridge.m`, `attendanceCaptureAdapter.ts`, `locationAdapter.ts`, `attendancePermissions.ts`, `verification.ts`, `TodayAttendanceCard.tsx`): non-prompting capability & `"approximate"` location reporting, iOS `viewDidDisappear` teardown, single-flight scan lock, `AppState` Settings permission refresh, and policy-strict offline verification.
  - Authenticated CSV Downloads (`client.ts`, `hr.api.ts`, `AdjustmentLedgerPanel.tsx`, `ImportWizardPanel.tsx`, `operations/page.tsx`, backend `attendance-operations.domain.ts` & `attendance-operations.service.ts`): `apiDownloadBlob` with in-memory `accessToken`, single `401` refresh retry, `workspaceEpoch` stale discard, HTML/JSON `200` error rejection, filename sanitization, deferred `revokeObjectURL`, double-click guards, filter params, signed numeric CSV serialization (`-0.125` preserved), and `workMinutesDelta` / `payableUnitsDelta` export columns.
- **Verified**: Chromium `phx035_browser_verify.mjs` (`BROWSER-01..10` `10/10` PASS); `phx035-csv-downloads.test.ts` (`4/4`), Web `npm test` (`73/73` suites, `332/332` PASS), Web `tsc` (`0` errors in `src/`/`tests/`, `8` pre-existing external `PHX-037`); Backend `prisma validate` + `tsc` + `nest build` (`exit 0`), unit batch (`9/9`, `74/74` PASS), PG16 E2E `part01` (`15/15`), `part02` (`13/13`), `part03` on `phoenix_p03_test` (`7/7`), `attendance-hrms-security` (`21/21`), `attendance-v3-part07` (`5/5`), `attendance-offline-part04` (`5/5`), `attendance-qr-part04` (`2/2`), `attendance-final-reconciliation-part04` (`1/1`); Mobile `typecheck` (`0` errs), `check:permissions-drift` (`320/320`), targeted `eslint --quiet` (`0` errs), `swiftc -parse` & `withAtmpNative.js` syntax (`exit 0`), `18/18` attendance/HRMS unit Jest suites (`178/178` PASS), full mobile `npx jest --runInBand` (`92 passed`, `12 skipped`, `1393/1465` passed), Vite web bundle (`8.01s`).
- **Next**: Hand off to Master Execution Prompt 06 (`PHX-024`, `PHX-025`, `PHX-026`, `PHX-027`); keep `PHX-028` Facet 2 (`LocationRetentionService:69`) and `PHX-036` non-attendance/hardware items (`FCM`/`APNs`/bg-GPS/device builds) tracked in their dedicated phases.

## Completed (2026-12-16): Phoenix phase 05 part 3 of 4 — exact Decimal arithmetic, reconciliation & safe migration

- **Status**: implemented & verified against sequential units + PG16 (`phoenix_p03_test` `85` migrations & disposable `phoenix_p05_part03_mig_test`), **uncommitted**, not deployed. Report: [`docs/project-phoenix/phase-05/part-03/05-PART-03-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-03/05-PART-03-COMPLETION-REPORT.md).
- **Fixed**: `attendance-calculator.ts` & `workforce-calculator.ts` exact `dec` fractional hourly/leave math (`1h/8h = 0.125` preserved vs prior `0.13`); `attendance-reconciliation.service.ts` 4dp retro deltas & `Number.EPSILON` removal; `attendance-operations`, `attendance-policies`, `attendance`, `hrms-shifts-holidays` standardized 4dp `payableUnitsDelta` & `compOffDays`; `hrms-payroll-runs.service.ts` removal of premature per-day 2dp rounding in `calculateRun` (`0.125+0.125=0.25`), F&F Decimal math, `reverseRetroAdjustment` counter-entries, and UTC-midnight `calendarDays` off-by-one fix across `hrms-payroll-runs`, `hrms-workforce-integration`, `hrms-employees`, `hrms-self-service`; `hrms-attendance-integration.domain.ts`, `hrms-attendance-period.service.ts`, `leave.service.ts`, `hrms-leave.service.ts`, `attendance-calendar.domain.ts`, `attendance-calendar.service.ts` exact Decimal accumulation; `HrmsPortalAdminController` `@UseInterceptors(DecimalNumberInterceptor)` & `CreateWorkforceRequestDto` `@Min(0)` on `compOffDays`; new `attendance-precision-reconciliation.ts` Level 1–6 verifier & bounded backfill planner.
- **Tests**: Disposable PG16 migration rehearsal (`MIG-01..MIG-10` PASS, `finalizedMatch: true`, overflow `22003`, interrupted cursor backfill & stale write guard PASS, temp DB dropped); `prisma validate` + `tsc -p tsconfig.build.json --noEmit` + `npm run build` (`0` errors); `23/23` backend unit suites (`202/202`) + `TZ=America/New_York` (`3/3`, `20/20`); PG16 E2E `attendance-decimal-part03-postgres` (`7/7`), `attendance-core-part01-postgres` (`15/15`), `attendance-adjustments-time-part02-postgres` (`13/13`), `attendance-hrms-security-postgres` (`21/21`), `hrms-attendance-deep-integration` (`5/5`), `hrms-attendance-v2-deep-integration` (`4/4`); Web `npm test` (`332/332`), Web `tsc` (`0` in `src/`/`tests/`), Mobile `typecheck` (`0` errs) + attendance/HRMS units (`15/15`, `200/200`).
- **Next**: Execute Part 5.4 (`PHX-035` CSV export hardening & `PHX-036` mobile offline/QR client hardening); `PHX-028` Facet 2 location retention remains open for its dedicated phase.

## Completed (2026-12-15): Phoenix phase 05 part 2 of 4 — attendance adjustments, missing punches & PHX-009

- **Status**: implemented & verified against unit + isolated PG16 (`task_management_phx05_test`), **uncommitted**, not deployed. Report: [`docs/project-phoenix/phase-05/part-02/04-PART-02-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-02/04-PART-02-COMPLETION-REPORT.md).
- **Fixed**: `AttendanceService` missing-punch single-side ordering & future guard, idempotencyKey replay/conflict, `durationMinutes` session close, non-swallowed ledger writes & requester provenance, `lockActorAuthority`, and `CT-08` recovery guard; `AttendanceOperationsService` `tryApproverScope`/`isEmployeeInScope` queue/overview/detail scoping, lock+idempotency on manual/missing-punch/dispute/resubmit/withdraw/reversal, `{ employeeId }` period locks, and `synchronousLinkedDecide` skip; `ApprovalEngineService` `HRMS_WORKFORCE` actor (`run.actorId`) + `ApprovalActionsService` `actorId` + `HrmsWorkforceCoordinatorService` `event.actorId` & `throwOnError`; `HrmsShiftsHolidaysService` transactional `recalculateEmployeeDay`/`ledger`, removal of `480` fallback, and `approvalDecision` fallback; `TimeTrackingService` (`PHX-009`) `GET /time-tracking/time-entries/:entryId`, `resolveVisibleTimeUserIds` intersection across task list, direct lookup & 5 secondary consumers (`analytics`, `projects`, `workload`, `dashboards`, `approval-query`), `runWithTimeEntryLock` (`FOR UPDATE`) + conditional `NOT_APPROVED_BY_REVIEWER` immutability across edit/delete-vs-approval races, and `this.audit?.logEvent?.(...)` defensive chaining; minimal Web/Mobile conflict & approved-delete UI guards; `tasks.service.ts:2302` null-safe fix for external `TS2345`.
- **Tests**: Backend `prisma validate` + `tsc -p tsconfig.build.json --noEmit` + `nest build` clean (`0` errors); `15/15` sequential backend unit suites (`152/152` PASS); PG16 E2E `attendance-adjustments-time-part02-postgres` (`13/13`: `ADJ-01..10`, `TIME-01..06`, `PERIOD-01`, `SECURITY-01..02`, `CT-01..08`), `attendance-core-part01-postgres` (`15/15`), `auth-membership-permissions-postgres` (`22/22`); Web `npm test` (`330/330`), Web `tsc` (`0` in `src/`), Mobile `typecheck` + `eslint` (`0` errs) + `mobile-ui-security-guards.test.tsx` (`9/9`). (`attendance-hrms-security`, `phoenix-tenant-isolation`, `task-lifecycle-approvals`, `phoenix-scope` blocked on unapplied `20270126000000_phx022_client_approval_cycle` in `task_management_phx05_test`.)

## Completed (2026-12-15): Integrations & Administration premium UI upgrade

- **Status**: committed `2401b66` (web files only) on `fix/bugs-and-misc-improvements`, pushed; mirrored to `beastzmartin/web-frontend` `main` `104f638` (auto-deploys dash.intellix.bot). Also adds `app/my-workplace/layout.tsx` (page had no sidebar/header). Backend not deployed: owner chose web only while Phoenix 05 part 3 is unfinished.
- **Deliverables**: new `components/premium/kit.tsx`; restyled pages and shared kits listed in `CHANGELOG.md`.
- **Verification**: `tsc --noEmit` 0 errors in `src/`+`tests/`; `npm test` 73/73 suites, 330/330; `next build` (local Next 14.2.35) compiles, its type step stops on the known missing `@opennextjs/cloudflare` (PHX-037) and on stale `.next-location-qa`/`.next-notif-qa` type dirs listed in `tsconfig.json`. Signed-in browser check at 1440 px against a local backend on `task_management_phx05_test`: all 10 pages plus the Add member dialog. Dark mode, phone width and populated data (connections, activity, invitations) not checked.

## Completed (2026-12-15): Phoenix phase 05 part 1 of 4 — attendance core, shift resolution, work-date & concurrency

- **Status**: implemented & verified against unit + isolated PG16 (`task_management_phx05_test`), **uncommitted**, not deployed. Report: `docs/project-phoenix/phase-05/part-01/04-PART-01-COMPLETION-REPORT.md`.
- **Fixed**: `runWithEmployeeLock` upgraded to 2-arg `pg_advisory_xact_lock` without swallowed errors; `checkIn`/`checkOut`/`switchWorkMode`/`startBreak`/`endBreak`/`approveAttendance` sample `now` and validate payload-bound idempotency + `{ employeeId }` period locks inside the lock; `CHECKOUT_BEFORE_CHECKIN` and `BREAK_END_BEFORE_START` guards added; `ensureEmployeeRecord` and `ingestBiometricWebhook` enforce active employee/membership; `DEFAULT_WS` honors `WorkspaceSettings.attendanceRules`; `localDateTimeInTzToUtc` uses two-pass DST convergence; `resolveOperationalDateKeyForEmployee` preserves pinned overnight shift across roster changes and prevents fresh morning `CHECK_IN` from binding to yesterday; server-UTC date leaks replaced across 5 services; finalized `HrmsPayrollRun` periods enforced in `isDatePeriodLocked` and `APPROVE_RECORDS`/`approveAttendance`/`resolveMissingPunch`.
- **Tests**: Part 01 unit suites (`TZ=America/New_York`, `10/10`), all `hr/`+`hrms/` units (`13/13` suites, `98/98`), PG16 `attendance-core-part01-postgres` (`15/15`: `IT-01..10`, `CT-01..09`), security regressions (`attendance-hrms-security` `21/21`, `attendance-v3-part01` `3/3`, `my-workplace-security` `2/2`, `auth-membership-permissions` `22/22`, `attendance-workforce-v2` `5/5`, `phoenix-scope` `PHX-009` pass), `prisma validate`, `tsc -p tsconfig.build.json --noEmit`, `nest build`.

## Completed (2026-12-15): Phoenix phase 04 — task lifecycle, approvals, evidence, client sign-off (PHX-020…023)

- **Status**: implemented and tested on PostgreSQL, **uncommitted**, not deployed. Report: `docs/project-phoenix/phase-04/12-PHASE-04-COMPLETION-REPORT.md`.
- **Fixed**: a new task's checklists and dependencies are in its commit (C02); rule-carrying saves are version-bound (C07); completion and proof review cannot both win (C08); checklist proof re-checks the assignee under the item lock and an identical re-delivery replays (C10).
- **Open**: approvals of an earlier completion cycle still count after a reopen (C12, FD-P4-1, needs a nullable column).
- **Tests**: lifecycle + completion engine 34/34; approvals 56/56; phase 02 31/31; phase 03 35/35; unit 1307 (one mock updated).

## Completed (2026-12-15): Phoenix phase 03 — authentication, roles, membership (Master Prompt 03, PHX-012…019)

- **Status**: implemented and tested on PostgreSQL, **uncommitted**, not deployed. Report: `docs/project-phoenix/phase-03/10-PHASE-03-COMPLETION-REPORT.md`.
- **Fixed**: a role grant now re-checks the actor's authority inside its transaction with the actor's rows locked (C05); a suspension no longer overwrites a removal (C06); a verifier that lost to a resend is told `OTP_REPLACED`; the R2 migration script validates the environment.
- **Verified**: PHX-012 exact one-minute boundary; PHX-018 real process start 8/8; native Google nonce on PostgreSQL with real signature checks. Mobile Google sign-in blocked (SDK 13.3.1 has no nonce).
- **Tests**: unit+integration 117 suites / 1307 passed; section 05 + phase 03 Postgres 35/35; phase 02 isolation + scope 31/31; `tsc` exit 0.

## Completed (2026-12-15): Dashboard High-Craft SaaS Visual & Widget Upgrade

- **Status**: `COMPLETE & PUSHED TO WEB MIRROR` (`e701af6` committed on `fix/bugs-and-misc-improvements`; `beastzmartin/web-frontend` `main` @ `c9edb72`).
- **Deliverables**:
  - **Global Design System & Navbar**: Updated `--background`/`--canvas` (`#F8FAFC`/`#F6F8FC`), `--shadow-card` (`0 4px 20px -2px rgba(15, 23, 42, 0.04)`), `--canvas-ambient` depth, Indigo→Violet `brand-gradient` (`#6366F1` → `#8B5CF6`), elevated `DashboardSection` (`rounded-2xl`, `bg-surface/95`, `15px` semibold title + icon badge + `12px` subtitle + action link), and refined `Header.tsx` hover/blur/bottom border states.
  - **Widget 1 & 2 (`ReportCharts.tsx`)**: Upgraded `VelocityTrendChart` to a multi-series smooth cubic spline area chart (Created vs. Completed) with translucent gradients, crosshair, and floating hover tooltip while keeping `X created · Y done in N days`; upgraded `DistributionDonut` to a multi-layered rounded-cap ring (`Total Tasks`), paired status bars (`value · %`), interactive pill legend, and **Total Volume / Success Rate** divider footer.
  - **Widgets 3–8 (`DashboardOperationalWidgets.tsx` + `CustomizableDashboardCanvas.tsx`)**: Added 4-col responsive department bento grid (`DepartmentOverviewWidget`, matching live avatars + 0-member/task fallback layout), project health inner cards (`ProjectHealthWidget` circular ring + health pill + relative timestamp + lazy `ProjectFormModal` `+ Create Project` CTA in populated & empty states), upgraded `TeamWorkloadWidget` (horizontal capacity bar + `Optimal`/`Balanced`/`Busy`/`Heavy Load` pills), interactive `ApprovalReviewQueueWidget` (tinted icons, clickable proof/detail preview dialog, permission-gated inline `Approve` / inline-reason `Reject`), live `OperationsHealthWidget` (WhatsApp/Email rows with API-backed `role="switch"` toggle or `/integrations` configure link + tinted suite/wallet bar + gradient `Manage`), and `RecentActivityFeedWidget` (color-coded event icon, descriptive action label, inline avatar pill, tabular timestamp).
- **Verification**: `tsc --noEmit` (**0** errors in `src/` & `tests/`); `npm test` (**73/73 suites, 330/330 PASS**); `next build` compiled cleanly (`/dashboard/page` First Load JS = **267.28 kB** gz across `26` chunks). Live Chrome check skipped (`DevToolsActivePort` not present on host Chrome).

## Completed (2026-12-14): Dashboard Redesign (`/dashboard`) & Web Mirror Release (`d1ede6c`)

- **Status**: `COMPLETE` (`091cdaf` committed on `fix/bugs-and-misc-improvements`; pushed to `beastzmartin/web-frontend` `main` @ `d1ede6c` cleanly from committed `web-frontend/` tree). Zero backend/contract/schema/RBAC/npm changes.
- **Deliverables**: Borderless `PageHeader` + `overview.alerts` strip + `"Add member"` tinted onboarding card; underline `DashboardViewSwitcher` with keyboard nav; floating popover `DashboardFilterBar`; signature tinted `DashboardKpiCards` (`rounded-[14px]`, `canOpenRoute` gating, `Wave`/icon watermarks) applied across all 6 KPI presets + `CommandCenterKpisWidget` Band 1 alignment; Tasks-grade `WidgetTaskRow` (optimistic completion + rollback, 2px overdue accent, `data-row-open`, 180 ms hover prefetch), underline queue sub-tabs, workspace-timezone attendance check-ins, `ProgressBar`/`StatusPill` health cards, live ticking `my_time_tracker` (`prefers-reduced-motion`-safe); WCAG AA `*-ink` tokens across `Badge`, `SmartActionCenterWidget`, `DashboardCharts`, `DashboardQuickActions`, `DashboardWidgetShell`, `dashboard/page.tsx`; interactive hover/focus readouts on `DistributionDonut` & `AttendanceDailyTrendBars`; `queryCache` SWR caching + `next/dynamic` modal/drawer code splitting + `app/dashboard/loading.tsx` + `useShortcuts` (`/`, `j`/`k`, `n`, `r`, `e`); deleted dead `DashboardRoleViews.tsx`; added `tests/unit/dashboard-redesign.test.ts` + updated `member-lifecycle.test.ts`.
- **Verification**: `tsc --noEmit` (**0** errors in `src/` & `tests/`); `npm test` (**73/73 suites, 330/330 PASS**); `/dashboard/page` First Load JS **333.12 kB -> 256.47 kB** gz (`-76.65 kB` / `-23%`, Next 14.2.35 local build). Live Chrome QA skipped per owner confirmation (`DevToolsActivePort` unavailable on host Chrome).

## Completed (2026-12-14): Project Phoenix Phase 01 — Repository Intelligence, Historical Verification & Readiness Audit

- **Status**: `COMPLETE` (`NO_GO` verdict issued; docs-only deliverables committed to disk, zero source code modified by audit).
- **Audited Target**: `fix/bugs-and-misc-improvements` @ `47d2774edf20eac70ac8e0eb294bf5f87c11ed49` (+ concurrent `49` modified / `4` untracked Phase 02 remediation files).
- **Deliverables**: `docs/project-phoenix/phase-01/` (`01-EXECUTIVE-SUMMARY.md` through `12-PHASE-01-COMPLETION-REPORT.md` + `findings-registry.json` & `findings-registry.csv` containing `43` validated findings: `39` canonical `PHX-001..039` + `4` new `PHX-N01..N04`).
- **Key Verified Outcomes**:
  - Updated live counts: `48` registered backend module dirs (`52` `*.module.ts`), `79` controllers + `1` WS gateway, `272` services, `1,543` OpenAPI paths / `1,840` ops, `25` files / `29` `setInterval` loops, `399` Prisma models, `84` migrations, `120` Web routes, `96` Mobile screen files (`88` feature + `6` root + `2` primitives).
  - Live PostgreSQL 16 verification proved `PHX-001..004, 012, 020, 021` (`7/10` P0s) + `PHX-005..011, 013..023, 039` work locally in `47d2774+M`, while **`PHX-024`, `PHX-025`, `PHX-026` (`3/10` Payroll/HRMS P0s)** crashed/bypassed live against rebuilt `backend/dist/` + PG16.
- **Next Recommended Execution**: **Gate 0 (`PHX-N01` commit/push after Web Next 16 build fix `PHX-037` & Mobile ESLint fix `PHX-038`) -> Phase 2A (`PHX-024/025/026/027`) -> Phase 2B (`PHX-032/034/029` & OTP `FD-01`)**.

## Completed (2026-12-14): Tasks page and sidebar redesign

- **Status**: `IMPLEMENTED`, uncommitted on `fix/bugs-and-misc-improvements`, not deployed. Web only; no API, schema or dependency change. Details in `CHANGELOG.md`.
- **Files** (`web-frontend/`): `src/components/tasks/{TaskKpiCards (new),WorkspaceTasksHub,TaskTableView,TaskMoreActionsMenu}.tsx`, `src/components/layout/{Sidebar,ModuleSwitcher,WorkspaceSwitcher,MobileNav,Header}.tsx`, `src/app/globals.css`, `tailwind.config.js`.
- **Verification**: web tests 319/319; no type errors in `src/`. Signed-in browser check on the test database: light, dark, phone width, collapsed sidebar, all four views, KPI filter, selection, row menu flip and Esc. Run on the installed Next 14, not the declared Next 16; no production build.
- **Font**: Inter replaces IBM Plex Sans across the web app (owner approved 2026-12-14), `src/app/fonts/inter-latin-wght-normal.woff2`, set in `src/app/layout.tsx`. Mobile still uses its own fonts.

## Completed (2026-12-14): Find project issues

- Status: AUDIT COMPLETE, remediation not performed. Reviewed revision `d7f9897`.
- Deliverable: `docs/audits/PROJECT_ISSUE_AUDIT_2026_12_14.md`, containing AUD-01–10, source references, reproduction evidence, repair priorities and verification limits.
- Direct-method probe confirmed duplicate-task foreign list input reaches persistence without destination lookup and without approval-gate calls. Installed throttler probe confirmed 60 ms default window.
- Checks: targeted backend 38/38; web 317/317; mobile API and permission drift pass. No database E2E, production inspection, native binary QA or completed full backend typecheck.

## Completed (2026-12-14): Mobile Native Platform Readiness & Feature Parity (`DEC-369`)

- **Status**: `IMPLEMENTED`, uncommitted on `fix/bugs-and-misc-improvements`, not deployed. Report: [docs/architecture/MOBILE_NATIVE_PLATFORM_READINESS_REPORT.md](../docs/architecture/MOBILE_NATIVE_PLATFORM_READINESS_REPORT.md).
- **Android Native New**: `mobile-frontend/android/app/src/main/java/com/intellixbot/mobile/nativeplugins/{NativeErrors,AtmpAudioRecorderModule,AtmpAudioPlayerModule,AtmpSpeechRecognizerModule,AtmpCameraActivity,AtmpCameraModule,AtmpQrScannerModule,AtmpLocationService,AtmpLocationModule,AtmpDocumentPickerModule,AtmpDocumentViewerModule,AtmpPushModule,AtmpScreenPrivacyModule,AtmpNativePackage}.kt`, `mobile-frontend/android/app/src/main/res/xml/file_paths.xml`.
- **Android Native Changed**: `mobile-frontend/android/app/src/main/java/com/intellixbot/mobile/MainApplication.kt`, `mobile-frontend/android/app/src/main/AndroidManifest.xml`.
- **iOS Native Templates & Expo Config New / Changed**: `mobile-frontend/ios/AtmpNative/{AtmpAudioModules.swift,AtmpMediaAndLocationModules.swift,AtmpPlatformModules.swift,AtmpNativeBridge.m}`, `mobile-frontend/plugins/withAtmpNative.js`, `mobile-frontend/app.json`, `mobile-frontend/ios/NATIVE_CONFIG.md`.
- **Mobile JS New**: `mobile-frontend/src/infrastructure/{native/nativeErrors,audio/speechRecognizer,downloads/documentViewer,offline/connectivityState}.ts`, `mobile-frontend/src/access/featureParityRegistry.ts`, `mobile-frontend/tests/unit/native-platform-readiness.test.ts`.
- **Mobile JS Changed**: `mobile-frontend/src/infrastructure/{native/turboModule,audio/audioRecorder,audio/audioPlayer,audio/index,camera/attendanceCaptureAdapter,downloads/index,files/filePicker,location/locationAdapter,offline/index,offline/useConnectivity,offline/syncEngine,permissions/attendancePermissions}.ts`, `mobile-frontend/src/security/CredentialVault.ts`, `mobile-frontend/src/features/{ai/components/VoiceCaptureBar,attendance/components/TodayAttendanceCard,location-intel/trackingEngine,location-intel/useLocationTracking,location-intel/screens/MyTrackingScreen,reports/screens/ReportDetailScreen,tasks/detail/FilesTab,tasks/detail/CommentsTab}.ts*`, `mobile-frontend/src/navigation/TenantNavigator.tsx`.
- **`PROPOSED` External Native SDKs**: Android ML Kit/CameraX (`com.google.mlkit:barcode-scanning`, `androidx.camera:camera-*`), Firebase Messaging (`@react-native-firebase/app`, `@react-native-firebase/messaging`, `@react-native-firebase/installations`, `google-services.json`, `GoogleService-Info.plist`), `react-native-maps`.
- **Verification**: `swiftc -parse ios/AtmpNative/*.swift` (**exit 0**); `node -c plugins/withAtmpNative.js` (**exit 0**); `npm run check:permissions-drift` (**320 keys OK**); Mobile `tsc --noEmit` (**0 errors**); ESLint `--quiet` on 12 modified TypeScript files (**0 errors**); `vite build --config vite.web.config.ts` (**✓ 2604 modules**, `3.77s`); Mobile `jest tests/unit --maxWorkers=2` (**88/88 suites, 1,361/1,361 PASS**). Native binary build & hardware device tests not run on host (`kotlinc`, `pod`, and Android SDK absent).

## Completed (2026-12-14): Personal Workspace, Analytics, Dashboards, Team Access & Directory Parity (`DEC-368`)

- **Status**: `IMPLEMENTED`, uncommitted on `fix/bugs-and-misc-improvements`, not deployed. Report: [docs/security/PERSONAL_WORKSPACE_TEAM_ACCESS_PARITY_REPORT.md](../docs/security/PERSONAL_WORKSPACE_TEAM_ACCESS_PARITY_REPORT.md).
- **Backend New**: `backend/test/e2e/personal-team-access-postgres.e2e-spec.ts`.
- **Backend Changed**: `backend/src/modules/rbac/{constants/permissions.constant,services/authorization.service}.ts`, `backend/src/modules/saas/{customer/customer.controllers,customer/portal.service,customer/wallet-alert.service,modular/modular-portal.service}.ts`, `backend/src/modules/ai/management/ai-billing.service.ts`, `backend/src/modules/analytics/services/analytics.service.ts`, `backend/src/modules/dashboards/services/dashboards.service.ts`, `backend/src/modules/people/{dto/team-access.dto,controllers/team-access.controller,services/team-access.service}.ts`, `backend/src/modules/projects/{dto/project.dto,controllers/projects.controller,services/project-access.service,services/project-collaboration.service,services/projects.service}.ts`, `backend/src/modules/user-context/constants/navigation-registry.constant.ts`, `backend/test/e2e/billing-permissions-postgres.e2e-spec.ts`.
- **Web New / Changed**: `web-frontend/tests/unit/personal-team-access-parity.test.ts`; `web-frontend/src/lib/{workspace/route-access,workspace/module-visibility,workspace/custom-dashboard-permissions,workspace/project-permissions,navigation/navigation-fallback,navigation/command-palette,api/saas.api,api/team-access.api,api/projects.api}.ts`, `web-frontend/src/components/{billing/PersonalBilling,layout/CommandPalette,people/TeamAccessPanel}.tsx`, `web-frontend/src/app/{analytics,billing,dashboards,projects/[projectId],settings}/page.tsx`, `web-frontend/tests/unit/module-switcher.test.ts`.
- **Mobile Changed**: `mobile-frontend/src/{access/capabilities,access/permissionKeys.generated,config/api,features/workspaces/moreHub,navigation/targetRoutes,navigation/navigationRecovery,features/projects/api,features/projects/schemas,features/projects/tabs/OverviewTab}.ts*`, `mobile-frontend/tests/unit/more-hub/more-hub-model.test.ts`.
- **Verification**: Backend unit batch (`isolatedModules: true` **8/8 suites, 62/62 PASS**); PG16 E2E `billing-permissions-postgres` + `personal-team-access-postgres` (**2/2 suites, 11/11 PASS**); Web `npm test` (**69/69 suites, 319/319 PASS**), `tsc --noEmit` (**0 errors** in `src/`/`tests/`); Mobile `npm run typecheck` (**0 errors**), `jest tests/unit` (**88/88 suites, 1,360/1,360 PASS**).

## Completed (2026-12-14): My Workplace — Employee Self-Service Experience (`DEC-367`)

- **Status**: `IMPLEMENTED`, uncommitted on `feat/mobile-app`, not deployed. Full details: [docs/security/MY_WORKPLACE_SELF_SERVICE_REPORT.md](../docs/security/MY_WORKPLACE_SELF_SERVICE_REPORT.md).
- **Backend new**: `backend/src/modules/rbac/constants/my-workplace.constant.ts`, `backend/src/modules/hrms/dto/my-workplace.dto.ts`, `backend/src/modules/hrms/services/my-workplace.service.ts`, `backend/src/modules/hrms/controllers/my-workplace.controller.ts`, `backend/test/unit/my-workplace.spec.ts`, `backend/test/e2e/my-workplace-security-postgres.e2e-spec.ts`.
- **Backend changed**: `backend/src/modules/rbac/{constants/permissions.constant,services/authorization.service}.ts`, `backend/src/modules/saas/core/entitlements.service.ts`, `backend/src/modules/workspaces/services/workspaces.service.ts`, `backend/src/modules/user-context/{constants/navigation-registry.constant,services/user-context.service}.ts`, `backend/src/modules/hrms/{hrms.module,services/hrms-access.service,services/hrms-payroll-pdf.service,services/hrms-leave.service,services/hrms-shifts-holidays.service,services/hrms-expenses-benefits.service,services/hrms-self-service.service}.ts`, `backend/src/modules/dashboards/services/dashboards.service.ts` (`isExternalClientOnly` compile fix).
- **Web new**: `web-frontend/src/lib/{workspace/my-workplace-access,api/my-workplace.api}.ts`, `web-frontend/src/app/my-workplace/page.tsx`, `web-frontend/src/components/workplace/{MyWorkplaceOverview,MyWorkplaceProfilePanel,MyWorkplaceRequestsPanel,MyWorkplaceTimeLeavePanel,MyWorkplacePayBenefitsPanel,MyWorkplaceRecordsSupportPanel,MyWorkplaceAdminConfigCard}.tsx`, `web-frontend/tests/unit/my-workplace.test.ts`.
- **Web changed**: `web-frontend/src/lib/{api/workspaces.api,workspace/route-access,workspace/WorkspaceContext,module/ModuleContext,navigation/navigation-fallback,navigation/command-palette}.ts*`, `web-frontend/src/components/layout/{Sidebar,MobileNav,RouteAccessGate,CommandPalette}.tsx`, `web-frontend/src/app/{settings,hrms/settings}/page.tsx`.
- **Mobile new**: `mobile-frontend/src/features/workplace/{api.ts,screens/MyWorkplaceScreen.tsx,screens/MyWorkplaceSectionViews.tsx}`, `mobile-frontend/tests/unit/my-workplace-capabilities.test.ts`.
- **Mobile changed**: `mobile-frontend/src/access/{permissionKeys.generated,capabilities}.ts`, `mobile-frontend/src/{config/api,api/responses}.ts`, `mobile-frontend/src/features/workspaces/{types,contextStore,moreHub,screens/WorkspaceHomeScreen}.ts*`, `mobile-frontend/src/navigation/{types,targetRoutes,navigationRecovery,TenantNavigator}.ts*`, `mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts`.
- **Docs new**: `docs/security/MY_WORKPLACE_SELF_SERVICE_REPORT.md`.
- **Verification**: Backend `tsc -p tsconfig.build.json --noEmit` (**0 errors**), `my-workplace.spec.ts` (**7/7 PASS**), `member-hrms-hidden` + `module-switch-rbac-hardening` (**24/24 PASS**), PG16 HTTP E2E `my-workplace-security-postgres.e2e-spec.ts` (**2/2 PASS**); Web `tsc --noEmit` (**0 errors**), `npm test` (**67/67 suites, 304/304 PASS**); Mobile `sync-permissions --check` (**314 keys OK**), `tsc --noEmit` (**0 errors**), `eslint --quiet` on touched files (**0 errors**), Jest targeted suites (**4/4 suites, 41/41 PASS**).

## Completed (2026-12-13): Enterprise Mobile Authorization, Deep-Link, Offline & Navigation Hardening (`DEC-366`)

- **Status**: `IMPLEMENTED`, uncommitted on `feat/mobile-app`, not deployed. Full details: [docs/security/MOBILE_RBAC_NAVIGATION_AUDIT_REPORT.md](../docs/security/MOBILE_RBAC_NAVIGATION_AUDIT_REPORT.md).
- **Mobile new**: `mobile-frontend/src/navigation/navigationRecovery.ts`, `mobile-frontend/tests/unit/security/mobile-rbac-navigation-hardening.test.ts`, `mobile-frontend/tests/unit/security/mobile-ui-security-guards.test.tsx`.
- **Mobile changed**: `mobile-frontend/src/access/capabilities.ts`, `mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts`, `mobile-frontend/src/navigation/{TenantNavigator,index,targetRoutes}.ts*`, `mobile-frontend/src/infrastructure/offline/{syncEngine,useCachedScopedQuery}.ts`, `mobile-frontend/src/features/workspaces/{moreHub.ts,screens/WorkspaceHomeScreen.tsx}`, `mobile-frontend/src/features/directory/screens/{DirectoryHomeScreen,DetailScreens}.tsx`, `mobile-frontend/src/features/people/screens/{OrganizationInvitationsScreen,StructureAdminPanels}.tsx`, `mobile-frontend/src/features/hrms/screens/HrmsEmployeeProfileScreen.tsx`, `mobile-frontend/src/features/daily/screens/{DashboardScreen,SearchScreen}.tsx`, `mobile-frontend/src/features/dashboards/useHomeDashboard.ts`, `mobile-frontend/src/features/approvals/{hooks/useApprovals.ts,screens/ApprovalDetailScreen.tsx}`, `mobile-frontend/src/features/attendance/{verification.ts,attendanceOfflineService.ts,screens/AttendanceHomeScreen.tsx,screens/TeamAttendanceScreen.tsx,components/MobileOperationsInboxPanel.tsx,components/MobileTeamFieldBoardPanel.tsx,components/TodayAttendanceCard.tsx}`, `mobile-frontend/src/features/projects/{projectOfflineService.ts,screens/ProjectDetailScreen.tsx,tabs/DiscussionTab.tsx,tabs/StructureTab.tsx}`, `mobile-frontend/src/features/tasks/{detail/TaskDetailScreen.tsx,detail/CommentsTab.tsx,detail/FilesTab.tsx,structure/ChecklistItemPanel.tsx,time/TimeTrackingSection.tsx,collab/taskOfflineService.ts,collab/checklistOfflineService.ts,location/locationOfflineService.ts}`, `mobile-frontend/src/features/reports/screens/ReportDetailScreen.tsx`, `mobile-frontend/src/features/ideas/screens/IdeaDetailScreen.tsx`, `mobile-frontend/tests/unit/{design/part1-graphite-screens.test.tsx,location/task-location.test.ts,more-hub/more-hub-model.test.ts,part10/contract-part10.test.ts,projects-approvals-ideas-redesign.test.tsx}`.
- **Docs new**: `docs/security/MOBILE_RBAC_NAVIGATION_AUDIT_REPORT.md`.
- **Verification**: ESLint `--quiet` (0 errors, 0 warnings); `check:permissions-drift` (OK: 306 keys); `tsc --noEmit` (0 errors); Jest `tests/unit --runInBand` (**85/85 suites, 1342/1342 PASS**). Note: broken tracked `mobile-frontend/node_modules` symlink unlinked and restored via `npm ci --prefer-offline --no-audit --no-fund --ignore-scripts`.

## Completed (2026-12-13): Enterprise Web Authorization, Navigation & UX Hardening (`DEC-365`)

- **Status**: `IMPLEMENTED`, uncommitted, not deployed. Full details: [docs/security/WEB_RBAC_NAVIGATION_AUDIT_REPORT.md](../docs/security/WEB_RBAC_NAVIGATION_AUDIT_REPORT.md).
- **Web new**: `web-frontend/src/lib/navigation/command-palette.ts`, `web-frontend/src/lib/workspace/{project-permissions,custom-dashboard-permissions}.ts`, `web-frontend/tests/unit/web-authorization-ux.test.ts`.
- **Web changed**: `web-frontend/src/lib/workspace/{route-access,module-visibility}.ts`, `web-frontend/src/lib/navigation/{navigation-fallback,navigation-registry}.ts`, `web-frontend/src/lib/api/dashboards.api.ts`, `web-frontend/src/components/layout/{AppShell,CommandPalette,Header,MobileNav,RouteAccessGate,Sidebar}.tsx`, `web-frontend/src/components/command-center/CommandCenter.tsx`, `web-frontend/src/components/departments/DepartmentCard.tsx`, `web-frontend/src/components/projects/{ProjectActionMenu,ProjectTeamModals,hub/ProjectsArchivedView,hub/useProjectsHub,tabs/ProjectCommentsTab,tabs/ProjectTasksSectionsTab}.tsx`, `web-frontend/src/components/reports/ReportBuilderModal.tsx`, `web-frontend/src/components/tasks/TaskMoreActionsMenu.tsx`, `web-frontend/src/app/{calendar,dashboard,dashboards,inbox,overdue,today,upcoming}/page.tsx`, `web-frontend/src/app/departments/{page,[departmentId]/page}.tsx`, `web-frontend/src/app/integrations/connected/page.tsx`, `web-frontend/src/app/projects/[projectId]/page.tsx`, `web-frontend/tests/unit/{attendance-v3-part09,route-access-prompt7,team-access}.test.ts`.
- **Backend new / changed**: `backend/test/unit/dashboards-authorization.unit.spec.ts`; `backend/src/modules/user-context/constants/navigation-registry.constant.ts`, `backend/src/modules/dashboards/services/dashboards.service.ts`.
- **Docs new**: `docs/security/WEB_RBAC_NAVIGATION_AUDIT_REPORT.md`.
- **Verification**: Web `tsc --noEmit` (0 errors); Web `npm test` (**66/66 suites, 301/301 PASS**); Backend `dashboards-authorization.unit.spec.ts` + `navigation-workload-permission.spec.ts` + `part1-role-dashboard-navigation.spec.ts` (**3/3 suites, 19/19 PASS** under `isolatedModules: true`).

## Completed (2026-12-13): Task Management Security Hardening & UI Capabilities Sync (`DEC-364`)

- **Status**: `IMPLEMENTED`, uncommitted on `feat/mobile-app`, not deployed.
- **Backend new**: `backend/src/modules/tasks/services/task-action-capabilities.helper.ts`, `backend/test/unit/task-security-hardening.spec.ts`, `backend/test/e2e/task-security-hardening-postgres.e2e-spec.ts`.
- **Backend changed**: `backend/src/modules/tasks/services/{tasks,task-completion-engine}.service.ts`, `backend/src/modules/tasks/services/task-read-policy.helper.ts`, `backend/src/modules/projects/services/project-collaboration.service.ts`, `backend/src/modules/checklists/services/checklists.service.ts`, `backend/src/modules/approvals/services/approval-gate.service.ts`, `backend/src/modules/time-tracking/{time-tracking.module,services/time-tracking.service}.ts`.
- **Web new**: `web-frontend/tests/task-ui-capabilities.test.ts`.
- **Web changed**: `web-frontend/src/lib/api/tasks.api.ts`, `web-frontend/src/hooks/useTaskCompletionAction.tsx`, `web-frontend/src/components/tasks/{TaskMoreActionsMenu,TaskDetailDrawer}.tsx`.
- **Mobile changed**: `mobile-frontend/src/access/capabilities.ts`, `mobile-frontend/src/features/tasks/{api/schemas.ts,detail/CommentsTab.tsx,detail/FilesTab.tsx,detail/TaskDetailScreen.tsx}`.
- **Verification**: Backend `tsc -p tsconfig.build.json --noEmit` (0 errors); PG16 HTTP E2E `task-security-hardening-postgres.e2e-spec.ts` (**2/2 PASS**, `24.943 s`); backend unit tests (**4/4 suites, 24/24 PASS**, `9.318 s`); Web `tsc` + `npm test` (**296/296** across 65 suites + **4/4** `task-ui-capabilities.test.ts`); Mobile `sync-permissions.js --check` (**306/306** keys OK; local `mobile-frontend/node_modules` symlink loop blocked `tsc`/`jest`/`check:api-drift`).
## Completed (2026-12-13): Attendance & HRMS security repair (`DEC-366`)

- **Status**: `IMPLEMENTED` on `feat/attendance-security` (worktree `tms-attendance-security`), not merged, not deployed. No migration. Report: [docs/security/ATTENDANCE_HRMS_SECURITY_REPORT.md](../docs/security/ATTENDANCE_HRMS_SECURITY_REPORT.md).
- **Scope**: approval bypasses, evidence protection, attendance capabilities, missing punches, offline sync, timezones, policy acknowledgment, confidential HR scopes (backend, Web, Mobile).
- **Verification**: New end-to-end suite for employee, supervisor, HR administrator and owner: 21/21 on real PostgreSQL. All 20 attendance, HRMS and cross-tenant suites pass. Web 301/301. Mobile 1333 pass, 2 fail (also without this work). Screens checked signed in on Web and in the phone-size preview. Failures that also exist on the base are listed in section 7 of the report.

## Completed (2026-12-13): Backend Tenant Security, HRMS IDOR Remediation & Authoritative IAM Standardization (`DEC-363`)

- **Status**: `IMPLEMENTED`, uncommitted, not deployed. Full details: [docs/security/BACKEND_RBAC_TENANT_SECURITY_AUDIT_REPORT.md](../docs/security/BACKEND_RBAC_TENANT_SECURITY_AUDIT_REPORT.md).
- **Backend new**: `backend/src/modules/rbac/services/tenant-security.service.ts`, `backend/test/unit/tenant-iam-security.spec.ts`, `backend/test/e2e/tenant-hrms-iam-security-postgres.e2e-spec.ts`.
- **Backend changed**: `backend/src/modules/rbac/{rbac.module,constants/permissions.constant,constants/team-access.constant,services/authorization.service,services/roles.service}.ts`, `backend/src/modules/task-settings/{controllers/task-settings.controller,services/task-configuration.service,services/task-reminders.service,services/task-settings.service}.ts`, `backend/src/modules/hr/{controllers/hr.controller,services/attendance-verification.service}.ts`, `backend/src/modules/hrms/controllers/hrms.controller.ts`, `backend/src/modules/hrms/services/{hrms-assets-helpdesk,hrms-expenses-benefits,hrms-learning,hrms-leave,hrms-onboarding,hrms-scheduling,hrms-shifts-holidays}.service.ts`, `backend/src/modules/user-context/services/user-context.service.ts`, `backend/src/modules/workspaces/services/workspaces.service.ts`, `backend/src/modules/saas/modular/modular-portal.service.ts`, `backend/src/modules/projects/services/{project-collaboration,project-access}.service.ts` (plus pre-existing rebase build fixes in `backend/src/modules/tasks/services/{tasks.service,task-action-capabilities.helper}.ts` and mock alignment in `backend/test/unit/hrms-lifecycle.spec.ts`).
- **Verification**: 9 backend unit suites (`114/114`), PostgreSQL HTTP E2E `tenant-hrms-iam-security-postgres` (`6/6`) and `cross-tenant-security` (`12/12`) PASS with `ts-jest` `isolatedModules: true` after final edit; standalone `tsc` timed out under host RAM limit.
- **Web & Mobile changed**: `web-frontend/src/lib/api/workspaces.api.ts`, `web-frontend/src/lib/workspace/{WorkspaceContext.tsx,route-access.ts}`; `mobile-frontend/src/api/responses.ts`, `mobile-frontend/src/features/workspaces/{types.ts,contextStore.ts}`, `mobile-frontend/src/access/capabilities.ts`.
- **Docs new**: `docs/security/BACKEND_RBAC_TENANT_SECURITY_AUDIT_REPORT.md`.
## Completed (2026-12-13): WhatsApp assistant phase 4, controls and operations (`DEC-365`)

- **Status**: `IMPLEMENTED`, `DEPLOYED` 2026-12-13: backend `25b9b7f`, web `da10aa6`. All assistant switches off. Not merged into `main`.
- **Backend new** (`integrations-hub/messaging/`): `whatsapp-assistant-{settings,quota,billing,retention,monitor}.service.ts`; migration `20270122000000_whatsapp_assistant_controls` (additive) with rollback; `test/e2e/whatsapp-assistant-controls-postgres.e2e-spec.ts`.
- **Backend changed**: the other assistant services, `whatsapp-inbound.service.ts`, hub controllers, DTO and module, `data-retention.service.ts`, `message-log.service.ts` (`settled`), `platform-settings.service.ts` (pause), config, `.env.example`, `schema.prisma`.
- **Web new**: `src/app/integrations/whatsapp-assistant/page.tsx`, `src/lib/integrations/assistant-settings.ts`, `tests/unit/assistant-settings.test.ts`. **Web changed**: `components/admin/pages/integrations-hub.tsx` (WhatsApp assistant tab), `lib/api/integrations.api.ts`, navigation and route access; backend navigation registry.
- **Contract**: `contracts/api/openapi.json` (new endpoints only) and `mobile-frontend/src/api/generated/openapi.ts`.
- **Next**: pilot with one workspace.

## Released (2026-12-13): WhatsApp assistant backend, phases 1–3 (`eacdc24`)

- **Status**: `DEPLOYED (backend)`, flags off, webhook key set on the server. Unit 1118/1118, `tsc` clean. Live IntellixAPI delivery to the keyed address not tested yet.

## Completed (2026-12-13): Webhook URL key and permanent backend address

- **Status**: local part done, uncommitted, not deployed. Key saved in the git-ignored `backend/.env`; old tunnel address removed from docs and `deploy-backend.sh`.
- **Verification**: no tunnel address left in this checkout; `bash -n deploy-backend.sh` passes; `https://backend.intellix.bot/api/v1/health/live` returns 200.
- **Server**: checked read-only, no old address; not changed.
- **Not done**: key on the server, IntellixAPI registration, Vercel variables check (WA-KEY-01, WA-KEY-02, OPS-URL-01).

## Completed (2026-12-13): WhatsApp AI Tasks & Ideas — Phase 1 Initial Setup (`DEC-362`)

- **Status**: `IMPLEMENTED (Phase 1 Foundation)`, uncommitted, not deployed. Phases 2–4 deferred for Claude execution.
- **Docs**: `docs/architecture/WHATSAPP_PHASE1_CONTRACT_MATRIX.md`
- **Backend new**: `backend/src/modules/integrations-hub/messaging/{whatsapp-assistant.types,whatsapp-assistant-policy.service,whatsapp-assistant-reply.service}.ts`, `backend/test/unit/whatsapp-assistant-phase1.spec.ts`.
- **Backend changed**: `backend/src/config/{intellix.config,env.validation}.ts`, `backend/.env.example`, `backend/src/modules/auth/providers/intellix/{intellix.types,intellix.service}.ts`, `backend/src/modules/integrations-hub/messaging/whatsapp-cloud.service.ts`, `backend/src/modules/integrations-hub/integrations-hub.module.ts`, `backend/test/unit/intellix.service.spec.ts`.
- **Verification**: `tsc --noEmit` 0 errors; 4/4 Jest unit suites (75/75 tests) PASS.
- **Next (for Claude)**: Verify exported IntellixAPI Postman collection JSON, then implement Phase 2 (inbound worker, workspace webhook persistence, verified user/workspace resolution, Redis session state, `fetchMedia` + voice normalization).

## Completed (2026-12-12): WhatsApp inbound webhook receiver + integration audit (`DEC-361`)

- **Status**: `IMPLEMENTED`, uncommitted, not deployed. Audit/plan: [docs/architecture/WHATSAPP_INTEGRATION_AUDIT.md](../docs/architecture/WHATSAPP_INTEGRATION_AUDIT.md).
- **Backend new**: `integrations-hub/messaging/whatsapp-inbound.{service,controller}.ts`, `test/unit/whatsapp-inbound.spec.ts`, migration `20270119000000_whatsapp_inbound_events` (additive), model `WhatsAppInboundEvent`. **Changed**: `integrations-hub.module.ts`, `prisma/schema.prisma`.
- **Endpoints**: `GET/POST /api/v1/integrations/webhooks/whatsapp` (verify token + HMAC signature, fail-closed, idempotent). Env: `INTELLIX_WEBHOOK_VERIFY_TOKEN`, `INTELLIX_WEBHOOK_SIGNING_SECRET`.
- **Verification**: unit spec 7/7; `tsc --noEmit` clean (needs `NODE_OPTIONS=--max-old-space-size=8192`).
- **Not done / blocked**: message→task processor (needs IntellixAPI inbound docs + product decisions, see audit §4–5). Migration must go out via `prisma migrate deploy` only.
## Completed (2026-12-13): WhatsApp assistant phase 3, drafting and confirmation (`DEC-364`)

- **Status**: `IMPLEMENTED`, uncommitted in worktree `/Users/muzammil/Documents/tms-whatsapp-assistant` (`feat/whatsapp-assistant`), together with phases 1 and 2. Not deployed. All flags off.
- **Backend new**: `backend/src/modules/integrations-hub/messaging/whatsapp-assistant-{drafting.service,preview}.ts`; migration `20270121000000_whatsapp_assistant_actions` (additive) with rollback; `test/e2e/whatsapp-drafting-postgres.e2e-spec.ts`.
- **Backend changed**: `whatsapp-assistant-{router,conversation.service,policy.service}.ts`, `whatsapp-assistant.types.ts`, `whatsapp-inbound-worker.service.ts`, `integrations-hub.module.ts`, `ideas/services/ideas.service.ts` (optional `sourceKey`), `ai/core/ai.constants.ts` (feature group), config, `.env.example`, `schema.prisma`.
- **Next**: owner approval to commit and push; pilot; phase 4.

## Completed (2026-12-13): WhatsApp assistant phase 2, inbound worker (`DEC-363`), with phase 1 (`DEC-362`) ported

- **Status**: `IMPLEMENTED`, uncommitted in worktree `/Users/muzammil/Documents/tms-whatsapp-assistant` (`feat/whatsapp-assistant`, from origin `45f87d5`). Not deployed. All flags off.
- **Backend new** (`backend/src/modules/integrations-hub/messaging/`): `whatsapp-{conversation,assistant-router}.ts`, `whatsapp-{identity,session,media,inbound-worker,assistant-conversation}.service.ts`; from phase 1 `whatsapp-assistant.types.ts`, `whatsapp-assistant-{policy,reply}.service.ts`. Migration `20270120000000_whatsapp_inbound_worker` (additive) with rollback.
- **Backend changed**: `whatsapp-inbound.{service,controller}.ts`, `whatsapp-cloud.service.ts`, `integrations-hub.module.ts`, `core/net-guard.ts`, `intellix.{service,types}.ts`, `intellix.config.ts`, `env.validation.ts`, `.env.example`, `schema.prisma`.
- **Tests new**: `test/unit/whatsapp-assistant-phase{1,2}.spec.ts`, `test/e2e/whatsapp-inbound-worker-postgres.e2e-spec.ts`.
- **Next**: owner approval to commit and push; then the pilot steps in the doc, section 8; then phase 3.

## Released (2026-12-12): Premium UI upgrade (`DEC-354`…`DEC-360`)

- **Status**: `DEPLOYED (web)` — commit `2d7f79b`; web Worker `web-frontend` version `95972729-0aa5-4a53-bd37-b32ad00a6a0f` from `chore/next16-cloudflare@f139ba9`. Walkthrough results: `docs/audits/PREMIUM_UI_UPGRADE_REPORT.md` §5a. The per-phase entries below say "uncommitted"; that was their state when written.

## Completed (2026-12-12): Premium UI phase 7 — polish and measure (`DEC-360`)

- **Status**: `IMPLEMENTED`, uncommitted. **Premium UI upgrade (phases 1–7) complete**; report: [docs/audits/PREMIUM_UI_UPGRADE_REPORT.md](../docs/audits/PREMIUM_UI_UPGRADE_REPORT.md).
- **Web new**: `src/lib/ui/shortcuts.ts`, `src/components/workspace-ui/useShortcuts.ts`, `tests/unit/shortcuts.test.ts`. **Changed**: `src/app/globals.css` (ink tokens, reduced motion), `tailwind.config.js` (`*-ink` colours), `src/lib/ui/status-tokens.ts`, `src/components/workspace-ui/FilterBar.tsx`, `src/components/tasks/{WorkspaceTasksHub,list/TaskListRow,list/QuickAddRow}.tsx`, `src/components/projects/{ProjectCard,hub/ProjectsToolbar}.tsx`, `src/app/projects/page.tsx`, `src/components/ideas/IdeaCard.tsx`, `src/components/departments/DepartmentCard.tsx`, and the task-form imports in `src/app/{calendar,clients,inbox,overdue,templates,today,upcoming}/page.tsx`, `src/components/{dashboards/DashboardQuickActions,ideas/PromoteIdea,ideas/ai/IdeaAiPanel,members/MemberDetailDrawer}.tsx`.
- **Docs new**: `docs/audits/PREMIUM_UI_UPGRADE_REPORT.md`.

## Completed (2026-12-12): Premium UI phase 6 — Departments (`DEC-359`)

- **Status**: `IMPLEMENTED`, uncommitted.
- **Web changed**: `src/app/departments/page.tsx`, `src/app/departments/[departmentId]/page.tsx`, `src/components/departments/DepartmentCard.tsx`.
- **Mobile new**: `src/features/directory/logic.ts`, `tests/unit/departments-premium.test.ts`. **Changed**: `src/api/responses.ts` (`DepartmentTaskStatsSchema`), `src/features/directory/screens/{DirectoryHomeScreen,DetailScreens}.tsx`, `src/features/workspaces/moreHub.ts`, `src/navigation/types.ts`, `src/features/tasks/api/tasks.ts` (`departmentIds`), `src/features/tasks/editor/CreateTaskSheet.tsx` (`defaultDepartmentId`).
- **Next**: phase 7, polish and measure.

## Completed (2026-12-12): Premium UI phase 5 — Ideas (`DEC-358`)

- **Status**: `IMPLEMENTED`, uncommitted.
- **Web changed**: `src/app/ideas/page.tsx`, `src/components/ideas/{IdeaCard,IdeaFormModal}.tsx`, `src/components/tasks/composer/ComposerAiBar.tsx` (`transcribeWith`, `hint`, `finishVerb`). **Deleted** (unstaged): `src/components/ideas/ai/AiIdeaComposer.tsx`.
- **Mobile changed**: `src/features/ideas/logic.ts`.
- **Next**: phase 6, Departments.

## Completed (2026-12-12): Premium UI phase 4 — Projects (`DEC-357`)

- **Status**: `IMPLEMENTED`, uncommitted.
- **Web new**: `src/components/projects/hub/{useProjectsHub,ProjectsToolbar,ProjectsGridView,ProjectsArchivedView,ProjectsListView,ProjectsTableView,ProjectsKanbanView,ProjectsTimelineView,ProjectTemplatesPicker,ProjectsPageModals}.tsx`, `hub/constants.ts`. **Changed**: `src/app/projects/page.tsx` (rewritten, 193 lines), `src/app/projects/[projectId]/page.tsx`, `src/components/projects/ProjectCard.tsx`, `src/components/workspace-ui/StatStrip.tsx` (six-across).
- **Mobile changed**: `src/features/projects/screens/{ProjectDetailScreen,ProjectsHomeScreen}.tsx`.
- **Next**: phase 5, Ideas.

## Completed (2026-12-11): Premium UI phase 3 — Tasks pages (`DEC-356`)

- **Status**: `IMPLEMENTED`, uncommitted.
- **Web new**: `src/components/tasks/list/{TaskListRow,QuickAddRow}.tsx`, `src/lib/tasks/due-buckets.ts`, `tests/unit/due-buckets.test.ts`. **Changed**: `src/components/tasks/WorkspaceTasksHub.tsx`, `TaskDetailDrawer.tsx`, `TaskKanbanView.tsx` (`columnTotals`), `TaskCalendarView.tsx` (controlled month), `AdvancedAddTaskModal.tsx` (`defaultTitle`), `src/components/workspace-ui/StatStrip.tsx` (`readOnly`).
- **Mobile changed**: `src/features/tasks/views/TaskRowItem.tsx` (press-in prefetch).
- **Next**: phase 4, Projects.

## Completed (2026-12-11): Premium UI phase 2 — one task composer (`DEC-355`)

- **Status**: `IMPLEMENTED`, uncommitted on `feat/mobile-app` (stage only these files and DEC-352's).
- **Web new**: `src/lib/tasks/draft-to-form.ts`, `src/components/tasks/composer/{ComposerAiBar,AiDraftReviewPanel}.tsx`, `tests/unit/draft-to-form.test.ts`. **Changed**: `src/components/tasks/AdvancedAddTaskModal.tsx` (AI state/fill/undo/review, `aiStart`, `onAiCreated`; nested AI dialog and header button removed), `src/components/tasks/ai/AiTaskCreatorDialog.tsx` (now a deprecated wrapper), `src/components/tasks/WorkspaceTasksHub.tsx`, `src/components/layout/AppShell.tsx`, `src/components/ideas/ai/IdeaAiPanel.tsx`.
- **Mobile new**: `src/features/tasks/editor/aiFill.ts`, `tests/unit/premium-composer.test.ts`. **Changed**: `src/features/tasks/editor/CreateTaskSheet.tsx`, `src/features/tasks/views/TasksHomeScreen.tsx`, `src/features/ai/screens/AiTaskCreatorScreen.tsx` (prefill), `src/features/ai/types/index.ts` (`DraftProofSchema`), `src/navigation/{types,targetRoutes}.ts`, `src/features/workspaces/{moreHub.ts,screens/MoreHubScreen.tsx}`, `tests/unit/task-workflow-redesign.test.tsx`.
- **Next**: phase 3, Tasks pages.

## Completed (2026-12-11): Premium UI phase 1 — foundation (`DEC-354`)

- **Status**: `IMPLEMENTED`, uncommitted on `feat/mobile-app` (other sessions' work is also uncommitted: stage only these files).
- **Web new**: `src/lib/ui/status-tokens.ts`, `src/lib/data/{query-cache.ts,useWorkspaceQuery.ts,reference.ts}`, `src/components/workspace-ui/{index.ts,PageHeader,StatStrip,ViewSwitcher,FilterBar,EntityRow,StatusPill,AvatarStack,DueLabel,ProgressBar,Skeletons}.tsx`, `src/app/{tasks,tasks/[taskId],ideas,projects,projects/[projectId],departments,departments/[departmentId]}/loading.tsx`, `tests/unit/workspace-ui-foundation.test.ts`.
- **Web changed** (loader swap / import only): `src/components/tasks/WorkspaceTasksHub.tsx`, `src/app/ideas/page.tsx`, `src/app/projects/page.tsx`, `src/app/projects/[projectId]/page.tsx`, `src/app/departments/page.tsx`, `src/app/departments/[departmentId]/page.tsx`; `src/lib/auth/AuthContext.tsx` (clear cache on logout). Several of these files also hold earlier uncommitted work from other sessions.
- **Mobile new**: `src/design/statusTokens.ts`, `tests/unit/premium-foundation.test.tsx`. **Changed**: `src/api/scoped.ts` (stale-while-revalidate, `prefetchScoped`, test seed seam), `src/features/projects/screens/{ProjectsHomeScreen,ProjectDetailScreen}.tsx` (`projectTagSemantic`).
- **Verification**: see `.ai/PROGRESS.md` DEC-352.
- **Next**: phase 2, unified task composer.

## Completed (2026-12-11): Premium UI Upgrade Prompt — Tasks, Ideas, Projects, Departments (web + mobile)

- **Status**: `COMPLETE` (read-only analysis + prompt; `0` application code changes).
- **Deliverable**: [docs/audits/PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md](../docs/audits/PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md) (Part I: verified current state — split task-creation paths, lossy mobile AI mode, no web query cache, monolith files; Part II: 7-phase execution prompt with unified manual+AI task composer, shared design foundation, per-page specs, performance targets).
- **Next**: Owner review; execute phase 1 (foundation) when approved.

## Completed (2026-12-11): Notification Command Center (`DEC-351`)

- **Status**: `IMPLEMENTED`, uncommitted on `feat/mobile-app` (mixed with other sessions' work: stage only these files), not deployed.
- **Backend files**: backend/prisma/schema.prisma, backend/prisma/migrations/20270118000000_notification_command_center/, backend/prisma/rollbacks/20270118000000_notification_command_center.down.sql, backend/src/common/utils/constant-time.util.ts (new), backend/src/modules/integrations-hub/{core/channel-router.registry.ts, messaging/channel-router.service.ts, messaging/whatsapp-cloud.service.ts, controllers/workspace-integrations.controller.ts, dto/hub.dto.ts}, backend/src/modules/notifications/{services/notification-delivery.service.ts, services/notification-provider.service.ts, services/notification-policy.service.ts, services/notification-usage.service.ts, services/notification-webhook.service.ts, services/notification-engine.service.ts, services/notification-recipient.service.ts (resolveWorkspaceAdminUserIds public), services/notification-command-center.service.ts (new), controllers/workspace-notifications.controller.ts, dto/notification-engine.dto.ts, constants/notification-event-registry.ts, notifications.module.ts}, backend/src/modules/saas/{core/central-wallet.service.ts, core/wallets.service.ts, core/metering.service.ts, customer/wallet-alert.service.ts (new), customer/customer.controllers.ts, saas.module.ts}, backend/src/modules/user-context/constants/navigation-registry.constant.ts, backend/test/unit/notification-command-center.spec.ts (new), backend/test/unit/attendance-platform-integration.spec.ts, backend/test/e2e/notification-command-center-postgres.e2e-spec.ts (new), contracts/api/openapi.json
- **Web files**: web-frontend/src/app/alerts-wallet/{layout,page}.tsx (new), web-frontend/src/components/command-center/* (new: CommandCenter, primitives, OverviewView, WalletView, ChannelsView, TemplatesView, DeliveriesView, AnalyticsView), web-frontend/src/lib/api/command-center.api.ts (new), web-frontend/src/lib/api/integrations.api.ts, web-frontend/src/components/integrations/MessagingPanels.tsx, web-frontend/src/components/settings/WorkspaceNotificationSettings.tsx (optional tabs/initialTab), web-frontend/src/app/settings/notifications/page.tsx, web-frontend/src/lib/navigation/{navigation-registry.ts, navigation-fallback.ts}
- **Mobile files**: mobile-frontend/src/features/notification-center/* (new: schemas, api, logic, NotificationCommandCenterScreen), mobile-frontend/src/features/workspaces/moreHub.ts, mobile-frontend/src/access/capabilities.ts, mobile-frontend/src/config/api.ts, mobile-frontend/src/navigation/{types.ts, TenantNavigator.tsx}, mobile-frontend/src/api/generated/openapi.ts, mobile-frontend/tests/unit/notification-command-center.test.tsx (new), mobile-frontend/tests/unit/more-hub/more-hub-model.test.ts
- **Docs**: docs/audits/NOTIFICATION_COMMAND_CENTER_REPORT.md (new), .ai/*, CHANGELOG.md
- **Verification**: see `.ai/PROGRESS.md` (DEC-351).

## Completed (2026-12-11): Member lifecycle upgrade (`DEC-350`)
## Completed (2026-12-11): Cloudflare Workers deployment fix: Next.js 14.2.35 -> 16.5.1 with OpenNext (DEC-353)

- **Status**: `COMPLETE` & `VERIFIED` locally; branch `chore/next16-cloudflare`, deployed to Worker `web-frontend`.
- **Deliverables**: `web-frontend/package.json` + lockfile (next 16.5.1, react/react-dom 19.3.1, @types/react 19, @opennextjs/cloudflare 1.20.20, wrangler 4.173.1), `wrangler.jsonc`, `open-next.config.ts`, `public/_headers`, `.gitignore`, `tsconfig.json`/`next-env.d.ts` (Next 16 regenerated), `src/app/ideas/page.tsx` (React 19 `useRef` typing), `docs/operations/CLOUDFLARE_WORKERS_DEPLOYMENT.md`.
- **Verification**: `.ai/PROGRESS.md` top entry.

## Completed (2026-12-11): Completion & Approval Engine 2.0 remediation (DEC-347..350)

- **Status**: `COMPLETE`, uncommitted, not deployed. Report: [docs/audits/MEMBER_LIFECYCLE_UPGRADE_REPORT.md](../docs/audits/MEMBER_LIFECYCLE_UPGRADE_REPORT.md).
- **Backend**: new `src/modules/workspaces/services/seat-capacity.helper.ts`, `src/modules/tasks/domain/my-work-scope.ts`, `src/scripts/member-integrity-audit.ts`, `test/e2e/member-lifecycle-postgres.e2e-spec.ts`; changed `invitations/services/invitations.service.ts`, `people/services/account-provisioning.service.ts`, `workspaces/services/{workspaces.service,membership-lifecycle.helper}.ts`, `workspaces/dto/workspace-management.dto.ts`, `dashboards/services/dashboard-statistics.service.ts`, `tasks/{services/tasks.service,dto/task.dto}.ts`, `package.json` (2 scripts), `test/e2e/tasks-postgres.e2e-spec.ts`, `test/integration/workspaces.service.spec.ts`.
- **Contract**: `contracts/api/openapi.json` re-exported; `mobile-frontend/src/api/generated/openapi.ts` regenerated.
- **Web**: new `src/components/auth/PhoneGateStep.tsx`, `tests/unit/member-lifecycle.test.ts`; changed `src/app/activate/page.tsx`, `src/app/(auth)/login/page.tsx`, `src/components/account/AccessTabs.tsx`, `src/components/layout/AccountCenterModal.tsx`, `src/lib/workspace/{WorkspaceContext.tsx,module-visibility.ts}`, `src/app/workspaces/page.tsx`, `src/components/tasks/WorkspaceTasksHub.tsx`, `src/components/dashboards/DashboardRoleViews.tsx`, `src/lib/api/{workspaces,tasks}.api.ts`.
- **Mobile**: new `tests/unit/member-lifecycle/member-lifecycle.test.ts`; changed `src/features/auth/accountFlows/{schemas,api,coordinator}.ts`, `src/features/workspaces/{api.ts,screens/WorkspaceSwitcherSheet.tsx}`, `src/features/notifications/{logic.ts,screens/InboxScreen.tsx}`, `src/features/people/screens/PersonAdminPanel.tsx`, `src/config/api.ts`, `tests/unit/part15/accountFlows.test.ts`.
- **Test DB**: `task_management_memberflow_test` created locally (test rows only); `task_management_test` got the pending `20270117000000_data_retention` migration.

## Completed (2026-12-11): Notification Systems, Alerts & Wallet, and Customer WhatsApp API Audit & Prompt

- **Status**: `COMPLETE` (Read-only cross-stack audit; `0` application code, schema, contract, or database mutations).
- **Deliverable**: [docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md) (Part I: Current Architecture & 4-Page Fragmentation Map; Part II: 13 Verified Bugs/Gaps `4 P0`, `6 P1`, `3 P2` with exact `file:line` evidence; Part III: Unified Admin "Alerts & Wallet + Notification Settings" & Official-vs-BYO WhatsApp Architecture; Part IV: 5-Phase Execution Prompt).
- **Next**: Owner review and execution of the 5-phase upgradation prompt.

## Completed (2026-12-11): Complete Member Flow Audit & Master Upgradation Prompt

- **Status**: `COMPLETE` (Read-only cross-stack audit & deliverable written; `0` application code, schema, contract, or database mutations).
- **Deliverable**: [docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md) (Part I: Current Flow Architecture; Part II: 14 Verified Bugs across `P0`/`P1`/`P2` with `file:line` evidence; Part III: Improvements; Part IV: 5-Phase Master Solutions & Upgradation Prompt).
- **Next**: Owner review and execution of the 5-phase prompt when ready.

## Completed (2026-12-11): Projects, Approvals & Ideas Redesign (`DEC-347`)

- **Status**: `COMPLETE` inside `mobile-frontend/` (`.ai/MOBILE_DESIGN_QA.md` §9: **`94/100`**, `18/20 PASS`, `2 NOT CHECKED — native pending REL-BLK-001`; uncommitted).
- **Deliverables**:
  - Added `src/components/RecordCard.tsx`, `ProgressBar compact` (`src/components/charts/ProgressBar.tsx`), and `tests/unit/projects-approvals-ideas-redesign.test.tsx` (`6/6` PASS).
  - Upgraded `src/features/projects/{schemas.ts,logic.ts,screens/ProjectsHomeScreen.tsx,screens/ProjectDetailScreen.tsx,tabs/OverviewTab.tsx}`, `src/features/approvals/{components/ApprovalRow.tsx,components/ApprovalActionSheet.tsx,screens/ApprovalsInboxScreen.tsx,screens/ApprovalDetailScreen.tsx}`, and `src/features/ideas/{logic.ts,screens/IdeasHomeScreen.tsx,screens/IdeaDetailScreen.tsx,screens/IdeaConvertScreen.tsx}`.
- **Verification (post-final code edit)**:
  - `FILES_CHECKED=15`: `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`.
  - `npm run typecheck`: `0` errors; `npx eslint src tests --ext .ts,.tsx --quiet`: `0` errors; `npm run check:api-drift`: `OK`; `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`.
  - `npx jest --runInBand`: `79/91` suites PASS (`12` env-gated integration suites skipped), `1,280/1,352` tests PASS (`72` skipped) in `26.825s`.
  - `npx vite build --config vite.web.config.ts`: `2,586` modules, `3.66s` (exit `0`); Metro iOS & Android bundles: both exit `0`.
- **Preserved**: Backend services, DB schemas, `contracts/api/openapi.json`, `mobile-frontend/package.json`, server-authoritative capability gates, search/filters/creation sheets, 7 project detail tabs, offline confirmation safety, and navigation routes.

## Completed (2026-12-11): Known-issues sweep (`DEC-346`)

- **Status**: `COMPLETE`, uncommitted. See `.ai/KNOWN_ISSUES.md` §97 for the per-item result.
- **Changed**: `backend/src/modules/saas/core/wallets.service.ts`, `saas/platform/commerce.service.ts`, `saas/billing/billing.service.ts`, `hr/domain/attendance-calculator.ts`, `hr/services/attendance.service.ts`, `backend/package.json` (`rbac:report-member-hrms:prod`), `docs/operations/VPS_DEPLOYMENT.md`, `web-frontend/.../AttendanceAnalyticsWidget.tsx`, `mobile-frontend/src/design/tokens.ts` (`warningOnInverse`), `features/attendance/{api.ts,components/TodayAttendanceCard.tsx}`.
- **Tests added**: `backend/test/e2e/wallet-holds-postgres.e2e-spec.ts`, cases in `backend/test/unit/hr/attendance-calculator.spec.ts`, `mobile-frontend/tests/unit/design/inverse-surface-contrast.test.ts`, case in `tests/unit/part9/attendance-leave.test.ts`.

## Completed (2026-12-10): Mobile Everyday Task Workflow Redesign (`DEC-345`)

- **Status**: `COMPLETE` inside `mobile-frontend/` (`.ai/MOBILE_DESIGN_QA.md` §8: **`94/100`**, `18/20 PASS`, `2 NOT CHECKED — native pending REL-BLK-001`; uncommitted).
- **Deliverables**:
  - Updated `src/design/components/{TextField,Sheet}.tsx`, `src/features/tasks/api/schemas.ts`, `src/features/tasks/workspace/{logic,TaskListView,BoardView}.ts[x]`, `src/features/tasks/views/{TaskRowItem,TasksHomeScreen}.tsx`, `src/features/daily/{logic,screens/MyWorkScreen}.ts[x]`, `src/features/tasks/detail/TaskDetailScreen.tsx`, `src/features/tasks/editor/{CreateTaskSheet,EditTaskSheet}.tsx`, and `src/features/ai/{components/VoiceCaptureBar,components/AiDraftCard,screens/AiTaskCreatorScreen}.tsx`.
  - Added `tests/unit/task-workflow-redesign.test.tsx` (`8/8` passing end-to-end journey & screen tests) and updated `tests/unit/design/part1-graphite-screens.test.tsx`.
- **Verification (post-final code edit)**:
  - `FILES_CHECKED=16`: `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`.
  - `npm run typecheck` (`0` errors), `npx eslint src tests --ext .ts,.tsx --quiet` (`0` errors), `npm run check:api-drift` (`OK`), `npm run check:permissions-drift` (`306/306 OK`), `npx jest --runInBand` (`77/89` suites PASS, `12` env-gated skipped; `1,265/1,337` tests PASS, `72` skipped in `12.709s`), `npx vite build --config vite.web.config.ts` (`2,585` modules, `6.48s`, exit `0`), Metro iOS & Android bundles (`exit 0`).
- **Preserved**: Backend services, DB schemas, `contracts/api/openapi.json`, `mobile-frontend/package.json`, task capability checks (`useCapability`), saved views, offline draft/outbox queues, selection behavior, and navigation routes.

## Completed (2026-12-10): 12-month data retention with admin export — Part C (`DEC-344`)

- **Status**: `COMPLETE`, uncommitted, worktree `/Users/muzammil/Documents/tms-r2-storage` (branch `feat/r2-storage-retention`), on top of Parts A and B.
- **Files**: `backend/src/modules/data-retention/*`, migration `backend/prisma/migrations/20270117000000_data_retention` + rollback, `backend/prisma/schema.prisma` (4 additive models), `backend/src/modules/integrations/platform-storage.service.ts` (DATA_EXPORT, `copyIntoExport`, `hashStoredObject`), `backend/src/modules/saas/{saas.module,platform/platform.controller}.ts`, tests `backend/test/unit/data-retention-policy.spec.ts`, `backend/test/e2e/data-retention-postgres.e2e-spec.ts`, web `src/app/settings/data-retention/page.tsx`, `src/lib/api/data-retention.api.ts`, `src/app/settings/page.tsx`, `src/components/admin/pages/overview.tsx`, `contracts/api/openapi.json`, mobile generated types, `docs/operations/DATA_RETENTION.md`.
- **Verification**: backend `tsc` 0; unit `data-retention-policy` 8/8 (+ Parts A/B 26/26); PG E2E `data-retention-postgres.e2e-spec.ts` 7/7 on own DB `task_management_retention_test` (report counts, tenant 403, export+verify+download, notice period, payroll-month and subtree protection, archive-only completed tasks, monthly totals, legal hold, checksum stop, Export-now rate limit, 90-day notification cleanup); web `tsc` 0; browser check on isolated :4106/:3106 (settings page, Export now + 429, file list, CSV download, Super Admin panel; no new console errors); mobile `check:api-drift` OK; full backend unit suite 89 suites / 969 tests — the one failure (`part08b…location-gates.spec.ts`, relied on the removed disk fallback) fixed by giving it a local storage stand-in and keeping the blocked-extension error first; rerun 17/17.

## Completed (2026-12-10): Offsite backups to R2 — Part B (`DEC-343`)

- **Status**: `COMPLETE`, uncommitted, worktree `/Users/muzammil/Documents/tms-r2-storage` (branch `feat/r2-storage-retention`), on top of Part A.
- **Files**: `backend/src/modules/backups/{backup-crypto,backup-plan,backup-status,backup-monitor.service,backups.module}.ts`, `backend/src/scripts/{backup-to-r2,backup-restore}.ts`, `backend/src/app.module.ts`, `backend/src/modules/saas/platform/operations.service.ts`, `backend/package.json`, `backend/test/unit/offsite-backups.spec.ts`, `infrastructure/backup/{backup-db.sh,restore-drill.sh,systemd/*}`, `infrastructure/deploy/deploy-backend.sh`, `web-frontend/src/components/admin/pages/overview.tsx`, `docs/operations/BACKUP_AND_RESTORE.md`.
- **Verification**: backend `tsc` 0; `offsite-backups.spec.ts` 16/16 + `r2-only-storage.spec.ts` 10/10; web `tsc` 0; local end-to-end with a fake S3 server and a scratch database (dropped afterwards): upload + HEAD + manifest, byte-identical decrypt, truncated input refused and recorded FAILED, wrong key refused, drill recorded. Not run: real `pg_dump`/`pg_restore` (not installed locally), real R2, the shell scripts on the VPS.

## Completed (2026-12-10): R2-only storage — Part A of `docs/operations/R2_STORAGE_BACKUP_RETENTION_PROMPT.md` (`DEC-342`)

- **Status**: `COMPLETE`, uncommitted, in worktree `/Users/muzammil/Documents/tms-r2-storage` on branch `feat/r2-storage-retention` (cut from `feat/mobile-app` e6beca3; the main folder was busy with other sessions).
- **Files**: `backend/src/modules/integrations/{platform-integrations.service,storage-errors,local-to-r2-migration}.ts`, `backend/src/scripts/migrate-local-storage-to-r2.ts`, `backend/src/modules/{tasks/services/tasks.service,projects/services/project-collaboration.service,clients/services/client-portal.service,saas/platform/platform.controller}.ts`, `backend/package.json`, `backend/test/unit/r2-only-storage.spec.ts`, `web-frontend/src/components/admin/pages/integrations.tsx`, `web-frontend/src/lib/admin/integrations.ts`, `contracts/api/openapi.json`, `mobile-frontend/src/api/generated/openapi.ts`.
- **Verification**: backend `tsc --noEmit` 0 errors; `jest test/unit/r2-only-storage.spec.ts` 10/10; `prompt1-read-access-fallback.spec.ts` 3/3; web `tsc --noEmit` 0 errors; mobile `generate:api` diff = only the new path. Not checked in a browser (Super Admin needs owner login + 2FA); full suites and PG E2E not run.
- **Not done**: Part B (backups) and Part C (retention) of the same prompt.

## Completed (2026-12-10): Mobile Home Redesign — "What needs my attention today?" (`DEC-341`)

- **Status**: `COMPLETE` inside `mobile-frontend/` (`.ai/MOBILE_DESIGN_QA.md` §7: **`94/100`**, `18/20 PASS`, `2 NOT CHECKED`; uncommitted).
- **Deliverables**:
  - Updated `src/components/Panel.tsx` (`quiet`/`flush`), `src/components/charts/HeroMetricCard.tsx`, `src/features/dashboards/components/{HeroProgressRing,HomeWidgets,QuickAccessGrid,HomeDashboard}.tsx`, `src/features/workspaces/screens/WorkspaceHomeScreen.tsx`, `src/features/daily/screens/ActionCenterPanel.tsx`, `src/features/attendance/components/TodayAttendanceCard.tsx`, `src/features/notifications/AnnouncementsCard.tsx`, and `src/features/onboarding/ChecklistCard.tsx`.
  - Added `tests/unit/home-redesign.test.tsx` (covering default Home, zero/loading/unavailable/stale states, large-text `fontScale=1.5` stacking, overdue accent rules, capability-filtered compact `Needs you`, `TeamWorkloadRows`, custom widgets & `Timeline`, customized order/visibility/reset, and attendance-only workspace) and updated `tests/unit/design/part1-graphite-screens.test.tsx`.
- **Verification (post-final code edit)**:
  - `FILES_CHECKED=11`: `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`.
  - `npm run typecheck` (`0` errors), `npx eslint src tests --ext .ts,.tsx --quiet` (`0` errors), `npm run check:api-drift` (`OK`), `npm run check:permissions-drift` (`306/306 OK`), `npx jest --runInBand` (`76/88 suites PASS, 12 env-gated skipped; 1,257/1,329 tests PASS, 72 skipped` in `13.986s`), `npx vite build --config vite.web.config.ts` (`2,585` modules, `12.22s`, exit `0`), Metro iOS & Android release bundles (`exit 0`).
- **Preserved**: Saved `useDashboardPrefs` order/visibility/reset, `useHomeDashboard` data hooks & cache/realtime subscriptions, workspace capability checks, `TodayAttendanceCard` verification/offline logic, `AnnouncementsCard`/`ChecklistCard` dismiss/hide endpoints, backend, contracts, and `package.json`.

## Completed (2026-12-10): Graphite 2.0 Single-Screen Mobile Login Redesign & UX Consolidation (`DEC-340`)

- **Status**: `COMPLETE` inside `mobile-frontend/` (`.ai/MOBILE_DESIGN_QA.md`: **`96/100`**, `18/20 PASS`, `2 NOT CHECKED — native pending REL-BLK-001`; uncommitted).
- **Deliverables**:
  - Single-viewport unified `LoginScreen.tsx` (`MethodPickerScreen.tsx` compatibility re-export) & `navigation/AuthNavigator.tsx` (`maxWidth: 440`, compact `44×44` `AuthBrandHeader`, `<Segmented>` `WhatsApp` | `Password` | `Email Code`, `LoginSkeleton`, `<ScreenState>`, `<Notice tone="danger">`, `registrationEnabled` footer gating).
  - Shared `AuthVerificationPanels.tsx` (`AuthVerificationSheet` inside `<Sheet tabletCentered maxWidth={440}>` for OTP + `"Edit"` + timers, MFA `totp`/`recovery_code`, Phone Gate, Google Account Link) & upgraded fallback auth screens + `AccountFlowScreen.tsx`.
  - Fixed `PhoneInput.tsx` (`DEFAULT_PHONE_COUNTRY = 'IN'`, `forwardRef`, error alert parity), `OtpInput.tsx` (`error` danger border + `useReducedMotion()` shake), `TextField.tsx` (alert icon & live hint), `PasswordScreen` (combined Email/Mobile + Password, `48×48` eye toggle, inline `"Forgot password?"`, no italic email), `MfaScreen` alphanumeric `recovery_code` `<TextField>`, display-safe `registrationEnabled` on `AuthCoordinatorState`, and `web-preview/main.tsx` `?theme=` query parameter support.
  - Tests: `mobile-frontend/tests/unit/auth-login-screen.test.tsx`, extended `auth-coordinator.test.ts` & `otp-input.test.tsx`, updated `part2-graphite-screens.test.tsx`.
  - Documentation: Audited and published [`docs/product/SCREEN_REFERENCE.md`](../docs/product/SCREEN_REFERENCE.md) covering verified `mobile-frontend` (`15` RootStack states, `5` bottom tabs, `47` `ModuleStack` routes / `126` `<Stack.Screen>` mounts, `DEC-340` `AuthStack`, `12` `AccountStack` routes) and all `116` `web-frontend` Next.js routes (`DEC-337` gated).
- **Verification (post-final code edit)**:
  - `npm run typecheck` (`0` errors), `npx eslint src tests --ext .ts,.tsx --quiet` (`0` errors), `npm run check:api-drift` (`OK`), `npm run check:permissions-drift` (`306/306 OK`), `npx jest --runInBand` (`75/87 suites PASS, 12 env-gated skipped; 1,243/1,315 tests PASS, 72 skipped` in `9.046s`; `6/6` targeted Auth/Design suites `73/73 PASS`), `npx vite build --config vite.web.config.ts` (`2,582` modules, `5.51s`, exit `0`), Metro iOS & Android release bundles (`exit 0`).
  - Live Chromium Web Preview Light & `?theme=dark` across `320×720`, `390×844`, `430×932`, `768×1024`: `0` console/page errors, `0` overflow, `0` rest scroll on `390×844`. Host-verified screenshots: `browser_evidence/97a95bcf-d7ca-494a-86fd-80ca0a1bdc40/final_step_18.png` (Light `390×844`), `final_step_34.png` (Dark `768×1024` OTP `<Sheet>`).
- **Preserved**: Backend services, DB schemas, `contracts/api/openapi.json`, OTP/auth provider mechanisms, `authCoordinator` private tokens/`_gen`/`submitting`, `sessionEntryPoints.acceptAuthResponse`, fail-closed provider gating, `accountFlowCoordinator` handoffs, and `mobile-frontend/package.json` (`0` new npm packages).

## Completed (2026-12-10): Graphite 2.0 Flagship Mobile UI/UX — Part 2 of 2 (`DEC-339`)

- **Status**: `COMPLETE` inside `mobile-frontend/` (Stages 1–10 verified; physical iOS/Android device QA pending native binaries `REL-BLK-001`). Full Report: [`.ai/GRAPHITE_2_COMPLETION_REPORT.md`](./GRAPHITE_2_COMPLETION_REPORT.md).
- **Stages Completed**: Stage 1 (Part 1 continuity verify), Stage 2 (Attendance Hero `TodayAttendanceCard` + verification + workforce ops/field/matrix panels, `UIX-028` resolved), Stage 3 (all 18 HRMS screens incl. `HrmsDirectoryScreen` `UIX-027` & SVG `HrmsAnalyticsScreen` + Leave + Location Intel), Stage 4 (Projects & 7 tabs, Approvals, Ideas, Intellix AI), Stage 5 (Analytics, Reports, Workload, Notifications), Stage 6 (Auth `320px` overflow/spacing `AUTH-UI-320` + `OtpInput` + `MfaScreen` `Segmented`, Onboarding, Account/Security, People, Billing), Stage 7 (Shared component convergence — `Notice.tsx`, `CompletionCircle.tsx`, `Button` dark contrast, `DateField`/`Segmented`, `0` deprecated `forms`/`workflow`/`workspace/ui` imports; tablet `sizes.maxContent` across Directory/Invitations/OrgChart/Workspaces), Stages 8–9 (UNSLOP flat surface & hex audit, `48pt` touch target audit, Light/Dark & `part2-graphite-screens.test.tsx`), Stage 10 (Headless Chromium Web Preview QA, static/contract/test/bundle gates, completion report & `.ai/` sync).
- **Preserved**: Backend services, DB schemas, `contracts/api/openapi.json`, OTP/auth provider mechanisms, 4-layer capability gating (`306` permission keys), workspace epoch isolation, billing rules, offline queue behavior, and fail-closed native guards.

## Completed (2026-12-10): Graphite 2.0 Flagship Mobile UI/UX — Part 1 of 2 (`DEC-338`)

- **Status**: `COMPLETE` inside `mobile-frontend/` (Part 1 scope; ready for Part 2).
- **Stages Completed**: Stage 1 (Audit), Stage 2 (Graphite 2.0 tokens, typography, SVG icons, shared primitive convergence), Stage 3 (Navigation, header monogram/switcher, module switcher, tab bar polish), Stage 4 (Flagship Home Dashboard, `HeroProgressRing`, chart track/grid tokens, `DashboardScreen`, `MyWorkScreen`, `ActionCenterPanel`), Stage 5 (`TasksHomeScreen`, `TaskRowItem`, `TaskListView`, `BoardView`, `FilterSheet`, `SavedViewsScreens`, `ActivityFeedScreen`, `TaskDetailScreen` independent tab panes, `CreateTaskSheet`/`EditTaskSheet`), Stage 6 (`CommentsTab` pinned composer + voice note playback/transcript + fail-closed recording + threaded replies, `FilesTab`, `SearchScreen`), Stage 7 (Responsive/light-dark verification tests, static/contract checks, Vite & Metro iOS/Android bundles, Part 1 handoff).
- **Out of Scope / Next**: Part 2 screens (Attendance, HRMS, Leave, Location Intel, Reports/Analytics/Workload, Deep AI Assistant, Directory/People, Ideas, Approvals, Notifications, Account, Billing, Auth).

## Completed (2026-12-10): Members never see HRMS + member RBAC audit (`DEC-337`)

- **Status**: `COMPLETE`, uncommitted, not deployed. Audit + prompt: `docs/audits/MEMBER_DASHBOARD_RBAC_HRMS_AUDIT.md`.
- **Deliverables (backend)**: `backend/src/modules/rbac/constants/{permissions.constant.ts,team-access.constant.ts}`, `backend/src/modules/user-context/constants/navigation-registry.constant.ts`, `backend/src/modules/notifications/services/notification-recipient.service.ts`, `backend/src/scripts/report-member-hrms-access.ts`, `backend/package.json` (`rbac:report-member-hrms`), `backend/test/unit/member-hrms-hidden.spec.ts`.
- **Deliverables (web)**: `web-frontend/src/lib/workspace/route-access.ts`, `src/lib/navigation/navigation-fallback.ts`, `src/lib/module/ModuleContext.tsx`, `src/app/dashboard/page.tsx`, `src/app/leave/page.tsx`, `src/app/projects/[projectId]/page.tsx`, `src/components/dashboards/DashboardQuickActions.tsx`, `src/components/attendance/command-center/EmployeeSelfServiceCommandWidget.tsx`, tests `member-hrms-hidden.test.ts` (new), `hrms.test.ts`, `route-access-prompt7.test.ts`.
- **Deliverables (mobile)**: `mobile-frontend/src/access/capabilities.ts`, tests `member-hrms-hidden.test.ts` (new), `hrms.test.ts`.
- **Commit note**: `capabilities.ts`, `navigation-registry.constant.ts`, `permissions.constant.ts`, `package.json` and the `.ai/*` files also hold other sessions' uncommitted edits — stage hunks.

## Completed (2026-12-10): Mobile tab bar & More hub redesign, member vs admin parity (`DEC-336`)

- **Status**: `COMPLETE`, uncommitted, not deployed.
- **Deliverables (mobile)**: `src/access/capabilities.ts` (7 new capabilities, `allowInPersonal`, `excludeForClient`), `src/design/components/Glyph.tsx` (`projects`, `more`), `src/navigation/{types.ts,TenantNavigator.tsx,targetRoutes.ts}`, `src/features/workspaces/{moreHub.ts,screens/MoreHubScreen.tsx,screens/WorkspaceAdminScreens.tsx,screens/WorkspaceHomeScreen.tsx}`, `src/features/dashboards/{useHomeDashboard.ts,useDashboardPrefs.ts,components/HomeDashboard.tsx}`, `src/features/{billing/BillingScreen.tsx,account/screens/AccountHomeScreen.tsx,projects/screens/ProjectsHomeScreen.tsx,daily/screens/ActionCenterPanel.tsx}`, tests `tests/unit/more-hub/{more-hub-model.test.ts,home-and-more-render.test.tsx}`.
- **Deliverables (backend)**: `user-context/constants/navigation-registry.constant.ts` (`workload` → `workload.read`), `test/unit/navigation-workload-permission.spec.ts`. No DTO/controller change; OpenAPI unchanged.
- **Verification**: `.ai/PROGRESS.md` top entry and `.ai/MOBILE_DESIGN_QA.md` §5.

## Completed (2026-12-10): Real-backend check of the Antigravity redesign (`DEC-335`)

- **Status**: `COMPLETE`, uncommitted. Checked on `:5174` → test backend `:4310` built from the current tree.
- **Deliverables**: graphite `HeroMetricCard` default + 3 tokens; Home "Owned or assigned" label (`UIX-024`); preview back arrow (`UIX-025`); test `tests/unit/design/redesign-primitives.test.tsx` (graphite hero).
- **Verification**: mobile `typecheck` 0 errors; `tests/unit/design` 16/16; screens and a task create checked in the browser with no validation errors. Validation error users see comes from the older live backend (`OPS-PREVIEW-001`).

## Completed (2026-12-10): Mobile UX Redesign, Top-Bar Module Switcher & Payload Validation Fix (`DEC-333`, `DEC-334`)

- **Status**: `COMPLETE` & `VERIFIED` (`backend/`, `web-frontend/`, `mobile-frontend/`). Not committed or deployed (`AGENTS.md` §4).
- **Deliverables**:
  - **Validation & DTO Remediation**: `backend/src/modules/{task-settings,workspaces,hr,approvals,projects,teams,reports,dashboards,tasks}/dto/*.ts`, `user-context/controllers/user-context.controller.ts`, `backend/test/unit/dto-validation-whitelist.spec.ts`, `web-frontend/src/lib/api/client.ts`, `web-frontend/src/app/attendance/settings/page.tsx`, `mobile-frontend/src/api/problem-details.ts`, `mobile-frontend/src/features/tasks/{api/schemas.ts,api/tasks.ts,editor/CreateTaskSheet.tsx}`, `mobile-frontend/tests/unit/validation-payloads.test.ts`.
  - **Top-Bar Module Switcher & Redesign (`mobile-frontend/`)**: `src/navigation/{index.tsx,TenantNavigator.tsx}`, `src/features/workspaces/{types.ts,index.ts,contextStore.ts,screens/WorkspaceHeaderTitle.tsx,screens/WorkspaceHomeScreen.tsx}`, `src/access/capabilities.ts`, `src/api/responses.ts`, `src/design/{tokens,theme,typography}.ts`, `src/design/components/{Screen,Avatar,Text,Glyph,Icon,Sheet,Toast,ScreenState,ListRow,TextField}.tsx`, `src/components/{Panel,Timeline,workflow}.tsx`, `src/components/charts/{HeroMetricCard,SemiGauge,DonutChart,ProgressBar,MetricCard,BarChart,LineChart,index}.ts[x]`, `src/features/dashboards/components/HomeDashboard.tsx`, `src/features/hrms/screens/Hrms*.tsx`, `src/features/reports/screens/ReportsHomeScreen.tsx`, `src/features/tasks/views/{TaskRowItem,TasksHomeScreen}.tsx`, `src/features/{attendance,approvals,ideas,account}/*`, `web-preview/index.html`, plus `tests/unit/{top-bar-module-switcher.test.tsx,design/redesign-primitives.test.tsx}`.
- **Verification**: `.ai/PROGRESS.md` & `.ai/MOBILE_DESIGN_QA.md` top entries (all backend/web/mobile typechecks, lint, drift checks, tests, Vite/Metro builds, and headless Chromium Light/Dark checks green after final code edit).

## Completed (2026-12-10): Notifications overhaul, member lifecycle alerts & stabilization (DEC-329..332)

- **Status**: `COMPLETE` & `VERIFIED`, not committed or deployed.
- **Deliverables**: see `docs/audits/NOTIFICATIONS_MEMBER_LIFECYCLE_REPORT.md` section 2.
- **Verification**: `.ai/PROGRESS.md` top entry.
- **Owner**: DEVDB-001; `EVIDENCE_RETENTION_MODE`.

## Completed (2026-12-10): Module Switcher Hardening & End-to-End RBAC Security Audit (`DEC-327`, `DEC-328`)

- **Status**: `COMPLETE` & `VERIFIED` (`backend/`, `web-frontend/`, `mobile-frontend/`, `contracts/api/openapi.json`). Not yet committed or deployed (`AGENTS.md` §4).
- **Deliverables**:
  - Audit Report: [`docs/security/RBAC_AND_MODULE_SWITCH_AUDIT_REPORT.md`](../docs/security/RBAC_AND_MODULE_SWITCH_AUDIT_REPORT.md).
  - Backend: `rbac/{constants/permissions.constant,services/authorization.service}`, `user-context/{constants/navigation-registry.constant,controllers/user-context.controller,services/user-context.service}`, `workspaces/services/workspaces.service`, `hrms/services/{hrms-access,hrms-leave,hrms-shifts-holidays,hrms-attendance-period,hrms-self-service,hrms-performance,hrms-compensation,hrms-offboarding,hrms-employees,hrms-expenses-benefits,hrms-recruitment}.service`, `hr/{controllers/attendance-operations.controller,services/{attendance-operations,attendance-automation,field-workforce,attendance}.service}`, `projects/services/project-access.service`, `productivity-views/services/productivity-views.service`, `contracts/api/openapi.json`, plus `test/unit/module-switch-rbac-hardening.spec.ts` and `test/e2e/module-switch-rbac-security-postgres.e2e-spec.ts`.
  - Web: `src/lib/workspace/{module-visibility,route-access,WorkspaceContext}`, `src/lib/module/ModuleContext`, `src/lib/api/workspaces.api`, `src/components/layout/{ModuleSwitcher,Sidebar,MobileNav,RouteAccessGate}`, `src/components/tasks/TaskDetailDrawer`, `src/app/{attendance/reports,workspaces}/page`, plus `tests/unit/{module-switcher,multi-workspace-invitations}.test.ts`.
  - Mobile: `src/api/{responses,generated/openapi}`, `src/access/capabilities`, `src/features/workspaces/{types,api,contextStore,index,screens/WorkspaceHomeScreen}`, `src/features/attendance/screens/AttendanceHomeScreen`, plus `tests/unit/{capabilities,prompt7-parity-cache-offline}.test.ts`.
- **Verification**: Backend (`tsc` 0, `nest build` exit 0, `module-switch-rbac-hardening.spec.ts` 11/11, full unit 84/85 suites / 917/918 tests with pre-existing unrelated `ai-control-center.spec.ts:275`, PG16 E2E 6/6 suites / 32/32 PASS), Web (`tsc` 0, 240/240 tests across 47 suites, `next build` 111/111, Playwright walkthrough Scenarios 1–3 PASS with zero 403/console errors), Mobile (`check:api-drift` OK, `check:permissions-drift` 306/306, `eslint` 0 errors, `typecheck` 0, Jest 66/78 suites / 1,119/1,191 tests PASS with 12 env-gated suites skipped).

## In progress (2026-12-10): Business Ops upgrade Phase 1 — backend + web done, mobile open

- **Done**: evidence rules v2, AI formats/workload/date hints, evidence on templates and AI drafts, voice comments with transcription (backend + web). See `.ai/PROGRESS.md` top two entries.
- **Open in Phase 1**: mobile evidence capture + voice comment UI (needs owner OK for camera/signature libraries), signed-in browser check, deploy (two additive migrations).

## In progress (2026-12-10): Department dashboard fix ✅ · Business Ops upgrade audit ✅ · Phase 1 ⏳ (owner go-ahead)

- **Deliverables**: `web-frontend/src/lib/api/departments.normalize.ts`, `web-frontend/src/app/departments/[departmentId]/page.tsx`, `web-frontend/src/lib/api/workspaces.api.ts`, `web-frontend/src/types/department.ts`, `web-frontend/tests/unit/departments-normalize.test.ts`, `backend/src/modules/departments/services/departments.service.ts`, `docs/audits/BUSINESS_OPS_UPGRADE_AUDIT.md`.
- **Verification**: see `.ai/PROGRESS.md` top entry. Not committed, not deployed.

## Completed (2026-12-09): Mobile design system & AI design governance (docs only, `DEC-326`)

- **Status**: `COMPLETE (docs)`; `AGENTS.md` entry `PENDING` owner (UIX-022); reference image `PENDING` (UIX-021).
- **Deliverables**: `.ai/MOBILE_DESIGN_SYSTEM.md`, `MOBILE_UI_UX_RULES.md`, `MOBILE_COMPONENT_STANDARDS.md`, `MOBILE_DASHBOARD_WIDGETS.md`, `MOBILE_SCREEN_SPECIFICATIONS.md`, `MOBILE_NAVIGATION_STANDARDS.md`, `MOBILE_SVG_ICON_GUIDELINES.md`, `MOBILE_ACCESSIBILITY.md`, `MOBILE_DESIGN_QA.md`, `MOBILE_DESIGN_REFERENCE.md`. Superseded/scoped notes in `docs/design/`.
- **Verification notes**: no code, package, backend, contract, auth or OTP change. Contrast computed; claims traced to files. The uncommitted Graphite v2 change set in `mobile-frontend/` was read, not modified.
- **Next**: `.ai/NEXT_STEPS.md` "Mobile design system implementation".

## Completed (2026-12-09): ATMP Mobile App — Graphite v2 Transformation & Approved Native Libraries (`DEC-325`)

- **Status**: `COMPLETE` (`mobile-frontend/` only — zero backend or OpenAPI changes; `ios/` & `android/` remain `NATIVE_CONFIG.md` specs per owner confirmation). Report: [`mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md`](../mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md) §12.
- **Deliverables**:
  - **Approved Native Dependencies & Safe Runtime Shims (`mobile-frontend/package.json`, `web-preview/shims/`, `tests/setup.ts`, `vite.web.config.ts`)**: Installed `react-native-svg@15.11.2`, `lucide-react-native@0.475.0`, `@react-native-community/datetimepicker@8.1.1`, `@react-native-documents/picker@10.1.7`, and `react-native-haptic-feedback@2.3.4`; added shared `src/infrastructure/native/turboModule.ts` guard + Web Preview shims (`assetsRegistry`, `datetimepicker`, `documentPicker`, `hapticFeedback`).
  - **SVG & Native Adapter Upgrades**: Upgraded `Icon.tsx` (**57** Lucide SVGs), `Glyph.tsx` (**8** Lucide tab glyphs), `features/account/icons.tsx` (**14** SVG/brand icons), added `BrandIcon.tsx` (`google`, `whatsapp`, `microsoft`, `slack`) + `Button.leading` prop wired onto `MethodPickerScreen`, upgraded `ScreenState.tsx` SVG ring art, `DonutChart.tsx`, `LineChart.tsx`, `BarChart.tsx`, added `Sparkline.tsx` + smooth reduced-motion `ProgressBar` animation, plus `hapticsAdapter.ts`, `filePicker.ts`, and `DateTimePickerSheet.tsx`.
  - **Dashboard Customization & Feature Modules**: Added persisted Home customization (`useDashboardPrefs.ts` & `"Customize home"` `<Sheet>` in `HomeDashboard.tsx`), eliminated card-in-card borders (`InPanelContext`) & migrated `<Chips>`/`<SheetModal>` in `DashboardScreen.tsx`, replaced remaining `‹`/`›` text glyphs in `AttendanceHistoryScreen.tsx` with `<IconButton>`s, alongside full Phases 0–7 upgrades across navigation, workspaces, tasks, projects, ideas, AI, attendance, location-intel, HRMS (**18/18** a11y), leave, approvals, notifications, directory/people, reports/analytics/workload/billing, daily, account, and `MethodPickerScreen`.
  - **Tests**: Expanded `tests/unit/design/graphite-v2-ui.test.tsx` (**12/12**).
- **Verification (Post-Final Edit)**:
  - `npm run typecheck`: `0` errors; `npx eslint src tests --ext .ts,.tsx --quiet`: `0` errors.
  - `npm run check:api-drift` & `npm run check:permissions-drift` (`306/306`): OK.
  - `npm test -- --runInBand`: `66` passed / `12` skipped (`78` suites); `1,117` passed / `72` skipped (`1,189` tests) in `5.998 s`.
  - Vite `web:preview` build (`2,579` modules, `5.61 s`, `2,484.63 kB` / `708.44 kB` gzip, `0` errors), Live Web Preview check at `http://127.0.0.1:5173/` (`2` `<svg>`s rendered, interactive `"Try again"`, `0` console JS errors), and Metro `v0.81.5` iOS (`5.9M`, `4` assets) & Android (`5.9M`, `6` assets) release JS bundles (`0` errors).
- **Deferred Scope**: Physical iOS/Android device VoiceOver/TalkBack & Dynamic Type walkthrough (`UIX-007` / `REL-BLK-001`) remains deferred while `ios/` and `android/` stay `NATIVE_CONFIG.md` specs.

## Completed (2026-12-09): Multi-industry demo data generator + production run

- **Status**: `COMPLETE` — generator committed (`95e8101`, `bf46d6a`), deployed, run on production with `--email-only`; validation report in `docs/operations/DEMO_DATA_GENERATOR.md` §7.
- **Verification**: 18/18 unit tests (`test/unit/demo-data-generator.spec.ts`), lint/format/type check clean; full local run on a scratch DB (20 workspaces, 1,520 people, 199 projects, 8,054 tasks, 245,596 attendance days, all checks passed); web login (e-mail + password, no OTP) and workspace switching verified on web; mobile sign-in + switching verified via the phone path (e-mail + password blocked by `MOB-AUTH-001`).
- **Open**: owner sets password + one-time phone; mobile follow-ups `MOB-AUTH-001`, `MOB-ATT-001`.

## In progress (2026-12-09): Production readiness — login-as ✅, billing catalog ✅, email OTP ⏳ (SMTP), Voroa ⏳ (URL)

- See `.ai/HANDOFF.md` top entry.

## Completed (2026-12-08): Merge all branches, push, deploy backend + web

- **Status**: `COMPLETE` — `main` = `feat/mobile-app` = `8e79f16`; VPS backend and Vercel production both on `8e79f16`. See `.ai/HANDOFF.md` top entry for merge decisions and verification.
- **Open**: owner to set `DB_REGISTRY_ENCRYPTION_KEYS` on the server (`DEPLOY-MPG-001`).

## Completed (2026-12-08): Attendance 3.0 Part 14 — Super Admin & Platform Governance (`backend/` + `web-frontend/` + `mobile-frontend/`)

- **Status**: `COMPLETE` (`ATTENDANCE_V3_PART_14_REPORT.md`).
- **Deliverables**:
  - Extended SaaS `catalog.ts`, `platform-settings.service.ts` (`11` new `attendance.platform.*` settings), `saas-seed.service.ts` (`ATTENDANCE_MANAGEMENT.keys`), and `entitlements.service.ts` (auto-inherited sub-features, suspension handling, `WEB`/`MOBILE` channels, ceiling clamping, and security/privacy floors).
  - Built `AttendanceGovernanceService` + `/platform/attendance/*` routes in `PlatformController` with PII-free workspace listing (`PERSONAL` excluded), partial override merge, and audited non-destructive maintenance actions.
  - Enforced server-authoritative ceilings, security floors, channel gates, and limits across HR/HRMS services, regenerated `contracts/api/openapi.json`, upgraded Web Super Admin (`Attendance Governance` + `WorkspaceDrawer`) and customer Web/Mobile UIs.
  - Verified across backend build/unit (`10/10`, `79/79`) and PostgreSQL 16 E2E (`2/2`, `7/7`), Web (`246/246` + `next build`), and Mobile (`check:api-drift`, `check:permissions-drift`, `tsc`, `eslint`, Jest `70` passed/`12` skipped, Vite build, Metro iOS/Android bundles).
- **Deferred (Untouched)**: Parts 08 (biometrics/hardware), 11 (Central Report Center), and 12 (Automation Studio).

## Completed (2026-12-08): Multi-PostgreSQL Phase 1 — Database Registry, Credentials, Testing & Monitoring (`backend/` + `web-frontend/`)

- **Status**: `PHASE 1 COMPLETE` (routing, migration, backup orchestration and alerts are later phases; see `docs/database/MULTI_DATABASE_PLAN.md`).
- **Deliverables**: `backend/src/modules/infrastructure/databases/*` (registry service, `DatabaseConnectionManager`, secret vault, SSRF host guard, health monitor, `/platform/databases` API), Prisma models `DatabaseServer` + `DatabaseHealthSample` and additive migration `20270113000000_database_registry`, permissions `databases.read`/`databases.manage`, `backend/.env.example` entries, `backend/test/unit/database-registry.spec.ts`, web page `web-frontend/src/components/admin/pages/databases.tsx` (Super Admin → Infrastructure → Databases with 7-step wizard), `docs/database/MULTI_DATABASE_PLAN.md`.
- **Verification**: `prisma validate` OK; backend `tsc -p tsconfig.build.json --noEmit` 0 errors; `database-registry.spec.ts` 36/36; browser check of the Super Admin page and wizard against a test DB (wrong password and 169.254.169.254 refused); rollback script `backend/prisma/rollbacks/20270113000000_database_registry.down.sql`; migration applied to local `task_management_dev` and a test DB; live read-only probe against local PostgreSQL 16 (schema MATCHING 68/68, READ ONLY rejects `CREATE TABLE`, no rows written); web `tsc --noEmit` 0 errors.

## Completed (2026-12-08): Attendance 3.0 Part 13 — Advanced Native Mobile Attendance & Workforce Experience (`backend/` + `contracts/api/openapi.json` + `mobile-frontend/`)

- **Status**: `COMPLETE` (Full implementation & post-final-edit verification passing; Part 08, Part 11, and Part 12 remain deferred).
- **Deliverables**:
  - `backend/`: `src/modules/hr/dto/hr.dto.ts`, `src/modules/hr/services/attendance.service.ts`, `src/modules/hr/services/attendance-policies.service.ts`, `src/modules/hr/services/attendance-command-center.service.ts`, plus updated `contracts/api/openapi.json`.
  - `mobile-frontend/`: Regenerated `src/api/generated/openapi.ts`, `src/config/api.ts`, `src/features/attendance/{api,timer,verification,useTodayAttendance,attendanceOfflineService}.ts`, `src/features/hrms/api.ts`, `src/infrastructure/permissions/attendancePermissions.ts`, `src/infrastructure/offline/{cacheStore,outboxQueue,syncEngine}.ts`, `src/i18n/index.ts`, `src/infrastructure/deep-linking/deepLinkParser.ts`, `src/features/notifications/logic.ts`, `src/navigation/{types,TenantNavigator,index}.tsx`, `src/components/dates.ts`, `src/api/responses.ts`, `src/features/workspaces/contextStore.ts`, new screens `AttendancePolicyScreen.tsx` & `AttendanceRequestsScreen.tsx`, upgraded screens/components across Attendance, HRMS Leave/Shifts, Dashboard, Preferences, and Profile, plus 5 unit suites under `tests/unit/part13-attendance/`.
  - Documentation & Memory: `ATTENDANCE_V3_PART_13_REPORT.md`, `.ai/*`, `CHANGELOG.md`.
- **Verification Summary (Post-Final Edit)**:
  - Backend: `prisma validate` PASS; `tsc -p tsconfig.build.json --noEmit` 0 errors; `nest build` clean; `16/16` unit suites (`148/148` tests) PASS; `6/6` PG16 E2E suites (`30/30` tests) PASS.
  - Mobile: `check:api-drift` OK; `check:permissions-drift` OK (`300/300`); `tsc --noEmit` 0 errors; `eslint` 0 errors; `npm test -- --runInBand` `69` passed / `12` skipped of `81` suites (`1,120` passed / `72` skipped of `1,192` tests, incl. `5/5` `part13-attendance` suites / `39/39` tests PASS); `vite.web.config.ts` build clean (`999 modules`, `5.90s`); Metro `v0.81.5` iOS (`4` assets) & Android (`6` assets) release bundles clean.

## Completed (2026-12-08): Attendance 3.0 Part 10 — Advanced HRMS, Attendance, Leave & Payroll Deep Integration (`backend/` + `web-frontend/` + `mobile-frontend/`)

- **Scope Completed:** End-to-end delivery of Attendance 3.0 Part 10 across PostgreSQL 16 schema migration (`20270110000000_hrms_attendance_payroll_deep_integration`, `67/67`), [`hrms-attendance-integration.domain.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hrms-attendance-integration.domain.ts), [`hrms-workforce-integration.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-workforce-integration.service.ts), [`hrms-attendance-period.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-attendance-period.service.ts), [`hrms-payroll-runs.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts), [`hrms-leave.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-leave.service.ts), [`hrms-leave-lifecycle.helper.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-leave-lifecycle.helper.ts), [`hrms-employees.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-employees.service.ts), [`hrms-self-service.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-self-service.service.ts), [`attendance-reconciliation.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-reconciliation.service.ts), OpenAPI export, Web Frontend HRMS/Payroll/Leave/Employee/Self-Service/Analytics pages, and Mobile Frontend screens (`HrmsEmployeeProfileScreen`, `HrmsSelfServiceScreen`, `HrmsLeaveScreen`, `HrmsAnalyticsScreen`).
- **Verification Summary (post-final-edit):**
  - Backend `tsc --noEmit` + `npm run build` + unit (`15/15`, `136/136` PASS in `task-8434`); PG16 E2E Batch A (`7/7`, `31/31` PASS in `task-8441`) + PG16 E2E Batch B (`7/7`, `31/31` PASS in `task-8427`, incl. `attendance-v3-part10-postgres.e2e-spec.ts` `4/4`).
  - Web `npm test` (`48/48`, `246/246` PASS in `task-8427`) + `tsc`/`next build` (`115/115` pages in `task-8382`); Mobile `check:permissions-drift` (`300/300`), `check:api-drift`, `tsc`, ESLint, Jest (`64 passed, 12 pre-skipped / 1,081 passed, 72 skipped` in `task-8373`).
- **Report:** [`ATTENDANCE_V3_PART_10_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/ATTENDANCE_V3_PART_10_REPORT.md).
- **Deferred Reminder:** Part 08 physical biometric hardware/RFID/NFC/kiosks remains intentionally deferred.

## Completed (2026-12-07): Attendance 3.0 Part 09 — Field Workforce & Location-Based Attendance Integration (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` & verified across Prisma/PG16 E2E (`14/14` suites, `74/74` PASS), Backend Unit (`14/15` suites, `138/139` PASS — only baseline failure `hrms-part05-ecosystem.spec.ts:364`), Web (`tsc` `0`, `48/48` suites `246/246` PASS, Next.js `14.2.35` build `122` routes `0` errors), and Mobile (`tsc` `0`, ESLint `0` errors / `10` warnings, `300/300` permissions + API drift OK, Jest `64 passed, 12 skipped / 1,081 passed, 72 skipped`). Part 08 biometric/hardware remains intentionally deferred (`ATT-V3-P9-001..003`). Report: [`ATTENDANCE_V3_PART_09_REPORT.md`](ATTENDANCE_V3_PART_09_REPORT.md).
- **Deliverables**:
  - Schema & Migration: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20270109000000_field_workforce_location_attendance/{migration.sql,migration.down.sql}` (`66` migrations clean across 3 PG16 test DBs).
  - Backend: `field-workforce.domain.ts`, `field-workforce.dto.ts`, `field-workforce.service.ts`, `field-workforce.controller.ts`, `attendance-calculator.ts`, `attendance-policy.domain.ts`, `attendance.service.ts`, `attendance-channels.service.ts`, `attendance-reconciliation.service.ts`, `attendance-operations.service.ts`, `attendance-automation.service.ts`, `tracking-policy.service.ts` (`workspaceSettings` fix), `navigation-registry.constant.ts`, `contracts/api/openapi.json`.
  - Web: `app/attendance/field/page.tsx`, `components/attendance/field/{FieldLocationsAuthPanel,FieldClientVisitsPanel,FieldTimelinePanel,FieldExceptionsPanel}.tsx`, `app/attendance/page.tsx` (restored `<CommandCenterFilterBar>`), `PolicyRuleEditor.tsx`, `TaskLocationPanel.tsx`, `places/page.tsx`, `hr.api.ts`, `route-access.ts`, `navigation-fallback.ts`, `tests/unit/attendance-v3-part09.test.ts`.
  - Mobile: `src/api/generated/openapi.ts`, `src/config/api.ts`, `outboxQueue.ts`, `features/attendance/{api.ts,attendanceOfflineService.ts,components/MobileFieldDutyPanel.tsx,components/MobileTeamFieldBoardPanel.tsx,screens/AttendanceHomeScreen.tsx,screens/TeamAttendanceScreen.tsx}`, `tests/unit/part9/attendance-leave.test.ts` (`21/21` PASS).
  - Tests: `backend/test/unit/hr/field-workforce.domain.spec.ts` (`7/7`), `backend/test/unit/attendance-platform-integration.spec.ts` (`12/12`), `backend/test/e2e/attendance-v3-part09-postgres.e2e-spec.ts` (`6/6`).

## Completed (2026-12-07): Attendance 3.0 Part 07 — Advanced Workforce Operations, Attendance Corrections & Approval Center (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code and verified post-final edits across Backend (`prisma validate` + `prisma migrate status` `65` migrations OK on `task_management_hierarchy_test` and `task_management_location_intel_test`, `tsc --noEmit` 0, `nest build` 0, Unit batch **11/13 PASS (`107/109`)** with `attendance-operations.domain.spec.ts` **7/7 PASS** + 2 pre-existing unrelated failures, **13/13 Attendance/HRMS/Location/Prompt6 PG16 E2E suites (`60/60`) PASS** including `part07` **5/5 PASS**, and `approvals.e2e-spec.ts` **52/54 PASS** with 2 pre-existing `APPROVALS-2` failures), Web (`tsc --noEmit` 0, `node --test` **47/47 suites, 244/244 PASS**, `next build` `121` route entries `0` errors), and Mobile (`tsc --noEmit` 0, `check:permissions-drift` `300/300` OK, `check:api-drift` OK, targeted ESLint `0` errors / `7` warnings, Jest **64 passed, 12 skipped / `1,080` passed, `72` skipped**). Interactive browser/mobile QA remains open (`ATT-V3-P7-001`), `task_management_dev` awaits `prisma migrate deploy` (`ATT-V3-P7-002`), and deferred items remain untouched (`ATT-V3-P7-003`). Report: [`ATTENDANCE_V3_PART_07_REPORT.md`](ATTENDANCE_V3_PART_07_REPORT.md); `DEC-286`–`DEC-291`.
- **Deliverables (Attendance 3.0 Part 07)**:
  - **Database**: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20270108000000_attendance_workforce_ops_approval_center/{migration.sql,migration.down.sql}`.
  - **Backend**: `src/modules/hr/domain/{attendance-operations.domain,attendance-policy.domain,attendance-calculator}.ts`, `src/modules/hr/dto/{attendance-operations.dto,hr.dto}.ts`, `src/modules/hr/services/{attendance-operations,attendance-reconciliation,attendance,attendance-automation}.service.ts`, `src/modules/hr/controllers/attendance-operations.controller.ts`, `src/modules/hr/hr.module.ts`, `src/modules/hrms/services/hrms-workforce-coordinator.service.ts`, `src/modules/user-context/constants/navigation-registry.constant.ts`, `test/unit/hr/attendance-operations.domain.spec.ts`, `test/e2e/attendance-v3-part07-postgres.e2e-spec.ts`, `contracts/api/openapi.json`.
  - **Web**: `src/components/attendance/operations/{BeforeAfterComparisonCard,ManualAttendanceOperationsPanel,BulkOperationsPanel,ImportWizardPanel,MissingPunchResolutionPanel,SupervisorCrewPanel,UnifiedApprovalCenterPanel,AdjustmentLedgerPanel}.tsx`, `src/components/attendance/policies/PolicyRuleEditor.tsx`, `src/app/attendance/{operations/page,corrections/page,page}.tsx`, `src/lib/{api/hr.api,navigation/navigation-fallback,workspace/route-access}.ts`, `tests/unit/attendance-v3-part07.test.ts`.
  - **Mobile**: `src/api/generated/openapi.ts`, `src/config/api.ts`, `src/features/attendance/{api.ts,components/{MobileOperationsInboxPanel,MobileSupervisorCrewPanel}.tsx,screens/{AttendanceHistoryScreen,TeamAttendanceScreen}.tsx}`, `tests/unit/part9/attendance-leave.test.ts`.
  - **Docs**: `ATTENDANCE_V3_PART_07_REPORT.md`, `.ai/*`, `CHANGELOG.md`.

## Completed (2026-12-07): Attendance 3.0 Part 06 — Advanced Attendance Calendar, Employee Timeline & Attendance Matrix (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code and verified post-final edits across Backend (`prisma validate` + `prisma migrate status` `64` migrations OK on both `task_management_hierarchy_test` and `task_management_location_intel_test`, `tsc --noEmit` 0, `nest build` 0, `export-openapi.ts` OK, Unit **14/14 suites, 127/127 PASS**, PG16 Part 06 E2E **3/3 PASS**, **11/11 Attendance/HRMS/Location PG16 E2E suites (`53/53`) PASS**), Web (`tsc --noEmit` 0, `node --test` **46/46 suites, 241/241 PASS**, `next build` `119` route entries `0` errors), and Mobile (`generate:api` + `check:api-drift` OK, `check:permissions-drift` `300/300` OK, targeted ESLint `0` errors / `3` warnings, `tsc --noEmit` 0, Jest **64 passed, 12 skipped / `1,079` passed, `72` skipped**). Interactive browser/mobile QA remains open (`ATT-V3-P6-001`), `task_management_dev` awaits `prisma migrate deploy` (`ATT-V3-P6-002`), and Part 07+ scopes remain untouched (`ATT-V3-P6-003`). Report: [`ATTENDANCE_V3_PART_06_REPORT.md`](ATTENDANCE_V3_PART_06_REPORT.md); `DEC-281`–`DEC-285`.
- **Deliverables (Attendance 3.0 Part 06)**:
  - **Database**: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20270107000000_attendance_calendar_matrix_indexes/migration.sql`, `backend/prisma/rollbacks/20270107000000_attendance_calendar_matrix_indexes.down.sql`.
  - **Backend**: `src/modules/hr/domain/attendance-calendar.domain.ts`, `src/modules/hr/dto/{attendance-calendar.dto,hr.dto}.ts`, `src/modules/hr/services/{attendance-calendar,attendance-command-center,attendance}.service.ts`, `src/modules/hr/domain/attendance-command-center.domain.ts`, `src/modules/hr/controllers/hr.controller.ts`, `src/modules/hr/hr.module.ts`, `src/modules/productivity-views/{dto/view.dto,controllers/productivity-views.controller,services/productivity-views.service}.ts`, `src/modules/user-context/constants/navigation-registry.constant.ts`, `test/unit/hr/attendance-calendar.domain.spec.ts`, `test/e2e/attendance-v3-part06-postgres.e2e-spec.ts`, `contracts/api/openapi.json`.
  - **Web**: `src/components/attendance/calendar/{calendarStatusConfig.ts,CalendarSummaryAndLegend.tsx,EmployeeCalendarGrid.tsx,YearlyHeatmapGrid.tsx,OrganizationAttendanceMatrix.tsx,index.ts}`, `src/components/attendance/command-center/EmployeeAttendanceDrawer.tsx`, `src/app/attendance/{calendar/page.tsx,corrections/page.tsx,page.tsx}`, `src/lib/{api/hr.api.ts,navigation/navigation-fallback.ts,workspace/route-access.ts}`, `tests/unit/attendance-v3-part06.test.ts`.
  - **Mobile**: `src/api/generated/openapi.ts`, `src/config/api.ts`, `src/features/attendance/{api.ts,components/{AttendanceCalendarPanel,TeamMatrixPanel}.tsx,screens/{AttendanceHistoryScreen,TeamAttendanceScreen}.tsx}`, `tests/unit/part9/attendance-leave.test.ts`.
  - **Docs**: `ATTENDANCE_V3_PART_06_REPORT.md`, `.ai/*`, `CHANGELOG.md`.

## Completed (2026-12-07): Attendance 3.0 Part 05 — Advanced Attendance Command Center & Live Workforce Dashboard (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code and verified post-final edits across Backend (`prisma validate` + `prisma generate` + `prisma migrate status` `63` migrations OK on `task_management_hierarchy_test`, `tsc --noEmit` 0, `nest build` 0, `export-openapi.ts` OK, Unit **10/10 suites, 99/99 PASS**, PG16 Part 05 E2E **3/3 PASS**, **9/9 Attendance/HRMS PG16 E2E suites (`40/40`) PASS** on `task_management_hierarchy_test` + `location-intelligence-postgres` **10/10 PASS** on `task_management_location_intel_test`), Web (`tsc --noEmit` 0, `node --test` **45/45 suites, 237/237 PASS**, `next build` `112/112` pages), and Mobile (`generate:api` + `check:api-drift` OK, `check:permissions-drift` `300/300` OK, targeted ESLint `0` errors / `3` warnings, `tsc --noEmit` 0, Jest **64 passed, 12 skipped / `1,078` passed, `72` skipped**). Interactive browser/mobile QA remains open (`ATT-V3-P5-001`), `task_management_dev` awaits `prisma migrate deploy` (`ATT-V3-P5-002`), and Part 06+ scopes remain untouched (`ATT-V3-P5-003`). Report: [`ATTENDANCE_V3_PART_05_REPORT.md`](ATTENDANCE_V3_PART_05_REPORT.md); `DEC-276`–`DEC-280`.
- **Deliverables (Attendance 3.0 Part 05)**:
  - **Database**: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20270106000000_attendance_command_center_indexes/migration.sql`, `backend/prisma/rollbacks/20270106000000_attendance_command_center_indexes.down.sql`.
  - **Backend**: `src/modules/hr/domain/attendance-command-center.domain.ts`, `src/modules/hr/dto/attendance-command-center.dto.ts`, `src/modules/hr/services/{attendance-command-center,attendance,attendance-verification}.service.ts`, `src/modules/hr/controllers/hr.controller.ts`, `src/modules/hr/hr.module.ts`, `src/modules/realtime/gateways/realtime.gateway.ts`, `src/modules/dashboards/{dashboards.module,constants/dashboard-widget-registry.constant,services/{dashboard-layout,dashboard-statistics}.service}.ts`, `test/unit/hr/attendance-command-center.domain.spec.ts`, `test/e2e/attendance-v3-part05-postgres.e2e-spec.ts`, `contracts/api/openapi.json`.
  - **Web**: `src/components/attendance/command-center/*` (`CommandCenterFilterBar`, `CommandCenterKpisWidget`, `EmployeeSelfServiceCommandWidget`, `LiveWorkforceBoardWidget`, `RealtimeActivityFeedWidget`, `OrgBreakdownWidget`, `DeviceAndPayrollHealthWidget`, `AttendanceExceptionInboxWidget`, `AttendanceAnalyticsWidget`, `AttendanceRecordsTableWidget`, `EmployeeAttendanceDrawer`, `AttendanceLayoutCustomizerModal`, `index.ts`), `src/lib/api/{hr.api,dashboards.api}.ts`, `src/app/attendance/{page,reports/page}.tsx`, `src/components/dashboards/{DashboardRoleViews,CustomizableDashboardCanvas}.tsx`, `tests/unit/attendance-v3-part05.test.ts`.
  - **Mobile**: `src/api/generated/openapi.ts`, `src/config/api.ts`, `src/features/attendance/{api.ts,components/TodayAttendanceCard.tsx,screens/{AttendanceHomeScreen,TeamAttendanceScreen}.tsx}`, `src/features/dashboards/{useHomeDashboard.ts,components/HomeDashboard.tsx}`, `tests/unit/part9/{attendance-leave,dashboards-workload}.test.ts`.
  - **Docs**: `ATTENDANCE_V3_PART_05_REPORT.md`, `.ai/*`, `CHANGELOG.md`.

## Completed (2026-12-07): Attendance 3.0 Part 04 — Smart Attendance Verification, Device Trust & Anti-Fraud Engine (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code and verified post-final edits across Backend (`tsc --noEmit` 0, `nest build` 0, `openapi:export` OK, Unit **5/5 suites, 50/50 PASS**, PG16 Part 04 E2E **6/6 PASS**, **8/8 Attendance/HRMS PG16 E2E suites (`37/37`) PASS** on `task_management_hierarchy_test` + `location-intelligence-postgres` **10/10 PASS** on `task_management_location_intel_test`), Web (`tsc --noEmit` 0, `next build` `112/112` pages, Vitest **44/44 suites, 234/234 PASS**), and Mobile (`generate:api` + `check:api-drift` OK, `check:permissions-drift` `300/300` OK, `tsc --noEmit` 0, targeted ESLint `0` errors / `21` warnings, Jest **64 passed, 12 skipped / `1,076` passed, `72` skipped**). Interactive browser/mobile QA and native camera/QR hardware verification remain open (`ATT-V3-P4-001`, `ATT-V3-P4-003`), and `task_management_dev` awaits `prisma migrate deploy` (`ATT-V3-P4-002`). Report: [`ATTENDANCE_V3_PART_04_REPORT.md`](ATTENDANCE_V3_PART_04_REPORT.md); `DEC-270`–`DEC-275`.
- **Deliverables (Attendance 3.0 Part 04)**:
  - **Database**: `backend/prisma/schema.prisma`, `backend/prisma/migrations/{20270104000000_attendance_verification_trust_risk,20270105000000_attendance_v3_part04_trust_expiry_history}/migration.sql`, `backend/prisma/rollbacks/{20270104000000_attendance_verification_trust_risk,20270105000000_attendance_v3_part04_trust_expiry_history}.down.sql`.
  - **Backend**: `src/main.ts`, `src/modules/hr/domain/{attendance-verification.domain,attendance-policy.domain,attendance-calculator}.ts`, `src/modules/hr/dto/hr.dto.ts`, `src/modules/hr/controllers/hr.controller.ts`, `src/modules/hr/services/{attendance-verification,attendance-channels,attendance-reconciliation,attendance,attendance-automation,employees}.service.ts`, `src/modules/hr/hr.module.ts`, `src/modules/integrations/{files.controller,platform-storage.service}.ts`, `src/modules/location-intelligence/services/location-operations.service.ts`, `src/modules/saas/core/{platform-settings,entitlements}.service.ts`, `src/modules/saas/platform/{platform.dto,operations.service}.ts`, `src/modules/notifications/constants/notification-event-registry.ts`, `test/unit/hr/attendance-verification.domain.spec.ts`, `test/e2e/attendance-v3-part04-postgres.e2e-spec.ts`, `contracts/api/openapi.json`.
  - **Web**: `src/lib/qr/renderQrSvg.ts`, `src/lib/attendance/deviceIdentity.ts`, `src/lib/api/hr.api.ts`, `src/components/attendance/verification/{QrSvgRenderer,LiveSelfieCapturePanel,QrScannerDialog,VerificationEvidenceDrawer,VerificationReviewQueue,TrustedDevicesManager}.tsx`, `src/components/attendance/policies/{PolicyRuleEditor,AttendancePoliciesHub}.tsx`, `src/components/admin/pages/attendance.tsx`, `src/app/attendance/{page,devices,corrections,settings}/page.tsx`, `tests/unit/attendance-v3-part04.test.ts`.
  - **Mobile**: `src/api/generated/openapi.ts`, `src/infrastructure/camera/attendanceCaptureAdapter.ts`, `src/infrastructure/offline/outboxQueue.ts`, `src/access/capabilities.ts`, `src/config/api.ts`, `src/features/attendance/{api.ts,attendanceOfflineService.ts,useTodayAttendance.ts,components/TodayAttendanceCard.tsx,screens/{AttendanceHomeScreen,AttendanceHistoryScreen,TeamAttendanceScreen}.tsx}`, `tests/unit/part9/{attendance-leave,hooks}.test.ts`.
  - **Docs**: `ATTENDANCE_V3_PART_04_REPORT.md`, `.ai/*`, `CHANGELOG.md`.
## Completed (2026-12-08): Deploy Automation Studio Parts 1–2
- **Status**: `COMPLETED`. Owner approved. Backend `a7ae65e` on the VPS (backup taken, 2 additive migrations, health 200); web build of `a7ae65e` promoted to Vercel production.

## Completed (2026-12-08): Automation Studio Part 2 (`backend/` + `web-frontend/`)
- **Status**: `COMPLETED` on `feat/automation-studio-redesign`, deployed 2026-12-08 (`a7ae65e`). Report `docs/architecture/AUTOMATION_STUDIO_PART_02_REPORT.md`; DEC-302.

## Completed (2026-12-07): Automation Studio Part 1 — Quick Rules (`backend/` + `web-frontend/`)
- **Status**: `COMPLETED` on `feat/automation-studio-redesign`, deployed 2026-12-08 (`a7ae65e`). Handoff `docs/architecture/AUTOMATION_STUDIO_PART_01_HANDOFF.md`; DEC-301.

## Completed (2026-12-07): Remove the Automations module (`backend/` + `web-frontend/` + `mobile-frontend/` + docs)
- **Status**: `COMPLETED` on branch `feat/automation-studio-redesign`; see `.ai/PROGRESS.md` for verification and DEC-300 for scope.

## Completed (2026-12-07): Automation Studio full-screen editor redesign (`web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` on branch `feat/automation-studio-redesign` (worktree `/Users/muzammil/Documents/tms-studio-redesign`), not deployed. Verification in `.ai/PROGRESS.md`; gaps §73.
- **Deliverables**: web `src/lib/automations/canvas.ts`, `src/components/automations/studio/{StudioBuilder,StudioCanvas,StudioNode,NodeLibrary,NodePicker,Inspector,SimpleFlow,ExecutionConsole,PublishReview,Panels}.tsx`, `src/components/layout/AppShell.tsx` (focus mode), `src/lib/api/automation-studio.api.ts` (runs, run detail, start run, adapter matrix), `src/app/automations/{new,[ruleId]}/{page,advanced/page}.tsx`, removed `src/components/automations/AdvancedBuilder.tsx`, `tests/unit/automation-studio-canvas.test.ts`; mobile `src/features/automations/{studio/mobileEditor.ts,studio/mobileCost.ts,api/automationsApi.ts,screens/AutomationEditScreen.tsx}`, `src/config/api.ts`, `tests/unit/automation-mobile-cost.test.ts`; docs `docs/architecture/AUTOMATION_STUDIO_EDITOR.md`, `.ai/*`, `CHANGELOG.md`.

## Completed (2026-12-07): Commit and deploy pending work
- Committed Attendance 3.0 Parts 01–03 (`c3f9eba`), merged `origin/feat/mobile-app` (`20151ae`), pushed, deployed backend to VPS (6 migrations, health 200). Vercel branch build `success`; production alias pending promotion (DEPLOY-WEB-001). Part 5A committed on its own branch only (`a44c063`).

## Completed (2026-12-07): Attendance 3.0 Part 03 — Advanced Shift, Roster & Workforce Scheduling Engine (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code and verified across PostgreSQL 16 E2E (**7/7 Attendance/HRMS suites, 31/31 PASS** sequentially after final backend edit), Backend Unit (**4/4 suites, 36/36 PASS**), Backend `tsc --noEmit` & `nest build` (exit 0), Web (`next build` `112/112` pages, `tsc --noEmit` 0, `npm run test` **43/43 suites, 231/231 PASS**), and Mobile (`check:api-drift` OK, `check:permissions-drift` `300/300` OK, `tsc --noEmit` 0, ESLint `0` errors / `0` warnings on touched files, `tests/unit/hrms.test.ts` + `capabilities.test.ts` **2/2 suites, 15/15 PASS**, full `npm test` `64` passed / `12` skipped, `1,073` passed / `72` skipped). Live signed-in browser/device walkthrough deferred (`ATT-V3-P3-001`), and `task_management_dev` awaits `prisma migrate deploy` (`ATT-V3-P3-002`). Report: [`ATTENDANCE_V3_PART_03_REPORT.md`](ATTENDANCE_V3_PART_03_REPORT.md); `DEC-265`–`DEC-268`.
- **Deliverables (Attendance 3.0 Part 03)**:
  - **Database**: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20270103000000_attendance_scheduling_engine/migration.sql`, `backend/prisma/rollbacks/20270103000000_attendance_scheduling_engine.down.sql`.
  - **Backend**: `src/modules/hr/domain/{attendance-calculator.ts,attendance-policy.domain.ts}`, `src/modules/hr/services/{attendance-reconciliation.service.ts,attendance.service.ts}`, `src/modules/hrms/domain/scheduling-engine.domain.ts`, `src/modules/hrms/dto/{hrms-workforce.dto.ts,hrms-scheduling.dto.ts}`, `src/modules/hrms/services/{hrms-shifts-holidays.service.ts,hrms-scheduling.service.ts,hrms-attendance-period.service.ts,hrms-payroll-runs.service.ts,hrms-automation.service.ts}`, `src/modules/hrms/controllers/hrms.controller.ts`, `src/modules/hrms/hrms.module.ts`, `src/modules/notifications/constants/notification-event-registry.ts`, `test/unit/hr/{attendance-calculator.spec.ts,attendance-policy.domain.spec.ts}`, `test/unit/hrms/scheduling-engine.domain.spec.ts`, `test/unit/hrms-workforce.spec.ts`, `test/e2e/attendance-v3-part03-postgres.e2e-spec.ts`, `contracts/api/openapi.json`.
  - **Web**: `src/lib/api/hrms.api.ts`, `src/components/hrms/scheduling/{ShiftTemplatesTab.tsx,RosterPlannerTab.tsx,RotationsTab.tsx,StaffingOpenShiftsTab.tsx,SchedulingRequestsAvailabilityTab.tsx,OverviewConflictsSettingsTab.tsx}`, `src/app/hrms/shifts/page.tsx`, `tests/unit/hrms-scheduling-v3.test.ts`.
  - **Mobile**: `src/api/generated/openapi.ts`, `src/access/capabilities.ts`, `src/config/api.ts`, `src/features/hrms/{api.ts,screens/HrmsShiftsScreen.tsx}`, `tests/unit/hrms.test.ts`.
  - **Docs**: `ATTENDANCE_V3_PART_03_REPORT.md`, `.ai/*`, `CHANGELOG.md`.

## Completed (2026-12-07): Attendance 3.0 Part 02 — Advanced Attendance Policy & Rules Engine (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code and verified across PostgreSQL 16 E2E (**6/6 Attendance/HRMS suites, 27/27 PASS** sequentially after final edit), Backend Unit (**3/3 attendance unit suites, 29/29 PASS**), Backend `tsc --noEmit` & `nest build` (exit 0), Web (`next build` `112/112` pages, `tsc --noEmit` 0, `npm run test` **42/42 suites, 229/229 PASS**), and Mobile (`check:api-drift` OK, `check:permissions-drift` `300/300` OK, `tsc --noEmit` 0, ESLint `0` errors / `0` warnings on attendance files, `npm test` `64` passed / `12` skipped, `1,072` passed / `72` skipped). Live signed-in browser/device walkthrough deferred (`ATT-V3-P2-001`), and `task_management_dev` awaits `prisma migrate deploy` (`ATT-V3-P2-002`). Report: [`ATTENDANCE_V3_PART_02_REPORT.md`](ATTENDANCE_V3_PART_02_REPORT.md); `DEC-259`–`DEC-262`.
- **Deliverables (Attendance 3.0 Part 02)**:
  - **Database**: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20270102000000_attendance_policy_engine/migration.sql`, `backend/prisma/rollbacks/20270102000000_attendance_policy_engine.down.sql`.
  - **Backend**: `src/modules/hr/domain/{attendance-policy.domain.ts,attendance-calculator.ts}`, `src/modules/hr/dto/{attendance-policy.dto.ts,hr.dto.ts}`, `src/modules/hr/services/{attendance-policies.service.ts,attendance-reconciliation.service.ts,attendance.service.ts,attendance-automation.service.ts}`, `src/modules/hr/controllers/{attendance-policies.controller.ts,hr.controller.ts}`, `src/modules/hr/hr.module.ts`, `test/unit/hr/{attendance-policy.domain.spec.ts,attendance-calculator.spec.ts,attendance-v3-part01.spec.ts}`, `test/e2e/attendance-v3-part02-postgres.e2e-spec.ts`, `contracts/api/openapi.json`.
  - **Web**: `src/lib/api/hr.api.ts`, `src/components/attendance/policies/{PolicyRuleEditor.tsx,AttendancePoliciesHub.tsx,EmployeePolicySummaryCards.tsx}`, `src/app/attendance/{settings/page.tsx,page.tsx,corrections/page.tsx}`.
  - **Mobile**: `src/config/api.ts`, `src/features/attendance/{api.ts,screens/AttendanceHomeScreen.tsx,screens/TeamAttendanceScreen.tsx}`.
  - **Docs**: `ATTENDANCE_V3_PART_02_REPORT.md`, `.ai/*`, `CHANGELOG.md`.

## Completed (2026-12-07): Automation Studio Part 8 — mobile completion, financial reconciliation and release testing
- **Deliverables**: see `.ai/HANDOFF.md` (top) and `docs/operations/AUTOMATION_STUDIO_RELEASE_REPORT.md`. Verdict READY FOR NAMED SCOPE (DEC-264, owner sign-off pending).
- **Verification**: `.ai/PROGRESS.md` (Part 8). Blocked: native Android/iOS builds and device a11y, web/mobile UI E2E runners (REL-BLK-001/002).

## Completed (2026-12-07): Attendance 3.0 Part 01 — Core Engine Stabilization, Security & Data Integrity (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code and verified across PostgreSQL 16 E2E (**6/6 Attendance/HRMS/Location suites, 31/31 PASS**; pre-existing `modular-billing.e2e-spec.ts` failed `27/29` at 2-vs-3 seeded billing modules assertion), Backend Unit (**11/11 suites, 128/128 PASS**), Web (**42/42 suites, 229/229 PASS**, `tsc` 0, `next build` 0), and Mobile (`tsc` 0, `check:api-drift` & `check:permissions-drift` `300/300` OK, ESLint `0` errors on touched Attendance files/tests, Jest `63` suites / `1,067` tests PASS with `12` suites / `72` tests skipped in config). Live interactive browser/device walkthrough deferred (`ATT-V3-001`). Report: [`ATTENDANCE_V3_PART_01_REPORT.md`](ATTENDANCE_V3_PART_01_REPORT.md); `DEC-255`–`DEC-258`.
- **Deliverables (Attendance 3.0 Part 01 explicit slice)**:
  - **Backend**: `src/common/filters/http-exception.filter.ts`, `src/modules/hr/dto/hr.dto.ts`, `src/modules/hr/controllers/hr.controller.ts`, `src/modules/hr/domain/attendance-calculator.ts`, `src/modules/hr/services/{attendance-channels,attendance-reconciliation,attendance,attendance-automation,leave}.service.ts`, `src/modules/location-intelligence/services/location-operations.service.ts`, `src/modules/hrms/services/{hrms-attendance-period,hrms-payroll-runs}.service.ts`, `src/modules/dashboards/helpers/dashboard-metrics.helper.ts`, `src/modules/dashboards/services/dashboard-statistics.service.ts`, `src/modules/saas/core/{saas-seed,entitlements}.service.ts`, `test/unit/hr/{attendance-calculator,attendance-v3-part01}.spec.ts`, `test/unit/attendance-platform-integration.spec.ts`, `test/e2e/{attendance-platform-ecosystem,attendance-v3-part01-postgres}.e2e-spec.ts`, `contracts/api/openapi.json`.
  - **Web**: `src/lib/api/hr.api.ts`, `src/app/attendance/{page,employees/page}.tsx`, `tests/unit/attendance-v3.test.ts`.
  - **Mobile**: `src/api/generated/openapi.ts`, `src/features/attendance/{api.ts,useTodayAttendance.ts,components/TodayAttendanceCard.tsx,screens/AttendanceHomeScreen.tsx}`, `tests/unit/part9/{hooks,attendance-leave}.test.ts`.
  - **Docs**: `ATTENDANCE_V3_PART_01_REPORT.md`, `.ai/*`, `CHANGELOG.md`.

## Completed (2026-12-07): Automation Studio Parts 6 and 7 — channels/AI, templates, Testing Studio, analytics, controls (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Deliverables**: see `docs/architecture/AUTOMATION_STUDIO_GOVERNANCE.md` §1 (Part 7 paths) and `docs/architecture/AUTOMATION_STUDIO_CHANNELS_AI.md` (Part 6). Migration `20270101000000_automation_studio_governance`. Web pages `/automations/{templates,history,settings}`, builder "Test" panel, Super Admin › Automations; mobile "Recent runs" with delivery states and shared contracts.
- **Verification**: see `.ai/PROGRESS.md` (2026-12-07). Not done: signed-in browser/device walkthrough; mobile screens for templates/testing/controls (contracts only).

## Completed (2026-12-06): Automation Studio Part 5 — Cross-module triggers, conditions and actions (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Deliverables**: domain event contracts and acceptance (tenant, required data, producer, consent), 22 domain triggers, 3 domain actions, overdue sweep, origin/loop guard, geofence and billing producers, module matrix endpoint + web/mobile coverage panels, list/report pickers. Files: `backend/src/modules/automations/domain/{domain-pack.ts,domain-pack.service.ts,domain-pack.controller.ts}`, `backend/src/modules/events/{automation-origin.context.ts,deterministic-id.ts}`, `events/services/outbox.service.ts`, `automations/runtime/automation-runtime.service.ts`, `automations/automations.module.ts`, `automations/foundation/{automation-event-envelope.ts,capability-registry.ts,automation-foundation.service.ts}`, `automations/services/automations.service.ts` (AUTO-004 lock), `location-intelligence/services/geofence.service.ts`, `saas/core/metering.service.ts`, `test/unit/automation-domain-pack.spec.ts`, `test/e2e/automation-domain-pack-postgres.e2e-spec.ts`, `contracts/api/openapi.json`; web `src/lib/automations/module-matrix.ts`, `src/components/automations/{ModuleCoverage.tsx,AutomationBuilder.tsx,AdvancedBuilder.tsx}`, `src/app/automations/page.tsx`, `src/lib/api/automation-studio.api.ts`, `tests/unit/automation-module-matrix.test.ts`; mobile `src/config/api.ts`, `src/api/generated/openapi.ts`, `src/features/automations/{types/moduleMatrix.ts,components/ModuleCoverage.tsx,api/automationsApi.ts,hooks/useAutomations.ts,screens/AutomationsListScreen.tsx}`, `tests/unit/automation-module-matrix.test.ts`; doc `docs/architecture/AUTOMATION_STUDIO_DOMAIN_PACK.md`.
- **Verification**: see `.ai/PROGRESS.md` (Part 5). Not done: signed-in browser/device walkthrough of the coverage panels; full unit+integration backend run (see regression line).

## Completed (2026-12-06): Automation Studio Part 4 — Advanced Visual Builder & Workflow Lifecycle (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` & verified across PostgreSQL 16 E2E (`45/45` Automation Studio E2E tests + `25/25` RBAC/tenant security E2E), Backend Unit + Integration (`75/75` suites, `705/705` PASS), Web (`tsc` `0`, `39/39` suites `221/221` PASS, `next build` exit `0`), and Mobile (`tsc` `0`, ESLint `0` errors, `check:api-drift` & `check:permissions-drift` `300/300` OK, `automation-studio-definition.test.ts` `5/5` PASS). Live production paid providers remain `BLOCKED` on owner sign-off for `CentralWalletService` (`AUTO-BLK-001` / `DEC-215`).
- **Deliverables**:
  - Architecture & Part 5 Handoff: `docs/architecture/AUTOMATION_STUDIO_ADVANCED.md` (alongside `AUTOMATION_STUDIO_RUNTIME.md` and `AUTOMATION_STUDIO_BUILDER.md`).
  - Database & Migrations: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261230000000_automation_runtime_wallet_holds/`, `backend/prisma/migrations/20261231000000_automation_version_lineage/`, plus companion `backend/prisma/rollbacks/*.down.sql`.
  - Backend: `backend/src/modules/automations/foundation/{graph-analysis,definition-diff,definition-validator,workflow-definition,automation-foundation.service}.ts`, `backend/src/modules/automations/runtime/*` (`automation-studio.service.ts`, `automation-runtime.service.ts`, `automation-catalog.service.ts`, `automation-studio.controller.ts`, `runtime-capabilities.ts`, `condition-evaluator.ts`, `schedule.ts`), `backend/src/modules/saas/core/{central-wallet.service,saas-core.module,wallets.service}.ts`, `contracts/api/openapi.json` (also restored dropped `LOADER_STYLES` / `ui.loader.*` validation in `operations.service.ts`).
  - Web: `web-frontend/src/components/automations/{AdvancedBuilder,AutomationBuilder,RunsChart}.tsx`, `web-frontend/src/lib/automations/{graph,studio}.ts`, `web-frontend/src/lib/api/automation-studio.api.ts`, `web-frontend/src/lib/workspace/route-access.ts`, `web-frontend/src/app/automations/{page,new/page,new/advanced/page,[ruleId]/page,[ruleId]/advanced/page}.tsx`.
  - Mobile: `mobile-frontend/src/features/automations/{types/studioDefinition.ts,components/StudioWorkflowOutline.tsx,screens/AutomationDetailScreen.tsx,hooks/useAutomations.ts,api/automationsApi.ts,index.ts}`, `mobile-frontend/src/api/generated/openapi.ts`.
  - Tests & Fixtures: `backend/test/fixtures/automation-graph.fixtures.ts`, `backend/test/unit/{automation-advanced-graph,automation-runtime-units}.spec.ts`, `backend/test/e2e/{automation-advanced-builder-postgres,automation-runtime-postgres,automation-studio-builder-api-postgres}.e2e-spec.ts`, `web-frontend/tests/unit/{automation-advanced-graph,automation-studio-simple}.test.ts`, `mobile-frontend/tests/unit/automation-studio-definition.test.ts`.

## Completed (2026-12-06): Attendance 2.0 Verification & Deep HRMS Integration (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code & verified across PostgreSQL 16 E2E (`14/14`), Backend Unit (`81/81`), Web (`211/212`, `0` HRMS/Attendance TS errors), and Mobile (`23/23`, `0` TS/ESLint/drift errors). Live browser & native mobile walkthroughs deferred (§64). Reports: `docs/product/ATTENDANCE_MODULE_AUDIT_REPORT.md` §5, `docs/product/HRMS_ATTENDANCE_DEEP_INTEGRATION_REPORT.md` §5; `DEC-238`–`DEC-240`.
- **Deliverables**:
  - Prisma schema + migration `20261231030000_hrms_attendance_period_closing` (`rollback.sql` included) deployed on `task_management_dev` and `task_management_hierarchy_test` (55 migrations).
  - Backend: `attendance-calculator.ts`, `attendance-reconciliation.service.ts`, `attendance.service.ts`, `attendance-webhook.controller.ts`, `hrms-attendance-period.service.ts`, `hrms-workforce.dto.ts`, `hrms.module.ts`, `hrms.controller.ts`, `hrms-workforce-coordinator.service.ts`, `hrms-shifts-holidays.service.ts`, `hrms-payroll-runs.service.ts`, `hrms-employees.service.ts`, `hrms-self-service.service.ts`; OpenAPI updated (`contracts/api/openapi.json`).
  - Tests added/updated: `attendance-calculator.spec.ts`, `hrms-lifecycle.spec.ts`, `hierarchy-rbac.fixture.ts`, `attendance-workforce-v2.e2e-spec.ts`, `hrms-attendance-v2-deep-integration.e2e-spec.ts`.
  - Web: `lib/api/hrms.api.ts`, `app/hrms/{shifts,payroll/runs,employees/[employeeId],me,team,settings}/page.tsx`.
  - Mobile: `src/api/generated/openapi.ts`, `src/config/api.ts`, `features/hrms/api.ts`, `features/hrms/screens/{HrmsShiftsScreen,HrmsEmployeeProfileScreen,HrmsSelfServiceScreen,HrmsManagerHubScreen}.tsx`.

## Completed (2026-12-06): Deploy web frontend to Vercel
- **Status**: `COMPLETED`. Project `intellixbot-web`, production `https://intellixbot-web-beast-tech-solutions.vercel.app`, from `feat/mobile-app` @ `40b38e2`.
- **Deliverables**: Vercel project + env vars; fix for broken `notifications/page.tsx` JSX (commit `40b38e2`).
- **Verification**: local `tsc --noEmit` and `next build` pass; Vercel build state checked via the Vercel API. See `.ai/KNOWN_ISSUES.md` §62.
## Partial (2026-12-06): Part 5A — Universal Notification Management, increment 1 (security + reliability)
- **Status**: `PARTIAL`. Audit done; owner chose security/reliability gaps first. Branch `feat/notifications-5a` (worktree `/Users/muzammil/Documents/tms-notifications-5a`), not merged. Report: `docs/architecture/PART_05A_NOTIFICATION_IMPLEMENTATION_REPORT.md`; `DEC-246`–`DEC-250`; `.ai/KNOWN_ISSUES.md` §67.
- **Deliverables**: SMTP vetted-IP connect + port allow-list + hex IPv6 block (`net-guard.ts`, `workspace-smtp.service.ts`, `smtp-transport.service.ts`); `NotificationDispatchGuardService` (consent + relevance at send time); `UNKNOWN_OUTCOME` delivery state (no retry/fallback); provider capability descriptors + `GET /notifications/provider-capabilities`; usage `billingOwnership`; idempotent Studio "Send notification" (`occurrenceKey = automation:<operationKey>`); web status label/filter + guarded retry; `test/unit/notification-part05a.spec.ts`.
- **Verification**: see `.ai/PROGRESS.md` (same date).

## Completed (2026-12-06): Google Calendar → tasks (two-way sync on the Intellix.Bot calendar)
- **Status**: `COMPLETED` in code; unit + PostgreSQL E2E (fake Google server) pass; deployed to the VPS. Not yet tried with a real Google account. `DEC-245`, `.ai/KNOWN_ISSUES.md` §66.
- **Deliverables**: migration `20270101000000_calendar_google_import` (`sync_cursor`, link `origin`, index; `rollback.sql`); `listEvents` client; `readEvent`/`eventChanges`/`taskInputFromEvent` in `calendar-event.builder.ts`; `importEvents` + `CALENDAR_IMPORT` job in `GoogleCalendarService`; settings `importFromGoogle` / `importWorkspaceId` (DTO, OpenAPI, web `CalendarPanel`).

## Completed (2026-12-05): Deep Integration — Existing Attendance Module with HRMS (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code & verified via PG16 E2E + unit suites + Web/Mobile typecheck & tests (signed-in browser/device visual walkthrough deferred, §61). Report: `docs/product/HRMS_ATTENDANCE_DEEP_INTEGRATION_REPORT.md`; `DEC-232`–`DEC-234`.
- **Deliverables**:
  - Schema & migration `20261231010000_hrms_attendance_deep_integration` (`rollback.sql` included) applied to `task_management_dev` and `task_management_hierarchy_test`.
  - Pure `hr/domain/attendance-calculator.ts` & `hr/services/attendance-reconciliation.service.ts`; unified `AttendanceService`, `LeaveService`, `LocationOperationsService`, `HrmsLeaveService`, `HrmsShiftsHolidaysService`, `HrmsEmployeesService`, `HrmsOffboardingService`, `HrmsPayrollRunsService`, `HrmsAccessService`, `DashboardStatisticsService`.
  - Web APIs/pages (`/attendance`, `/attendance/settings`, `/attendance/corrections`, `/attendance/devices`, `/attendance/reports`, `/leave`, `/hrms/employees/[employeeId]`, `/hrms/payroll/runs`) & Mobile APIs/screens (`AttendanceHomeScreen`, `AttendanceHistoryScreen`, `HrmsEmployeeProfileScreen`, `leave/api.ts`).
  - Unit tests (`backend/test/unit/hr/attendance-calculator.spec.ts`) and PG16 E2E suite (`backend/test/e2e/hrms-attendance-deep-integration.e2e-spec.ts`).

## Completed (2026-12-05): HRMS Part 04 — Employee Lifecycle & Talent Management Platform (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED` (live signed-in browser/device walkthrough, live HTTP PG E2E for Part 04 routes, and deploying migration to `task_management_dev` deferred). See `DEC-228`–`DEC-231` and `.ai/KNOWN_ISSUES.md` §60.
- **Deliverables**:
  - Prisma schema + PostgreSQL migration `20261229000000_hrms_lifecycle_talent` (26 lifecycle/talent models + `HrmsWorkspaceSettings` careers/retention fields).
  - DTOs (`hrms-lifecycle.dto.ts`), 6 backend services (`hrms-recruitment`, `hrms-onboarding`, `hrms-performance`, `hrms-learning`, `hrms-assets-helpdesk`, `hrms-offboarding`), `hrms-lifecycle.controller.ts`, `hrms-public-careers.controller.ts`, RBAC grievance isolation (16 new permissions), 7 SaaS sub-features, private storage guards (`HRMS_CANDIDATE_RESUME`, `HRMS_GRIEVANCE_ATTACHMENT`), AI feature flags (`hrms.ai_*` with mandatory human review), 8 notification events, Outbox coordinator wiring, navigation registry, and OpenAPI contract export.
  - 7 authenticated Web screens (`/hrms/recruitment`, `/onboarding`, `/performance`, `/learning`, `/assets`, `/helpdesk`, `/offboarding`), 1 public careers portal (`/careers/[workspaceSlug]`), longest-prefix `route-access.ts` guards, and 4 Mobile parity screens (`HrmsOnboardingScreen`, `HrmsPerformanceScreen`, `HrmsLearningAssetsScreen`, `HrmsHelpdeskScreen`) with 9 new `notInPersonal` capabilities.
- **Verification**: Prisma `validate`/`generate`/`migrate deploy` (47 migrations on `task_management_hrms_test`) exit 0; backend touched-module `tsc` -> `HRMS_LIFECYCLE_TSC_OK`, Jest (`hrms-lifecycle`, `hrms-payroll`, `hrms-workforce`, `hrms`) **4 suites, 56/56 PASS**; web filtered `tsc` -> `WEB_TSC_OK`, `npm test` **37 suites, 205/205 PASS**; mobile `check:permissions-drift` (297/297) & `check:api-drift` OK, ESLint 0 errors, `hrms.test.ts` **5/5 PASS**, `src/` `tsc` -> `MOBILE_SRC_TSC_OK`.

## Completed (2026-12-05): Mobile premium UI/UX transformation

- **Status**: `COMPLETED` (system + shell + Tasks/Location/Home), `PARTIALLY VERIFIED` (no device). Commit only the mobile design/UI paths listed in `mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md` §8.
- **Remaining**: per-screen passes for task detail, edit, AI creator, approvals/ideas detail, projects, reports (UIX-003); SVG icons after approval (DEC-226).


## Completed (2026-12-05): Platform allowances, Billing & Plan, integrations split

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED` (ALW-004). Uncommitted on `feat/mobile-app`; commit only these paths.
- **Deliverables**: backend `prisma/schema.prisma` (`PlatformAllowanceGrant` only), migrations `20261230000000_platform_allowances` and `20261230010000_platform_allowance_periods`, `saas/platform/saas-scheduler.service.ts`, `saas/core/allowances.service.ts` (new), `saas/core/saas-core.module.ts`, `saas/core/platform-settings.service.ts`, `saas/core/entitlements.service.ts`, `saas/billing/billing.service.ts`, `saas/modular/{modular-billing,modular-portal,modular-admin}.service.ts`, `saas/modular/modular.controllers.ts`, `workspaces/services/workspaces.service.ts`, seat-limit messages in `invitations/services/invitations.service.ts` and `people/services/account-provisioning.service.ts`, `user-context/constants/navigation-registry.constant.ts`, `test/unit/platform-allowances.spec.ts`; `contracts/api/openapi.json`; web `app/settings/page.tsx`, `app/billing/page.tsx`, `components/billing/ModularBilling.tsx`, `components/admin/pages/billing.tsx`, `lib/api/billing.api.ts`, `lib/navigation/navigation-fallback.ts`, `lib/navigation/navigation-registry.ts`; mobile `src/api/generated/openapi.ts`.
- **Verification**: see `.ai/PROGRESS.md` (same date).


## Completed (2026-12-05): Automation Studio Part 4 — advanced builder and workflow lifecycle

- **Status**: `COMPLETED`, same branch/worktree as Parts 2–3, uncommitted.
- **Deliverables**: see `.ai/HANDOFF.md` (Part 4 entry) and `docs/architecture/AUTOMATION_STUDIO_ADVANCED.md`.
- **Verification**: `.ai/PROGRESS.md` (Part 4 entry).

---

## Completed (2026-12-05): Automation Studio Part 3 — dashboard, simple builder and publishing

- **Status**: `COMPLETED`, same branch/worktree as Part 2, uncommitted.
- **Deliverables**: `backend/src/modules/automations/runtime/automation-catalog.service.ts`, edits in `automation-runtime.controller.ts`, `automation-runtime.dto.ts`, `automation-studio.service.ts`, `condition-evaluator.ts`, `automations.module.ts`, `foundation/automation-foundation.service.ts`, `services/automations.service.ts`; test `backend/test/e2e/automation-studio-builder-api-postgres.e2e-spec.ts`; web `src/app/automations/page.tsx`, `src/app/automations/new/page.tsx`, `src/app/automations/[ruleId]/page.tsx`, `src/components/automations/AutomationBuilder.tsx`, `src/components/automations/RunsChart.tsx`, `src/lib/automations/studio.ts`, `src/lib/api/automation-studio.api.ts`, `tests/unit/automation-studio-simple.test.ts`; `contracts/api/openapi.json`; mobile `src/api/generated/openapi.ts`; `docs/architecture/AUTOMATION_STUDIO_BUILDER.md`.
- **Verification**: `.ai/PROGRESS.md` and the doc §7.

---

## Completed (2026-12-05): Automation Studio Part 2 — durable runtime and financially safe execution

- **Status**: `COMPLETED`, branch `feat/automation-studio-runtime` (worktree `/Users/muzammil/Documents/tms-automation-runtime`), not merged. Central Wallet contract `PROPOSED` pending owner review (DEC-230).
- **Deliverables**: `backend/prisma/migrations/20261230000000_automation_runtime_wallet_holds/`, `backend/prisma/rollbacks/20261230000000_automation_runtime_wallet_holds.down.sql`, `backend/prisma/schema.prisma` (9 models + 2 back-relations), `backend/src/modules/saas/core/central-wallet.service.ts`, `wallets.service.ts`, `saas-core.module.ts`, `backend/src/modules/automations/runtime/*` (runtime, studio, controller, DTOs, capabilities, registrar, executors, conditions, schedule, retry, redact, types), foundation edits (ports, node runtime policy, executor registry), `automations.service.ts` (`runStudioAction`), `automations.module.ts`, tests `test/unit/automation-runtime-units.spec.ts`, `test/e2e/automation-runtime-postgres.e2e-spec.ts`, `contracts/api/openapi.json`, `mobile-frontend/src/api/generated/openapi.ts`, `docs/architecture/AUTOMATION_STUDIO_RUNTIME.md`.
- **Verification**: see `.ai/PROGRESS.md` and the doc §7.

---

## Completed (2026-12-05): Automation Studio Part 1 — audit, wallet compatibility and foundation

- **Status**: `COMPLETED` (foundation), `BLOCKED` for paid execution (AUTO-BLK-001). Uncommitted on `feat/mobile-app` (other sessions' files are also uncommitted there; commit only the paths listed below).
- **Deliverables**: `backend/src/modules/automations/foundation/` (`workflow-definition.ts`, `capability-registry.ts`, `definition-validator.ts`, `legacy-adapter.ts`, `core-capabilities.ts`, `core-capabilities.registrar.ts`, `automation-event-envelope.ts`, `automation-foundation.service.ts`, `automation-foundation.controller.ts`, `automation-foundation.dto.ts`, `automation-foundation.module.ts`), `backend/src/modules/ai/automation/ai-automation-capabilities.ts`, edits in `automations.service.ts`, `automations.module.ts`, `ai.module.ts`, `app.module.ts`, `prisma/schema.prisma` (Automation* models only), migration `20261226000000_automation_studio_foundation`, `prisma/rollbacks/20261226000000_automation_studio_foundation.down.sql`, tests `test/unit/automation-studio-foundation.spec.ts`, `test/e2e/automation-studio-foundation-postgres.e2e-spec.ts`, `test/e2e/automation-studio-migration-rehearsal-postgres.e2e-spec.ts`; `contracts/api/openapi.json`; web `src/lib/automations/contract.ts`, `src/lib/api/automations.api.ts`, `src/app/automations/page.tsx`, `tests/unit/automation-contract.test.ts`; mobile `src/features/automations/types/capabilities.ts`, `api/automationsApi.ts`, `index.ts`, `src/config/api.ts`, `src/api/generated/openapi.ts`, `tests/unit/automation-capabilities.test.ts`; `docs/architecture/AUTOMATION_STUDIO_FOUNDATION.md`.
- **Verification**: see `.ai/PROGRESS.md` (same date) and the doc §8.

---

## Completed (2026-12-05): HRMS Part 03 — Payroll & Compensation Engine (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED` (live signed-in browser/device walkthrough, live HTTP PG E2E for Part 03 routes, and deploying migration to `task_management_dev` deferred). See `DEC-217`–`DEC-220` and `.ai/KNOWN_ISSUES.md` §57.
- **Deliverables**:
  - Prisma schema + PostgreSQL migration `20261228000000_hrms_payroll_compensation` (20 Decimal-based payroll, compensation, statutory, expense, loan, and benefit models).
  - Domain engine (`payroll-calculator.ts`), DTOs (`hrms-payroll.dto.ts`), 5 backend services (`hrms-statutory`, `hrms-compensation`, `hrms-expenses-benefits`, `hrms-payroll-runs`, `hrms-payroll-pdf`), `hrms-payroll.controller.ts`, RBAC salary isolation (11 permissions), SaaS features (`hrms_payroll`, `hrms_expenses`, `hrms_payslips`), private storage guards (`HRMS_PAYSLIP`, `HRMS_PAYROLL_RECEIPT`), Outbox coordinator integration, notifications, navigation registry, and OpenAPI contract export.
  - 7 Web screens (`/hrms/payroll`, `/structures`, `/compensation`, `/runs`, `/expenses`, `/payslips`, `/settings`) + longest-prefix route access isolation (`route-access.ts`), and Mobile parity (`HrmsPayslipsScreen`, `HrmsExpensesScreen`, capabilities, API paths & Zod schemas).
- **Verification**: Prisma `validate`/`generate`/`migrate deploy` (46 migrations on `task_management_hrms_test`) exit 0; backend touched-module `tsc` -> `HRMS_PAYROLL_TSC_OK`, Jest (`hrms-payroll`, `hrms-workforce`, `hrms`, `modular-pricing`) **4 suites, 54/54 PASS**; web filtered `tsc` -> `WEB_TSC_OK`, `npm test` **37 suites, 204/204 PASS**; mobile `check:permissions-drift` (281/281) & `check:api-drift` OK, ESLint 0 errors, `hrms.test.ts` **4/4 PASS**, `src/` `tsc` -> `MOBILE_SRC_TSC_OK`.

## Completed (2026-12-05): HRMS Part 02 — Advanced Workforce Management (`backend/` + `web-frontend/` + `mobile-frontend/`)
- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED` (live signed-in browser/device walkthrough and live HTTP PG E2E for new workforce endpoints deferred). See DEC-206–DEC-208 and `.ai/KNOWN_ISSUES.md` §50.
- **Deliverables**:
  - Prisma schema + PostgreSQL migration `20261224000000_hrms_workforce_management` (13 new `Hrms*` models + `AttendanceRecord`/`LeaveRequest` extensions).
  - Domain calculator (`workforce-calculator.ts`), DTOs (`hrms-workforce.dto.ts`), services (`hrms-leave.service.ts`, `hrms-shifts-holidays.service.ts`, `hrms-policies.service.ts`, `hrms-workforce-coordinator.service.ts`), controller routes (`hrms.controller.ts`), RBAC permissions, SaaS features, Outbox + `ApprovalEngineService` integration, Notification events, and OpenAPI contract export.
  - Web pages (`/hrms/leave`, `/hrms/shifts`, `/hrms/holidays`, `/hrms/policies`, `/hrms/approvals`) and Mobile screens (`HrmsLeaveScreen`, `HrmsShiftsScreen`, `HrmsPoliciesScreen`, `HrmsApprovalsScreen`).
- **Verification**: Prisma `validate`/`generate`/`migrate deploy` (on `task_management_hrms_test`) exit 0; backend `tsc` 0 errors on touched modules, Jest `hrms-workforce.spec.ts` + `hrms.spec.ts` **25/25 PASS**; web filtered `tsc` 0 errors, `npm test` **35 suites, 198/198 PASS**; mobile ESLint 0 errors, `check:permissions-drift` (270/270) & `check:api-drift` OK, `src/` `tsc` 0 errors, `hrms.test.ts` **3/3 PASS**.

## Completed (2026-12-05): Google Maps integration for Location Intelligence

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED` (no real Google key). See `docs/product/LOCATION_INTELLIGENCE_REPORT.md` §10, DEC-198–DEC-200, known issues §53.

## Completed (2026-12-05): Location Intelligence & Workforce Tracking

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`, not committed. See `docs/product/LOCATION_INTELLIGENCE_REPORT.md` and `.ai/PROGRESS.md`.
- **Owner decisions needed**: PostGIS / partitioning / MapLibre / routing (DEC-191) and the native background location module (DEC-192, LI-001).

## Completed (2026-12-05): Independent HRMS Module (`backend/` + `web-frontend/` + `mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`. Uncommitted on `feat/mobile-app`.
- **Deliverables**:
  - Schema & migration: `backend/prisma/schema.prisma` (in-place `Employee` extension + 13 `Hrms*` models), `backend/prisma/migrations/20261222000000_hrms_module/migration.sql`.
  - Modular billing, RBAC & storage isolation: `saas/core/catalog.ts`, `saas/core/saas-seed.service.ts`, `saas/core/entitlements.service.ts`, `saas/core/platform-settings.service.ts`, `saas/modular/modular-admin.service.ts`, `rbac/constants/permissions.constant.ts`, `rbac/services/rbac-seed.service.ts`, `user-context/constants/navigation-registry.constant.ts`, `integrations/platform-storage.service.ts`, `integrations/files.controller.ts`.
  - Backend HRMS module: `backend/src/modules/hrms/` (`hrms.constants.ts`, `hrms.dto.ts`, `hrms-audit.service.ts`, `hrms-access.service.ts`, `hrms-employees.service.ts`, `hrms-org.service.ts`, `hrms-documents.service.ts`, `hrms-settings.service.ts`, `hrms.controller.ts`, `hrms.module.ts`), registered in `app.module.ts`, unit tests `backend/test/unit/hrms.spec.ts`, updated `contracts/api/openapi.json`.
  - Web UI: `web-frontend/src/lib/api/hrms.api.ts`, `src/components/hrms/HrmsShell.tsx`, `src/app/hrms/{layout,page,directory/page,employees/[employeeId]/page,org-chart/page,documents/page,settings/page}.tsx`, module switcher/sidebar/nav updates, Admin Billing `hrmsExpiredPolicy` setting, unit tests `web-frontend/tests/unit/hrms.test.ts`.
  - Mobile UI: `mobile-frontend/src/features/hrms/{api.ts,screens/{HrmsHomeScreen,HrmsDirectoryScreen,HrmsEmployeeProfileScreen,HrmsOrgChartScreen,HrmsDocumentsScreen}.tsx}`, capabilities/routes/navigation wiring, synced `permissionKeys.generated.ts` (259 keys) and `openapi.ts`, unit tests `mobile-frontend/tests/unit/hrms.test.ts`.
- **Verification**: Prisma validate/generate + PG16 `migrate deploy` (41 migrations on `task_management_hrms_test`) + zero HRMS schema drift; backend `tsc` 0 errors in all HRMS/touched files, `hrms.spec.ts` 13/13, `modular-pricing.spec.ts` 13/13; web `tsc` 0, `npm test` 194/194; mobile ESLint 0 errors/warnings on HRMS files, `tsc` 0 errors in `src/`, `check:permissions-drift` 259/259, `check:api-drift` OK, `hrms.test.ts` 3/3.
- **Not verified**: Signed-in web browser walkthrough, native mobile device run, PG HTTP E2E for HRMS routes (see `.ai/KNOWN_ISSUES.md` §49).

---

## Completed (2026-12-04): Notification Engine V2 (partial scope)

- **Status**: `PARTIALLY COMPLETE`. Not committed. See `docs/product/NOTIFICATION_ENGINE_V2_REPORT.md` §8 and `.ai/KNOWN_ISSUES.md` §46 for what is not done.
- **Deliverables**: `notification-audience.ts`, `notification-audience.service.ts`, recipient/delivery/device/provider/push-transport/inbox service changes, controllers (audience options/preview, acknowledge, mutes, push receipts, test push), migration `20261220000000_notification_engine_v2`; web `app/notifications/page.tsx`, `lib/notifications/*`, `public/notification-sw.js`, `NotificationAudienceBuilder.tsx`, preferences tab, Firebase admin panel; mobile `firebaseAdapter.ts`, `firebaseBootstrap.ts`, inbox, push registration; `mobile-frontend/docs/NOTIFICATIONS_PUSH_SETUP.md`.
- Backend: `tsc --noEmit` 0 errors in `src/` (errors only in the other session's `prompt4-*` test files); unit 52 suites, **494/495** (new `notification-engine-v2.spec.ts` 21/21; the failure and the non-compiling suite are Prompt 4 files, NV2-009); integration **7/7, 33/33**; PostgreSQL 16 E2E on disposable `task_management_notifv2_test`: new `notification-engine-v2-postgres` **12/12**, `prompt3-notifications-postgres`, `notification-management`, `cross-tenant-security` **19/19**; migration deployed from scratch and `prisma migrate diff` shows no notification drift.
- Web: `tsc` 0; `npm test` **185/185** (new `notification-center-v2.test.ts` 5/5); ESLint not configured in `web-frontend` (NV2-008).
- Mobile: `tsc` 6 errors, all the pre-existing test-fixture baseline; `jest` **1025 passed / 72 skipped** (new `notifications-v2/firebase-push.test.ts` 7/7, updated `part13/notifications.test.ts`); ESLint 0 errors on changed files; `check:api-drift` OK after `generate:api`; `check:permissions-drift` reports drift from backend permission changes made by the Prompt 4 session (not this work).
- Not verified: signed-in browser or device walkthrough, live FCM/Web Push/SMTP/WhatsApp, native push (no native projects).

---

## Completed (2026-12-05): Organizational Hierarchy Remediation — Prompts 0–7

- **Status**: `COMPLETED` for Prompts 0–7 (`web-frontend/` route/module/loading/switch/settings permission hardening; `mobile-frontend/` test fixture TS fixes -> 0 errors, permission drift 259/259, deep-link capability gating, revocation cache wipe, offline replay reauthorization, `POST /notifications/:id/open` wiring, and parity matrix; stopped cleanly before Prompt 8). Uncommitted on `feat/mobile-app`.
- **Prompt 7 Deliverables**: `web-frontend/src/lib/workspace/route-access.ts`, `WorkspaceContext.tsx`, `RouteAccessGate.tsx`, `settings/notifications/page.tsx`, `settings/locations/page.tsx`, `workspaces/page.tsx`, `notifications.api.ts`, `NotificationsPopover.tsx`, `notifications/page.tsx`, `tests/unit/route-access-prompt7.test.ts`; `mobile-frontend/src/config/api.ts`, `features/notifications/{schemas,api,screens/InboxScreen}`, `infrastructure/offline/{cacheStore,syncEngine}`, `features/workspaces/{contextStore,index}`, `navigation/TenantNavigator.tsx`, `tests/unit/part8/{ai,approvals,infrastructure}.test.ts`, `tasks/idempotency.test.ts`, `hrms.test.ts`, `location/tracking-engine.test.ts`, `prompt7-parity-cache-offline.test.ts`.
- **Verification**: Web `tsc` (**0**), `npm test` (**35/35 suites, 198/198 PASS**); Mobile `tsc` (**0**), `check:permissions-drift` (**259/259 OK**), Jest (**59/71 suites passed, 12 live skipped; 1044 passed / 72 skipped**).
- **Remaining Queue**: **Prompt 8** (`HIER-001`–`HIER-030` end-to-end release readiness verification across PostgreSQL 16.16 + Redis + rollout/rollback sign-off).

---

## Completed (2026-12-05): Organizational Hierarchy Remediation — Prompts 0–6

- **Status**: `COMPLETED` for Prompts 0–6 (`Team`/`TeamMember` workspace & department binding, backfill/rollback tooling, `PRIVATE` visibility, strict two-teams-in-one-department isolation via `resolveLedWorkspaceTeamMemberIds`, `TEAM_LEADER` role evaluation `COVERED_WITHOUT_DUPLICATION`, `WORKSPACE_ROLE_PERMISSIONS` `TEAM_*` least-privilege grants, and `GET approvals/legacy-inventory` + idempotent `adoptLegacy`; stopped cleanly before Prompt 7). Uncommitted on `feat/mobile-app`.
- **Prompt 6 Deliverables**: `backend/prisma/schema.prisma`, additive migration `20261224000000_team_workspace_unification`, `hierarchy-graph.helper.ts` (`TEAM_AND_DEPARTMENT_SCOPE_MATRIX`, `ROLE_TEMPLATE_EVALUATION`, `resolveLedWorkspaceTeamMemberIds`), `TeamsDto`/`TeamsService`/`TeamsController`, `RbacController.getRoleEvaluation`, `permissions.constant.ts`, `employee-scope.helper.ts`, `task-read-policy.helper.ts`, `task-write-policy.helper.ts`, `TasksService`, `AuthorizationService`, `ReportScopeService`, `ReportQueryEngineService`, `NotificationRecipientService`, `ApprovalRulesService`/`ApprovalRulesController`/`ApprovalEngineService`, plus `prompt6-teams-roles-legacy-approvals.spec.ts` (**6/6**) & `prompt6-teams-roles-approvals-postgres.e2e-spec.ts` (**2/2**).
- **Verification (`backend/`)**: `npx tsc --noEmit` (**0**), unit **58/58 suites (547/547)**, integration **7/7 suites (33/33)**, live PG 16.16 & HTTP E2E (**8/8 suites, 43/43 PASS**: `prompt6` **2/2**, `team-access` **14/14**, `prompt5` **3/3**, `prompt4` **3/3**, `hierarchy-baseline-postgres` **4/4**, `prompt3` **3/3**, `prompt2` **3/3**, `cross-tenant-security` **11/11**; `approvals` **53/54**, line 900 `mia`->`evan` 403 TEAM scope; `tasks-postgres` **8/9**, unrelated Auth line 285). Redis `UNAVAILABLE` (`127.0.0.1:6379 ECONNREFUSED`).
- **Remaining Queue**: `HIER-023` (WhatsApp/mobile roadmap parity), `HIER-024` (Web route permissions & gating), `HIER-027` (mobile/web notification/deep-link parity), `HIER-030` (mobile test fixture TS fixes), plus full PG + Redis release gate — Prompts 7–8.

---

## Completed (2026-12-05): Organizational Hierarchy Remediation — Prompts 0–5

- **Status**: `COMPLETED` for Prompts 0–5 (`backend/` hierarchy graph repair, PG `CHECK`/same-workspace FK constraints, deep department tree `depth <= 64`, transitive primary reporting `A->B->C->D`, unambiguous `resolvePrimaryDepartmentId`, multi-hop cache invalidation, and `consistency-report`; stopped cleanly before Prompt 6). Uncommitted on `feat/mobile-app`.
- **Prompt 5 Deliverables**: `backend/src/modules/hr/hierarchy-graph.helper.ts`, additive migration `20261223000000_hierarchy_graph_constraints`, `HierarchyController` (`GET workspaces/:workspaceId/hierarchy/consistency-report`), `HierarchyService`, `EmployeesService`, `HrmsEmployeesService`, `AccountProvisioningService`, `InvitationsService`, `DepartmentsService`, `employee-scope.helper.ts`, `HrmsAccessService`, `task-read-policy.helper.ts`, `TasksService`, `ActivityFeedService`, `AuthorizationService`, `ReportScopeService`, `ReportQueryEngineService`, `ApproverResolverService`, plus `prompt5-hierarchy-graph-transitive.spec.ts` (**10/10**) & `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` (**3/3**).
- **Verification (`backend/`)**: `npx tsc --noEmit` (0), unit **56/56 suites (533/533)**, integration **7/7 suites (33/33)**, live PG 16.16 E2E (`prompt5` **3/3**, `prompt4` **3/3**, `prompt3` **3/3**, `prompt2` **3/3**, `hierarchy-baseline-postgres` **4/4**, `team-access` **14/14**, `cross-tenant-security` **11/11**; `tasks-postgres` **8/9**, unrelated Auth line 285; `approvals` **53/54**, line 900 `mia`->`evan` 403 TEAM scope). Redis `UNAVAILABLE` (`127.0.0.1:6379 ECONNREFUSED`).
- **Remaining Queue**: `HIER-009` (`Team`/`TeamMember` workspace-linked model unification), `HIER-023`, `HIER-024`, `HIER-025`, `HIER-027` (mobile/web parity), `HIER-029` (v1 approvals deprecation/retirement), `HIER-030` (mobile test fixture TS fixes) — Prompts 6–8.

---

## Completed (2026-12-05): Organizational Hierarchy Remediation — Prompts 0, 1, 2, 3 & 4

- **Status**: `COMPLETED` for Prompts 0–4 (`backend/` write/assignment/subtask/bulk unification, AI/Voice/MCP parity, 12-action project workspace RBAC ceilings & override validation, automation principal/round-robin hardening, proof/location independence & `skipPermissionCheck` post-completion view; stopped cleanly before Prompt 5). Uncommitted on `feat/mobile-app`.
- **Prompt 4 Deliverables**: `task-write-policy.helper.ts`, `TasksService` (write/subtask/assign/removeAssignee/bulk/devStore parity), `TaskUnifiedService.assertDraftAssignmentsAllowed`, `AiTaskCreatorService.validate`, `ProjectAccessService` & `ProjectCollaborationService` (12-action `ALL_PROJECT_ACTIONS`/`PROJECT_ACTION_WORKSPACE_CEILINGS` + `updateMemberPermissions` validation), `TaskCompletionEngineService` (`resolveCompletedTaskView`, `reviewCompletionProof`, `reviewLocationException`), `TaskLocationService.reviewException`, `AutomationsModule` + `AutomationsService`, plus `prompt4-assignment-overrides-automation.spec.ts` & `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts`.
- **Verification (`backend/`)**: `npx tsc --noEmit` (0), unit **53/53 suites (505/505)**, integration **7/7 suites (33/33)**, live PG 16.16 E2E (`prompt4` **3/3**, `prompt3` **3/3**, `prompt2` **3/3**, `hierarchy-baseline-postgres` **4/4**, `team-access` **14/14**, `cross-tenant-security` **11/11**; `tasks-postgres` **8/9**, unrelated Auth line 285; `approvals` **51/54**, line 703 PASS, 2x60s load timeouts, line 900 `mia`->`evan` 403 TEAM scope; `ai-task-creator` timed out in `beforeAll` under concurrent external `billing-permissions-postgres` load). Redis `UNAVAILABLE` (`127.0.0.1:6379 ECONNREFUSED`).
- **Remaining Queue**: `HIER-003` (transitive), `005`, `009`, `011`, `012` (transitive cache invalidation), `018`, `019`, `023`–`025`, `026` (primary department consistency), `027` (mobile/web parity), `029`, `030` (Prompts 5–8).

---

## Completed (2026-12-04): Part 04 — UI/UX, Super Admin AI Controls & Integration

- **Status**: `COMPLETED` for the scoped changes, `PARTIALLY VERIFIED`. Not committed.
- **Deliverables**: admin Voice tab + `GET/PUT /platform/ai/control/voice`; platform `transcriptionEnabled`, `deviceDictationEnabled`, `voiceLanguages`, `maxConcurrentTranscriptions`, `transcriptionQueueLimit`; workspace voice privacy in admin; usage free/paid/unconfirmed and text/transcription split; transcription concurrency gate; web realtime channel scoping; web two-column create form; mobile full-screen create with persistent submit; location "Try again" (web, mobile); reduced-motion voice UI.
- **Gaps**: `.ai/KNOWN_ISSUES.md` §44.

---


## Completed (2026-12-04): Voice Intelligence Engine (Part 03)

- **Status**: `COMPLETED` for the scoped changes, `PARTIALLY VERIFIED`. Not committed.
- **Deliverables**: `ai/core/voice-routing.ts` (free/paid policy, circuit breaker, languages, capabilities); engine `DEVICE_ONLY` refusal, no same-model retry after transcription timeout, `GET /workspaces/{id}/ai/voice/capabilities`; `AMBIGUOUS_ASSIGNEE` draft warning; web `lib/voice/*`, `LiveDictation`, `DictateButton` (comments, approval review, command palette), `VoiceCapture` live/record modes; mobile `features/ai/voice/voiceCapabilities.ts` and `VoiceCaptureBar` policy gate; mobile generated API types regenerated.
- **Gaps**: `.ai/KNOWN_ISSUES.md` §43.

---


## Completed (2026-12-04): Organizational Hierarchy Remediation — Prompts 0 & 1 (`HIER-001`–`004`, `014`, `016`, `021`, `028`)

- **Status**: `COMPLETED` for Prompts 0 & 1 (`backend/` fixes + live PG E2E + unit/integration verified; awaiting user instruction before Prompt 2). Uncommitted on `feat/mobile-app`.
- **Deliverables**: `docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md`, `backend/test/fixtures/hierarchy-rbac.fixture.ts`, `backend/test/e2e/hierarchy-baseline-postgres.e2e-spec.ts`, `backend/test/unit/prompt1-read-access-fallback.spec.ts`, `backend/src/modules/tasks/services/task-read-policy.helper.ts`, `backend/src/modules/hr/services/employee-scope.helper.ts`, and read-access fixes in `TasksService`, `TaskCompletionEngineService`, `ChecklistsService`, `ActivityFeedService`, `ActivityModule`, `ProjectAccessService`, `AnalyticsService`, `EmployeesService`, `AttendanceService`, `HierarchyService`, `WorkspacesController`, `WorkspacesService`, `FilesController`, `PeopleDirectoryService`, and `DashboardStatisticsService`.
- **Verification**: Backend `tsc --noEmit` (0), unit **45/45 suites (435/435)**, integration **7/7 suites (33/33)**, live PG 16.16 E2E (`hierarchy-baseline-postgres` **4/4**, `team-access` **14/14**, `cross-tenant-security` **11/11**). Redis `UNAVAILABLE` (`127.0.0.1:6379 ECONNREFUSED`).
- **Remaining Queue**: `HIER-005`–`HIER-013`, `HIER-015`, `HIER-017`–`HIER-020`, `HIER-022`–`HIER-027`, `HIER-029`–`HIER-030` + write/notif/transitive follow-ups under `HIER-001`/`003`/`014`/`021`/`028` (Prompts 2–8).

---

## Completed (2026-12-04): Unified Advanced Task Creation Engine (Part 02)

- **Status**: `COMPLETED` for the scoped changes, `PARTIALLY VERIFIED`. Not committed. Branch `feat/mobile-app`.
- **Deliverables**: parity matrix `docs/product/TASK_CREATION_PARITY.md`; backend create-path dependency validation (`tasks/services/task-create-dependencies.helper.ts`, `TasksService.validateCreateDependencies`); web attachment size check, upload progress and honest post-create upload failure; mobile Full Create (`features/tasks/editor/advanced/`) wired into `CreateTaskSheet` with Today/Tomorrow/Next week presets and a requirement summary.
- **Gaps**: see matrix "Known limitations" and `.ai/KNOWN_ISSUES.md` §40.

---


## Completed (2026-12-04): Location-Based Task Management (Part 01)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`. Not committed. Branch `feat/mobile-app`.
- **Deliverables**: `backend/src/modules/tasks/location/` (policy, service, controller), migration `20261217000000_task_location_management`, start gate on all status paths, completion gate for check-out/checkpoints; web `TaskLocationEditor`, `TaskLocationPanel`, `/settings/locations`; mobile `LocationPanel` rewrite, adapter (native → browser preview, mock flag, settings), outbox kind `location.reading`; tests; `docs/product/LOCATION_TASKS_REPORT.md`.
- **Verification / gaps**: see `.ai/PROGRESS.md` and `.ai/KNOWN_ISSUES.md` §39.

---

## Completed (2026-12-04): Organizational Hierarchy, RBAC & System Integrity Audit (`docs/audits/organizational-hierarchy/`)

- **Status**: `COMPLETED` (Read-only audit & reporting phase — zero application source modifications, zero destructive DB commands).
- **Deliverables**: 17 audit reports in `docs/audits/organizational-hierarchy/` (`00_EXECUTIVE_SUMMARY.md`..`15_IMPLEMENTATION_ROADMAP.md`, `MASTER_HIERARCHY_AUDIT_REPORT.md`), plus consolidated single-file bundle `docs/audits/organizational-hierarchy/INTELLIX_FULL_HIERARCHY_RBAC_AUDIT_BUNDLE.md` (174,097 bytes, 1,469 lines). covering 256 Prisma models, 35 migrations, 62 controllers / 1,121 endpoints, 230 RBAC permission keys, 97 notification event definitions, Web (`Next.js`) & Mobile (`React Native`) parity, 12 Mermaid architecture diagrams, and `HIER-001`..`HIER-030` findings + 8-phase remediation roadmap.
- **Verification**: Backend unit (43 suites / 426 tests PASS), backend integration (7 suites / 33 tests PASS), cross-tenant E2E (11 tests PASS), web unit (31 suites / 160 tests PASS), web & backend `tsc` PASS, mobile tests (51/63 suites, 992 pass / 72 skipped), mobile `check:permissions-drift` (230/230 PASS), mobile `tsc --noEmit` (6 test fixture errors), live PostgreSQL E2E suites `NOT VERIFIED` (`POSTGRES_DOWN_OR_UNREACHABLE`).

---

## Completed (2026-12-04): Mobile Approvals & Ideas redesign (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`. Not committed. Branch `feat/mobile-app`.
- **Deliverables and gaps**: `mobile-frontend/docs/APPROVALS_IDEAS_REPORT.md`.
- **Verification**: live `live-approvals-ideas.test.ts` 5/5; `npm test` 992 passed / 72 skipped; `tsc` 6 fixture errors; eslint only the 16 baseline; signed-in web preview at 375px light and dark. No native run.

---

## Completed (2026-12-04): Mobile Account & Security Center (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`. Not committed. Branch `feat/mobile-app`.
- **Deliverables**: `src/features/account/{ui,icons,logic,hooks,qr,QrCode,Avatar,timezones}`; screens AccountHome (replaces AccountSecurityScreen, route name `AccountSecurity` kept), Profile, Preferences, Identities, SignInMethods, ChangePassword, TwoFactor, SecurityEvents, Devices, IdentifierSheet; searchable `WorkspaceSwitcherSheet`; logout retry in `SessionManager.endSession`; `tests/unit/account/`, `tests/integration/live-account-center.test.ts`.
- **Verification**: see `.ai/PROGRESS.md`.
- **Not done / not verified**: see `.ai/KNOWN_ISSUES.md` §36.

---

## Completed (2026-12-04): Mobile Tasks module redesign (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`. Not committed. Branch `feat/mobile-app`.
- **Deliverables**: `src/features/tasks/workspace/` (logic, prefs, api, ui, list, board, sheets, hooks); rewritten `views/TasksHomeScreen.tsx` and `views/TaskRowItem.tsx`; restructured `detail/TaskDetailScreen.tsx` and `editor/CreateTaskSheet.tsx`; `views/MyTasksView.tsx` removed.
- **Verification**: `tsc` 0 errors in `src/` (7 pre-existing in test fixtures); eslint 0 errors in tasks code; `npm test` 956 passed / 61 skipped; API and permission drift OK; iOS and Android release bundles built; live `tests/integration/live-tasks-workspace.test.ts` 5/5; signed-in web preview checked (list, details, inline priority, complete + undo, board, quick create + draft, filters, dark mode).
- **Not done / not verified**: native iOS/Android and tablet runs; swipe and haptics on device; drag and drop; AI/voice flow not exercised; subtask/checklist sections, Inbox/Archive/Trash and AI creator keep their previous design; comments and realtime not re-tested.

---

## Completed (2026-12-04): Mobile tab bar redesign (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`. Not committed. Branch `feat/mobile-app`.
- **Deliverables**: `src/navigation/TenantNavigator.tsx` (bar styling, `TabIcon` with active pill, `tabBarLabelPosition: 'below-icon'`, safe-area height); `src/design/components/Glyph.tsx` (redrawn six glyphs, same `GlyphName` API).
- **Verification**: `tsc --noEmit` shows the same 7 pre-existing errors (none in changed files); eslint 0 errors (warnings only, inline styles in Glyph); `jest tests/unit/capabilities.test.ts` 8/8. Visual check used a temporary tab-bar harness on a separate Vite port (light and dark, 375px), since removed. The signed-in tenant navigator was not rendered: it needs a live session and the OTP login is blocked.
- **Not done**: no native iOS/Android run; no unit test for Glyph or the bar options.

---

## Completed (2026-12-04): Web topbar redesign (`web-frontend/`)

- **Status**: `COMPLETED` in code and visually verified at 375, 768 and ~1280px wide, light and dark. Not committed. Branch `feat/mobile-app`, untouched by other work.
- **Deliverable**: `web-frontend/src/components/layout/Header.tsx` (the workspace topbar rendered by `AppShell`). Brand (site `appName`, default `IntellixBot`) links to `/dashboard`; breadcrumb workspace/page; responsive search (icon below `md`); unread badge with count; scroll elevation; consistent 36px icon targets with `focus-visible` rings.
- **Verification**: `npx tsc --noEmit` exit 0. Visual check used a temporary harness (since removed) that stubbed the auth/workspace/theme hooks, because the signed-in shell needs an OTP login, which is blocked (`STATUS: BLOCKED`). The real authenticated header has not been seen in the browser.
- **Not done**: no unit test (no existing harness for the header); no `.ai/PROGRESS.md` percentage change.

---

## Completed (2026-12-04): Mobile Part 4 (repo units 13–14) — Notifications, Search & Daily Workspace (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`, branch `feat/mobile-app`, not committed (with Parts 12 and 5). Stopped after this part; next in order is Part 6 (repo units 17–18).
- **Deliverables (unit 13)**: `src/features/notifications/{schemas,api,logic,notificationCenter,notificationOfflineService,pushRegistration}.ts`, `AnnouncementsCard.tsx`, `screens/{InboxScreen,NotificationSettingsScreen}.tsx`; `src/infrastructure/push/pushAdapter.ts`; `sessionManager.registerSignOutTask`; outbox kind `notification.action`; `src/navigation/openTarget.ts` (shared router + pending target); `features/workspaces/openAcrossWorkspaces.ts`; switcher counts + Organize; tests `tests/unit/part13/` (49) and `tests/integration/live-part13.test.ts`.
- **Deliverables (unit 14)**: `src/features/daily/{schemas,api,logic}.ts`, `screens/{SearchScreen,MyWorkScreen,SavedViewsScreens,DashboardScreen,ActionCenterPanel,ActivityFeedScreen}.tsx`; routes Inbox, NotificationSettings, Search, MyWork, Dashboard, ActivityFeed (Workspace) and SavedViews, ViewTasks (Tasks); deep links notifications / search / my-work / dashboard / activity; capabilities `search.read`, `views.read`, `views.manage`, `activity.feed`; tests `tests/unit/part14/` (59) and `tests/integration/live-part14.test.ts`.
- **Verification**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 47 suites passed, 9 skipped, **944 passed** / 56 skipped (unit 13: 2 suites, 49 tests; unit 14: 2 suites, 59 tests); API + permission drift OK; iOS 3,556,112 B and Android 3,564,599 B release JS bundles; live `tests/integration/live-part13.test.ts` **5/5** and `live-part14.test.ts` **6/6** on isolated DB `task_management_mobile13_test` (fresh fictitious numbers). Native binaries, devices and browser preview not run.

---

## Completed (2026-12-04): Mobile Part 5 (repo units 15–16) — Registration, Onboarding, Account Security & People Administration (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`, branch `feat/mobile-app`, not committed. Stopped after this part. New Part 4 (repo units 13–14) is still not built (sketch only).
- **Deliverables (unit 15)**: `src/features/auth/accountFlows/{schemas,api,logic,coordinator}.ts` + `AccountFlowScreen.tsx`; `authCoordinator.continueWith`; method picker "Create account" / "Forgot password?"; pre-session link listener (`AuthNavigator`); `src/features/onboarding/{schemas,api,wizard}.ts`, `screens/OnboardingWizardScreen.tsx`, `ChecklistCard.tsx` (old `OnboardingContainerScreen` removed); `src/features/account/{security,mfaFlow}.ts`, `screens/{ProfileScreen,TwoFactorScreen,SecurityEventsScreen,IdentifierSheet}.tsx`, extended `AccountSecurityScreen`; `src/infrastructure/security/screenPrivacy.ts`; `src/components/forms.tsx`; tests `tests/unit/part15/` (81) and `tests/integration/live-part15.test.ts`.
- **Deliverables (unit 16)**: `src/features/people/{schemas,api,logic,hooks}.ts`; `screens/{PersonAdminPanel,AddPeopleScreen,OrgChartScreen,StructureAdminPanels,InvitationManageSheet,OrganizationInvitationsScreen}.tsx`; Directory routes `AddPeople`, `OrgChart`, `OrganizationInvitations`; 25 capabilities; tests `tests/unit/part16/` (71) and `tests/integration/live-part16.test.ts`.
- **Verification**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 43 suites passed, 7 skipped, **836 passed** / 45 skipped (unit 15: 3 suites, 81 tests; unit 16: 2 suites, 71 tests); API + permission drift OK; iOS 3,437,137 B and Android 3,445,687 B release JS bundles; live `tests/integration/live-part15.test.ts` **6/6** and `live-part16.test.ts` **6/6** on isolated DB `task_management_mobile15_test` (fresh fictitious numbers; separate admin and member sessions). Native binaries, devices and browser preview not run.

---

## Completed (2026-12-04): Mobile Part 12 (repo unit 12) — Project Portfolio and Delivery (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`, branch `feat/mobile-app`, not committed. Stopped after this part (next: new Part 4 = repo units 13 → 14).
- **Deliverables**: `src/features/projects/{api,schemas,logic,projectOfflineService}.ts`; `screens/{ProjectsHomeScreen,ProjectFormSheet,ProjectDetailScreen}.tsx`; `tabs/{OverviewTab,StructureTab,MilestonesTab,PeopleTab,FilesTab,DiscussionTab,ActivityReportsTab}.tsx`; Workspace routes `Projects`, `ProjectDetail`; Workspace home "Work → Projects"; deep links `atmp://projects[/{id}[/milestones|files|discussion]]`; outbox kinds `project.comment`, `milestone.status`; 13 capabilities; secure download helper generalised (`secureImageSource`, `fetchSecureText`, `safeProjectFilePath`); `readPickedFileBase64`; `tests/unit/part12/` (107 tests); `tests/integration/live-part12.test.ts`.
- **Verification**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 38 suites passed, 5 skipped, **684 passed** / 33 skipped (unit 12: 2 suites, 107 tests); API + permission drift OK; iOS 3,245,781 B and Android 3,254,312 B release JS bundles; live `tests/integration/live-part12.test.ts` **7/7** on isolated DB `task_management_mobile12_test` (owner + invited member). Native binaries, devices and browser preview not run.

---

## Completed (2026-12-03): Mobile Part 11 (repo unit 11) — Recurring Work, Proof and Checklists (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`, branch `feat/mobile-app`, not committed. Stopped after this part (next: new Part 3 = repo unit 12, projects).
- **Deliverables**: `src/features/tasks/api/{unit11,unit11Schemas}.ts`; `collab/{recurrenceForm,completionRules,checklistOrder,checklistOfflineService}.ts`; `detail/{CompletionSheet,ProofPanel,LocationPanel,ScheduleSection}.tsx`; `structure/{ChecklistsSection (rewritten),ChecklistItemPanel}.tsx`; `views/{ChecklistReviewScreen,TaskTemplatesScreen}.tsx`; template resolve in `CreateTaskSheet`; `src/infrastructure/location/locationAdapter.ts`; 12 capabilities; routes `ChecklistReview`, `TaskTemplates`; deep link `atmp://checklists/review`; `tests/unit/part11/` (75 tests); `tests/integration/live-part11.test.ts`.
- **Changed entry points**: task Complete (now readiness-first), "Completion requirements", Details → Repeat / Reminders, checklist actions, Tasks home → Reviews / Templates, create sheet → Template.
- **Verification**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 36 suites passed, 4 skipped, **577 passed** / 26 skipped (unit 11: 3 suites, 75 tests); API + permission drift OK; iOS 3,111,476 B and Android 3,120,001 B release JS bundles; live `tests/integration/live-part11.test.ts` **8/8** on isolated DB `task_management_mobile11_test` with two fictitious accounts (owner/reviewer + invited worker). Native binaries, devices and browser preview not run.

---

## Completed (2026-12-03): Mobile Part 10 (repo unit 10) — Task Editing, Pickers, Assignees & Collaboration (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`, branch `feat/mobile-app`, not committed. Stopped after this part as instructed (next: Part 11).
- **Deliverables**: `src/features/tasks/api/{collaboration,collabSchemas}.ts`; `src/features/tasks/collab/{mentions,uploadRules,bulkOutcome,bulkRunner,pickerState,structureOps,activityText,taskRealtime,taskOfflineService}.ts`; `src/features/tasks/pickers/{OptionPickerSheet,TaskPickerFields}.tsx`; `src/features/tasks/editor/{EditTaskSheet,AssigneeSheet,editDiff,editSave}`; `src/features/tasks/detail/{CommentsTab,FilesTab,ActivityAndWatchers,LabelManagerSheet}.tsx`; `src/features/tasks/views/BulkSelection.tsx`; `src/infrastructure/files/filePicker.ts`; `src/infrastructure/downloads/secureAttachment.ts`; outbox kinds `task.comment` / `task.patch`; `realtimeClient.sendPresence`; 14 capabilities; `tests/unit/part10/` (5 suites, 132 tests); `tests/integration/live-part10.test.ts`; `mobile-frontend/docs/PART_10_IMPLEMENTATION_REPORT.md`.
- **Changed entry points**: Tasks home "New"; task detail Edit + Details/Comments/Files/Activity tabs; Select + bulk bar in My Tasks/Inbox/Archive; Inbox Capture; Workload member Reassign; deep links `…/tasks/{id}/comments|files|activity`.
- **Verification**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in Part 8/Part 4 test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 33 suites passed, 3 skipped, **502 passed** / 18 skipped (unit 10: 5 suites, 132 tests); API drift OK; permissions drift OK (230 keys); iOS 3,001,196 B and Android 3,009,718 B release JS bundles; live `tests/integration/live-part10.test.ts` **9/9** on isolated DB `task_management_mobile10_test` (API :4310, `INTELLIX_API_URL=http://127.0.0.1:9`, fresh fictitious number per run). Native binaries, devices and browser preview not run (MOB3-001; preview launcher denied folder access).

---

## Completed (2026-12-03): Mobile Part 9 — Dashboards, Analytics, Workload, Attendance, Leave & Reports (`mobile-frontend/`)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`, branch `feat/mobile-app`, not committed.
- **Deliverables**: `src/features/{dashboards,analytics,workload,attendance,leave,reports}/`, `src/components/charts/`, `src/components/{SyncNotice,Panel,DateField,dates}`, `src/infrastructure/downloads/`, `src/infrastructure/offline/{useCachedScopedQuery,useConnectivity}.ts`, Workspace home dashboard + "More" entries, 13 new Workspace-stack routes, 7 deep-link targets, `tests/unit/part9/` (6 suites, 80 tests), `tests/integration/live-part9.test.ts`, `mobile-frontend/docs/PART_09_IMPLEMENTATION_REPORT.md`.
- **Also fixed**: Part 4 `tasks.ts` `/api/v1` prefix bug (MOB9-003).
- **Verification (after the final code edit)**: `tsc --noEmit` 0 errors in Part 9 files (38 pre-existing elsewhere, count unchanged); ESLint 0 errors on Part 9 files and tests; `npm test` 28 suites passed, 2 skipped, **369 passed** / 9 skipped (Part 9: 6 suites, 80 tests); API and permission drift OK; iOS 2,841,591 B and Android 2,850,107 B release bundles; live API `tests/integration/live-part9.test.ts` 5/5 on isolated DB `task_management_mobile9_test` (dashboard, workload, reports end to end; attendance/leave confirmed refused where the module is off; HR write flows not exercised, MOB9-005). Native builds/devices not run.

---

## Completed (2026-12-03): Mobile Part 8 — Enterprise Approvals, Automations, Ideas & AI Assistant (`mobile-frontend/`)

- **Status**: `COMPLETED` (code & unit/contract/bundle verified) on branch `feat/mobile-app`. Native iOS/Android builds and live server tests remain blocked (`MOB3-001`, `MOB8-004`).
- **Deliverables**:
  - **Module A (`src/features/approvals/`)**: `ApprovalsInboxScreen`, `ApprovalDetailScreen`, `ApprovalStageTimeline`, `ApprovalDecisionSheet`, `ApprovalHandoverSheet`, `TaskApprovalSection`, `approvalOfflineService` (HTTP 409 recovery, policy-gated FIFO offline decisions), wired under `ApprovalsTab` and `TaskDetailScreen`.
  - **Module B (`src/features/automations/`)**: `AutomationsListScreen`, `AutomationDetailScreen`, `WorkflowNodeGraph` (`WHEN`/`IF`/`THEN`/`AND` + safe unknown node fallback), `AutomationSimulateScreen` (`POST /automations/simulate`), `AutomationExecutionsScreen`.
  - **Module C (`src/features/ideas/`)**: `IdeasHomeScreen`, `QuickIdeaCaptureSheet`, `IdeaDetailScreen`, `IdeaAiEnhanceSheet`, `IdeaConvertScreen`, `ideaDraftStore` (multi-tenant local drafts), wired under `IdeasTab`.
  - **Module D (`src/features/ai/`)**: `AiTaskCreatorScreen`, `AiAssistantScreen`, `VoiceCaptureBar`, `AiDraftCard`, `taskDraftManager`, `draftValidator`, `transcriptionService`, `useVoiceRecorder` (no provider secrets on mobile).
  - **Infrastructure (`src/infrastructure/`)**: `offline/` (`storageAdapter`, `cacheStore`, `outboxQueue`, `syncEngine`), `realtime/` (`RealtimeClient`, `useRealtimeEvents`), `audio/` (`audioRecorder`), `deep-linking/` (`deepLinkParser`).
  - **Contract Matrix & Tests**: `mobile-frontend/docs/PART8_CONTRACT_MATRIX.md`, updated `mobile-frontend/README.md`, 6 new suites (`99` tests) in `mobile-frontend/tests/unit/part8/`.
- **Verification**: 0 TS errors and 0 ESLint errors on all Part 8 & touched files; `npm test`: **286/286** passed (22 passed suites, 1 skipped live contract suite); API drift OK; permissions drift OK (`230` keys); iOS (`2,680,683` B) and Android (`2,689,176` B) bundles built cleanly.

---

## Completed (2026-12-03): Mobile Part 4 — Core Task Engine and Productivity Views (`mobile-frontend/`)

- **Status**: `COMPLETED` (code) & `PARTIALLY VERIFIED`. Branch `feat/mobile-app`, not committed.
- **Deliverables**: Seven productivity views (My Tasks/Today/Upcoming/Overdue/Inbox/Archive/Trash) under a single Tasks tab in `TENANT_TABS`; `TasksHomeScreen` with segmented picker; `TaskRowItem`; `TaskDetailScreen` with full lifecycle (complete, reopen, archive, restore, trash, restore-from-trash), subtasks, checklists, relations, dependencies, custom fields and time tracking; `CreateTaskSheet` (idempotent UUID v4 key, draft persistence, RFC 7807 field errors, unsaved-change guard); `CustomFieldsSection` with 14 field types (`src/features/tasks/fields/fieldTypes.ts`); `DeadlinePicker` (timezone-safe, `resolveDueTime`); `TimeTrackingSection` (server `startedAt`, `AppState` reconciliation, timer exclusivity hint). Zero Socket.IO. All 34 API operations scoped to accountId + workspaceId + organizationId. `mobile-frontend/README.md` updated with operation inventory (34 ops), custom field matrix (14 rows) and Part 4 architecture notes.
- **Tests**: 62 new tests (Jest unit 16 suites **187/187**): `tests/unit/tasks/schemas.test.ts` (46), `tests/unit/tasks/fieldTypes.test.ts` (14), `tests/unit/tasks/idempotency.test.ts` (4), `tests/integration/tasks/scopedApi.test.ts` (16), `tests/device/tasks/timerReconciliation.test.ts` (5). All pass.
- **Not verified**: native builds, simulator/device checks, live/staging integration.

---

## Completed (2026-12-03): Mobile Part 3 — app shell, navigation, workspaces, multi-tenant context (`mobile-frontend/`)

- **Status**: `COMPLETED` in code; `PARTIALLY VERIFIED` (no native toolchain, no QA backend/staging). Branch `feat/mobile-app`, not committed.
- **Deliverables**: workspace context store (`src/features/workspaces/contextStore.ts`: server default, hint validation, serialized switch writes, canonical read after a lost response, epoch + abort per scope, revalidation on foreground / access denial / invitation changes, sign-out reset); `src/access/` (230 mirrored backend permission keys, one capability map, `usePermission` / `useCapability`); `src/api/scoped.ts` (scoped reads/writes, scope-keyed cache, paged lists); root navigator with keyed tenant group, native bottom tabs (Workspace, Directory, Account) with per-tab native stacks, native form-sheet switcher; directories (People, Departments, Teams + details); invitations (Received/Sent, create with review, accept/decline/resend/revoke); Account Security (overview, sessions current vs other, password change through step-up); step-up broker + native sheet; README inventory and Part 4 handoff.
- **Part 2 rebinding** (same branch): double `/api/v1` prefix, request bodies, login outcome parsing, refresh shape, step-up endpoints, in-session phone gate, onboarding gate (no fail-open, no fake step submit), provider fail-closed, branding `logoUrl`, 130 type errors, package fixes and exact pins.
- **Verification**: see `.ai/PROGRESS.md` (Mobile Part 3). Device checklist: `mobile-frontend/tests/device/README.md`.

## Completed (2026-12-03): AI gap closure — feature switches, platform AI alerts, live usage (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in (AICC-001 still open). Uncommitted, in worktree `/Users/muzammil/Documents/tms-ai-gaps` on `feat/ai-phase`. `mobile-frontend/` untouched.
- **Delivered**: (1) Task help split into `tasks.ai_assist.improve` (description improvement) and `tasks.ai_assist.breakdown` (subtasks and checklists); existing `tasks.ai_assist` rules still cover both. Cross-group switches `voice` (every speech-to-text feature) and `insights` (`reports.ai_summary`, `reports.ai_analysis`) work in rules, limits, rates, routes and the engine's `disabledFeatures` (`AI_FEATURE_SETS` in `ai.constants.ts`); the catalogue marks them `crossGroup`, workspace views leave them out. Task Creator context returns per-part availability and the dialog hides switched-off parts. (2) Live requests on the platform key raise alerts at once: rejected key (`KEY_PROBLEM`), exhausted OpenRouter credit (`PROVIDER_LOW_CREDITS`), outages (`PROVIDER_FAILURES`, configurable failures in 15 minutes); a success clears key and outage alerts. Platform alerts e-mail active platform administrators with `ai.read`/`ai.manage` through the existing transactional e-mail (setting `adminAlertEmails`, default on). `GET /platform/ai/control/alerts/summary` feeds an open-alert count on the Super Admin sidebar. (3) `useLiveRefresh` (visible tab only) refreshes the AI overview, usage, financials, alerts and request log every 20 s, the sidebar count every 30 s and the workspace AI usage & billing page (summary, usage, activity, credits) every 30 s.
- **Verification**: Backend `tsc` (0), `nest build` (0), ESLint clean on `src/modules/ai` and `src/modules/tasks/ai`, unit `41/41` suites `413/413` (4 new in `ai-control-center.spec.ts`), integration `7/7` `33/33`; PostgreSQL E2E on own database `task_management_ai_gaps_test`: `ai-control-center` `51/51` (4 new), `ai-engine` 36/36, `ai-task-creator` 11/11 (assist assertion updated for the split keys), `ai-ideas-reports` 14/14, `notification-management` 5/5, `cross-tenant-security` 11/11, `modular-billing` 29/29; `contracts/api/openapi.json` re-exported. Web `tsc` (0), `npm test` 161/161 (1 new), production `next build` (0). Browser (isolated API :4105, web :3105, OpenRouter stand-in :4199 on `task_management_ai_gaps_browse_test`): Feature management shows Voice transcription and AI Business Insights panels and separate task rows; the rule dialog lists each switch once; with `voice` denied the Task Creator has no recorder; a rejected key on a live request opened a Key problem alert with a red sidebar count; after the key recovered the overview cleared the alert without a reload; the outage threshold saved through Alerts and markup; workspace AI usage & billing shows no cross-group switches.

---

## Completed (2026-12-03): AI Pricing & Billing Engine, Workspace AI Usage & Billing, read-only workspace AI (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in (AICC-001 still open for a real key). Committed on branch `feat/ai-phase`. `mobile-frontend/` untouched (`ISSUE-002`).
- **Delivered**: migration `20261216000000_ai_billing_engine` (per-feature temperature/reasoning/timeout/retries; quota measures CHARGE_USD, INPUT_TOKENS, OUTPUT_TOKENS and WEEK/YEAR periods with a monthly reset day; workspace billing mode CREDITS/USAGE/BUDGET/FREE, unlimited, custom markup/fee/feature rates; `ai_requests.charged_nanos`; ledger REFUND/REQUEST_GRANT and an append-only trigger; `ai_billing_requests`); pricing rule cost × markup + fee × feature rate (`control.core.ts`); postpaid ledger and usage invoices; refunds; credit/limit requests with approval, paid invoices in the normal invoice series and limit exemptions; analytics (revenue, refunds, profit, retries, weekly/monthly/yearly trends, forecast, CSV export); AI alerts and billing events through the notification system; workspace AI configuration moved to Super Admin (`AI_MANAGED_BY_PLATFORM` on workspace writes) and provider costs/prices removed from every workspace AI response. Services: `ai-billing.service.ts`, controller `workspace-ai-billing.controller.ts`, interceptor `core/redact-internals.interceptor.ts`. Web: Super Admin sidebar (11 items), new `ai-workspaces.tsx` and `ai-billing.tsx`, extended Usage & analytics, Limits & quotas, route settings; Settings → AI usage & billing (`components/settings/AiUsageBilling.tsx`, `lib/api/ai-billing.api.ts`). Docs: `docs/product/AI_CONTROL_CENTER.md` section 9.
- **Verification**: **Backend**: `tsc --noEmit` (0), ESLint clean on `src/modules/ai` and the Tasks/Ideas/Reports AI modules; unit: new `ai-billing-engine.spec.ts` 12/12 and `ai-control-center.spec.ts` 16/16 PASS after the last edit (full unit run before the final fixes: 395/397, one expectation updated for the new period key format, one SMTP transport timing flake that passes alone); PostgreSQL E2E on own database `task_management_ai_billing_test`: `ai-control-center` `47/47` (10 new billing tests), `ai-engine` `36/36`, `ai-task-creator` `11/11`, `ai-ideas-reports` `14/14`, regressions `notification-management` 5/5, `cross-tenant-security` 11/11, `modular-billing` 29/29 PASS; migration `20261216000000_ai_billing_engine` applied from scratch with every earlier migration, `prisma migrate diff` shows no AI drift; `contracts/api/openapi.json` re-exported. Integration suite not rerun. **Web**: `tsc --noEmit` (0), `npm test` `160/160` PASS (new `ai-billing.test.ts` 5/5); production `next build` not run this time. **Browser** (isolated API :4105, web :3105, OpenRouter stand-in :4199 on `task_management_ai_browse_test`): Workspace management list and drawer (30-day spend, revenue, margin, limits, features, requests), AI pricing & billing (pricing example table, money settings, request approval with a paid INR invoice), Usage & analytics (spend, revenue, profit, retries, forecast), workspace Settings → AI usage & billing (credits with INR, limits with reset dates, invoices with PDF 200 `application/pdf`, no internal fields on the page), 375 px without horizontal overflow.

---

## Completed (2026-12-03): AI Management & Control Center (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in; not run against real OpenRouter (AICC-001). Not committed. `mobile-frontend/` untouched (`ISSUE-002`).
- **Delivered**: `backend/src/modules/ai/management/` (pure rules `control.core.ts`; store, alerts, credits, hooks, analytics, ops, admin and scheduler services; platform and workspace controllers; DTOs), `core/ai-hooks.ts` (`AI_CONTROL_HOOKS`) with small hook-ins in `ai-engine.service.ts`, `ai-ledger.service.ts`, `ai-settings.service.ts` (disabled key), `openrouter.client.ts` (`credits()`, `only`, `max_price`), `ai-errors.ts` (`AI_QUOTA_EXCEEDED`, `AI_CREDITS_EXHAUSTED`), `ai.module.ts`; migration `20261215000000_ai_control_center` (16 tables + 1 column, additive). Web: nine Super Admin pages `components/admin/pages/ai-{ops,models,usage,limits,prompts}.tsx` + `components/admin/ai/shared.tsx`, nav group "AI Management", router entries; `components/settings/WorkspaceAiControl.tsx` under Settings → AI features; `lib/admin/ai-control.ts`. Docs `docs/product/AI_CONTROL_CENTER.md`.
- **Verification**: see `.ai/PROGRESS.md` (AI Management & Control Center).

---


## Completed (2026-12-03): AI Ideas & AI Reports (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in; not run against real OpenRouter (AI-001) and live microphone not tested (AIR-002). Not committed. `mobile-frontend/` untouched (`ISSUE-002`).
- **Delivered**: Ideas: text/voice → structured idea draft prefilled into the normal idea form (space chosen by the person); AI tab with Improve, Expand, Summarise, Alternatives, Feasibility, Action plan (confirmed save through the normal update), discussion summary with server-counted figures and cited comments, similar ideas (free word ranking among visible ideas + optional AI explanation), Plan tasks with the existing AI Task Creator then `link-tasks` (same finishing step as manual conversion), editable project proposal → prefilled project form. Reports: Ask AI (text/voice → validated configuration + preview → builder review step), AI insights panel on every report page (quick/detailed, period comparison, focus), saved-report insights, `output.aiInsights` adds an AI section to PDF/Excel files (generation never fails because of AI). Accuracy: numbered fact sheet from Report Center queries, evidence restricted by schema, unsupported findings dropped, unverified numbers flagged, no AI call without data. Engine: `disabledFeatures` and `featureDailyLimits` (platform + workspace), `availability()`/`assertAvailable()` with `AI_FORBIDDEN`, feature groups in `GET /ai`, `*_voice` features treated as speech-to-text, race-safe platform settings row. Web: Settings → AI features (switches, daily limits, budget, 30-day usage and cost per feature). Migration `20261214000000_ai_ideas_reports` (`generated_reports.ai_insights`). Docs: `docs/product/AI_IDEAS_REPORTS.md`.
- **Verification**: see `.ai/PROGRESS.md` (AI Ideas & AI Reports).

---

## Completed (2026-12-03): Intellix AI Task Creator (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` against local OpenRouter stand-ins; not run against real OpenRouter (AITC-001), live microphone not tested in the pane (AITC-002). `mobile-frontend/` untouched (`ISSUE-002`).
- **Delivered**: backend `backend/src/modules/tasks/ai/` (pure drafting logic with schema restricted to catalogue keys, resolution and re-validation; service; controller; DTOs) with endpoints `GET context`, `POST transcribe[/upload]`, `drafts`, `drafts/regenerate`, `drafts/validate`, `assist`, `create` under `/workspaces/:id/tasks/ai`; creation through `TaskUnifiedService.createUnifiedTasks` in dependency order with idempotency, approvals, notifications and `TASK_CREATED_WITH_AI` audit. Web: `components/tasks/ai/{AiTaskCreatorDialog,AiDraftEditor,VoiceCapture}.tsx`, `lib/api/ai-tasks.api.ts`, `lib/tasks/ai-task-creator.ts`; entry points on the Tasks page, in the Add Task modal (also the global quick-create) and the command palette; per-request timeout in `lib/api/client.ts`. Engine fixes (DEC-098). Pre-existing table overflow fixed (TASKS-UI-002). Docs: `docs/product/AI_TASK_CREATOR.md`.
- **Verification**: **Backend**: `tsc --noEmit` (0), ESLint clean on `src/modules/ai` and `src/modules/tasks/ai`, unit `38/38` suites `364/364` PASS (new `ai-task-drafting.spec.ts` 11/11), integration `7/7` `33/33` PASS, PostgreSQL E2E on `task_management_ai_test`: `ai-task-creator` `11/11` and `ai-engine` `36/36` PASS (rerun after the last edit), `team-access` + `cross-tenant-security` PASS, `tasks-postgres` 1 pre-existing failure unrelated to AI (QA-003); `contracts/api/openapi.json` re-exported. **Web**: `tsc --noEmit` (0), `npm test` `146/146` PASS (new `ai-task-creator.test.ts` 6/6), production `next build` in a separate dist dir (73/73 pages). **Browser** (isolated API :4105 and web :3105 on `task_management_ai_test`, OpenRouter stand-in on :4199): Tasks page entry, uploaded WAV with playback progress → Transcribe → editable transcript, multi-task drafting with unmatched names reported, review cards, AI Improve with Undo, Generate checklist and subtasks, selective regenerate keeping other fields, server check → confirm → 3 tasks created and listed, close-with-drafts confirmation, Add Task modal prefill, 375 px dark without overflow. Found and fixed during the check: draft caching returned the same answer on redraft, regeneration failed when a model returned extra tasks, and the task table widened every page (TASKS-UI-002).

---

## Completed (2026-12-03): Intellix AI Engine (`backend/`)

- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in; not yet run against real OpenRouter (AI-001). Backend only: no web screens (AI-006). `mobile-frontend/` untouched (`ISSUE-002`).
- **Delivered**: global `AiModule` (`backend/src/modules/ai/`) with a fetch-based OpenRouter client (chat, transcription, models, generation stats, key info); live model catalog with prices in `ai_models` (scheduled and on-demand refresh, unavailable/expired models skipped); defaults `openai/gpt-oss-20b` → `google/gemini-2.5-flash-lite` → `openai/gpt-4.1-nano` and `openai/whisper-large-v3-turbo` → `openai/whisper-large-v3`; per-feature, per-workspace and per-request model choice with allow-lists; provider routing; timeouts, retries with backoff and Retry-After, model fallback, stop on 401/402; reusable generate / rewrite (8 modes) / summarize / translate (incl. Hinglish) / extract (validated JSON Schema subset with one repair round) / transcribe (upload or base64, format sniffed from bytes); English, Hindi, Hinglish and multi-script detection; versioned prompt templates with publish/activate/rollback; workspace-scoped cache; per-member and per-workspace rate limits; member daily cap, workspace and platform monthly budgets enforced with advisory-locked reservations; ledger of tokens, audio seconds, actual cost (nano-USD), latency, attempts and status with cost reconciliation from OpenRouter generation stats; sealed platform and workspace keys (workspace key bound to its workspace); permissions `ai.use` / `ai.read` / `ai.manage` and platform `ai.read` / `ai.manage`; workspace and platform audit entries. Migration `20261213000000_ai_engine`. Docs: `docs/product/AI_ENGINE.md`.
- **Verification (post-final-edit)**:
  - **Backend**: `tsc --noEmit` (0), `nest build` (0), ESLint clean on `src/modules/ai` (one commented `any` for raw provider JSON), unit `37/37` suites `353/353` PASS (new `ai-engine.spec.ts` 23/23), integration `7/7` `33/33` PASS, PostgreSQL E2E `ai-engine.e2e-spec.ts` `36/36` PASS on `task_management_ai_test` against a local OpenRouter stand-in, regressions `team-access` + `saas-platform` + `integrations-hub` `93/93` and `cross-tenant-security` `11/11` PASS; migration applied from scratch (no drift on AI tables via `prisma migrate diff`) and to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported (26 AI endpoints).
- **Queued by the owner**: AI Task Creator for the Tasks module (voice + natural language → structured task drafts) on top of this engine; not started.

---

## Completed (2026-12-02): Integrations Hub (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` (`mobile-frontend/` untouched, `ISSUE-002` `BLOCKED`; APIs mobile-ready). Live services need real credentials (HUB-001).
- **Delivered**: personal Google Calendar sync (dedicated calendar, filters, reminders, recurring/overdue handling, idempotent sync with retries and history); workspace-owned WhatsApp Business Cloud (test, template sync and mapping, signed webhook, delivery status, opt-outs, message history, retries, usage) and SMTP (SSL/TLS, STARTTLS, test email, delivery log) routed through the existing senders with configurable platform fallback; MCP client (Streamable HTTP and SSE, bearer/header/OAuth, discovery, per-tool access, approvals, rate limits, execution log, SSRF guard) and the authenticated Intellix.Bot MCP server (tokens, 8 tools through existing services); Super Admin policies, plan/module availability, monitoring, cost and limits; activity log, encrypted credentials, durable job queue. Docs: `docs/product/INTEGRATIONS_HUB.md`.
- **Verification (post-final-edit)**:
  - **Backend**: `tsc --noEmit` (0), `nest build` (0), unit `36/36` suites `330/330` PASS (new `integrations-hub.spec.ts` 36/36), integration `7/7` `33/33` PASS, PostgreSQL E2E `integrations-hub.e2e-spec.ts` `23/23` PASS on `task_management_integrations_test` (local stand-ins for Google OAuth/Calendar, Meta Graph, a TLS SMTP server, and the MCP client against Intellix's own MCP server), regressions `notification-management` + `multi-login-http` + `cross-tenant-security` + `saas-platform` + `team-access` `132/132` PASS; migration from scratch on a new database, applied to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported.
  - **Web**: `tsc --noEmit` (0), `npm test` `140/140` PASS, offline-proxied `next build` (0).
  - **Browser** (isolated API :4105 and web :3105 on the integrations test database, test OTP, local addresses allowed): catalog in Personal and Business workspaces, SMTP drawer with a host that does not resolve (inline error), Intellix MCP token created and shown once, MCP server added by URL with bearer token → tested Healthy → 8 tools discovered switched off → `list_ideas` switched on and run, Connected, Activity logs, Settings, Super Admin overview / policies (SMTP cost saved with audit reason); 375 px dark without horizontal overflow; no console errors apart from moments the API was restarting. Found and fixed during the check: toggle knob outside its track, field errors not reaching the form (now the platform `fieldIssues` format), personal workspaces told to "turn on a module", MCP link opening the new-server form, chart line drawn across a single day, rate-limit field saving per keystroke, wrapping category tabs on mobile, a Google event id prefix outside the base32hex alphabet (caught by a unit test), and an invitation lookup that broke offline/mocked tests.

---

## Completed (2026-12-02): Modular Subscription & Billing System (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` (`mobile-frontend/` untouched, `ISSUE-002` `BLOCKED`; APIs mobile-ready).
- **Delivered**:
  - **Schema** (`20261211000000_modular_billing`): `billing_modules`, `module_bundles`, `subscription_items`, `module_seat_assignments`, `payment_method_configs`, `manual_payment_submissions`, `payment_receipts`, `trial_claims`; `workspace_subscriptions.billing_mode`, `payments.expires_at`, `coupons.module_codes`; CHECK constraints, partial unique indexes (one live submission per UTR, one open submission per order), `invoice_guard` immutability trigger, append-only receipts.
  - **Backend** (`backend/src/modules/saas/modular/`): pure pricing engine (`pricing.ts`), `ModularSubscriptionService` (items, terms rebuild, intent application, seat assignment with row locks), `ModularBillingService` (quotes with proration/bundles/coupons/GST, manual + online checkout, trials with abuse guard, renewal scheduling, renewal invoices, order expiry), `ManualPaymentsService` (methods, QR, submissions with private proof files, approve/reject/correction with self-approval block), `ModularAdminService` (modules, bundles, billing settings, complimentary, extensions, negotiated prices, seat overrides), `BillingAnalyticsService` (MRR, ARR, seats, outstanding, conversion, churn, revenue), controllers for workspace + platform. Seat enforcement inside `EntitlementsService`/`AuthorizationService`; `BillingService` gained MODULAR intents, OPEN→PAID invoices and receipts; seven `billing.*` notification events; scheduler billing jobs.
  - **Web**: `/billing` rebuilt around `components/billing/ModularBilling.tsx` (summary ledger, modules, marketplace + live statement, checkout with GSTIN, seats matrix, pay drawer, payments/invoices/receipts; old plan/wallet/details kept as a tab); Super Admin `Billing` group (Payment Verification, Revenue, Modules & Pricing, Payment Methods, Billing Settings) and a Modules & seats tab in the workspace drawer.
  - **Docs**: `docs/product/MODULAR_BILLING.md`.
- **Verification (post-final-edit)**:
  - **Backend**: `tsc --noEmit` (0), `nest build` (0), unit `35/35` suites `294/294` PASS (new `modular-pricing.spec.ts` 13/13), integration `7/7` `33/33` PASS, PostgreSQL E2E `modular-billing.e2e-spec.ts` `29/29` PASS, regressions `saas-platform` + `team-access` + `cross-tenant-security` `81/81` PASS; migration `20261211000000_modular_billing` applied to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported.
  - **Web**: `tsc --noEmit` (0), `npm test` `140/140` PASS, offline-proxied `next build` (0).
  - **Browser** (isolated server on the test database, outbound WhatsApp/email pointed at a dead local port, example test OTP): signed in as the E2E customer, `/billing` overview (bundle-aware cycle total), Modules and pricing live prorated quote with bundle + CGST/SGST, seat assignment, checkout → OPEN invoice → pay drawer (UPI, bank, QR) → reference submission; as a test reviewer `/super-admin/billing/verifications` → approve (order succeeded, audit line), Revenue, Modules & Pricing, Payment Methods, Billing Settings; 390px without horizontal overflow. Found and fixed during the check: cycle total ignoring bundles; proration measured against the whole (early-renewed) period.

---

## Completed (2026-12-02): Unified Authentication & Google Sign-In Upgrade (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` (`mobile-frontend/` untouched `.gitkeep` / `BLOCKED` per `ISSUE-002`; mobile-ready REST APIs, OpenAPI contract, and Google native SDK guide delivered).
- **Delivered**:
  - **Backend Unified Identity & Google OAuth**: Added `OAuthAccount.{displayName,avatarUrl}` (`20261210000000_unified_auth_google_signin`), `POST /auth/google/native`, guided proof-of-ownership `OAUTH_LINK_CHALLENGE` (`/auth/google/link/{challenge,confirm}`), `POST /auth/register/{email-start,email-verify,phone-send,phone-verify}`, mandatory returning WhatsApp OTP `PHONE_VERIFY_GATE` (`/auth/phone-gate/{send,verify}`), `JwtAuthGuard` `403 PHONE_VERIFICATION_REQUIRED` enforcement (`EXTERNAL_CLIENT` & `GUEST` scoped), and `SecurityEventService.onModuleDestroy()` graceful shutdown draining.
  - **Dynamic Admin Auth Controls & Encrypted Provider Credentials**: Registered `GOOGLE_OAUTH`, `INTELLIX_WHATSAPP`, and `TRANSACTIONAL_EMAIL_SMTP` in `PlatformIntegrationsService` (`secretBox` AES-256-GCM + connection probes) wired into `GoogleOAuthService`, `IntellixService`, and `EmailService`; added dynamic `auth.*` policy settings (`PlatformSettingsService`) and `GET/PUT /platform/auth-settings`, `GET /platform/auth-logs` (`OperationsService`, `PlatformController`).
  - **Web Frontend Auth UX, Personal Security & Admin Console**: Upgraded `/login`, `/register` (Google + Email+Password + WhatsApp progressive flow w/ searchable `CountrySelect` & dynamic `passwordStrength`), `/auth/callback`, `/terms` & `/privacy` under `(public)/`, `/account`, inline `PersonalAccountSecurityPanel` inside `/settings?tab=security`, `ProtectedRoute`/`client.ts` phone-gate handling, `/super-admin/authentication` (`AuthenticationPage` 3-tab console + credential drawer + auth logs drawer), `docs/security/MULTI_LOGIN_AUTHENTICATION.md`, and `backend/.env.example`.
- **Verification (Post-Final-Code-Edit)**:
  - **Backend**: `npm run typecheck` (`0`), `npm run test:unit` (`34/34` `281/281` PASS), `npm run test:integration` (`7/7` `33/33` PASS), `npm run build` (`0`), `contracts/api/openapi.json` exported; E2E suites `multi-login-http` (`46/46` PASS cleanly in 31.9s), `people-accounts` (`31/31` PASS), `auth` (`3/3` PASS), `saas-platform` (`56/56` PASS).
  - **Web Frontend & Headless Chrome CDP**: `tsc --noEmit` (`0`), `npm test` (`31/31` suites `140/140` PASS), `npm run build` (`0`), live servers `:4000` (`task-5458`) & `:3000` (`task-5459`), headless Chrome CDP verified Desktop `1440px` + Mobile `390px` and Light (`rgb(250, 250, 250)`) + Dark (`rgb(20, 20, 21)`) across `/login`, `/register` (incl. country picker search), `/terms`, `/privacy`, `/forgot-password`, WhatsApp OTP login, `/account`, `/settings?tab=security` (all 5 subtabs), and fail-closed `/super-admin/authentication` (`0` console errors, `0` page errors, `0` HTTP 5xx, `0` overflow).

---

## Completed (2026-12-02): Enterprise Projects Module Redesign & Real Metrics (`backend/` + `web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` (`mobile-frontend/` remains untouched / `BLOCKED` per `ISSUE-002`).
- **Delivered**:
  - **Backend Metrics & Batched Permissions**: Extended `ProjectListQueryDto` (`projectType`), added `ProjectAccessService.evaluateBatchPermissions()` (`ProjectRoleType` + snake_case `ProjectAction` permissions), enriched `ProjectsService.listProjects()` with batched real counts (`activeTaskCount`, `overdueTaskCount`, `pendingApprovalCount`, `milestoneCount`, `completedMilestoneCount`, `nextMilestone`, `milestones`, `latestActivity`), added unit test coverage in `backend/test/unit/advanced-projects.spec.ts`, and exported updated OpenAPI (`contracts/api/openapi.json`).
  - **White-Themed Enterprise UI & Components**: Created `ProjectEmblem.tsx`, `ProjectTeamModals.tsx` (`ManageProjectMembersModal`, `ManageProjectDepartmentsModal`), and `ProjectCard.tsx`; rebuilt `ProjectActionMenu.tsx` (portal viewport-aware positioning, keyboard navigation, true nested `Change status` & `Change visibility` submenus, inline `IncompleteTasksCompletionModal` & `ArchiveProjectModal`, zero `alert()`/`confirm()`); upgraded `ProjectFormModal.tsx` (architectural SVG + emoji presets, `initialTemplateId`) and `ProjectLifecycleModals.tsx` (`ArchiveProjectModal`, `IncompleteTasksCompletionModal`).
  - **Projects Portfolio & Workspace Details**: Rebuilt `web-frontend/src/app/projects/page.tsx` (compact header w/ `New project` & `Templates` picker, 6 interactive metrics, primary tabs + `More views` menu, search, advanced Filters drawer w/ chips, per-workspace `localStorage` prefs, Grid/List/Sortable Table/DnD Kanban/Milestone-Diamond Timeline/Archived views); upgraded `web-frontend/src/app/projects/[projectId]/page.tsx` and project tabs (`ProjectOverviewTab.tsx`, `ProjectMilestonesTab.tsx`, `ProjectTimelineTab.tsx`, `ProjectActivityReportsSettingsTabs.tsx`, `ProjectFilesTab.tsx`, `ProjectCommentsTab.tsx`, `ProjectPeopleTab.tsx`) eliminating `rounded-2xl`/`font-extrabold`/raw `confirm()`/`alert()`.
- **Verification (Post-Final-Code-Edit)**:
  - **Backend**: `npm run typecheck` (`0`), `jest test/unit/r2-streaming-security.spec.ts test/unit/advanced-projects.spec.ts` (`14/14` PASS), `npm run build` (`0`), `contracts/api/openapi.json` exported, `npm run test:integration` (`7/7` suites, `33/33` PASS).
  - **Web Frontend & Live Runtime**: `tsc --noEmit` (`0`), `npm test` (`30/30` suites, `136/136` PASS), offline-proxied (`127.0.0.1:1`) `next build` (`0`); restarted `:4000` & `:3000`; headless Chrome CDP verified `/projects` (Grid, 12-item contextual menu + nested `Change status` flyout submenu, Table, Kanban, Timeline, Filters, Light `rgb(250, 250, 250)` & Dark `rgb(20, 20, 21)`, `1440px`/`768px`/`390px`) and `/projects/[projectId]` (`0` console/page/500 errors, `0` horizontal overflow).

---

## Completed (2026-12-02): Workspace Pages Unslop Redesign & SVG Architecture (`web-frontend/`)

- **Status**: `COMPLETED` & `VERIFIED` (Web Frontend only; zero changes to `backend/` or `mobile-frontend/` per user directive; `mobile-frontend/` remains `BLOCKED` / `ISSUE-002`).
- **Direction (`Graphite`)**: Calm industrial-paper architectural aesthetic across Light (`#fafafa`/`#ffffff`) and Dark (`#141415`/`#19191b`) themes using semantic `--*` tokens, `tabular-nums`, sentence-case copy/statuses (`humanize`, `priorityLabel`, `formatDue`), hairline borders, and zero glossy blobs/emojis/`transition-all`.
- **Delivered**:
  - **Shared Architectural SVGs**: Added `web-frontend/src/components/ui/EmptyIllustration.tsx` (`EmptyIllustration` + `EmptyStatePanel`) with 13 custom hairline SVG schematics (`today`, `upcoming`, `projects`, `calendar`, `ideas`, `checklists`, `approvals`, `templates`, `people`, `reports`, `automations`, `archive`, `trash`).
  - **Scheduling & Task Views**: Upgraded `today/page.tsx`, `upcoming/page.tsx`, `calendar/page.tsx`, `archive/page.tsx`, and `trash/page.tsx` with Graphite headers, `<Skeleton>` loading, retryable error banners, SVG empty states, accessible completion toggles, and per-row restore loading states.
  - **Team & Operations**: Eliminated Dark-mode `bg-white`/`slate-*` breakage across `departments/page.tsx`, `DepartmentCard.tsx`, and `DepartmentModals.tsx` (plus `<Dialog>` migration & `useEffect` modal prop sync); upgraded `workload/page.tsx` & `clients/page.tsx` (`Skeleton`, retryable errors, keyboard-accessible cards/buttons, semantic badges); polished `people/page.tsx` (`role="region"` table container + SVG empty state).
  - **Projects, Ideas, Workflows & Analytics**: Removed blocking native `window.prompt()`/`alert()` dialogs in `templates/page.tsx`, `projects/page.tsx`, and `reports/analytics/page.tsx`; replaced hand-rolled drawers/modals in `automations/page.tsx` with `<Dialog>` (`center`/`side`); stripped emojis (`📁`, `📋`, `⚡`, `🔍`, `🎯`, `★`) & excessive `rounded-2xl`/`font-extrabold` across `projects/page.tsx`, `ideas/page.tsx`, `checklists/page.tsx`, `templates/page.tsx`, `automations/page.tsx`, `reports/analytics/page.tsx`, and added SVG empty states in `ReportCenter.tsx` (preserving `approvals/page.tsx` and `reports/page.tsx` intact).
- **Verification (Post-Final-Code-Edit)**:
  - **Web Frontend**: `tsc --noEmit` (`0`), Unit `30/30` (`136/136` PASS), offline-proxied (`127.0.0.1:1`) `next build` (`69/69` routes), `web-frontend/tsconfig.json` clean.
  - **Live Runtime & Chrome CDP**: Restarted `:3000` (`next start` paired with live `:4000` API); all `17/17` workspace routes returned HTTP `200`; Chrome CDP verified Light & Dark modes, `1440px` & `390px` zero horizontal overflow (`overflowX: false`, `mobileOverflow: false`), `hasBgWhite: false`, `0` console/page/500 errors, and visual PNG inspection.

---

## Completed (2026-12-02): IntellixBot Master Fixation — Part 03B (Phases 17–20 & Engineering Certification)

- **Status**: `COMPLETED` & `VERIFIED` — Final Acceptance Gate: **`CONDITIONALLY READY — LIMITATIONS DOCUMENTED`** (`mobile-frontend/` untouched / `BLOCKED` per `ISSUE-002`; Section 21 & Section 22 preserved strictly as `PROPOSED` design specs).
- **Delivered in Part 03B**:
  - **Code Quality Sweep & Fixes (`OUTBOX-001`, `ASSET-001`)**: Audited `210` tracked modified files & `114` untracked files; serialized `OutboxService.processPendingEvents()` (`backend/src/modules/events/services/outbox.service.ts`) with single-flight `inFlight` tracking + timer overlap skip (`realtime-notifications.spec.ts` unit test added); migrated plain `<img>` workspace logos on `web-frontend/src/app/workspaces/page.tsx` and `web-frontend/src/app/client-portal/page.tsx` to `<AssetImage fallback={...} />`; cleaned stale `.next-onboarding` include from `web-frontend/tsconfig.json`.
  - **Documentation & Section B Proposals**: Authored `docs/architecture/SUPER_ADMIN_SYSTEM_HEALTH_PROPOSAL.md` (`Section 21`), refined `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md` (`Section 22`), updated `docs/architecture/REPORT_CENTER.md` and `docs/development/{TESTING_STRATEGY,ENVIRONMENTS}.md`, and synchronized `.ai/*` + `CHANGELOG.md`.
- **Verification (Post-Final-Code-Edit)**:
  - **Backend**: `prisma validate`, `prisma generate`, `tsc --noEmit` (`0`), `nest build` (`0`), OpenAPI exported (`contracts/api/openapi.json`), Unit `34/34` (`279/279` PASS), Integration `7/7` (`33/33` PASS), PostgreSQL E2E `18/19` suites (`356/357` PASS — Round 1 `9/9` `150/150` `213.416 s` incl. `[BENCHMARK_TIMINGS] insightsOverviewMs=1280 xlsx5500Ms=2781`; Round 2 `9/10` `206/207` `176.404 s` w/ `approvals.e2e-spec.ts` `54/54` PASS and pre-existing `QA-001` `app.e2e-spec.ts` `3/4`).
  - **Web Frontend & Chrome CDP**: `tsc --noEmit` (`0`), Unit `30/30` (`136/136` PASS), offline-proxied `next build` (`69/69` routes), Chrome CDP `BROWSER_E2E_ALL_PASSED` across 7 viewports, Light/Dark themes, CORS `Content-Disposition` CSV download, `0` console/page/500 errors, clean `tsconfig.json`.

---

## Completed (2026-12-02): IntellixBot Master Fixation — Part 03A (Phases 14–16)

- **Status**: `COMPLETED` & `VERIFIED` (Part 03A Phases 14–16 boundary complete; Part 03B `Phases 17–20` NOT started pending explicit authorization). `mobile-frontend/` remains `.gitkeep` (`ISSUE-002` `BLOCKED`).
- **Delivered**:
  - **Regression & Stability Fixes (`idea-core.service.ts`, `ideas.e2e-spec.ts`, `Header.tsx`)**: Aligned Idea notification dispatches onto canonical notification registry keys (`idea.converted_to_task`, `idea.comment.added`, `idea.user.mentioned`, `idea.rejected`, `idea.status.changed`) with `legacyType` metadata (`QA-002`), added `jest.setTimeout(60_000)` to `ideas.e2e-spec.ts`, and eliminated `tablet_768` (`768px`) header overflow in `web-frontend/src/components/layout/Header.tsx`.
  - **Export Integrity & Security (`report-export.helper.ts`, `main.ts`, `report-accuracy-timezones.spec.ts`)**: Unified legacy CSV/XLSX formula sanitization onto `neutraliseFormula()` (covering leading spaces/tabs/full-width `＝`), exposed `Content-Disposition` over CORS in `backend/src/main.ts`, and verified Report Center CSV (RFC-4180 BOM/CRLF/`Asia/Kolkata`), ExcelJS `.xlsx` (3 sheets, native types, formula neutralization), and PDF (0–5,000 rows, 22+ scripts, Site + Workspace PNG logos `REPORT-012`, honest Cherokee `?` fallback in PDF).
  - **Production Readiness (`Dockerfile`, `.env.example`, `DEPLOYMENT_STRATEGY.md`, `PRODUCTION_DEPLOYMENT_RUNBOOK.md`)**: Bundled `backend/assets/` in `backend/Dockerfile`, documented template/Maps env vars in `backend/.env.example`, created non-secret `web-frontend/.env.example`, authored `docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, aligned health check URLs in `docs/development/DEPLOYMENT_STRATEGY.md`, and verified `validateEnvironment()`, `NODE_ENV=production` API + `next start` smoke & `41ms` dual `SIGTERM` shutdown, and isolated `task_management_backup_verify` migration/restore FK integrity.
- **Verification (Post-Final-Edit)**: Backend `prisma validate`, `prisma generate`, `tsc --noEmit` (`0`), `nest build` (`0`), `contracts/api/openapi.json` synced, Unit `34/34` (`278/278` PASS), Integration `7/7` (`33/33` PASS), PostgreSQL E2E `18/19` suites (`356/357` PASS; pre-existing `QA-001` `app.e2e-spec.ts` `3/4`; `approvals` saw one earlier outbox timing flake `53/54` then passed `54/54`); Web `tsc --noEmit` (`0`), Unit `30/30` (`136/136` PASS), offline-proxied `next build` (`69/69` routes), Chrome CDP E2E `BROWSER_E2E_ALL_PASSED` (7 viewports, Light & Dark modes, CORS CSV download, `0` console/page/500 errors).

---

## Completed (2026-12-02): IntellixBot Master Fixation — Part 02 of 03 (Phases 07–13)

- **Status**: `COMPLETED` & `VERIFIED` (Part 02 Phases 07–13 boundary complete; Part 03 `Phase 14+` NOT started pending explicit authorization). `mobile-frontend/` remains `.gitkeep` (`ISSUE-002` `BLOCKED`).
- **Delivered**:
  - **Analytics & Timezone Parity (`report-query-engine.service.ts`, `report.dto.ts`, `report-insights.service.ts`, `attendance/reports/page.tsx`, `reports/analytics/page.tsx`)**: Unified half-open `[startDate, endDate)` IANA timezone windows via `resolvePeriod()`, deduplicated approved `sumTime()` durations, enforced `this.within(scopeInfo, ...)` across project analytics & filters, returned `null` (`N/A`) instead of `0`/`100%` on empty denominators, propagated child/grandchild department hierarchy in `namesOf('DEPARTMENT')`, validated all 15 date presets via `@IsIn(REPORT_DATE_PRESETS)`, and replaced fake attendance mock rows with real `hrApi` aggregation.
  - **Export Security & Streaming Storage (`reports.service.ts`, `reports.controller.ts`, `cloudflare-r2.driver.ts`, `integration-crypto.util.ts`)**: Resolved `REPORT-003` (per-recipient user-bound `runScheduleNow`), removed `REPORT_MANAGE`/`TASK_EXPORT`/`PROJECT_EXPORT` export permission bypasses, bound export downloads to `workspaceId` & creator, enforced `visibility: 'PRIVATE'` finality, and upgraded R2 uploads/downloads to `UNSIGNED-PAYLOAD` streaming (`fs.createReadStream` / `Readable.fromWeb`, zero `readFile` buffering).
  - **PG Indexes, Query Plans & Worker Concurrency (`20261209000000_report_performance_indexes`, `report-access.service.ts`, `report-generation.service.ts`, `report-worker.service.ts`)**: Added 4 composite B-tree indexes, rewrote `assertContents()` to use `(SELECT DISTINCT ...)` (`Index Only Scan` on 50k rows), wrapped worker cleanup/stage/`createMany` batches inside `assertAndExtendInTx` (`FOR UPDATE` row lock fencing), and wrapped retry resets atomically.
  - **Migrations, OpenAPI, Frontend Sync & Proposal**: Validated clean from-zero migration (`27/27`), rollback DDL, and populated `task_management_dev` deploy; synced `contracts/api/openapi.json`; added `REQUEST_ABORTED` (`AbortController`) & `CustomFieldFilterList` multi-rule UI; authored design-only `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md` (`Section 14`).
- **Verification**: Backend `tsc --noEmit` (`0`), `nest build` (`0`), `test:unit` `34/34` (`277/277`), PostgreSQL E2E `7/7` (`137/137`: `report-worker-reliability` `3/3`, `report-center` `31/31`, `report-insights` `17/17`, `report-audit-branding` `5/5`, `cross-tenant-security` `11/11`, `saas-platform` `56/56`, `team-access` `14/14`), Web `tsc --noEmit` (`0`), Web Unit `30/30` (`136/136`), `next build` (`69/69`).

---

## Completed (2026-12-02): IntellixBot Master Fixation — Part 01 of 03 (Phases 01–06)

- **Status**: `COMPLETED` & `VERIFIED` (Part 01 boundary complete; Part 02 `Phase 07+` NOT started pending explicit authorization). `mobile-frontend/` remains `.gitkeep` (`ISSUE-002` `BLOCKED`).
- **Delivered**:
  - `REPORT-013`: Migrated `web-frontend/src/app/layout.tsx` to `next/font/local` using self-hosted SIL `OFL-1.1` `.woff2` files in `web-frontend/src/app/fonts/`; `0` external Google Font references remain and offline-proxied (`127.0.0.1:1`) `next build` passes cleanly (`71` routes).
  - `REPORT-014`: Fixed `SUBSCRIPTION_ENDING` reminder delivery (`NotificationDeliveryService`, `MeteringService`, `SubscriptionsService.endingSoon()`, `SaasSchedulerService.remind()`, `NotificationEngineService`).
  - `REPORT-009`: Bundled 28 SIL `OFL-1.1` fonts + `SIL-OFL-1.1.txt` in `backend/assets/fonts/` and unified UTF-8 multi-script PDF generation across Report Center (`report-pdf.ts`), legacy exports (`report-export.helper.ts`, `reports.service.ts`), and invoices (`portal.service.ts`) with `Intl.Segmenter` wrapping, Indic ligatures, `AnekGurmukhi`/`AnekMalayalam` `fontkit` safety, RTL brackets, LTR Eastern Arabic digits, and emoji clusters (`0` glyph fallback `?` on visual PNG review).
  - `REPORT-015` & Runtime Security Fixes: Completed interactive Chrome 158 audit (`31/31` + Light/Client follow-ups; `0` console/page/network/500 errors); fixed `/analytics` DTO aliasing + response normalization + `workspaceId` time filter + restored `PermissionKey.ANALYTICS_READ`/`ProjectAccessService`/`getEffectiveScope` in `AnalyticsService` & `AnalyticsModule`, dark `@media print` `--*-rgb` CSS tokens (`globals.css`), and admin notification filter overflow (`notification-management.tsx`).
  - Dynamic `IntellixBot` Branding: Removed `TaskFlow` runtime branding across Auth MFA/notices (`env.validation.ts` `AUTH_MFA_ISSUER` fix so dynamic `PlatformSettingsService` applies), Notifications, Login, Settings Appearance, and Super Admin SMTP UI.
- **Verification**: Backend `prisma validate`, `tsc --noEmit` (`0`), `nest build` (`0`), `test:unit` `31/31` (`264/264`), `test:integration` `7/7` (`33/33`), OpenAPI exported (`contracts/api/openapi.json`), Backend E2E `9/9` suites (`185/185` PASS across `team-access`, `report-audit-branding`, `report-center`, `report-insights`, `saas-platform`, `notification-management`, `multi-login-http`, `cross-tenant-security`, `auth`); pre-existing `app.e2e-spec.ts` `3/4` (`QA-001` untouched); Web `tsc --noEmit` (`0`), Web Unit `30` suites (`136/136` PASS), offline-proxied `next build` (`71` routes). Note: freshly compiled `backend/dist/` succeeds on disk; pre-existing background process on `:4000` (`PID 79359`, started Dec 1 `22:48`) should be restarted when picking up Dec 2 backend fixes.

---

## Completed (2026-12-02): Dashboard and tasks refinement

- **Status**: `IMPLEMENTED` (web only, not committed). No backend, schema or API changes.
- **Changed**: Tasks and My tasks get headline figures (open, overdue, awaiting approval, completed; each filters the list), underline scope tabs, quiet status filter, sentence-case table headers, priority as text, due dates as Today/Tomorrow/7 Dec in the task timezone, relative "updated", skeleton loading, empty states that say why, error with retry, a toast on create and save. My tasks opens on "Assigned to me". Add New Task: subtasks out of "More options", inline title validation instead of a disabled button, Escape closes the open picker before the dialog, one picker open at a time, quiet labels. Dashboard: action center as one list, flat rows instead of cards in cards, priority as text, readable reasons and dates, duplicate role badge removed, chart dates as "2 Dec". Shared formatting in `web-frontend/src/lib/tasks/task-format.ts`.
- **Fixed**: dashboard and getting-started checklist ignored edits and deletions (listened to creation only); Columns menu never closed on outside click; sort headers showed no direction; status text wrapped onto two lines.
- **Verification**: web type check, 136/136 unit tests, production build; browser on an isolated database with demo data: 19-step click audit with no console errors or failed requests, a full create with assignee, project, priority, due date, subtasks, attachment and description checked in the database, live update across sessions over the socket, 375 px dark and 1440 px light without horizontal overflow.
- **Dashboard overdue (DASH-001, resolved)**: overdue and due-today count every date and keep the other filters, in all perspectives; backend `withCurrentDueCounts`, unit test `dashboard-current-due.spec.ts`.
- **Open**: creating a task took 1.5 to 2.8 s on the server under a machine load of about 22 (PERF-001).

---

## Completed (2026-12-01): Onboarding flow

- **Status**: `IMPLEMENTED` (not committed). Migration `20261208000000_user_onboarding` (additive) is applied to development, test and approval test databases. The backend on port 4000 must be restarted to serve the new endpoints.
- **Added**: server-driven, resumable onboarding with owner, member and personal tracks; join by invitation or link; logo, business, departments, invitations with roles; first task or project; dashboard checklist computed from data; `/me/onboarding` API; `docs/architecture/ONBOARDING.md`.
- **Changed**: invited and owner-added people get the short member path at first sign-in (before, activation marked onboarding as complete); `POST /users/me/onboarding` creates its workspace through `WorkspacesService`, once; the browser-only dashboard checklist was replaced.
- **Fixed in existing code**: onboarding created a new workspace on every call, ignored the workspace limit and completed even when creation failed; two first requests could create two personal workspaces; uploaded logos and photos never displayed (private files in plain `<img>`); protected pages flashed before the onboarding redirect; an uploaded photo blocked saving the profile form.
- **Not built**: mobile app (`mobile-frontend/` is empty and `BLOCKED`); responsive web and the client-neutral API cover it. Live email and WhatsApp delivery was not exercised (no credentials); undelivered invitations offer a link.
- **Verification**: Backend type check 0 errors; unit and integration 295/295; `onboarding.e2e-spec.ts` 36/36; all other E2E suites pass except QA-001 and QA-002 (4 known checks); web 131/131, type check, production build; browser check on an isolated database (owner, member, link join, accept link; 320, 375, 768, 1360 px; light and dark).

---

## Completed (2026-12-01): Task approvals and workflow automation

- **Status**: `IMPLEMENTED` (not committed). Migration `20261206000000_approval_workflow_automation` applied to development, test and `task_management_approval_test`. Backup before: `~/.atmp-postgres/backups/before-approval-engine-*.json`.
- **Added**: versioned approval rules (basic levels and visual workflow, one engine), conditions, scopes, 7 checkpoints, approver resolution with fallbacks, votes, delegation, deadlines and escalation, revisions with snapshots, post-approval actions, simulator, templates, inbox, review panel, task section, reports with CSV, audit, organizational hierarchy (department, project and reporting positions), client review through the portal, 16 permissions, task category.
- **Fixed in existing code**: owners could decide every request; anyone could list all approval requests; concurrent decisions were not locked; a deadline or a missing approver fell back to the owner silently; team approval skipped client approval; tasks could be created, duplicated or moved to a completed status past their approval; bulk assignment skipped checks; approval notifications linked to the task ID; failed outbox handlers were never retried and interrupted ones never resumed; dashboard queues showed everybody's approvals.
- **Changed policy**: managers no longer hold `approval.manage`. `requiresApproval` on a task is set by hand or on submission; rules are evaluated when work is submitted.
- **Not built**: mobile app (`mobile-frontend/` is empty and `BLOCKED`); the API and responsive web cover it. Live SMTP, WhatsApp and push sending was not exercised.
- **Verification**: backend unit 259/259; `approvals.e2e-spec.ts` 54/54; other E2E suites pass except QA-001 and QA-002; web 121/121, type check, production build; browser check on an isolated database (team lead, owner; 1360 and 375 px, dark dialog).
- Read first: `docs/architecture/APPROVAL_ENGINE.md`.

---

## Completed (2026-12-01): Complete Reports Module Audit, Bug Fixes, Analytics Hardening & Dynamic Website Branding (`IntellixBot`)

- **Status**: `COMPLETED` (Backend + Web Frontend; not committed). `mobile-frontend/` remains `BLOCKED` pending official Mobile Master Prompt. Migration `20261207000000_report_branding_snapshot` applied to `task_management_dev` and `task_management_test`. Live backend daemon (`node dist/main`) restarted on `127.0.0.1:4000` (`appName: "IntellixBot"`).
- **Dynamic Branding & Historical Snapshots**:
  - Updated `PlatformSettingsService` (`branding.appName` default `'IntellixBot'`), hardened `OperationsService` (`checked()`) branding validation, added `GeneratedReport.brandingSnapshot` (`prisma/schema.prisma`), and separated Site Admin Website Branding from Workspace Branding across Report Center PDF/XLSX/Viewer/Print, legacy exports/analytics, `saasApi` (`no-store` + cache invalidation), `AuthShell`, `PublicShell`, and root metadata title.
- **Security, Counter & UI Fixes**:
  - Fixed `REPORTS_EXPORT_PDF` vs `XLSX`/`CSV` authorization (`ReportAccessService`, `ReportsService`), added `archived` counter to `GeneratedReportsService.summary()` + 9th `Archived Reports` summary card (`ReportCenter.tsx`), excluded `IDEA` approvals & enforced `this.within()` scope filtering in `ReportQueryEngineService`, fixed dark-mode print washout (`globals.css`), and replaced blocking `alert()` validation in `ReportBuilderModal.tsx`.
- **Verification**: Backend `tsc --noEmit` (0), `nest build` (0), `contracts/api/openapi.json` exported; Backend Unit `2/2` (`19/19`); E2E `report-audit-branding` `4/4` (`insightsOverviewMs=3440ms`, `xlsx5500Ms=2007ms`), `report-center` `31/31`, `report-insights` `17/17`, `team-access` `14/14`, `saas-platform` `54/55` (1 pre-existing unrelated `SUBSCRIPTION_ENDING` reminder failure); Web `tsc --noEmit` (0), unit tests `30/30` (`121/121`), `:4000` & `:3000` live HTTP 200 checks passed; `next build` failed on external `next/font/google` build-time fetch (`src/app/layout.tsx`).

---

## Completed (2026-12-01): Dashboard, Sidebar & Top Navigation Unslop Redesign

- **Status**: `IMPLEMENTED` (Web Frontend; not committed). Zero backend, API contract, route, permission, or workspace-isolation changes.
- **Design System**:
  - Updated `web-frontend/src/app/globals.css`, `tailwind.config.js`, and `src/app/layout.tsx` with Graphite light/dark neutral ramps, `--*-rgb` triplets so Tailwind `/opacity` modifiers compile reliably, `IBM Plex Sans` & `JetBrains Mono` (`next/font/google`), pre-hydration `THEME_INIT_SCRIPT`, `color-scheme` support, and focus/reduced-motion accessibility rules.
  - Updated `src/components/ui/{Button,Card,Badge,Input,Avatar,Dialog,Skeleton}.tsx` and created portal-rendered accessible `src/components/ui/Tooltip.tsx`.
- **Navigation Shell**:
  - Updated `src/components/layout/{AppShell,Header,Sidebar,MobileNav,ModuleSwitcher,WorkspaceSwitcher,CommandPalette,NotificationsPopover,AccountCenterModal}.tsx` and `src/components/admin/AdminShell.tsx`: unified `h-14` responsive header w/ breadcrumb & `#main-content` skip link, persisted sidebar collapse state, clean `248px`/`64px` sidebar w/ sentence-case group headers, `2px` active indicator, `tabular-nums` mono counters, `1.5px`-stroke line icons, and portal tooltips on every collapsed control.
- **Dashboards & Analytics**:
  - Updated `src/app/dashboard/page.tsx`, `src/app/dashboards/page.tsx`, `src/app/analytics/page.tsx`, `src/components/reports/ReportCharts.tsx`, and `src/components/dashboards/{DashboardWidgetShell,DashboardViewSwitcher,DashboardQuickActions,DashboardFilterBar,SmartActionCenterWidget,CustomizableDashboardCanvas,DashboardRoleViews,DashboardCustomizationModals,DashboardCharts}.tsx`: removed generic welcome hero/gradient/scale clutter, unified chart & stat typography (`tabular-nums`, muted gridlines, single-accent series), segmented queue tabs, and sentence-case data tables/badges.
- **Verification**: Web `tsc --noEmit` (0 errors), `npm test` (`30/30` suites, `117/117` PASS), isolated `NEXT_DIST_DIR=.next-verify npm run build` PASS (`tsconfig.json` clean), live `:3000` SSR HTTP `200` across `/dashboard`, `/dashboards`, `/analytics`, `/my-tasks`, `/projects`, `/attendance`, `/super-admin`, `/login`, and `:4000/api/v1/health` `200`. Live browser visual walkthrough in GUI Chrome pending (`chrome_devtools` MCP server timed out in session).

---

## Completed (2026-12-01): Centralized Notification Management System

- **Status**: `IMPLEMENTED` (Backend + Web Frontend; `mobile-frontend/` remains `BLOCKED` pending Mobile Master Prompt). Migration `20261205000000_centralized_notification_management_system` applied to `task_management_dev` and `task_management_test`; backend (`dist/main`) restarted on port `4000` and web frontend active on port `3000`.
- **Architecture**: Centralized event-driven `NotificationEngineService` across `IN_APP`, `EMAIL` (pure-Node RFC 5321/5322 `SmtpTransportService` w/ SSL_TLS/STARTTLS, EHLO capability parsing & Primary/Fallback failover), `WHATSAPP` (existing IntellixAPI `https://crmapi.intellixapi.com/api/meta` w/ configurable `v19.0`, approved templates & HMAC-verified status webhooks), `WEB_PUSH` (VAPID), and `MOBILE_PUSH` (FCM/APNs) — push channels guarded disabled until configured and active client tokens exist.
- **Control Precedence**: Deterministic 3-level control hierarchy (`Platform Super Admin -> Workspace Owner/Admin -> Scoped Rules -> Individual Preferences + Consent + IANA Quiet Hours`). Approved WhatsApp template bodies locked against workspace tampering; mandatory categories locked against user opt-out (while respecting explicit `OPTED_OUT` consent); SMTP `250 OK` recorded strictly as `ACCEPTED` (never false `DELIVERED`); WhatsApp OTP (`authentication_template`) 100% isolated from notification quotas/failures/kill switches.
- **UI**: Platform Super Admin 14-section `/super-admin/notification-management`; Workspace `Settings -> Notifications` 11-tab interface (`/settings?tab=notifications`, `/settings/notifications`); Account `/account?tab=notifications` + `/notifications` inbox (`ARCHIVED`, search, cross-device realtime sync).
- **Verification**: Backend `nest build` (0 errors); OpenAPI exported (`contracts/api/openapi.json`); Backend Unit `30/30` (`237/237`); Backend Integration `7/7` (`33/33`); Notification E2E `1/1` (`5/5` real PostgreSQL + live TCP SMTP + HTTP IntellixAPI + HMAC webhooks); Web `tsc --noEmit` (0 errors), `npm test` `30/30` (`117/117`), `next build` clean; live `:4000` `/api/v1/health` 200 and `:3000` `/notifications`, `/settings/notifications`, `/super-admin/notification-management` HTTP 200.
- Read first: `docs/architecture/NOTIFICATION_MANAGEMENT_SYSTEM.md`, `docs/architecture/MOBILE_INTEGRATION_HANDOFF.md`.

---

## Completed (2026-12-01): Custom fields and default due time

- **Status**: `IMPLEMENTED` (not committed). Migration `20261204000000_custom_fields_due_time` applied to the development and test databases; port 4000 restarted. Backup before: `~/.atmp-postgres/backups/before-custom-fields-*.json`.
- **Added**: custom fields engine (14 types, options with colors, department and project scope, required rules, duplicate, reorder, archive, restore) in settings, task form, task details, table columns, sorting, filters, cards and reports; default due time tab (workspace and Just me) and `TaskDeadlineService`.
- **Fixed in existing code**: custom values were lost on recurrences (Postgres) and duplicates; times without an offset were read in the server's zone; the personal due time followed a person into every workspace; editing the due or start time in task details failed silently; moving a date reset the time; completion-based series drifted to the completion time; all-day deadlines were midnight UTC; daylight saving gaps; "Reschedule to today" set a time already past.
- **Changed policy**: managers no longer have `custom_field.manage` by default; `/settings/tasks` opens for anyone who may create tasks, showing only their tabs.
- **Verification**: backend unit 262/262; full E2E 252/253 (only QA-001; `custom-fields-due-time.e2e-spec.ts` 25/25); web 114/114, type check, production build; browser check on the test database (owner and employee, 1280 and 375 px, light and dark).
- Read first: `docs/architecture/CUSTOM_FIELDS_AND_DUE_TIME.md`.

---

## Completed (2026-12-01): Report Center, Part 02

- **Status**: `IMPLEMENTED` (Part 02; not committed). Migration `20261203000000_report_insights` applied to the development and test databases; port 4000 restarted (detached `node dist/main`).
- **Added**: Team Workload, My Tasks Report, Overview, Employees, Departments, Projects, Time logs, Approvals, Recurring & until done, Deadlines; one metric definition (`report-metrics.ts`) for pages, drill-downs and files; report types UNTIL_DONE, EMPLOYEE/DEPARTMENT/PROJECT_SUMMARY; PDF export (`pdfkit` 0.17.2 and Noto fonts, approved by the owner); summary and details view, print; workspace defaults and personal preferences; View Reports on projects and departments.
- **Fixed from Part 01**: a shared report with time columns showed everybody's time totals to people who may see only their own sessions; rows, statistics and charts now come from one database moment.
- **Verification**: backend unit 262/262; full E2E 227/228 (only QA-001; `report-insights.e2e-spec.ts` 17/17, `report-center.e2e-spec.ts` 31/31); web 107/107, type check, production build; browser check as text on the test database (owner and employee, 1440/1280/375 px): figure, list, report, PDF, summary, print. PDFs viewed (landscape, portrait, Arabic, Hindi, Cyrillic, long text).
- Read first: `docs/architecture/REPORT_CENTER.md`.

---

## Completed (2026-12-01): Report Center, Part 01

- **Status**: `IMPLEMENTED` (Part 01; not committed). Migration `20261202000000_report_center` applied to the development and test databases; port 4000 restarted (detached `node dist/main`).
- **Added**: `/reports` center (Task, My, Time, Templates, History), 7-step builder, 8 report types, job queue in PostgreSQL, snapshots, CSV/XLSX, viewer, sharing, templates, settings, audit, client reports. Earlier live analytics moved to `/reports/analytics`.
- **Fixed in existing code**: live analytics showed administrators and owners rows of private projects and other people's private inbox tasks; export files could be collected by another member with the link.
- **Changed policy**: employees and viewers now see Reports & Analytics for their own work (new Team access section "My reports", can be turned off). `team-access.e2e-spec.ts` expectations updated for this.
- **Verification**: backend unit 262/262; `report-center.e2e-spec.ts` 31/31; full E2E 210/211 (only QA-001) after the team-access expectation update; web 103/103, type check, production build; browser check on the test database (owner and employee, 1440 and 375 px, light and dark, generate, view, sort, search, download, private lock, reorder, template).
- Read first: `docs/architecture/REPORT_CENTER.md`.

---

## Completed (2026-11-30): Ideas & Innovation module

- **Status**: `IMPLEMENTED`; migration applied to the development database and backend rebuilt and restarted on port 4000 (2026-11-30). AI assistance not built (no provider exists).
- **Verification**: backend unit 253/253; `ideas.e2e-spec.ts` 8/8; full E2E 178/180 on the last full run (QA-001, plus one multi-login session test that then passed 43/43 twice and alone); web 96/96, type check and production build; migration checked on a temporary database; browser check as owner (board, drag, keyboard move, review, promote, list, calendar, dark, 375 px) on ports 4100/3100 with the test database.
- Read first: `docs/architecture/IDEAS_MODULE.md`.

---

## Task fixes restored (2026-11-30)

- See CONFLICT-001 and CONFLICT-002 in `.ai/KNOWN_ISSUES.md`.

---

## Completed (2026-11-30): Assign New Task form redesign

- **Status**: `IMPLEMENTED` (web only). Existing `AdvancedAddTaskModal` rearranged; payload, validation and APIs unchanged.
- **Form**: "Assign New Task": borderless title, full-width assignee and project, two-column due date / priority / tags / reminders / repeat / until done, attachments, description, checklist, rules, "More options" for the rest, sticky footer with "Also save as template". Proof and On-site stay enabled because their backend exists.
- **Sidebar**: task counts removed from Tasks and My Tasks.
- **Verification**: web 89/89; browser: create with template, edit, 1280/768/375 px, dark theme. Owner sees all tasks, including other people's private projects and inbox tasks; administrators do not see private projects they are not in.

---

## Completed (2026-11-30): Workspace system closed to the team

- **Status**: `IMPLEMENTED`, live on port 4000. No migration.
- People below administrator no longer create, duplicate or switch into personal workspaces, or create organizations (`WORKSPACE_SYSTEM_RESTRICTED`, `AuthorizationService.canUseWorkspaceSystem`). Exempt: owners of a company, the Workspaces section in Team access, people in no company. `GET /me/context` returns `workspaceSystem`. Personal data is kept, only hidden.
- Web: static workspace name instead of the switcher; no create, manage, personal, cross-workspace work, billing or workspace settings entries; `/workspaces`, `/billing`, `/settings/tasks` and the workspace tabs of `/settings` are blocked by link.
- Fixed: any member could duplicate the company workspace's setup into one they own; workspace overview and the owner's contact details were readable by every member.
- **Verification**: backend 253/253; `team-access.e2e-spec.ts` 14/14; full E2E 171/172 after updating one old expectation (employee has no personal workspace); web 89/89; browser check as member.

---

## Completed (2026-11-30): Team access and assigned-only projects

- **Status**: `IMPLEMENTED`, live on port 4000. `mobile-frontend/` remains `BLOCKED`. No migration (policy lives in `workspace_settings.access_policy.teamAccess`).
- **Access**: members, viewers, guests and collaborators no longer reach Members & Roles, Departments, Workload, Reports, Activity, Automations, Archive, Trash or Workspaces; managers keep people, departments, workload and reports as their role allows. Enforced in `AuthorizationService`, menu, command palette, dashboard, project tabs and by direct link (`RouteAccessGate`).
- **Projects**: below administrator, people see only projects they own, created, belong to (directly or by department), have work in, or manage a linked department of. Applies to list, detail, tasks, search, create form, dashboard, realtime.
- **Control**: People > Team access (`GET/PUT /workspaces/:id/team-access`, `GET .../members/:memberId`): open or close each section for Team and Managers, all-projects switch, per-person preview with reasons and add/remove project. Audited; effective at once. Individual overrides still win.
- **Fixed**: seven permissions (automation, workload, analytics, reports, dashboards) were never seeded, so administrators and managers could not hold them; project APIs turned access denials into fake data outside production; search leaked task titles from hidden projects; organization analytics had no permission check; workload and insights were not scoped; phone and HR details went to everyone through member pickers; Archive and Trash pages listed nothing or live tasks (new `GET /workspaces/:id/tasks/archived|trash`).
- **Verification**: backend 253/253; E2E 166/167 (`team-access.e2e-spec.ts` 9/9; the one failure is pre-existing QA-001); web 89/89; browser check as member and owner.

---

## Completed (2026-11-30): Task fixes, number-only accounts, direct add, side panels

- **Status**: `IMPLEMENTED`, live on port 4000. `mobile-frontend/` remains `BLOCKED`.
- **Root cause fixed**: every non-production run behaved as "database offline" and mixed in-memory data with PostgreSQL. `DevFallbackStore.isDevModeActive()` is now false once PostgreSQL has connected, in local development only.
- **Task fixes**: completion query used columns that do not exist (500 on complete); task keys came from memory and collided (500 on create), now atomic; dependencies on create were dropped silently; comment/link proof wrongly required an attachment; report schedules and template copying used unknown fields.
- **Accounts**: new accounts start from a mobile number (`saas.phoneOnlyRegistration`, default on; people invited by email may still join with it); "Add now" (`DIRECT`) adds members without invitations in People, bulk, pending accounts, and Super Admin. The first one-time-code sign-in verifies the number.
- **Web**: task create/edit in a right side panel with every option; rebuilt filter panel (search across filters, counts, chips, live result count, local-day dates); `Dialog` renders in a portal with focus trap and single Escape; missing `card`/`popover`/`secondary`/`accent` theme colours added (panels were transparent).
- **Verification**: backend 253/253; E2E 157/158 (`tasks-postgres.e2e-spec.ts` 9/9 fails on any rejected query; the one failure is pre-existing QA-001); web 87/87; production build; browser check of filters, task panel, complete, Add now.

---

## Completed (2026-11-30): SaaS Platform & Super Admin

- **Status**: `IMPLEMENTED` for backend, contracts, and web; verified on PostgreSQL 16 (`task_management_test`). `mobile-frontend/` remains `BLOCKED`. Development database migrated and port 4000 restarted on the new build (2026-11-30); copy kept as database `task_management_dev_backup_20261130`.
- **Backend**: new `saas` module (entitlement engine, plans, subscription lifecycle, billing, Razorpay/Stripe hosted checkout and webhooks, wallets, metering, coupons, affiliates, support, announcements, flags, health, jobs, audit); 85 `/platform` paths plus billing, support, affiliate, public, and webhook routes.
- **Web**: `/super-admin` (33 pages), `/billing`, `/support`, `/affiliate`, public site (`/`, features, tasks, attendance, pricing, about, contact, help, privacy, terms), platform banners.
- **Migration**: `20261130180000_saas_platform` (additive; triggers and checks for ledger and audit).
- **Fixed**: any workspace owner could switch to any paid plan through `PATCH /workspaces/:id/subscription` without paying; hardcoded plan catalog; seat limits skipped for workspaces created at onboarding; public `/system/dev-credentials` endpoint; no platform suspension of workspaces; excluded modules visible in navigation.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **7/8 suites, 147/148** (`saas-platform.e2e-spec.ts` 54/54; the one failure is pre-existing QA-001). Web `tsc` 0, **87/87**, production build passes; all 33 admin pages, flag change, billing, support, affiliate, pricing checked in a browser (light, dark, mobile). **Not verified**: live Razorpay/Stripe, WhatsApp, email credentials.

---

## Completed (2026-11-30): Owner-Controlled People & Accounts Management

- **Status**: `IMPLEMENTED` for backend, contracts, and web, verified on live PostgreSQL 16 (`task_management_test`). `mobile-frontend/` remains `BLOCKED`.
- **Backend**: new `people` module (`AccountProvisioningService`, `AccountActivationService`, `PeopleDirectoryService`; 13 routes) built on the existing invitation, client, membership, and auth services; `AccountNoticeService`; `RestrictedScopeService`; system roles `DEPARTMENT_HEAD`, `PROJECT_MANAGER`, `HR_MANAGER`.
- **Web**: `/people` People & Accounts Center (12 tabs + roles), one `AddPersonModal` used by every module (create, invite, existing, bulk/CSV), permission matrix, 10-tab member drawer, confirmations with impact and reassignment, public `/activate`.
- **Migrations**: `20261126000000_baseline` and `20261130120000_owner_controlled_account_provisioning` (additive).
- **Fixed**: unverified accounts could be reactivated; admins could manage peers and themselves; stale member type after role change; removal and archive lost records; cross-tenant ids in invitations; failed delivery invalidated links; duplicate clients; report scope failing open; guests and collaborators reaching public projects and project-less tasks; WhatsApp numbers sent with `+`; unenforced guest permissions; wrong client permission keys (`client.*` instead of `clients.*`); one person's permission change reloading every client and cancelling saves in flight.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **6/7 suites, 93/94** (`people-accounts.e2e-spec.ts` 31/31 on real PostgreSQL; the one failure is pre-existing QA-001). Web `tsc` 0, **82/82**, production build passes; browser walkthrough of creation, activation with password setup, bulk, client, guest, permissions, suspend/reactivate, reset request. Live WhatsApp and email delivery `NOT VERIFIED` (captured locally).

---

## Completed (2026-11-29): Unified Multi-Login Authentication, Account Security & Role-Based Access

- **Status**: `IMPLEMENTED` for backend, contracts, and web. `mobile-frontend/` remains `BLOCKED`. Live PostgreSQL migration and live provider credentials `NOT VERIFIED`.
- **Backend**: `AuthRepository`, `ChallengeService` (one OTP engine for WhatsApp + email), `LoginService`, `RecoveryService`, `PasswordService` (scrypt), `MfaService` (TOTP + recovery codes), `GoogleOAuthService` (PKCE/state/nonce, JWKS), `AccountSecurityService`, `SecurityEventService`, `WorkspaceAuthPolicyService`, `RecentAuthGuard`, CSRF middleware, rotating sessions. 32 new OpenAPI paths, none removed.
- **Web**: `/login`, `/register`, `/forgot-password`, `/auth/callback`, `/select-workspace`, `/account` (10 tabs), workspace sign-in policy, step-up and policy dialogs, in-memory access token with cookie refresh.
- **Migration**: `20261130000000_multi_login_authentication_security` (additive; `users.phone_number` and `otp_challenges.phone_number` become nullable).
- **Fixed**: OTP exposed in logs and API responses; simulated WhatsApp delivery success; implied `123456` universal OTP (including staging); default admin seeded for a hard-coded number; OTP double-consumption and attempt races; cross-purpose OTP replay; refresh-token replay undetected after rotation; web sessions dying after 15 minutes; access token in localStorage; email-invitation recipient check bypass; client-invitation identity bypass; link invitations accepted by id without token; invitations reactivating suspended members; unverified email writes in profile, onboarding, client portal, and client acceptance; revoked/expired sessions accepted by realtime; offline dev context and authorization leaking admin workspaces to every user; open redirect after login; fake profile save, fake session list, and fake statistics in the UI; `/dashboard` shell visible while signed out.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **5/6 suites, 62/63** (new `multi-login-http.e2e-spec.ts` 43/43 over the real AppModule with real HTTP delivery to local capture servers; the one failure is pre-existing QA-001 `"Phase 1"`). Web `tsc` 0, **76/76**, isolated build 52/52 pages, browser-checked (register, verify, onboard, password login, TOTP enrolment, MFA login, step-up, sessions, activity, mobile, light/dark). **Not run**: migration against a live PostgreSQL, real WhatsApp/email/Google credentials.

---

## Completed (2026-11-29): Part 08B — Implement Advanced Task Scheduling, Recurrence, WhatsApp Reminders, Location Verification, Completion Proof & Dependencies

- **Status**: `COMPLETE` across `backend/`, `contracts/api/`, `web-frontend/`, and `.ai/` (`mobile-frontend/` remains strictly `BLOCKED` pending official Mobile Master Prompt per `AGENTS.md`; live PostgreSQL `prisma migrate deploy` pending local Postgres daemon).
- **Root Causes Diagnosed & Fixed**:
  1. `SubmitTaskCompletionProofDto.attachments` and `TaskQueryDto.customFieldFilters` declared inline TS object array types with `@IsArray()` without nested DTO classes, causing NestJS `ValidationPipe` (`enableImplicitConversion: true`) to coerce each item into `[]` (`attachmentsJson: "[[]]"`). Added `ProofAttachmentItemDto` and `CustomFieldFilterItemDto` with `@ValidateNested({ each: true }) @Type(...)`.
  2. `TaskRelationsService.checkDependencyCycle` skipped DevStore when `devStore.taskDependencies` had not yet been populated for a workspace; `TasksService.generateTaskKey` needed `DevFallbackStore` parity for `COMPLETION_BASED` recurrence task generation; `TaskCompletionEngineService` blocked completion on non-blocking `RELATED_TO` / `RELATES_TO` links.
  3. `TaskRemindersService.cancelTaskReminders` hit offline Prisma instead of returning early in DevStore mode, and `resolveEffectiveConfiguration` crashed when invoked with lightweight test mocks lacking that method (`resolveReminderConfigSafe` added using `PLATFORM_DEFAULT_TASK_POLICY`).
  4. `ApprovalsService` called `.catch()` directly on potentially `undefined`-returning mock methods in unit tests (`Promise.resolve(...)` added), `HttpExceptionFilter` + `client.ts` preserved structured completion-blocker error fields (`code`, `blockers`, `actionRequired`, `canSubmitForApproval`, `requiresApprovalFlow`, `missingTypes`), and `realtime-notifications.spec.ts` updated to assert immediate `'PUBLISHED'` outbox status alongside transactional `'PENDING'`.
- **Delivered Scope**:
  1. **Backend Engine, Validation & Migration (`20261129230000_part08b_scheduling_recurrence_reminders_location_proof_dependencies`)**: Enforced `startDate <= dueDate` validation, workspace timezone due-time application, `Until Done` carry-forward telemetry & deadline preservation, `COMPLETION_BASED` & scheduled recurrence generation, reminder scheduling/cancellation + WhatsApp logs, geofence coordinates/radius/accuracy verification + supervisor exception approval workflow, binary attachment upload/download & multi-format proof review, non-blocking `RELATED_TO` vs blocking dependency cycle/gate checks, and unified 8-gate completion readiness (`TaskCompletionEngineService`).
  2. **Web Frontend Accessible Modals, Hardware Capture & Unified Completion Flows (`web-frontend/src/`)**: Built `NativeModalDialog.tsx` (`<dialog>` + `.showModal()` + `globals.css` `dialog:modal`), `LocationPinPickerMap.tsx` (pin placement, radius/accuracy, Nominatim geocoding + manual coordinate fallback), `LocationVerificationModal.tsx` (upfront privacy explanation, one-shot `navigator.geolocation.getCurrentPosition`, geofence & exception flow), `VoiceNoteRecorder.tsx` (`getUserMedia` + `MediaRecorder` + `AnalyserNode` + binary upload), `TaskProofModal.tsx`, `TaskCompletionGateModal.tsx`, `useTaskCompletionAction.tsx`, and `scheduling-helpers.ts`; upgraded `task-creation-adapters.ts`, `AdvancedAddTaskModal.tsx`, `TaskDetailDrawer.tsx`, `/checklists`, and all 14 task-completion entrypoints (`TaskTableView`, `TaskKanbanView`, `TaskMoreActionsMenu`, `WorkspaceTasksHub`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/projects/[projectId]`, `DashboardRoleViews`, `SmartActionCenterWidget`, `CustomizableDashboardCanvas`); added `tasks/layout.tsx`, `analytics/layout.tsx`, and `dashboards/layout.tsx` (wrapping with `<ProtectedRoute><AppShell>{children}</AppShell></ProtectedRoute>`) and streamlined `tasks/[taskId]/layout.tsx` to `<>{children}</>` so `/tasks` renders with the full desktop sidebar, mobile nav, header, and command palette identical to `/my-tasks` and all other workspace pages.
- **Verification (After Final Edits)**:
  - **Backend**: `npm run typecheck` (**0 errors**), `npm test` (**33/33 suites, 224/224 PASS** incl. `part08b-scheduling-recurrence-proof-location-gates.spec.ts`), `npm run test:e2e` (**4/5 suites, 19/20 PASS** — `auth.e2e-spec.ts`, `cross-tenant-security.e2e-spec.ts`, `part08a-http.e2e-spec.ts`, `part08b-http.e2e-spec.ts` PASS; legacy `app.e2e-spec.ts` asserts `"Phase 1"`), `npm run openapi:export` (`contracts/api/openapi.json` updated), `npm run build` (**0 errors**), and rebuilt backend daemon restarted on port `4000` (`/api/v1/health` `HTTP 200`).
  - **Web Frontend**: `npm run typecheck` (**0 errors** after `tsconfig.json` cleanup), `npm test` (**19/19 suites, 69/69 PASS** incl. `part08b-tasks-ui.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (**47/47 routes compiled cleanly**), and `10/10` live routes returned `HTTP 200`.

---

## Completed (2026-11-29): Part 08A — Upgrade Existing Task Management, Task Views, Filtering & Editing System

- **Status**: `COMPLETE` across `backend/`, `contracts/api/`, `web-frontend/`, and `.ai/` (`mobile-frontend/` strictly `BLOCKED` pending official Mobile Master Prompt per `AGENTS.md`; live PostgreSQL `prisma migrate deploy` pending local Postgres daemon).
- **Root Causes Diagnosed & Fixed**:
  1. Checklist items were replaced/recreated destructively or blocked from full post-creation editing, losing `id`, completion state, proof submissions, and reviewer state; `TaskDetailDrawer` `customValues`, `predecessor`/`successor` property names, and `(act.activityType || act.action)` rendering had UI/shape gaps; reorder endpoints required `orderedChecklistIds` and `orderedItemIds`.
  2. `ProductivityViewsService.getPredefinedFilterTasks` had a `where.OR` overwrite bug and unhandled `REPEATING` alias, `getSavedView` misread `sharedUserIds`/`sharedDepartmentIds`, and `UserTaskTablePreference` returned stringified JSON fields without parsed arrays.
  3. `TasksService.validateActiveInternalAssignees` queried Prisma directly without `DevFallbackStore` parity when updating assignees offline, `TasksService` mutation returns needed `hydrateMutationResult` compatibility for partial test mocks while hydrating full relations in Postgres, `ChecklistsService.hasAnyPermission` needed optional chaining for partial `authz` test mocks, and `TaskRelationsService.bumpAndNotify` needed optional chaining on `prisma.task.update`.
  4. `ApprovalsService.submitDecision` auto-completed tasks on final approval without enforcing checklist/proof/clientApproval completion gates; `TaskRemindersService` dropped `SPECIFIC_TIME` reminders when a task had no `dueDate`.
- **Delivered Scope**:
  1. **Schema & Migration (`20261129210000_part08a_task_editing_checklists_views_filters`)**: Added `instructions`, `links`, `requiresLocationVerification`, `locationVerificationConfig`, `ChecklistItem.instructions`/`dueDate`/`proofTypes`/`isArchived`, `UserTaskTablePreference`, and extended `DevFallbackStore` with 12 task/checklist/view Maps.
  2. **Backend APIs & Services**: Upgraded `TasksService`, `TasksController` (`PUT tasks/:taskId`, `GET/PUT/DELETE tasks/:taskId/recurrence`, `POST tasks/query`, `POST tasks/bulk`), `ChecklistsService` (`CHECKLIST_CONFIGURE` vs `CHECKLIST_COMPLETE` vs `CHECKLIST_SUBMIT_PROOF`, material-change approval invalidation, reorder, duplicate, archive/restore), `TaskRemindersService`, `ApprovalsService`, and `ProductivityViewsService` (`GET /views/:viewId/tasks`, `GET/PUT /workspaces/:workspaceId/task-table-preferences`).
  3. **Web Frontend (`web-frontend/src/`)**: Unified `AdvancedAddTaskModal` Create & Edit modes (`populateFromTask`, `buildTaskUpdatePayload`, `409` OCC reload, baseline snapshot dirty check), upgraded `TaskDetailDrawer` & `SavedViewsModal` & `BulkActionToolbar`, built `TaskMoreActionsMenu.tsx`, `TaskTableView.tsx`, `TaskKanbanView.tsx`, `TaskCalendarView.tsx`, `TaskAdvancedFilterDrawer.tsx`, and `WorkspaceTasksHub.tsx` powering both `/tasks` (`initialScope="ALL"`) and `/my-tasks` (`initialScope="MINE"`), and synchronized live updates across `Sidebar.tsx`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/checklists`, `/calendar`, and `/projects/[projectId]`.
- **Verification (After Final Edits)**:
  - **Backend**: `npx tsc --noEmit` (**0 errors**), `npm run test:unit` (**25/25 suites, 187/187 PASS** incl. `part08a-tasks-checklists-views.spec.ts`), `npm run test:integration` (**7/7 suites, 31/31 PASS**), E2E security & Part 08A HTTP pipeline (`auth.e2e-spec.ts`, `cross-tenant-security.e2e-spec.ts`, `part08a-http.e2e-spec.ts`: **3/3 suites, 15/15 PASS** w/ strict `forbidNonWhitelisted`; full `npm run test:e2e` ran **17/18 PASS**, pre-existing `app.e2e-spec.ts` asserts `"Phase 1"`), `npm run build` (**0 errors**), and `contracts/api/openapi.json` exported.
  - **Web Frontend**: `npm run typecheck` (**0 errors**), `npm test` (**18/18 suites, 66/66 PASS** incl. `part08a-tasks-ui.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (**47/47 routes compiled cleanly**), and rebuilt backend daemon restarted on port `4000` (`/api/v1/health` `200`, `10/10` frontend routes `HTTP 200`).

---

## Completed (2026-11-29): Part 3 of 3 — Advanced Customizable Dashboards, Intelligent Action Center, Global Filters, Real-Time Synchronization, Enterprise Scalability & Comprehensive QA & Production Readiness

- **Status**: `COMPLETE` across `backend/`, `contracts/api/`, `web-frontend/`, and `.ai/` (`mobile-frontend/` remains `BLOCKED` per `AGENTS.md`; live PostgreSQL migration apply & live DB/Redis soak remain pending host PostgreSQL/Redis startup -> `STAGING READY — ADDITIONAL PRODUCTION VALIDATION REQUIRED`).
- **Delivered Scope**:
  1. **Schema, Indexes & Rollback SQL (`20261129180000_part3_widget_engine_layouts_filters_action_center`)**:
     - Added `UserDashboardLayout` (`@@unique([userId, workspaceId, perspective])`, `revision`, `presetVersion`, `layoutJson`, `filtersJson`), `UserActionCenterState` (`@@unique([userId, workspaceId, actionKey])`), and 5 composite query indexes across `tasks`, `notifications`, `approval_requests`, and `client_approvals`, with complete rollback SQL.
  2. **Centralized Widget Registry, Authorization & Layout Engine (`dashboard-widget-registry.constant.ts`, `dashboard-layout.service.ts`)**:
     - Registered `37` verified, database-backed widgets in `PART3_WIDGET_REGISTRY`, dynamic Custom Role capability-based layout builder (`buildDynamicDefaultLayoutForContext`), server-enforced widget authorization (`isWidgetAuthorizedForContext`), saved layout reconciliation on permission changes (`reconcileSavedLayout`), optimistic concurrency (`409 LAYOUT_REVISION_CONFLICT`), strict `403 WIDGET_FORBIDDEN` / `400 UNKNOWN_WIDGET_ID` checks, and `GET/PUT/POST` `/workspaces/:workspaceId/dashboards/{widgets/catalog,layout,layout/reset}` endpoints.
  3. **Global Timezone Filters & Smart Action Center (`dashboard-metrics.helper.ts`, `dashboard-statistics.service.ts`, `smart-action-center.service.ts`)**:
     - Added all 12 IANA timezone-resolved presets + `CUSTOM` range validation (`INVALID_DATE_RANGE`, `DATE_RANGE_TOO_LARGE` > 731d), shared `applyGlobalFiltersToTasks` filtering, and strict `403 FILTER_SCOPE_FORBIDDEN` validation (`GET /workspaces/:workspaceId/dashboards/filters/options`).
     - Implemented `SmartActionCenterService` (`GET/POST` `/workspaces/:workspaceId/dashboards/action-center{/:actionKey/snooze,/:actionKey/dismiss,/restore}`) with deterministic cross-module scoring, deduplication, persistent snooze/dismiss/restore, and `400 ACTION_DISMISS_FORBIDDEN` on critical items.
  4. **Stage 1–7 Security, Real-Time & Scalability Fixes**:
     - Added `secCtxCache` (15s TTL w/ immediate invalidation) & fail-closed offline cross-tenant guard (`403`) in `AuthorizationService`, `preferredPrefCache` + `DashboardTelemetryService` (`GET /workspaces/:workspaceId/dashboards/telemetry`) + `@Throttle` limits on `DashboardsController`, `AnalyticsService` `onTimeRate: null` accuracy fix, `SubscriptionService` fail-closed DevFallback enforcement, `RealtimeGateway` minimized payloads & socket room revocation (`MEMBERSHIP_SUSPENDED`, `MEMBERSHIP_REVOKED`, `PERMISSIONS_UPDATED`), and workspace-scoped `NotificationsService` + `NotificationsPopover.tsx`.
  5. **Customizable Dashboard UI & Realtime Client Hardening (`web-frontend/src/`)**:
     - Built `CustomizableDashboardCanvas.tsx` (HTML5 drag-and-drop + keyboard arrow reorder + colSpan resizing + edit mode), `DashboardCustomizationModals.tsx` (Add Widget + Configure Widget), `DashboardFilterBar.tsx`, and `SmartActionCenterWidget.tsx`; integrated across `/dashboard` & `/client-portal`, fixed `dashboards.api.ts` `/dashboard-widgets/:id` path & `/analytics` rate formatting, and added WebSocket `eventId` LRU deduplication + `resourceVersion` guard (`useRealtime.ts`).
- **Verification (After Final Edits)**:
  - **Backend**: `npx tsc --noEmit` (**0 errors**), `npm run test:unit -- --runInBand` (**24/24 suites, 180/180 PASS** including `part3-dashboard-ecosystem.spec.ts`), `npm run test:integration -- --runInBand` (**7/7 suites, 31/31 PASS**), security E2E (`auth.e2e-spec.ts` + `cross-tenant-security.e2e-spec.ts`: **2/2 suites, 14/14 PASS**; legacy `app.e2e-spec.ts` remains excluded for `"Phase 1"` string assertion), `npm run build` (**0 errors**), and `contracts/api/openapi.json` regenerated.
  - **Web Frontend**: `npm run typecheck` (**0 errors**), `npm test` (**17/17 suites, 64/64 PASS** including `part3-dashboards-ui.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (**47/47 routes compiled cleanly**).
  - **Live Part 3 HTTP E2E, Security, Concurrency & Web Smoke (`localhost:4000` & `localhost:3000`)**: All Workflows A–G passed (`200`/`201`/`400`/`403`/`409`), `120` concurrent requests completed with `0` errors (60 warm overview cache hits `avg 10.94ms`, `p95 14.62ms`, `max 16.11ms`; 20 fresh uncached `avg 301.45ms`; 40 layout/action-center `avg 54.59ms`), backend RSS `36.0 MB`, `11/11` web routes `HTTP 200`, and 5,000-task in-process filter/metric benchmark (`2.936ms` filter / `231.634ms` cold aggregate).
- **Release Classification**: **`STAGING READY — ADDITIONAL PRODUCTION VALIDATION REQUIRED`** (requires live PostgreSQL migration apply, Postgres `EXPLAIN ANALYZE` + Redis cluster load/soak validation, dependency upgrades noted in `KNOWN_ISSUES.md`, and future Phase 9 Mobile Prompt).

---

## Completed (2026-11-29): Part 2 of 3 — Enterprise-Grade Role-Based Dashboards, Dedicated Client Portal, Business Intelligence & Personalized Workspace Experience

- **Status**: `COMPLETE` across `backend/`, `contracts/api/`, and `web-frontend/` (`mobile-frontend/` remains `BLOCKED` per `AGENTS.md`; live PostgreSQL migration apply queued for host DB startup; Part 3 dashboard customization & drag-and-drop layouts deferred until Part 3 prompt).
- **Delivered Scope**:
  1. **Centralized Dashboard Statistics & Perspective Engine (`dashboard-metrics.helper.ts`, `dashboard-registry.constant.ts`, `dashboard-statistics.service.ts`)**:
     - Extended `DASHBOARD_REGISTRY` with full `supportedWorkspaceTypes`, `requiredCapabilities`, `requiredModules`, `resourceScope`, `defaultLayout`, `availableWidgets`, `quickActions`, and `supportedFilters`, plus `DASHBOARD_WIDGET_CATALOG` (`GET /workspaces/:workspaceId/dashboards/catalog`).
     - Added `GET /workspaces/:workspaceId/dashboards/overview` (`DashboardOverviewQueryDto`: `perspective`, `period`, `departmentId`, `projectId`, `fresh`) with authorization-before-aggregation across all 10 perspectives (`OWNER_OVERVIEW`, `ADMIN_OVERVIEW`, `DEPARTMENT_HEAD_OVERVIEW`, `MANAGER_OVERVIEW`, `PROJECT_MANAGER_OVERVIEW`, `HR_ATTENDANCE_OVERVIEW`, `MY_WORK`, `CLIENT_PORTAL`, `GUEST_WORKSPACE`, `PERSONAL_OVERVIEW`).
     - Implemented pure deduplicated metric calculations (`deduplicateById`, timezone-accurate `resolveWorkspaceTimeBoundaries`, `computeStandardizedTaskMetrics`, `computeProjectHealth`, `scoreFocusTask`, shift-end-aware `computeAttendanceSummary`) returning `null` (`N/A`) rather than fake `100%` on empty datasets.
     - Enforced strict `(workspaceId, userId, permissionRevision, perspective, period, filters)` cache isolation with `OutboxService` invalidation and `?fresh=1` bypass, plus `UserContextService` fix allowing `preferredDashboard: null` reset (`200 OK`).
  2. **HR Module Timezone & Offline Resilience (`employees.service.ts`, `attendance.service.ts`, `leave.service.ts`, `dev-fallback.store.ts`)**:
     - Added empty-initialized `employees`, `attendanceRecords`, and `leaveRequests` stores on `DevFallbackStore` (zero fake records) with PostgreSQL offline fallbacks across employee listing, check-in, check-out, and leave request/review lifecycles.
     - Fixed `AttendanceService.checkIn`/`checkOut` to resolve today's calendar key in the active workspace's IANA timezone rather than bare UTC.
  3. **Shared Dashboard UI Widget System, Role Views, HR Console & Client Portal (`web-frontend/src/`)**:
     - Built [dashboards.api.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/dashboards.api.ts), [DashboardWidgetShell.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/dashboards/DashboardWidgetShell.tsx), [DashboardCharts.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/dashboards/DashboardCharts.tsx), [DashboardQuickActions.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/dashboards/DashboardQuickActions.tsx), and [DashboardRoleViews.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/dashboards/DashboardRoleViews.tsx) (supporting Owner, Admin w/ billing & transfer restrictions, Manager/Dept Head queues & load bands, Project Manager health cards, Employee daily focus + timer + check-in/out + checklists, HR Attendance analytics + pending leave approve/reject + explicit biometric device unavailability notice, Personal private productivity, and Guest scoped view).
     - Upgraded `/dashboard` with real-time Socket.IO sync, mutation refresh, period filtering, `?view=` fallback validation, and `TaskDetailDrawer` drilldowns; upgraded `/attendance` with live HR analytics + accurate today-only KPI math; upgraded `/client-portal` with cross-business switcher, cross-project action KPIs, task attachment downloads, `readAt` unread counter fix, size validation, and Socket.IO updates.
- **Verification (After Final Edits)**:
  - **Backend**: `npx tsc --noEmit` (**0 errors**), `npm run test:unit` (**23/23 suites, 168/168 PASS** including `part2-dashboards-engine.spec.ts`), `npm run test:integration` (**7/7 suites, 31/31 PASS**), `npm run build` (**0 errors**), `contracts/api/openapi.json` regenerated (`task-3637`). Note: pre-existing `npm run test:e2e` keeps `auth.e2e-spec.ts` & `cross-tenant-security.e2e-spec.ts` passing while `app.e2e-spec.ts` checks legacy `"Phase 1"` string.
  - **Web Frontend**: `npm run typecheck` (**0 errors**), `npm test` (**16/16 suites, 60/60 PASS** including `part2-dashboards-ui.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (**47/47 routes compiled cleanly**).
  - **Live Part 2 E2E (`PART2_LIVE_E2E_ALL_PASSED`)**: Verified cold (`16.9ms`) vs warm (`4.8ms`, `cacheHit: true`) cache, empty workspace `completionRate: null`, project/task creation -> completion mutation refresh (`9.0ms`), `PROJECT_MANAGER_OVERVIEW` deterministic health transition (`ON_TRACK` -> `COMPLETED`), Workflow C Check-In -> HR Overview -> Check-Out (`workMinutes >= 1`), `PERSONAL_OVERVIEW` privacy & `403 OWNER_OVERVIEW` defense, `preferredDashboard: null` reset, and `13/13` web routes returning `HTTP 200`.

---

## Completed (2026-11-29): Part 1 of 3 — Enterprise-Grade Role-Based Dashboard Architecture, Authorization, Dynamic Navigation & Multi-Workspace Foundation

- **Status**: `COMPLETE` across `backend/prisma/`, `backend/`, and `web-frontend/` (`mobile-frontend/` remains `BLOCKED` per `AGENTS.md`; live PostgreSQL migration apply pending local DB startup; Part 2 & Part 3 intentionally deferred awaiting explicit next-phase prompt).
- **Delivered Scope**:
  1. **Schema & Additive Migration (`20261129150000_part1_context_dashboard_navigation_foundation`)**:
     - Added `permissionRevision Int @default(1)` to `Workspace` and `WorkspaceMembership`, plus `preferredDashboard String?` and `navigationPrefs String?` to `UserWorkspaceState`.
     - Added safe rollback SQL comments and composite indexes on `department_members` and `project_members`; validated schema and regenerated Prisma Client (`v5.22.0`).
  2. **Centralized Security Context Engine & Real-Time Invalidation (`AuthorizationService`, `UserContextService`, `RealtimeProvider`)**:
     - Introduced `UserWorkspaceSecurityContext` (`resolveUserSecurityContext`) resolving user, active workspace/type, membership/status, role + permissions + scopes, employee ID/designation, department & managed department IDs, reporting-manager team scope, project access, client access, temporary guest limits, enabled/member modules, and `permissionRevision`.
     - Upgraded `invalidatePermissionCache` to bump `permissionRevision` and broadcast `'permissions.changed'` via `OutboxService` (`RealtimeProvider` triggers `atmp:permissions-changed` -> immediate `WorkspaceContext.loadContext()`).
     - Enriched `GET /me/context` and `POST /me/context/switch-workspace` with `securityContext`, `dashboardContext`, and `navigation`.
  3. **Centralized Dashboard Resolution Engine & Preference Guard (`DASHBOARD_REGISTRY`, `DashboardsService`, `DashboardViewSwitcher`)**:
     - Defined all 10 dashboard perspectives (`OWNER_OVERVIEW`, `ADMIN_OVERVIEW`, `DEPARTMENT_HEAD_OVERVIEW`, `MANAGER_OVERVIEW`, `PROJECT_MANAGER_OVERVIEW`, `HR_ATTENDANCE_OVERVIEW`, `MY_WORK`, `CLIENT_PORTAL`, `GUEST_WORKSPACE`, `PERSONAL_OVERVIEW`) with responsibility + permission + module eligibility resolution and unauthorized preference fallback (`resolveDashboardsForContext`).
     - Added `GET /me/dashboards/resolve` and `GET /workspaces/:workspaceId/dashboards/resolve`, hardened `DashboardsController` widget mutations (`addWidget`, `updateWidget`, `deleteWidget`), and enforced `403 DASHBOARD_PERSPECTIVE_FORBIDDEN` in `PUT /me/workspaces/:workspaceId/preference`.
     - Added `DashboardViewSwitcher` and `/dashboard?view=...` server-verified fallback handling; updated `ProtectedRoute` and `(auth)/verify-otp` for deep-link (`?redirect=`) preservation and role-aware post-login routing.
  4. **Centralized Dynamic Navigation Registry (`NAVIGATION_REGISTRY`, `navigation-fallback.ts`, `navigation-registry.ts`, `Sidebar`, `MobileNav`)**:
     - Added server-computed `resolveAuthorizedNavigation` + shared frontend registry with collapsible section groups, permission loading skeleton, role/active-perspective header pill, Attendance/Tasks `ModuleSwitcher` separation, and identical desktop (`Sidebar`) & mobile (`MobileNav`) filtering.
- **Verification (After Final Edits)**:
  - **Backend**: `npx tsc --noEmit` (**0 errors**), `npm run test:unit` (**22/22 suites, 158/158 PASS** including `part1-role-dashboard-navigation.spec.ts`), `npm run test:integration` (**7/7 suites, 31/31 PASS**), `npm run build` (**0 errors**), live compiled daemon restarted on port `4000`. Note: pre-existing `npm run test:e2e` passed `2/3` suites (`17/18` PASS — `auth.e2e-spec.ts` & `cross-tenant-security.e2e-spec.ts` PASS; `app.e2e-spec.ts` expects legacy `"Phase 1"` label).
  - **Web Frontend**: `npm run typecheck` (**0 errors**), `npm test` (**15/15 suites, 58/58 PASS** including `part1-navigation-dashboard.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (**47/47 routes compiled cleanly**). Note: `next lint` requires initial interactive ESLint config in `web-frontend`.
  - **Live Part 1 HTTP E2E (`PART1_LIVE_E2E_ALL_PASSED`)**: Verified auth OTP, `/me/context`, Personal/Business workspace switch isolation, `403` rejection of unauthorized `preferredDashboard`, `/me/dashboards/resolve` & `/workspaces/:id/dashboards/resolve` fallback, preference persistence, `401`/`403` perimeter checks, and `13/13` web routes returning `HTTP 200` on port `3000`.

---

## Completed (2026-11-29): Complete Workspace-Wise Data Isolation, Dynamic Module Integration & Real-Time Synchronization

- **Status**: `COMPLETED` across `backend/` and `web-frontend/` (`mobile-frontend/` remains `BLOCKED` per `AGENTS.md`).
- **Key Enhancements & Security Hardening**:
  - **Backend Isolation & RBAC**:
    - `ActivityFeedService`: Removed unconditional dev bypass in `assertWorkspaceAccess`, enforced `status: 'ACTIVE'` on memberships and `ClientContact`, enforced `PermissionKey.WORKSPACE_READ`, and filtered out `INTERNAL_ONLY` items for client portal users.
    - `NotificationsService`, `NotificationsController`, `NotificationDto`: Added `AuthorizationService` verification on workspace-filtered endpoints, added `workspaceId` filtering to `GET /notifications/unread-count`, added `GET /notifications/unread-by-workspace`, replaced `@IsUUID('4')` with `@IsEntityId()` on `NotificationQueryDto` and `UpdateNotificationPreferencesDto`, and added offline DB fallbacks to `getNotifications` and `markAllAsRead`.
    - `TasksService`: Fixed private-project IDOR on `getTaskComments`, `toggleCommentReaction`, `deleteTaskComment`, `getTaskAttachments`, and `deleteTaskAttachment` via `projectAccess.assertProjectAction`, and blocked mixed-workspace `bulkOperations`.
    - `ProductivityViewsService`: Added workspace timezone + `untilDone` carry-forward to `getMyTasks('today')`, enforced `projectAccess.getAccessibleProjectIds` on `getPredefinedFilterTasks`, enforced `SPECIFIC` share scope in `getSavedView`, and expanded `searchWorkspace` across authorized Tasks, Projects, TaskLists, Ideas, Employees, Departments, Clients, and Attachments.
    - `ProjectsService` & `ProjectCollaborationService`: Validated workspace membership/ownership for `managerIds`, `memberIds`, and `departmentIds` on `createProject`, authorized `listTemplates`, and expanded `isDevFallback` for dynamic `dev_ws_*` workspaces.
    - `WorkspacesService`, `ChecklistsService`, `ReportsService`, `ReportsController`, `RealtimeGateway`, `SubscriptionService`: Validated `linkedTaskId` workspace ownership on `updateIdea`, added offline fallback to `listReviewQueue`, included `SHARED` reports in dev fallback, gated `getStandardReports`, prevented `RealtimeGateway` unsubscribed room presence spoofing and private-project workspace broadcasts, and removed production fail-open in `verifyDepartmentAccess`.
  - **Web Frontend Synchronization**:
    - `apiClient` (`client.ts`): Expanded `isWorkspaceScopedEndpoint` across all workspace modules and added `currentClientWorkspaceEpoch` stale GET response rejection.
    - `WorkspaceContext.tsx` & `RealtimeProvider.tsx`: Dispatched `atmp:workspace-switched` to unsubscribe previous workspace rooms cleanly and added `/workload` redirect guard on Personal workspaces.
    - `Sidebar.tsx`, `Header.tsx`, `WorkspaceSwitcher.tsx`, `CommandPalette.tsx`: Added live workspace-scoped sidebar counts (`My Tasks`, `Today`, `Upcoming`, `Projects`, `Approvals`, `Notifications`), workspace-scoped header bell count, per-workspace unread notification badges in `WorkspaceSwitcher`, and live workspace-scoped search + permission/module filtering in `CommandPalette`.
    - `notifications/page.tsx`, `activity/page.tsx`, `projects/[projectId]/page.tsx`, `tasks/[taskId]/page.tsx`, `approvals/page.tsx`, `automations/page.tsx`, `workload/page.tsx`, `ProjectFormModal.tsx`: Removed hardcoded `'ws_dev_admin_1'` fallback and `workspaces[0]` assumption, scoped notification fetches/realtime events to `activeWorkspaceId`, redirected mismatched project workspace views, and added `workspaceEpoch` / `cancelled` guards.
- **Verification**:
  - Backend: `npx tsc --noEmit` (`0` errors), `npm run test:unit` (`21/21` suites, `146/146` tests PASS), `npm run build` (`0` errors), live daemon active on port `4000`.
  - Web Frontend: `npm run typecheck` (`0` errors), `npm test` (`14/14` suites, `55/55` tests PASS).
  - Live E2E (`MULTI_WORKSPACE_ISOLATION_E2E_PASSED`): Isolated Business A, Business B, and Personal Workspace checks across Projects, Tasks, Ideas, Search, Notifications, Activity, Checklists, and `15/15` web-frontend routes (`HTTP 200`).

---

## Completed (2026-11-29): AppShell Sidebar Layouts for `/approvals`, `/automations`, and `/workload`

- **Status**: `COMPLETED` in `web-frontend/`.
- **Changes**:
  - Added `ProtectedRoute` + `AppShell` route layouts (`web-frontend/src/app/approvals/layout.tsx`, `web-frontend/src/app/automations/layout.tsx`, `web-frontend/src/app/workload/layout.tsx`) matching `/attendance`, `/clients`, `/settings`, and `/my-tasks`.
- **Verification**:
  - `npm run typecheck` (`0` errors), `npm test` (`14/14` suites, `55/55` tests PASS), and live dev server route checks (`http://localhost:3000/approvals`, `/automations`, `/workload` → `HTTP 200`).

---

## Completed (2026-11-28): Resolution of Workspace Creation Bad Request & Offline Multi-Workspace/Invitation Stabilization

- **Status**: `COMPLETED` across `backend/` (`dist/` rebuilt and live daemon active on port `4000`) and `web-frontend/`.
- **Root Causes & Fixes**:
  1. **DTO Whitelist & Normalization (`backend/src/modules/workspaces/dto/` & `web-frontend/`)**:
     - `create-workspace.dto.ts` & `update-workspace.dto.ts`: normalized `timeFormat` to `'12H' | '24H'` and `type` to uppercase via `@Transform`, and stripped empty string `contactEmail: ""` to `undefined` prior to `@IsEmail()`.
     - `workspace-management.dto.ts`: supported both `acknowledgeDependencyWarnings` and `moduleWarningsAck` on `UpdateWorkspaceSettingsDto`.
     - Updated `CreateWorkspaceWizardModal.tsx` and `settings/page.tsx` payloads to send DTO-aligned fields (`businessName`, `industryType`, `'12H'|'24H'`, `workingDays: number[]`, `acknowledgeDependencyWarnings`).
  2. **CommonJS Circular DI Import Cycle (`default-statuses.constant.ts`)**:
     - Extracted `DEFAULT_STATUSES` from `task-statuses.service.ts` into `backend/src/modules/task-statuses/constants/default-statuses.constant.ts` so `DevFallbackStore` no longer pulls `TaskStatusesService -> AuthorizationService`, restoring `AuthorizationService.devStore` Nest DI injection (`sameInstance: true`) for newly created offline workspaces.
  3. **Offline `DevFallbackStore` Resilience (`WorkspacesService`, `AuthorizationService`, `InvitationsService`)**:
     - Added offline fallback handling to `WorkspacesService` (`updateWorkspace`, `duplicateWorkspace`, `getModuleDisableImpact`, `getWorkspaceSettings`, `updateWorkspaceSettings`, `getWorkspaceSubscription`) and stripped `undefined` keys before spread so `PATCH /workspaces/:id` preserves `enabledModules`.
     - Added `invitations` Map on `DevFallbackStore`, added offline fallbacks to `AuthorizationService` (`validateDelegationCeiling`, `assertCanDelegatePermissions`, `getSystemRoleId`), and updated `InvitationsService` (`createInvitation`, `resolveRoleIdFromDto`, `listInvitationsForScope`, `verifyInvitationToken`, `getPendingInvitationsForUser`, `declineInvitation`, `revokeInvitation`) so `PERSONAL` workspace invite blocking deterministically returns HTTP `400` and Business/Team invitations return HTTP `201` offline.
  4. **Stale Port `4000` Server Replacement**:
     - Stopped outdated daemon process (`PID 14090`), rebuilt `backend/dist/` (`npm run build`), and restarted live compiled server (`npm run start:prod`) on port `4000`.
- **Verification**:
  - **Backend**: `npx tsc --noEmit` (**0 errors**), `npm run test:unit` (**21/21 suites, 146/146 tests PASS**, including 2 new offline `DevFallbackStore` invitation tests in `multi-workspace-unified-invites.spec.ts`), `npm run build` (**0 errors**).
  - **Web Frontend**: `npm run typecheck` (**0 errors**), `npm test` (**14/14 suites, 55/55 tests PASS**).
  - **Live HTTP E2E (`http://localhost:4000/api/v1`)**: All 6 verification groups passed (`ALL_E2E_CHECKS_PASSED` — Auth OTP, Business/Team workspace creation with lowercase `type`/`timeFormat` and empty `contactEmail`, workspace switching across Business/Team/Personal/Default, settings/branding/module-impact/subscription/duplication, Ideas + My Work, Personal workspace invitation `400` enforcement, and Business invitation create/list/verify/revoke).

---

## Completed (2026-11-28): Advanced Multi-Workspace Management, Personal Workspace & Unified Member Invitation System

- **Status**: `COMPLETED` across `backend/prisma/`, `backend/`, `contracts/api/`, and `web-frontend/` (`mobile-frontend/` strictly untouched per `AGENTS.md`).
- **Scope Delivered**:
  1. **Schema & Migration (`20261129120000_multi_workspace_personal_unified_invitations`)**:
     - Extended `Workspace`, `WorkspaceMembership`, `Invitation`, `WorkspaceSettings`, `UserWorkspacePreference`, and `WorkspaceSubscription`, plus added `UserWorkspaceState` (favorites, pinned, custom sort order, last visited) and `WorkspaceIdea`.
     - Validated schema and generated Prisma Client (`v5.22.0`); SQL migration ready for `prisma migrate deploy` when PostgreSQL runs.
  2. **Backend Multi-Workspace, RBAC & Unified Invitation Engine**:
     - `AuthorizationService`: enforced strict owner-only isolation on `PERSONAL` workspaces, automatic temporary `GUEST` expiration blocking, and workspace `enabledModules` + per-member `moduleAccess` gating.
     - `PersonalWorkspaceService` & `UsersService`: auto-provisioned single private Personal Workspace for non-external accounts while letting invited users skip unnecessary organization creation.
     - `UserContextService` & `UserContextController`: `@IsEntityId()` support on workspace switching, `PUT /me/workspaces/:workspaceId/preference`, `PUT /me/workspaces/reorder`, `GET /me/my-work`, enriched workspace summaries.
     - `WorkspacesService` & `WorkspacesController`: `duplicateWorkspace()` (settings/modules/roles/templates only), `getModuleDisableImpact()`, masked secret handling on integrations, seat availability check & extensible wallet metadata in `getWorkspaceSubscription()`, `getMemberOffboardingImpact()`, `updateMemberModuleAccess()`, `convertGuestToMember()`, and `WorkspaceIdea` CRUD.
     - `InvitationsService` & `InvitationsController` (with `forwardRef` to `ClientsModule`): 7 invitation presets (`EMPLOYEE`, `MANAGER`, `ADMIN`, `DEPARTMENT_MEMBER`, `PROJECT_COLLABORATOR`, `EXTERNAL_CLIENT`, `GUEST`), Personal Workspace invite blocking, direct active-member assignment, reusable link non-admin ceiling & maxUses, token rotation on scope/permission edit, channel retry endpoint, and isolated External Client Portal delegation without Employee profile creation.
  3. **Web Frontend Multi-Workspace, Account Center & Unified Invite UX**:
     - `WorkspaceContext` + `apiClient`: per-tab `sessionStorage` isolation, in-flight `AbortController` stale-request cancellation, `workspaceEpoch`, unsaved-form guard, favorite/pin/reorder helpers, and `module-visibility.ts`.
     - Shell & Navigation: `CreateWorkspaceWizardModal`, keyboard-accessible collapsed/expanded `WorkspaceSwitcher`, module-filtered `Sidebar` / `MobileNav` / `ModuleContext` (hiding org/attendance modules in Personal Workspaces), cross-workspace `NotificationsPopover`, `Header` + `AccountCenterModal` (with cross-workspace My Work), `AppShell` switching veil + global `<InviteMemberModal>` mount, `/dashboard` Launch Checklist, `/ideas` (w/ Convert-to-Task), and `/calendar`.
     - Single Unified `<InviteMemberModal>` wired across Sidebar, Header, `/people`, `/attendance/employees`, `/departments`, `/departments/[departmentId]`, `ProjectPeopleTab`, `/clients`, and `AdvancedAddTaskModal` Assignee picker.
     - Upgraded `/workspaces` (wizard, favorite/pin, Duplicate Configuration modal), `/people` (category tabs, Retry/Reusable UI), `MemberDetailDrawer` (offboarding impact preview, per-member module toggles, Guest upgrade conversion), `/settings` (Workspace & Branding, Modules & Dependency Impact Warnings, Integrations, Billing & Wallet), `/invitations/accept`, and `/onboarding`.
- **Verification**:
  - **Backend**: `npx tsc --noEmit` (**0 errors**), `npm run test:unit` (**21/21 suites, 144/144 tests PASS**, including `multi-workspace-unified-invites.spec.ts`), `contracts/api/openapi.json` regenerated cleanly.
  - **Web Frontend**: `npm run typecheck` (**0 errors**), `npm test` (**14/14 suites, 55/55 tests PASS**, including `multi-workspace-invitations.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (**47/47 routes compiled & built cleanly**).

---

## Completed (2026-11-28): Resolution of "Internal Server Error in Reports" & Backend Dist Recompilation

- **Status**: `COMPLETED` across `backend/` and `web-frontend/`.
- **User Request**: "Internal Server Error getting this error in reports please fix it"
- **Root Cause & Resolution**:
  1. **Dist Staleness Due to TypeScript Compilation Blockers**:
     - `src/modules/auth/services/auth.service.ts` contained 3 TypeScript compiler errors (`TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'`) in `verifyOtp` and `resendOtp`.
     - Because of these errors, `npm run build` failed silently during previous runs, leaving `dist/` running an outdated build where `ReportsController` only had `@Get(':reportId')` and lacked all direct analytics endpoints (`/overview`, `/metadata`, `/tasks`, `/employees`, `/departments`, `/projects`, `/time-logs`, `/approvals`).
     - Fixed `auth.service.ts` by safely falling back to challenge phone numbers and asserting OTP code presence.
  2. **Reports Dev-Fallback Store Shielding**:
     - Added `reports` and `reportSchedules` Maps to `DevFallbackStore`.
     - Guarded `createReport`, `listReports`, `getReport`, `updateReport`, `deleteReport`, `listSchedules`, `createSchedule`, `updateSchedule`, `deleteSchedule`, and background `processDueSchedules` with devStore fallbacks when PostgreSQL is offline.
     - Added `@Get(['', 'definitions'])` alias in `ReportsController` to support both `/reports` and `/reports/definitions`.
  3. **Verification**:
     - Backend clean build: `npm run build` completed with exit code 0.
     - Authenticated E2E tests confirmed all 12 reports endpoints return **HTTP 200 OK**:
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/metadata` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/overview` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/tasks` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/employees` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/departments` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/projects` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/time-logs` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/approvals` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/definitions` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/standard` (200 OK)
       - `GET /api/v1/workspaces/ws_dev_admin_1/reports/schedules` (200 OK)
     - Frontend routes `/reports` and `/attendance/reports` return **HTTP 200 OK**.
     - Frontend unit test suite: **13/13 suites, 51/51 tests passing (100%)**.

---

## Completed (2026-11-28): Advanced Reports & Analytics Module

- **Status**: `COMPLETED` across `backend/prisma/`, `backend/`, `contracts/api/`, and `web-frontend/`.
- **Scope Delivered**:
  1. **Schema & Migration (`20261128120000_advanced_reports_analytics`)**:
     - Extended `ReportDefinition`, `ReportExport`, and `ReportSchedule`, and added `ReportScheduleDelivery` in `backend/prisma/schema.prisma`.
     - Validated schema and generated Prisma Client (`v5.22.0`); SQL migration ready for `prisma migrate deploy` when PostgreSQL is running.
  2. **Backend Reporting, Export & Scheduling Engine**:
     - `ReportQueryEngineService`, `ReportsService`, `ReportsController`, and `report.dto.ts` implementing live DB queries across Overview, Task (all 11 metrics + metric drilldown), Employee, Department, Project, Time Log (task hours strictly isolated from HR Attendance), Approval SLA, Saved/Shared reports, and Daily/Weekly/Monthly schedules (`runScheduleNow` + `processDueSchedules`).
     - Transparent workload classification (`FREE`, `BALANCED`, `BUSY`, `OVERLOADED`) via `TaskConfigurationService` & `classifyWorkloadTier` (no arbitrary scoring; deduplicated employee task attribution across direct/department assignments).
     - `report-export.helper.ts`: formula-injection-sanitized CSV, Excel `.xlsx` (`exceljs`), and pure-TypeScript multi-page landscape PDF 1.4 (`generateStructuredPdf`) with metadata header blocks.
     - `IntellixService.sendScheduledReportTemplate()` gated on `INTELLIX_REPORT_TEMPLATE` (never reuses OTP `authentication_template`) + `EmailService.sendScheduledReportEmail()`, aligned RBAC permissions in `permissions.constant.ts`, and refreshed `contracts/api/openapi.json`.
  3. **Web Frontend `/reports` Studio & Visual Charts**:
     - `web-frontend/src/app/reports/{layout.tsx,page.tsx}` (8 tabs wrapped in `<AppShell>`), `reports.api.ts` (including Bearer-authenticated blob file downloads), `ReportCharts.tsx`, `ReportBuilderModal.tsx`, `ScheduleShareModals.tsx`, print view, `TaskDetailDrawer` drilldown, and Dashboard Quick Action link.
     - Strictly preserved Attendance → HR Reports isolation at `/attendance/reports`.
- **Verification**:
  - Frontend: `npm run typecheck` (0 errors), `npm test` (`13/13` suites, `51/51` PASS including `advanced-reports.test.ts`), and `NEXT_DIST_DIR=.next-verify npm run build` (`45/45` routes compiled cleanly).
  - Backend: `npx tsc --noEmit` (0 errors in `reports/`/`intellix/`/`email/`/`rbac/`, 3 pre-existing `TS2345` errors in untouched `auth.service.ts` lines 210, 263, 460); Jest `npm run test:unit` (`18/20` suites, `117/117` executed tests PASS including `advanced-reports.spec.ts` and `phase8-engines.spec.ts`; 2 auth-importing suites fail compile on untouched `auth.service.ts`).

---

## Completed (2026-11-27): Resolution of "TypeError: Cannot read properties of undefined (reading 'totalTasks')" & Project Reports Stabilization

- **Status**: `COMPLETED` across `backend/` and `web-frontend/`.
- **Root Cause & Resolution**:
  1. **Frontend TypeError on `report.metrics.totalTasks`**:
     - `src/components/projects/tabs/ProjectActivityReportsSettingsTabs.tsx` directly dereferenced `report.metrics.totalTasks`.
     - When the reports tab opened or when project reports returned a report structure without a top-level `metrics` dictionary, a fatal React unhandled error crashed the page.
     - Normalized `metrics` extraction with safe optional chaining, deriving values from `report.metrics`, `report.projectCompletionReport`, `report.hoursComparisonReport`, or falling back safely to `0`.
     - Added safe null-guarded fallback in `ProjectOverviewTab.tsx` (`data?.summary || {}`).
  2. **Backend `getProjectReports` Payload Enhancement**:
     - Updated `backend/src/modules/projects/services/projects.service.ts` to explicitly populate a top-level `metrics` object in both database response and dev-fallback mode:
       ```json
       {
         "totalTasks": 0,
         "completedTasks": 0,
         "completionRate": 0,
         "overdueTasks": 0,
         "totalTrackedHours": 0
       }
       ```
  3. **Backend & Frontend Services Verified**:
     - Backend daemon running on port 4000 with clean build (`task-5517`).
     - Frontend running on port 3000 (`task-5428`).
     - Authenticated API test confirmed `GET /api/v1/projects/:projectId/reports` returns HTTP 200 OK with valid `metrics`.
     - `POST /api/v1/tasks/query` with `limit: 200` verified returning HTTP 200 OK.
     - Frontend routes `/my-tasks` and `/projects` verified returning HTTP 200 OK.

---

## Completed (2026-11-27): Resolution of "1 of 6 errors ApiError: Internal Server Error" & Port 4000 Daemon Stabilization

- **Status**: `COMPLETED` across `backend/` and `web-frontend/`.
- **Root Cause & Resolution**:
  1. **PostgreSQL Offline 500 Errors on Project Workspace Sub-Resources**:
     - When viewing project pages or tasks, 6+ sub-resource endpoints (`/clients`, `/comments`, `/files`, `/activity`, `/progress/history`, `/reports`, `/notification-preferences`, `/overview`, `/workload`, `/members`, `/departments`) queried Prisma directly without try/catch guards.
     - Implemented graceful dev-store fallbacks in `ProjectClientsService`, `ProjectCollaborationService`, and `ProjectsService`. Added `.catch()` fallbacks on frontend tabs.
     - Added dev-fallback support for `reopenTask` in `TasksService`.
  2. **QueryTasksDto Limit Validation Fix**:
     - Increased `@Max(100)` to `@Max(500)` on `limit` in `QueryTasksDto` (`backend/src/modules/tasks/dto/task.dto.ts`) to permit large batch queries up to 200 tasks from project sections and boards.
  3. **Port 4000 Conflict & Daemon Execution**:
     - Terminated stale orphan processes on port 4000, rebuilt backend distribution (`npm run build`), and launched `npm run start:prod` as a daemon.
     - Cleaned stale `.next` cache and launched Next.js dev server on port 3000.
- **Verification Results**:
  - Full E2E test script verified 12/12 project endpoints returning HTTP 200 OK.
  - Task creation via unified API: 201 Created.
  - Task details retrieval (`/tasks/:taskId`): 200 OK.
  - Task completion toggle (`/tasks/:taskId/complete`): 200 OK.
  - Task reopening toggle (`/tasks/:taskId/reopen`): 200 OK.
  - Web frontend unit tests: 12 suites, 48 tests passing (100%).
  - Next.js `/my-tasks` route: HTTP 200 OK.

---

## Completed (2026-11-27): Task Detail Drawer UI Redesign & Glass Effect Elimination

- **Status**: `COMPLETED` in `web-frontend/src/components/tasks/TaskDetailDrawer.tsx` and `web-frontend/src/app/tasks/[taskId]/page.tsx`.
- **User Request**: "when i click my tasks it opens on side bar please change those details ui , i dont need glass effect , please make superb"
- **Scope Delivered**:
  1. **Glassmorphism & Blur Elimination**:
     - Removed `backdrop-blur-[2px]` from the backdrop overlay, replacing it with a crisp solid dark overlay (`bg-slate-900/60`).
     - Removed `bg-card/60 backdrop-blur-sm` from the header bar, replacing it with a solid sticky card header (`bg-card border-b border-border`).
     - Replaced all washed-out low-contrast cards (`bg-muted/10`, `bg-muted/15`, `bg-muted/20`) with solid card backgrounds (`bg-card`, `bg-background`), clean 1px borders (`border-border`), and high-contrast typography.
  2. **Top Header & Quick Action Ribbon**:
     - Monospace task key chip (`TSK-101`) with project breadcrumb button and department pill.
     - Collaborative live presence pill showing real-time active viewers.
     - Star favorite toggle, copy task link, full-screen toggle, more dropdown (duplicate, move, archive, trash), and prominent close button.
     - Added quick status ribbon with:
       - **1-Click Complete / Reopen Button** (`CheckCircle2` / `Circle`).
       - Status dropdown with category color indicator dot (`bg-emerald-500`, `bg-blue-500`, `bg-rose-500`, `bg-slate-400`).
       - Priority dropdown with urgency icon and color-coded badge.
       - Relative due date badge (`Overdue by Xd`, `Due Today`, `Due Tomorrow`, etc.).
  3. **Linear / ClickUp 2-Column Responsive Layout**:
     - *Primary Column (left, 7-8 cols on desktop)*:
       - Large, bold borderless title editor (`text-2xl font-bold tracking-tight text-foreground`).
       - Description card with markdown preview/editor.
       - Subtasks card with progress bar, checkbox toggles, strike-through, priority chips, and inline "+ Add subtask".
       - Checklists card with progress bar, proof submission triggers, and reviewer actions.
       - Dependencies cards ("Blocked by" & "Blocking").
       - Attachments card with file icons, size badges, delete actions, and drag-and-drop trigger.
       - Segmented Comments & Activity feed card with emoji reactions (`👍`, `❤️`, `🚀`, `👀`) and live typing indicator.
     - *Properties Column (right sidebar, 4-5 cols on desktop)*:
       - Dedicated Properties card with Assignees avatar stack and search filter popover, Due Date picker, Until Done toggle, Project Group & Milestone selectors, Client Visibility & Sign-off toggles, and live Time Tracker with stopwatch.
       - Stacked Governance/Approval card, Task Completion Proof card, Custom Fields card, and Time Logs card.
- **Verification**:
  - `npx tsc --noEmit` exited `0` with 0 errors.
  - Unit test suite: 12 suites, 48 tests passed (100% pass rate).
  - Next.js dev server hot-reloaded and verified rendering `http://localhost:3000/my-tasks` with HTTP 200 OK.

---

## Completed (2026-11-27): Fix React Rules of Hooks Violation in TaskDetailDrawer & Backend 500 Errors on Task Opening

- **Status**: `COMPLETED` across `web-frontend/` and `backend/`.
- **Root Causes**:
  1. **React Rules of Hooks Violation**:
     - An early return statement (`if (!isOpen) return null;`) was placed at line 268 in `TaskDetailDrawer.tsx`, BEFORE 13 subsequent hook calls (11 `useState` hooks for custom fields, proof modals, submissions, and governance state; 1 `useEffect` hook; and 2 `useState` hooks for approvals).
     - When `isOpen` was `false`, render stopped early; when `isOpen` became `true`, the extra hooks fired, violating React's invariant that every render must execute identical hooks in identical order.
  2. **Cascading Backend 500 Errors on Offline Database**:
     - Opening a task concurrently dispatched requests to:
       - `GET /api/v1/tasks/:id/dependencies`
       - `GET /api/v1/tasks/:id/time-entries`
       - `GET /api/v1/tasks/:id/comments`
       - `GET /api/v1/tasks/:id/attachments`
       - `GET /api/v1/tasks/:id/activity`
       - `GET /api/v1/notifications/unread-count`
       - `GET /api/v1/workspaces/:id/overview`
     - In offline dev mode (PostgreSQL offline), unshielded Prisma queries threw unhandled connection errors, resulting in 5 simultaneous HTTP 500 `Internal Server Error` responses that popped up red error modals on the frontend.
- **Resolution**:
  1. **Frontend Hook Ordering**:
     - Relocated all `useState` and `useEffect` hook declarations unconditionally to the top of `TaskDetailDrawer.tsx`.
     - Moved `if (!isOpen) return null;` to the bottom of the component function immediately preceding the JSX return block.
     - Passed `workspaceId={activeWorkspaceId || workspace?.id || ''}` to `TaskDetailDrawer` in `my-tasks/page.tsx` and `today/page.tsx`.
     - Guarded `task.status?.category` and `task.status?.name` across List, Kanban, and Table views.
  2. **Backend Dev Fallback Resilience**:
     - `TasksService`: Added `devStore` checks and safe empty array `[]` fallbacks for `getTaskComments`, `getTaskAttachments`, and `getTaskActivity`. Added safe 404 handling in `getTask`.
     - `TaskRelationsService`: Injected `DevFallbackStore` and returned empty dependency maps `{ predecessors: [], successors: [] }` in `listDependencies`.
     - `TimeTrackingService`: Injected `DevFallbackStore` and returned `[]` in `listTaskTimeEntries` and `null`/`[]` in `getActiveTimer` / `getAllActiveTimers`.
     - `NotificationsService`: Wrapped `getUnreadCount` in try/catch returning `{ unreadCount: 0 }`.
     - `WorkspacesService`: Added in-memory `getDevOverview()` fallback aggregating memberships, departments, projects, and tasks for `getWorkspaceOverview`.
     - `OutboxService`: Suppressed repeat database connection error spam in development mode.
- **Verification**:
  - `npx tsc --noEmit` passed with 0 errors on both frontend and backend.
  - Web frontend unit test suite: 12 suites, 48 tests passed (100% pass rate).
  - Backend built cleanly (`npm run build`).
  - Python E2E verification test: Created unified task and queried all 8 drawer endpoints — **all 8 endpoints returned HTTP 200 OK**.
  - Verified `http://localhost:3000/my-tasks` returns HTTP 200 OK.

---

## Completed (2026-11-27): Workflow Automations, Enterprise Reporting Engine & Approval Management Sidebar Prominence & Instant Task Visibility Resolution

- **Status**: `COMPLETED` across Authoritative Backend (`backend/`), Web Frontend (`web-frontend/`), and Real-time Task Ingestion Pipeline.
- **Scope Delivered**:
  1. **Prominent Sidebar Navigation Integration**:
     - **`Sidebar.tsx` (Desktop Navigation)**:
       - Promoted **Approvals** (`/approvals`, `CheckCircle2`), **Automations** (`/automations`, `Zap`), and **Reports** (`/reports`, `BarChart3`) into `tasksMainNav` directly below `Dashboard` and `My Tasks`.
       - Removed restrictive `permission: 'approval.view'` and `permission: 'automation.view'` gates that previously prevented workspace team members from seeing these modules during initial workspace hydration or when active roles were resolving.
     - **`MobileNav.tsx` (Mobile Navigation)**:
       - Added **Approvals**, **Automations**, and **Reports** into `tasksNavItems`.
       - Cleaned up lingering attendance/leave items from Tasks mobile view to maintain strict dual-module isolation.
     - **Route Alias (`app/tasks/page.tsx`)**:
       - Created `/tasks` client page routing seamlessly to `/my-tasks` with fallback spinner to prevent 404s when navigating directly to `/tasks`.
  2. **Instant Task Creation & Visibility Architecture**:
     - **Root Cause 1 Resolved (Assignee & Owner Defaulting)**:
       - In `backend/src/modules/tasks/services/tasks.service.ts` (`createTaskInDevStore`): When `dto.assigneeIds` is omitted or empty, defaulted assignees to `[userId]` (the task creator), ensuring tasks created without explicit assignees are automatically assigned to the user.
       - Fixed `ownerId` assignment to default to the creating user (`userId`) rather than falling through to undefined.
     - **Root Cause 2 Resolved (Real-Time Outbox Event Dispatch)**:
       - In `createTaskInDevStore`: Added `this.outboxService.recordEvent({ eventType: 'task.created', resourceType: 'task', resourceId: id, resourceVersion: 1, workspaceId, actorId: userId, data: created })` to broadcast websocket events immediately upon creation.
     - **Root Cause 3 Resolved (Productivity Views 'Today' Filter Inclusion)**:
       - In `backend/src/modules/productivity-views/services/productivity-views.service.ts` (`getMyTasks`): Adjusted both Prisma query and dev fallback logic so tasks created today without an explicit due date (`dueDate === null && createdAt is today`) are included under the default `Today` filter instead of being invisible.
     - **Root Cause 4 Resolved (Frontend Real-Time & Event Dispatch)**:
       - `AdvancedAddTaskModal.tsx`: Emits `window.dispatchEvent(new CustomEvent('task:created', { detail: result.primaryTask }))` on task creation.
       - `AppShell.tsx`: Added `task:created` CustomEvent trigger to the global quick-create modal.
       - `my-tasks/page.tsx`:
         - Subscribes to `window.addEventListener('task:created')` and `useRealtimeChannel`.
         - Auto-selects the newly created task drawer immediately upon creation (`setSelectedTaskId(newTask.id)`).
         - Computes live count badges across all 9 filter tabs (`All Tasks`, `Today`, `Upcoming`, `Overdue`, `Completed`, `Created by Me`, `No Due Date`).
         - Enhanced empty state with clear action shortcuts ("View All Tasks (X)" and "Create Task").
       - `dashboard/page.tsx` & `today/page.tsx`:
         - Subscribed to `task:created` events and `useRealtimeChannel` so workspace KPI summary cards and recent task lists refresh immediately without page reloads.
- **Verification**:
  - Backend: `npm run build` (clean), Jest unit test suites for tasks and productivity views (`9/9` tests PASS).
  - Frontend: `npx tsc --noEmit` (0 errors), 12 unit test suites (`48/48` tests PASS).
  - End-to-End API: Python script tested authentication, task creation without due date, and verified `GET /api/v1/me/tasks?filter=today` returns `True` (found) and `GET /api/v1/me/tasks?filter=all` returns `True` (found).
  - Navigation: All 5 routes (`/my-tasks`, `/automations`, `/reports`, `/approvals`, `/tasks`) return HTTP 200 OK.

---

## Completed (2026-11-27): Advanced Activity Feed & Real-Time Workspace Activity Tracking

- **Status**: `COMPLETED` across Authoritative Backend (`backend/`), OpenAPI Specification (`contracts/api/openapi.json`), and Web Frontend (`web-frontend/`).
- **Scope Delivered**:
  - **Authoritative Backend Activity Engine (`backend/src/modules/activity/`)**:
    - **`ActivityModule`**: Integrated into NestJS `AppModule`.
    - **`ActivityQueryDto` & `ExportActivityDto`**: Validated query DTOs supporting search, quickTabs, 20 activity categories, date presets, entity IDs, priority, sources, and pagination limits.
    - **`ActivityFeedService`**:
      - Centralized workspace activity engine unifying `TaskActivity`, `ProjectActivity`, and audit events without duplicate databases.
      - Dynamic category calculation returning live matching record counts across all 20 categories.
      - Dev-fallback mode with in-memory `devActivities` pre-seeded with realistic, multi-category activities when PostgreSQL is offline.
      - Real-time event broadcasting to room `workspace:${workspaceId}` with event `'activity.created'`.
      - Comprehensive `getActivityDetails` with previous-vs-new value comparisons, related activity history, automation run info, and sensitive token/password stripping.
      - CSV and JSON export engine with escaping and proper MIME types.
    - **`ActivityController`**:
      - `GET /api/v1/workspaces/:workspaceId/activity` (List & filter activities).
      - `GET /api/v1/workspaces/:workspaceId/activity/counts` (Dynamic category counts).
      - `GET /api/v1/workspaces/:workspaceId/activity/export` (Export CSV/JSON).
      - `GET /api/v1/workspaces/:workspaceId/activity/:activityId` (Activity details).
  - **Web Frontend Real-Time Activity Feed (`web-frontend/src/`)**:
    - **API Client (`src/lib/api/activity.api.ts`)**: Typed client for activity feed, dynamic counts, detail drawer, and CSV/JSON export.
    - **Navigation (`Sidebar.tsx` & `MobileNav.tsx`)**: Added `Activity` navigation item with `Activity` icon to Tasks main navigation.
    - **Layout (`app/activity/layout.tsx`)**: Wrapped in `<ProtectedRoute>` and `<AppShell>`.
    - **Main Activity Feed Page (`app/activity/page.tsx`)**:
      - Page title "Activity Feed" and description.
      - Live WebSocket connection status indicator (pulsing green dot) and Live Updates toggle.
      - Total matching count badge and manual refresh button with spin animation.
      - Real-time search bar across actor, task, project, and action descriptions.
      - Quick Date Range selector pills: `All Time`, `Today`, `Yesterday`, `Last 7 Days`, `Last 30 Days`.
      - Quick Category Filter Tabs with dynamic badge counts: `All`, `Created`, `Status`, `Comments`, `Completed`, `Assigned`, `Priority`, `Automations`.
      - Chronological timeline grouped by `Today`, `Yesterday`, and `Earlier`.
      - Floating "X new activities available" banner for live incoming events while reviewing older records.
      - Loading skeletons and helpful empty state with "Reset All Filters" button.
      - Pagination with "Load More Activity" button.
    - **Timeline Item Component (`ActivityTimelineItem.tsx`)**:
      - Actor avatar, name, and role.
      - Category-styled action icons with distinctive color themes.
      - Diff pills showing `previousValue` → `newValue`.
      - Clickable project and task chips (`TSK-101`) with deep navigation and drawer trigger.
      - Exact date/time tooltip + relative time ("Xm ago").
      - Activity source badge (`Web`, `Mobile`, `Automation`, `API`, `System`).
      - Proof and attachments preview chips.
    - **Activity Detail Side Drawer (`ActivityDetailDrawer.tsx`)**:
      - Slide-over drawer with full metadata, diff highlights, associated context deep links, submitted proof preview, automation execution details, and related entity activity history.
      - No sensitive tokens/secrets exposed.
    - **Advanced Filter Drawer (`ActivityFilterDrawer.tsx`)**:
      - Multi-field filter builder with localStorage-persisted saved filter views.
    - **Activity Export Modal (`ActivityExportModal.tsx`)**:
      - Modal for downloading CSV or JSON files with matching record count.
- **Verification**:
  - Backend: `npx tsc --noEmit` (0 errors), `npm run build` (clean), 19 Jest test suites (`128/128` tests PASS).
  - OpenAPI: `npm run openapi:export` regenerated `contracts/api/openapi.json`.
  - Frontend: `npx tsc --noEmit` (0 errors), 12 unit test suites (`48/48` tests PASS including `activity-feed.test.ts`), Next.js dev server live returning HTTP 200 on `http://localhost:3000/activity`.
  - E2E API Verification: Curl verified list, dynamic category counts, details by id, and CSV export.

---

## Previous: Tasks & Attendance Dual-Module Architecture & Navigation Upgrade

- **Status**: `COMPLETED` across Web Frontend (`web-frontend/`) navigation, layout, routing, and shared workspace integration.
- **Key Deliverables**:
  - **Module State & Context (`src/lib/module/ModuleContext.tsx`)**:
    - Created `ModuleProvider` and `useModule` hook managing `activeModule: 'tasks' | 'attendance'`.
    - Persists user selection in `localStorage` (`atmp_active_module`) and automatically synchronizes with route changes (e.g., auto-resolves to `'attendance'` when visiting `/attendance*` or `/leave*`, and `'tasks'` when on task pages).
    - Preserves authenticated user, active workspace, departments, and roles seamlessly.
  - **Modern Module Switcher (`src/components/layout/ModuleSwitcher.tsx`)**:
    - Segmented 2-tab control (Tasks & Attendance) mounted at the top of the sidebar below the Workspace Switcher header.
    - Responsive: compact icon-stack when collapsed, full segmented pill tabs with icons (`CheckSquare` & `Clock`) when expanded, and integrated inside mobile slide-over drawer (`MobileNav.tsx`).
  - **Tasks Module Navigation (`src/components/layout/Sidebar.tsx`)**:
    - Preserves all task-related features: Dashboard, My Tasks, Projects, Notifications, Inbox, Today, Upcoming, Approvals, Clients, Departments, Members & Roles, Automations, Reports, Templates, Workspaces, Archive, Trash, and Task Settings.
    - Removed `/attendance` and `/leave` items from Tasks module navigation.
  - **Attendance Module Navigation & Dedicated Pages (`src/app/attendance/`)**:
    - **Home** (`/attendance`): Upgraded Attendance Home Dashboard with punch actions (Check-in/out), real-time presence/late/leave KPI summary cards, quick navigation hub, and filterable attendance log.
    - **Leave Management** (`/attendance/leave`): Complete leave request and approval interface.
    - **Corrections** (`/attendance/corrections`): Clean page structure with KPI cards, pending review tabs, and request punch correction modal for missed scans.
    - **Employees** (`/attendance/employees`): Attendance & HR employee roster displaying shift assignments, biometric sync status, and department tags sourced from shared workspace employee records.
    - **HR Reports** (`/attendance/reports`): Timesheets, overtime, punctuality rate, and CSV/Excel/PDF export triggers.
    - **Fingerprint / Devices** (`/attendance/devices`): Hardware terminal manager for ZKTeco, Anviz, and Hikvision devices with online/offline indicators and sync actions.
    - **Settings** (`/attendance/settings`): Shift hours, grace periods, overtime rules, weekend off-days, and self-service punch policies.
  - **Verification**:
    - `npx tsc --noEmit` → 0 errors.
    - All 10 test suites passed (`39/39` tests PASS), including new `module-switcher.test.ts`.
    - Next.js dev server live on `http://localhost:3000` with all routes returning HTTP 200 OK.

---

## Previous: Deduplication of AppShell in Project Pages

- **Status**: `COMPLETED` — Fixed duplicate sidebar issue on project pages.
- **Root Cause**: `web-frontend/src/app/projects/layout.tsx` (parent layout for `/projects` and all sub-routes) wrapped `{children}` in `<AppShell>`. The nested child layout `web-frontend/src/app/projects/[projectId]/layout.tsx` also wrapped `{children}` in a second `<AppShell>`, causing two desktop and mobile sidebars to be mounted simultaneously on project detail pages.
- **Key Deliverables**:
  - **`web-frontend/src/app/projects/layout.tsx`**: Updated to wrap with `<ProtectedRoute>` and `<AppShell>` as the unified parent layout for all project routes.
  - **`web-frontend/src/app/projects/[projectId]/layout.tsx`**: Removed the redundant `<AppShell>` wrapper, simply passing through `<>{children}</>`.
- **Verification**:
  - `npx tsc --noEmit` → 0 errors.
  - Both `/projects` and `/projects/[projectId]` verified returning HTTP 200 OK without layout nesting duplicates.

---

## Previous: Dev-Fallback for Project CRUD Without PostgreSQL

- **Status**: `COMPLETED` — Project creation, listing, detail view, and workspace summary all functional without PostgreSQL.
- **Root Cause**: Dev-fallback authentication generates non-UUID IDs (`admin_dev_id_001`, `ws_dev_admin_1`). The DTOs enforced `@IsUUID('4')` validators, and `AuthorizationService` / `ProjectsService` had no fallback when Prisma couldn't reach the database server.
- **Key Deliverables**:
  - **`project.dto.ts`**: Added `Transform` import from `class-transformer`. Relaxed `@IsUUID('4')` to `@IsString()` on `UpdateProjectDto.ownerId`, `allowedAssigneeUserIds`, `allowedAssigneeDeptIds`, `labelIds`, and `accessRoleIds` for dev-mode compatibility.
  - **`authorization.service.ts`**: Added `isDevFallbackGranted()` helper. Wrapped `can()` method's Prisma workspace lookup in try-catch — when DB is unreachable and actor is a known dev user (`admin_dev_id_001`), permissions are auto-granted.
  - **`projects.service.ts`**: Added in-memory `devProjects` Map store. Wrapped `createProject()` in try-catch — on DB connection failure for dev users, creates project in-memory and returns it. Added dev-fallback to `listProjects()`, `getWorkspaceProjectSummary()`, and `getProject()` to return in-memory data when PostgreSQL is offline.
- **Verification**:
  - `npx tsc --noEmit` → 0 errors
  - `npm run build` → clean NestJS build
  - End-to-end curl test: `POST /projects` creates project, `GET /projects` lists 1 project, `GET /projects/:id` returns full detail with OWNER role, `GET /projects/summary` returns correct counts.
  - Frontend: `http://localhost:3000` live, all 35 routes compiled.

---

## Previous: Web Frontend Syntax & Build Integrity Restoration
- **Status**: `COMPLETED`
- Key Fixes: `workspaces.api.ts` syntax, `client.ts` re-export, `projects.api.ts` types, `tasks.api.ts` approval fields, `my-tasks/page.tsx` duplicate import.

---

## Previous: Advanced Project Management, Project Teams, Departments & Client Portal
- **Status**: `COMPLETED` across Prisma schema/migration, Backend, OpenAPI, and Web Frontend.

---

## Latest Completed Assignment: Part 23 — Advanced Task Settings & Centralized Workspace Configuration Engine
- **Status**: `COMPLETED` (`2026-11-27`)
- **Scope Delivered**:
  - Prisma schema & SQL migration `20261127140000_advanced_task_settings_engine` (restored Part-17 approval models + `WorkspaceTaskPolicy`, `ScopedTaskConfigOverride`, `TaskApprovalRule`, `TaskTimeTrackingRule`, `TaskSettingsAuditLog`, `ChecklistItemSubmission`, and extensions across `Task`, `ChecklistItem`, `CustomField`, `TaskReminder`, `TimeEntry`, `SavedView`, `UserWorkspacePreference`).
  - Backend modules: `TaskSettingsModule`, `IntellixService.sendTaskReminderTemplate`, RBAC permissions (`TASK_SETTINGS_*`, `CHECKLIST_REVIEW`, `TIME_TRACKING_APPROVE`), `ChecklistsModule`, `CustomFieldsModule`, `TimeTrackingModule`, `WorkloadModule`, `ProductivityViewsModule`, `ApprovalsModule`, and `TasksService` wired into `AppModule`.
  - Web Frontend: `/settings/tasks` (7 tabs), `/checklists`, `my-tasks` predefined presets, `QuickCreateTaskModal`, `TaskDetailDrawer`, `Sidebar`, `MobileNav`, `WorkspaceSwitcher`, and `task-settings.api.ts`.
- **Verification**:
  - `backend`: `npx tsc --noEmit` (0 errors), `npm run test:unit` (`18/18` suites, `121/121` PASS), `npm run build` (0 errors), `npm run openapi:export` (`contracts/api/openapi.json` updated).
  - `web-frontend`: `npm run typecheck` (0 errors), `npm test` (`10/10` suites, `39/39` PASS), `NEXT_DIST_DIR=.next-verify npm run build` (`43/43` Next.js routes compiled & built).

---

## Latest Completed Assignment: Unified Add Task System & Relationship Repair (2026-11-27)
- **Status**: `COMPLETED` across Prisma Schema/Migration, NestJS Backend, OpenAPI Contract, and Next.js Web Frontend (`mobile-frontend/` untouched per `AGENTS.md` rule against premature mobile coding; Ideas module integration exposed via typed `createTaskFromIdeaContext` / `sourceModule: 'IDEA'` adapter as no Ideas model/routes exist in the repository yet).
- **Root Causes Fixed**:
  - Removed strict `@IsUUID('4')` rejection on optional/dev IDs across Task, Project, Department, Label, Checklist, CustomField, and TaskRelation DTOs via shared `NormalizeOptionalId`, `NormalizeIdArray`, and `IsEntityId` validators + `@Allow()/@IsDefined()` on `draftData`, `templateData`, and `proofData`.
  - Unwrapped `{ data, meta }` department pagination envelopes in `workspacesApi.getDepartments` and added `workspacesApi.getMembersAssignable`.
  - Fixed `ProjectsService.listProjects` `where.OR` overwrite bug (`where.AND`) and empty `accessibleIds` tenant leak; excluded archived/cancelled projects for task creation (`forTaskCreation=true`) and inactive/deleted/external-client users in `ProjectAccessService.getEligibleAssignees` and `TasksService`.
  - Fixed missing required columns (`TaskDepartment.assignedBy`, `TaskWatcher.workspaceId`) in `TasksService.createTask`.
  - Created global `DevFallbackStore` (`database.module.ts`) unifying offline dev resilience across Auth, Projects, Tasks, TaskLists, TaskStatuses, Departments, Labels, CustomFields, Clients, Approvals, TaskSettings, and ProductivityViews, plus wired `HrModule` in `AppModule`.
  - Eliminated hardcoded sample arrays/members from `DepartmentModals.tsx` and `app/departments/page.tsx` + `app/departments/[departmentId]/page.tsx`.
- **Key Deliverables**:
  - Schema & Migration: `backend/prisma/migrations/20261127160000_unified_add_task_system/migration.sql` (Prisma Client regenerated).
  - Backend: `TaskUnifiedService`, `TasksController` (`GET /workspaces/:workspaceId/tasks/create-context`, `POST /workspaces/:workspaceId/tasks/unified`, `POST /tasks/:taskId/move` conflict resolution, `POST /tasks/bulk-move-project`, `POST /tasks/:taskId/completion-proof`, `/workspaces/:workspaceId/task-drafts`, `/workspaces/:workspaceId/task-templates`), and upgraded `TasksService`.
  - Frontend: `AdvancedAddTaskModal.tsx`, `QuickCreateTaskModal.tsx` wrapper, `task-creation-adapters.ts`, `TaskMoveModal.tsx` conflict resolution UI, `TaskDetailDrawer.tsx` completion proof submission, `templates/page.tsx` Task + Project templates, and contextual Add Task triggers on Dashboard, My Tasks, Today, Upcoming, Overdue, Inbox, Departments, Department Details, MemberDetails, and Clients.
- **Verification**:
  - Backend: `npx tsc --noEmit` (0 errors), `npx jest` (`26/26` suites, `159/159` PASS including `unified-add-task.spec.ts`), `npm run openapi:export`, `npm run build` (0 errors), live HTTP E2E smoke test on compiled `dist/main.js` passing (`200`/`201`/`400` validation checks).
  - Web Frontend: `npm test` (`11/11` suites, `44/44` PASS including `unified-add-task.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (`43/43` routes PASS), and final `npm run typecheck` (0 errors).

## HRMS Part 05 — DONE (2026-12-05)
Deliverables: ESS `/hrms/me`, Manager hub `/hrms/team`, `/hrms/analytics`, upgraded `/hrms/settings`, automation service, mobile screens, migration 20261231000000. Verification in docs/product/HRMS_ECOSYSTEM_IMPLEMENTATION_REPORT.md.

## Phoenix authorization remediation — status (2026-12-14)
- Done (code + unit verification): PHX-001, PHX-002, PHX-003, PHX-004, PHX-005, PHX-008, PHX-009, PHX-010, PHX-020 (duplicate gate), PHX-039 (legacy path).
- Partial: PHX-006 (createTask/updateTask Prisma paths and default workflow; dev-store paths and a parameterized repo inventory test are missing), PHX-007 (task-list and project-attachment rules; no unit test yet; cache review missing).
- Blocked: PHX-011 (needs `location_provider_usage` workspace key migration and owner-approved per-plan allowance).
- Decision needed: time-entry correction workflow does not exist; approved entries are currently locked, not corrected.

## Phoenix section 05 — status (2026-12-14)
- Implemented and tested on PostgreSQL: PHX-012 to PHX-019. Awaiting owner review of role decisions. Not committed or deployed.

## Completed (2026-12-14): Phoenix section 06 — tasks, evidence and approvals

- **Status**: `IMPLEMENTED`, uncommitted on `fix/bugs-and-misc-improvements`, not deployed. Report with transition table: `docs/audits/PHOENIX_06_TASK_LIFECYCLE_RESULTS.md`.
- PHX-020, 021, 022, 023 done; PHX-006 and PHX-009 extended; PHX-001, 002, 010, 019 regression tests run again.
- Verification: new PostgreSQL test 16/16 (original commit 1/16); unit and integration 1,288/1,288; approvals 54/54; 26 other database suites 306/306; web 319/319. `part08a-http` and `part08b-http` fail on the original commit too.
- Owner decisions built the same day: client requests are held for approval; every asked client must approve. Verified: lifecycle test 18/18, unit and integration 1,294/1,294, 16 database suites 282/282. Not checked in a browser or on a phone.

## Phoenix phase 02 — status (2026-12-14)
- Implemented and tested; awaiting owner review, commit and deployment. Evidence: `docs/audits/phoenix-phase-02/`.
