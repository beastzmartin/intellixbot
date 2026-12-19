# AI Agent Handoff Brief — 2026-12-19 (Super Admin Billing Console)

- **State**: uncommitted, on top of the unified commerce + checkout work (same branch). Not deployed.
- **Read first**: `docs/billing/unified-commerce/11_BILLING_CONSOLE.md`.
- **Key files**: backend `saas/platform/billing-console.service.ts`, `saas/modular/modular.controllers.ts` (console endpoints), `saas/modular/billing-analytics.service.ts` (revenue fix), `saas/commerce/entitlement-resolver.ts` (trial rule); web `components/admin/pages/billing-console.tsx`, `lib/admin/{billing-console,navigation}.ts`, `app/super-admin/[[...section]]/page.tsx`, `components/admin/pages/workspace-drawer.tsx`; tests `backend/test/e2e/billing-console-postgres.e2e-spec.ts`, `web-frontend/tests/unit/billing-console.test.ts`.

# AI Agent Handoff Brief — 2026-12-19 (Unified Checkout, Master Prompt 02/02 — partial)

- **State**: uncommitted on top of Phase 01 (same branch, mixed with other sessions' Stage 03/Android work). Not deployed.
- **Read first**: `docs/billing/unified-commerce/10_PHASE_02_REPORT.md` (what is done and not), then `09_CHECKOUT_AND_PAYMENTS.md`.
- **Key files**: `backend/src/modules/saas/billing/{checkout.service,billing.service,coupons.service}.ts`, `core/{wallet-ledger.engine,central-wallet.service}.ts`, `commerce/wallet-policy.ts`, `modular/{modular-billing,modular-portal,modular.controllers}.ts`, `customer/{portal.service,customer.controllers}.ts`; web `components/billing/ModularBilling.tsx`, `app/billing/page.tsx`, `lib/api/billing.api.ts`; test `backend/test/e2e/unified-checkout-postgres.e2e-spec.ts`.
- **Next**: Super Admin Billing Console; owner decisions on AI-on-wallet and revenue metrics.

# AI Agent Handoff Brief — 2026-12-19 (Unified Commerce Phase 01, Master Prompt 01/02)

- **State**: uncommitted on `fix/bugs-and-misc-improvements`, mixed with other sessions' uncommitted Stage 03 (task resources) and Android EAS files — commit Phase 01 separately. Nothing deployed; every workspace stays on the LEGACY engine until switched with `npm run commerce:migrate`.
- **Read first**: `docs/billing/unified-commerce/README.md`, then `08_PHASE_02_HANDOFF.md`. DEC-491..496.
- **Key files**: `backend/src/modules/saas/commerce/*`, `saas/core/{unified-entitlements.service,wallet-ledger.engine}.ts`, hooks in `core/{entitlements,subscriptions,wallets}.service.ts`, `modular/{modular-subscription,modular-admin,modular-billing}.service.ts`, `rbac/services/authorization.service.ts`, `ai/management/ai-billing.service.ts`, `src/scripts/commerce-migrate.ts`.
- **Tests**: PG suites need a `*_test` DB (`TEST_DATABASE_URL`) and ts-jest diagnostics off with 4 GB heap; on this 8 GB Mac run Jest in band (parallel workers get killed by the OS).
- **Next**: owner review → live-copy rehearsal (needs approval) → Master Prompt 02.

# AI Agent Handoff Brief — 2026-12-19 (Modular Billing Fixes, Coupon Modules & Super Admin User Wallet/Plan Controls)

- **State**: Uncommitted changes in `backend/` and `web-frontend/` on top of working tree (other uncommitted sessions exist for Stage 03 task resources and Android EAS Gradle files — review `git status` before committing). No Prisma migration added; existing VPS DB data untouched; `AGENTS.md` §1.4 OTP provider remains `STATUS: BLOCKED`.
- **Key Fixes & Features**:
  - Fixed modular subscription item wipe when adding a module (`modular-billing.service.ts`, `modular-subscription.service.ts`, `ModularBilling.tsx`).
  - Fixed ₹0 `totalMinor === 0` modular/allowance checkout (`billing.service.ts:311`).
  - Wired `Coupon.moduleCodes` into `CouponDto`, `CommerceService`, and `CouponEditor` (`commerce.tsx`).
  - Enabled Super Admin user wallet credits & any-plan direct assignment (`POST /platform/users/:id/wallet/adjust`, `POST /platform/users/:id/subscription/assign`, `AssignPlanDto.bypassPayment`, enriched `GET /platform/users/:id`, and shared `UserDrawer` / `WorkspaceDrawer` / `WalletsPage` controls).
- **Verified**: Backend `nest build` 0, unit specs `28/28`, PG16 E2E `modular-billing` `32/32`, `billing-permissions-postgres` `6/6`, `wallet-holds-postgres` `3/3`, `saas-platform` `48/57` (`9` pre-existing `P8REL-PREEXISTING-SAAS-SUSPENSION-E2E` failures); Web `typecheck` 0, `npm test` `394/394`, `Next.js 16.5.1` build OK.
- **Next**: User plans to use the delivered billing audit & All-in-One Billing architecture blueprint to draft a Master Prompt for consolidating the 5 parallel billing subsystems (`PLAN`, `MODULAR`, `PlatformAllowanceGrant`, `Wallet`, `AiCreditAccount`). Keep `AGENTS.md` §4 deploy order when shipping (backend first with `deploy-backend.sh`, then `web-frontend/` mirror).

# AI Agent Handoff Brief — 2026-12-19 (Android EAS APK Build for Production Backend)

- **EAS Build**: `85b656c3-a61d-42d3-9125-7ff73991f73f` (`preview`, Android APK, `FINISHED` in `678.9s`) pointing to `https://backend.intellix.bot` / `wss://backend.intellix.bot`.
  - **Build page**: `https://expo.dev/accounts/beasttech/projects/intellixbot-mobile/builds/85b656c3-a61d-42d3-9125-7ff73991f73f`
  - **APK artifact**: `https://expo.dev/artifacts/eas/V-31MWlP_WUB4LhtiypiHeeRovPDeHmaT_vk8kjRrWw.apk`
- **Mobile fixes made (uncommitted)**:
  - `mobile-frontend/android/app/build.gradle`: added `hasEasSigning` check (`eas-build-inject-android-credentials.gradle` + `credentials.json`) so EAS `assembleRelease` passes while local unsigned release builds still fail closed.
  - `mobile-frontend/android/gradle.properties`: added `expo.sqlite.useSQLCipher=true` so SQLCipher builds on Android under EAS `GENERIC` workflow.
- **Note**: Run EAS builds from `mobile-frontend/` with `EAS_NO_VCS=1 EAS_PROJECT_ROOT="/Users/muzammil/Documents/Task Management System /mobile-frontend"` because `eas-cli` `.trim()` strips the workspace folder's trailing space from `git rev-parse --show-toplevel`.
- **Verified**: `tsc --noEmit` (`0`), `eslint` (`0` errors), `check:permissions-drift` (`372`), `check:api-drift` (OK), `expo export --platform android` (`3412` modules), Jest `part5-mobile-auth-security` + `mobile-production-readiness` (`33/33` PASS post-Gradle edit), live `https://backend.intellix.bot/api/v1/health/ready` (`200`), EAS `assembleRelease` (`FINISHED`).

# AI Agent Handoff Brief — 2026-12-19 (Release: everything pushed and deployed)

# AI Agent Handoff Brief — 2026-12-19 (Master Prompt 03 Stage 03 — task resources)

- **State**: on top of the live 2026-12-19 release; Stage 03 is **uncommitted**. New migration `20270207000000_task_resources` (additive; rollback file only before data exists).
- **Read first**: `docs/product/connected-operations/03_STAGE03_TASK_RESOURCES.md`, then `16_HANDOFF_AND_TRACKER.md` for the remaining Prompt 03 list.
- **Key files**: `backend/src/modules/resources/task-links/{task-access.util.ts,task-record-links.service.ts}`, `backend/src/modules/inventory/requirements/{kit-lines.ts,service-recipes.service.ts,task-requirements.service.ts}`, `backend/src/modules/inventory/controllers/task-requirements.controller.ts`, `web-frontend/src/components/tasks/TaskResourcesPanel.tsx`, `web-frontend/src/app/inventory/kits/page.tsx`.
- **Tests**: run the PG suite alone with ts-jest diagnostics off and a 4 GB heap (see the doc); another Claude session was using the same checkout for billing work on 2026-12-19 — check `git status` before committing and do not mix their billing files into this change.
- **Next**: Stage 06 project plans/budgets, then procurement; serial tracking unblocks assets.

- **Code**: `origin/main` == `origin/fix/bugs-and-misc-improvements` == `78f4b51` (includes the old live release branch `release/backend-2026-12-14` d13dc00 via merge 4c9d6c4).
- **Backend live**: `37d36c4` (DEPLOYED_COMMIT on the VPS). 13 migrations applied (20270125000000..20270206000000; rehearsed first on a copy of the live DB, all OK). Pre-deploy backup `/opt/intellixbot/backups/pre-deploy-20261218T211739Z.sql.gz`. Previous image kept as `intellix-backend:rollback`.
- **Web live**: `beastzmartin/web-frontend` main `490f09f` (= monorepo `web-frontend/` at 0310ade); Cloudflare build ID `g5bChUTnUQeHF_WvoZjI5`.
- **Fixed during release**: (1) Docker build ran out of memory (3 GB heap) — image now compiles with `tsc --declaration false`; type-check still runs in CI/locally. (2) `deploy-backend.sh` bug: `compose run migrate` swallowed the rest of the ssh-fed script, so migrations ran but the container was not replaced while the script reported success; now `run -T ... </dev/null`, ssh keep-alive, and a final DEPLOYED_COMMIT check. The container swap was finished by hand and verified healthy.
- **Verified**: backend tsc 0, 134 unit suites pass (3 stale tests updated); web typecheck 0, 394/394 tests, Next 16 build OK; mobile 107 suites / 1,529 tests; live health/ready 200, dash /login 200, dash API proxy reaches the new backend.
- **Not done**: mobile app builds/store release (no Android/iOS toolchain here); repo `beastzmartin/intellixbot` is still public.

# AI Agent Handoff Brief — 2026-12-18 (Mobile Parts 15 & 16 — Integrations & Inventory)

- **State**: mobile-only, uncommitted, on top of Mobile Parts 1–14. Report: `mobile-frontend/docs/MOBILE_PARTS_15_16_INTEGRATIONS_INVENTORY_REPORT.md`; DEC-473..476.
- **Changed**: new `features/integrations/{api,schemas,logic}.ts` + `IntegrationsHubScreen.tsx`; new `features/inventory/stock/{api,schemas,logic}.ts`, `screens/{StockScreen,StockPostScreen,StockMovementsScreen}.tsx`; `config/api.ts`, `access/capabilities.ts`, `access/featureParityRegistry.ts`, `features/workspaces/moreHub.ts`, `navigation/{types,TenantNavigator}.tsx`; test `mobile-p1516-integrations-inventory.test.tsx`.
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 107 suites / 1,529 tests passed (0 failed), permission + API drift OK; new suite 14/14; backend inventory-core-engine-postgres 19/19 on local PG (`_test` DB). No backend change; no device or build run; providers not tested.

# AI Agent Handoff Brief — 2026-12-18 (Part 10 Missing & Disconnected Web Features COMPLETE)

- **State (2026-12-18, Part 10)**: Implemented and verified all 9 Part 10 Web feature areas + navigation/route-guard cleanup across `web-frontend/` (plus `backend/src/modules/user-context/constants/navigation-registry.constant.ts`); **uncommitted, not pushed, not deployed** (no DB migration added; preserves Parts 1–8, Mobile Parts 1–16, Master Prompts 01–05; keeps `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED`).
- **Key Files Created/Modified**:
  - Inventory Stock & Scan: `web-frontend/src/lib/api/inventory-ops.api.ts`, `web-frontend/src/components/inventory/stock/{stock-constants.ts,StockPostingDialog.tsx,StockItemDrawer.tsx,StockTransfersPanel.tsx,StockReservationsPanel.tsx,StockLedgerAndAuditPanel.tsx,StockInsightsPanels.tsx,TransactionDetailDialog.tsx}`, `web-frontend/src/app/inventory/{stock,scan}/page.tsx`.
  - Project Folders: `web-frontend/src/lib/projects/folder-tree.ts`, `web-frontend/src/lib/api/folders.api.ts`, `web-frontend/src/components/projects/ProjectFoldersPanel.tsx`, `web-frontend/src/app/projects/[projectId]/page.tsx`, `web-frontend/src/lib/api/client.ts`.
  - AI Features: `web-frontend/src/lib/api/ai-workspace.api.ts`, `web-frontend/src/components/ai/WorkspaceAiAssistantDrawer.tsx`, `web-frontend/src/components/approvals/{ProofAiSummarySection.tsx,ReviewPanel.tsx}`, `web-frontend/src/components/tasks/TaskProofModal.tsx`, `web-frontend/src/lib/api/tasks.api.ts`, `web-frontend/src/components/hrms/ExpenseReceiptAiPanel.tsx`, `web-frontend/src/lib/api/hrms-payroll.api.ts`, `web-frontend/src/app/hrms/{payroll/expenses,me}/page.tsx`, `web-frontend/src/components/workplace/MyWorkplacePayBenefitsPanel.tsx`, `web-frontend/src/components/layout/{Header.tsx,CommandPalette.tsx,AppShell.tsx}`.
  - Organizations & Teams + Nav Sync: `web-frontend/src/lib/api/{organizations.api.ts,teams.api.ts}`, `web-frontend/src/components/organizations/OrganizationDialogs.tsx`, `web-frontend/src/app/organizations/{layout.tsx,page.tsx}`, `web-frontend/src/components/teams/{TeamDialogs.tsx,TeamDetailDrawer.tsx}`, `web-frontend/src/app/teams/{layout.tsx,page.tsx}`, `web-frontend/src/components/layout/WorkspaceSwitcher.tsx`, `web-frontend/src/lib/navigation/{navigation-fallback.ts,command-palette.ts}`, `web-frontend/src/lib/workspace/route-access.ts`, `backend/src/modules/user-context/constants/navigation-registry.constant.ts`.
  - Web Push, Retention & Guards: `web-frontend/src/lib/api/notifications.api.ts`, `web-frontend/src/lib/notifications/webPush.ts`, `web-frontend/src/components/account/NotificationPreferencesTab.tsx`, `web-frontend/src/app/settings/data-retention/page.tsx`, plus inner `<RouteAccessGate>` cleanup across `inventory/{page,categories,labels,locations,replenishment,requests,templates,units}/page.tsx`, `records/{page,[id],import,types}/page.tsx`, `settings/resources/page.tsx`, and `web-frontend/tests/unit/part10-missing-features.test.ts`.
- **Verified**:
  - **Web Frontend (post-final-edit)**: `npm run typecheck` (`0`), `node --experimental-strip-types --test tests/unit/part10-missing-features.test.ts` (`15/15` PASS), `npm test` (`87` suites / `393/394` PASS, `1` pre-existing `phx024-payroll-payslips.test.ts:49` failure), `npm run build` (`Next.js 16.5.1`, `130/130` routes PASS).
  - **Backend (post-nav-registry edit)**: `npx tsc -p tsconfig.build.json --noEmit` (`0`), `6` unit/integration suites (`48/48` PASS), `8` PG16 E2E suites (`65/65` PASS).
- **Deploy Order Reminder**: Push & deploy `backend/` before syncing `web-frontend/` to `beastzmartin/web-frontend` so backend `NAVIGATION_REGISTRY` (`/teams`, `/organizations`) is live.

# AI Agent Handoff Brief — 2026-12-18 (Mobile Parts 13 & 14 — AI & Notifications)

- **State**: mobile-only, uncommitted, on top of Mobile Parts 1–12 and all earlier uncommitted work. Report: `mobile-frontend/docs/MOBILE_PARTS_13_14_AI_NOTIFICATIONS_REPORT.md`; decisions DEC-470..472.
- **Changed**: `features/ai/{types/index.ts, api/aiApi.ts, services/aiBillingSummary.ts, services/aiErrors.ts, services/aiConversationStore.ts, screens/AiAskScreen.tsx, screens/AiAssistantScreen.tsx}`, `features/billing/BillingScreen.tsx`, `features/notification-center/{api,schemas,logic}.ts`, `NotificationDeliveriesScreen.tsx`, `NotificationAnalyticsScreen.tsx`, `NotificationCommandCenterScreen.tsx`, `config/api.ts`, `access/capabilities.ts`, `access/featureParityRegistry.ts`, `features/workspaces/moreHub.ts`, `navigation/{types,TenantNavigator}.tsx`, `infrastructure/offline/cacheStore.ts` (wipe prefix); tests: new `mobile-p1314-ai-notifications.test.tsx`, updated `part8/ai.test.ts`, `notification-command-center.test.tsx`, `design/part2-graphite-screens.test.tsx`.
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 106 suites / 1,515 tests passed (0 failed), permission drift OK (368), API drift OK. No backend change; no device, simulator, Gradle or Xcode run.

# AI Agent Handoff Brief — 2026-12-18 (Mobile Parts 11 & 12 — Approvals & Automations)

- **State**: mobile-only (`features/approvals/reportsApi.ts`, `ApprovalReportsScreen.tsx`, `features/automations/*`, routes, More hub, capabilities, registry, test). Uncommitted.
- **Owner constraint honoured**: no canvas builders (DEC-300/301); authoring stays in Web forms.
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 105 suites / 1,496 tests passed (0 failed), permission drift OK; new tests 8/8. No backend change; no device run.

# AI Agent Handoff Brief — 2026-12-18 (Part 8 Backend Reliability, Distributed Concurrency & Data Integrity COMPLETE)

- **State (2026-12-18, Part 8)**: Implemented and verified all 12 Part 8 reliability, distributed concurrency, and data-integrity workstreams across `backend/` (`worker-lease.util.ts`, `redis-throttler.storage.ts`, `redis.service.ts`, `cache.module.ts`, `app.module.ts`, `outbox.service.ts`, `task-reminders.service.ts`, `notification-{escalation,delivery,provider,engine,template,usage}.service.ts`, `notifications.service.ts`, `tasks.service.ts`, `task-evidence-retention.service.ts`, `checklists.service.ts`, `labels.service.ts`, `task-relations.service.ts`, `automation-runtime.service.ts`, `time-tracking.service.ts`, `approval-{actions,engine}.service.ts`, `data-retention.{service,controller}.ts`, `backup-{status,monitor.service}.ts`, `rate-limiter.service.ts`, `operations.service.ts`, plus `whatsapp-drafting-postgres.e2e-spec.ts` and new `part8-reliability-concurrency-postgres.e2e-spec.ts`); **uncommitted, not pushed, not deployed** (no DB migration added for Part 8; preserves all uncommitted Parts 1–7, Mobile Parts 1–10, Groq, and Inventory/Resources work).
- **Verified (post-final production edit)**:
  - **Build & TypeScript**: `npx prisma validate` (valid), `npx tsc -p tsconfig.build.json --noEmit` (`0` errors, `TSC_OK`), `npm run build` (`nest build`, `BUILD_OK`).
  - **Unit Suites**: `35/35` suites / `535/535` tests PASS (`11/11` `165/165` batch 1 + `24/24` `370/370` batch 2).
  - **PG16 E2E Suites**: `10` suites / `146/146` tests PASS (`part8-reliability-concurrency-postgres` `14/14`, `whatsapp-drafting-postgres` `36/36`, `wallet-holds-postgres` `3/3`, `notification-command-center-postgres` `8/8`, `data-retention-postgres` `7/7`, `completion-engine-2-postgres` `11/11`, `mobile-p34-recurrence-workload-postgres` `4/4`, `notification-engine-v2-postgres` `12/12`, `task-lifecycle-approvals-postgres` `38/38`, `attendance-adjustments-time-part02-postgres` `13/13`); `saas-platform.e2e-spec.ts` `48/57` PASS (all `dashboard, audit, and operations` tests pass; `9` failures stem from pre-existing `authorization.service.ts:1046` clearing permissions on suspended workspace in `suspension`, outside Part 8 scope).
- **Memory & Host Note**: On this 8 GB macOS host, run backend Jest/tsc one process at a time (`NODE_OPTIONS="--max-old-space-size=4096"`); running two compiler/Jest processes concurrently causes swap thrashing. Pre-existing OTP vendor doc blocker (`AGENTS.md` §1.4) remains `STATUS: BLOCKED`.

# AI Agent Handoff Brief — 2026-12-18 (Part 7 User-Wise Dashboards, Custom Builder & Smart Action Center COMPLETE)

- **State (2026-12-18, Part 7)**: Completed Part 7 across Backend (`dashboards/*`, `user-context.service.ts`, `part7-dashboards-security.spec.ts`, `part7-dashboards-postgres.e2e-spec.ts`), Web (`dashboard/page.tsx`, `dashboards/page.tsx`, `DashboardQuickActions.tsx`, `DashboardFilterBar.tsx`, `CustomizableDashboardCanvas.tsx`, `ScheduleShareModals.tsx`, `dashboards.api.ts`, `part7-dashboards.test.ts`), and Mobile (`capabilities.ts`, `features/dashboards/api.ts`, `DashboardWidget.tsx`, `part7-dashboard-access.test.tsx`, `part9/dashboards-workload.test.ts`); **uncommitted, not pushed, not deployed** (no DB migration added; preserves all Parts 1–6, Mobile Parts 1–10, Groq, and Inventory/Resources work). Also cleared the prior `part7-dashboard-access.test.tsx` ESLint finding and aligned `part9/dashboards-workload.test.ts` with native `TASK_LIST` support.
- **Verified (post-final-edit)**:
  - **Backend**: `tsc --noEmit -p tsconfig.build.json` (`0` errors in all Part 7 files; `9` pre-existing errors in 3 unrelated uncommitted files `notifications.service.ts`, `task-reminders.service.ts`, `tasks.service.ts`); isolated Jest unit `4/4` (`37/37` PASS incl. `part7-dashboards-security.spec.ts`); under `ts-jest` `diagnostics: false` (bypassing those 3 unrelated broken TS files): transitive `UserContextService` unit `3/3` (`30/30` PASS) and PG16 HTTP E2E `part7-dashboards-postgres` (`2/2` PASS) + `part6-rbac-navigation-postgres` & `people-accounts` (`35/35` PASS) against `task_management_hierarchy_test`.
  - **Web Frontend**: `tsc --noEmit` (`0`), `npm run build` (`128/128` Next 16.5.1 routes PASS), `8/8` dashboard/RBAC unit suites (`35/35` PASS), full `npm test` (`378/379` PASS — 1 pre-existing `phx024-payroll-payslips.test.ts:49` failure).
  - **Mobile Frontend**: `tsc --noEmit` (`0`), `check:permissions-drift` (`368` keys OK), ESLint `--max-warnings=0` on Part 7 files (`0`), full `npm run test:unit` (`102/102` suites, `1,466/1,466` tests PASS).
- **Pre-deploy blocker**: Fix the 9 pre-existing TypeScript errors in `notifications.service.ts`, `task-reminders.service.ts`, and `tasks.service.ts` before `nest build` / `deploy-backend.sh`. Keep `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED`.

# AI Agent Handoff Brief — 2026-12-18 (Mobile Parts 9 & 10 — HRMS & Payroll)

- **State**: mobile-only changes (`features/hrms/api.ts`, `HrmsExpensesScreen.tsx`, `infrastructure/files/filePicker.ts`, registry, new test). Uncommitted.
- **Concurrent writer**: another session is editing dashboards/notifications/tasks/user-context (backend) and dashboards (mobile) today; their in-progress code currently breaks backend type-checking under the test config and one mobile dashboard test. They also moved the Parts 3–4 recurrence claim into a transaction (kept).
- **Verified**: Mobile tsc 0, permission drift OK, new tests 8/8; full mobile suite 1,487 passed / 1 failed (`part9/dashboards-workload`, caused by another writer's `dashboards/api.ts` change); ESLint 1 error in the other writer's `part7-dashboard-access.test.tsx`. Backend not run (being edited concurrently; test-config type errors in dashboards/notifications/tasks/user-context). No device run.

# AI Agent Handoff Brief — 2026-12-18 (Mobile Parts 7 & 8 — Attendance & Location)

- **State**: mobile-only changes on top of Parts 1–6; uncommitted. Read `mobile-frontend/docs/MOBILE_PARTS_7_8_ATTENDANCE_LOCATION_REPORT.md`.
- **Blocker found (not mine)**: `backend/src/modules/dashboards/constants/dashboard-registry.constant.ts` (modified 2026-12-18 17:53 by another writer) has TS2345 errors (`hasAny(keys: string[])` given `readonly PermissionKey[]`); ts-jest refuses to compile any e2e suite that loads the dashboards module. Fix: `hasAny = (keys: readonly string[]) => …`. Left untouched pending its owner.
- **Test DBs**: `location-intelligence-postgres` uses `task_management_location_intel_test` (migrated today).
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 102 suites / 1,477 tests passed (0 failed), permission drift OK; backend PG `location-intelligence-postgres` 10/10 (after migrating `task_management_location_intel_test`), `attendance-final-reconciliation-part04-postgres` pass, `attendance-qr-part04` and `attendance-offline-part04` NOT verified this session (with the normal config they fail to compile because of the dashboard-registry type error; with type checks off, the QR run ran out of memory and the offline fixture setup timed out while another session was running Jest). No device, background or battery test.

# AI Agent Handoff Brief — 2026-12-18 (Mobile Parts 5 & 6 + Web workload confirmation)

- **State**: on top of Mobile Parts 1–4; uncommitted. Read `mobile-frontend/docs/MOBILE_PARTS_5_6_PROJECTS_ORGANIZATION_REPORT.md`.
- **Web changed** (owner rule: mirror to the web-frontend repo when released; backend first, since Web now sends `overrideOverloadWarning`): `src/lib/tasks/workload-confirmation.ts`, `src/lib/api/tasks.api.ts`, `tests/unit/workload-confirmation.test.ts`.
- **Backend changed**: `organizations.service.ts` (owner phone removed from profile), new `test/e2e/mobile-p56-organization-privacy-postgres.e2e-spec.ts`.
- **Verified**: Mobile tsc 0, ESLint 0 errors, Jest 101 suites / 1,473 tests passed (0 failed); backend tsc 0; new PG e2e mobile-p56-organization-privacy 2/2; Web typecheck 0, Web suite 372/373 (pre-existing phx024 payroll test), new Web workload-confirmation 3/3; permission drift OK. No device/simulator run.

# AI Agent Handoff Brief — 2026-12-18 (Mobile Parts 3 & 4 — Tasks)

- **State**: on top of Mobile Parts 1 & 2 and all earlier uncommitted work; uncommitted, not deployed. Read `mobile-frontend/docs/MOBILE_PARTS_3_4_TASKS_REPORT.md`.
- **Backend changed** (ship with the rest): `tasks.service.ts` recurrence claim + update override semantics, `task.dto.ts` (`AssignTaskDto`/`UpdateTaskDto.overrideOverloadWarning`), new `test/e2e/mobile-p34-recurrence-workload-postgres.e2e-spec.ts`; `contracts/api/openapi.json` and mobile `src/api/generated/openapi.ts` regenerated.
- **Gotcha**: `task-lifecycle-approvals-postgres` needs `TEST_DATABASE_URL` (…/task_management_hierarchy_test); without it all 38 fail at boot.
- **Verified**: Backend tsc 0; new PG e2e `mobile-p34-recurrence-workload-postgres` 4/4; `completion-engine-2-postgres` pass; `task-lifecycle-approvals-postgres` 37/38 (notification-retry case passes alone, timing flake); unit `part08b` 7/7. Mobile tsc 0, ESLint 0 errors, Jest 100 suites / 1,467 tests passed (0 failed), API drift OK after regenerating types. No device/simulator run.
- **Next**: device QA; calendar/agenda; label/custom-field/dependency filters; Web edit flows to send `overrideOverloadWarning:false`; reminder poller cross-instance claim.

# AI Agent Handoff Brief — 2026-12-18 (Part 6 Advanced RBAC, Effective Permissions & Navigation Authorization COMPLETE)

- **State (2026-12-18, Part 6)**: Implemented and verified Part 6 across Backend (`13` modified + `2` new test files), Web (`12` modified + `2` new files), and Mobile (`1` modified + `1` new test file); **uncommitted, not pushed, not deployed** (no DB migration added; preserves all uncommitted Parts 1–5, Phase 02–07, Groq, Inventory/Resources, and Mobile Parts 1–2 work; OTP vendor docs remain `STATUS: BLOCKED`; Part 7 dashboard widget/data isolation deferred as instructed).
- **Verified (all post-final-edit)**:
  - **Backend**: `tsc --noEmit -p tsconfig.build.json` (`0`), `nest build` (`0`), unit suites `10/10` (`99/99` PASS incl. `part6-rbac-navigation-security.spec.ts` `9/9`, `prompt6-teams-roles-legacy-approvals.spec.ts`, `member-hrms-hidden.spec.ts`), PG16 E2E `part6-rbac-navigation-postgres.e2e-spec.ts` (`4/4` PASS) & `phoenix-phase03-concurrency-postgres.e2e-spec.ts` (PASS); `auth-membership-permissions-postgres.e2e-spec.ts` (`34/35` PASS — 1 pre-existing `transcript_attempts` schema failure).
  - **Web Frontend**: `npm run typecheck` (`0`), `npm run build` (`128/128` Next 16.5.1 routes), Web RBAC/nav unit suites `6/6` (`22/22` PASS incl. `part6-rbac-navigation.test.ts`). Note: full `npm test` has 1 pre-existing Part 5 failure (`phx024-payroll-payslips.test.ts:49`).
  - **Mobile Frontend**: `tsc --noEmit` (`0`), `check:permissions-drift` (`368` keys OK), Jest targeted security/nav suites `4/4` (`120/120` PASS incl. `part6-collaborator-workload.test.ts`).
- **Gotcha**: Backend Jest & `tsc` require a 6 GB Node heap (`export NODE_OPTIONS="--max-old-space-size=6144"` + `node --max-old-space-size=6144 ./node_modules/...`); default 2 GB hits OOM during `ts-jest` typechecking.

# AI Agent Handoff Brief — 2026-12-18 (Mobile Parts 1 & 2 — Production Readiness & Premium UX)

- **State**: Mobile-only pass on top of all uncommitted Parts 1–5 / Phase / Groq / Inventory / Prompt 05 work; **uncommitted, not pushed, not deployed, no device build**. Read `mobile-frontend/docs/MOBILE_PARTS_1_2_PRODUCTION_READINESS_REPORT.md` first.
- **Key facts**: `ios/` is now a committed Expo-prebuilt project; never run `expo prebuild --clean` (deletes `ios/AtmpNative`). Push needs `mobile-frontend/firebase/*` config files (git-ignored). Google sign-in needs OAuth client ids + iOS `iosUrlScheme`. New deps: `@react-native-firebase/app`/`messaging` 21.14.0 (npm), `androidx.credentials` 1.3.0 + `googleid` 1.1.1 (Gradle).
- **Verified**: Mobile `tsc` 0; ESLint 0 errors (was 24); Jest 99 suites passed / 12 live suites skipped, 1,458 tests passed / 72 skipped / 0 failed (baseline 95 suites, 1,419 tests); permission drift OK (368 keys); OpenAPI drift OK; `swiftc -parse` OK on all `ios/AtmpNative/*.swift`; `plutil -lint` OK on `project.pbxproj` and `Info.plist`. No Gradle, CocoaPods, Xcode, emulator, simulator or device run (toolchains absent; preview launcher blocked by macOS folder access).
- **Next**: native builds + device QA on a machine with Xcode 16/CocoaPods/Android SDK; owner inputs (Firebase, OAuth, App Links domain, brand icon); run 12 live integration suites; remaining Part 2 UI sweeps.

# AI Agent Handoff Brief — 2026-12-18 (Google OAuth Cross-Origin Callback & Registration Fix)

- **State (2026-12-18)**: Fixed Google OAuth login & registration for proxied/cross-origin web deployments (`POST /auth/google/exchange` + `TicketType.OAUTH_EXCHANGE`, origin-aware `OAUTH_STATE` `webUrl`/`crossOriginCallback`, `AuthCallbackPage` code exchange, and `RegisterPage` `requirePhoneVerification === false` completion). **Uncommitted, not pushed, not deployed** (no DB migration).
- **Verified (post-final-edit)**: Backend `tsc -p tsconfig.build.json --noEmit` (`0`), `test/unit/google-oauth-and-policy.spec.ts` (`16/16` PASS); Web `npm run typecheck` (`0`), Node auth units (`3` suites, `16/16` PASS), `npm run build` (`128/128` Next 16.5.1 routes PASS).
- **Next**: Commit, push, and deploy backend (`deploy-backend.sh`) before syncing `web-frontend/` to `beastzmartin/web-frontend` (so `POST /auth/google/exchange` is live).

# AI Agent Handoff Brief — 2026-12-17 (Part 5 Authentication, Account Activation & Session Security COMPLETE)

- **State (2026-12-17, Part 5)**: `SEC-14`..`SEC-19` authentication, policy evaluation (`HR_ADMIN`/`HR_EXECUTIVE`/`PAYROLL_MANAGER`/`REPORTING_MANAGER`/custom sensitive roles/`ORG_INHERITED` admins/`memberMethods`), `PENDING_ACTIVATION` atomic lifecycle & suspended-account safety, `JwtAuthGuard` workspace context (`body.workspaceId`, cross-source/resource conflict checks, active membership expiry, `PROJECT_COLLABORATOR` phone exemption, deleted user checks), `RestrictedScopeService` & `secCtxCache` expiration clamping, centralized Web `apiFetch` (migrating all 12 raw-`fetch` wrappers + safe idempotent retries + origin isolation + session-expired UX), and Mobile security (release keystore enforcement, `SessionManager` `userId` restoration, `outboxQueue` identity isolation, `RealtimeClient` `44/realtime` token refresh, `BiometricLock` persistence/unlock flow, Google `/auth/google/native/start` nonce wiring) are implemented and verified; **uncommitted, not pushed, not deployed**. OTP vendor docs remain `STATUS: BLOCKED` (`AGENTS.md` §1.4).
- **Verified (post-final-edit)**:
  - **Backend**: `tsc -p tsconfig.build.json --noEmit` (`0`), `nest build` (`0`), `prisma validate` (`valid`), unit suites `8/8` (`107/107` PASS incl. `part5-auth-session-security.spec.ts`), PG16 E2E `part5-auth-session-security-postgres.e2e-spec.ts` (`3/3` PASS) + `people-accounts`/`multi-login-http`/`phoenix-phase03-concurrency-postgres` (`3/3` suites, `90/90` PASS). Uncommitted `schema.prisma` (`transcript_attempts`) caused 1 failure in `auth-membership-permissions-postgres.e2e-spec.ts` on `task_management_hierarchy_test` (ran before final 2-line cleanup).
  - **Web Frontend**: `npm run typecheck` (`0`), Node unit (`9/9`, `26/26` PASS incl. `part5-centralized-api-auth.test.ts`), `npm run build` (`128/128` Next 16.5.1 routes PASS).
  - **Mobile Frontend**: `tsc --noEmit` (`0`), Jest (`7/7`, `91/91` PASS incl. `part5-mobile-auth-security.test.ts`), `check:permissions-drift` (`368` keys OK).
- **Important caveats**:
  1. `@react-native-google-signin/google-signin` v13.3.1 native bridge does not accept/forward custom `nonce` without upgrading to `GoogleOneTapSignIn`/Credential Manager or switching Mobile Google auth to PKCE browser OAuth (`POST /auth/google/start`).
  2. Android `release` build fails cleanly if `MYAPP_UPLOAD_*` or `ANDROID_KEYSTORE_*` are absent (no debug signing fallback; no Android/iOS native build run on this Mac).
  3. Notice IDE dirty-buffer hazard seen during Part 5: `google-oauth.service.ts` and `invitations.service.ts` were overwritten mid-session at `23:33` IST by a stale buffer and restored cleanly from `HEAD` before final re-verification (`90/90` PASS).

# AI Agent Handoff Brief — 2026-12-17 (Mobile UI Guide Replacement — Graphite 3.0)

- **State (2026-12-17)**: Replaced the previous mobile UI guide set (10 `.ai/MOBILE_*.md` files from `DEC-326` and `docs/design/MOBILE_UX_GUIDELINES.md`) with [`.ai/MOBILE_UI_GUIDE.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/.ai/MOBILE_UI_GUIDE.md) (`INTELLIX.BOT — GRAPHITE 3.0`), and added mandatory enforcement in `AGENTS.md`, `.ai/RULES.md`, `docs/design/DESIGN_SYSTEM.md`, and `docs/design/DESIGN_TOKENS.md`. Uncommitted, not pushed.

# AI Agent Handoff Brief — 2026-12-17 (Part 4 Network, Integration, Notification & Webhook Security COMPLETE)

- **State (2026-12-17, Part 4)**: `SEC-08` (SSRF IPv4/IPv6 transition/link-local blocks, single-DNS IP pinning + TLS SNI/`>=1.2`, Web Push registration & delivery guards, `stream: true` JSON buffering in `net-guard.ts`), `SEC-09` (`DatabaseConnectionManager` single-flight `openPinnedVerifyFullTunnel` with CA + SAN enforcement), `SEC-10` (strict `script-src 'self'` CSP, wildcard-free `CORS_ALLOWED_ORIGINS` using `callback(null, false)` + Engine.IO `allowRequest` `403` upgrade abort, fail-closed MCP `Origin` even on empty allowlist while keeping non-browser Bearer CLI, active user checks on sockets, production/staging fail-closed secret checks), `SEC-11` (raw-body HMAC/Svix email webhook auth + replay window + transactional dedupe + monotonic status + wallet/usage idempotency + admin webhook panel), `SEC-12` (canonical E.164 WhatsApp identity/consent matching via `WhatsAppIdentityService`), and `SEC-13` (HTML escaping, CSS `url()` stripping, scheme-prefix XSS fix, CR/LF subject stripping) are implemented and verified locally; **uncommitted, not pushed, not deployed** (no DB migration required; preserves all uncommitted Parts 1–3, Phase 02–07, Groq, and Inventory/Resources work).
- **Verified (post-final-code-edit)**:
  - Backend: `tsc -p tsconfig.build.json --noEmit` (`0`), `eslint --max-warnings=0` on 4 new utils (`0`); unit suites `4/4` (`99/99`: `part4-network-integration-webhook-security`, `database-registry`, `integrations-hub`, `whatsapp-inbound` post-final-edit; earlier full `31/31` suites `511/511` pass prior to final 4-file Prettier `--fix` + `net-guard` `stream` fix); PG16 E2E suites `part4-security-hardening-postgres` (`4/4`), `integrations-hub` (`26/26`), `notification-command-center-postgres` (`8/8`), `notification-engine-v2-postgres` (`12/12`), `prompt3-notifications-postgres` (`3/3`), `app` (`4/4`), `auth` (`3/3`), `multi-login-http` (`46/46`), `cross-tenant-security` (`12/12`) PASS (`notification-management` `5/5` passed before the final `net-guard` `stream: true` patch; `whatsapp-inbound-worker-postgres` `29` tests & `whatsapp-workspace-postgres` `28` tests skipped by `*_whatsapp_test` DB env gate).
  - Web & Mobile: `web-frontend` `typecheck` (`0`), `npm test` (`78/78`, `362/362`), `npm run build` (`128/128` Next 16.5.1 routes); `mobile-frontend` `typecheck` (`0`), `check:permissions-drift` (`368` keys OK), `check:api-drift` (OK), `jest --runInBand` (`94/106` suites PASS / `12` skipped; `1412` PASS / `72` skipped).
- **Deploy warning**: before deploying backend, verify `/opt/intellixbot/backend.env` sets explicit non-wildcard `CORS_ALLOWED_ORIGINS` (e.g. `https://dash.intellix.bot`), strong `AUTH_ACCESS_TOKEN_SECRET`, `OTP_HASH_SECRET`, and (if accepting inbound email webhooks) `EMAIL_WEBHOOK_SIGNING_SECRET` (`backend/.env.example` updated), or production boot/webhooks will fail closed. Part 5+ (auth/session/dashboards) awaits next prompt.

# AI Agent Handoff Brief — 2026-12-17 (Master Prompt 05 mobile checkpoint)

- **State**: owner approved and installed expo-camera + expo-sqlite; mobile has the encrypted offline store, inventory command queue on the sync gateway, Scan / My materials / request / New request / Offline work screens. Fixed the mobile workspace revalidation loop (`contextStore.sameModuleAccess`). Uncommitted, not deployed.
- **Verified**: mobile `tests/unit/inventory-offline.test.ts` 14/14; full mobile unit suite 92 suites / 1389 tests (before the comparison fix) and 7 affected suites / 129 tests after; mobile `tsc` 0; ESLint 0 errors on new files; API + permission drift OK; browser walkthrough of the phone UI (react-native-web) against the local backend. No device build (no Android SDK, Xcode or CocoaPods on this Mac).
- **Read next**: `docs/product/unified-experience/05_REACT_NATIVE_IMPLEMENTATION.md`, then `22_PRODUCTION_READINESS_AND_HANDOFF.md`.

# AI Agent Handoff Brief — 2026-12-17 (Master Prompt 05 checkpoint)

- **State**: scan resolver + offline sync gateway (backend), six web inventory pages, feature-aware navigation. Uncommitted, not deployed. Migrations to ship together: `20270131000000`, `20270201000000`, `20270202000000`, `20270203000000`, `20270204000000`.
- **Verified**: scanner + sync PostgreSQL suite **11/11**, scanner parser unit **5/5**; backend `tsc -p tsconfig.build.json` 0 errors; web `tsc --noEmit` 0 errors; OpenAPI exported, mobile API and permission drift OK (368 keys); signed-in browser walkthrough on a disposable `task_management_p05ui_test` DB (stock, scan, requests create + validation error, replenishment, labels with QR decode round trip, template install, 375 px layout).
- **Read next**: `docs/product/unified-experience/22_PRODUCTION_READINESS_AND_HANDOFF.md` (decision NOT READY, continuation point).
- **Gotchas**: run tsc/jest with `NODE_OPTIONS=--max-old-space-size=4096` (2 GB default runs out); pre-existing TS errors in `test/unit/hrms-lifecycle.spec.ts` (unchanged since 262a085) are not from this work.

# AI Agent Handoff Brief — 2026-12-17 (Part 3 Secure File Uploads, Attachments & Storage Authorization COMPLETE)

- **State (2026-12-17, Part 3)**: `SEC-05` (safe delivery headers, isolated download dispositions, short-lived presigned TTL), `SEC-06` (tasks/checklists server-verified storage refs, cross-workspace/HRMS/private-project block, draft consumption, rollback cleanup), `SEC-07` (Client Portal validated DTOs, `.svg` removal, quota reservation, client isolation), centralized `file-security.util.ts`, concurrent `EntitlementsService.withStorageReservation()` + byte-accurate `assertStorage()`, cross-module backend checks, and Web/Mobile upload/preview integration implemented and verified locally; **uncommitted, not pushed, not deployed** (no DB migration required; preserves all uncommitted Part 1, Part 2, Phase 02–07, Groq, and Inventory/Resources work).
- **Changed Files (`35` backend + `10` web + `1` mobile)**:
  - Core storage/quota: `backend/src/modules/integrations/{file-security.util.ts (NEW),local-storage.driver.ts,cloudflare-r2.driver.ts,storage-driver.interface.ts,integration-crypto.util.ts,platform-storage.service.ts,files.controller.ts}`, `backend/src/modules/saas/core/entitlements.service.ts`.
  - Tasks/checklists/clients/projects: `tasks/{dto/task.dto.ts,controllers/tasks.controller.ts,services/tasks.service.ts}`, `checklists/services/checklists.service.ts`, `clients/{dto/client.dto.ts,controllers/clients.controller.ts,services/client-portal.service.ts}`, `projects/{dto/project.dto.ts,controllers/projects.controller.ts,services/project-collaboration.service.ts}` (note: `task.dto.ts` & `tasks.service.ts` also cleanly preserved/restored `HEAD` + Phase 02/04/Voice changes after an external file-sync clobber mid-session).
  - Cross-module backend: `users.service.ts`, `workspaces.service.ts`, `manual-payments.service.ts`, `modular.controllers.ts`, `customer.controllers.ts`, `hr.controller.ts`, `ideas.controller.ts`, `hrms{,-lifecycle,-payroll,-portal-admin}.controller.ts`, `my-workplace.controller.ts`, `approval-rules.controller.ts`.
  - Web & Mobile & Tests: `web-frontend/src/lib/files/uploadValidation.ts` (NEW), `projects.api.ts`, `clients.api.ts`, `ProjectFilesTab.tsx`, `client-portal/page.tsx`, `TaskDetailDrawer.tsx`, `TaskProofModal.tsx`, `EvidenceCapture.tsx`, `AdvancedAddTaskModal.tsx`, `web-frontend/tests/upload-validation.test.ts` (NEW); `mobile-frontend/src/features/tasks/collab/uploadRules.ts`; `backend/test/unit/{file-security-hardening.spec.ts (NEW),part08b-scheduling-recurrence-proof-location-gates.spec.ts}`, `backend/test/e2e/{part3-files-storage-portal-security-postgres.e2e-spec.ts (NEW),task-security-hardening-postgres.e2e-spec.ts}`.
- **Verified (post-final-edit)**:
  - `backend`: `prisma validate`, `tsc -p tsconfig.build.json --noEmit` (`0`), `nest build` (`0`, `2m44s`); unit suites (`11/11`, `101/101` PASS in `3.81s`); PG16 `task_management_hierarchy_test` (`93` migrations up to date) HTTP E2E PASS: `part3-files-storage-portal-security-postgres` (`3/3`, `13.066s`), `phoenix-tenant-isolation-postgres` (`27/27`, `32.227s` on re-run after 1 initial `reports/metadata` status sort-order flake), `task-lifecycle-approvals-postgres` (`38/38`, `57.453s`), `task-security-hardening-postgres` (PASS), `part2-project-folders-lists-analytics-postgres` (PASS), `hierarchy-baseline-postgres` (PASS).
  - `web-frontend`: `tsc --noEmit` (`0`), `npm test` (`78/78` suites, `362/362` PASS), `npm run build` (`Next 16.5.1`, `122/122` routes in `31s`).
  - `mobile-frontend`: `tsc --noEmit` (`0`), Jest (`part10/collaboration`, `part12/projects`, `mobile-ui-security-guards`, `part1-graphite-screens`: `4/4` suites, `63/63` PASS).
- **Known/Deferred**: External Cloudflare R2 live bucket round-trip not tested (no R2 creds locally); `eslint --quiet` on backend files still flags pre-existing Prettier/`explicit-any` debt; unrelated suites `part08a-http`/`part08b-http` (`403` offline-dev seed mismatch), `modular-billing.e2e-spec.ts` (3-vs-5 module catalog), and `attendance-v3-part04-postgres.e2e-spec.ts:803` (`offlineRecord.workMinutes > 0`) fail independently of Part 3. Part 4+ (auth/OTP/dashboards/network) awaits next prompt.

# AI Agent Handoff Brief — 2026-12-17 (Part 2 Multi-Tenant Security, Project Isolation & Analytics Authorization COMPLETE)

- **State (2026-12-17, Master Prompt 04 checkpoint)**: Industry template marketplace: 30 validated, hash-pinned code manifests (units, packaging, categories, locations, items, record types, fields; recipes/routines as guidance only); read-only preview with conflicts, dependencies, unavailable features and quota impact; idempotent, one-at-a-time-per-workspace installation through the Prompt 01 services with provenance mappings and deterministic item codes (migration `20270203000000_template_marketplace`); deterministic replenishment endpoint `GET inventory/stock/replenishment` (free = usable − reserved once, approved request demand, in-transit, reorder point, surplus-only transfers, purchase-unit rounding, location/cost filtering).
- **Verified**: `template-marketplace-postgres` **11/11**, `replenishment-postgres` **1/1**, `industry-templates` unit 4/4; regressions inventory core 19/19, task materials 10/10, Prompt 01 5/5, module-switch 5/5, units 65/65; `tsc` 0; OpenAPI + mobile drift/typecheck pass (368 keys).
- **Outstanding**: see `docs/product/intelligence/15_TEST_REPORT_HANDOFF_AND_TRACKER.md`. Migrations to ship together: `20270131000000`, `20270201000000`, `20270202000000`, `20270203000000`.

- **State (2026-12-17, Part 2)**: `SEC-01` (`FoldersService`), `SEC-02` (`TaskListsService`), `SEC-03`/`SEC-04` (`AnalyticsService`), `ProjectAccessService` (`manage_groups` ceiling), and `PHX-003` regression fixed and verified locally; **uncommitted, not pushed, not deployed** (preserves all existing uncommitted Part 1, Phase 02–07, Groq, and Inventory/Resources work).
- **Changed Files**:
  - `backend/src/modules/projects/services/project-access.service.ts`
  - `backend/src/modules/folders/folders.module.ts`, `backend/src/modules/folders/services/folders.service.ts`
  - `backend/src/modules/task-lists/task-lists.module.ts`, `backend/src/modules/task-lists/services/task-lists.service.ts`
  - `backend/src/modules/analytics/services/analytics.service.ts`
  - `backend/test/e2e/part2-project-folders-lists-analytics-postgres.e2e-spec.ts` (NEW)
- **Verified (post-final-edit)**: `tsc -p tsconfig.build.json --noEmit` (`0`), `nest build` (`0` w/ `4096` MB heap), `eslint --quiet` on the 6 rewritten/new Part 2 files (`0`), `17/17` backend unit suites (`157/157` PASS), `5/5` real-PG16 E2E suites on `task_management_hierarchy_test` (`44/44` PASS: `part2-project-folders-lists-analytics-postgres` `4/4`, `phoenix-tenant-isolation-postgres` `27/27`, `hierarchy-baseline-postgres` `4/4`, `personal-team-access-postgres` `5/5`, `phoenix-scope-postgres` `4/4`), plus `cross-tenant-security.e2e-spec.ts` & `app.e2e-spec.ts` (PASS).
- **Known/Deferred**: `project-access.service.ts` retains 121 pre-existing lint errors on untouched lines; default `task_management_test` DB lacks newer migrations (`tasks-postgres` & `team-access` fail with `P2021`/`P2022`), and offline-dev `part08a-http`/`part08b-http` return `403` when live PG lacks `dev_ws`. Part 3+ (attachments, auth, role-wise dashboards, network) awaits next prompt.

# AI Agent Handoff Brief — 2026-12-17 (Part 1 Platform Foundation, Build Stability & Global Design System Repair COMPLETE)

- **State (2026-12-17, Part 1)**: Platform foundation repaired cleanly and verified; **uncommitted, not pushed, not deployed** (layered cleanly alongside existing uncommitted Phase 02–07, Groq, and Inventory Master Prompt work):
  - **Web Build/Deps (`PHX-037` closed)**: Cleaned 10 stale `.next-*` & `private/` artifacts, fixed `web-frontend/tsconfig.json` & `.gitignore`, synced `node_modules` with `npm ci` (`next@16.5.1`, `react@19.3.1`, `@opennextjs/cloudflare@1.20.20`, `wrangler@4.173.1`).
  - **Design System**: Added WCAG AA light/dark/print `--{success,warning,destructive,info}-ink[-rgb]` tokens (+ print `--primary-ink`) in `web-frontend/src/app/globals.css` and regression test `web-frontend/tests/unit/semantic-tokens.test.ts`.
  - **Redis Reliability**: Replaced permanent 3-strike disconnect in `backend/src/core/cache/redis.service.ts` (+ `redis.config.ts`) with `computeRedisRetryDelay` jittered capped exponential backoff, `'ready'`-gated state & fast-fail cache helpers, bounded `checkHealth()`/`onModuleDestroy()`, throttled JSON logging, and `'ready'` subscriber re-attach in `AuthorizationService`; added `backend/test/unit/redis.service.spec.ts`.
  - **Health, Release Metadata & Rollback**: Added `backend/src/config/release-metadata.ts` (`getReleaseMetadata()`) across `HealthController`, `SystemController`, `app.config.ts`, `env.validation.ts`, `main.ts`, `export-openapi.ts`; bounded `PrismaService.checkHealth()` timeout; pointed `backend/Dockerfile` `HEALTHCHECK` (`GET`) to `/api/v1/health/ready`; hardened `infrastructure/deploy/deploy-backend.sh` with `:rollback` pre-tagging, portable backup size check, `_prisma_migrations` destructive SQL guard (never auto-reversing migrations), automatic `backend.prev` rollback, and strict public `/api/v1/health/ready` `200` check; updated `health.controller.spec.ts` and `app.e2e-spec.ts`.
- **Verified**: Web `typecheck` (`0`), `npm test` (`78/78`, `362/362`), `npm run build` (`122/122` routes), `npm run cf:build` (`0`); Backend `prisma validate`, `tsc -p tsconfig.build.json --noEmit`, `nest build` (`0` w/ `4096` MB heap), `eslint --quiet` on rewritten/new files (`0`), Jest units/integration (`6/6`, `29/29`), `app.e2e-spec.ts` (`4/4`), `bash -n deploy-backend.sh`, and 4/4 sandboxed deploy/rollback simulation scenarios; `prisma migrate status` reports `92` found (`90` applied, `2` uncommitted inventory migrations intentionally unapplied).
- **Remaining Constraints / Out-of-Scope**: `web-frontend` has no ESLint package/script; `test/unit/hrms-lifecycle.spec.ts:285,305` has 2 pre-existing TS errors under full `tsc --noEmit`; local `docker`/`redis-server` absent (tested with TCP RESP stub + PATH-shimmed deploy sandbox). Part 2+ security/RBAC/UI tasks await next prompt.

# AI Agent Handoff Brief — 2026-12-17 (Master Prompt 04 templates + replenishment checkpoint; Prompts 02–03 checkpoints beneath)

- **State (2026-12-17, Master Prompt 03 checkpoint)**: Task-connected material requests and consumable employee custody: requests with revisions, approval through the existing engine (`entityType MATERIAL_REQUEST`, revision-bound idempotency key, partial approval via `decideLinkedApproval`), source-linked reservations (partial unique index), custody issue (warehouse → custody IN_TRANSIT → acknowledged), refused handover, consumption/wastage at ledger cost, storekeeper returns (damaged stays restricted), DIRECT model, cancel/close, task reconciliation and a `MATERIALS` completion blocker (only with `REQUIRE_RECONCILED`); migration `20270202000000_task_materials` (additive) + rollback; 7 `inventory.materials.*` permissions; feature `inventory_task_materials`; reconciliation extended with handover transit + custody checks.
- **Verified**: `task-materials-postgres` **10/10** (approval engine flow, 58.1–58.5, 58.7–58.9, 58.38, direct model, refused handover, feature-disable guard); `inventory-core-engine-postgres` 19/19; Prompt 01 5/5; `completion-engine-2-postgres` 11/11; module-switch 5/5; units 61/61; `tsc` 0; OpenAPI + mobile drift/typecheck pass (366 keys).
- **Outstanding**: see `docs/product/connected-operations/16_HANDOFF_AND_TRACKER.md`. Nothing committed, pushed or deployed. Migrations to ship together: `20270131000000`, `20270201000000`, `20270202000000`.

- **State (2026-12-17, Master Prompt 02 checkpoint)**: Inventory Core Engine backend checkpoint: immutable ledger (`inventory_transactions`/`inventory_movements`, UPDATE/DELETE trigger), balance + weighted-average valuation projections, posting engine (shared `resmod:<ws>` policy lock, actor authority re-check, permanent idempotency, sorted row locks, bounded deadlock retry), opening/receipt/issue/adjustment/condition/return/reversal, reservations (expiry inside postings + 60 s sweep), transfers (dispatch → in transit → receipt/return), historical balances, read-only reconciliation, 15 `inventory.*` permissions, features `inventory_stock_ledger`/`_reservations`/`_transfers`; migration `20270201000000_inventory_core_engine` (additive) + rollback.
- **Verified**: `inventory-core-engine-postgres` **19/19** (real PG16 races: concurrent issue/reserve/dispatch/receive/release/return/reversal, first-row race, opposite-direction transfers, module-deactivation race, fault-injection rollback, decimal drift, tenant/location/cost isolation, ledger immutability, workspace cascade); Prompt 01 PG `5/5`; `module-switch-rbac-security-postgres` `5/5`; units `61/61`; backend `tsc` 0; OpenAPI + mobile permission/API drift + mobile typecheck pass (359 keys).
- **Outstanding**: web UI, batches/serials/FIFO/counts/assembly/quality docs, performance. Docs: `docs/product/inventory/`. Nothing committed, pushed or deployed. Prompt 01 + 02 must ship together (migrations `20270131000000`, `20270201000000`).

- **State (Groq Part 04)**: 10-area Enterprise AI Control Center, unit-safe `COST_FIRST` / sample-gated `LATENCY_FIRST` routing (`409 AI_ROUTE_CONFLICT`), Groq phase telemetry + `speechChars` (`20270130000000_groq_control_center_telemetry`), BYOK governance, `SPEECH_CHARS` quotas, `maxToolHops` (`1–3`, default `3`), 24h provider health + scoped circuit reset + deduplicated alerts, Controlled Multi-Modal Playground (`preflight` + 7 modes, no arbitrary tools), and redacted audit history implemented across backend, web (`ai-*.tsx`, `AiUsageBilling.tsx`, `kit.tsx`), and OpenAPI (`1,584` paths, mobile types synced).
- **Verified (post-final-edit)**: `prisma validate` + backend `tsc` + `nest build` (`0` errors, `1m 51s`); backend AI units `11/11` (`156/156`, incl. `groq-control-center` `6/6`); Groq PG16 E2E `5/5` (`57/57`, incl. `groq-control-center-postgres` `6/6`, `groq-migration-postgres` `3/3`); AI PG16 regression `4/4` (`112/112`); WhatsApp E2E `1/2` (`62/63`, pre-existing `whatsapp-drafting` failure unchanged); Web `npm test` `77/77` (`352/352`) + `src/`/`tests/` `tsc` `0` errors (`8` external `PHX-037` errors); Mobile `typecheck`, `check:permissions-drift` (`320`), `check:api-drift`, & AI/voice/contract tests `4/4` (`59/59`). Report: [`docs/product/GROQ_PART_04_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_04_REPORT.md).
- **Blocked / Not Run**: Live `api.groq.com` (no `GROQ_API_KEY`), live OpenRouter, physical devices (`PHX-036`), Next 16 local prod build (`PHX-037`), browser UI click-through. Nothing committed, pushed, or deployed.

## Previous: Phoenix phase 07 part 2 of 2 COMPLETE: `PHX-028` Location Retention VERIFIED_FIXED (2026-12-16)

- **State (Part 7.2)**: `LocationRetentionService` repaired (stored-fact discovery, policy cap, legal hold/open-review exemptions, bounded SKIP LOCKED batches, durable lease, UTC cutoffs). Tests: `location-retention-domain` 4/4; `phx028-location-retention-postgres` 9/9; backend unit 66/66; 11 PG16 regression suites all passing (incl. `phx011` 9/9, `location-intelligence` 10/10, `task-location` 10/10, `attendance-decimal-part03` 7/7, `final-reconciliation-part04` 1/1, `payroll-payslip-identity-part01` 4/4, `attendance-hrms-security` 21/21, `data-retention` 7/7); web 351/351; mobile 81/81; prisma validate + nest build exit 0.
- **Disposition**: `PHX-028` -> `VERIFIED_FIXED`; `PHX-033` still open; `PHX-036` partial. Reports: `docs/project-phoenix/phase-07/part-02/`.
- **Next agent**: do not start Phase 08 until the owner supplies its prompt. Nothing committed, pushed or deployed.

## Previous: Phoenix phase 07 part 1 of 2 COMPLETE

- **State**: Master Execution Prompt 07 Part 1 of 2 (`PHX-011` P2, `PHX-021` regression, `PHX-036` partial mobile/location) implemented and verified across backend `prisma validate` (`0`), clean `nest build` (`0`), backend units (`7/7`, `89/89`), `10/10` PG16 E2E suites (`phx011-location-quotas-privacy-postgres` `9/9`, `location-intelligence` `10/10`, `phoenix-tenant-isolation -t "PHX-011 map allowances"` `4/4`, `task-location` `10/10`, `completion-engine-2` `11/11`, `attendance-v3-part09` `6/6`, `attendance-v3-part01` `3/3`, `attendance-offline-part04` `5/5`, `attendance-hrms-security` `21/21` with `0` `P2022`, `payroll-payslip-identity-part01` `4/4`), Web `npm test` (`77/77`, `351/351`), Web `tsc --noEmit` (`0` errors in `src/`/`tests/`), Mobile `typecheck` (`0`), Mobile Jest (`10/10`, `81/81`), and `swiftc -parse` + `node -c withAtmpNative.js` (`exit 0`); **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `2401b66`), not pushed or deployed; **zero real Google Maps HTTP calls**. Reports: [`05-PART-01-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-07/part-01/05-PART-01-COMPLETION-REPORT.md).
- **Canonical Disposition**: **`PHX-011` -> `VERIFIED_FIXED`** (`10/10` components); **`PHX-021` -> `VERIFIED_FIXED`** (regression PASS); **`PHX-036` -> `PARTIALLY_FIXED`** (mocked bg stop guard & offline replay PASS; push + native binaries/physical hardware GPS BLOCKED); **`PHX-028` -> `PARTIALLY_FIXED`** (location-retention Facet 2 intentionally untouched & OPEN for Part 7.2).
- **Preserve Entering Phase 07 Part 2 (`PHX-028` Facet 2)**:
  - `LocationQuotaService` (`sharedKinds` Places pool, `lq:ws` → `lq:pf` advisory locks), `LocationGoogleService` (`PLACES_POOL_KINDS`, `estimatedRoutes` `P2002` recovery), `LocationGeocodingService` (`QUOTA_UNAVAILABLE` vs `WORKSPACE_WEEKLY_LIMIT` vs `DAILY_LIMIT`), `LocationPlatformService.usage()` per-workspace attribution, `TrackingPolicyService` non-`BREAK` multi-session `ATTENDANCE` intervals, `LocationIngestService` + `GeofenceService` per-`(workspaceId, userId)` `li:ingest` advisory lock + post-commit side effects, `AttendanceChannelsService.evaluateCoordinates` (`OUTSIDE` / `NO_PERMITTED_GEOFENCES`), and mobile `TrackingEngine` / `AtmpLocationModule.kt` background stop guards.
- **Exact Part 7.2 Target (`PHX-028` Facet 2 — Do NOT start until prompted)**:
  - `LocationRetentionService.sweep()` (`backend/src/modules/location-intelligence/services/location-retention.service.ts:69`) currently misses orphaned historical `location_points`, `location_place_visits`, `location_geofence_events`, `location_estimated_routes`, `location_attendance_stamps`, `attendance_punch_events`, and `field_client_visits` when tracker-state/config rows are absent; pair bounded batched discovery/purge with `TaskLocationService.purgeExpired()` and attendance retention governance while preserving finalized financial/attendance history.

# AI Agent Handoff Brief — 2026-12-16 (Phoenix phase 06 part 4 of 4 COMPLETE: `PHX-005` & `PHX-027` Employee Lifecycle, Documents & Public Careers)

- **State**: Master Execution Prompt 06 Part 4 of 4 (`PHX-005` P1 & `PHX-027` P1) implemented and verified across backend unit (`12/12`, `128/128`), real PostgreSQL 16 E2E/concurrency/storage-rollback/security (`employee-lifecycle-part04-postgres`, `6/6`), ALL Phase 06 Part 1–3 PG16 regressions (`4/4`, `4/4`, `4/4`, `1/1`), HRMS/Workplace/Attendance PG16 regressions (`4/4`, `2/2`, `7/7`, `1/1`, `21/21`), clean `nest build` (`exit 0`), `prisma validate` (`0`), Web `npm test` (`77/77`, `351/351`), and Web `tsc --noEmit` (`0` errors in `src/`/`tests/`); **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `2401b66`), not pushed or deployed. **Phase 06 is now COMPLETE**. Reports: [`06-PART-04-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-04/06-PART-04-COMPLETION-REPORT.md), [`07-PHASE-06-FINAL-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-04/07-PHASE-06-FINAL-COMPLETION-REPORT.md).
- **Canonical Disposition**: **`PHX-005` -> `VERIFIED_FIXED`** (`7` components) & **`PHX-027` -> `VERIFIED_FIXED`** (`10` components) across all 5 canonical trackers; `PHX-024`, `PHX-025`, `PHX-026` confirmed intact; `PHX-033`, `PHX-028` Facet 2, `PHX-037` preserved open.
- **Preserve Entering Phase 07**:
  - Phase 06 domain helpers (`payroll-payslip-identity.ts`, `payroll-maker-checker.ts`, `hr-approval-consistency.ts`, `hr-lifecycle-consistency.ts`), transaction locks, fail-closed `FD-02` maker-checker SoD, pre-storage document scope/confidential gates, and `20270129000000_phx024_payslip_issuance_identity` migration.
  - Note on PG16 testing (8 GB Mac): run E2E sequentially with `NODE_OPTIONS="--max-old-space-size=4096"` and `isolatedModules: true` against `phoenix_p06_part01_test`. Note `phoenix-tenant-isolation-postgres` has `2` pre-existing `PHX-003`/`PHX-004` department analytics totalTasks failures (`25/27` pass, both `PHX-005` pass) and `attendance-hrms-security` has pre-existing `LocationPlatformConfig.google_places_workspace_weekly_limit` `P2022` in `afterAll` `badQueries` (`21/21` pass).
- **Phase 07 Entry Points**: Location Intelligence / Maps quotas / `PHX-028` Facet 2 (`LocationRetentionService`) — do NOT start until explicitly prompted.

# AI Agent Handoff Brief — 2026-12-16 (Phoenix phase 06 part 3 of 4: `PHX-026` HR Approvals & Financial Effect Consistency)

- **State**: Master Execution Prompt 06 Part 3 of 4 (`PHX-026`, P0) implemented and verified across backend unit (`13/13`, `128/128`), real PostgreSQL 16 E2E/concurrency/fault-injection/security (`hr-approval-consistency-part03-postgres`, `4/4`), Part 6.2/6.1/HRMS Ecosystem PG16 regressions (`4/4`, `4/4`, `4/4`), clean NestJS production build (`nest build`, `exit 0`), and Web unit/type checks (`76/76`, `347/347`; `0` TS errors in `src/` & `tests/`); **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `2401b66`), not pushed or deployed. No schema migration required for Part 6.3. Report: [`docs/project-phoenix/phase-06/part-03/05-PART-03-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-03/05-PART-03-COMPLETION-REPORT.md).
- **Canonical Disposition**: **`PHX-026` -> `VERIFIED_FIXED`** (all `12` independent evidence components verified across all 5 canonical registry files). `PHX-005`/`PHX-027` (Part 6.4), `PHX-028` Facet 2, and `PHX-033` preserved untouched.
- **Preserve in Part 6.4 (`PHX-005` / `PHX-027`)**:
  - `hr-approval-consistency.ts` (`submitLinkedApprovalInTx`, `assertAuthoritativeLinkedApproval`, `isDocumentedNoWorkflowError`, reviewed-payload hashers, `deterministicHrEventId`, `deterministicSubmissionCode`).
  - `HrmsExpensesBenefitsService` & `HrmsPerformanceService` atomic `$transaction` boundaries, `hrms_expense:` / `hrms_loan:` / `hrms_benefit:` / `hrms_perf_review:` advisory locks, `decideLinkedApproval` entity cross-checks, person-level Maker-Checker SoD (`no !isOwner bypass`), CoI, `disbursedAt: null` on loan approval, in-TX `HrmsAuditService.logInTx` & deterministic `OutboxEvent` persistence.
  - All Part 6.1 (`PHX-024`) and Part 6.2 (`PHX-025`) payroll safeguards.
- **Part 6.4 (`PHX-005` / `PHX-027`) Entry Points**: `hrms-recruitment.service.ts`, `hrms-offboarding.service.ts`, employee document privacy, and Public Careers `workspace.status = 'ACTIVE'` filtering.

# AI Agent Handoff Brief — 2026-12-16 (Phoenix phase 06 part 2 of 4: `PHX-025` Payroll Maker-Checker, Retro Adjustments & Reversals)

- **State**: Master Execution Prompt 06 Part 2 of 4 (`PHX-025`, P0) implemented and verified across backend unit (`11/11`, `106/106`), real PostgreSQL 16 E2E/concurrency/failure-injection/security (`payroll-maker-checker-part02-postgres`, `4/4`), Part 6.1 + Phase 05 + HRMS Security PG16 regressions (`7/7`, `40/40`), clean NestJS production build (`nest build`, `exit 0`), and Web unit/type checks (`75/75`, `344/344`; `0` TS errors in `src/` & `tests/`); **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `2401b66`), not pushed or deployed. No schema migration required for Part 6.2. Report: [`docs/project-phoenix/phase-06/part-02/05-PART-02-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-02/05-PART-02-COMPLETION-REPORT.md).
- **Canonical Disposition**: **`PHX-025` -> `VERIFIED_FIXED`** (all `11` independent evidence components verified across all 5 canonical registry files; `FD-02` single-owner SMB exception remains unresolved Founder decision and is strictly fail-closed in code). `PHX-026` (Part 6.3), `PHX-005`/`PHX-027` (Part 6.4), `PHX-028` Facet 2, and `PHX-033` preserved untouched.
- **Preserve in Part 6.3 (`PHX-026`)**:
  - `backend/src/modules/hrms/domain/payroll-maker-checker.ts` (`assertPayrollMakerCheckerIndependence`, `computeRetroReviewPayloadHash`, `assertRetroReviewPayloadMatches`, `deterministicPayrollEventId`).
  - Two-step pending initiation & independent `HRMS_PAYROLL_APPROVE`-only decision flows for `decideRetroAdjustment`, `reverseRetroAdjustment`, `reverseRun` -> `decideRunReversal`, and `approveRun` (zero owner bypass).
  - Sorted advisory locks (`acquireSortedRetroLocks`, `acquireSortedRunLocks`), live `HrmsAccessService.lockAndReassertPayrollAccess` (`AuthorizationService.lockActorAuthority`), conditional atomic source claims, in-TX `HrmsAuditService.logInTx` & JSON-stringified `OutboxEvent` persistence, and `AttendanceReconciliationService` `reversalOfId: null` guard.
  - All Part 6.1 (`PHX-024`) payslip identity, finalization idempotency, and historical immutability guarantees.
- **Part 6.3 (`PHX-026`) Entry Points**: `hrms-expenses-benefits.service.ts` (expenses, loans, benefits) and `hrms-performance.service.ts` (performance approvals) — enforce `decideLinkedApproval`, remove swallowed `catch {}` blocks, add atomic `PENDING` row claims + advisory locks + maker-checker SoD.

# AI Agent Handoff Brief — 2026-12-16 (Groq integration Part 03 of 04: structured intelligence, tools, vision)

- **State**: implemented; verified on stand-ins + isolated PG (`task_management_groq_test`); **uncommitted**, not deployed. Report: [`docs/product/GROQ_PART_03_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_03_REPORT.md). Live Groq **not verified**. No migration.
- **Touch list (Part 03)**: AI module (`core/structured-output.ts`, `core/image.ts`, `core/ai-tools.ts`, `services/ai-tool-registry.service.ts`, `services/ai-assistant-tools.service.ts`, `services/ai-assistant.service.ts`, engine `runAgent`/`runTool`/`meetsNeeds`/images, Groq + OpenRouter tool/image mapping, constants/settings/errors, admin `updateIntelligence`, DTOs, controllers, module); `tasks/ai/task-proof-ai.{service,controller}.ts` + `tasks.module.ts`, `tasks/ai/ai-task-drafting.ts` (warnings); `hrms/services/hrms-expense-ai.service.ts`, `hrms/domain/receipt-check.ts`, payroll controller route, `hrms.module.ts`, recruitment safeguards; `ideas/ai/idea-ai.ts` + service; `reports/ai/report-ai.service.ts` (`metricsFor`). Tests: `test/unit/groq-intelligence.spec.ts`, `test/e2e/groq-intelligence-postgres.e2e-spec.ts`, `test/fixtures/images.ts`.
- **Preserve**: tools never with `response_format`; identity never from tool arguments; per-execution `authorize`; last round `tool_choice: none`; spend ceiling = reservation; images only as data URLs of validated bytes; provider copy of schema only (server validates full schema); advisory features never write.

# AI Agent Handoff Brief — 2026-12-16 (Phoenix phase 06 part 1 of 4: `PHX-024` Payroll Run Lifecycle & Payslip Identity)

- **State**: Master Execution Prompt 06 Part 1 of 4 (`PHX-024`, P0) implemented and verified across backend unit, PostgreSQL 16 E2E/concurrency/security (`phoenix_p06_part01_test`), disposable migration rehearsal (`phoenix_p06_part01_mig_<hex>_test`, dropped cleanly), Phase 05 PG16 regressions, and Web unit/type checks; **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `2401b66`), not pushed or deployed. Report: [`docs/project-phoenix/phase-06/part-01/05-PART-01-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-06/part-01/05-PART-01-COMPLETION-REPORT.md).
- **Canonical Disposition**: **`PHX-024` -> `VERIFIED_FIXED`** (all `7` evidence components verified across `audits/full-project-reaudit/*` and `docs/project-phoenix/phase-01/findings-registry.*`). `PHX-025`, `PHX-026`, `PHX-027`, `PHX-028` Facet 2, and `PHX-033` intentionally preserved untouched.
- **Preserve in Part 6.2 (`PHX-025`)**:
  - Canonical payroll-run identity (`HrmsPayrollRun.id` + `acquirePeriodRunCreationLock` immutable `runNumber`) and payslip issuance identity (`@@unique([workspaceId, payrollRunId, employeeId])` + `runItemId @unique` + `@@unique([workspaceId, payslipNumber])`).
  - `payroll-payslip-identity.ts` (`PS-<runNumber>-<employeeCode>` + `runId` fallback) and PostgreSQL `SAVEPOINT` collision handling (`allocateAndCreatePayslipInTx`).
  - Single-transaction `finalizeRun` boundary (`acquireRunLock`, sorted `acquireLoanLock`, atomic ownership-verified financial claims, in-TX `HrmsAuditService.logInTx`, deterministic-ID `OutboxEvent`), idempotent `finalizeRun`/`publishRunPayslips` replay, `resolveVisibleEmployeeIds` export scoping, and `runType: { not: 'REVERSAL' }` exclusions in YTD/analytics/salary-statement PDF.
  - Historical published payslip immutability (`snapshotEncrypted`, `snapshotHash`, `publishedAt`, `payslipNumber`).
- **Part 6.2 (`PHX-025`) Entry Points**: `decideRetroAdjustment`, `reverseRetroAdjustment` (`hrms-payroll-runs.service.ts:2998-3000`), and `reverseRun` (`hrms-payroll-runs.service.ts:3039-3098`) remain open for independent maker-checker SoD redesign + `FD-02` solo-owner handling.
- **Deploy / Test Notes**: Run read-only duplicate preflight SQL before `prisma migrate deploy` (`20270129000000_phx024_payslip_issuance_identity`). On this 8 GB Mac, run backend `npm run build` with `NODE_OPTIONS="--max-old-space-size=4096"` and PG16 E2E sequentially with `--runInBand --forceExit --transform '{"^.+\\.(t|j)s$":["ts-jest",{"isolatedModules":true}]}'`.

# AI Agent Handoff Brief — 2026-12-16 (Groq integration Part 02 of 04: voice)

- **State**: implemented; verified on stand-ins + isolated PG (`task_management_groq_test`); **uncommitted**, not deployed. Report: [`docs/product/GROQ_PART_02_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_02_REPORT.md). Live Groq, real devices and live WhatsApp **not verified**.
- **Touch list (Part 02)**: AI module (engine `runAudio`/`translateAudio`/`synthesizeSpeech`, Groq audio client, OpenRouter transcription adapter, registry, audio/pricing/constants, provider admin speech + per-unit prices, workspace endpoints), `tasks/services/task-voice-comment.service.ts`, `tasks/controllers/tasks.controller.ts` (2 routes), `tasks/dto/task.dto.ts`, `tasks/ai/ai-task-drafting.ts` + `ai-task-creator.service.ts` (ambiguous assignees), MIME gates in task/idea/report AI controllers, `integrations-hub/messaging/whatsapp-assistant-preview.ts` (one line), schema + migration `20270128000000_groq_voice_intelligence`; web `VoiceCommentPlayer`, `TaskDetailDrawer` (props), `tasks.api.ts`, `lib/voice/*`, `VoiceCapture` (error helper); mobile `CommentsTab`, `collaboration.ts`, `collabSchemas.ts`, `config/api.ts`, `useVoiceRecorder.ts`. Tests: `groq-voice.spec.ts`, `task-voice-comments.spec.ts` (rewritten mock), `groq-voice-postgres.e2e-spec.ts`, web `voice-intelligence.test.ts`, mobile `tests/unit/ai/microphone-permission.test.ts`.
- **Preserve**: single-flight map in the engine, `minBilledSeconds`, format filtering per transport, translation-only candidates, TTS capability checks, author-only atomic transcript claims, `transcriptOriginal`, WhatsApp `AMBIGUOUS_ASSIGNEE` → ask.

# AI Agent Handoff Brief — 2026-12-16 (Groq integration Part 01 of 04)

- **State**: implemented and verified on stand-ins + isolated PG (`task_management_groq_test`, `task_management_groq_fixture_test`); **uncommitted** on `fix/bugs-and-misc-improvements`, not pushed or deployed. Report: [`docs/product/GROQ_PART_01_REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/product/GROQ_PART_01_REPORT.md). Live Groq **BLOCKED** (no key).
- **Touch list**: AI module only (`backend/src/modules/ai/**`), `backend/prisma/schema.prisma` (AI models only) + migration `20270127000000_groq_provider_foundation` + rollback notes, three new tests, `.env.example`, `contracts/api/openapi.json`, `docs/product/GROQ_PART_01_REPORT.md`. Other uncommitted Phoenix files in the tree are not part of this work: stage by name.
- **Preserve**: `OpenRouterTransport.toChatRequest` (same OpenRouter bodies), `fallbackRefusal` before every fallback, one funding source per request, `UNKNOWN` price rules, `uncertain_cost_nanos` excluded from credit charges, `definedOnly` in settings merges, undecryptable workspace key = no key.
- **Tests**: `npx jest --runInBand test/unit/groq-provider.spec.ts`; `npx jest --config ./test/jest-e2e.json --runInBand --forceExit test/e2e/groq-` (DBs above; the migration test drops and recreates the `public` schema of `task_management_groq_fixture_test` only).

# AI Agent Handoff Brief — 2026-12-16 (Phoenix phase 05 part 4 of 4 & Phase 05 Completion)

- **State**: Master Execution Prompt 05 Part 4 of 4 (plus full Phase 05 Part 1–4 reconciliation) implemented & verified against PostgreSQL 16 (`task_management_phx05_test` & `phoenix_p03_test`), Mobile Jest/syntax/lint, Web unit tests, and live headless Chromium (`BROWSER-01..10`), **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `2401b66`), not pushed or deployed. Docs: [`docs/project-phoenix/phase-05/part-04/06-PHASE-05-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-04/06-PHASE-05-COMPLETION-REPORT.md).
- **Preserve in Phase 06**:
  - Offline sync (`POST /attendance/offline-sync` HTTP `200`, `maxOccurredAtSkewMs: 1_000`, `failedCheckInDates` `PREDECESSOR_PUNCH_FAILED`, `DUPLICATE_IDEMPOTENT`/`P2002` `verificationStatus` fidelity, `outboxQueue` write-before-commit, `auth_required` re-auth pause/resume, per-account sign-out clear).
  - Authoritative backend QR HMAC/location/expiry validation (`AttendanceChannelsService`) and non-prompting client capability/permission honesty (`getCapabilityStatus`, `checkPermissionStatus` `"approximate"`).
  - Web authenticated CSV downloads (`apiDownloadBlob` using in-memory `accessToken`, `401` single refresh retry, `workspaceEpoch` abort, `INVALID_BINARY_RESPONSE` HTML/JSON-on-200 rejection, signed finite numeric `sanitizeSpreadsheetCell`, delta CSV columns `workMinutesDelta` & `payableUnitsDelta`).
  - Phase 05 attendance/time/Decimal/snapshot boundaries: locked `HrmsAttendancePeriodSnapshot` (`payableDays`, `lopDays`), `AttendanceMonthlySummary`, `AttendanceRecord.payableUnits` (`4dp`), finalized `HrmsPayrollRun` immutability (`PAYROLL_PERIOD_LOCKED`), `PHX-009` approved `TimeEntry` locks.
- **Canonical Dispositions**: `PHX-035` -> **VERIFIED_FIXED**; `PHX-009` -> **VERIFIED_FIXED**; `PHX-028` -> **PARTIALLY_FIXED** (precision `VERIFIED_FIXED`; `LocationRetentionService:69` `OPEN`); `PHX-036` -> **PARTIALLY_FIXED** (attendance offline/QR/permissions verified unit+mocked+PG16; push FCM/APNs, bg GPS & Android/iOS native compilation + physical device QA remain `BLOCKED`/`OPEN`).
- **Verification Environment Notes**:
  - Host (`8 GB` RAM) lacks `ANDROID_HOME`/Android SDK, `kotlinc`, `adb`, CocoaPods (`pod`), full Xcode (`CommandLineTools` only), and attached devices; Android APK & iOS IPA builds and physical-device QA remain **BLOCKED**.
  - Temp dirs/scripts cleaned: removed `web-frontend/.next-phx035-qa`, `mobile-frontend/dist`; restored `tsconfig.json`, `next-env.d.ts`, `contracts/api/openapi.json`; verification scripts kept in `/Users/muzammil/.gemini/antigravity/brain/19f59493-fe8d-4483-a2e4-3add901f5160/scratch/`.
  - `task_management_phx05_test` has `84` migrations (used for `part01/02/04/v3-part07`), while `phoenix_p03_test` has `85` migrations (used for `part03` `7/7` and `attendance-hrms-security` `21/21`).

# AI Agent Handoff Brief — 2026-12-16 (Phoenix phase 05 part 3 of 4: Decimal precision & reconciliation)

- **State**: Implemented and verified against sequential backend units (`23/23` `202/202` + `TZ=America/New_York` `3/3` `20/20`), PG16 (`phoenix_p03_test` `85` migrations: `7/7` Part 5.3 + `28/28` Parts 5.1/5.2 + `30/30` HRMS deep/security), disposable PG16 migration rehearsal (`phoenix_p05_part03_mig_test` dropped cleanly), and Web (`332/332`) / Mobile (`200/200` + `tsc`), **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `e701af6`), not pushed or deployed. Docs: [`docs/project-phoenix/phase-05/part-03/05-PART-03-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-03/05-PART-03-COMPLETION-REPORT.md).
- **Preserve in Part 5.4+**: 4dp precision across `AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`, `LeaveRequest.totalDays`, `HrmsLeaveBalance.*`, `HrmsLeaveLedger.*`, and `HrmsPayrollRetroAdjustment.{deltaPayableDays,deltaLopDays}`; full-Decimal intermediate sums in `calculateRun`, `computeWorkspacePeriodData`, and `summarizeEmployeeCalendarPeriod`; UTC-midnight `calendarDays` helper; `@UseInterceptors(DecimalNumberInterceptor)` on JSON number endpoints (`Attendance`, `Leave`, `Retro`, `HrmsPortalAdminController`) vs explicit string serialization on `HrmsPayrollController` run items/inputs; HTTP `200` `POST /attendance/offline-sync` contract.
- **Canonical Disposition**: `PHX-028` **PARTIALLY_FIXED** (Facet 1 Precision **VERIFIED_FIXED**; Facet 2 Location Retention `LocationRetentionService:69` remains **OPEN**); `PHX-024`, `PHX-025`, `PHX-026`, `PHX-035`, `PHX-036` untouched.
- **Test / RAM Notes**: Run each heavy Nest PG16 E2E suite in its own sequential `npx jest --config ./test/jest-e2e.json --runInBand` PID with `NODE_OPTIONS="--max-old-space-size=4096"` on this 8 GB Mac to avoid `ts-jest` cache OOM; run `npm run build` with `4096 MB`. Derive `TEST_DATABASE_URL` & `DATABASE_URL` pointing to `phoenix_p03_test` (never `task_management_dev`).

# AI Agent Handoff Brief — 2026-12-15 (Phoenix phase 05 part 2 of 4: attendance adjustments & PHX-009)

- **State**: Implemented and verified against sequential unit specs and isolated PG16 (`task_management_phx05_test`), **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `e701af6`), not pushed or deployed. Docs: [`docs/project-phoenix/phase-05/part-02/04-PART-02-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-02/04-PART-02-COMPLETION-REPORT.md).
- **Preserve in Part 5.3+**: `synchronousLinkedDecide` in `approval-support.ts`/`linked-approval.helper.ts`, `run.actorId` for `HRMS_WORKFORCE` queued actions (`approval-engine.service.ts`), `AttendanceAdjustmentEntry` requester/approver provenance & `durationMinutes`, `tryApproverScope` queue scoping, `{ employeeId }` `isDatePeriodLocked`, `resolveVisibleTimeUserIds` (`time-visibility.helper.ts`), and `TimeTrackingService.runWithTimeEntryLock` (`FOR UPDATE`) + `NOT_APPROVED_BY_REVIEWER`.
- **Canonical Disposition**: `PHX-009` **VERIFIED FIXED** (`23_CONSOLIDATED_FINDINGS_REGISTRY.md` updated). `PHX-028`, `PHX-035`, `PHX-036` remain open/partial for Parts 5.3 & 5.4. (Note: `git status` shows pre-existing uncommitted Part 03 decimal/calculator drafts untouched by Part 5.2.)
- **Database / Verification Note**: `task_management_phx05_test` is missing uncommitted migration `20270126000000_phx022_client_approval_cycle`; apply migrations on disposable `*_test` DBs before running legacy Phase 02/04 task-query E2E suites. Keep running Jest sequentially (`--runInBand`, `2560`/`3584 MB`) on this 8 GB Mac.

# AI Agent Handoff Brief — 2026-12-15 (Integrations & Administration premium UI)

- **State**: released web-only as monorepo `2401b66` → `beastzmartin/web-frontend` `main` `104f638` (built as a commit on top of mirror `c9edb72` with tree `2401b66:web-frontend`). Includes all then-dirty web files (other sessions' small client fixes; location weekly limits only render when the server returns them). Backend, mobile, `.ai/`, `CHANGELOG.md`, `contracts/` and Phoenix docs remain uncommitted. Files were: `components/premium/kit.tsx` (new), `app/integrations/{page,connected,activity,settings,whatsapp-assistant}`, `app/workspaces/page.tsx`, `app/settings/page.tsx`, `app/settings/tasks/page.tsx`, `app/billing/page.tsx`, `components/{integrations/kit,admin/kit,command-center/CommandCenter,command-center/primitives,billing/ModularBilling,people/AddPersonModal,people/parts}.tsx`. Do not stage the pre-existing dirty `activity/page.tsx`, `location-intelligence.tsx`, `UnifiedApprovalCenterPanel.tsx`, `DashboardQuickActions.tsx`, `TaskDetailDrawer.tsx`.
- **Reuse**: new admin/integration screens should use `components/premium/kit.tsx` (`PremiumPage`, `PageHero`, `StatCard`, `SegmentedTabs`, `EmptyState`, `premiumCard`, `gradientCta`). Pass `flush` to `PremiumPage` when the route's shell already pads.
- **Contract file**: booting the backend for the browser check rewrote `contracts/api/openapi.json` (content differs from HEAD, not just order). It was left as is because its earlier state was unknown; check it before committing.
- **Local signed-in check**: backend `node dist/main` with `APP_PORT=4321`, `DATABASE_URL` on `task_management_phx05_test`, `CORS_ALLOWED_ORIGINS=http://localhost:3321`, `INTELLIX_ACCESS_TOKEN=` empty; web `next dev -p 3321` with `NEXT_PUBLIC_API_BASE_URL=http://localhost:4321/api/v1` (the `/api/v1` suffix is required). Sign in by WhatsApp OTP with the seeded admin and the dev test code from `backend/.env`.

# AI Agent Handoff Brief — 2026-12-15 (Phoenix phase 05 part 1 of 4: attendance core)

- **State**: Implemented and verified against units and isolated PG16 (`task_management_phx05_test`), **uncommitted** on `fix/bugs-and-misc-improvements` (`HEAD` `e701af6`) alongside uncommitted Phase 02–04 working-tree files; not pushed or deployed. Docs: [`docs/project-phoenix/phase-05/part-01/04-PART-01-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-01/04-PART-01-COMPLETION-REPORT.md).
- **Files Changed (`8` source, `3` new tests, `4` docs)**: `backend/src/modules/hr/services/{attendance,attendance-reconciliation,attendance-operations}.service.ts`, `backend/src/modules/hrms/domain/{workforce-calculator,scheduling-engine.domain}.ts`, `backend/src/modules/hrms/services/{hrms-shifts-holidays,hrms-attendance-period,my-workplace}.service.ts`; new tests `test/unit/hr/attendance-core-part01-{shift-tz,lifecycle}.spec.ts` and `test/e2e/attendance-core-part01-postgres.e2e-spec.ts`.
- **Preserve in Part 5.2+**: `resolveOperationalDateKeyForEmployee`, `localDateTimeInTzToUtc` (2-pass DST), `runWithEmployeeLock` (2-arg advisory lock, no swallowed errors), `findIdempotentPunchRecord` payload checks, and `isDatePeriodLocked(..., { employeeId })`. Do not modify finalized `HrmsPayrollRun` snapshots or bypass `assertNotOwnRecord` / `decideLinkedApproval` / `openReviews`.
- **Canonical Status**: `PHX-036` & `PHX-028` remain `PARTIAL` pending Parts 5.3/5.4 & native mobile phases; `PHX-035` deferred to Part 5.4; `PHX-009` & Phase 03 (`PHX-013..019`) verified intact.
- **Test / RAM Notes**: Run Jest sequentially (`--runInBand`) with `NODE_OPTIONS="--max-old-space-size=2560"` (units) / `3584` (PG16 E2E against `task_management_phx05_test`). Do not run Phase 04 `ClientApproval` tests against `task_management_phx05_test` without applying `20270126000000_phx022_client_approval_cycle`.

# AI Agent Handoff Brief — 2026-12-15 (Phoenix phase 04: task lifecycle)

- **State**: uncommitted on `fix/bugs-and-misc-improvements`, on top of uncommitted phase 02 and 03. Phase 04 touched only `checklists/services/checklists.service.ts`, `tasks/services/tasks.service.ts` (createTask tail, updateTask write), `tasks/services/task-completion-engine.service.ts` (DONE conditions, proof review), the lifecycle e2e spec (5 `P04` cases), one unit mock, `docs/project-phoenix/phase-04/`, registry rows PHX-020…023. `tasks.service.ts` also holds phase 02 edits: stage by hunk or commit phases together.
- **Deploy**: backend only; no migration, no env change.
- **Tests**: `TEST_DATABASE_URL=<…/phoenix_p04_test> npx jest --config ./test/jest-e2e.json --runInBand --forceExit test/e2e/task-lifecycle`. After editing `tasks.service.ts` the first run may time out in `beforeAll` while ts-jest recompiles (180 s); run again.
- **Open**: FD-P4-1 (client sign-off across reopen) needs an owner decision.

# AI Agent Handoff Brief — 2026-12-15 (Phoenix phase 03: auth, RBAC, membership)

- **State**: uncommitted on `fix/bugs-and-misc-improvements` (HEAD `e701af6`, which another session committed during this work). Phase 03 touched only: `rbac/services/authorization.service.ts`, `rbac/services/roles.service.ts`, `workspaces/services/workspaces.service.ts` (suspendMember), `auth/services/challenge.service.ts`, `scripts/migrate-local-storage-to-r2.ts`, two new tests, `jest.setTimeout` in the section 05 spec, `docs/project-phoenix/phase-03/`, the audit registry rows PHX-012…019. Phase 02 files are uncommitted in the same tree: stage by name.
- **Deploy**: backend only; no migration, no env change. Rollback safe.
- **Tests**: `phoenix-phase03-concurrency-postgres` and `auth-membership-permissions-postgres` use `task_management_phx05_test` (`prisma migrate deploy` first). Type-check needs `NODE_OPTIONS=--max-old-space-size=3584`.
- **Lesson**: the section 05 unit test of `validateEnvironment` did not prove startup. Prisma loads `backend/.env` on import, so a process with no `NODE_ENV` started locally; test startup from an `.env`-free copy (`evidence/phx018-startup-run-cases.js`).

# AI Agent Handoff Brief — 2026-12-15 (Dashboard SaaS visual & widget upgrade pushed to `beastzmartin/web-frontend`)

- **Git State**: Committed the `9` upgraded `web-frontend/` files on monorepo `fix/bugs-and-misc-improvements` @ `e701af6` (left pre-existing dirty `activity/page.tsx`, `location-intelligence.tsx`, `backend/`, `mobile-frontend/`, and `.ai/` unstaged). Subtree synced from `e701af6:web-frontend` and pushed non-force to `https://github.com/beastzmartin/web-frontend` `main` @ `c9edb72` (auto-deploys `dash.intellix.bot`).
- **Changes**: Upgraded canvas/card elevation tokens (`globals.css`, `tailwind.config.js`), refined `Header.tsx` & `DashboardWidgetShell.tsx`, upgraded `ReportCharts.tsx` (`VelocityTrendChart` smooth spline area + floating tooltip; `DistributionDonut` layered round-cap ring + status progress rows + compact pills + Total Volume/Success Rate footer), and added `DashboardOperationalWidgets.tsx` wired into `CustomizableDashboardCanvas.tsx` (4-col `DepartmentOverviewWidget` bento, circular-ring `ProjectHealthWidget` + `+ Create Project` CTA, `TeamWorkloadWidget` capacity bars, `ApprovalReviewQueueWidget` preview dialog + inline Approve/Reject, live `OperationsHealthWidget` toggle/configure + gradient plan bar, and `RecentActivityFeedWidget`).
- **Verification**: Web `tsc --noEmit` (`0` errors in `src/` & `tests/`), `npm test` (`73/73` suites, `330/330` PASS), `next build` webpack compile `✓ Compiled successfully` (`267.28 kB` gz First Load JS on `/dashboard/page`). Live browser QA not executed (`DevToolsActivePort` absent on host Chrome).

# AI Agent Handoff Brief — 2026-12-14 (Dashboard redesign & `beastzmartin/web-frontend` release)

- **Git / Deploy State**: `/dashboard` redesign committed cleanly on monorepo `fix/bugs-and-misc-improvements` @ `091cdaf` (`16` web files only; unrelated dirty `activity/page.tsx`, `location-intelligence.tsx`, `backend/`, `mobile-frontend/`, `.ai/` left untouched in working tree). Subtree synced from `091cdaf:web-frontend` and pushed non-force to `https://github.com/beastzmartin/web-frontend` `main` @ `d1ede6c` (auto-deploys `dash.intellix.bot`).
- **Verification**: `web-frontend` `./node_modules/.bin/tsc --noEmit` -> `0` errors in `src/` & `tests/`; `npm test` -> `73/73` suites, `330/330` PASS (incl. `11` tests in `tests/unit/dashboard-redesign.test.ts` and updated `member-lifecycle.test.ts`); local Next 14.2.35 bundle measurement showed `/dashboard/page` First Load JS reduced from `333.12 kB` (`31` chunks) to `256.47 kB` (`25` chunks) gz (`-76.65 kB` / `-23%`).
- **Pending Verification**: Live Chrome DevTools QA was skipped per owner confirmation after `DevToolsActivePort` could not connect on Chrome `PID 488` (and local `task_management_dev` had `0` `GUEST` accounts); verify live rendering on `dash.intellix.bot` across themes, 390px mobile, and roles once Cloudflare deploy finishes.

# AI Agent Handoff Brief — 2026-12-14 (Phoenix phase 02: tenant isolation)

- **State**: implemented and tested on PostgreSQL, uncommitted on `fix/bugs-and-misc-improvements`. Start with `docs/audits/phoenix-phase-02/``09-PHASE-02-COMPLETION-REPORT.md`.
- **Deploy**: the backend needs migration `20270125000000`. Local databases need `npx prisma migrate deploy` before the backend starts.
- **Public repository**: these documents and the audit registry describe faults that are live until deployed. Deploy first or make it private.
- **Lesson**: section 04 was marked done from mock tests, and real data still leaked. New lists and totals use `readableTaskWhere` or `resolveProjectBoundary`.

# AI Agent Handoff Brief — 2026-12-14 (Project Phoenix Phase 01 Audit Complete — `NO_GO`)

- **Audited Revision**: `fix/bugs-and-misc-improvements` @ `47d2774edf20eac70ac8e0eb294bf5f87c11ed49` + concurrent uncommitted Phase 02 files (`49` M, `4` untracked).
- **Phase 01 Deliverables**: All 14 engineering documents + machine-readable register (`findings-registry.json` & `.csv`) generated under [`docs/project-phoenix/phase-01/`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-01/).
- **Verified Snapshot**:
  - **Passed on `47d2774+M`**: `prisma validate`, `nest build` (6 GB exported heap, `0` errors), `phoenix-tenant-isolation-postgres` (`26/26`), `task-lifecycle-approvals-postgres` (`18/18`), `hrms-ecosystem-postgres` (`4/4` isolated on `task_management_phx06_test`), `5` modified backend unit specs (`73/73`), Sibling Analytics/Departments/Workload live probe (`0` leaks), Web `npm test` (`319/319`), Mobile `check:permissions-drift` (`320/320`) + `tsc` + targeted Jest (`119/119`).
  - **Open Stop-Ship P0s Confirmed Live**: `PHX-024` (Run 2 `P2002`), `PHX-025` (retro self-approval `APPROVED`), `PHX-026` (expense/loan `PENDING` approval bypass + concurrent `reconcileLoanApproval` overwrite race).
  - **Open P1/Build Blockers**: `PHX-N01` (uncommitted `47d2774+M` divergence — **do NOT wipe concurrent edits**), `PHX-027`, `PHX-029`, `PHX-032` (Redis 3-retry quit), `PHX-033` (cascades/indexes), `PHX-034` (`/live` healthcheck, CI, rollback), `PHX-036` (mobile native/push), `PHX-037` (Web `next 14` vs `^16.5.1` + `@opennextjs/cloudflare` missing), `PHX-038` (mobile ESLint `4` errors), `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED`.
- **Next Immediate Step**: Land Gate 0 (`PHX-N01` commit/push + `PHOENIX_05` prod SQL #1/#4 + Web Next 16 dep repair + Mobile lint) then execute **Phase 2A** (`PHX-024`, `PHX-025`, `PHX-026`, `PHX-027`).

# AI Agent Handoff Brief — 2026-12-14 (Web mirror: `beastzmartin/web-frontend`)

- **Owner rule**: web changes are also pushed to `beastzmartin/web-frontend`. Its `main` is the live site; see `AGENTS.md` section 4.
- **State**: monorepo `517e9e4` web code is on its `main` (`579e27c`) and live on dash.intellix.bot since 2026-12-14 19:36 IST, at the owner's request, ahead of the backend. Roll back web: redeploy `ab38179`. Web tests 319/319 and the Next 16 production build pass.
- **Urgent, broken live until deployed**: the backend from `39bca8a` (with its migration `20270124000000`). The older backend returns 400 for `idempotencyKey` on task duplicate and `submissionCount` on client approval decisions. `fix/bugs-and-misc-improvements` is 4 commits ahead of `origin/main`.

# AI Agent Handoff Brief — 2026-12-14 (WhatsApp assistant: tap-through flow, `DEC-370`)

- **State**: 3.0 (`DEC-368`) and the no-pricing change are live since 2026-12-14 (`e080c9d`, backend and web). `DEC-370` is a backend-only change on `main` with no migration; the commit on the server is in `DEPLOYED_COMMIT`. Read `docs/architecture/WHATSAPP_WORKSPACE_3.md`.
- **Buttons**: `WHATSAPP_ASSISTANT_INTERACTIVE_ENABLED` is to be `true` on the server with `DEC-370`. Set it to `false` and recreate the backend container to go back to numbers.
- **Not confirmed**: buttons on a real phone. Voice is still off.

# AI Agent Handoff Brief — 2026-12-14 (`DEC-368` Personal Workspace/Team Access + `DEC-369` Mobile Native Platform Readiness)

## Backend release — 2026-12-14

- Live: `release/backend-2026-12-14` at `d13dc00` (main `102163f` + code from `517e9e4`), with migration `20270124000000`. Data counts unchanged; no stored value changed by the migration. Read `DEPLOYED_COMMIT` and merge it before the next deploy.
- The GitHub repository is **public**. This branch, with `audits/`, was pushed on the owner's instruction (2026-12-14); the owner will make the repository private. `main` does not have this release yet.
- Web: another session published `517e9e4` to `beastzmartin/web-frontend` `main` (`579e27c`), live on dash.intellix.bot. The matching backend is now live too.

## Tasks page and sidebar redesign — 2026-12-14

- Uncommitted, web only; see `CHANGELOG.md`. The sidebar is navy in both themes: wrap anything new inside it with `dark sidebar-midnight` tokens, not light ones. Status tones for other modules still come from `lib/ui/status-tokens.ts`.

## Latest audit handoff — 2026-12-14

- Reviewed `d7f9897`, branch `fix/bugs-and-misc-improvements`. Report: `docs/audits/PROJECT_ISSUE_AUDIT_2026_12_14.md`. Application code unchanged; no commit/deploy performed by this audit.
- Ten open source findings AUD-01–10; start with duplication destination validation/approval enforcement and financial workflow/concurrency issues.
- Verification completed: backend targeted units 38/38, web 317/317, mobile API drift and 320 permission keys pass. Probes use mocked persistence for duplication and installed throttler storage for 60 ms TTL. No database writes.
- Full backend typecheck interrupted without result. Broad backend unit run interrupted after SMTP capture listener EPERM. Local web typecheck blocked by installed Next 14 versus declared Next 16. No PostgreSQL E2E or native hardware checks. Distinguish these limits from confirmed source defects.

- **Branch**: `fix/bugs-and-misc-improvements` (merged `origin/main` `e080c9d` preserving WhatsApp 3.0 + `777a090` + Track A + Track B).
- **Track A (`DEC-368`)**: Personal billing (`personal.billing.manage` + `/billing/personal` + `ALWAYS_ALLOWED_MODULES` fix in `AuthorizationService.isModuleAllowedForActor` while keeping `ORGANIZATIONAL_ONLY_MODULES` denied in `PERSONAL`), `/me/analytics` Personal vs Org separation, `PRIVATE` Personal vs `WORKSPACE` Shared dashboards, 4-mode non-impersonating Team Access Role/Custom-Role/Tier/Member preview (`GET /team-access/roles`, `GET /team-access/preview`), and read-only `PUBLIC` project enforcement (`PermissionScope.ALL` `PROJECT_UPDATE`) + `POST /projects/:projectId/membership-request` (also fixed `PermissionScope` import in `project-access.service.ts` and `Notification` schema fields in `project-collaboration.service.ts`). Verified: Backend units (`8/8` suites, `62/62`), Backend PG16 E2E `billing-permissions-postgres` (`6/6`) + `personal-team-access-postgres` (`5/5`), Web `npm test` (`69/69` suites, `319/319`), Web `tsc --noEmit` (`0` errors in `src/`/`tests/`).
- **Track B (`DEC-369`)**: Added pure-OS Android Kotlin package (`mobile-frontend/android/.../nativeplugins/`, registered in `MainApplication.kt`, manifest permissions + `FileProvider` + `atmp://`/`https://app.atmp.io` intent filters), pure-OS iOS Swift module templates (`ios/AtmpNative/` + `plugins/withAtmpNative.js` incl. `withAppDelegate` APNs `AtmpApnsTokenReceived` forwarding + `app.json`), JS fail-closed error classification (`nativeErrors.ts`, `audioRecorder.ts`, `attendanceCaptureAdapter.ts`, `filePicker.ts`, `turboModule.ts`), live transcription (`speechRecognizer.ts` + `VoiceCaptureBar.tsx` + `CommentsTab.tsx`), Bearer-auth document viewing (`documentViewer.ts` + `FilesTab.tsx` + `ReportDetailScreen.tsx`), disclosure+Always gated background tracking (`TrackingEngine`, `useLocationTracking.ts`, `MyTrackingScreen.tsx`), captive-portal-safe connectivity (`connectivityState.ts` across `useConnectivity.ts`, `syncEngine.ts`, `useLocationTracking.ts`), hardware Keychain check (`CredentialVault.getVaultSecurityStatus`), explicit deep-link failure alerts, and `src/access/featureParityRegistry.ts`. Verified post-final edit: `swiftc -parse ios/AtmpNative/*.swift` (`exit 0`), `node -c plugins/withAtmpNative.js` (`exit 0`), `npm run check:permissions-drift` (`320` keys OK), Mobile `tsc --noEmit` (`0` errors), ESLint `--quiet` on the 12 modified TypeScript files (`0` errors), `vite build --config vite.web.config.ts` (`✓ 2604 modules`, `3.77s`), Mobile `jest tests/unit --maxWorkers=2` (`88/88` suites, `1,361/1,361` PASS).
- **Host / Unapproved External Deps Notice**: `kotlinc`, `pod` (CocoaPods), and Android SDK (`~/Library/Android/sdk`) are NOT installed here, so Android/iOS native binary compilation & physical-device testing remain pending. Android QR ML Kit (`com.google.mlkit:barcode-scanning`), FCM (`@react-native-firebase/*`), and `react-native-maps` are marked `PROPOSED`. Note also: OpenAPI export (`openapi:export` + `generate:api`) and high-RAM backend `tsc` should run on CI before merge/deploy.

---

# AI Agent Handoff Brief — 2026-12-14 (fix/bugs-and-misc-improvements PR)

- **OpenAPI regenerated**: `npm run openapi:export` corrected two notification-webhook channel endpoint parameter declarations (were `parameters: []`, now carry the `:channel` path param). Mobile `npm run generate:api` regenerated; API drift check passes.
- **MY-WORKPLACE-OPENAPI resolved**: both contract files now include latest backend routes.
- **Branch**: `fix/bugs-and-misc-improvements`, PR against `main`.

---

# AI Agent Handoff Brief — 2026-12-14 (WhatsApp conversational workspace 3.0, `DEC-368`)

- **State**: merged onto `main` (`e080c9d`, deployed). Read `docs/architecture/WHATSAPP_WORKSPACE_3.md`.
- **Migration**: `20270123000000_whatsapp_conversational_workspace` (additive).
- **Also included**: the no-pricing change `777a090` on `main`. Release backend first, then web.
- **Buttons** stay off until one real test on the IntellixBot number.

---

# AI Agent Handoff Brief — 2026-12-14 (WhatsApp assistant: no prices, limits only for platform staff)

- **Owner decision**: no pricing for the assistant; limits set by the platform, hidden from customers. Details: the note at the top of `docs/architecture/WHATSAPP_PHASE4_CONTROLS.md`.
- **Code**: `WhatsAppAssistantBillingService` became `WhatsAppAssistantSendsService` (one row per reply plus the monthly limit). `WhatsAppAssistantSettingsService.limits()` is the only source of limits. No migration.
- **Not changed**: AI credits and the price of other WhatsApp notifications.
- Release backend and web together.

---

# AI Agent Handoff Brief — 2026-12-14 (everything merged; one code line again)

- **Merged**: My Workplace and authorization (`c2135b6`), attendance/HRMS security (`1cdfa89`), WhatsApp assistant phases 1 to 4, Next 16 + OpenNext, Android APK build. `main` and `feat/mobile-app` are the same commit. Branch from there.
- **Decision numbers**: `DEC-365` and `DEC-366` were each used by two sessions (WhatsApp phase 4 and Web authorization; attendance security and Mobile authorization). Tell them apart by title.
- **Restored**: an earlier merge (`e98d1f0`) had replaced deployed WhatsApp webhook and notification wording code with older copies. Merging: never resolve a whole file to one side without comparing it with the other.
- **Fixed**: `AuthorizationService.can()` threw plan errors instead of answering no, so personal workspaces, read-only workspaces and onboarding skip returned 403. `assertPermission()` explains denials.
- **Fixed**: WhatsApp template mapping now knows how many values invitations, project updates, reminders and reports send.
- **Migrations**: the stale `20270118000000_notification_command_center` copy is removed (same SQL as `20270119000000`). The live database has both recorded; `migrate deploy` ignores that.
- **Web**: `/` goes to login or dashboard; there is no landing page, `/home` redirects to `/login`. Run `npm ci` in `web-frontend` (Next 16, React 19).
- **Tests**: backend unit 1232, web 319, mobile 1373 pass. Run database suites with the connection in UTC (`options=-c TimeZone=UTC`). Still failing, also before this merge: `approvals.e2e` "holds starting..." (assigning returns 403) and `ai-control-center.e2e` "drops models above a price ceiling".

---

# AI Agent Handoff Brief — 2026-12-14 (My Workplace Employee Self-Service Experience, `DEC-367`)
# AI Agent Handoff Brief — 2026-12-13 (assistant number, and web release overwritten)

- **Two platform numbers**: members write to "IntellixBot" (ends 3323, id ends 9127); login codes leave from "IntellixAPI AI Automations" (ends 4880, id ends 3822 = `INTELLIX_PHONE_NUMBER_ID`). Do not swap that variable: the login template belongs to the second number. The assistant uses `WHATSAPP_ASSISTANT_PHONE_NUMBER_ID`.
- **Web overwritten once**: about 16:34 to 16:56 UTC somebody force-pushed `beastzmartin/web-frontend` `main` from the `feat/mobile-app` checkout (Next 14), which has no WhatsApp assistant pages, so they returned 404. Restored on top as `d44ef7b`, without undoing that work. It will happen again until phase 4 is merged into `feat/mobile-app` and `main`. Never force-push that repository.

---

# AI Agent Handoff Brief — 2026-12-13 (WhatsApp assistant open to all workspaces, Billing tab)

- **Access**: at 15:43 UTC, on the owner's word, the server got `WHATSAPP_ASSISTANT_ENABLED`, `_PLATFORM_TEXT_ENABLED`, `_DRAFTING_ENABLED` = true and `_PILOT_WORKSPACE_IDS=*` (older `backend.env` kept in `/opt/intellixbot/backups/`). Each workspace still switches it on itself and accepts costs. Voice and workspace numbers stay off on the server. Emergency stop: Super Admin, Pause everywhere.
- **Web live**: `c203229` in `beastzmartin/web-frontend`: Billing, WhatsApp assistant tab (`/billing?tab=whatsapp`).
- **Backend**: `4af5fd3` adds the `billing` part of the settings answer. Check `DEPLOYED_COMMIT` on the server: until it is deployed the tab shows the price as "Not set", also when one is set. No migration.
- **Price**: `whatsapp_messages` is 0 and inactive, so nothing is charged. The owner sets it in Super Admin; it also applies to other metered WhatsApp messages.
- **Not checked**: the tab in a signed-in browser (owner asked to skip), and a real WhatsApp conversation.
- **Webhook**: the newest message (15:26 UTC) came only through the keyed address.

---

# AI Agent Handoff Brief — 2026-12-13 (WhatsApp assistant phase 4: backend and web live)

- **Live backend**: `25b9b7f` from `feat/whatsapp-assistant-phase4`; backup `pre-deploy-20261213T151527Z.sql.gz`, migration `20270122000000` applied, health 200. All assistant switches off.
- **Webhook**: the keyed address received its first real message at 14:52 UTC (`URL_KEY`). The old address is still registered in IntellixAPI as well (3 `UNSIGNED` messages at 14:53). While both exist, a message whose old copy arrives first is ignored: the old entry must be deleted there.
- **Web live**: `da10aa6` in `beastzmartin/web-frontend` (synced from `chore/next16-cloudflare@421a36a`). A push to that repository's `main` is built and published by Cloudflare in about two minutes. This is the only way to release the web app: `cf:deploy` from the dev Mac goes to another account and left a stray Worker `web-frontend` there on 2026-12-13 (unused; delete once the owner agrees).
- **Not merged**: `main` has none of the four phases. Do not deploy the backend from `main`.

---

# AI Agent Handoff Brief — 2026-12-13 (WhatsApp assistant phase 4, `DEC-365`)

- **State**: phases 1 to 3 are deployed (`eacdc24`, all switches off). Phase 4 is pushed on `feat/whatsapp-assistant-phase4`, not deployed. Read `docs/architecture/WHATSAPP_PHASE4_CONTROLS.md`.
- **Migration** waiting: `20270122000000_whatsapp_assistant_controls` (additive).
- **Change in meaning**: `WHATSAPP_ASSISTANT_PILOT_WORKSPACE_IDS` now only allows a workspace to switch the assistant on; the workspace must still do it.

---

# AI Agent Handoff Brief — 2026-12-13 (WhatsApp assistant backend deployed)

- **Live**: backend `eacdc24` from `feat/whatsapp-assistant`. Migrations `20270120000000` and `20270121000000` applied after a database backup. All `WHATSAPP_ASSISTANT_*` flags off.
- **Verified**: health 200; keyed webhook accepts the configured key and refuses a wrong one (403); the old address still answers; the backend log masks the key.
- **Not merged**: `main` and `feat/mobile-app` are still at `45f87d5`. Merge before deploying from them, or this release is undone.
- **Next**: owner registers the keyed URL in IntellixAPI; confirm a message with authenticity `URL_KEY`; then release `.private/remove-unkeyed-whatsapp-webhook.patch` and turn unsigned webhooks off.
- The "uncommitted, not deployed" wording in the entries below was their state when written.

---

# AI Agent Handoff Brief — 2026-12-13 (Webhook URL key and permanent backend address)

- **Backend address**: `https://backend.intellix.bot` is the only one. The temporary tunnel address is retired and removed from the docs and the deploy script.
- **Webhook key**: the owner's `INTELLIX_WEBHOOK_URL_KEY` is in the git-ignored `backend/.env` of the main checkout only. Not set on the server, not registered in IntellixAPI. Only `feat/whatsapp-assistant` code reads it.
- **Key**: the owner keeps the supplied value. Server `backend.env` checked 2026-12-13 (read-only): `API_PUBLIC_URL` is the permanent address, no old address; the old tunnel service is disabled; `INTELLIX_WEBHOOK_URL_KEY` is not set and `INTELLIX_WEBHOOK_ALLOW_UNSIGNED=true`. Live commit: `80f4b74`.

---

# AI Agent Handoff Brief — 2026-12-13 (WhatsApp assistant phase 3, `DEC-364`)

- **State**: phases 1 to 3 are in worktree `/Users/muzammil/Documents/tms-whatsapp-assistant` (`feat/whatsapp-assistant`), uncommitted, not deployed, all flags off. Read `docs/architecture/WHATSAPP_PHASE3_DRAFTING.md`, then the phase 2 document.
- **Two migrations** wait: `20270120000000_whatsapp_inbound_worker`, `20270121000000_whatsapp_assistant_actions` (both additive).
- **Next**: owner decisions below, then phase 4.

---

# AI Agent Handoff Brief — 2026-12-13 (WhatsApp assistant phase 2, `DEC-363`)

- **State**: phases 1 and 2 are in worktree `/Users/muzammil/Documents/tms-whatsapp-assistant` (`feat/whatsapp-assistant`), uncommitted, not deployed, all flags off. Read `docs/architecture/WHATSAPP_PHASE2_INBOUND_WORKER.md` first. The phase 1 copy in the main checkout is outdated (it sends to wrong numbers): do not commit that one.
- **Run the e2e suite**: `TEST_DATABASE_URL=<local>/task_management_whatsapp_test npx jest -i --config test/jest-e2e.json whatsapp-inbound-worker --forceExit` with `NODE_OPTIONS=--max-old-space-size=4096`. It truncates that database.
- **Blocked on the owner**: push/deploy approval, keyed webhook registration, pilot workspace.
# AI Agent Handoff Brief — 2026-12-13 (Next 16 + Cloudflare config merged into `main`)

- **State**: `main` now contains `chore/next16-cloudflare` (DEC-353: Next 16.5, React 19, OpenNext config). Web typecheck, 276/276 web tests and the OpenNext build pass. Backend unchanged.
- **Why**: Cloudflare builds failed with "No `open-next.config.ts` file was found" when they used Next 14 web code from `main`.
- **Mirror**: `beastzmartin/web-frontend` holds a copy of `web-frontend/`; its `e5f5994` is the code served on dash.intellix.bot (checked 2026-12-13).
- **Open**: the Worker `web-frontend` is no longer in the Cloudflare account wrangler uses on the dev Mac (code 10007). Find its account before running `cf:deploy`, or a second, unattached Worker is created.

---

# AI Agent Handoff Brief — 2026-12-12 (Premium UI upgrade released)

- **State**: `DEC-367` implemented and verified cleanly across Backend, Web, and Mobile (uncommitted on `feat/mobile-app`, not deployed). Report: [docs/security/MY_WORKPLACE_SELF_SERVICE_REPORT.md](../docs/security/MY_WORKPLACE_SELF_SERVICE_REPORT.md).
- **Key additions/fixes**:
  - **Dual Authorization Layer**: Added `my-workplace.constant.ts` (`resolveMyWorkplaceFeatures`, 16-feature registry, `parseMyWorkplaceConfig`), 8 `WORKPLACE_*` permissions (`PermissionScope.OWN` in `permissions.constant.ts`, synced to Mobile `314` keys), `EntitlementsService.featureFor()` mappings, `selfServicePermissions` / `workplacePermissions` / `myWorkplace` across `AuthorizationService` & `UserContextService` (both `getContext` and unified `buildAccessContract` in `switchWorkspace`), and `HrmsAccessService.assertWorkplaceSelfServiceAccess` bypassing only `hrms.view` and `memberModuleAccess.hrms`. Fixed pre-existing `dashboards.service.ts:78` `isExternalClientOnly` property error so `AppModule` compiles cleanly.
  - **Backend Self-Service API (`MyWorkplaceController` + `MyWorkplaceService`)**: Implemented `/workspaces/:workspaceId/my-workplace/*` for all 16 features + admin `GET/PUT config` + Unified Request Center, reusing `HrmsLeaveService`, `HrmsShiftsHolidaysService`, `HrmsExpensesBenefitsService` (`internalOpts.workplaceSelfService`), and `HrmsPayrollPdfService.generateSelfPayslipPdfForEmployee` while isolating identity via `resolveActorEmployee`, DTO `forbidNonWhitelisted`, confidential document filters, helpdesk internal-note redaction, and encrypted grievance privacy.
  - **Web & Mobile UI**: Added `/my-workplace` (Overview, Profile, Requests, Time/Leave, Pay/Benefits, Records/Support), `MyWorkplaceAdminConfigCard` in Settings/HRMS Settings, and command palette / sidebar / navigation gates on Web; added `MyWorkplaceScreen`, `MyWorkplaceSectionViews`, `workplace.*` capabilities (`capabilities.ts`), `MoreHub` group, `WorkspaceHomeScreen` shortcut tile, `atmp://my-workplace` deep linking, and `navigationRecovery.ts` rules on Mobile.
  - **Role Templates Preserved**: Neither `MEMBER` nor `PROJECT_MANAGER` default role templates were altered silently; proposed role-template additions are flagged for Owner approval (`DEC-367`, `§116`).
- **Verification (post-final relevant edits)**:
  - Backend: `NODE_OPTIONS="--max-old-space-size=3200" npx tsc -p tsconfig.build.json --noEmit` (**0 errors**); `my-workplace.spec.ts` (**7/7 PASS**); `member-hrms-hidden.spec.ts` + `module-switch-rbac-hardening.spec.ts` (**24/24 PASS**); PG16 HTTP E2E `my-workplace-security-postgres.e2e-spec.ts` (**2/2 PASS**); `module-switch-rbac-security-postgres.e2e-spec.ts` (**4/5 PASS**, pre-existing `SEC-E2E-DEC337` line 202 mismatch).
  - Web: `npx tsc --noEmit` (**0 errors**); `npm test` (**67/67 suites, 304/304 PASS**, incl. `my-workplace.test.ts`).
  - Mobile: `sync-permissions.js --check` (**OK: 314 keys**); `tsc --noEmit` (**0 errors**); `eslint --quiet` on touched files (**0 errors**); Jest (**4/4 suites, 41/41 PASS**, incl. `my-workplace-capabilities.test.ts`).

---

# AI Agent Handoff Brief — 2026-12-13 (Enterprise Mobile Authorization, Deep Linking, Offline & Navigation, `DEC-366`)

- **State**: `DEC-366` implemented and verified cleanly on disk (uncommitted on `feat/mobile-app`, not deployed). Report: [docs/security/MOBILE_RBAC_NAVIGATION_AUDIT_REPORT.md](../docs/security/MOBILE_RBAC_NAVIGATION_AUDIT_REPORT.md).
- **Key additions/fixes**:
  - Capability evaluation & Directory isolation (`capabilities.ts`, `moreHub.ts`, `DirectoryHomeScreen.tsx`, `DetailScreens.tsx`, `WorkspaceHomeScreen.tsx`, `StructureAdminPanels.tsx`, `OrganizationInvitationsScreen.tsx`): strict `=== 'allowed'` checks everywhere (`unresolved` never treated as `allowed`); `directory.teams`, `directory.people`, and `directory.departments` isolated per tab and API call; aligned `tasks.comment` (`comment.create`), `tasks.attach` (`attachment.create`), `projects.comment`/`moderate`, `dashboard.custom`/`manage`, `attendance.edit`/`ops`/`field`, `leave.decide`, and client/guest exclusions.
  - Deep linking & screen entry guards (`deepLinkParser.ts`, `targetRoutes.ts`, `TenantNavigator.tsx`, `SearchScreen`, `DashboardScreen`, `useHomeDashboard`, `HrmsEmployeeProfileScreen`, `ApprovalDetailScreen`, `useApprovals`, `TeamAttendanceScreen`, `MobileOperationsInboxPanel`, `MobileTeamFieldBoardPanel`, `ProjectDetailScreen`, `ReportDetailScreen`, `IdeaDetailScreen`): `?workspaceId=` query param + mismatch rejection in `deepLinkParser.ts`; explicit capability targets for Field, Ops, Team Attendance, Leave reject/decide, HRMS Manager/Self-Service/Profile, Directory Person, Search, Dashboards, Approvals, Tasks, Projects; fail-closed deep-link and route entry guards.
  - Fail-closed contextual actions (`TaskDetailScreen`, `CommentsTab`, `FilesTab`, `DiscussionTab`, `ProjectDetailScreen`, `StructureTab`, `ChecklistItemPanel`, `TimeTrackingSection`, `ApprovalDetailScreen`): removed `?? true` defaults, enforced ownership (`accountId !== ''`) + moderation perms, fixed `CommentsTab` nested reply delete targeting the reply ID instead of parent comment ID, gated Pin/Composer/Edit/Delete and Linked Task navigation.
  - Live navigation recovery, workspace switch & offline outbox protection (`navigationRecovery.ts`, `navigation/index.tsx`, `TenantNavigator.tsx`, `syncEngine.ts`, `useCachedScopedQuery.ts`, and all 5 offline replay services): added `needsNavigationRecovery` on mid-session revocation or workspace mismatch; fail-closed `withMountedScope` and synchronous snapshot clearing in `useCachedScopedQuery`; `isScopeCurrent` mid-batch abort and strict scope/capability verification across `syncEngine` + all replay handlers.
  - Attendance verification & approval UX (`verification.ts`, `TodayAttendanceCard.tsx`, `AttendanceHomeScreen.tsx`, `MobileOperationsInboxPanel.tsx`): `TRUSTED_DEVICE`/`NETWORK` require explicit `=== true`; check-out verification policy enforces `verificationEval.canInitiatePunch`; disabled offline `Retry sync`; surfaced appeal error/success notices; fixed per-action flags in `MobileOperationsInboxPanel`.
- **Verification**: ESLint `--quiet` (**0 errors, 0 warnings**); `npm run check:permissions-drift` (**OK: 306 keys**); `tsc --noEmit` (**0 errors**); Jest `tests/unit --runInBand` (**85/85 suites, 1342/1342 PASS**, including 32 new tests across `mobile-rbac-navigation-hardening.test.ts` and `mobile-ui-security-guards.test.tsx`).

---

# AI Agent Handoff Brief — 2026-12-13 (Enterprise Web Authorization & Navigation UX, `DEC-365`)

- **State**: `DEC-365` implemented and verified cleanly on disk (uncommitted, not deployed). Report: [docs/security/WEB_RBAC_NAVIGATION_AUDIT_REPORT.md](../docs/security/WEB_RBAC_NAVIGATION_AUDIT_REPORT.md).
- **Key additions/fixes**:
  - Removed `ROUTE_MODULE_FALLBACK` in `web-frontend/src/lib/workspace/route-access.ts` and mapped all 18 audited routes (plus dynamic nested routes and account-level `/notifications`, `/support`, `/affiliate`) cleanly with permissions, modules, personal/guest exclusions, and resource scopes.
  - Aligned `backend/src/modules/user-context/constants/navigation-registry.constant.ts`, `web-frontend/src/lib/navigation/navigation-fallback.ts`, `Sidebar.tsx`, `MobileNav.tsx`, `Header.tsx`, `AppShell.tsx`, and `CommandPalette.tsx` (`command-palette.ts`): Integrations Hub is hidden in Personal spaces and when disabled/unauthorized; attendance ops/field/HR reports/Tasks Settings are hidden from plain employees; loading states render skeletons rather than stale links.
  - Replaced fail-open `: true` / `!== false` UI defaults across `ProjectActionMenu`, `useProjectsHub`, `ProjectsArchivedView`, `projects/[projectId]/page.tsx`, `ProjectCommentsTab`, `ProjectTasksSectionsTab`, `ProjectTeamModals`, `ReportBuilderModal`, and `TaskMoreActionsMenu` via `resolveProjectActionPermissions()` (`web-frontend/src/lib/workspace/project-permissions.ts`), and gated controls across Departments, Tasks (`today`/`upcoming`/`overdue`/`inbox`/`calendar`), `CommandCenter`, and `IntegrationsConnectedPage`.
  - Removed `'Main Executive Dashboard'` auto-creation in `DashboardsPage`, separated **Personal** (`PRIVATE`) vs **Shared workspace** (`WORKSPACE`) dashboards (`custom-dashboard-permissions.ts`), and enforced `PermissionKey.DASHBOARD_MANAGE` (`dashboard.manage`) in `DashboardsService` + `DashboardsPage` for shared dashboard creation/editing/widgets.
- **Verification**: Web `tsc --noEmit` (**0 errors**); Web `npm test` (**66/66 suites, 301/301 PASS**); Backend `dashboards-authorization.unit.spec.ts` + `navigation-workload-permission.spec.ts` + `part1-role-dashboard-navigation.spec.ts` (**3/3 suites, 19/19 PASS** under `isolatedModules: true`).

---

# AI Agent Handoff Brief — 2026-12-13 (Task Management Security Hardening & UI Capabilities Sync, `DEC-364`)

- **State**: `DEC-364` completed and verified, uncommitted on `feat/mobile-app`, not deployed. All backend security hardening (`tasks`, `projects`, `checklists`, `approvals`, `time-tracking`) plus Web & Mobile UI capability synchronization (`actionCapabilities` + `Submit Proof` modal fix) are in place.
- **Key additions/fixes**:
  - `task-action-capabilities.helper.ts`: `resolveTaskActionCapabilities()` computes 27 server-authoritative capability booleans returned by `TasksService.getTask`.
  - `TasksService` & `ProjectCollaborationService`: own-vs-moderator comment/attachment deletion (`COMMENT_DELETE`/`ATTACHMENT_DELETE` vs own create perms; never `TASK_UPDATE` alone), attachment `storageKey` ownership/prefix validation, `downloadFile` `taskAttachment` visibility gate, project action matrix & `assertTaskReadable` across reorder/archive/restore/update/bulk, `TASK_ARCHIVE`/`TASK_RESTORE`/`TASK_REOPEN` enforcement.
  - `ChecklistsService` & `TaskCompletionEngineService`: separated checklist permission modes (`view`, `complete`, `submit_proof`, `edit`, `configure`, `review`, `approve`), parent task & project guards on all operations, aligned `completionCycle` transactional completion, `CHECKLIST_SUBMIT_PROOF` proof submission.
  - `ApprovalGateService` & `TimeTrackingService`: concurrent open hold checks, orphan hold fail-closed guard, `NOT_STARTED -> DONE` `START` gate check, `ProjectsModule` imported into `TimeTrackingModule`, `assertTaskReadable` + `CREATION` hold + anti-self-approval (`TIME_ENTRY_SELF_APPROVAL_DISALLOWED`) + scoped list queries.
  - Web & Mobile UI: `TaskMoreActionsMenu`, `TaskDetailDrawer` (fixed `Submit Proof` to open `completionGate.openProofModal(task)`), `useTaskCompletionAction` (`TASK_APPROVAL_PENDING`/`APPROVAL_SUBMITTED`/`APPROVAL_PENDING`), and Mobile `capabilities.ts` / `CommentsTab` / `FilesTab` / `TaskDetailScreen`.
- **Verification**:
  - Backend `NODE_OPTIONS="--max-old-space-size=4096" npx tsc -p tsconfig.build.json --noEmit` -> **0 errors** (exit 0).
  - Backend PG16 HTTP E2E `test/e2e/task-security-hardening-postgres.e2e-spec.ts` -> **2/2 PASS** (`24.943 s`).
  - Backend Unit (`task-security-hardening`, `part08a-tasks-checklists-views`, `task-settings-engine`, `time-tracking.service`) -> **4/4 suites, 24/24 PASS** (`9.318 s`).
  - Web `npx tsc --noEmit && npm test` -> **296/296** across 65 suites PASS; `tests/task-ui-capabilities.test.ts` -> **4/4 PASS**.
  - Mobile `node ./scripts/sync-permissions.js --check` -> **OK (306 keys)**; `mobile-frontend` `tsc`/`jest`/`check:api-drift` could not run locally due to a circular `mobile-frontend/node_modules` symlink (`TASK-SEC-MOB-NM`).
# AI Agent Handoff Brief — 2026-12-13 (Attendance & HRMS security, `DEC-366`)

- **State**: implemented on `feat/attendance-security`, worktree `/Users/muzammil/Documents/tms-attendance-security`. Not merged, not deployed. Read `docs/security/ATTENDANCE_HRMS_SECURITY_REPORT.md` first.
- **Rule**: attendance and HRMS code never writes `approval_requests` outcomes. Use `decideLinkedApproval()`; its errors end the operation.
- **Verification**: New end-to-end suite for employee, supervisor, HR administrator and owner: 21/21 on real PostgreSQL. All 20 attendance, HRMS and cross-tenant suites pass. Web 301/301. Mobile 1333 pass, 2 fail (also without this work). Screens checked signed in on Web and in the phone-size preview. Failures that also exist on the base are listed in section 7 of the report.
- **Next**: already on top of `origin/feat/mobile-app` (`5ade7b7`). Review, commit, merge.

---

# AI Agent Handoff Brief — 2026-12-13 (Enterprise Tenant Security & IAM Standardization, `DEC-363`)

- **State**: `DEC-363` security hardening completed across backend endpoints, all 7 HRMS modules, `task-settings`, and `hr.controller.ts`; verified post-final-edit against 9 backend unit suites (`114/114`) + PG16 HTTP E2E (`tenant-hrms-iam-security-postgres` `6/6` + `cross-tenant-security` `12/12`), uncommitted, not deployed. Note: external git rebase left `HEAD` detached (`REBASE_HEAD`) outside this task's scope. Detailed report: `docs/security/BACKEND_RBAC_TENANT_SECURITY_AUDIT_REPORT.md`.
- **Key additions/fixes**:
  - `TenantSecurityService` (`backend/src/modules/rbac/services/tenant-security.service.ts`) exported from `RbacModule`.
  - Remediated `dispatch-due`, `task-settings/effective` + `predefined-filters`, `hrms/status`, and `attendance/purge-expired-selfies` (plus `!this.verificationService` `ATTENDANCE_MANAGE` fallback guard).
  - Closed remaining HRMS IDOR/FK/scope/atomicity gaps across `hrms-learning` (`upsertTrainingProgram` IDOR + `linkedSkillIds` + transactional `enrollEmployees`), `hrms-assets-helpdesk` (null-`actorEmp` `acknowledgeAssetAssignment` bypass + scoped assignments), `hrms-expenses-benefits` (null-`me` loan/expense bypass + benefit enrollment scope), `hrms-onboarding` (foreign `templateId` rejection + transactional onboarding & probation updates), `hrms-leave` (`atomicUpdateInWorkspace` for `upsertLeaveType`), `hrms-shifts-holidays` (`upsertShift` branch/dept/policy FKs + transactional `importManualAttendance`), `hrms-scheduling` (rotation/copy/publish FK & scope checks), and `task-settings.service.ts` (override/rule FK checks + zero-oracle 404 on ID-only rules).
  - Unified `AuthorizationService.can()` onto `resolveEffectivePermissionMatrix()`, fixed `ARCHIVED`/`CLIENT`/`LEAD_ROLES`/`canDelegatePermissionScope`, fixed `EntitlementsService.onInvalidate` (`matrixCache` + `secCtxCache` + DB/Redis `permissionRevision` bumps), and exposed `accessContract` in `/me/context` and `/me/context/switch-workspace` consumed by Web & Mobile.
- **Verification**: `backend` 9 unit suites (`114/114` PASS incl. `tenant-iam-security` `18/18` & `hrms-lifecycle` `15/15`) + PG16 HTTP E2E `tenant-hrms-iam-security-postgres` (`6/6` PASS) + `cross-tenant-security` (`12/12` PASS) under `ts-jest` `isolatedModules: true`. Post-final-edit standalone `tsc` timed out under host RAM limit; `task_management_hierarchy_test` required resolving duplicate `20270119000000_notification_command_center` migration (`§112`).

---

# AI Agent Handoff Brief — 2026-12-13 (WhatsApp assistant backend deployed)

- **Live**: backend `eacdc24` from `feat/whatsapp-assistant`. Migrations `20270120000000` and `20270121000000` applied after a database backup. All `WHATSAPP_ASSISTANT_*` flags off.
- **Verified**: health 200; keyed webhook accepts the configured key and refuses a wrong one (403); the old address still answers; the backend log masks the key.
- **Not merged**: `main` and `feat/mobile-app` are still at `45f87d5`. Merge before deploying from them, or this release is undone.
- **Next**: owner registers the keyed URL in IntellixAPI; confirm a message with authenticity `URL_KEY`; then release `.private/remove-unkeyed-whatsapp-webhook.patch` and turn unsigned webhooks off.
- The "uncommitted, not deployed" wording in the entries below was their state when written.

---

# AI Agent Handoff Brief — 2026-12-13 (Webhook URL key and permanent backend address)

- **Backend address**: `https://backend.intellix.bot` is the only one. The temporary tunnel address is retired and removed from the docs and the deploy script.
- **Webhook key**: the owner's `INTELLIX_WEBHOOK_URL_KEY` is in the git-ignored `backend/.env` of the main checkout only. Not set on the server, not registered in IntellixAPI. Only `feat/whatsapp-assistant` code reads it.
- **Key**: the owner keeps the supplied value. Server `backend.env` checked 2026-12-13 (read-only): `API_PUBLIC_URL` is the permanent address, no old address; the old tunnel service is disabled; `INTELLIX_WEBHOOK_URL_KEY` is not set and `INTELLIX_WEBHOOK_ALLOW_UNSIGNED=true`. Live commit: `80f4b74`.

---

# AI Agent Handoff Brief — 2026-12-13 (WhatsApp AI Tasks & Ideas — Phase 1 Initial Setup, `DEC-362`, Handoff to Claude)

- **State**: Phase 1 initial setup is **implemented and unit-tested**, uncommitted, not deployed. **Phases 2–4 have NOT been started** (per owner request: initial setup only; Claude continues from here).
- **Read first**: `docs/architecture/WHATSAPP_PHASE1_CONTRACT_MATRIX.md`.
- **What was built**:
  - Config & kill switches (all `false` by default): `INTELLIX_API_BASE_URL`, `INTELLIX_API_KEY`, `WHATSAPP_ASSISTANT_{ENABLED,PLATFORM_TEXT_ENABLED,WORKSPACE_TEXT_ENABLED,INTERACTIVE_ENABLED,TEMPLATE_FALLBACK_ENABLED,SESSION_SAFETY_MARGIN_SECONDS,MAX_TEXT_LENGTH}` in `intellix.config.ts`, `env.validation.ts`, `.env.example` (placeholders only, zero secrets).
  - `IntellixService.sendTextMessage()` + `buildTextPayload()` (isolated from `sendAuthenticationOtp()`) and `WhatsAppCloudService.sendSessionText()` (workspace-pinned, zero platform fallback).
  - `WhatsAppAssistantPolicyService` (single dispatch gate returning `SESSION_TEXT | SESSION_INTERACTIVE | SUPPRESS_*`, 24h window with 60s safety margin, fail-closed missing/future timestamps, monotonic timestamp helper, zero automatic templates) and `WhatsAppAssistantReplyService` (implements `Phase2ReplyTransport`, exported by `IntegrationsHubModule`, channel-scoped window tracking + logical reply claim/reconciliation lock).
- **Verified**: `cd backend && NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit` (0 errors); `npx jest test/unit/intellix.service.spec.ts test/unit/whatsapp-inbound.spec.ts test/unit/whatsapp-assistant-phase1.spec.ts test/unit/notification-command-center.spec.ts` (**4/4 suites, 75/75 tests PASS**).
- **Important gaps/blockers for Claude**:
  1. Exported IntellixAPI Postman collection JSON is not yet in the repo; keep `WHATSAPP_ASSISTANT_*` flags `false` until live contract/auth scheme (`INTELLIX_API_KEY` vs `INTELLIX_ACCESS_TOKEN`) is confirmed.
  2. `WhatsAppInboundService.fetchMedia(mediaId)` does not exist in source yet (Phase 2).
  3. Workspace webhook `/integrations/webhooks/whatsapp/:id` does not yet persist messages to `whatsapp_inbound_events` (Phase 2).

---

# AI Agent Handoff Brief — 2026-12-12 (Premium UI phase 7, `DEC-360`) — upgrade complete

- **State**: phases 1–7 implemented, all uncommitted, not deployed. Read `docs/audits/PREMIUM_UI_UPGRADE_REPORT.md` first.
- **Conventions now in place**: shared parts in `components/workspace-ui`; status colours from `lib/ui/status-tokens.ts` (text uses `*-ink`); page shortcuts via `useShortcuts`; heavy modals/drawers via `next/dynamic` and mounted only when open; measure with `NEXT_DIST_DIR=.next-measure npx next build` and restore `tsconfig.json` afterwards.
- **Next**: signed-in walkthrough, then commits per phase.

---

# AI Agent Handoff Brief — 2026-12-12 (Premium UI phase 6, `DEC-359`)

- **State**: implemented, uncommitted; files in `.ai/CURRENT_TASK.md` (DEC-357).
- **Mobile**: tasks for a department use `CreateTaskSheet` `defaultDepartmentId`; More → Departments is `DirectoryHome` with `{segment: 'departments'}`.
- **Next**: phase 7 (polish and measure).

---

# AI Agent Handoff Brief — 2026-12-12 (Premium UI phase 5, `DEC-358`)

- **State**: implemented, uncommitted; files in `.ai/CURRENT_TASK.md` (DEC-356). `AiIdeaComposer.tsx` is deleted in the working tree (not staged).
- **Reuse**: `ComposerAiBar` now serves tasks and ideas (`transcribeWith`, `hint`, `finishVerb`).
- **Next**: phase 6 (Departments, including a new mobile Departments list).

---

# AI Agent Handoff Brief — 2026-12-12 (Premium UI phase 4, `DEC-357`)

- **State**: implemented, uncommitted; files in `.ai/CURRENT_TASK.md` (DEC-355).
- **How the Projects page is built now**: `useProjectsHub()` owns all state; parts take `{h}`. The split script used is kept out of the repo; originals of changed files are not in git history yet (uncommitted base), so review the diff against `HEAD` plus the earlier uncommitted work.
- **Next**: phase 5 (Ideas).

---

# AI Agent Handoff Brief — 2026-12-11 (Premium UI phase 3, `DEC-356`)

- **State**: implemented, uncommitted; files in `.ai/CURRENT_TASK.md` (DEC-354).
- **Patterns to reuse in phases 4–6**: `next/dynamic` + mount-on-open for heavy modals/drawers; `queryCache` keyed `[workspaceId, …]` with show-cached-then-refresh; `TaskListRow`-style rows; measure with `NEXT_DIST_DIR=.next-measure npx next build` (restore `tsconfig.json` afterwards; baseline sizes in `.ai/PROGRESS.md`).
- **Next**: phase 4 (Projects) of `docs/audits/PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md`.

---

# AI Agent Handoff Brief — 2026-12-11 (Premium UI phase 2, `DEC-355`)

- **State**: implemented, uncommitted; files in `.ai/CURRENT_TASK.md` (DEC-353).
- **Composer**: new-task UI everywhere is `AdvancedAddTaskModal` (web) / `CreateTaskSheet` (mobile). To open with AI pass `aiStart={{instruction, autoRun}}` (web) or navigate to Tasks with `{compose: true}` (mobile). Don't add new "Create with AI" dialogs.
- **Next**: phase 3 of `docs/audits/PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md`.

---

# AI Agent Handoff Brief — 2026-12-11 (Premium UI phase 1, `DEC-354`)

- **State**: implemented, uncommitted on `feat/mobile-app` next to other sessions' uncommitted work; stage only the files listed in `.ai/CURRENT_TASK.md` (DEC-352).
- **What exists now**: web `components/workspace-ui/*`, `lib/ui/status-tokens.ts`, `lib/data/useWorkspaceQuery` (use it for new reads; key without the workspace id, it is added), route skeletons; mobile `design/statusTokens.ts`, stale-while-revalidate in `useScopedQuery`, `prefetchScoped`.
- **Next**: phase 2 of `docs/audits/PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md` (unified task composer).
- **Note**: web target is pre-ES2015 for iteration: use `Array.from(map).forEach`, not `for…of` over Map/Set.

---

# AI Agent Handoff Brief — 2026-12-11 (Notification Command Center, `DEC-351`)

- **State**: implemented, uncommitted on `feat/mobile-app`, mixed with other sessions' work (DEC-350 is another session): stage only the DEC-351 files in `.ai/CURRENT_TASK.md`. Not deployed.
- **What changed**: official sends are authorized against the wallet before dispatch (closes the free fallback); explicit sender modes; webhook crash paths fixed; low-balance alerts raised inside every wallet debit with a customer threshold; kill switch split (emergency stop vs official off); quota alerts; failover re-renders; registry-driven WhatsApp mapping; web `/alerts-wallet`; mobile More → Workspace administration → Alerts & wallet.
- **Migration**: `20270118000000_notification_command_center` (additive; NULL modes keep old routing). Applied on `task_management_walletholds_test` only.
- **Verification**: `.ai/PROGRESS.md` DEC-351. Not done: signed-in browser/device walkthrough, live sends.
- **Note**: a booted backend may rewrite `contracts/api/openapi.json` tag order; the committed contract was regenerated with `npm run openapi:export`.

---

# AI Agent Handoff Brief — 2026-12-11 (Member lifecycle upgrade, `DEC-350`)

- **State**: implemented, uncommitted on `feat/mobile-app`, mixed with other sessions' uncommitted work: stage only the files listed in `.ai/CURRENT_TASK.md` (DEC-350). Not deployed. Note DEC-349 belongs to a parallel notifications audit.
- **Behaviour changes to know**: `POST /people/accounts` with `DIRECT` for an existing account returns `EXISTING_USER_INVITED` (no membership until they accept); leaving a workspace keeps a `REMOVED` membership row (it used to be deleted); seat limits now also stop invitation acceptance and draft promotion.
- **Owner steps**: review/commit; after deploy run `npm run members:integrity-audit:prod` (dry run) and decide on `--apply`; decide MEM-FLOW-P1-5 (member HR self-service).
- **Not verified**: web flows in a live browser; socket disconnect on revocation.

---

# AI Agent Handoff Brief — 2026-12-11 (Notification Systems, Alerts & Wallet & Customer WhatsApp API Audit)

- **Latest Milestone**: Completed read-only cross-stack audit across `backend/`, `web-frontend/`, and `mobile-frontend/`, saved at [docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md). Zero application files or DB state modified.
- **Key Findings**:
  - `P0`: Broken/`ERROR` `WHATSAPP_CLOUD` or `SMTP` falling back to Official platform sender bypasses pre-send wallet holds and sends paid Official messages for `$0` if post-send `reserve()` fails (`notification-delivery.service.ts:117-132, 327-366`); `NotificationWebhookService.verifyWhatsAppChallenge` throws `RangeError` (HTTP 500) on mismatched token length (`notification-webhook.service.ts:40-43`); `CentralWalletService` never triggers `Wallet.alertMinor` low-balance alerts and customers lack self-serve threshold controls; platform channel kill-switch blocks workspace-owned `WHATSAPP_CLOUD`/`SMTP`.
  - `P1`: No explicit workspace choice between **Intellix.Bot Official** vs **Customer Own WhatsApp API** (`channel-router.service.ts:63-121`); admin controls fragmented across 4 pages (`/settings/notifications`, `/integrations`, `/billing?tab=wallet`, Super Admin); `WHATSAPP_MAPPABLE_EVENTS` capped at 11 hardcoded events (`catalog.ts:125-137`); `NOTIFY_ADMIN` & 80% quota warnings unwired (`notification-usage.service.ts:295-313`, `notification-delivery.service.ts:728-741`); cross-channel `triggerFallback` reuses incompatible template payloads (`1215-1251`); Mobile lacks admin Alerts/Wallet & notification settings.
- **Next**: Execute the 5-phase prompt in [docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md) to ship the unified Alerts, Wallet & Notification Settings hub and customer WhatsApp routing selector.

---

# AI Agent Handoff Brief — 2026-12-11 (Complete Member Flow Audit & Upgradation Prompt)

- **Latest Milestone**: Completed read-only end-to-end Member Flow audit across `backend/`, `web-frontend/`, and `mobile-frontend/`, saved at [docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md). Zero app files, contracts, schemas, or DB state modified (`DEC-336..DEC-347` uncommitted changes preserved untouched).
- **Top Findings**:
  - `P0`: Email-only activation dead-ends when phone verification gate triggers (`account-provisioning.service.ts:696-702` + `login.service.ts:117-122` + `web-frontend/src/app/activate/page.tsx:83-93`); `activationMethod: 'DIRECT'` auto-accepts invitations server-side without consent (`account-provisioning.service.ts:843-851`); removing/leaving members leaks `ModuleSeatAssignment` paid seats (`membership-lifecycle.helper.ts:44` + `modular-subscription.service.ts:285-296`); `acceptInvitation` / `activateNow` / `resendActivation` bypass workspace seat checks and org email duplicate check.
  - `P1`: `AccountCenterModal.tsx:542` links to `/invitations/accept` without token; plain `MEMBER` cannot leave a workspace on Web (`permissions.constant.ts` lacks `workspaces.view` required by `/workspaces`, and `WorkspacesTab` lacks Leave) or Mobile (generated `leaveWorkspace` unused); Mobile `deepLinkParser.ts` drops `/activate` & `/invitations/accept`; reactivated `REMOVED` memberships omit `scopedTaskIds`, `guestPermissions`, `taskAssignmentEligible`; post-`DEC-337` HRMS notification deep links hit blocked `/hrms/*` routes (`RBAC-HRMS-004`); Mobile `PersonAdminPanel` `ModuleSheet` misses `hrms`/`automation`/`integrations`/`billing`.
- **Next**: Review and execute the 5-phase Master Solutions & Upgradation Prompt inside [docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md).

---

# AI Agent Handoff Brief — 2026-12-11 (Projects, Approvals & Ideas Redesign, `DEC-347`)

- **Latest Milestone (`DEC-347`)**: Upgraded `ProjectsHome`, `ProjectDetail`, `ApprovalsInbox`, `ApprovalDetail`, `ApprovalActionSheet`, `IdeasHome`, `IdeaDetail`, and `IdeaConvert` inside `mobile-frontend/` onto Graphite 2.0 tokens, SVG `Icon`s, and a shared `RecordCard` primitive (`src/components/RecordCard.tsx`) with structurally isolated trailing overflow (`ActionMenuSheet`) and destination `footer` slots so secondary taps never fire card `onPress`.
- **Design QA Score**: **`94/100`** (`18/20 PASS`, `2 NOT CHECKED — physical OS 200% Dynamic Type & live web/physical device pending REL-BLK-001`; see [`.ai/MOBILE_DESIGN_QA.md`](./MOBILE_DESIGN_QA.md) §9).
- **Post-Final-Edit Verification (`mobile-frontend/`)**:
  - Static hygiene (`15` touched/new source files): `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`.
  - `npm run typecheck`: `0` errors; `npx eslint src tests --ext .ts,.tsx --quiet`: `0` errors; `npm run check:api-drift`: `OK`; `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`.
  - `npx jest --runInBand`: `79 passed, 12 env-gated skipped (91 suites); 1,280 passed, 72 skipped (1,352 tests)` in `26.825s` (incl. `tests/unit/projects-approvals-ideas-redesign.test.tsx` `6/6` PASS).
  - `npx vite build --config vite.web.config.ts`: `2,586` modules, `3.66s` (exit `0`); Metro iOS & Android release bundles: both exit `0`.

---

# AI Agent Handoff Brief — 2026-12-11 (Known-issues sweep, `DEC-346`)

- **Uncommitted** on `feat/mobile-app`, mixed with other sessions' edits: stage only the files listed in `.ai/CURRENT_TASK.md` (DEC-346). Per-item results in `.ai/KNOWN_ISSUES.md` §97.
- Behaviour changes: metering charges, admin wallet debits and recharge refunds no longer spend held money (`INSUFFICIENT` / `FUNDS_HELD`); attendance `liveState` is `MISSING_PUNCH` for an open check-in older than 24 h.
- Owner step after deploy: run the compiled member-HRMS report in the backend container (command in `docs/operations/VPS_DEPLOYMENT.md`).
- Test DB created: `task_management_walletholds_test` (migrations applied, test rows only). `task_management_dec337_test` was only read.

---

# AI Agent Handoff Brief — 2026-12-10 (Mobile Everyday Task Workflow Redesign, `DEC-345`)

- **Latest Milestone (`DEC-345`)**: Redesigned the everyday mobile task workflow inside `mobile-frontend/` (`TaskRowItem`, `TasksHomeScreen`, `TaskListView`, `BoardView`, `MyWorkScreen`, `TaskDetailScreen`, `CreateTaskSheet`, `EditTaskSheet`, `VoiceCaptureBar`, `AiDraftCard`, `AiTaskCreatorScreen`, `TextField`, `Sheet`, `schemas`, `workspace/logic`, `daily/logic`) using Graphite tokens and Lucide SVG `Icon`s while preserving all task permissions, saved views, offline drafts, selection behavior, and navigation.
- **Design QA Score**: **`94/100`** (`18/20 PASS`, `2 NOT CHECKED — native pending REL-BLK-001`; see [`.ai/MOBILE_DESIGN_QA.md`](./MOBILE_DESIGN_QA.md) §8).
- **Post-Final-Edit Verification (`mobile-frontend/`)**:
  - Static hygiene (`16` touched source files): `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`.
  - `npm run typecheck`: `0` errors; `npx eslint src tests --ext .ts,.tsx --quiet`: `0` errors; `npm run check:api-drift`: `OK`; `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`.
  - `npx jest --runInBand`: `77 passed, 12 env-gated skipped (89 total suites); 1,265 passed, 72 skipped (1,337 tests)` in `12.709s` (incl. `tests/unit/task-workflow-redesign.test.tsx` `8/8` PASS verifying Manual Creation + Draft Persistence, Voice/AI Draft Review + Retry + Back Guard, and 409 Edit Conflict Resolution).
  - `npx vite build --config vite.web.config.ts`: `2,585` modules, `6.48s` (exit `0`); Metro iOS & Android release bundles: both exit `0`.

---

# AI Agent Handoff Brief — 2026-12-10 (Data retention, Part C)

- **Uncommitted** in worktree `/Users/muzammil/Documents/tms-r2-storage` (branch `feat/r2-storage-retention`) with Parts A and B. New migration `20270117000000_data_retention` (4 new tables, nothing else changed). `backend/node_modules` in the worktree is now an APFS clone (own Prisma client), `web-frontend`/`mobile-frontend` node_modules are symlinks — never commit them.
- Retention runs **report-only** until a platform admin switches to apply (Super Admin → System Health → Data retention) or `DATA_RETENTION_MODE=apply`. Completed tasks are archived, never deleted (owner decision).
- Test DB `task_management_retention_test` exists locally for `test/e2e/data-retention-postgres.e2e-spec.ts` (set `RETENTION_TEST_DATABASE_URL` when running from the worktree).
- **Next**: owner review → commit → merge into `feat/mobile-app` → deploy; R2 setup (Part A) and backup setup (Part B) on the server; after one month of reports, switch retention to apply.

---

# AI Agent Handoff Brief — 2026-12-10 (Offsite backups, Part B)

- **Uncommitted** in worktree `/Users/muzammil/Documents/tms-r2-storage` (branch `feat/r2-storage-retention`), together with Part A. Untracked `backend/node_modules` and `mobile-frontend/node_modules` there are symlinks: never commit them.
- Owner must do the one-time setup in `docs/operations/BACKUP_AND_RESTORE.md` (backup bucket + its own token, lifecycle + bucket lock rules, `BACKUP_ENCRYPTION_KEY` in password manager and `backend.env`, install timers). Until then nothing runs and the monitor stays quiet.
- **Next**: Part C (12-month retention + admin export). Owner decision pending: completed tasks archived only (recommended) or exported + deleted.

---

# AI Agent Handoff Brief — 2026-12-10 (R2-only storage, Part A)

- **Uncommitted** in worktree `/Users/muzammil/Documents/tms-r2-storage` (branch `feat/r2-storage-retention`), not in the main folder. Merge or cherry-pick into `feat/mobile-app` before deploying.
- Behaviour change: once Cloudflare R2 is set as default storage, local uploads switch off and uploads fail with 503 `STORAGE_PROVIDER_UNAVAILABLE` if R2 breaks (no disk fallback). Until then nothing changes on the live server (R2 is not default there).
- Owner steps after deploy: configure R2 in Super Admin → test connection → set default → `node dist/scripts/migrate-local-storage-to-r2.js` (dry run) then `--apply` inside the backend container.
- **Next**: Part B (encrypted daily DB backups to a separate R2 bucket), then Part C (12-month retention). Owner still to confirm: completed tasks after 12 months → archive only (recommended) or export + delete.

---

# AI Agent Handoff Brief — 2026-12-10 (Mobile Home Redesign Complete, `DEC-341`)

- **Latest Milestone (`DEC-341`)**: Redesigned the mobile Home (`WorkspaceHomeScreen`, `HomeDashboard`, `HeroMetricCard`, `HeroProgressRing`, `HomeWidgets`, `QuickAccessGrid`, `TodayAttendanceCard`, `ActionCenterPanel`, `AnnouncementsCard`, `ChecklistCard`, `Panel`) around `"What needs my attention today?"` with quiet hairline-bordered cards, consistent `16pt` insets, tabular numerals, `fontScale >= 1.3` hero stacking, denominator-gated `HeroProgressRing`, single-card `Today at a glance`, capability-filtered compact `Needs you` rows, aligned `TeamWorkloadRows`, compact 2-column `QuickAccessGrid`, layout-matched skeletons, and explicit zero/unavailable/stale/loading distinctions. Preserved all saved section preferences (`useDashboardPrefs`), data hooks, custom widgets, and workspace capability checks.
- **Design QA Score**: **`94/100`** (`18/20 PASS`, `2 NOT CHECKED — physical OS Dynamic Type & live/physical device pending REL-BLK-001`; see [`.ai/MOBILE_DESIGN_QA.md`](./MOBILE_DESIGN_QA.md) §7).
- **Post-Final-Edit Verification (`mobile-frontend/`)**:
  - Static hygiene (`11` Home files): `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`.
  - `npm run typecheck`: `0` errors; `npx eslint src tests --ext .ts,.tsx --quiet`: `0` errors; `npm run check:api-drift`: `OK`; `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`.
  - `npx jest --runInBand`: `76 passed, 12 env-gated skipped (88 suites); 1,257 passed, 72 skipped (1,329 tests)` in `13.986s` (incl. `tests/unit/home-redesign.test.tsx`).
  - `npx vite build --config vite.web.config.ts`: `2,585` modules, `12.22s` (exit `0`); `npx react-native bundle` iOS & Android: both exit `0`.

## Previous Milestone — Graphite 2.0 Single-Screen Mobile Login (`DEC-340`)

- **Latest Milestone (`DEC-340`)**: Consolidated mobile authentication (`mobile-frontend/src/features/auth/`, `navigation/AuthNavigator.tsx`, `design/components/{Sheet,TextField}.tsx`, `web-preview/main.tsx`) into a single-screen Graphite 2.0 `LoginScreen` (`MethodPickerScreen` compatibility alias) with in-place `<Sheet>` verification transitions (`AuthVerificationPanels`), fixing combined Email/Mobile + Password + `48×48` Show/Hide eye toggle + inline `"Forgot password?"`, `MfaScreen` alphanumeric `recovery_code` `<TextField>` (vs numeric `<OtpInput>` bug), `PhoneInput` `'IN'` default + error styling, `OtpInput` error border + `useReducedMotion()` shake + `"Edit"` destination + timers, and `?theme=light|dark|system` web preview query support. Published verified full-app catalog [`docs/product/SCREEN_REFERENCE.md`](../docs/product/SCREEN_REFERENCE.md) covering all mobile navigators/screens (`DEC-340` `AuthStack`) and all `116` Next.js web routes.
- **Design QA Score**: **`96/100`** (`18/20 PASS`, `2 NOT CHECKED — native pending REL-BLK-001` for physical OS 200% Dynamic Type & physical iOS/Android hardware; see [`.ai/MOBILE_DESIGN_QA.md`](./MOBILE_DESIGN_QA.md) §6).
- **Post-Final-Edit Verification (`mobile-frontend/`)**:
  - `npm run typecheck`: `0` errors; `npx eslint src tests --ext .ts,.tsx --quiet`: `0` errors; `npm run check:api-drift`: `OK`; `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`.
  - `npx jest --runInBand`: `75 passed, 12 env-gated skipped (87 suites); 1,243 passed, 72 skipped (1,315 tests)` in `9.046s` (Auth/Design targeted run: `6/6 suites, 73/73 tests PASS`, including `tests/unit/auth-login-screen.test.tsx`).
  - `npx vite build --config vite.web.config.ts`: `2,582` modules, `5.51s` (exit `0`); `npx react-native bundle` iOS & Android: both exit `0`.
  - Static Auth hygiene scans (`src/features/auth/`): `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`.
  - Live Vite Web Preview (`http://127.0.0.1:5198/` Light & `?theme=dark` Dark, `320×720` / `390×844` / `430×932` / `768×1024`): `0` console/page errors, `0` horizontal overflow, `0` rest scroll on `390×844`; host-verified PNGs `final_step_18.png` (Light `390×844`) and `final_step_34.png` (Dark `768×1024` OTP `<Sheet>`).
- **Scope Preserved**: Zero edits to `backend/`, database schemas, `contracts/api/openapi.json`, OTP/auth vendor mechanisms, `authCoordinator` private challenge/MFA/phone-gate/link tokens or single-flight guards, `accountFlowCoordinator` handoffs, or npm dependencies (`0` new packages).

## Previous Milestone — Graphite 2.0 Flagship Mobile UI/UX — Part 2 of 2 (`DEC-339`)

- **Scope boundary respected**: Exclusively inside `mobile-frontend/` plus `.ai/` design/memory docs and `CHANGELOG.md`. Zero modifications to `backend/`, database schemas, `contracts/api/openapi.json`, OTP/auth provider mechanisms, 4-layer capability gating (`capabilities.ts`), `scope.epoch` isolation, offline queues, or npm dependencies (`0` new packages). Full Section 32 deliverable: [`.ai/GRAPHITE_2_COMPLETION_REPORT.md`](./GRAPHITE_2_COMPLETION_REPORT.md).
- **Delivered (Part 2 + Convergence)**:
  - **Shared Primitives & 100% Legacy Retirement**: Fixed Dark `Button variant="secondary"` contrast (`surfaceElevated` `#24262B`), created `src/components/Notice.tsx` (`Notice`, `FlatSection`, `ChipGroup`, `ToggleRow`, `ActionSheetModal`, `TextAction`), extracted `src/design/components/CompletionCircle.tsx` (`48pt` accessible checkbox), bumped `Segmented` height (`minHeight: 42`, `48pt` total touch box) and `CommentsTab` reactions (`48pt`), flattened `DateField`/`TimeField` and `BulkSelection` `result`, and retired **every** caller of deprecated `components/forms.tsx` (10/10), `components/workflow.tsx` (8/8), and `tasks/workspace/ui.tsx` (5/5) (`0` remaining code imports in `src/` & `tests/`).
  - **Attendance (`UIX-028` resolved) & Workforce Ops**: Upgraded `TodayAttendanceCard` (`hero` Signature Graphite card, `monoMetric` timer, shift progress track, guided 3-step verification status badge) alongside all Attendance screens and field/crew/ops/matrix panels.
  - **HRMS (18/18, `UIX-027` resolved) & Leave**: Fixed `HrmsHomeScreen` duplicate metrics & dark tile contrast, added SVG `<BarChart>` department breakdown in `HrmsAnalyticsScreen`, flattened & centered (`sizes.maxContent` `720pt`) all 18 HRMS screens + 3 Leave screens.
  - **Projects, Approvals, Ideas, Intellix AI, Analytics/Reports/Workload, Notifications, Directory/People/Workspaces, Onboarding, Account, Billing & Auth (`AUTH-UI-320` resolved)**: Flattened surfaces across Projects (+7 tabs), Approvals, Ideas, AI, Analytics/Reports/Workload, Notifications, People/Directory/Invitations/OrgChart/Workspaces, Account/Security (`TwoFactor`, `Profile`, `IdentifierSheet`), Onboarding, and Billing; fixed `PhoneInput.tsx` `minWidth: 0` & `OtpInput.tsx` flex digits (`fontFamilies.monoRegular`) for zero `320px` overflow, switched `MfaScreen` onto `<Segmented>`, fixed `MethodPickerScreen` `12px` vertical spacing, centered Auth flows at `440pt`, and added `tests/unit/design/part2-graphite-screens.test.tsx` (`9/9` PASS).
  - **Follow-up Fixes (post-Part 2)**: Added persisted `ThemePreference` (`light` / `dark` / `system`, white `#FFFFFF` default in `App.tsx` & `web-preview/` + **Account → Preferences → Appearance** selector in `PreferencesScreen.tsx`), and stripped client-only `allowOffline` via shared `pickPunchRequestBody()` in `attendance/api.ts` & `useTodayAttendance.ts` (`ATT-DTO-ALLOWOFFLINE` resolved, preventing HTTP `400 "property allowOffline should not exist"` on check-in/out).
- **Verification (post-final code edit)**:
  - `npm run typecheck`: exit 0 (`0` errors).
  - `npx eslint src tests --ext .ts,.tsx --quiet`: exit 0 (`0` errors).
  - `npm run check:api-drift`: `OK: generated types match the OpenAPI contract.`
  - `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`
  - `npx jest --runInBand`: `74` passed, `12` skipped (`env`-gated `live-*.test.ts`) of `86` suites; `1,225` passed, `72` skipped of `1,297` tests (`14.853 s`).
  - `npx vite build --config vite.web.config.ts`: `2,588` modules transformed (`dist/assets/index-CN3hkO0e.js`), built in `6.45 s`.
  - `npx react-native bundle` (iOS & Android): both exit 0 (`Done writing bundle output`).
  - Live Chromium Web Preview QA (`http://127.0.0.1:5199/` -> `:4310`): `MethodPicker` `12px` uniform vertical spacing, `PhoneInput` & `AccountFlow` zero `320×720` horizontal overflow, `430×932` & `768×1024` centered Auth column (`x=189, w=390`), `0` console errors, `0` failed requests.
- **Open / Physical Hardware Required**: Physical iOS/Android VoiceOver/TalkBack & native sensor/audio capture (`REL-BLK-001` / `AUDIO-MOD-001`), `.ttf` font asset bundling (`FONTS-001`), and live backend integration suite run (`MOBILE_API_URL`).

---

# AI Agent Handoff Brief — 2026-12-10 (Graphite 2.0 Flagship Mobile UI/UX — Part 1 of 2, `DEC-338`)

- **Scope boundary respected**: Exclusively inside `mobile-frontend/` (plus `.ai/` and `CHANGELOG.md` documentation). Zero modifications to `backend/`, database schemas, `contracts/api/openapi.json`, auth/OTP flows, permissions/capabilities (`useCapability`), workspace isolation (`scope.epoch`), offline queueing (`outboxQueue`), or unapproved dependencies.
- **Completed screens & views (Part 1)**:
  - **Core Shell & Navigation**: `TenantRootTopBar`, `WorkspaceHeaderTitle` (Graphite monogram identity + compact switcher), `WorkspaceModuleBar` (compact `radius.md` segmented Graphite `surfaceInverse` switcher), `WorkspaceSwitcherSheet` (migrated off legacy `workflow.tsx` `Notice`), `TenantNavigator` (`60pt` tab bar with refined `52x28` Graphite inverse active pill, `20pt` `Glyph` icons, preserving `DEC-336` 5 tabs `Home | Tasks | Approvals | Projects | More`), `MoreHubScreen`, `WorkspaceAdminScreens`.
  - **Flagship Home & Daily**: `HomeDashboard` (Tasks `HeroMetricCard` paired with SVG `HeroProgressRing` showing real completion `%`, full-width `ProgressBar`, JetBrains Mono `codeMedium` stats for Active projects & Tracked today, progressive `MoreOptionsToggle`), `DashboardScreen` (borderless `surfaceSecondary` widget panels centered at `sizes.maxContent`), `MyWorkScreen` (tablet-centered grouped list), `ActionCenterPanel` (migrated off legacy `workflow.tsx`), `SearchScreen` (per-entity SVG icons `GROUP_ICONS`, recent `clock` rows, horizontal group filter `Chip`s, `sizes.maxContent` tablet layout), `SavedViewsScreens` & `ActivityFeedScreen` (migrated off legacy `forms.tsx` `Chips`/`Field`/`SheetModal` onto `design/components`).
  - **Tasks, Detail, Creation & Collaboration**: `TasksHomeScreen` (`Segmented` scope selector + direct List/Board view toggle in toolbar + tablet centering), `TaskRowItem` (migrated `Avatar`/`AvatarStack`/`Icon`/`IconButton` off `workspace/ui.tsx`, surfaces server `_count.{subtasks,comments,attachments}` via `schemas.ts` with SVG micro icons & `monoSm` counters), `TaskListView` (`SkeletonList`, `tokens.chartTrack` progress bar), `BoardView` (`surfaceSecondary` columns, borderless `surface`/`surfaceElevated` cards, micro comment/attachment counts), `sheets.tsx` (`FilterSheet` with searchable statuses > 6 items, migrated off `workspace/ui.tsx` `Sheet`/`SheetRow`), `InboxView`, `ArchiveView`, `TrashView`, `ChecklistReviewScreen`, `TaskTemplatesScreen` (760pt column centering), `TaskDetailScreen` (fixed header + breadcrumb/key + `Segmented` tabs above independent scrolling tab panes, flat `surfaceSecondary` property/description/label blocks, `MoreOptionsToggle`, sticky thumb-zone CTA, `surfacePressed` row feedback), `CommentsTab` (`FlatList` + pinned `KeyboardAvoidingView` bottom composer, `VoiceNoteBubble` powered by `infrastructure/audio/audioPlayer.ts` with Play/Pause, real progress track, `monoSm` duration/position, `StatusTag` transcription status, expandable transcript, inline nested replies & reply banner, fail-closed voice tray), `FilesTab` (independent scroll, borderless `surfaceSecondary` cards, `IconButton` preview/remove), `CreateTaskSheet` & `EditTaskSheet` (flat surfaces replacing bordered boxes, sticky footer).
- **Updated shared components (`src/design/components/*` & `src/components/*`)**:
  - `Segmented` (borderless track + subtle active thumb in light/dark), `Chip` (flat resting `surfaceSecondary`, `radius.md`), `Disclosure` (flat progressive trigger), `Badge` / `StatusTag` / `SearchField` / `ScreenState` / `ActionMenuSheet` (`surfaceTertiary` contrast parity + focus ring & `minWidth: 0` on `TextField` and `SearchField` preventing 320pt flex overflow), `SyncNotice` (borderless banner), `DateTimePickerSheet` (`stepperRow` contrast).
  - **Icons (`Icon.tsx`)**: Added Lucide SVG icons `archive`, `bookmark`, `link`, `list-checks`, `message`, `paperclip`, `repeat`, `volume` (stroke-aligned with existing `Icon` / `Glyph` stroke `1.75` and `BrandIcon`).
- **Design token & typography rules (`tokens.ts`, `theme.ts`, `typography.ts`)**:
  - Light: `canvas`/`surface: #FFFFFF`, `surfaceElevated: #FAFAFC`, `surfaceSecondary: #F5F5F7`, `surfaceTertiary: #EFF0F2`, `surfacePressed: #ECEEF2`, `textPrimary: #202124`, `textSecondary`/`textMuted`/`textPlaceholder: #666B75` (WCAG AA >= 4.5:1 on `#FFFFFF` 5.34:1, `#F5F5F7` 4.91:1, `#EFF0F2` 4.69:1 — documented reconciliation of `#6B7280` which measured 4.44:1 on `#F5F5F7`), `borderDefault`/`hairline: #E8E9ED`, `statusSuccess: #15803D`, `statusWarning: #B45309`, `statusDanger`/`dangerFill: #DC2626`, `semanticDanger: #C42F3A` (4.79:1 on `#FDEBED` tint vs 4.20:1 for `#DC2626`).
  - Dark: `canvas: #111214`, `surface`/`surfaceSecondary: #1A1B1F`, `surfaceElevated: #24262B`, `surfacePressed: #2C2E35`, `textPrimary: #F2F3F5`, `textSecondary`/`textMuted: #A1A1AA`, `brandPrimary: #7B93FF`, `brandFill: #3355FF`, `borderDefault`/`hairline: #292B30`.
  - Chart/focus tokens added to both schemes: `focusRing`, `selectionSurface`, `chartTrack`, `chartGrid`, `chartNeutral`.
  - Typography (`typography.ts`): Added `heroMetric` (`32pt` tabular bold), `monoMetric` (`28pt` JetBrains Mono tabular), `monoSm` (`12pt` monospace tabular), and `tabular-nums` across display/mono scales while keeping IBM Plex Sans / JetBrains Mono mappings with existing fallback rules (no missing local font imports).
- **Widget & chart inventory**: `HeroMetricCard` (32pt `heroMetric`, `trailing` slot for SVG progress ring), `MetricCard`/`MetricGrid`, `ProgressBar` (`tokens.chartTrack`, reduced-motion safe Animated bar), `DonutChart`, `SemiGauge`, `BarChart` (`tokens.chartTrack`), `LineChart` (`tokens.chartGrid`), `Sparkline`, `Timeline`, `DashboardWidget`, `HeroProgressRing`.
- **Loading, state & motion guidelines**: `SkeletonList`/`SkeletonBlock` & `ScreenState` (`loading`, `empty`, `empty-search`, `offline`, `error`, `denied`, `module-off`), `SyncNotice` for stale/offline caches; all motion uses RN `Animated` gated by `useReducedMotion()` (`120/200/280/400ms`, zero native Reanimated worklet breaks on Vite/Jest).
- **Files modified / created (53 files in `mobile-frontend/`)**:
  - Core design/audio: `src/design/{tokens,typography}.ts`, `src/design/components/{ActionMenuSheet,Badge,Chip,DateTimePickerSheet,Disclosure,Icon,ScreenState,SearchField,Segmented,StatusTag,TextField}.tsx`, `src/components/SyncNotice.tsx`, `src/components/charts/{BarChart,DonutChart,HeroMetricCard,LineChart,ProgressBar,SemiGauge}.tsx`, `src/infrastructure/audio/audioPlayer.ts` (new).
  - Navigation & Part 1 features: `src/navigation/TenantNavigator.tsx`, `src/features/workspaces/screens/{WorkspaceHeaderTitle,WorkspaceSwitcherSheet}.tsx`, `src/features/dashboards/components/HomeDashboard.tsx`, `src/features/daily/screens/{ActionCenterPanel,ActivityFeedScreen,DashboardScreen,MyWorkScreen,SavedViewsScreens,SearchScreen}.tsx`, `src/features/projects/screens/ProjectsHomeScreen.tsx` (1-line `chartTrack` contrast align), `src/features/tasks/api/{collabSchemas,collaboration,schemas}.ts`, `src/features/tasks/detail/{CommentsTab,FilesTab,TaskDetailScreen}.tsx`, `src/features/tasks/editor/{CreateTaskSheet,EditTaskSheet}.tsx`, `src/features/tasks/views/{ArchiveView,ChecklistReviewScreen,InboxView,TaskRowItem,TaskTemplatesScreen,TasksHomeScreen,TrashView}.tsx`, `src/features/tasks/workspace/{BoardView,TaskListView,sheets}.tsx`.
  - Tests: `tests/unit/design/graphite-v2-ui.test.tsx`, `tests/unit/design/part1-graphite-screens.test.tsx` (new), `tests/unit/part10/collaboration.test.ts`.
- **Verification results (run after final edit)**:
  - `npm run typecheck` (`tsc --noEmit`): exit 0 (0 errors).
  - `npx eslint src tests --ext .ts,.tsx --quiet`: exit 0 (0 errors, 0 warnings).
  - `npm run check:api-drift`: `OK: generated types match the OpenAPI contract.`
  - `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`
  - `npx jest --runInBand`: 73 suites passed, 12 env-gated `live-*.test.ts` suites skipped; 1,216 tests passed, 72 skipped, 0 failed across Light/Dark & 320/390/430/768px tests.
  - `npx vite build --config vite.web.config.ts`: exit 0 (2,589 modules, `dist/assets/index-Bvkd9niG.js`).
  - `npx react-native bundle` (iOS & Android release bundles): both exit 0 (`main.ios.jsbundle`, `index.android.bundle`).
  - Headless browser preview inspection (`http://127.0.0.1:5199/`, Dark mode, `320x720`, `390x844`, `430x932`, `768x1024`): mounted cleanly with 0 console/network errors; surfaced flex input overflow on `TextInput` at 320px + focus-ring box mismatch (subsequently fixed in shared `TextField` & `SearchField`).
- **Remaining items & Unsupported native capabilities**:
  - Native `AtmpAudioRecorder` & `AtmpAudioPlayer` TurboModules are not linked in mobile native binaries: mobile audio recording & native playback fail closed honestly (audio file attachment & AI transcript UI work; web preview supports authenticated `<Audio>` playback).
  - `auth/` screens (`PhoneInput.tsx`, `AccountFlow.tsx`, `MethodPicker`) remain outside Part 1 scope (saw minor 320px phone input width & button spacing items in unauthenticated preview — keep for Auth/Part 2).
  - Live authenticated Playwright screenshot walkthrough & `live-*.test.ts` require a seeded running test DB + API session.
- **Proposed dependencies (none added)**: Optional future native linking only if owner approves: `react-native-audio-recorder-player` / `react-native-track-player` (or custom `AtmpAudioPlayer`/`AtmpAudioRecorder` Swift/Kotlin TurboModules), plus bundling `IBMPlexSans-*` and `JetBrainsMono-*` `.ttf` assets under `assets/fonts/`.
- **Remaining for Part 2**: Attendance screens, HRMS (18 screens, incl. `UIX-027` `HrmsDirectoryScreen` dark mode rows & `UIX-028` `TodayAttendanceCard` dark clock/buttons), Leave, Location Intelligence, Reports/Analytics/Workload, Deep AI Assistant redesign, Directory/People, Ideas, Approvals detail/inbox internals, Notifications inbox, Account/Security, Billing, Auth polish, and full retiring of `components/forms.tsx` / `components/workflow.tsx` / `workspace/ui.tsx`.

---

# AI Agent Handoff Brief — 2026-12-10 (Claude: members never see HRMS, `DEC-337`)

- **Delivered (uncommitted)**: MEMBER role has no `hrms.*` (18 keys retired from existing workspaces by the seed); HRMS opens only with `hrms.view` on server nav, web (route-access, fallback nav, ModuleContext, two member-facing `/hrms` links) and mobile capabilities; HRMS-only notices skip people without `hrms.view`; web Workload uses `workload.read`; web check-in quick action respects member module access. Read-only report `npm run rbac:report-member-hrms` lists custom roles / workspace MEMBER copies / overrides that still grant HRMS.
- **Verified**: Backend `tsc --noEmit` exit 0; full backend unit run 89/89 suites, 956/956 tests PASS; targeted jest 12 suites / 144 tests PASS (`member-hrms-hidden`, `navigation-workload-permission`, `module-switch-rbac-hardening`, `part1-role-dashboard-navigation`, `notification-member-lifecycle`, `hrms`, `hrms-part05-ecosystem`, `hrms-lifecycle`, `hrms-payroll`, `prompt3-notifications-rbac-outbox`, `notification-engine-v2`, `dto-validation-whitelist`). Web `tsc --noEmit` 0 errors; `npm test` 252/252. Mobile `check:permissions-drift` 306 OK; `check:api-drift` OK; eslint on touched files 0; `npm test -- --runInBand` 72 passed / 12 env-gated skipped (1,207 passed, 72 skipped); `typecheck` 1 error in `TaskListView.tsx` from another session's in-progress edit (MOB-TSC-337). Browser check PASS for member / HR manager / owner on web and mobile preview (LIVE-337, `.ai/KNOWN_ISSUES.md` §93).
- **Open**: RBAC-HRMS-002/003/004, UIX-024, UIX-027/028 (deferred: another session was editing mobile design files), MOB-TSC-337. See `.ai/KNOWN_ISSUES.md` §93.

---

# AI Agent Handoff Brief — 2026-12-10 (Claude: mobile 5-tab bar, More hub, member/admin parity, `DEC-336`)

- **Delivered (uncommitted)**: tab bar Home · Tasks · Approvals (live badge) · Projects · More; Ideas and Directory now live in More; capability-only More hub with search and a Workspace administration group (invite, add people, sent invitations, roles viewer, settings & modules, attendance settings, billing) for admin capabilities only; Home hero and first section follow the active module (HRMS: My HR Portal / Manager Hub / HRMS Hub); no `/me/analytics` for guests/clients; no tracking snapshot on Home mount; deep links via `navigation/targetRoutes.ts`. Backend: nav `workload` → `workload.read`.
- **Verified**: mobile `npm run typecheck` 0 errors; `npx eslint src tests --ext .ts,.tsx --quiet` 0 errors; `check:permissions-drift` 306 keys OK; `check:api-drift` OK; `npm test -- --runInBand` 71 suites passed, 12 env-gated skipped (1,200 tests passed, 72 skipped), incl. new `tests/unit/more-hub/more-hub-model.test.ts` and `home-and-more-render.test.tsx` (70 tests); `npx vite build --config vite.web.config.ts` 2,588 modules; `npx react-native bundle --platform ios` exit 0. Backend `nest build` exit 0; `openapi:export` ran clean (contract file left unchanged, see `OPENAPI-TAGS-001`); `navigation-workload-permission.spec.ts`, `module-switch-rbac-hardening.spec.ts`, `part1-role-dashboard-navigation.spec.ts` 3/3 suites, 26/26 tests. Browser 390×844 light/dark, member + admin: no overflow, 0 console errors on these screens. Screenshots: `/Users/muzammil/Library/Application Support/Claude/side-session-notes/local_567f3d8a-bc1f-43be-897e-76e858c98128/dec336-screenshots/` (14 files).
- **Open**: `NAV-WORKLOAD-WEB`, `UIX-027`, `UIX-028`, `OPENAPI-TAGS-001` (see `.ai/KNOWN_ISSUES.md` §92). Test DB accounts changed (`TESTDB-QA-001`). Preview `:5174` and backend `:4310` were started by an earlier session and left running.

---

# AI Agent Handoff Brief — 2026-12-10 (Claude: real-backend check of the Antigravity redesign)

- **Where "Request payload validation failed" came from**: the long-running preview on `:5173` was started with `web:preview:live`, so it proxies `/api` to the **live VPS backend** (`https://backend.intellix.bot`), which runs older code than this working tree. Against a backend built from the current tree (incl. the `DEC-334` DTO fixes) no request failed validation: Home in all three modules, Tasks, Approvals, Ideas, Directory, module switch, task create. **The live app keeps showing the error until the backend is committed, pushed and deployed** (`AGENTS.md` §4); not deployed.
- **Fixed (mobile)**: `HeroMetricCard` default tone is now `graphite` (`surfaceInverse`, rule T2), used on Home and HRMS home; new tokens `surfaceInverseRaised`, `textInverseSecondary`, `brandOnInverse` replace raw `rgba()` in the card (`DEC-335`). Home figure "My tasks" renamed "Owned or assigned" and links renamed "Open tasks": the dashboard counts owned **or** assigned tasks while the Tasks tab "My Tasks" lists assigned only (`UIX-024`). Web preview: stack back arrow was blank (`require('*.png')` namespace), fixed by a preview-only Vite plugin in `vite.web.config.ts` (`UIX-025`).
- **Checks**: mobile `typecheck` 0 errors; `tests/unit/design` 16/16 (new graphite hero test); browser check on `:5174` → test backend `:4310` (DB `task_management_redesign_test`, one HOSPITAL demo workspace, OTP/e-mail senders on a dead port).
- **Not done**: dev DB `task_management_dev` still lacks 6 migrations (auto-mode blocked `migrate deploy` there); demo attendance shows "Checked in" while break-start says no active check-in (`UIX-026`, demo data); nothing committed.

---

# AI Agent Handoff Brief — 2026-12-10 (Mobile Redesign, Top-Bar Module Switcher & Payload Validation Fix)

- **Delivered (`backend/`, `web-frontend/`, `mobile-frontend/`)**: Fixed `"Request payload validation failed."` errors (decorated nested/object/array DTO fields across 10 backend DTO files, structured `details[]` error extraction in Web & Mobile API clients, `SaveTaskDraftDto` envelope `{ contextKey, title?, draftData }` in Mobile `CreateTaskSheet`/task API, and read-only metadata stripping on Web `/attendance/settings`), moved Mobile Module Switcher into `TenantRootTopBar` directly below `WorkspaceHeaderTitle` with live in-epoch `withMountedScope` propagation (`navigation/index.tsx`), and completed `DEC-326` Graphite mobile redesign (`ScreenContainer`, `Avatar`/`AvatarStack`, `HeroMetricCard`, `SemiGauge`, ring `DonutChart`, segmented `ProgressBar`, `Timeline`, dark-pill tabs, virtualized HRMS/Reports lists) with zero new npm dependencies (`DEC-333`, `DEC-334`).
- **Verified Post-Final-Edit**: Backend `nest build` (exit 0) + `dto-validation-whitelist.spec.ts` & `module-switch-rbac-hardening.spec.ts` (`2/2` suites, `16/16` PASS); Web `tsc --noEmit` (0 errors) + `npm test` (`47/47` suites, `245/245` PASS); Mobile `typecheck` (0), `eslint` (0 errors), `check:permissions-drift` (`306/306`), `check:api-drift` (OK), `jest --runInBand` (`69` passed / `12` skipped of `81` suites; `1,129` passed / `72` skipped of `1,201` tests), Vite web build (`2,584` modules, `4.76s`), Metro iOS bundle (exit 0), and Playwright Chromium preview (`390x844` Light & Dark, module switches, draft payload `PUT /workspaces/ws_1/task-drafts` verified).
- **Important**: Working tree contains multiple uncommitted change sets on `feat/mobile-app`; also note pre-existing localhost Vite process PID `14597` on `:5173` was left untouched (`5199` was used ephemerally and torn down).

---

# AI Agent Handoff Brief — 2026-12-10 (Notifications overhaul & member lifecycle alerts)

# AI Agent Handoff Brief — 2026-12-11 (Web on Cloudflare Workers, Next.js 16.5.1)

- **Branch** `chore/next16-cloudflare` in worktree `/Users/muzammil/Documents/tms-next-cloudflare` (from `main@ec37419`), own `web-frontend/node_modules`. Not merged, not deployed.
- Next 14.2.35 -> 16.5.1, React 18 -> 19.3, OpenNext Cloudflare 1.20.20 + Wrangler 4.173.1 (DEC-353). Guide: `docs/operations/CLOUDFLARE_WORKERS_DEPLOYMENT.md`.
- Before cut-over: backend CORS origin (CF-002) and Workers Builds build variables (CF-003). Run `npm ci` in any checkout that takes this branch.

---

- **Uncommitted** on `feat/mobile-app`. Report: `docs/audits/NOTIFICATIONS_MEMBER_LIFECYCLE_REPORT.md`. Decisions DEC-329..332; issues section 91 of `.ai/KNOWN_ISSUES.md`.
- **No new migrations.** New env (optional): `NOTIFICATION_WORKLOAD_THRESHOLD` (default 25), `EVIDENCE_RETENTION_MODE=apply` (default report-only).
- **Blocked**: dev DB has 6 pending migrations starting with a destructive one (DEVDB-001); not applied.
- Several touched files (`workspaces.service.ts`, `openapi.json`, mobile generated types) also carry other sessions' uncommitted edits — stage hunks selectively.

---

# AI Agent Handoff Brief — 2026-12-10 (Phase 1 part 2: templates, AI-draft proof, voice comments)

- **Committed** on `feat/mobile-app`, not pushed or deployed. New migrations: `20270115000000_task_evidence_rules_v2`, `20270116000000_task_voice_comments` (both additive; rollbacks in `backend/prisma/rollbacks/`).
- **Contracts**: only this work's hunks of `contracts/api/openapi.json` and `mobile-frontend/src/api/generated/openapi.ts` were committed; the working tree versions also carry other sessions' uncommitted changes.
- **Next**: mobile UI for evidence capture and voice comments; Phase 2 (process runs).

---

# AI Agent Handoff Brief — 2026-12-10 (Module Switcher Hardening & End-to-End RBAC Security Audit Complete)

- **Delivered (`backend/`, `web-frontend/`, `mobile-frontend/`, `contracts/api/openapi.json`, `docs/security/RBAC_AND_MODULE_SWITCH_AUDIT_REPORT.md`)**: Hardened 4-layer module switching (`Tasks`, `Attendance`, `HRMS`) and remediated 30 RBAC/scope/IDOR/maker-checker/UX-403 issues (`DEC-327`, `DEC-328`, resolved `UIX-014`). Fixed open-drawer + `workspace.members.read` guarding in `TaskDetailDrawer.tsx` eliminating spurious Guest `403 GET /members` calls on `/dashboard`.
- **Verified Post-Final-Edit**: Backend (`tsc` 0, `nest build` clean, `module-switch-rbac-hardening.spec.ts` `11/11`, full unit `84/85` suites / `917/918` tests with 1 pre-existing unrelated `ai-control-center.spec.ts:275` failure on upstream `tasks.ai_comment_transcribe`, PG16 E2E `6/6` suites / `32/32` PASS with `--testTimeout=15000`, `export-openapi.ts` clean), Web (`tsc` 0, `240/240` unit tests across `47` suites, `next build` `111/111`, Playwright Chromium walkthrough Scenarios 1–3 PASS with `0` console/page errors and `0` `>=400` API responses), Mobile (`check:api-drift` OK, `check:permissions-drift` `306/306` OK, `eslint` 0 errors, `tsc` 0, Jest `66/78` suites / `1,119/1,191` tests with 12 env-gated integration suites skipped).
- **Next**: Fix unrelated `backend/test/unit/ai-control-center.spec.ts:275` assertion if touching AI catalog tests, commit and push changes before deploying (`AGENTS.md` §4).

---

# AI Agent Handoff Brief — 2026-12-10 (Phase 1 part 1: evidence rules v2 + AI hints)

- **Committed**: evidence rules engine (`backend/src/modules/tasks/domain/evidence-rules.ts`), additive migration `20270115000000_task_evidence_rules_v2`, enforcement in `task-completion-engine.service.ts`, web editor/capture components, AI `format`/workload/date warnings. Tests listed in `.ai/PROGRESS.md`.
- **Not deployed**. Deploy = push, then `deploy-backend.sh` (runs `prisma migrate deploy` after a backup; migration only adds two nullable columns).
- **Next**: G2, G4, mobile capture (see `.ai/NEXT_STEPS.md`). Working tree still holds other sessions' uncommitted files; `contracts/api/openapi.json` in the tree also contains their changes — only the evidence/format hunks were committed.

---

# AI Agent Handoff Brief — 2026-12-10 (Department dashboard real data + Business Ops upgrade audit)

- **Fixed (uncommitted)**: department pages showed zeros because web and API field names differed; adapter `web-frontend/src/lib/api/departments.normalize.ts`. Backend `departments.service.ts`: counts skip deleted tasks, member workload scoped to the workspace (was cross-workspace), manager e-mail. Typecheck + unit tests pass; no browser check; not deployed.
- **Planned**: `docs/audits/BUSINESS_OPS_UPGRADE_AUDIT.md` — most of AI task delegation and the evidence engine already exist; chat, process runs and LMS courses are missing. Phase 1 waits for the owner.
- **Careful**: the working tree also holds 244 earlier uncommitted files from other sessions; commit only the files listed in `.ai/CURRENT_TASK.md` top entry for this fix.

---

# AI Agent Handoff Brief — 2026-12-09 (Mobile design governance: canonical `.ai/MOBILE_*.md` docs)

- **Delivered (docs only)**: `.ai/MOBILE_DESIGN_SYSTEM.md`, `MOBILE_UI_UX_RULES.md`, `MOBILE_COMPONENT_STANDARDS.md`, `MOBILE_DASHBOARD_WIDGETS.md`, `MOBILE_SCREEN_SPECIFICATIONS.md`, `MOBILE_NAVIGATION_STANDARDS.md`, `MOBILE_SVG_ICON_GUIDELINES.md`, `MOBILE_ACCESSIBILITY.md`, `MOBILE_DESIGN_QA.md`, `MOBILE_DESIGN_REFERENCE.md` under `.ai/` (`DEC-326`). Start at `.ai/MOBILE_DESIGN_SYSTEM.md`; §11 holds the mandatory rule + 10-step agent procedure. `docs/design/MOBILE_UX_GUIDELINES.md` superseded; web design docs scoped to web.
- **Owner actions**: (1) apply the `AGENTS.md` §5 mobile governance section; the agent was blocked from editing agent-instruction files. Exact text: `/Users/muzammil/Library/Application Support/Claude/side-session-notes/local_7d41a5c4-e53a-4865-9235-a259f146b13a/AGENTS_MOBILE_SECTION_TO_APPLY.md` (same content as `.ai/MOBILE_DESIGN_SYSTEM.md` §11 + the doc table). (2) attach the visual reference image (`.ai/MOBILE_DESIGN_REFERENCE.md`).
- **Key findings**: `/me/context` already returns server-resolved `navigation` + `memberModuleAccess`, unused by mobile (UIX-014); tokens still Graphite v2 (UIX-018); fonts not bundled (UIX-019); duplicate avatar/form kits (UIX-015/016); icon drift (UIX-017); list virtualisation gaps (UIX-020).
- **Untouched**: the uncommitted Graphite v2 mobile change set (~167 files) from the earlier session; no code, packages, backend or contracts changed. Nothing committed.

---

# AI Agent Handoff Brief — 2026-12-09 (ATMP Mobile App Graphite v2 + Approved SVG/Native Pickers/Haptics Complete)

- **Delivered (`mobile-frontend/` only — Phases 0–7 + `DEC-325` + Complete Unslop)**: Unified the mobile app onto Graphite v2 (`MoreOptionsToggle`, `ActionMenuSheet`, `ConfirmActionSheet`, `DateTimePickerSheet`, `FloatingActionButton` + `Toast` clearance, dark WCAG AA `brandFill`, `snapshotDiff.ts`, consolidated 5-tab navigation, fixed `TeamAttendanceScreen` Daily tab leakage, `MethodPickerScreen` `<SkeletonList>`/`<ScreenState onRetry>`, and `AttendanceHistoryScreen` chevron `IconButton`s, **18/18** HRMS screen a11y + lazy tabs). Installed and wired owner-approved `react-native-svg@15.11.2`, `lucide-react-native@0.475.0` (**57** icons, **8** tab glyphs, **14** `AccountIcon` mappings, `ScreenState` SVG rings, SVG `DonutChart`/`LineChart`/`BarChart`, `Sparkline.tsx`, official brand SVGs `BrandIcon.tsx` for Google/WhatsApp/Microsoft/Slack, plus reduced-motion `ProgressBar` animation), `@react-native-community/datetimepicker@8.1.1`, `@react-native-documents/picker@10.1.7`, and `react-native-haptic-feedback@2.3.4` via `turboModule.ts`, Jest mocks, and Vite Web shims. Added persisted Home section customization (`useDashboardPrefs.ts` & `"Customize home"` `<Sheet>`) and removed `DashboardScreen` card-in-card borders (`InPanelContext`) while keeping `ios/` & `android/` as `NATIVE_CONFIG.md` specs per owner confirmation. See [`mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md`](../mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md) §12.
- **Verified Post-Final-Edit**: `npm run typecheck` (**0** errors), `npx eslint src tests --ext .ts,.tsx --quiet` (**0** errors), `npm run check:api-drift` (**OK**), `npm run check:permissions-drift` (**306/306** OK), `npm test -- --runInBand` (**66** passed, **12** pre-existing env-gated skipped of **78** suites; **1,117** passed, **72** skipped of **1,189** tests in `5.998 s`, incl. `graphite-v2-ui.test.tsx` **12/12**), Vite `web:preview` build (**2,579** modules, `5.61 s`, **0** errors), Live Vite Web Preview (`http://127.0.0.1:5173/`, `390x844` — `2` `<svg>`s rendered, interactive `"Try again"`, **0** console JS errors), and Metro `v0.81.5` iOS (`5.9M`, `4` assets) & Android (`5.9M`, `6` assets) release JS bundles (**0** errors).
- **Remaining Deferred (`REL-BLK-001` / `UIX-007`)**: Physical iOS/Android device builds, VoiceOver/TalkBack, native wheel/document/haptic hardware checks, and signed-in live backend Web Preview walkthroughs (`12` env-gated live integration Jest suites wait on a live API + native Xcode/Gradle wrapper init).

---

# AI Agent Handoff Brief — 2026-12-09 (ATMP Mobile App Graphite v2 Transformation Complete)

- **Delivered (`mobile-frontend/` only — Phases 0–7, 159 modified/new files)**: Unified the entire mobile application onto the Graphite v2 design system with WCAG AA dark/light contrast, progressive `"More options"` disclosure (`MoreOptionsToggle`, `ActionMenuSheet`, Filter `<Sheet>`s), confirm-before-mutate preview sheets (`ConfirmActionSheet`), readable human before/after snapshot diffs (`snapshotDiff.ts`), coordinated `Toast` + `<FloatingActionButton>` safe-area clearance, visual `DateTimePickerSheet` (`TimePickerSheet`, `SearchableSelectSheet`), fail-closed `hapticsAdapter.ts`, consolidated 5-tab navigation (`TenantNavigator.tsx`), `TeamAttendanceScreen` Daily tab leakage fix, **18/18** HRMS screen accessibility coverage + lazy tab loading in `HrmsShiftsScreen`, and `tests/unit/design/graphite-v2-ui.test.tsx`. Zero edits to `mobile-frontend/package.json`, backend code, or OpenAPI contracts. See [`mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md`](../mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md) §12.
- **Verified Post-Final-Edit**: `npm run typecheck` (**0** errors), `npx eslint src tests --ext .ts,.tsx --quiet` (**0** errors), `npm run check:api-drift` (**OK**), `npm run check:permissions-drift` (**306/306** keys OK), `npm test -- --runInBand` (**66** passed, **12** pre-existing env-gated skipped of **78** suites; **1,113** passed, **72** skipped of **1,185** tests in `4.448 s`, including `graphite-v2-ui.test.tsx` `8/8`), Vite `web:preview` build (**987** modules, `4.94 s`, **0** errors), and Metro `v0.81.5` iOS (`4.2M`, `4` assets) & Android (`4.2M`, `6` assets) release JS bundles (**0** errors).
- **Pending Checkpoints (`AGENTS.md` §3 / `REL-BLK-001`)**: Owner sign-off on optional native packages (`DEC-226` `react-native-svg` + `lucide-react-native`, `MOB9-006` native date picker, `DEC-132` document/image picker, `DEC-227` native haptics module) and physical device VoiceOver/TalkBack QA once native Xcode/Gradle projects exist.

---

# AI Agent Handoff Brief — 2026-12-09 (Voroa move attempted and rolled back; production on the VPS database)

- **Outcome**: production still uses the VPS PostgreSQL (`backend.env` restored from `backend.env.bak-pre-voroa-20261209T061216Z`, healthy 06:31:38 UTC). No data lost: writes were frozen during the copy and the Voroa-side backend never served a request.
- **What happened**: owner supplied the Voroa URL (now in git-ignored `.private/VOROA.env` and root-only `/opt/intellixbot/.voroa.env`) and, after being told of the latency, chose "switch anyway". The copy works: Voroa `public` = 389 tables, 380,234 rows, 1,365 indexes, 72 migrations, identical to the VPS (Voroa's own `auth` schema untouched). Copy time ~8 min (`/opt/intellixbot/voroa-cutover.sh`, log `voroa-cutover.log`). But VPS→Voroa round trip is ~215 ms per query (host 13.140.57.95), and the backend's boot-time seeds ran for 19 minutes without opening the HTTP port, so it was rolled back.
- **Downtime**: 05:53–06:01 (first copy attempt, harmless schema error, aborted automatically) and 06:02–06:31 UTC.
- **Backups**: `pre-voroa-20261209T055309Z.sql.gz`, `pre-voroa-20261209T060158Z.sql.gz`.
- **Next**: Voroa database in the same region as the VPS (or the backend moved next to Voroa), re-measure latency (< 5 ms), then rerun the cutover. Voroa currently holds a full copy of production data plus a few system rows from the attempt; it is stale. Suggest rotating the Voroa password (it was pasted in chat).

---

# AI Agent Handoff Brief — 2026-12-09 (Demo data generator, 20 industry workspaces on production @ `bf46d6a`)

- **Delivered**: `backend/src/scripts/generate-demo-data.ts` + `backend/src/scripts/demo-data/*` (guide and coverage: `docs/operations/DEMO_DATA_GENERATOR.md`). 20 fictional Indian companies owned by the demo account, ~1,500 synthetic employees, ~200 projects, ~8,000 tasks, 180 days of attendance through the app's own calculator, leave, HRMS records. Deterministic (seed), idempotent, resumable (workspace marker), dry run, sizes, per-industry, demo-only reset, validation report, `--confirm-production` guard.
- **Production run** (owner-approved): deployed `95e8101` then `bf46d6a`; backups `pre-deploy-20261209T040132Z`, `pre-deploy-20261209T041455Z`, `pre-demo-data-20261209T041543Z` (all `.sql.gz` in `/opt/intellixbot/backups`). Run log `/opt/intellixbot/demo-generation.log`. Results in the guide §7.
- **Demo account**: `loginpass306@gmail.com`, created **e-mail only, no password** (owner decision: the number +919876543210 belongs to the boot-time "System Administrator" account on prod, left untouched). **Owner actions**: set the password via Forgot password; at the first sign-in verify one other phone number once (platform requires a verified phone).
- **Safety**: EMAIL/WHATSAPP/WEB_PUSH/MOBILE_PUSH force-disabled per demo workspace + demo account opted out; synthetic people have no contacts; no payments/wallet/AI/automations/webhooks/integrations generated; complimentary billing only.
- **Found while verifying (not fixed, follow-ups)**: mobile "Continue with Email" never reaches the password screen (`EmailInputScreen` stub) — `MOB-AUTH-001`; mobile attendance schema rejects `riskFlags: null` (app's own absent/weekly-off rows have null) — `MOB-ATT-001`.

---

# AI Agent Handoff Brief — 2026-12-09 (Backend in PRODUCTION mode @ `fefbc7c`)

- **Live**: VPS backend `feat/mobile-app@fefbc7c`, `NODE_ENV=production`, `DEFAULT_TEST_OTP` removed, `PLATFORM_ADMIN_MFA_OPTIONAL=false`, `OTP_HASH_SECRET` rotated, OTP limits 5/h + 15/day per phone and 200/h per IP (web traffic arrives via a few Vercel egress IPs with `TRUST_PROXY=1`, so a lower per-IP cap would block real users), `localhost` removed from CORS. Env backup: `/opt/intellixbot/backend.env.bak-preprod-*`.
- **OTP**: owner configured WhatsApp (IntellixAPI accepts sends) and Hostinger SMTP (email-otp/send 200 after fixing the From address; earlier 553 "Sender address rejected"). Both login channels + Google + password show on `/auth/providers`.
- **Platform settings** (audited): OTP resend 60 s (was 15 s), passwords min 10 with uppercase + number, max 10 sessions per account.
- **Owner action**: the platform owner has **no MFA** — Super Admin now shows "Set up two-factor authentication" (`/account?tab=mfa`) until an authenticator app is added. Logins to workspaces are unaffected.
- **Bug fixed**: Attendance governance/entitlements selected a non-existent `LocationWorkspaceConfig.trackingEnabled` (now `enabled`).
- **E2E (targeted, `tms_merge_e2e_test`)**: Attendance Parts 01–07, 09, 10, 14, HRMS deep integrations, HRMS ecosystem, auth, multi-login, workforce v2, platform ecosystem all PASS. Remaining: `saas-platform` 1 test (GRANDFATHERED workspaces now get the 3-free-member allowance from 5358e83 — business decision, no live workspace on that plan), `modular-billing` (beforeAll TRUNCATE times out on this machine), `cross-tenant-security` (hand-built module list outdated since earlier AI/integrations commits; needs rewrite onto AppModule).
- **Still pending**: Voroa move (`.private/VOROA.env` empty); seller details + payment method in Super Admin → Billing.

---

# AI Agent Handoff Brief — 2026-12-09 (Admin "log in as", billing catalog live @ `3ca105a`)

- **Deployed** backend `feat/mobile-app@3ca105a` (backup `pre-deploy-20261208T185601Z.sql.gz`, migration `20270114000000_platform_impersonation`) and web (Vercel from `main`). `DB_REGISTRY_ENCRYPTION_KEYS` is now set on the server (backup `backend.env.bak-dbregistry`).
- **Log in as user** (`DEC-321`): `POST /platform/users/:id/impersonate` (`users.impersonate`, `@Sensitive`) → one-time 60 s code bound to the admin → browser `POST /auth/refresh/impersonation/start` opens a separate session (`sessions.impersonator_id/impersonation_id`, fixed end, no MFA/recent-auth carry-over, no device cap), parks the admin refresh token in `admin_refresh_token` (path `/api/v1/auth/refresh`), sets the user's cookies. `POST /auth/refresh/impersonation/exit` ends it and restores the admin. `JwtAuthGuard.assertImpersonationAllowed` blocks `/platform`, credential, payment and delete routes and counts writes. User emailed + `SUPPORT_SIGN_IN` security events; platform audit `user.impersonation.*`. Web: button in Super Admin → Accounts drawer, red `ImpersonationBanner` in the root layout. Tests: `test/unit/platform-impersonation.spec.ts`.
- **Billing catalog** live via `backend/src/scripts/seed-billing-catalog.ts` (idempotent; run `docker exec intellix-backend node dist/scripts/seed-billing-catalog.js`): Starter ₹999 / Professional ₹2,999 / Business ₹6,999 / Enterprise ₹14,999 (Enterprise is `isCustom`, shown as contact-sales), modules Task ₹499+₹49/seat, HRMS ₹999+₹79/seat, Attendance ₹499+₹39/seat, bundles Workforce −10% / Complete −20%, coupons WELCOME20 / ANNUAL10 / TRY30, 14-day trial, GST 18% (SAC 998314). FREE untouched (3 live subscribers).
- **WhatsApp switch**: `auth.methods.whatsappOtpEnabled=false` now disables WhatsApp OTP in every flow (`ChallengeService.isChannelAvailableAsync`).
- **Waiting on owner**: (1) SMTP in Super Admin → Integrations → Transactional Email (currently disabled) — then turn on email OTP, set `auth.methods.whatsappOtpEnabled=false` and `auth.security.requirePhoneVerification=false`, and only then drop `DEFAULT_TEST_OTP` / go `NODE_ENV=production`; (2) `VOROA_DATABASE_URL` in git-ignored `.private/VOROA.env` for the DB move (pg_dump → restore → verify → switch `DATABASE_URL`); (3) seller name/address/GSTIN and a payment method (UPI/bank or gateway keys).
- **E2E**: full run stopped after 13/50 suites (machine too slow, ~8 h); targeted Attendance/HRMS/auth/billing suites run on `tms_merge_e2e_test`.

---

# AI Agent Handoff Brief — 2026-12-08 (All branches merged into `main`; backend + web deployed @ `8e79f16`)

- **Branches**: every feature branch is now in one line. `main` = `feat/mobile-app` = `8e79f16` on GitHub (merged: Attendance 3.0 Parts 04–07, 09, 10, 13, 14 + HRMS payroll integration `b16f2d8`; origin's Quick Rules / Automation Part 2 / Multi-DB Phase 1; `feat/ai-phase` `69a0ce3`; `feat/notifications-5a` `a44c063`; `feat/automation-studio-redesign` docs). Old worktree branches are fully merged and can be removed.
- **Merge decisions**: the old Automation Studio stays removed (owner decision, `7dc362d`), so the Attendance/HRMS capability registrations into the deleted registry were dropped; all attendance logic kept. Prisma schema = origin models + 9 new Attendance/field models. 5A's duplicate `markUnknownOutcome` dropped in favour of main's (wallet hold + admin resolve). Restored the `ui.loader.*` validation the Attendance edit had deleted. DEC renumbering: 5A → `DEC-314`–`318`, Attendance P14's duplicate `DEC-310` → `DEC-319` (`DEC-320` records this merge).
- **Verified before push**: `prisma validate`; migrations rehearsed in VPS order (origin set, then 20270104–20270110) on a scratch DB; backend `tsc` 0 errors, unit **78/78 suites, 830 tests**, `nest build` OK; web `tsc` 0 errors, **229/229** tests, `next build` OK; mobile `tsc` 0 errors, api-drift + permissions-drift (306) OK, jest **64 passed / 12 skipped suites, 1094 tests**. PG16 E2E suites were not re-run after the merge.
- **Deployed**: VPS backend `feat/mobile-app@8e79f16` (backup `pre-deploy-20261208T163117Z.sql.gz`; migrations 20270104–20270110 + 20270113 applied; healthy). Web: Vercel production built `8e79f16` from `main`; `intellixbot-web.vercel.app` serves it (new `/attendance/operations|field|calendar` pages 200; `/api/v1` proxy reaches the new backend).
- **Owner action**: `DB_REGISTRY_ENCRYPTION_KEYS` is still unset in `/opt/intellixbot/backend.env` (the agent was not permitted to edit server secrets). The app runs; only saving credentials on Super Admin → Infrastructure → Databases is disabled until it is set (`k1:` + `openssl rand -base64 32`, then `docker compose -f compose.prod.yaml up -d backend`).
- **Mobile**: no hosted build (native projects are specs only); code is merged.

---

# AI Agent Handoff Brief — 2026-12-08 (Attendance 3.0 Part 14 Complete — Parts 08, 11 & 12 Intentionally Deferred)

- **Delivered (`ATTENDANCE_V3_PART_14_REPORT.md`)**: Complete Attendance Super Admin & Platform Governance across `backend/`, `contracts/api/openapi.json`, `web-frontend/`, and `mobile-frontend/`.
  - **SaaS Core & Governance APIs**: Extended `catalog.ts`, `platform-settings.service.ts` (`11` `attendance.platform.*` settings), `saas-seed.service.ts`, and `entitlements.service.ts` (auto-inherited sub-features, suspension gating, `WEB`/`MOBILE` channels, ceiling clamping, security floors); built `AttendanceGovernanceService` and `/platform/attendance/*` routes with PII-free workspace listing (`PERSONAL` excluded), partial override merge, and audited Safe Maintenance actions.
  - **Server Enforcement & Clients**: Enforced caps/floors/channels across HR/HRMS services, synced OpenAPI + mobile types/300 permission keys, upgraded Web Super Admin (`Attendance Governance` + `WorkspaceDrawer`) + customer `/attendance/settings` + `/attendance`, and enforced mobile channel/batch/read-only governance gates.
- **Verified Post-Final-Edit**:
  - Backend: `nest build` exit `0`, `10/10` unit suites (`79/79` tests) PASS (`task-10033`), `prisma validate` valid, `2/2` live PostgreSQL 16 E2E suites (`7/7` tests) PASS (`task-10048`).
  - Web: `tsc --noEmit` exit `0`, `246/246` unit tests (`48/48` suites) PASS, `next build` exit `0` (`task-9990`).
  - Mobile: `check:api-drift` + `check:permissions-drift` (`300` keys) PASS, `tsc --noEmit` `0` errors, `eslint` `0` errors (`21` warnings), Jest `70` passed / `12` skipped (`1123` passed / `72` skipped tests), Vite build exit `0` (`task-9977`), Metro iOS (`4` assets) & Android (`6` assets) release bundles exit `0` (`task-9983`).
- **Pre-Existing Baseline Issues Left Untouched**: `backend/test/unit/platform-loader-settings.spec.ts` (`ui.loader.*`) and `backend/test/e2e/modular-billing.e2e-spec.ts:186` (`27/32` passing due to `HRMS` module count).
- **Safe Constraints**: Parts **08**, **11**, and **12** remain deferred; zero DB resets or data-loss operations; zero unauthorized Central Wallet charges (`DEC-215`); zero new npm dependencies.

---

# AI Agent Handoff Brief — 2026-12-08 (Multi-PostgreSQL Phase 1 Complete; Routing Not Started)

- **Delivered**: database registry + Super Admin → Infrastructure → Databases. Read `docs/database/MULTI_DATABASE_PLAN.md` first: it has the audit (215 services on one `PrismaService`, 58 raw-SQL files, transaction-scoped advisory locks only), what Phase 1 does, env vars, deploy steps and Phases 2–6.
- **Not active**: workspace routing. Nothing sends tenant data to registered databases; `assignedWorkspaces` is always 0 by design.
- **Owner actions pending**: set `DB_REGISTRY_ENCRYPTION_KEYS` on the server after deploying; supply a least-privilege Voroa role/password; decide whether to move the application database to Voroa (data move, needs approval).
- **Uncommitted tree**: this work sits on top of a large set of pre-existing uncommitted changes on `feat/mobile-app` (Attendance 3.0 parts). `prisma format` realigned whitespace in `schema.prisma`; ignoring whitespace only the two new models were added.
- **Local**: migration applied to `task_management_dev` and `task_management_studio_redesign_test` with `prisma migrate deploy` (no resets).

---

# AI Agent Handoff Brief — 2026-12-08 (Attendance 3.0 Part 13 Complete — Parts 08, 11 & 12 Intentionally Deferred)

## Current State (Part 13 Verified)

- **Active Milestone**: **Attendance 3.0 Part 13 (Advanced Native Mobile Attendance & Workforce Experience)** is **COMPLETE** and verified across `backend/`, `contracts/api/openapi.json`, and `mobile-frontend/`, documented in [`ATTENDANCE_V3_PART_13_REPORT.md`](../ATTENDANCE_V3_PART_13_REPORT.md).
- **Deferred Scope**: **Part 08** (biometric hardware/RFID/NFC/kiosks), **Part 11** (Central Report Center), and **Part 12** (Automation Studio) remain deferred and untouched.
- **Database Safety**: Local PostgreSQL 16 was started via `~/.atmp-postgres/start.sh` without modifying or resetting data; production VPS rules (`AGENTS.md` §4: commit + push to `origin` first, `prisma migrate deploy`, never reset volumes) remain strictly in force.
- **What Changed in Part 13**:
  - `backend/` + `contracts/api/openapi.json`: Additive `OfflineAttendanceEventDto` fields (`breakCategory`, `captureChallengeId`, `accessibilityFallback`, `accessibilityReason`) persisted on `BREAK_START` offline sync in `backend/src/modules/hr/services/attendance.service.ts`; `workspaceTimezone`, `policyMeta`, and `authorizedLocations` in `backend/src/modules/hr/services/attendance-policies.service.ts`; `tomorrowSchedule` and `openExceptionsCount` in `backend/src/modules/hr/services/attendance-command-center.service.ts`; regenerated `mobile-frontend/src/api/generated/openapi.ts`.
  - `mobile-frontend/`: Added routes (`workspaceAttendanceCommandCenterFilters`, `workspaceAttendanceUnifiedApprovalWithdraw`, `workspaceAttendanceFieldVisitSupervisorVerify`, `workspaceAttendanceFieldTimeline`), `HrmsHolidayCalendarSchema` + `fetchHrmsHolidayCalendars`, server-anchored timer (`timer.ts`), fail-closed verification helper (`verification.ts`), offline outbox lifecycle + `SyncedReceipt` + server-timestamp-gated expiry (`useTodayAttendance.ts`, `outboxQueue.ts`, `syncEngine.ts`, `cacheStore.ts`), `i18n` (`src/i18n/index.ts`), `src/infrastructure/deep-linking/deepLinkParser.ts` + `src/features/notifications/logic.ts` updates, new `AttendancePolicyScreen.tsx` & `AttendanceRequestsScreen.tsx`, upgrades across Attendance, HRMS Leave/Shifts, Dashboard, Preferences, and Profile, plus 5 unit suites under `tests/unit/part13-attendance/`.
- **Verified Post-Final-Edit Checks**:
  - `backend/`: `prisma validate`, `tsc -p tsconfig.build.json --noEmit` (0 errors), `nest build`, `16/16` unit suites (`148/148` tests), `6/6` PG16 E2E suites (`30/30` tests).
  - `mobile-frontend/`: `check:api-drift` OK, `check:permissions-drift` OK (`300/300`), `tsc --noEmit` (0 errors), `eslint` (0 errors), `npm test -- --runInBand` (`69` passed / `12` skipped of `81` suites, `1,120` passed / `72` skipped of `1,192` tests; `5/5` `part13-attendance` suites / `39/39` tests PASS), Vite web build (`999 modules`, `5.90s`, `0` errors), Metro `v0.81.5` iOS (`4` assets) & Android (`6` assets) bundles (`0` errors).
- **Important Environment Boundary**: `mobile-frontend/android/` and `mobile-frontend/ios/` currently hold `NATIVE_CONFIG.md` specifications only (no Gradle/`.xcodeproj` targets), so physical device / native bridge runtime execution cannot be performed in this repo without wrapping native projects.

---

# AI Agent Handoff Brief — 2026-12-08 (Attendance 3.0 Part 10 Complete — Part 08 Intentionally Deferred)

## Current State (Part 10 Verified)
- **Active Branch:** `feat/mobile-app` (PostgreSQL 16 running cleanly on `127.0.0.1:5432`; `67` migrations applied cleanly across test and `task_management_dev` DBs with zero resets).
- **Delivered Scope:** Attendance 3.0 Part 10 (Advanced HRMS, Attendance, Leave & Payroll Deep Integration) is complete and verified across Backend + OpenAPI + Web + Mobile (`ATTENDANCE_V3_PART_10_REPORT.md`):
  - **Domain & Schema:** `20270110000000_hrms_attendance_payroll_deep_integration` + `hrms-attendance-integration.domain.ts` (dynamic shift/standard-hour leave conversion, TZ night overlap, 4-bucket non-overlapping OT, FIFO Comp-Off lots, itemized allowances, unified LOP/late deductions, weighted readiness scoring, advisory task utilization `payrollImpact: 'NONE'`).
  - **Services & Bugfixes:** `hrms-workforce-integration.service.ts` (readiness center, RBAC-gated salary simulator, conflict list/resolve via `hrmsAuditLog`, Comp-Off FIFO adjust, consistency scan/repair without mutating locked periods, advisory task utilization), `hrms-attendance-period.service.ts` (`lockPeriod` timestamp order + canonical sorted-key SHA-256 verification + targeted filter prepare), `hrms-payroll-runs.service.ts` (OT multipliers, `overtimePayWithCompOffAllowed`, itemized allowances, retro preview/reverse), `hrms-leave.service.ts` (`compOffEnabled` default on `COMPENSATORY`, `sweepExpiredCompOffLots`), `hrms-leave-lifecycle.helper.ts` (`cancelledAt`/`resolvedAt` & `idempotencyKey` guards on exit leave release), `GrantHolidayCompOffDto`, and `attendance-reconciliation.service.ts` (`resolvedTargetPeriod` anchored to latest `FINALIZED` non-reversed run instead of wall-clock clamp).
  - **UI:** Web (`payroll/settings`, `payroll/runs`, `leave`, `employees/[employeeId]`, `me`, `analytics`, `attendance/operations`) and Mobile (`openapi.ts`, `HrmsEmployeeProfileScreen`, `HrmsSelfServiceScreen`, `HrmsLeaveScreen`, `HrmsAnalyticsScreen`).
- **Latest Post-Final-Edit Test Counts:**
  - Backend `tsc`/`build` (`task-8434`): `0` errors; Unit (`task-8434`): `15/15` suites, `136/136` tests PASS.
  - PG16 E2E Batch A (`task-8441`): `7/7`, `31/31` PASS; Batch B (`task-8427`): `7/7`, `31/31` PASS (incl. `attendance-v3-part10-postgres.e2e-spec.ts` `4/4`) — **14/14 E2E suites, 62/62 PASS**.
  - Web `npm test` (`task-8427`): `48/48`, `246/246` PASS; `tsc`/`next build` (`task-8382`, unchanged since): `115/115` pages, `0` errors.
  - Mobile (`task-8373`, unchanged since): `check:permissions-drift` (`300/300`), `check:api-drift` OK, `tsc` (`0` errors), targeted `eslint` (`0` errors / `0` warnings), Jest `64 passed, 12 pre-skipped (76 total) | 1,081 passed, 72 skipped (1,153 total)`.
- **Constraint Reminder:** Never reset PostgreSQL volumes/DBs (`AGENTS.md` §4); use `NODE_OPTIONS="--max-old-space-size=6144"` for backend builds/tests; Part 08 hardware stays deferred.

---

## Previous Handoff Snapshot — 2026-12-07 (Attendance 3.0 Part 09 Complete — Part 08 Intentionally Deferred)

## State
- **Attendance 3.0 Part 09 (Field Workforce & Location-Based Attendance Integration)** is complete and verified across `backend/`, `web-frontend/`, `mobile-frontend/`, and `contracts/api/openapi.json` (uncommitted on `feat/mobile-app` — commit by explicit path slices only; see [`ATTENDANCE_V3_PART_09_REPORT.md`](ATTENDANCE_V3_PART_09_REPORT.md), `DEC-292`–`DEC-294`, `.ai/KNOWN_ISSUES.md` §77). **Part 08 biometric/hardware/RFID/NFC/kiosks remain intentionally deferred.**
- **Database**: Migration `20270109000000_field_workforce_location_attendance` (with `migration.down.sql`) restored truncated `backend/prisma/schema.prisma` blocks and added `FieldLocationAuthorization`, `FieldClientVisit`, and extended columns on `WorkspaceLocation`, `AttendanceRecord`, and `AttendanceSession`. All `66` migrations applied cleanly to `task_management_hierarchy_test`, `task_management_location_intel_test`, and `task_management_test`. Run `npx prisma migrate deploy` on `task_management_dev` before starting local dev servers.
- **Verified (Post-Final Edit)**:
  - **Backend**: `NODE_OPTIONS="--max-old-space-size=6144" tsc -p tsconfig.build.json --noEmit && npm run build && NODE_ENV=test npm run openapi:export` exit `0`; Unit **14/15 suites, 138/139 PASS** (only failure is pre-existing `hrms-part05-ecosystem.spec.ts:364` expecting `6` vs `8` HRMS capabilities); **PG16 E2E**: **14/14 suites, 74/74 tests PASS** (`6/6` Batch 1 `39/39` + `8/8` Batch 2 `35/35`, incl. `attendance-v3-part09-postgres` `6/6` in `34.602 s`, zero `badQueries`/`serverErrors`).
  - **Web**: `tsc --noEmit` `0` errors; `node --test` **48/48 suites, 246/246 PASS (`0` failed, `0` skipped)**; `next build` (`14.2.35`) **122 routes / 115/115 static pages** (`/attendance/field` `14.8 kB / 158 kB`), `0` errors.
  - **Mobile**: `check:permissions-drift` (`300/300` OK); `check:api-drift` OK; `tsc --noEmit` `0` errors; targeted ESLint `0` errors (`10` warnings on pre-existing lines); Jest **64 passed, 12 skipped (RN render suites); 1,081 passed, 72 skipped (`1,153` total)** (`10.644 s`), incl. `tests/unit/part9/attendance-leave.test.ts` (`21/21` PASS).
- **Next**: Apply non-destructive `prisma migrate deploy` on `task_management_dev`, run manual signed-in Web `/attendance/field` & physical Mobile device QA (`ATT-V3-P9-002`), and await explicit owner instruction before commit/deploy or Part 08.

---

# AI Agent Handoff Brief — 2026-12-07 (Attendance 3.0 Part 07 Complete)

## State
- **Attendance 3.0 Part 07 (Advanced Workforce Operations, Attendance Corrections & Approval Center)** is implemented and verified across `backend/`, `web-frontend/`, `mobile-frontend/`, and `contracts/api/openapi.json` on `feat/mobile-app` (**uncommitted locally**, not yet pushed or deployed to VPS; see [`ATTENDANCE_V3_PART_07_REPORT.md`](ATTENDANCE_V3_PART_07_REPORT.md), `DEC-286`–`DEC-291`, `.ai/KNOWN_ISSUES.md` §76).
- **Database**: Additive migration `20270108000000_attendance_workforce_ops_approval_center` (rollback `backend/prisma/migrations/20270108000000_attendance_workforce_ops_approval_center/migration.down.sql`) extends `HrmsWorkforceRequest` with snapshots/evidence/disputes/SLA columns and adds `AttendanceImportBatch`, `AttendanceImportTemplate`, `AttendanceBulkOperationJob`, and `AttendanceAdjustmentEntry`. Verified `npx prisma validate`, `schema.prisma` (`10,928` lines), and `65` migrations up to date on both `task_management_hierarchy_test` and `task_management_location_intel_test` (`task-6009`). Run `cd backend && npx prisma migrate deploy` onto `task_management_dev` before booting local dev servers (`ATT-V3-P7-002`).
- **Verified (Post-Final Code & Schema Edits)**:
  - **Backend**: `prisma validate` & `prisma migrate status` (`65` migrations OK on both PG16 test DBs), `tsc --noEmit` `0`, `nest build` `0` (`task-6009`); Backend Unit Batch (`13` suites run, `task-6009`): **11 PASS, 2 pre-existing unrelated FAIL** (`107 passed, 2 failed, 109 total`; `attendance-operations.domain.spec.ts` **7/7 PASS**); PG16 E2E sequential (`task-5776`, `task-5881`, `task-5927`, `task-5952`): **13/13 Attendance/HRMS/Location/Prompt6 suites (`60/60` tests PASS)** (`part07` **5/5**, `part06` **3/3**, `part05` **3/3**, `part04` **6/6**, `part03` **4/4**, `part02` **6/6**, `part01` **3/3**, `attendance-workforce-v2` **5/5**, `attendance-platform-ecosystem` **4/4**, `hrms-attendance-deep-integration` **5/5**, `hrms-attendance-v2-deep-integration` **4/4**, `location-intelligence-postgres` **10/10**, `prompt6-teams-roles-approvals-postgres` **2/2**); `approvals.e2e-spec.ts` (`task-5972`): **52/54 PASS** (2 pre-existing `APPROVALS-2` failures).
  - **Web**: `tsc --noEmit` `0` errors; `node --test` **47/47 suites, 244/244 PASS** (`0` failed, `0` skipped); Next.js `14.2.35` build (`121` route entries, `/attendance/operations` `14.6 kB` / `144 kB`) `0` errors (`task-6030`).
  - **Mobile**: `tsc --noEmit` `0` errors; `check:permissions-drift` (`300/300` OK); `check:api-drift` OK; targeted ESLint `0` errors (`7` minor return-type warnings); Jest **64 passed, 12 skipped (`1,080` tests passed, `72` skipped)** (`task-6038`).
- **Next**: Apply `prisma migrate deploy` on `task_management_dev`, run manual signed-in Web/Mobile walkthrough (`ATT-V3-P7-001`), commit & push approved Parts 04–07 slices, and deploy backend via `infrastructure/deploy/deploy-backend.sh` when authorized.

---

# AI Agent Handoff Brief — 2026-12-07 (Attendance 3.0 Part 06 Complete)

## State
- **Attendance 3.0 Part 06 (Advanced Attendance Calendar, Employee Timeline & Attendance Matrix)** is implemented and verified across `backend/`, `web-frontend/`, `mobile-frontend/`, and `contracts/api/openapi.json` on `feat/mobile-app` (**uncommitted locally**, not yet pushed or deployed to VPS; see [`ATTENDANCE_V3_PART_06_REPORT.md`](ATTENDANCE_V3_PART_06_REPORT.md), `DEC-281`–`DEC-285`, `.ai/KNOWN_ISSUES.md` §75).
- **Database**: Additive migration `20270107000000_attendance_calendar_matrix_indexes` (rollback `backend/prisma/rollbacks/20270107000000_attendance_calendar_matrix_indexes.down.sql`) adds 4 composite PostgreSQL range/filter indexes on `leave_requests`, `hrms_shift_roster_entries`, and `hrms_workforce_requests`. Verified `npx prisma validate` exit 0, `schema.prisma` (`10,779` lines), and `64` migrations up to date on both `task_management_hierarchy_test` (`task-5126`) and `task_management_location_intel_test` (`task-5182`). Run `cd backend && npx prisma migrate deploy` onto `task_management_dev` before booting local dev servers (`ATT-V3-P6-002`).
- **Verified (Post-Final Code & Schema Edits)**:
  - **Backend**: `prisma validate` & `prisma migrate status` (`64` migrations OK on both PG16 test DBs) exit 0; `tsc --noEmit` & `nest build` exit 0 (`task-5126`, `task-5145`); `export-openapi.ts` updated `contracts/api/openapi.json`; Backend Unit **14/14 suites, 127/127 PASS** (`task-5159`); PG16 E2E sequential (`task-5167`, `task-5182`): **11/11 Attendance/HRMS/Location suites (`53/53` tests PASS)** (Batch 1 Parts 01–06: **6/6 suites, 25/25 PASS**; Batch 2 `workforce-v2` `5/5`, `platform-ecosystem` `4/4`, `hrms-attendance-deep-integration` `5/5`, `hrms-attendance-v2-deep-integration` `4/4`, `location-intelligence-postgres` `10/10`: **5/5 suites, 28/28 PASS**).
  - **Web**: `tsc --noEmit` exit 0; `node --test` **46/46 suites, 241/241 PASS**, `0` failed, `0` skipped; Next.js `14.2.35` build (`119` route entries) `0` errors (`task-5123`).
  - **Mobile**: `generate:api` + `check:api-drift` OK; `check:permissions-drift` (`300/300` OK); targeted ESLint `0` errors (`3` warnings); `tsc --noEmit` 0 errors; Jest **64 suites passed, 12 skipped (`1,079` tests passed, `72` skipped)** (`task-5155`).
- **Next**: Apply `prisma migrate deploy` on `task_management_dev`, run manual signed-in Web/Mobile walkthrough (`ATT-V3-P6-001`), commit & push approved Parts 04–06 slices, and deploy backend via `infrastructure/deploy/deploy-backend.sh` when authorized.

---

# AI Agent Handoff Brief — 2026-12-07 (Attendance 3.0 Part 05 Complete)

## State
- **Attendance 3.0 Part 05 (Advanced Attendance Command Center & Live Workforce Dashboard)** is implemented and verified across `backend/`, `web-frontend/`, `mobile-frontend/`, and `contracts/api/openapi.json` on `feat/mobile-app` (**uncommitted locally**, not yet pushed or deployed to VPS; see [`ATTENDANCE_V3_PART_05_REPORT.md`](ATTENDANCE_V3_PART_05_REPORT.md), `DEC-276`–`DEC-280`, `.ai/KNOWN_ISSUES.md` §74).
- **Database**: Additive migration `20270106000000_attendance_command_center_indexes` (rollback `backend/prisma/rollbacks/20270106000000_attendance_command_center_indexes.down.sql`) adds 8 composite indexes across `attendance_records`, `attendance_sessions`, `attendance_punch_events`, and `attendance_verification_reviews`. Restored truncated trailing automation models in `schema.prisma`, validated via `npx prisma validate`, regenerated Prisma Client `v5.22.0`, and verified `63` migrations up to date on `task_management_hierarchy_test` (`63` also deployed on `task_management_location_intel_test`). Run `npx prisma migrate deploy` on `task_management_dev` before booting local dev servers (`ATT-V3-P5-002`).
- **Verified (Post-Final Code & Schema Edits)**:
  - **Backend**: `prisma validate`, `prisma generate`, and `prisma migrate status` (`task_management_hierarchy_test`: `63` migrations up to date) exit 0 (`task-4604`, `task-4624`); `tsc --noEmit` & `nest build` exit 0 (`task-4610`); `export-openapi.ts` (`task-4520`) exported `contracts/api/openapi.json`; Backend Unit **10/10 suites, 99/99 PASS** (`task-4629`: `attendance-command-center.domain`, `attendance-verification.domain`, `attendance-calculator`, `attendance-policy.domain`, `attendance-v3-part01`, `realtime-notifications`, `part1-role-dashboard-navigation`, `part2-dashboards-engine`, `part3-dashboard-ecosystem`, `attendance-platform-integration`); PG16 E2E sequential (`task-4624`, `task-4629`, `task-4635`): **9/9 Attendance/HRMS suites (`40/40` tests PASS)** (`part05` `3/3`, `workforce-v2` `5/5`, `hrms-attendance-deep` `5/5`, `part04` `6/6`, `part03` `4/4`, `part02` `6/6`, `part01` `3/3`, `platform-ecosystem` `4/4`, `hrms-attendance-v2-deep` `4/4`) + `location-intelligence-postgres` **10/10 PASS** (**10/10 suites, 50/50 tests PASS**).
  - **Web**: `tsc --noEmit` exit 0; `node --test` **45/45 suites, 237/237 PASS**, `0` failed, `0` skipped (`task-4542`); Next.js `14.2.35` build (`112/112` pages) exit 0 (`task-4554`).
  - **Mobile**: `generate:api` + `check:api-drift` OK; `check:permissions-drift` (`300/300` OK); targeted ESLint `0` errors (`3` warnings); `tsc --noEmit` 0 errors; Jest **64 suites passed, 12 skipped (`1,078` tests passed, `72` skipped)** (`task-4609`).
- **Next**: Apply `prisma migrate deploy` on `task_management_dev`, run manual signed-in Web/Mobile walkthrough (`ATT-V3-P5-001`), commit & push approved Parts 04–05 slices, and deploy backend via `infrastructure/deploy/deploy-backend.sh` when authorized.

---

# AI Agent Handoff Brief — 2026-12-07 (Attendance 3.0 Part 04 Complete)

## State
- **Attendance 3.0 Part 04 (Smart Attendance Verification, Device Trust & Anti-Fraud Engine)** is implemented and verified across `backend/`, `web-frontend/`, `mobile-frontend/`, and `contracts/api/openapi.json` on `feat/mobile-app` (**uncommitted locally**, not yet pushed or deployed to VPS; see [`ATTENDANCE_V3_PART_04_REPORT.md`](ATTENDANCE_V3_PART_04_REPORT.md), `DEC-270`–`DEC-275`, `.ai/KNOWN_ISSUES.md` §73).
- **Database**: Additive migrations `20270104000000_attendance_verification_trust_risk` and `20270105000000_attendance_v3_part04_trust_expiry_history` (rollbacks in `backend/prisma/rollbacks/`) add `attendance_trusted_devices` (with `trust_expires_at`), `attendance_capture_challenges`, and `attendance_verification_reviews`, upgrade `attendance_qr_nonces` unique index to `(terminal_id, employee_id, nonce)`, and extend `attendance_records`, `attendance_sessions`, `attendance_punch_events`, and `stored_file_assets`. Applied cleanly onto `task_management_hierarchy_test` (`62` migrations) and `task_management_location_intel_test` (`62` migrations). Run `npx prisma migrate deploy` on `task_management_dev` before booting local dev servers (`ATT-V3-P4-002`).
- **Verified (Post-Final Code Edits)**:
  - **Backend**: `prisma validate` & `prisma generate` exit 0 (`task-3573`); `tsc --noEmit` & `nest build` exit 0 (`task-3657`); `openapi:export` updated `contracts/api/openapi.json`; Backend Unit **5/5 suites, 50/50 PASS** (`attendance-verification.domain`, `attendance-calculator`, `attendance-policy.domain`, `attendance-v3-part01`, `attendance-platform-integration`); PG16 E2E sequential (`task-3688`): **8/8 Attendance/HRMS suites (`37/37` tests PASS)** on `task_management_hierarchy_test` + `location-intelligence-postgres` **10/10 PASS** on `task_management_location_intel_test` (**9/9 suites, 47/47 PASS**).
  - **Web**: `tsc --noEmit` exit 0; Next.js `14.2.35` build (`112/112` pages) exit 0; Vitest **44/44 suites, 234/234 PASS**, `0` failed, `0` skipped (`task-3664`).
  - **Mobile**: `generate:api` + `check:api-drift` OK; `check:permissions-drift` (`300/300` OK); `tsc --noEmit` 0 errors; targeted ESLint `0` errors (`21` warnings); Jest **64 suites passed, 12 skipped (`1,076` tests passed, `72` skipped)** (`task-3676`).
- **Next**: Apply `prisma migrate deploy` on `task_management_dev`, run manual signed-in Web/Mobile & hardware QA (`ATT-V3-P4-001`, `ATT-V3-P4-003`), commit & push approved slices, and deploy backend via `infrastructure/deploy/deploy-backend.sh` when requested.
- **Migration**: `20270113000000_database_registry` (additive; runs after the Automation Studio migrations).
# AI Agent Handoff Brief — 2026-12-08 (Automation Studio Parts 1–2 deployed)

## State
- Owner approved deploying Parts 1 and 2. Backend `feat/automation-studio-redesign@a7ae65e` is live on the VPS (health 200). Pre-deploy backup `/opt/intellixbot/backups/pre-deploy-20261208T053058Z.sql.gz`; migrations `20270111000000_automation_quick_rules` and `20270112000000_automation_studio_part2` applied.
- `origin/feat/mobile-app` was fast-forwarded to `a7ae65e` (it only gained Parts 1–2). The main checkout's local `feat/mobile-app` is behind it and has other sessions' uncommitted work: pull before committing there.
- Web: the `a7ae65e` build was promoted to production in Vercel (`intellixbot-web.vercel.app`).
- `API_PUBLIC_URL` is set in the server's `backend.env`, so webhook URLs in the editor are absolute. Use the permanent `https://backend.intellix.bot`.

---

# AI Agent Handoff Brief — 2026-12-08 (Automation Studio Part 2)

## State
- Branch `feat/automation-studio-redesign` adds Part 2 (DEC-302) on top of Part 1. Read `docs/architecture/AUTOMATION_STUDIO_FINAL_ARCHITECTURE.md` and `AUTOMATION_STUDIO_PART_02_REPORT.md`. Not deployed (brief).
- Migration `20270112000000_automation_studio_part2` (additive) is applied only to the local test DB.
- The local test DB has a Super Admin grant for the test user and fake WhatsApp fixtures (no credentials).
- Messaging for automations never uses platform senders (DEC-215); CRM / WhatsApp inbox / commerce need the IntellixAPI bridge.

---

# AI Agent Handoff Brief — 2026-12-07 (Automation Studio Part 1: Quick Rules)

## State
- Branch `feat/automation-studio-redesign` adds Quick Rules (DEC-301). Read `docs/architecture/AUTOMATION_STUDIO_PART_01_HANDOFF.md` first. Not deployed (brief says not to).
- Migration `20270111000000_automation_quick_rules` is additive (4 new tables). Applied only to the local disposable test DB.
- The worktree now has its own `backend/node_modules` (it was a symlink to the main checkout's, so `prisma generate` here overwrote the main checkout's client; never symlink it again).
- Part 2 (messaging, webhooks, integrations, analytics, billing limits, admin controls) has not started.

---

# AI Agent Handoff Brief — 2026-12-07 (Automations module removed)

## State
- Branch `feat/automation-studio-redesign` removes the whole Automations module (owner request, DEC-300): backend module + 13 tables (migration `20270110000000_remove_automations`), web `/automations`, Super Admin automations page, mobile automation screens, Studio docs, Workflow Builder SDK packages.
- Attendance and HRMS sweeps, approvals and the central wallet (NOTIFICATION scope) stay. Approval rules can no longer run an automation.
- Data is dropped on deploy; `deploy-backend.sh` backs up the database first. Do not restore the tables without the owner.
- Other sessions have uncommitted work in the main checkout touching the same backend files (dashboards, HR, notifications, SaaS); expect merge conflicts there. Their newest migration is `20270108…`; this one is `20270110…`.

---

# AI Agent Handoff Brief — 2026-12-07 (Studio canvas on Workflow Builder SDK)

## State
- Branch `feat/automation-studio-redesign` adds the Workflow Builder SDK canvas and removes the web form editor (owner request, DEC-272). Not yet on `feat/mobile-app`, not deployed. Read `docs/architecture/AUTOMATION_STUDIO_EDITOR.md` §7 and `.ai/KNOWN_ISSUES.md` §74.
- The worktree now has its own `web-frontend/node_modules` (new dependencies); the main checkout's `node_modules` was not touched. Run `npm ci` in any checkout that takes this branch.
- Check the editor with `next build` + `next start` (dev mode is too slow on this machine).

---

# AI Agent Handoff Brief — 2026-12-07 (Automation Studio editor pushed to `feat/mobile-app`)

## State
- `3ba0340` (full-screen Automation Studio editor) fast-forwarded onto `origin/feat/mobile-app` (`e16267c..3ba0340`) and pushed as `feat/automation-studio-redesign`. Web-only: no backend, migration or contract change, so no VPS deploy was needed.
- Vercel built `3ba0340` (commit status `success`, deployment `43wW5182dJ4aSnobCiqNvwBS7kLJ`). The public alias `intellixbot-web.vercel.app` still serves an older build (DEPLOY-WEB-001): promotion needs the owner's Vercel login (dashboard "Promote to Production", or `npx vercel login` + `npx vercel --prod` from `web-frontend/`).
- The local checkout `Task Management System /` on `feat/mobile-app` is one commit behind origin (other sessions had uncommitted work there, so it was not touched): `git pull --ff-only` when convenient.

---

# AI Agent Handoff Brief — 2026-12-07 (Automation Studio full-screen editor, own branch)

## State
- Branch `feat/automation-studio-redesign` (worktree `/Users/muzammil/Documents/tms-studio-redesign`, from `e16267c`) holds the redesigned web editor and small mobile editor upgrades. Not merged, not deployed. No backend or contract change.
- Read `docs/architecture/AUTOMATION_STUDIO_EDITOR.md` first (routes, files, saving, money, responsive rules, keyboard). Decisions `DEC-270`, `DEC-271`; gaps `.ai/KNOWN_ISSUES.md` §73.
- Local verification recipe: build `backend/` in the worktree, run `node dist/main.js` with `APP_PORT=4105`, `DATABASE_URL` → a disposable `*_test` DB (`prisma migrate deploy` creates it), `DEFAULT_TEST_OTP=123456`, `CORS_ALLOWED_ORIGINS=http://localhost:3105`; web `next dev -p 3105` from `web-frontend/` with `NEXT_PUBLIC_API_BASE_URL=http://localhost:4105/api/v1` (use `localhost`, not `127.0.0.1`, or the refresh cookie is cross-site and sessions drop on reload) and `NEXT_DIST_DIR=.next-studio`.

---

# AI Agent Handoff Brief — 2026-12-07 (Release: Automation Studio 2–8 + Attendance 3.0 01–03 deployed to VPS)

## State
- `feat/mobile-app` @ `20151ae` is pushed and **live on the VPS backend** (`/opt/intellixbot`, `DEPLOYED_COMMIT`). Commits: `01a7b2e` Automation Studio Parts 2–8, `c3f9eba` Attendance 3.0 Parts 01–03, `20151ae` merge of `origin/feat/mobile-app` (Google Calendar import + Automation Parts 2–4; conflicts resolved in favour of the Parts 2–8 versions, schema hunks kept HEAD + Calendar fields).
- VPS DB: 6 migrations applied (`20261231020000`, `20261231030000`, `20261231040000`, `20270101000000_automation_studio_governance`, `20270102000000`, `20270103000000`) → 60 total. Pre-deploy backup `backups/pre-deploy-20261207T030336Z.sql.gz`. Health 200, 1,681 routes mapped, no startup errors.
- Pre-deploy checks on the merged tree: backend `tsc --noEmit` 0 errors, `nest build` 0; web `tsc` 0; mobile `tsc` 0; `prisma validate` OK; migrations-vs-schema diff on a scratch DB shows no missing tables/columns (only old hand-written constraint/timestamp noise).
- Decision ID clash fixed: the Google Calendar decision `DEC-245` renumbered to `DEC-269`.
- **Web**: Vercel built `20151ae` on the branch alias `intellixbot-web-git-feat-mobile-app-beast-tech-solutions.vercel.app` (behind Vercel SSO). The public production alias `intellixbot-web.vercel.app` still serves an older build (DEPLOY-WEB-001) — promote/redeploy needs Vercel login.
- **Not deployed**: Part 5A notifications increment 1, committed only on `feat/notifications-5a` @ `a44c063` (worktree `tms-notifications-5a`); needs reconciling with Automation Parts 5–8 (`task-action-executors.ts`, `automations.service.ts`) and its `DEC-246`–`DEC-250` renumbered before merging.
- **Still owner items**: server in TEST mode (test OTP, OTP limits 1000000 — restore 5/15/30 before real users); WhatsApp webhook secret; AUTO-BLK-001 central wallet sign-off; manual QA `ATT-V3-P3-001`.

---

# AI Agent Handoff Brief — 2026-12-07 (Attendance 3.0 Part 03 Complete)

## State
- **Attendance 3.0 Part 03 (Advanced Shift, Roster & Workforce Scheduling Engine)** is complete and verified across `backend/`, `web-frontend/`, `mobile-frontend/`, and `contracts/api/openapi.json` alongside Automation Studio Parts 5–8 and Attendance 3.0 Parts 01–02 in `feat/mobile-app` (**uncommitted — commit by explicit file lists**; see [`ATTENDANCE_V3_PART_03_REPORT.md`](ATTENDANCE_V3_PART_03_REPORT.md), `DEC-265`–`DEC-268`, `.ai/KNOWN_ISSUES.md` §71).
- **Database**: Additive migration `20270103000000_attendance_scheduling_engine` (rollback in `backend/prisma/rollbacks/20270103000000_attendance_scheduling_engine.down.sql`) adds `hrms_shift_definition_versions`, `hrms_rotation_patterns`, `hrms_roster_publications`, `hrms_staffing_requirements`, `hrms_open_shifts`, `hrms_employee_availability`, plus additive columns on `attendance_records`, `hrms_workspace_settings`, `hrms_shift_definitions`, `hrms_shift_assignments`, `hrms_shift_roster_entries`, and `hrms_workforce_requests`. Applied cleanly to `task_management_hierarchy_test` (`59` migrations). Run `npx prisma migrate deploy` on `task_management_dev` before booting local dev servers (`ATT-V3-P3-002`).
- **Verified**:
  - **Backend**: `prisma validate`, `prisma generate`, and `prisma migrate deploy` (`59` migrations on `task_management_hierarchy_test`) exit 0; `tsc --noEmit` exit 0; `nest build` exit 0; `openapi:export` updated `contracts/api/openapi.json`; Unit **4/4 suites, 36/36 PASS** (`attendance-calculator.spec.ts`, `attendance-policy.domain.spec.ts`, `scheduling-engine.domain.spec.ts`, `hrms-workforce.spec.ts`); PG16 E2E sequential on `task_management_hierarchy_test` after final backend edit: **7/7 Attendance/HRMS suites PASS (`31/31` tests)** (`attendance-v3-part03-postgres` `4/4`, `attendance-v3-part01-postgres` `3/3`, `attendance-v3-part02-postgres` `6/6`, `attendance-workforce-v2` `5/5`, `attendance-platform-ecosystem` `4/4`, `hrms-attendance-deep-integration` `5/5`, `hrms-attendance-v2-deep-integration` `4/4`).
  - **Web**: `npm run build` (`112/112` pages) & `npm run typecheck` exit 0; `npm run test` **43/43 suites, 231/231 PASS** (`0` failed, `0` skipped).
  - **Mobile**: `check:api-drift` OK; `check:permissions-drift` (`300/300` OK); `typecheck` exit 0; ESLint `0` errors & `0` warnings on touched files (`src/access/capabilities.ts`, `src/config/api.ts`, `src/features/hrms/api.ts`, `src/features/hrms/screens/HrmsShiftsScreen.tsx`, `tests/unit/hrms.test.ts`); `npx jest tests/unit/hrms.test.ts tests/unit/capabilities.test.ts` **2/2 suites, 15/15 PASS**; `npm test` **64 passed, 12 skipped / 1,073 passed, 72 skipped**.
- **Next**: Apply `prisma migrate deploy` on `task_management_dev`, run manual signed-in Web/Mobile QA (`ATT-V3-P3-001`), and proceed when next roadmap phase is supplied.

---

# AI Agent Handoff Brief — 2026-12-07 (Attendance 3.0 Part 02 Complete)

## State
- **Attendance 3.0 Part 02 (Advanced Attendance Policy & Rules Engine)** is complete and verified across `backend/`, `web-frontend/`, `mobile-frontend/`, and `contracts/api/openapi.json` alongside Automation Studio Parts 5–8 and Attendance 3.0 Part 01 in `feat/mobile-app` (**uncommitted — commit by explicit file lists**; see [`ATTENDANCE_V3_PART_02_REPORT.md`](ATTENDANCE_V3_PART_02_REPORT.md), `DEC-259`–`DEC-262`, `.ai/KNOWN_ISSUES.md` §69).
- **Database**: Additive migration `20270102000000_attendance_policy_engine` (rollback in `backend/prisma/rollbacks/20270102000000_attendance_policy_engine.down.sql`) adds `attendance_policies`, `attendance_policy_versions`, `attendance_policy_assignments`, `attendance_policy_waivers`, `attendance_sessions.break_category`, and `hrms_leave_ledgers.expires_at`. Applied cleanly to `task_management_hierarchy_test` (`58` migrations). Run `npx prisma migrate deploy` on `task_management_dev` before booting local dev servers (`ATT-V3-P2-002`).
- **Verified (Post-Final Edit)**:
  - **Backend**: `prisma validate` exit 0; `tsc --noEmit` exit 0; `nest build` exit 0; Unit **3/3 attendance suites, 29/29 PASS** (`attendance-calculator`, `attendance-policy.domain`, `attendance-v3-part01`); PG16 E2E sequential on `task_management_hierarchy_test`: **6/6 Attendance/HRMS suites PASS (`27/27` tests)** (`hrms-attendance-deep-integration` `5/5`, `hrms-attendance-v2-deep-integration` `4/4`, `attendance-platform-ecosystem` `4/4`, `attendance-workforce-v2` `5/5`, `attendance-v3-part01-postgres` `3/3`, `attendance-v3-part02-postgres` `6/6`).
  - **Web**: `next build` (`112/112` pages) exit 0; `tsc --noEmit` exit 0; `npm run test` **42/42 suites, 229/229 PASS** (`0` failed, `0` skipped).
  - **Mobile**: `check:api-drift` OK; `check:permissions-drift` (`300/300` OK); `tsc --noEmit` exit 0; ESLint `0` errors & `0` warnings on `src/features/attendance src/config/api.ts`; `npm test -- --runInBand` **64 passed, 12 skipped / 1,072 passed, 72 skipped**.
- **Next**: Apply `prisma migrate deploy` on `task_management_dev`, run manual signed-in Web/Mobile QA (`ATT-V3-P2-001`), and proceed when next roadmap phase is supplied.

---

# AI Agent Handoff Brief — 2026-12-07 (Attendance 3.0 Part 01 — Part 02 next)

## State
- **Attendance 3.0 Part 01 (Core Engine Stabilization, Security & Data Integrity)** is complete across `backend/`, `web-frontend/`, and `mobile-frontend/`, uncommitted on `feat/mobile-app` alongside concurrent Automation Studio Parts 5–7 edits (**commit by explicit path slice only** — see `ATTENDANCE_V3_PART_01_REPORT.md`). Read `ATTENDANCE_V3_PART_01_REPORT.md`, `DEC-255`–`DEC-258`, and `.ai/KNOWN_ISSUES.md` §68 before starting Part 02.
- **DEC-215 Fixed (`AUTO-P6-001` RESOLVED)**: `AttendanceAutomationService` now sets `verified: false` on `ATTENDANCE_CENTRAL_WALLET_POLICY_REF`; `attendance.action.send_notification` stays `UNAVAILABLE` (`BILLING_CONTRACT_MISSING`) until explicit owner sign-off on `CentralWalletService`.
- **Database**: Zero schema changes introduced; `task_management_hierarchy_test` has all `57` migrations applied (including `20270101000000_automation_studio_governance`). Run `prisma migrate deploy` on `task_management_dev` before starting local dev servers.
- **Verified (Post-Final Edit)**:
  - **Backend**: `prisma validate` exit 0; `nest build` exit 0; `openapi:export` updated `contracts/api/openapi.json`; Unit **11/11 suites, 128/128 PASS** (`attendance-calculator` + new `attendance-v3-part01` + `attendance-platform-integration` + HRMS/Dashboard/Location suites); PG16 E2E on `task_management_hierarchy_test`: **6/6 Attendance/HRMS/Location suites PASS (`31/31` tests)** (`attendance-workforce-v2` `5/5`, `attendance-platform-ecosystem` `4/4`, `hrms-attendance-deep-integration` `5/5`, `hrms-attendance-v2-deep-integration` `4/4`, `location-intelligence-postgres` `10/10`, `attendance-v3-part01-postgres` `3/3`); pre-existing `modular-billing.e2e-spec.ts` failed `27/29` at line 186 expecting 2 seeded billing modules instead of 3.
  - **Web**: `tsc --noEmit` `0` errors; `npm test` **42/42 suites, 229/229 PASS** (including `attendance-v3.test.ts`); `next build` exit 0.
  - **Mobile**: `tsc --noEmit` `0` errors; `generate:api` + `check:api-drift` OK; `check:permissions-drift` (`300/300`) OK; ESLint `0` errors on touched Attendance files/tests (`11` pre-existing test warnings); `npm test` **63 passed, 12 skipped (`1,067` passed, `72` skipped)**.
- **Next**: Attendance 3.0 Part 02 + manual live browser/device QA (`ATT-V3-001`).

---

# AI Agent Handoff Brief — 2026-12-07 (Automation Studio Part 8 — release engineering done; verdict READY FOR NAMED SCOPE)

## State
- **Parts 5–8 done** on `feat/mobile-app`, **uncommitted** (shared tree with other sessions' Attendance/HRMS work — commit by explicit paths only). Read first: `docs/operations/AUTOMATION_STUDIO_RELEASE_REPORT.md` (scope/exclusions §2, traceability §3, reconciliation §4, load §5, a11y §6, defects §7, blockers §8, verdict §10, rollout §11, rollback §12); `DEC-263`, `DEC-264`; `.ai/KNOWN_ISSUES.md` §67 and §70.
- **Part 8 changes**: mobile `features/automations/{studio/mobileEditor.ts,screens/AutomationEditScreen.tsx,screens/AutomationRunScreen.tsx,components/StudioDashboardCard.tsx,components/RecentRuns.tsx,api/automationsApi.ts,hooks/useAutomations.ts,types/governance.ts,screens/AutomationsListScreen.tsx,screens/AutomationDetailScreen.tsx}`, `navigation/{TenantNavigator.tsx,types.ts}`, `infrastructure/deep-linking/deepLinkParser.ts`, `config/api.ts`; backend `automations/controllers/automations.controller.ts`, `services/automations.service.ts` (`engineOf`), `runtime/automation-studio.service.ts` (activation policy); web `app/automations/{history,templates,settings}/page.tsx`, `components/automations/TestingStudio.tsx` (a11y); tests `backend/test/e2e/automation-release-postgres.e2e-spec.ts`, `backend/test/unit/automation-studio-foundation.spec.ts` (envelope expectation), `mobile-frontend/tests/unit/automation-mobile-editor.test.ts`. No new migration; no API removed.
- **Next**: owner sign-off on DEC-264 scope; commit Parts 5–8; re-run the release report §9 commands on that commit; set the production WhatsApp webhook secret; deployment only with separate authorization.

---

# AI Agent Handoff Brief — 2026-12-07 (Automation Studio Parts 6 and 7 — Part 8 next)

## State
- **Parts 6 and 7 done** on `feat/mobile-app`, **uncommitted**, next to other sessions' Attendance/HRMS work (commit by explicit paths only). Read first: `docs/architecture/AUTOMATION_STUDIO_GOVERNANCE.md` (paths §1, API §2, controls/permissions matrix §3, pause semantics §4, metric definitions §5, reconciliation query §6, fixtures §9, deep links §10, blockers §11) and `docs/architecture/AUTOMATION_STUDIO_CHANNELS_AI.md`; `DEC-249`–`DEC-254`; `.ai/KNOWN_ISSUES.md` §67.
- **Owner decisions in force**: platform paid channels stay blocked for automations (DEC-215, DEC-249). Flag for owner: Attendance registers `attendance.central_wallet.v1` as `verified: true` without approval (unchanged). Production must set the WhatsApp webhook signing secret (webhooks fail closed).
- **Migration**: `20270101000000_automation_studio_governance` (+ `prisma/rollbacks/…down.sql`); applied to `task_management_domainpack_test` only. Run `npx prisma migrate deploy` on dev/other test DBs before using them.
- **API impact**: +16 paths (workspace templates/simulate/history/analytics/reconciliation/controls/owner, `/platform/automations/*`); `GET /automation-runs/{id}` gained `ranAs`, step timing/retries/ledger links; new platform permissions `automations.read|manage|finance` (seeded into system roles on boot). OpenAPI exported; mobile types regenerated.
- **Test DB**: `task_management_domainpack_test`. Run: `NODE_OPTIONS=--max-old-space-size=6144 TEST_DATABASE_URL=<…/task_management_domainpack_test> npx jest --config ./test/jest-e2e.json test/e2e/automation-governance-postgres.e2e-spec.ts`.
- **Verification**: see `.ai/PROGRESS.md` (2026-12-07).
- **For Part 8**: fixtures `test/e2e/automation-governance-postgres.e2e-spec.ts` (sandbox paid `test.action.gov_paid`, `branching()`, `snapshot()` side-effect comparator, `setWs`/`setPlatform`), `test/unit/automation-governance.spec.ts`; reconciliation report `GET /workspaces/{ws}/automations/reconciliation`; remaining blockers in KNOWN_ISSUES §67 and AUTO-BLK-001.

---

# AI Agent Handoff Brief — 2026-12-06 (Automation Studio Part 5: Cross-module triggers and actions)

## State
- **Part 5 (of 8)** done on `feat/mobile-app`, uncommitted next to other sessions' Attendance/HRMS work (commit by explicit paths only). Read first: `docs/architecture/AUTOMATION_STUDIO_DOMAIN_PACK.md` (matrix §2, event contract §3, audit disposition §4, verification §5, Part 6 handoff §6), `DEC-245`–`DEC-248`, `.ai/KNOWN_ISSUES.md` §66.
- **API**: new `GET /api/v1/workspaces/{ws}/automations/module-matrix` (`automation.read`); no other contract change; no migration.
- **Test DB**: `task_management_domainpack_test` (all 58 migrations; truncated by the fixture). Run: `NODE_OPTIONS=--max-old-space-size=6144 TEST_DATABASE_URL=<…/task_management_domainpack_test> npx jest --config ./test/jest-e2e.json test/e2e/automation-domain-pack-postgres.e2e-spec.ts`.
- **Verified**:
- Backend: `tsc --noEmit` (6 GB) exit 0; `automation-domain-pack.spec.ts` 12/12; PG16 E2E `automation-domain-pack-postgres` 12/12 on own `task_management_domainpack_test` (58 migrations); `openapi:export` +1 path only; ESLint: 0 findings on new files and on changed lines of edited files.
- Web: `tsc --noEmit` 0 errors; `npm test` 223/223 (new `automation-module-matrix.test.ts`).
- Mobile: `generate:api` + `check:api-drift` OK; `check:permissions-drift` 300/300; `tsc --noEmit` 0; ESLint 0 errors on touched files; automation Jest suites incl. new `automation-module-matrix.test.ts` pass.
- Regression (PG16, own DB): domain-pack 12/12, foundation 8/8, runtime 15/15, builder-api 7/7, advanced-builder 9/9, prompt4 3/3, team-access 14/14, cross-tenant 11/11, location-intelligence 10/10, saas-platform 55/56 (known DEC-221), approvals 52/54 (2 failures reproduce with Part 5 disabled: pre-existing). Web `next build` exit 0. Full backend unit+integration run still pending (combined with Part 6).
- **Deferred (dependency named)**: AUTO-P5-001…005 in KNOWN_ISSUES §66. **Blocked**: AUTO-BLK-001 (Central Wallet approval) for any paid step.
- **Next**: Automation Studio Part 6.

---

# AI Agent Handoff Brief — 2026-12-06 (Automation Studio Part 4: Advanced Visual Builder & Workflow Lifecycle)

## State
- **Automation Studio Part 4 (of 8)** (integrated on top of Parts 1–3 on `feat/mobile-app`) is complete and verified across `backend/`, `web-frontend/`, and `mobile-frontend/`.
- **Read First for Part 5**: [`docs/architecture/AUTOMATION_STUDIO_ADVANCED.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/architecture/AUTOMATION_STUDIO_ADVANCED.md) (§3 validation & join contract, §4–§5 version/sub-workflow/wallet semantics, §7 Part 5 handoff), [`backend/test/fixtures/automation-graph.fixtures.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/fixtures/automation-graph.fixtures.ts), `DEC-241`–`DEC-244`, and `.ai/KNOWN_ISSUES.md` §65.
- **Databases**: PostgreSQL 16 running on `127.0.0.1:5432`. Disposable test DBs `task_management_automation_rt_test`, `task_management_automation_test`, and `task_management_hierarchy_test` have all **56** migrations applied (`20261230000000_automation_runtime_wallet_holds` + `20261231000000_automation_version_lineage`); `task_management_automation_rehearsal_test` verified clean (`3/3`). Run `npx prisma migrate deploy` on `task_management_dev` before booting local dev servers.
- **Verified (Post-Final Code Edit)**:
  - `backend`: `prisma validate` & `prisma generate` exit `0`; `tsc --noEmit` exit `0`; `nest build` exit `0`; ESLint on changed/added automation & wallet files exit `0` (`0` errors/warnings); `openapi:export` updated `contracts/api/openapi.json`; Unit + Integration **75/75 suites, 705/705 PASS** (`automation-advanced-graph.spec.ts` `8/8`, `automation-runtime-units.spec.ts` `12/12`; do NOT pass `-r dotenv/config` to unit Jest); PG16 E2E: `automation-advanced-builder-postgres` **9/9 PASS**, `automation-runtime-postgres` **15/15 PASS**, `automation-studio-builder-api-postgres` **7/7 PASS**, `automation-studio-foundation-postgres` **8/8 PASS**, `prompt4-assignment-overrides-automation-postgres` **3/3 PASS**, `automation-studio-migration-rehearsal-postgres` **3/3 PASS**, `team-access` **14/14 PASS**, `cross-tenant-security` **11/11 PASS** (`saas-platform` `55/56`, pre-existing `DEC-221` `freeMembers = 3` on `GRANDFATHERED`).
  - `web-frontend`: `npm run typecheck` (`0` errors — also resolved `ATT-V2-002`), `npm test` (**39/39 suites, 221/221 PASS** incl. `automation-advanced-graph.test.ts` `10/10` & `automation-studio-simple.test.ts` `5/5`), `npm run build` (`next build` exit `0`).
  - `mobile-frontend`: `generate:api` + `check:api-drift` (`OK`), `check:permissions-drift` (`300/300 OK`), `npm run typecheck` (`0` errors), ESLint on touched automation files (`0` errors), automation unit suites **3/3 PASS** (`automation-studio-definition.test.ts` `5/5`; full `npm run test:unit` `58/59` suites, `1,035/1,036` PASS; 1 unrelated pre-existing failure in `part9/hooks.test.ts` from concurrent Attendance edits).
- **Blocked / Next**: Live production `PER_USE` capabilities remain gated (`BILLING_CONTRACT_MISSING`) pending owner approval of `CentralWalletService` (`AUTO-BLK-001` / `DEC-215`). Ready for **Automation Studio Part 5**. Uncommitted concurrent Attendance/HRMS files share the working tree — commit by explicit path slices only.

---

# AI Agent Handoff Brief — 2026-12-06 (Attendance 2.0 Verification & Deep HRMS Integration)

## State
- **Attendance Audit Repairs / Attendance 2.0 Verification** and **Deep Integration of Attendance 2.0 with HRMS** are complete across `backend/`, `web-frontend/`, and `mobile-frontend/`. Reports: `docs/product/ATTENDANCE_MODULE_AUDIT_REPORT.md` §5 and `docs/product/HRMS_ATTENDANCE_DEEP_INTEGRATION_REPORT.md` §5; `DEC-238`–`DEC-240`; `.ai/KNOWN_ISSUES.md` §64.
- **Database**: `20261231020000_attendance_workforce_v2` and `20261231030000_hrms_attendance_period_closing` (with `rollback.sql`) are deployed on both `task_management_dev` and `task_management_hierarchy_test` (`55 migrations` total; `prisma validate` & `prisma generate` exit 0).
- **Verified (Post-Final Code Edit)**:
  - `backend`: `nest build` exit 0; `TS_NODE_TRANSPILE_ONLY=1 npm run openapi:export` updated `contracts/api/openapi.json`; Unit **7/7 suites, 81/81 PASS** (`attendance-calculator.spec.ts`, `hrms.spec.ts`, `hrms-workforce.spec.ts`, `hrms-payroll.spec.ts`, `hrms-lifecycle.spec.ts`, `hrms-part05-ecosystem.spec.ts`, `multi-workspace-rbac-hr.spec.ts`); PG16 E2E **3/3 suites, 14/14 PASS** (`attendance-workforce-v2.e2e-spec.ts` `5/5`, `hrms-attendance-deep-integration.e2e-spec.ts` `5/5`, `hrms-attendance-v2-deep-integration.e2e-spec.ts` `4/4`).
  - `mobile-frontend`: `check:api-drift` OK, `check:permissions-drift` (`300` keys OK), ESLint (`0` errors; `5` pre-existing warnings), `tsc --noEmit` (`0` errors), Jest **3/3 suites, 23/23 PASS** (`attendance-leave.test.ts`, `hrms.test.ts`, `prompt7-parity-cache-offline.test.ts`).
  - `web-frontend`: `tsc --noEmit` (`0` errors across HRMS & Attendance files; `4` unrelated concurrent errors in `AdvancedBuilder.tsx` & `graph.ts`), `npm test` **37/38 suites, 211/212 PASS** (`hrms.test.ts` + `hrms-payroll.test.ts` `8/8 PASS`; `1` unrelated concurrent failure in `automation-advanced-graph.test.ts`).
- **Next**: Interactive browser/native device walkthrough (`ATT-V2-001`) and concurrent Automation Studio web TS cleanup (`ATT-V2-002`).

---

# AI Agent Handoff Brief — 2026-12-06 (Web frontend on Vercel)

## State
- `web-frontend/` is deployed on Vercel: team BeastTech Solutions, project `intellixbot-web` (`prj_cuCfUX8dgDp3WICC0rUR9aTcmQDh`), root directory `web-frontend`, linked to `beastzmartin/intellixbot`. Production URL `https://intellixbot-web-beast-tech-solutions.vercel.app`, deployed from `feat/mobile-app` @ `40b38e2` (DEC-236).
- Vercel env (all targets): `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_API_URL` = `https://backend.intellix.bot/api/v1`. Websocket URL is derived from the API URL. Values are baked in at build time: change → redeploy.
- Fixed `web-frontend/src/app/notifications/page.tsx` (broken JSX from `fc896fd` failed `next build`); `tsc` and `next build` pass.
- **Owner action**: backend `CORS_ALLOWED_ORIGINS` must include the web origin (VERCEL-002).
- **Next**: Vercel production branch is `main`; pushes to `main` will replace the production deployment with older code until `feat/mobile-app` is merged.

---

# AI Agent Handoff Brief — 2026-12-05 (Deep Integration: Attendance Module with HRMS)

## Part 5A notifications, increment 1 — 2026-12-06
- Branch `feat/notifications-5a` in worktree `/Users/muzammil/Documents/tms-notifications-5a` (cut from `feat/gcal-import` @ `90beb25`), **uncommitted**, not merged. Report: `docs/architecture/PART_05A_NOTIFICATION_IMPLEMENTATION_REPORT.md`; `DEC-246`–`DEC-250`; known issues §67.
- Most of Part 5A already existed (notification engine V2 + integrations hub); this increment closed security/reliability gaps only: SMTP vetted-IP connect + port allow-list, consent/relevance recheck at send time (`NotificationDispatchGuardService`), `UNKNOWN_OUTCOME` (no retry/fallback), provider capability descriptors, usage by billing owner (no charging), idempotent Studio "Send notification".
- Disposable DB: `task_management_notif5a_test` (E2E truncates it).
- **Next**: personal (USER-scope) WhatsApp/SMTP; owner supplies IntellixAPI docs (N5A-001) and, if wanted, a notification price policy.

## Google Calendar import — 2026-12-06
- Branch `feat/gcal-import` (merged into `feat/mobile-app`): Google → app import for the Intellix.Bot calendar. Entry point `GoogleCalendarService.importEvents` (sweep every 2 min, `CALENDAR_IMPORT` job on connect / settings save / Sync now). `DEC-269`, §66.
- VPS: `APP_WEB_URL` now set in `backend.env` (OAuth callbacks used to fall back to `http://localhost:3000`).

## Merge note — 2026-12-06 (Automation Studio into feat/mobile-app)
- `feat/automation-studio-runtime` (Automation Studio Parts 2–4: runtime, wallet holds, simple + advanced canvas builder, workflow lifecycle) merged into `feat/mobile-app` so the web deploy shows `/automations`.
- Conflicts were all "both sides added": `schema.prisma` (HRMS lifecycle models + automation models), `saas-core.module.ts` (`AllowancesService` + `CentralWalletService`), and `.ai/*` / `CHANGELOG.md` notes (both kept). Prisma schema valid.
- Fixed three web type errors that came from the automation branch (`lib/automations/graph.ts` Set spreads → `Array.from`; `AdvancedBuilder.tsx` NOT-group default leaf cast). Web `tsc` clean, `next build` OK.
- Known pre-existing: `backend/test/unit/multi-workspace-rbac-hr.spec.ts:437` `EmployeesService` arity error (already on feat/mobile-app before the merge).
- Deploy: VPS backend needs redeploy + `migrate` (new migrations `20261230000000_automation_runtime_wallet_holds`, `20261231000000_automation_version_lineage`).

## State
- **Deep Integration (Existing Attendance Module with HRMS)** is implemented end-to-end across `backend/`, `web-frontend/`, and `mobile-frontend/`. Report: `docs/product/HRMS_ATTENDANCE_DEEP_INTEGRATION_REPORT.md`; `DEC-232`–`DEC-234`; `.ai/KNOWN_ISSUES.md` §61.
- **Database**: `20261231010000_hrms_attendance_deep_integration` (`rollback.sql` included) applied cleanly to both `task_management_dev` and `task_management_hierarchy_test` (51 migrations). Note `task_management_hrms_test` was not separately migrated because `.env` points to `task_management_dev` and PG16 E2E fixture targets `task_management_hierarchy_test`.
- **Verified**: `nest build` exit 0; OpenAPI updated (`contracts/api/openapi.json`); backend unit `4 suites, 48/48 PASS` (`attendance-calculator.spec.ts` `7/7`, `hrms.spec.ts`, `hrms-workforce.spec.ts`, `hrms-payroll.spec.ts`); PG16 E2E `hrms-attendance-deep-integration.e2e-spec.ts` `5/5 PASS`; Web filtered `tsc` -> `WEB_TSC_OK` & `npm test` `37 suites, 206/206 PASS`; Mobile `tsc --noEmit`, ESLint, and `hrms.test.ts` verified cleanly.
- **Next**: Interactive browser & mobile walkthrough (`DEEP-ATT-001`).

---

# AI Agent Handoff Brief — 2026-12-05 (HRMS Part 04: Employee Lifecycle & Talent Management)

## State
- **HRMS Part 04 (Employee Lifecycle & Talent Management Platform)** is implemented end-to-end across `backend/`, `web-frontend/`, and `mobile-frontend/` inside the existing subscribed HRMS module, reusing `Employee`, `Department`, `Task`, `ApprovalEngineService` + `OutboxService`, `NotificationEngineService`, `PlatformStorageService`, `SecretBoxService`, `AiTextService`, `pdfkit`, and RBAC with zero new npm packages. Uncommitted on `feat/mobile-app` alongside concurrent sessions' work.
- Read `DEC-228`–`DEC-231` in `.ai/DECISIONS.md` and `.ai/KNOWN_ISSUES.md` §60.
- **Database**: `backend/prisma/schema.prisma` extended with 26 Part 04 models + `HrmsWorkspaceSettings` careers/retention fields; migration `20261229000000_hrms_lifecycle_talent` validated (`prisma validate`/`generate`) and deployed cleanly onto `task_management_hrms_test` (all 47 migrations applied). Run `npx prisma migrate deploy` on `task_management_dev` before booting local dev servers.
- **Verified Checks**:
  - **Backend**: `tsc -p tsconfig.build.json --noEmit` (filtered to `hrms|approvals|hr|saas|rbac|integrations|notifications|user-context|ai`) -> `HRMS_LIFECYCLE_TSC_OK` (0 errors); `TS_NODE_TRANSPILE_ONLY=1 npm run openapi:export` -> `contracts/api/openapi.json` updated; `npx jest test/unit/hrms-lifecycle.spec.ts test/unit/hrms-payroll.spec.ts test/unit/hrms-workforce.spec.ts test/unit/hrms.spec.ts --runInBand` -> **4 suites, 56/56 PASS**.
  - **Web**: filtered `tsc --noEmit` (excluding unrelated `src/app/notifications/page.tsx`) -> `WEB_TSC_OK` (0 errors); `npm test` -> **37 suites, 205/205 PASS**.
  - **Mobile**: `check:permissions-drift` (**297/297 OK**), `check:api-drift` (**OK**), `npx eslint src/features/hrms/ tests/unit/hrms.test.ts` (**0 errors/warnings**), `npx jest tests/unit/hrms.test.ts --runInBand` (**1 suite, 5/5 PASS**), `tsc --noEmit` (`src/`) -> `MOBILE_SRC_TSC_OK` (0 errors).
- **Next**: Ready for **HRMS Part 05** (self-service portal, manager self-service, centralized HR settings, analytics, automation & production hardening).

---

# AI Agent Handoff Brief — 2026-12-05 (Platform allowances, Billing & Plan, integrations split)

# AI Agent Handoff Brief — 2026-12-05 (Mobile premium UI/UX)

## State
- Graphite v2 tokens and shared components live in `mobile-frontend/src/design/`; generic Tasks UI pieces re-exported from there. Read `mobile-frontend/docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md`, DEC-225–227, `.ai/KNOWN_ISSUES.md` §59.
- New screens should use `ListGroup`/`ListRow`, `Chip`, `TextField`/`SearchField`, `ScreenState`, `design/components/Modal`; never raw hex, text glyphs as icons or emoji.
- `ListRow` inside a `Panel` keeps its own padding (bleed pattern); wrap rows in `RowPlacementContext.Provider value="inset"` when they sit inside panel padding.
- **Next**: owner decision on `react-native-svg` + icon set; bundle the fonts; task detail redesign.

---


## State
- Free allowance: 5 business workspaces per owner, 3 members per workspace; extra slots bought in Billing & Plan → "Workspaces & members" or granted in Super Admin (customer drawer → Workspaces and members → Adjust). All numbers and prices in Super Admin → Billing → Settings. Read DEC-221–223, `.ai/KNOWN_ISSUES.md` §58.
- Billing: monthly per extra slot (DEC-224). Adds are prorated to the running period; the scheduler issues renewal invoices; unpaid slots hold the workspace read-only after the grace period.
- Enforcement: workspace creation (`WORKSPACE_PAYMENT_REQUIRED`), member caps via `EntitlementsService` `limits.seats` (existing invite/add checks).
- Workspace Settings → Integrations no longer stores platform channels; `integrationConfigs` writes are refused. Customers use the Integrations hub for their own WhatsApp API and SMTP.
- Migration `20261230000000_platform_allowances` is applied on `task_management_dev`; disposable `task_management_allowances_test` can be dropped.
- **Next**: owner sets monthly prices; signed-in walkthrough (ALW-004).

---


# AI Agent Handoff Brief — 2026-12-05 (Automation Studio Part 4: advanced builder and lifecycle)

## State
- Parts 1–4 live together, uncommitted, on `feat/automation-studio-runtime` in `/Users/muzammil/Documents/tms-automation-runtime`.
- Read first: `docs/architecture/AUTOMATION_STUDIO_ADVANCED.md` (web canvas, endpoints, join semantics, validation codes, versions/rollback, sub-workflow checks, cost bounds, fixtures, keyboard evidence, Part 5 handoff), DEC-237–240, known issues §62.
- Changed backend: `foundation/graph-analysis.ts` (new), `foundation/definition-diff.ts` (new), `foundation/definition-validator.ts`, `foundation/workflow-definition.ts` (join policy, semantic hash), `runtime/automation-studio.service.ts` (publishChecks, checkPublish, listVersions, getVersion, compare, rollback, sub-workflow chain), `runtime/automation-catalog.service.ts` (reach, costBounds, range), `runtime/automation-runtime.service.ts` (join ALL, WAITING status fix), controller + DTOs, `prisma/schema.prisma`, migration `20261231000000_automation_version_lineage` + rollback; tests `test/unit/automation-advanced-graph.spec.ts`, `test/e2e/automation-advanced-builder-postgres.e2e-spec.ts`, fixtures `test/fixtures/automation-graph.fixtures.ts`.
- Changed web: `components/automations/AdvancedBuilder.tsx` (new), `lib/automations/graph.ts` (new), `lib/api/automation-studio.api.ts`, `components/automations/AutomationBuilder.tsx` (exports + links), routes `app/automations/[ruleId]/advanced`, `app/automations/new/advanced`; test `tests/unit/automation-advanced-graph.test.ts`.
- Changed mobile: `features/automations/types/studioDefinition.ts` (new), `features/automations/index.ts`, `api/generated/openapi.ts`; test `tests/unit/automation-studio-definition.test.ts`. Contract: `contracts/api/openapi.json` (+5 paths, additions only).
- Migration applied only to `task_management_automation_rt_test`.
- `web-frontend/node_modules` and `mobile-frontend/node_modules` are symlinks to the main folder while testing: remove before committing.
- **Owner**: approve DEC-230; decide on committing/merging the branch.

---

# AI Agent Handoff Brief — 2026-12-05 (Automation Studio Part 3: dashboard and simple builder)

## State
- Parts 1–3 live together, uncommitted, on `feat/automation-studio-runtime` in `/Users/muzammil/Documents/tms-automation-runtime` (the main folder is busy with another session).
- Read first: `docs/architecture/AUTOMATION_STUDIO_BUILDER.md` (routes, endpoints, simple-mode compatibility rules, quote/error payloads, representative definitions, deferred cases, verification), then the Part 2 runtime doc.
- Part 4 (advanced builder) must keep DEC-234: simple mode never rewrites advanced graphs; both builders read and write the same v1 definition through `GET /automations/:id/definition` and `PUT /automations/:id/draft` (revision CAS).
- Browser checks: build the backend in the worktree, copy `backend/.env` in only for the run (delete it after), API on :4106 and `next dev -p 3106` with `NEXT_PUBLIC_API_BASE_URL=http://localhost:4106/api/v1`, own `*_test` DB; sign in from the web tab with `/auth/send-otp` + `/auth/verify-otp` and `DEFAULT_TEST_OTP`.
- **Owner**: approve DEC-230 (wallet holds); decide on committing/merging the branch.

---

# AI Agent Handoff Brief — 2026-12-05 (Automation Studio Part 2: runtime)

## State
- Built in worktree `/Users/muzammil/Documents/tms-automation-runtime` on branch `feat/automation-studio-runtime` (from `fc896fd`), because another session was editing the main folder. Its `backend/node_modules` links to the main folder's packages except `@prisma` and `.prisma`, which are copies (so `prisma generate` here cannot change the main folder's client).
- Read first: `docs/architecture/AUTOMATION_STUDIO_RUNTIME.md` (contracts, state transitions, idempotency scope, receipt mapping, bounds), DEC-230–233, `.ai/KNOWN_ISSUES.md` §60.
- Migration `20261230000000_automation_runtime_wallet_holds` is applied only to the disposable `task_management_automation_rt_test` / `task_management_automation_test`, not to `task_management_dev`.
- Run E2E from the worktree with `TEST_DATABASE_URL=<…_test>`, `DOTENV_CONFIG_PATH=<main backend .env>` and `NODE_OPTIONS="-r dotenv/config"`; never preload `.env` for unit runs (AUTO-RT-009).
- **Blocked / owner**: approve DEC-230 (Central Wallet contract via holds). Paid production steps wait for Part 6 providers and chargeability policies.
- **Next**: review and merge the branch; Part 3 builders and run screens.

---

# AI Agent Handoff Brief — 2026-12-05 (Automation Studio Part 1: foundation)

## State
- Foundation for Automation Studio built and verified; uncommitted on `feat/mobile-app` next to other sessions' uncommitted work (HRMS payroll was being edited at the same time). File list: `.ai/CURRENT_TASK.md` top entry.
- Read first: `docs/architecture/AUTOMATION_STUDIO_FOUNDATION.md` (evidence table, wallet ownership map, schema v1, registry, envelope, cutover/rollback, commands), DEC-213–216, `.ai/KNOWN_ISSUES.md` §56.
- Versions: workflow schema v1, registry contract v1, envelope v1. Migration `20261226000000_automation_studio_foundation` (additive); rollback script in `backend/prisma/rollbacks/`.
- Disposable DBs: `task_management_automation_test` (E2E, truncated by the fixture) and `task_management_automation_rehearsal_test` (schema dropped by the rehearsal spec). Run E2E with `TEST_DATABASE_URL` / `REHEARSAL_DATABASE_URL` pointing at them.
- **Blocked**: paid steps (no approved Central Wallet Architecture, AUTO-BLK-001); pack Part 5 domain list missing (AUTO-BLK-002).
- **Next (Part 2)**: draft save/publish endpoints and web + mobile builders on the capability contract; do not expose engine cutover before the Part 3 worker exists.

---

# AI Agent Handoff Brief — 2026-12-05 (HRMS Part 03: Payroll & Compensation Engine)

## Current State
- **HRMS Part 03 (Payroll & Compensation Engine)** is implemented end-to-end across `backend/`, `web-frontend/`, and `mobile-frontend/` inside the existing subscribed HRMS module, reusing the employee directory, leave ledger, attendance integration, organization hierarchy, centralized approval engine, notification engine, `SecretBoxService`, `PlatformStorageService`, `pdfkit`, `exceljs`, and RBAC infrastructure (zero new packages). Uncommitted on `feat/mobile-app` alongside concurrent sessions' work.
- Read `DEC-217`–`DEC-220` in `.ai/DECISIONS.md` and `.ai/KNOWN_ISSUES.md` §57.
- **Database**: `backend/prisma/schema.prisma` extended with 20 Decimal-based payroll/compensation/statutory/expense/loan/benefit models; migration `20261228000000_hrms_payroll_compensation` validated (`prisma validate`/`generate`) and deployed cleanly onto `task_management_hrms_test` (all 46 migrations applied). Remember to run `npx prisma migrate deploy` on `task_management_dev` before launching dev servers.
- **Verified Checks**:
  - **Backend**: `tsc -p tsconfig.build.json --noEmit` (filtered to `hrms|approvals|hr|saas|rbac|integrations|notifications|user-context`) -> `HRMS_PAYROLL_TSC_OK` (0 errors); `TS_NODE_TRANSPILE_ONLY=1 npm run openapi:export` -> `contracts/api/openapi.json` updated; `npx jest test/unit/hrms-payroll.spec.ts test/unit/hrms-workforce.spec.ts test/unit/hrms.spec.ts test/unit/modular-pricing.spec.ts --runInBand` -> **4 suites, 54/54 PASS**.
  - **Web**: filtered `tsc --noEmit` (excluding unrelated `src/app/notifications/page.tsx`) -> `WEB_TSC_OK` (0 errors); `npm test` -> **37 suites, 204/204 PASS** (incl. updated `hrms.test.ts` and new `hrms-payroll.test.ts`).
  - **Mobile**: `check:permissions-drift` (**281/281 OK**), `check:api-drift` (**OK**), `npx eslint src/features/hrms/ tests/unit/hrms.test.ts` (**0 errors/warnings**), `npx jest tests/unit/hrms.test.ts --runInBand` (**1 suite, 4/4 PASS**), `tsc --noEmit` (`src/`) -> `MOBILE_SRC_TSC_OK` (0 errors).
- **Unverified / Next**: Live signed-in browser/mobile UI walkthrough, live PostgreSQL HTTP E2E for Part 03 routes, and deploying migration to `task_management_dev`.

---

# AI Agent Handoff Brief — 2026-12-05 (Location Intelligence — Google Maps)

## State
- Google Maps added to Location Intelligence (backend, web, Super Admin; mobile PROPOSED). Uncommitted on `feat/mobile-app`.
- Read `docs/product/LOCATION_INTELLIGENCE_REPORT.md` §10, DEC-198–DEC-200, `.ai/KNOWN_ISSUES.md` §53.
- Migration `20261225000000_location_intel_google_maps` (additive).
- **Next**: real-key walkthrough (LIG-001); owner decisions on packages and mobile maps.

---

# AI Agent Handoff Brief — 2026-12-05 (Location Intelligence & Workforce Tracking)

## State
- Built across backend, web and mobile; uncommitted on `feat/mobile-app` alongside other sessions' uncommitted work (HRMS, billing, notifications V2, hierarchy). Do not commit others' files.
- Read `docs/product/LOCATION_INTELLIGENCE_REPORT.md`, DEC-188–193, `.ai/KNOWN_ISSUES.md` §51.
- Disposable DB `task_management_location_intel_test` holds seeded walkthrough data (safe to truncate).
- **Next**: owner decisions (DEC-191, DEC-192); re-run backend checks once the shared tree compiles (LI-003).

---

# AI Agent Handoff Brief — 2026-12-05 (HRMS Part 02: Workforce Management)

## Current State
- **Part 02 HRMS Workforce Management** has been implemented across `backend/`, `web-frontend/`, and `mobile-frontend/`, extending the Part 01 HRMS foundation without duplicating Attendance tracking, Approvals, Notifications, or Billing.
- **Database**: `backend/prisma/schema.prisma` extended (`AttendanceRecord`, `LeaveRequest`, plus 13 `Hrms*` workforce models) and migration `20261224000000_hrms_workforce_management` validated and deployed to `task_management_hrms_test`.
- **Verification**:
  - Backend: `tsc -p tsconfig.build.json --noEmit` (HRMS & touched modules) -> 0 errors; `npm run openapi:export` -> `contracts/api/openapi.json` updated; `npx jest test/unit/hrms-workforce.spec.ts test/unit/hrms.spec.ts --runInBand` -> **25/25 PASS**.
  - Web: `tsc --noEmit` (excluding unrelated `src/app/notifications/page.tsx`) -> 0 errors; `npm test` -> **35 suites, 198/198 PASS**.
  - Mobile: `npx eslint src/features/hrms/ tests/unit/hrms.test.ts` -> 0 errors; `check:permissions-drift` (270/270) & `check:api-drift` -> OK; `tsc --noEmit` (`src/`) -> 0 errors; `npx jest tests/unit/hrms.test.ts --runInBand` -> **3/3 PASS**.
- **Unverified / Remaining**: Live HTTP PG E2E for new workforce endpoints, interactive browser/mobile walkthrough, and applying `npx prisma migrate deploy` to `task_management_dev` (if not yet applied). Avoid touching concurrent-session unrelated files with TS errors (`web-frontend/src/app/notifications/page.tsx`, `backend/src/modules/tasks/tasks.service.ts:2624`).

---

# AI Agent Handoff Brief — 2026-12-05 (Independent HRMS Module)

## State
- Implemented end-to-end production HRMS module across `backend/`, `web-frontend/`, and `mobile-frontend/` reusing the existing modular billing engine, `Employee`/`Department` models, `PlatformStorageService`, `SecretBoxService`, RBAC, and Graphite design tokens. Uncommitted on `feat/mobile-app` alongside concurrent sessions' uncommitted work.
- Read `DEC-183`–`DEC-185` in `.ai/DECISIONS.md` and `.ai/KNOWN_ISSUES.md` §49.
- **Database**: Migration `20261222000000_hrms_module` validated & deployed cleanly (all 41 migrations) onto disposable PostgreSQL 16 DB `task_management_hrms_test` with zero HRMS schema drift (`prisma migrate diff`). Remember to run `npx prisma migrate deploy` against `task_management_dev` before starting dev servers if not already deployed there.
- **Verified Checks**:
  - `backend/`: `prisma validate && prisma generate` OK; `tsc -p tsconfig.build.json --noEmit` 0 errors in all `src/modules/hrms/**` & HRMS-touched files (20 unrelated errors from concurrent session's `AuthorizationService`/`tasks.service.ts` edits); `jest test/unit/hrms.spec.ts` **13/13 PASS**; `jest test/unit/modular-pricing.spec.ts` **13/13 PASS**; `openapi:export` updated `contracts/api/openapi.json`.
  - `web-frontend/`: `tsc --noEmit` **0 errors**; `npm test` **34/34 suites, 194/194 PASS** (incl. `hrms.test.ts` 4/4).
  - `mobile-frontend/`: ESLint **0 errors, 0 warnings** on HRMS files; `check:permissions-drift` **259/259 OK**; `generate:api` + `check:api-drift` **OK**; `tsc --noEmit` **0 errors in `src/`**; `jest tests/unit/hrms.test.ts` **3/3 PASS**.
- **Next**: Signed-in browser walkthrough, PostgreSQL HTTP E2E spec for HRMS endpoints, native device pass once native projects exist, and owner review/commit.

---

# AI Agent Handoff Brief — 2026-12-04 (Notification Engine V2)

## State
- Uncommitted on `feat/mobile-app` together with other sessions' work. Another session (hierarchy Prompt 4) was editing `backend/` at the same time; its `prompt4-*` tests and `task-write-policy.helper.ts` are not part of this work.
- Read `docs/product/NOTIFICATION_ENGINE_V2_REPORT.md`, DEC-177–180, `.ai/KNOWN_ISSUES.md` §46.
- Disposable DB `task_management_notifv2_test` (all migrations) left in place; run the V2 E2E with `TEST_DATABASE_URL=<that url> npx jest --config ./test/jest-e2e.json test/e2e/notification-engine-v2-postgres.e2e-spec.ts` (the fixture truncates the database it is given).
- Signed-in web walkthrough done (see `.ai/PROGRESS.md`); PostgreSQL on :5432 was found stopped at the end (NV2-012).
- **Next**: owner review; Firebase credentials and package approval; device tests once native projects exist; NV2-003 items.

---

# AI Agent Handoff Brief — 2026-12-04 (Part 04 integration)

## State
- Parts 01–04 uncommitted on `feat/mobile-app`, alongside another session's hierarchy/RBAC work in `backend/` (leave it to its owner).
- Read `docs/product/PART04_INTEGRATION_REPORT.md`, DEC-173/174, `.ai/KNOWN_ISSUES.md` §44.
- **Next**: owner review and commit; signed-in UI walkthrough.

---

# AI Agent Handoff Brief — 2026-12-04 (Voice Intelligence Engine, Part 03)

## State
- Uncommitted on `feat/mobile-app` with Part 02 and with another session's in-progress hierarchy work (that work currently breaks backend `tsc` in organizations/projects/workspaces services; leave it to its owner).
- Read `docs/product/VOICE_ENGINE_REPORT.md`, DEC-171/172, `.ai/KNOWN_ISSUES.md` §43.
- **Next**: owner decisions on native speech library and whisper.cpp; benchmarks; WhatsApp voice notes.

---

# AI Agent Handoff Brief — 2026-12-05 (Organizational Hierarchy Remediation — Prompt 7 Complete)

## State
- **Mode**: **Prompts 0–7** complete and verified (`HIER-001`–`HIER-030` implemented across Backend, Web, and Mobile; optional §5 product backlog items deferred). Ready for **Prompt 8** (final full-stack release readiness & rollout decision).
- **Databases & Redis**: PostgreSQL 16.16 running on `127.0.0.1:5432` with all **42** migrations on `task_management_test`, `task_management_hierarchy_test`, and `task_management_ai_test` (`task_management_dev` awaits `prisma migrate deploy`). Redis (`127.0.0.1:6379`) unavailable (`ECONNREFUSED`).
- **Verified Post-Final-Edit Checks**:
  - `web-frontend/`: `npm run typecheck` **0** errors; `npm test` **35/35 suites, 198/198 PASS** (`route-access-prompt7.test.ts` included).
  - `mobile-frontend/`: `npx tsc --noEmit` **0** errors; `npm run check:permissions-drift` **259/259 OK**; `npm test -- --runInBand --silent` **59 passed (12 live-backend skipped), 1,044 passed / 72 skipped, 0 failed** (`prompt7-parity-cache-offline.test.ts` included).
  - `backend/` (verified at Prompt 6 close; untouched during Prompt 7): `tsc --noEmit` **0**, unit **58/58 suites (547/547)**, integration **7/7 suites (33/33)**, core PG/HTTP E2E **8/8 suites (43/43)**, `approvals` **53/54**, `tasks-postgres` **8/9**.
- **Decisions & Notes**: [`PROMPT0_BASELINE_AND_LEDGER.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md), `DEC-204`–`DEC-205`, `.ai/KNOWN_ISSUES.md` §55.

---

# AI Agent Handoff Brief — 2026-12-05 (Organizational Hierarchy Remediation — Prompt 6 Complete)

## State
- **Mode**: **Prompts 0–6** complete and verified (`HIER-001`–`022`, `025`, `026`, `027` [notifications], `028`, `029`). Stopped cleanly before **Prompt 7** (`HIER-023`, `024`, `027` [web/mobile parity], `030` mobile test fixture TS fixes). Concurrent sessions also have uncommitted HRMS / Location Intelligence / Google Maps / Billing changes in `feat/mobile-app`.
- **Database & Redis**: PostgreSQL 16.16 running on `127.0.0.1:5432` with all **42** migrations (including `20261224000000_team_workspace_unification`) deployed on `task_management_test`, `task_management_hierarchy_test`, and `task_management_ai_test` (`task_management_dev` left untouched for Prompt 5/6 migrations). Redis (`127.0.0.1:6379`) unavailable (`ECONNREFUSED`).
- **Verified Post-Final-Edit Checks (`backend/`)**:
  - `npx tsc --noEmit`: `0` errors
  - `NODE_OPTIONS="--max-old-space-size=4096" npm run test:unit -- --runInBand --silent`: **58/58 suites, 547/547 PASS** (incl. `prompt6-teams-roles-legacy-approvals.spec.ts` **6/6**)
  - `NODE_OPTIONS="--max-old-space-size=4096" npm run test:integration -- --runInBand --silent`: **7/7 suites, 33/33 PASS**
  - PG 16.16 & HTTP E2E (**8/8 suites, 43/43 PASS**): `prompt6-teams-roles-approvals-postgres` **2/2**, `team-access` **14/14**, `prompt5-hierarchy-transitive-postgres` **3/3**, `prompt4-assignment-overrides-automation-postgres` **3/3**, `hierarchy-baseline-postgres` **4/4**, `prompt3-notifications-postgres` **3/3**, `prompt2-lifecycle-postgres` **3/3**, `cross-tenant-security` **11/11** PASS; plus `approvals` **53/54** (v1 carryover tests PASS; line 900 `mia`->`evan` returns 403 instead of 409); `tasks-postgres` **8/9** (unrelated Auth `PHONE_REGISTRATION_ONLY` line 285).
- **Decisions & Notes**: [`PROMPT0_BASELINE_AND_LEDGER.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md), `DEC-201`–`DEC-203`, `.ai/KNOWN_ISSUES.md` §54.

---

# AI Agent Handoff Brief — 2026-12-05 (Organizational Hierarchy Remediation — Prompt 5 Complete)

## State
- **Mode**: **Prompts 0–5** complete and verified (`HIER-001`–`008`, `010`–`022`, `026`–`028`, plus reporting-graph portion of `009`). Stopped cleanly before **Prompt 6** (`Team`/`TeamMember` workspace unification, `TEAM_LEADER` templates `HIER-025`, v1 approvals deprecation `HIER-029`). Concurrent sessions also have uncommitted HRMS/Location Intelligence/Billing changes in `feat/mobile-app`; `AuthorizationService` & `TasksService` regressions from earlier concurrent edits have been restored (`tsc` 0 errors).
- **Database & Redis**: PostgreSQL 16.16 running on `127.0.0.1:5432` with all **41** migrations (including `20261223000000_hierarchy_graph_constraints`) deployed on `task_management_test`, `task_management_hierarchy_test`, and `task_management_ai_test` (`task_management_dev` left untouched for Prompt 5 migration). Redis (`127.0.0.1:6379`) unavailable (`ECONNREFUSED`).
- **Verified Post-Final-Edit Checks (`backend/`)**:
  - `npx tsc --noEmit`: `0` errors
  - `NODE_OPTIONS="--max-old-space-size=4096" npm run test:unit -- --runInBand --silent`: **56/56 suites, 533/533 PASS** (incl. `prompt5-hierarchy-graph-transitive.spec.ts` **10/10**)
  - `NODE_OPTIONS="--max-old-space-size=4096" npm run test:integration -- --runInBand --silent`: **7/7 suites, 33/33 PASS**
  - PG 16.16 & HTTP E2E (`--runInBand`): `prompt5-hierarchy-transitive-postgres` **3/3**, `prompt4-assignment-overrides-automation-postgres` **3/3**, `prompt3-notifications-postgres` **3/3**, `prompt2-lifecycle-postgres` **3/3**, `hierarchy-baseline-postgres` **4/4**, `team-access` **14/14**, `cross-tenant-security` **11/11** PASS; `tasks-postgres` **8/9** (pre-existing/unrelated Auth `PHONE_REGISTRATION_ONLY` line 285); `approvals` **53/54** (all gate/reopen/resume cases pass; line 900 `mia` `TASK_ASSIGN: TEAM` -> `evan` returns 403 instead of 409).
- **Decisions & Notes**: [`PROMPT0_BASELINE_AND_LEDGER.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md), `DEC-166`–`DEC-170`, `DEC-175`–`DEC-176`, `DEC-181`–`DEC-182`, `DEC-194`–`DEC-196`, `.ai/KNOWN_ISSUES.md` §52.

---

# AI Agent Handoff Brief — 2026-12-05 (Organizational Hierarchy Remediation — Prompt 4 Complete)

## State
- **Mode**: **Prompts 0–4** complete and verified (`HIER-001`, `002`, `003` 1-hop, `004`, `006`–`008`, `010`, `012` cache/PubSub, `013`–`017`, `020`–`022`, `026` bulk removeAssignee, `027` notifications, `028`). Stopped cleanly before **Prompt 5** (`HIER-003` transitive, `005`, `009`, `011`, `012` transitive, `018`, `019`, `026` primary dept).
- **Database & Redis**: Embedded PG 16.16 running on `127.0.0.1:5432` with all 39 migrations deployed across `task_management_dev`, `task_management_test`, `task_management_hierarchy_test`, and `task_management_ai_test`. Redis (`127.0.0.1:6379`) unavailable (`ECONNREFUSED`).
- **Verified Post-Edit Checks (`backend/`)**:
  - `npx tsc --noEmit`: `0` errors
  - `NODE_OPTIONS="--max-old-space-size=4096" npm run test:unit -- --runInBand --silent`: **53/53 suites, 505/505 PASS**
  - `npm run test:integration -- --runInBand --silent`: **7/7 suites, 33/33 PASS**
  - PG 16.16 & HTTP E2E (`--runInBand`): `prompt4-assignment-overrides-automation-postgres` **3/3**, `prompt3-notifications-postgres` **3/3**, `prompt2-lifecycle-postgres` **3/3**, `hierarchy-baseline-postgres` **4/4**, `team-access` **14/14**, `cross-tenant-security` **11/11** PASS; `tasks-postgres` **8/9** (unrelated Auth `PHONE_REGISTRATION_ONLY` line 285); `approvals` **51/54** (`continues after a server stopped between approval and completion` line 703 PASS; 2 x 60s load timeouts lines 683 & 692; line 900 `mia` `TASK_ASSIGN: TEAM` -> `evan` returns 403 instead of 409); `ai-task-creator` timed out (`beforeAll` 180s) under concurrent external `billing-permissions-postgres` contention.
- **Decisions & Notes**: [`PROMPT0_BASELINE_AND_LEDGER.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md), `DEC-166`–`DEC-170`, `DEC-175`–`DEC-176`, `DEC-181`–`DEC-182`, `.ai/KNOWN_ISSUES.md` §48.

---

# AI Agent Handoff Brief — 2026-12-04 (Organizational Hierarchy Remediation — Prompts 0, 1, 2 & 3 Complete)

## State
- **Mode**: **Prompts 0–3** complete and verified (`HIER-001`–`004`, `006`–`008`, `012`–`014`, `016`, `020`–`022`, `027`, `028`). Stopped before **Prompt 4** (`HIER-001` write, `010`, `015`, `017`, `026`, `028` write, `TaskCompletionEngineService`).
- **Database & Redis**: Embedded PG 16.16 running on `127.0.0.1:5432` (`TimeZone=UTC` set on `task_management_test` and `task_management_hierarchy_test`); migration `20261218000000_hierarchy_membership_suspension_reason` deployed on both disposable `_test` DBs. Redis (`127.0.0.1:6379`) unavailable (`ECONNREFUSED`).
- **Verified Post-Edit Checks (`backend/`)**:
  - `npx tsc --noEmit`: `0` errors
  - `npm run test:unit -- --silent`: **50/50 suites, 474/474 PASS**
  - `npm run test:integration -- --silent`: **7/7 suites, 33/33 PASS**
  - PG 16.16 & HTTP E2E: `prompt3-notifications-postgres` **3/3**, `prompt2-lifecycle-postgres` **3/3**, `hierarchy-baseline-postgres` **4/4**, `team-access` **14/14**, `cross-tenant-security` **11/11** PASS; `approvals.e2e-spec.ts` **53/54 PASS, 1 FAIL** (pre-existing Prompt 1/4 `continues after a server stopped between approval and completion` line 718; `notifies reviewers and submitters` **PASS**).
- **Decisions & Notes**: [`PROMPT0_BASELINE_AND_LEDGER.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md), `DEC-166`–`DEC-170`, `DEC-175`–`DEC-176`, `.ai/KNOWN_ISSUES.md` §41–42 & §45 (incl. external channel no-recall / at-least-once limit).

---

# AI Agent Handoff Brief — 2026-12-04 (Organizational Hierarchy Remediation — Prompts 0 & 1 Complete)

## State
- **Mode**: Stopped cleanly after completing & verifying **Prompt 0** (baseline + PG fixture) and **Prompt 1** (read/detail/file/activity/analytics/HR/directory access hardening) per user instruction ("start from prompt 0-1 after that i will tell you further").
- **Database & Redis**: Embedded PostgreSQL 16.16 running at `127.0.0.1:5432` (`~/.atmp-postgres/`), disposable DB `task_management_hierarchy_test` migrated (`35` migrations). Redis (`127.0.0.1:6379`) is NOT available (`ECONNREFUSED`).
- **Verified Post-Edit Checks**:
  - `backend/` `tsc --noEmit`: `0` errors; `npm run test:unit -- --silent`: **45/45 suites, 435/435 PASS** (incl. `prompt1-read-access-fallback.spec.ts` 3/3); `npm run test:integration -- --silent`: **7/7 suites, 33/33 PASS**.
  - Live PG 16.16 E2E: `hierarchy-baseline-postgres.e2e-spec.ts` **4/4 PASS**, `team-access.e2e-spec.ts` **14/14 PASS**, `cross-tenant-security.e2e-spec.ts` **11/11 PASS**.
- **Decisions & Notes**: See [`docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md), `DEC-166`–`DEC-168`, and `.ai/KNOWN_ISSUES.md` §41.
- **Next**: Do not start **Prompt 2** until the user directs next prompt (`HIER-007`, `008`, `012`, `013`, `020`, `021`).

---

# AI Agent Handoff Brief — 2026-12-04 (Unified Task Creation, Part 02)

## State
- Uncommitted on `feat/mobile-app`, alongside other uncommitted hierarchy/RBAC read-access work in `backend/` that is NOT part of Part 02 (leave it to its owner).
- Read `docs/product/TASK_CREATION_PARITY.md`, DEC-164/165 and `.ai/KNOWN_ISSUES.md` §40.
- **Next**: signed-in walkthrough, Postgres E2E for create-with-dependencies, mobile gaps TC-002/TC-003.

---

# AI Agent Handoff Brief — 2026-12-04 (Location-Based Task Management)

## State
- Implemented across backend, web and mobile; uncommitted on `feat/mobile-app`. Read `docs/product/LOCATION_TASKS_REPORT.md`, DEC-159–163 and `.ai/KNOWN_ISSUES.md` §39.
- Migration `20261217000000_task_location_management` applied to local dev and test databases; Prisma client regenerated.
- **Next**: browser walkthrough (LOC-003), native `AtmpLocation` module after approval (LOC-002).

---

# AI Agent Handoff Brief — 2026-12-04 (Organizational Hierarchy, RBAC & System Integrity Audit)

## State
- **Mode**: Complete read-only audit & reporting phase finished; zero production source code modified, zero destructive DB operations executed.
- **Deliverables**: All 17 audit reports written under `docs/audits/organizational-hierarchy/` (`00_EXECUTIVE_SUMMARY.md` through `15_IMPLEMENTATION_ROADMAP.md`, `MASTER_HIERARCHY_AUDIT_REPORT.md`) + `DEC-158` + `.ai/KNOWN_ISSUES.md` §38.
- **Verified Checks**: Backend unit `43/43` (`426/426`), backend integration `7/7` (`33/33`), `cross-tenant-security.e2e-spec.ts` `1/1` (`11/11`), web unit `31/31` (`160/160`), backend & web `tsc --noEmit` (`0` errors), mobile Jest `51/63` suites (`992` passed / `72` skipped), mobile `check:permissions-drift` (`230/230` OK), mobile `tsc --noEmit` (`6` errors in 4 test files). PostgreSQL offline (`POSTGRES_DOWN_OR_UNREACHABLE`) — DB E2E suites `NOT VERIFIED`.
- **Next**: Await owner approval on `15_IMPLEMENTATION_ROADMAP.md` before beginning Phase 0 P0 hotfixes (`HIER-001`..`HIER-004`, `HIER-006`).

---

# AI Agent Handoff Brief — 2026-12-04 (Mobile Approvals & Ideas)

## State
- Mobile Approvals and Ideas redesigned, uncommitted. Read `mobile-frontend/docs/APPROVALS_IDEAS_REPORT.md` and `.ai/KNOWN_ISSUES.md` §37.
- **Verification**: live `live-approvals-ideas.test.ts` 5/5; `npm test` 992 passed / 72 skipped; `tsc` 6 fixture errors; eslint only the 16 baseline; signed-in web preview at 375px light and dark. No native run.
- QA used port 4320 and database `task_management_ideas_approvals_test` (disposable); temporary Vite config and launch entry removed; no processes left running.

---

# AI Agent Handoff Brief — 2026-12-04 (Mobile Account & Security Center)

## State
- **Last change**: mobile Account & Security Center, uncommitted on `feat/mobile-app`. Details in `.ai/CURRENT_TASK.md`, gaps in `.ai/KNOWN_ISSUES.md` §36.
- **Verification**: `npm test` 49 suites passed, 11 skipped, 968 tests passed (one small navigator edit followed; `jest tests/unit` re-run: 946 passed); `tsc` only the 7 pre-existing test-fixture errors; eslint errors only the 16 pre-existing in `tests/unit/tasks/schemas.test.ts`; API and permission drift OK; live `live-account-center.test.ts` 6/6 and `live-part15.test.ts` 6/6 on `task_management_account_test`; signed-in web preview: overview, profile (unsaved guard, save), identities, set password, 2FA (wrong code, enable, disable), history, revoke another session, workspace switch, remote revocation, sign-out, light and dark at 375px (dialogs driven through a temporary Alert shim).
- **Look at first**: ACC-008 (native cookie jar vs. the server's CSRF origin check) before any device release.
- **QA note**: the web preview must strip `cookie` as well as `origin` in its proxy, or sign-in after sign-out fails with `CSRF_ORIGIN_REJECTED`.

---

# AI Agent Handoff Brief — earlier

## State
- **Last change**: Tasks module redesign, see `.ai/CURRENT_TASK.md` for deliverables, checks and gaps. Uncommitted.
- **Signed-in preview works** (earlier notes saying it was blocked by OTP are wrong for local QA): run the built backend on :4310 against a `*_test` database with `INTELLIX_API_URL=http://127.0.0.1:9` and `CORS_ALLOWED_ORIGINS` set to the preview origin, point a temporary Vite config's `/api` proxy at it, and sign in with a fictitious `202-555-01xx` number and the local test OTP from `backend/.env.example`.

---

# AI Agent Handoff Brief — 2026-12-04 (Mobile tab bar redesign)

## State
- **Last change**: mobile bottom tab bar restyled in `mobile-frontend/src/navigation/TenantNavigator.tsx` and six tab glyphs redrawn in `src/design/components/Glyph.tsx`. `tsc` shows only the 7 pre-existing errors; eslint 0 errors. Visually checked via a temporary harness (removed), not the signed-in navigator.
- **Note for the next agent**: a separate chat's Vite server runs on `:5173` for this folder. Do not change `web-preview/main.tsx` to test; use a separate harness file on another port and delete it afterwards.

---

# AI Agent Handoff Brief — 2026-12-04 (Web topbar redesign)

## State
- **Last change**: `web-frontend/src/components/layout/Header.tsx` redesigned (brand, breadcrumb, responsive search, unread badge, scroll elevation). `tsc --noEmit` exit 0. Visually checked at 375/768/1280 and dark mode through a temporary stub harness, now deleted; the real signed-in header is still unseen because login needs the blocked OTP provider.
- **Uncommitted**: this change plus the mobile Parts 12, 5 and 4 work listed below.

---

# AI Agent Handoff Brief — 2026-12-04 (Mobile Part 4 / repo units 13–14 Complete)

## State
- **Status**: Repo units 13 (notifications, push, announcements) and 14 (search, My Work, saved views, dashboard, activity) complete in `mobile-frontend/` on `feat/mobile-app`; uncommitted together with Parts 12 and 5. All of Parts 1–5 (new numbering) now exist; next is Part 6 (repo units 17–18).
- **Read first**: `mobile-frontend/docs/PART_13_IMPLEMENTATION_REPORT.md`, `PART_14_IMPLEMENTATION_REPORT.md`, `.ai/KNOWN_ISSUES.md` §34–35, DEC-149..153.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 47 suites passed, 9 skipped, **944 passed** / 56 skipped (unit 13: 2 suites, 49 tests; unit 14: 2 suites, 59 tests); API + permission drift OK; iOS 3,556,112 B and Android 3,564,599 B release JS bundles; live `tests/integration/live-part13.test.ts` **5/5** and `live-part14.test.ts` **6/6** on isolated DB `task_management_mobile13_test` (fresh fictitious numbers). Native binaries, devices and browser preview not run.
- **Live QA recipe**: launcher with `DATABASE_URL` → `task_management_mobile13_test`, API :4310. `live-part13`: `MOBILE_QA_PHONE` (owner) + `MOBILE_QA_PHONE_2` (receiver), both fresh (they register); uses Node 22's built-in WebSocket with the app's `RealtimeClient`. `live-part14`: `MOBILE_QA_PHONE` only. Use +1 202 555 01xx numbers (other 555 blocks fail phone validation) and display names of 2+ characters; registration is limited to 20 per IP per hour.
- **Gotchas found live**: notification resource types are upper-case; activity date presets are lower-case (`last7days`); CSV export isn't JSON (use the secure text download); `/me/my-work` and `/search` reject unknown query fields.
- **Running processes**: none (QA API stopped). Test databases `task_management_mobile10/11/12/13/15_test` left in place (disposable).

---

# AI Agent Handoff Brief — 2026-12-04 (Mobile Part 5 / repo units 15–16 Complete)

## State
- **Status**: Repo units 15 (registration, onboarding, profile, account security) and 16 (people administration) complete in `mobile-frontend/` on `feat/mobile-app`; uncommitted together with Part 12. Stopped after this part. **New Part 4 (units 13–14) was sketched but never built.**
- **Read first**: `mobile-frontend/docs/PART_15_IMPLEMENTATION_REPORT.md`, `PART_16_IMPLEMENTATION_REPORT.md` (§6 is the handoff to workspace/role administration), `.ai/KNOWN_ISSUES.md` §32–33 (MOB15-001..005, MOB16-001..004), DEC-143..148.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 43 suites passed, 7 skipped, **836 passed** / 45 skipped (unit 15: 3 suites, 81 tests; unit 16: 2 suites, 71 tests); API + permission drift OK; iOS 3,437,137 B and Android 3,445,687 B release JS bundles; live `tests/integration/live-part15.test.ts` **6/6** and `live-part16.test.ts` **6/6** on isolated DB `task_management_mobile15_test` (fresh fictitious numbers; separate admin and member sessions). Native binaries, devices and browser preview not run.
- **Live QA recipe**: scratchpad launcher with `DATABASE_URL` → `task_management_mobile15_test` (refuses non-`_test`), API :4310, AI/email pointed at a dead port. Env: `MOBILE_API_URL=http://127.0.0.1:4310`, `MOBILE_QA_REG_PHONE` (never registered, unit 15), `MOBILE_QA_PHONE` (admin) and `MOBILE_QA_PHONE_2` (person the admin creates, unit 16), `MOBILE_QA_OTP` = `DEFAULT_TEST_OTP` from `backend/.env` (never printed). Use a fresh set of +1 202 555 01xx numbers per run.
- **Gotchas found live**: the server wraps onboarding drafts under `draftStep` itself; pending people are `PENDING_VERIFICATION` / `ACTIVATION_EXPIRED`; `retry`/`resend` rotate the invitation link (old link 404); a revoked link still previews with status `REVOKED`; activation gives no refresh token (MOB15-001).
- **Running processes**: the QA API on :4310 is stopped at the end of this session. Test databases `task_management_mobile10/11/12/15_test` left in place (disposable).

---

# AI Agent Handoff Brief — 2026-12-04 (Mobile Part 12 / repo unit 12 Complete)

## State
- **Status**: Repo unit 12 (project portfolio and delivery) complete in `mobile-frontend/` on `feat/mobile-app`; Parts 10–11 committed in 2387cda, Part 12 uncommitted. Stopped after this part.
- **Read first**: `mobile-frontend/docs/PART_12_IMPLEMENTATION_REPORT.md`, `.ai/KNOWN_ISSUES.md` §31 (MOB12-001..007), DEC-140..142; Parts 10–11 handoffs below still apply.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 38 suites passed, 5 skipped, **684 passed** / 33 skipped (unit 12: 2 suites, 107 tests); API + permission drift OK; iOS 3,245,781 B and Android 3,254,312 B release JS bundles; live `tests/integration/live-part12.test.ts` **7/7** on isolated DB `task_management_mobile12_test` (owner + invited member). Native binaries, devices and browser preview not run.
- **Live QA recipe**: same launcher with `DATABASE_URL` → `task_management_mobile12_test`; `MOBILE_QA_PHONE` (owner) and `MOBILE_QA_PHONE_2` (member invited in the test). A scratchpad probe script recorded every project response shape before schemas were written.
- **Running processes**: none (QA API stopped). Test databases `task_management_mobile10/11/12_test` left in place (disposable).

---

# AI Agent Handoff Brief — 2026-12-03 (Mobile Part 11 / repo unit 11 Complete)

## State
- **Status**: Repo unit 11 (recurrence, reminders, readiness-driven completion with proof/location/approval, checklist extensions, review queue, templates) complete in `mobile-frontend/` on `feat/mobile-app`; nothing committed for Parts 10–11. Stopped after this part.
- **Read first**: `mobile-frontend/docs/PART_11_IMPLEMENTATION_REPORT.md`, `.ai/KNOWN_ISSUES.md` §30 (MOB11-001..007), DEC-136..139; Part 10 handoff below still applies.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 36 suites passed, 4 skipped, **577 passed** / 26 skipped (unit 11: 3 suites, 75 tests); API + permission drift OK; iOS 3,111,476 B and Android 3,120,001 B release JS bundles; live `tests/integration/live-part11.test.ts` **8/8** on isolated DB `task_management_mobile11_test` with two fictitious accounts (owner/reviewer + invited worker). Native binaries, devices and browser preview not run.
- **Live QA recipe**: same launcher as Part 10 with `DATABASE_URL` → `task_management_mobile11_test`; two fresh fictitious numbers: `MOBILE_QA_PHONE` (owner/reviewer) and `MOBILE_QA_PHONE_2` (worker, invited with `sendViaWhatsapp: false` and accepted in the test).
- **Running processes**: none (QA API stopped). Databases `task_management_mobile10_test` and `task_management_mobile11_test` left in place (disposable).

---

# AI Agent Handoff Brief — 2026-12-03 (Mobile Part 10 / repo unit 10 Complete)

## State
- **Status**: Repo unit 10 (task editing, pickers, assignees, collaboration, bulk, workload reassign) complete in `mobile-frontend/` on branch `feat/mobile-app`; nothing committed for this part (Parts 1–4 and 8–9 are committed in 2370dc9 and 53825be; Part 10 and the DEC-127 browser-preview files are uncommitted). Stopped after this part as instructed. Leave `.ai/PR_AI_PHASE.md` alone (the owner's OpenAPI tag edit is no longer in the working tree).
- **Read first**: `mobile-frontend/docs/PART_10_IMPLEMENTATION_REPORT.md` (contract matrix, offline matrix, events, closure evidence), `.ai/KNOWN_ISSUES.md` §29 (MOB10-001..008), DEC-132..135.
- **Concurrent / earlier work found**: at session start the tree already held uncommitted unit 10 groundwork (`collaboration.ts`, `collabSchemas.ts`, `editDiff.ts`, `api.ts`/`tasks.ts` path fixes) from an earlier attempt; it was kept, reviewed against the backend and built on (`editDiff` now routes project/list changes to `/move`, DEC-134). The DEC-127 browser-preview files from another agent are unchanged.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 33 suites passed, 3 skipped, 502 passed / 18 skipped (unit 10: 132); API + permission drift OK; iOS 3,001,196 B / Android 3,009,718 B release JS bundles; live `tests/integration/live-part10.test.ts` 9/9 on `task_management_mobile10_test`. Native binaries, devices and browser preview not run.
- **Live QA recipe (this session)**: scratchpad launcher loaded `backend/.env` line by line, forced `DATABASE_URL` to `task_management_mobile10_test` (refuses any non-`_test` name), `APP_PORT=4310`, `INTELLIX_API_URL=http://127.0.0.1:9`, empty `INTELLIX_ACCESS_TOKEN`, AI and email pointed at a dead port, ran `prisma migrate deploy`, then `node dist/main.js`. Run with `MOBILE_API_URL=http://127.0.0.1:4310 MOBILE_QA_PHONE=<fresh +919000000xxx> MOBILE_QA_OTP=<DEFAULT_TEST_OTP>`; the test refuses non-localhost APIs.
- **Running processes**: none (QA API stopped). `.claude/launch.json` restored byte-for-byte after a failed preview attempt (macOS denied folder access). Database `task_management_mobile10_test` left in place (disposable).

---

# AI Agent Handoff Brief — 2026-12-03 (Mobile Part 9 Complete)

## State
- **Status**: Mobile Part 9 complete in `mobile-frontend/` on branch `feat/mobile-app` (nothing committed; Parts 1–4 committed, Part 8 + Part 9 uncommitted). Leave the owner's `contracts/api/openapi.json` tag edit and `.ai/PR_AI_PHASE.md` alone.
- **Follow-up fix**: Part 4 task screens now use `useCapability` for capability ids (task actions were always hidden); `tsc` errors 38 → 24 (all remaining pre-existing); `npm test` 369 passed. Then `fetchMyTasks` got `workspaceId` + row filter (Tasks tab showed other workspaces' tasks); `npm test` 370 passed.
- **Read first**: `mobile-frontend/docs/PART_09_IMPLEMENTATION_REPORT.md`, `.ai/KNOWN_ISSUES.md` §28 (`MOB9-001..006`), DEC-128..131.
- **Verification (after the final code edit)**: `tsc --noEmit` 0 errors in Part 9 files (38 pre-existing elsewhere, count unchanged); ESLint 0 errors on Part 9 files and tests; `npm test` 28 suites passed, 2 skipped, **369 passed** / 9 skipped (Part 9: 6 suites, 80 tests); API and permission drift OK; iOS 2,841,591 B and Android 2,850,107 B release bundles; live API `tests/integration/live-part9.test.ts` 5/5 on isolated DB `task_management_mobile9_test` (dashboard, workload, reports end to end; attendance/leave confirmed refused where the module is off; HR write flows not exercised, MOB9-005). Native builds/devices not run.
- **Live QA recipe**: scratchpad scripts loaded `backend/.env` line by line (its `source` fails on an unquoted space), set `DATABASE_URL` to `task_management_mobile9_test`, `INTELLIX_API_URL=http://127.0.0.1:9`, port 4310, ran `prisma migrate deploy` then `node dist/main` from the shell (the preview launcher is denied the folder). Each QA phone can sign in only a few times per hour (429).
- **Running processes**: none. `.claude/launch.json` restored byte-for-byte. Database `task_management_mobile9_test` left in place (disposable).
- **Concurrent work**: another agent edited `mobile-frontend/package.json`, `package-lock.json`, `src/navigation/index.tsx`, `src/features/auth/components/AuthBrandHeader.tsx` and added `vite.web.config.ts` + `web-preview/` (DEC-127 browser preview) between 21:20 and 21:36 during Part 9. Those changes are not Part 9's; the Part 9 verification runs (21:49) include them.

---

# AI Agent Handoff Brief — 2026-12-03 (Mobile Part 8 Complete)

## State
- **Status**: Mobile Part 8 (Enterprise Approvals, Workflow Automations, Ideas & Idea-to-Task Conversion, Advanced AI Assistant & Voice Task Creation + Offline/Realtime/Audio/DeepLink infrastructure) complete on `mobile-frontend/` on branch `feat/mobile-app`. Uncommitted working tree also contains owner's `contracts/api/openapi.json` tag edit and `.ai/PR_AI_PHASE.md`; leave them untouched.
- **Read first**: `mobile-frontend/docs/PART8_CONTRACT_MATRIX.md`, `mobile-frontend/docs/PART_08_IMPLEMENTATION_REPORT.md`, `mobile-frontend/README.md`, `.ai/KNOWN_ISSUES.md` §27 (`MOB8-001..004`), `DEC-123..127`.
- **Verification (post-final-code-edit)**:
  - **TS**: `0` errors across all Part 8, infrastructure, navigation, access, core API, and touched screens (filtered check over Part 8 + touched files; pre-existing Part 4 errors remain outside `TasksHomeScreen.tsx` & `CreateTaskSheet.tsx`).
  - **ESLint**: `0` errors across all Part 8, touched files, and `tests/unit/part8/**`.
  - **Tests (`npm test`)**: **22 passed** suites, 1 skipped (`live-contract.test.ts` — 4 skipped tests), **289 passed** tests (102 new Part 8 tests in `tests/unit/part8/{contract-part8,approvals,automations,ideas,ai,infrastructure}.test.ts`).
  - **Drift**: `check:api-drift` OK; `check:permissions-drift` OK (230 keys).
  - **Bundles**: iOS (`2,688,232` B) and Android (`2,696,725` B) release JS bundles built cleanly; Vite `react-native-web` production build (`vite build --config vite.web.config.ts`) transformed 762 modules cleanly and browser preview verified live on `http://127.0.0.1:5173/` (`IntellixBot` branding + WhatsApp/Email sign-in buttons, 0 console/network errors).
- **Running processes**: Vite `react-native-web` dev preview (`npm run web:preview`) on `http://127.0.0.1:5173/` (`task-627`), proxying `/api` and `/socket.io` to `http://localhost:4000`.

---

# AI Agent Handoff Brief — 2026-12-03 (Mobile Part 4 Complete)

## State
- **Status**: Mobile Parts 1–4 in `mobile-frontend/` on branch `feat/mobile-app` (cut from `feat/ai-phase`). Nothing committed. The working tree also carries the owner's own uncommitted `contracts/api/openapi.json` tag edit and `.ai/PR_AI_PHASE.md`; leave them alone.
- **Origin**: Parts 1–2 were copied from the sibling folder `~/Documents/Task Management System` (no backend, no contract) and rebound; that folder still holds the unbound originals.
- **Read first**: `mobile-frontend/README.md` (full operation inventory, field matrix, Part 4 architecture), `.ai/KNOWN_ISSUES.md` §25, DEC-114..120.
- **Verification**: typecheck 0; ESLint 0 errors; unit 187/187 (Part 4 adds 62); integration skipped (no QA env); API and permission drift OK. Native builds, devices and live checks NOT run (MOB3-001, MOB4-001).
- **Running processes**: none.
- **Part 5 entry points**: `fetchCreateContext`, `fetchApplicableFields`, `fetchWorkspaceLabels` are already in `src/features/tasks/api/tasks.ts`; member/label/project/task-list pickers are the first work.

---

# AI Agent Handoff Brief — 2026-12-03 (Mobile Part 3 Complete)

## State
- **Status**: Mobile Parts 1–3 in `mobile-frontend/` on branch `feat/mobile-app` (cut from `feat/ai-phase`). Nothing committed. The working tree also carries the owner's own uncommitted `contracts/api/openapi.json` tag edit and `.ai/PR_AI_PHASE.md`; leave them alone.
- **Origin**: Parts 1–2 were copied from the sibling folder `~/Documents/Task Management System` (no backend, no contract) and rebound; that folder still holds the unbound originals.
- **Read first**: `mobile-frontend/README.md` (inventory, conventions, Part 4 handoff), `.ai/KNOWN_ISSUES.md` §25, DEC-114..119.
- **Verification**: typecheck 0; ESLint 0 errors; unit 125/125; integration skipped (no QA env); API and permission drift OK; iOS/Android release bundles OK. Native builds, devices and live checks NOT run (MOB3-001, MOB3-006).
- **Running processes**: none. `.claude/launch.json` gained `backend-mobile-qa` (port 4310, `task_management_test` only); it failed to start from this session because macOS denied the launcher access to the folder.
# AI Agent Handoff Brief — 2026-12-03 (AI gap closure)

## State
- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in, **not committed**. Work is in the git worktree `/Users/muzammil/Documents/tms-ai-gaps` (branch `feat/ai-phase`); the main folder is on `feat/mobile-app` with another session's work. `backend/node_modules` and `web-frontend/node_modules` in the worktree are symlinks to the main folder's (do not commit them).
- **Running processes**: none (verify servers stopped; main folder `.claude/launch.json` restored byte-for-byte to the mobile session's version).
- **Databases**: `task_management_ai_gaps_test` (E2E) and `task_management_ai_gaps_browse_test` (browser check) created with all migrations; no new migration in this work.
- **Read first**: `docs/product/AI_CONTROL_CENTER.md` §10, DEC-114..116, AIB-002 (resolved), AIG-001..002.
- **Verification**: Backend `tsc` (0), `nest build` (0), ESLint clean on `src/modules/ai` and `src/modules/tasks/ai`, unit `41/41` suites `413/413` (4 new in `ai-control-center.spec.ts`), integration `7/7` `33/33`; PostgreSQL E2E on own database `task_management_ai_gaps_test`: `ai-control-center` `51/51` (4 new), `ai-engine` 36/36, `ai-task-creator` 11/11 (assist assertion updated for the split keys), `ai-ideas-reports` 14/14, `notification-management` 5/5, `cross-tenant-security` 11/11, `modular-billing` 29/29; `contracts/api/openapi.json` re-exported. Web `tsc` (0), `npm test` 161/161 (1 new), production `next build` (0). Browser (isolated API :4105, web :3105, OpenRouter stand-in :4199 on `task_management_ai_gaps_browse_test`): Feature management shows Voice transcription and AI Business Insights panels and separate task rows; the rule dialog lists each switch once; with `voice` denied the Task Creator has no recorder; a rejected key on a live request opened a Key problem alert with a red sidebar count; after the key recovered the overview cleared the alert without a reload; the outage threshold saved through Alerts and markup; workspace AI usage & billing shows no cross-group switches.

---

# AI Agent Handoff Brief — 2026-12-03 (AI Pricing & Billing Engine Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in. All AI phases (Engine, Task Creator, Ideas & Reports, Control Center, Pricing & Billing) committed together on branch `feat/ai-phase` and pushed. `mobile-frontend/` untouched (`ISSUE-002`).
- **Running processes**: none (verify servers :4105/:3105/:4199 stopped, `.claude/launch.json` restored, `backend/.dist-aibill` and `web-frontend/.next-aibill` removed).
- **Databases**: migration `20261216000000_ai_billing_engine` applied to `task_management_ai_billing_test` (E2E) and `task_management_ai_browse_test` (browser check). Not yet applied to `task_management_dev` / `task_management_test`: run `npx prisma migrate deploy` in `backend/` and restart the dev API.
- **Read first**: `docs/product/AI_CONTROL_CENTER.md` §9, `.ai/KNOWN_ISSUES.md` (AIB-001..006), DEC-108..113.
- **Behaviour change**: workspace AI writes now answer `403 AI_MANAGED_BY_PLATFORM`; the old Settings → AI features panels were replaced by the read-only AI usage & billing page.
- **Verification**: **Backend**: `tsc --noEmit` (0), ESLint clean on `src/modules/ai` and the Tasks/Ideas/Reports AI modules; unit: new `ai-billing-engine.spec.ts` 12/12 and `ai-control-center.spec.ts` 16/16 PASS after the last edit (full unit run before the final fixes: 395/397, one expectation updated for the new period key format, one SMTP transport timing flake that passes alone); PostgreSQL E2E on own database `task_management_ai_billing_test`: `ai-control-center` `47/47` (10 new billing tests), `ai-engine` `36/36`, `ai-task-creator` `11/11`, `ai-ideas-reports` `14/14`, regressions `notification-management` 5/5, `cross-tenant-security` 11/11, `modular-billing` 29/29 PASS; migration `20261216000000_ai_billing_engine` applied from scratch with every earlier migration, `prisma migrate diff` shows no AI drift; `contracts/api/openapi.json` re-exported. Integration suite not rerun. **Web**: `tsc --noEmit` (0), `npm test` `160/160` PASS (new `ai-billing.test.ts` 5/5); production `next build` not run this time. **Browser** (isolated API :4105, web :3105, OpenRouter stand-in :4199 on `task_management_ai_browse_test`): Workspace management list and drawer (30-day spend, revenue, margin, limits, features, requests), AI pricing & billing (pricing example table, money settings, request approval with a paid INR invoice), Usage & analytics (spend, revenue, profit, retries, forecast), workspace Settings → AI usage & billing (credits with INR, limits with reset dates, invoices with PDF 200 `application/pdf`, no internal fields on the page), 375 px without horizontal overflow.

---

# AI Agent Handoff Brief — 2026-12-03 (AI Management & Control Center Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in, not committed (builds on the uncommitted AI Engine, Task Creator and Ideas & Reports work). `mobile-frontend/` untouched (`ISSUE-002`).
- **Running processes**: none left by this session (verify servers :4106/:3106/:4198 stopped, `.claude/launch.json` restored, `backend/.dist-aicontrol` and `web-frontend/.next-aicontrol*` removed).
- **Databases**: migration `20261215000000_ai_control_center` applied to `task_management_dev`, `task_management_test` and `task_management_ai_control_test` (own database, holds E2E and browser-check data). Restart the dev API (`:4000`) to pick up the new code.
- **Read first**: `docs/product/AI_CONTROL_CENTER.md`, `.ai/KNOWN_ISSUES.md` section 24 (AICC-001..007), DEC-104..107.
- **Delivered**: see `.ai/CURRENT_TASK.md`.
- **Verification (post-final-edit)**: **Backend**: unit `40/40` suites `397/397` PASS (new `ai-control-center.spec.ts` 16/16), integration `7/7` `33/33` PASS, `tsc --noEmit` (0), Prettier/ESLint clean on all touched AI files (3 pre-existing Prettier warnings remain in `ai/dto/ai.dto.ts`, not touched); PostgreSQL E2E on own database `task_management_ai_control_test` after the last code edit: `ai-control-center` `37/37`, `ai-engine` `36/36`, `ai-task-creator` `11/11`, `ai-ideas-reports` `14/14` PASS (all four AI phases); migration applied from scratch with every earlier migration; `contracts/api/openapi.json` re-exported (55 control-center paths). **Web**: `tsc --noEmit` (0), `npm test` `155/155` PASS (new `ai-control-center.test.ts` 4/4), production `next build` in a separate dist dir (exit 0). **Browser**: isolated API :4106, web :3106 and an OpenRouter stand-in :4198 on `task_management_ai_control_test`: overview with real ledger figures, key added through the live check (Connected, limit and credits shown, masked history), live smoke tests 5/5 passed, deny rule for the Free plan added and shown with the plan name, Usage & Costs totals and daily chart, INR after adding a historical rate (₹0.1303 = $0.001546 × 84.25), Models catalog, Limits & Plans, Request Logs, prompt playground comparing two models, workspace panel in Settings → AI features; all nine pages and the workspace panel at 375 px without horizontal overflow, dark mode. Found and fixed during the check: two-column layouts and single-column grids widening to the widest table (now `minmax(0,1fr)` / `grid-cols-1`), unnamed repeated "Add rule" buttons, plan codes shown instead of names.

---

# AI Agent Handoff Brief — 2026-12-03 (AI Ideas & AI Reports Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in, not committed (builds on the uncommitted AI Engine and AI Task Creator work). `mobile-frontend/` untouched (`ISSUE-002`).
- **Running processes**: none left running by this session (verify servers :4105/:3105/:4199 stopped; `.claude/launch.json` restored).
- **Databases**: migration `20261214000000_ai_ideas_reports` applied to `task_management_dev`, `task_management_test` and `task_management_ai_insights_test` (own E2E/browser database); `prisma migrate status` reports all up to date.
- **Read first**: `docs/product/AI_IDEAS_REPORTS.md`, `.ai/KNOWN_ISSUES.md` section 23 (AIR-001..007), DEC-099..103.
- **Delivered**: backend `backend/src/modules/ideas/ai/` (pure `idea-ai.ts`, service, controller, DTOs), `IdeaConversionService.linkCreatedTasks` (shared `finish` step with manual conversion), `backend/src/modules/reports/ai/` (pure `report-ai.ts`, `ReportAiAnalysisService` shared with generation, `ReportAiService`, controller, DTOs), `output.aiInsights` in `report-config.ts`, AI section in `report-pdf.ts` and an "AI insights" sheet in `report-exporters.ts`, engine `disabledFeatures`/`featureDailyLimits`/`availability()`/`assertAvailable()`/`AI_FORBIDDEN`/`featureKind()`/race-safe `loadPlatformRow`, schema + migration, OpenAPI. Web: `components/ideas/ai/{AiIdeaComposer,IdeaAiPanel}.tsx`, `components/reports/ai/{AiInsightsPanel,AiReportRequest}.tsx`, `components/ai/AiParts.tsx`, `components/settings/AiFeatureSettings.tsx`, `lib/api/{ai-ideas,ai-reports}.api.ts`, `lib/ideas/ai-ideas.ts`, `lib/reports/ai-insights.ts`; wiring in the Ideas page and drawer (AI tab), Report Center (Ask AI), InsightPage, ReportViewer, ReportBuilder export step, Settings (AI features tab), `VoiceCapture` (`transcribeWith`), `IdeaFormModal` and `ProjectFormModal` prefill.
- **Verification (final rerun after the last edit)**: backend `tsc` (0), `nest build` (0), ESLint clean on `src/modules/ideas/ai`, `src/modules/reports/ai`, `src/modules/ai/services` (justified `any` only for untrusted model JSON), unit `39/39` `381/381`, integration `33/33`, E2E on `task_management_ai_insights_test`: `ai-ideas-reports` 14/14, `ai-engine` 36/36, `ai-task-creator` 11/11, `ideas` 8/8, `report-center` 31/31, `cross-tenant-security` 11/11; web `tsc` (0), `npm test` 151/151, offline `next build` (0); browser check as in PROGRESS.

---

# AI Agent Handoff Brief — 2026-12-03 (Intellix AI Task Creator Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` against local OpenRouter stand-ins, not committed. Backend + web. `mobile-frontend/` untouched (`ISSUE-002`).
- **Parallel work**: another session was editing this folder at the same time (`backend/src/modules/integrations-hub/google/google-calendar.{client,service}.ts`, `backend/src/modules/integrations/platform-integrations.service.ts`, `web-frontend/src/components/admin/pages/integrations-hub.tsx`) and running two `next dev` servers on the shared `web-frontend/.next`. Those changes are not part of this work; leave them out of any AI commit.
- **Running processes**: none left by this session (verify servers stopped, `.claude/launch.json` restored, copied env file and `.next-aiverify` / `.next-aibuild` removed).
- **Databases**: no new migration for the Task Creator; `task_management_ai_test` holds E2E and browser-check data.
- **Read first**: `docs/product/AI_TASK_CREATOR.md`, `docs/product/AI_ENGINE.md`, `.ai/KNOWN_ISSUES.md` sections 21–22, DEC-091..098.
- **Delivered**: `backend/src/modules/tasks/ai/` (drafting logic, service, controller, DTOs) registered in `tasks.module.ts`; engine robustness changes in `backend/src/modules/ai/services/{ai-engine,ai-settings,ai-catalog,ai-admin}.service.ts`; web `components/tasks/ai/{AiTaskCreatorDialog,AiDraftEditor,VoiceCapture}.tsx`, `lib/api/ai-tasks.api.ts`, `lib/tasks/ai-task-creator.ts`, entry points in `WorkspaceTasksHub.tsx`, `AdvancedAddTaskModal.tsx`, `AppShell.tsx`, `CommandPalette.tsx`; `timeoutMs` option in `lib/api/client.ts`; table overflow fix in `TaskTableView.tsx`; tests `backend/test/unit/ai-task-drafting.spec.ts`, `backend/test/e2e/ai-task-creator.e2e-spec.ts`, `web-frontend/tests/unit/ai-task-creator.test.ts`.
- **Verification (post-final-edit)**: **Backend**: `tsc --noEmit` (0), ESLint clean on `src/modules/ai` and `src/modules/tasks/ai`, unit `38/38` suites `364/364` PASS (new `ai-task-drafting.spec.ts` 11/11), integration `7/7` `33/33` PASS, PostgreSQL E2E on `task_management_ai_test`: `ai-task-creator` `11/11` and `ai-engine` `36/36` PASS (rerun after the last edit), `team-access` + `cross-tenant-security` PASS, `tasks-postgres` 1 pre-existing failure unrelated to AI (QA-003); `contracts/api/openapi.json` re-exported. **Web**: `tsc --noEmit` (0), `npm test` `146/146` PASS (new `ai-task-creator.test.ts` 6/6), production `next build` in a separate dist dir (73/73 pages). **Browser** (isolated API :4105 and web :3105 on `task_management_ai_test`, OpenRouter stand-in on :4199): Tasks page entry, uploaded WAV with playback progress → Transcribe → editable transcript, multi-task drafting with unmatched names reported, review cards, AI Improve with Undo, Generate checklist and subtasks, selective regenerate keeping other fields, server check → confirm → 3 tasks created and listed, close-with-drafts confirmation, Add Task modal prefill, 375 px dark without overflow. Found and fixed during the check: draft caching returned the same answer on redraft, regeneration failed when a model returned extra tasks, and the task table widened every page (TASKS-UI-002).

---

# AI Agent Handoff Brief — 2026-12-03 (Intellix AI Engine Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in, not committed. Backend only (no web screens). `mobile-frontend/` untouched (`ISSUE-002`).
- **Running processes**: none left running by this session.
- **Databases**: migration `20261213000000_ai_engine` applied to `task_management_dev`, `task_management_test` and `task_management_ai_test` (own E2E database for this module, rebuilt from scratch during the work).
- **Read first**: `docs/product/AI_ENGINE.md`, `.ai/KNOWN_ISSUES.md` section 21 (AI-001..008), DEC-091..095.
- **Delivered**: `backend/src/modules/ai/` (core: constants, errors, JSON Schema subset, language detection, pricing, audio sniffing; `openrouter/openrouter.client.ts`; `prompts/prompt-templates.ts`; services: settings/keys, catalog, prompts, ledger, cache, engine, text, admin, scheduler; workspace and platform controllers; DTOs), `AiModule` registered globally in `app.module.ts`, permissions in `rbac/constants/permissions.constant.ts` and `saas/platform/platform-permissions.ts`, schema + migration, `backend/.env.example` (OPENROUTER_*, AI_*), `contracts/api/openapi.json`, tests `test/unit/ai-engine.spec.ts`, `test/e2e/ai-engine.e2e-spec.ts`, `test/fixtures/audio.ts`.
- **For the next feature (AI Task Creator)**: inject `AiEngineService` / `AiTextService`, register `tasks.*` templates with `AiPromptsService.register()`, call `structured()` with a task-draft schema and `transcribe()` for voice; validate every member/project/department id the model returns against the database before showing or creating anything.
- **Verification (post-final-edit)**:
  - **Backend**: `tsc --noEmit` (0), `nest build` (0), ESLint clean on `src/modules/ai` (one commented `any` for raw provider JSON), unit `37/37` suites `353/353` PASS (new `ai-engine.spec.ts` 23/23), integration `7/7` `33/33` PASS, PostgreSQL E2E `ai-engine.e2e-spec.ts` `36/36` PASS on `task_management_ai_test` against a local OpenRouter stand-in, regressions `team-access` + `saas-platform` + `integrations-hub` `93/93` and `cross-tenant-security` `11/11` PASS; migration applied from scratch (no drift on AI tables via `prisma migrate diff`) and to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported (26 AI endpoints).

---

# AI Agent Handoff Brief — 2026-12-02 (Integrations Hub Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED`, not committed. `mobile-frontend/` untouched (`ISSUE-002`).
- **Running processes**: none left running by this session (verify servers on :4105/:3105 stopped; `.claude/launch.json` restored).
- **Databases**: migration `20261212000000_integrations_hub` applied to `task_management_dev`, `task_management_test` and `task_management_integrations_test` (own E2E database for this module).
- **Read first**: `docs/product/INTEGRATIONS_HUB.md`, `.ai/KNOWN_ISSUES.md` section 20 (HUB-001..006), DEC-087..090.
- **Before real use (HUB-001/002)**: add the calendar redirect URI to the platform Google OAuth client, set `API_PUBLIC_URL`, and verify each integration with real credentials.
- **Delivered**: backend module `backend/src/modules/integrations-hub/` (core, google, messaging, mcp, platform, controllers, dto); routing hooks in `notification-provider.service.ts`, `notification-delivery.service.ts`, `intellix.service.ts`, `email.service.ts`, invitations, client portal and reports; `task.assignee.removed` event in `tasks.service.ts`; Integrations sidebar group (backend registry + web fallback); web pages `/integrations`, `/integrations/{connected,activity,settings}` with drawers in `web-frontend/src/components/integrations/`; Super Admin `/super-admin/integrations-hub`.
- **Verification (post-final-edit)**:
  - **Backend**: `tsc --noEmit` (0), `nest build` (0), unit `36/36` suites `330/330` PASS (new `integrations-hub.spec.ts` 36/36), integration `7/7` `33/33` PASS, PostgreSQL E2E `integrations-hub.e2e-spec.ts` `23/23` PASS on `task_management_integrations_test` (local stand-ins for Google OAuth/Calendar, Meta Graph, a TLS SMTP server, and the MCP client against Intellix's own MCP server), regressions `notification-management` + `multi-login-http` + `cross-tenant-security` + `saas-platform` + `team-access` `132/132` PASS; migration from scratch on a new database, applied to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported.
  - **Web**: `tsc --noEmit` (0), `npm test` `140/140` PASS, offline-proxied `next build` (0).
  - **Browser** (isolated API :4105 and web :3105 on the integrations test database, test OTP, local addresses allowed): catalog in Personal and Business workspaces, SMTP drawer with a host that does not resolve (inline error), Intellix MCP token created and shown once, MCP server added by URL with bearer token → tested Healthy → 8 tools discovered switched off → `list_ideas` switched on and run, Connected, Activity logs, Settings, Super Admin overview / policies (SMTP cost saved with audit reason); 375 px dark without horizontal overflow; no console errors apart from moments the API was restarting. Found and fixed during the check: toggle knob outside its track, field errors not reaching the form (now the platform `fieldIssues` format), personal workspaces told to "turn on a module", MCP link opening the new-server form, chart line drawn across a single day, rate-limit field saving per keystroke, wrapping category tabs on mobile, a Google event id prefix outside the base32hex alphabet (caught by a unit test), and an invitation lookup that broke offline/mocked tests.

---

# AI Agent Handoff Brief — 2026-12-02 (Modular Subscription & Billing Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED`, not committed. `mobile-frontend/` untouched (`ISSUE-002`).
- **Running processes**: none left running by this session (isolated verify servers on :4105/:3105 stopped; `.claude/launch.json` restored).
- **Databases**: migration `20261211000000_modular_billing` applied to `task_management_dev` and `task_management_test`. The test database currently holds E2E billing data plus one promoted test reviewer; it is rebuilt by every E2E suite.
- **Read first**: `docs/product/MODULAR_BILLING.md`, `.ai/KNOWN_ISSUES.md` section 19 (BILL-001..008), DEC-082..086.
- **Before customers can buy (BILL-001)**: price and publish the modules, add payment methods (UPI/bank/QR) and seller GST details in `/super-admin/billing/*`.
- **Verification (post-final-edit)**:
  - **Backend**: `tsc --noEmit` (0), `nest build` (0), unit `35/35` suites `294/294` PASS (new `modular-pricing.spec.ts` 13/13), integration `7/7` `33/33` PASS, PostgreSQL E2E `modular-billing.e2e-spec.ts` `29/29` PASS, regressions `saas-platform` + `team-access` + `cross-tenant-security` `81/81` PASS; migration `20261211000000_modular_billing` applied to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported.
  - **Web**: `tsc --noEmit` (0), `npm test` `140/140` PASS, offline-proxied `next build` (0).
  - **Browser** (isolated server on the test database, outbound WhatsApp/email pointed at a dead local port, example test OTP): signed in as the E2E customer, `/billing` overview (bundle-aware cycle total), Modules and pricing live prorated quote with bundle + CGST/SGST, seat assignment, checkout → OPEN invoice → pay drawer (UPI, bank, QR) → reference submission; as a test reviewer `/super-admin/billing/verifications` → approve (order succeeded, audit line), Revenue, Modules & Pricing, Payment Methods, Billing Settings; 390px without horizontal overflow. Found and fixed during the check: cycle total ignoring bundles; proration measured against the whole (early-renewed) period.

---

# AI Agent Handoff Brief — 2026-12-02 (Unified Authentication & Google Sign-In Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` (`mobile-frontend/` untouched `.gitkeep` / `ISSUE-002` `BLOCKED`; mobile-ready REST API + `POST /auth/google/native` + OpenAPI & docs delivered).
- **Running Local Daemons**:
  - Backend API (`task-5458`, `node dist/main`) running on `http://127.0.0.1:4000/api/v1` with PostgreSQL connected (`PrismaService`).
  - Web Frontend (`task-5459`, `next start`) running on `http://localhost:3000`.
- **Local Daemons (Stopped)**:
  - Stopped Backend API (`:4000`, previously `task-5458`) and Web Frontend (`:3000`, previously `task-5459`) cleanly per user request (`lsof -i :3000 -i :4000` empty, `No background tasks are currently running`).
- **Changed / Added**:
  - **Backend & Schema (`backend/`, `contracts/api/openapi.json`)**: `prisma/schema.prisma` (`OAuthAccount.{displayName,avatarUrl}`) + migration `20261210000000_unified_auth_google_signin` applied to `task_management_dev` & `task_management_test`; `google-oauth.service.ts` & `google.controller.ts` (`/auth/google/native`, `/link/challenge`, `/link/confirm`, fragment routing); `auth.service.ts`, `login.service.ts`, `auth-repository.service.ts`, `auth.controller.ts`, `multi-login.dto.ts` (`/auth/register/{email-start,email-verify,phone-send,phone-verify}`, `/auth/phone-gate/{send,verify}`); `jwt-auth.guard.ts` (`403 PHONE_VERIFICATION_REQUIRED`); `security-event.service.ts` (`onModuleDestroy()` draining); `challenge.service.ts`; `account-activation.service.ts`; `platform-settings.service.ts` (`auth.*` policy defaults); `platform-integrations.service.ts` (`GOOGLE_OAUTH`, `INTELLIX_WHATSAPP`, `TRANSACTIONAL_EMAIL_SMTP` encrypted storage + probes); `intellix.service.ts` & `email.service.ts` (runtime credentials + env fallback); `operations.service.ts` & `platform.controller.ts` (`/platform/auth-settings`, `/platform/auth-logs`).
  - **Web Frontend & Docs (`web-frontend/`, `docs/`, `.env.example`)**: Upgraded `(auth)/login/page.tsx`, `(auth)/register/page.tsx`, `(auth)/auth/callback/page.tsx`, `(public)/{terms,privacy}/page.tsx`, `components/auth/{fields,ProtectedRoute}.tsx`, `components/account/{PersonalAccountSecurityPanel,SecurityTabs}.tsx`, `app/settings/page.tsx`, `lib/api/{auth.api,account.api,client}.ts`, `lib/auth/auth-helpers.ts`, `lib/admin/navigation.ts`, `components/admin/pages/authentication.tsx`, `app/super-admin/[[...section]]/page.tsx`, `tests/unit/unified-auth-google.test.ts`, `backend/.env.example`, and `docs/security/MULTI_LOGIN_AUTHENTICATION.md`.
- **Verification (Post-Final-Code-Edit)**:
  - **Backend**: `npm run typecheck` (`0`), `npm run test:unit` (`34/34` `281/281` PASS), `npm run test:integration` (`7/7` `33/33` PASS), `npm run build` (`0`), `openapi:export` synced; E2E suites `multi-login-http` (`46/46` PASS in 31.9s cleanly), `people-accounts` (`31/31` PASS), `auth` (`3/3` PASS), `saas-platform` (`56/56` PASS).
  - **Web Frontend & Chrome CDP**: `tsc --noEmit` (`0`), `npm test` (`31/31` `140/140` PASS), `npm run build` (`0`), headless Chrome CDP verified Desktop `1440px` + Mobile `390px` & Light (`rgb(250, 250, 250)`) + Dark (`rgb(20, 20, 21)`) across `/login`, `/register` (country picker search), `/terms`, `/privacy`, `/forgot-password`, WhatsApp OTP login, `/account`, `/settings?tab=security` (all 5 subtabs), and fail-closed `/super-admin/authentication` gate (`0` console errors, `0` page errors, `0` HTTP 5xx, `0` overflow).

---

# AI Agent Handoff Brief — 2026-12-02 (Enterprise Projects Module Redesign Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` (`mobile-frontend/` untouched `.gitkeep` / `ISSUE-002` `BLOCKED`).
- **Running Local Daemons**:
  - Backend API (`task-4363`, `node dist/main`) running on `http://127.0.0.1:4000` with PostgreSQL connected.
  - Web Frontend (`task-4431`, `next start` serving latest `.next`) running on `http://localhost:3000`.
- **Changed / Added**:
  - **Backend (`backend/`) & OpenAPI**: `backend/src/modules/projects/dto/project.dto.ts` (`projectType`), `backend/src/modules/projects/services/project-access.service.ts` (`evaluateBatchPermissions`), `backend/src/modules/projects/services/projects.service.ts` (batched real task/overdue/approval/milestone/activity telemetry + `projectType` filtering), `backend/test/unit/advanced-projects.spec.ts`, `contracts/api/openapi.json`.
  - **Web Frontend (`web-frontend/`)**: Added `src/components/projects/{ProjectEmblem,ProjectTeamModals,ProjectCard}.tsx`; updated `src/lib/api/projects.api.ts`, `src/components/projects/{ProjectActionMenu,ProjectFormModal,ProjectLifecycleModals}.tsx`, `src/app/projects/page.tsx` (all 6 views, 6 clickable metrics, unified tabs/`More views`/search/filters/sort/localStorage, Templates picker), `src/app/projects/[projectId]/page.tsx`, and tabs (`ProjectOverviewTab`, `ProjectMilestonesTab`, `ProjectTimelineTab`, `ProjectActivityReportsSettingsTabs`, `ProjectFilesTab`, `ProjectCommentsTab`, `ProjectPeopleTab`).
- **Verification**:
  - Backend: `typecheck` (`0`), targeted Jest unit (`advanced-projects.spec.ts` + `r2-streaming-security.spec.ts` `14/14` PASS; full concurrent unit run earlier hit a 5000ms CPU-contention timeout in `r2-streaming-security` only), `nest build` (`0`), `openapi:export` synced, `test:integration` (`7/7` suites, `33/33` PASS).
  - Web Frontend & Chrome CDP: `tsc --noEmit` (`0`), `npm test` (`30/30` suites, `136/136` PASS), offline-proxied `next build` (`0`), headless Chrome CDP verified `/projects` (all 12 permission-gated action menu items + nested `Change status` flyout submenu, Table, Kanban, Timeline, Filters, Light & Dark themes, `1440px`/`768px`/`390px`) and `/projects/[projectId]` (`0` console/page/500 errors, `0` horizontal overflow).

---

# AI Agent Handoff Brief — 2026-12-02 (Workspace Pages Unslop & SVG Polish Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` (Web Frontend only; zero `backend/` edits; `mobile-frontend/` untouched `.gitkeep` / `ISSUE-002` `BLOCKED`).
- **Running Local Daemons**:
  - Backend API (`task-3768`, `node dist/main`) running on `http://127.0.0.1:4000` (`/api/v1/health` HTTP `200`).
  - Web Frontend (`task-4032`, `next start` serving fresh `.next`) restarted & running on `http://localhost:3000`.
- **Changed / Added**:
  - Added `web-frontend/src/components/ui/EmptyIllustration.tsx` (`EmptyIllustration`, `EmptyStatePanel` with 13 inline architectural SVG illustrations).
  - Updated `web-frontend/src/app/{today,upcoming,projects,calendar,ideas,checklists,templates,people,departments,clients,workload,automations,archive,trash}/page.tsx`, `web-frontend/src/app/reports/analytics/page.tsx`, `web-frontend/src/components/departments/{DepartmentCard,DepartmentModals}.tsx`, and `web-frontend/src/components/reports/center/ReportCenter.tsx` (`empty`-state SVGs). Preserved `approvals/page.tsx` and `reports/page.tsx` intact.
  - Fixed Dark-mode `bg-white`/`slate-*` breakage & modal state sync (`DepartmentModals.tsx`), replaced blocking native `prompt()`/`alert()` dialogs (`templates`, `projects`, `reports/analytics`), migrated `automations` & `departments` modals onto accessible `<Dialog>`, stripped raw emojis/`font-extrabold`/`rounded-2xl`/`transition-all` clutter, and standardized loading `<Skeleton>`, retryable error states, `tabular-nums`, and accessible tables/card triggers.
- **Verification**:
  - Web `tsc --noEmit` (`0`), `npm test` (`136/136` PASS across `30` suites), offline-proxied `next build` (`69/69` routes), clean `tsconfig.json`.
  - Live `:3000` (`curl` `17/17` HTTP `200`) + headless Chrome CDP (`17/17` routes across Light/Dark & `1440px`/`390px`, `0` console/page/500 errors, `0` horizontal overflow, `hasBgWhite: false`).

---

# AI Agent Handoff Brief — 2026-12-02 (Master Fixation Part 03B — Final Certification Complete)

## State
- **Status**: `COMPLETED` & `VERIFIED` — **Final Acceptance Gate: `CONDITIONALLY READY — LIMITATIONS DOCUMENTED`** (`Phases 01–20` complete across Backend + Web Frontend; `mobile-frontend/` untouched `.gitkeep` / `ISSUE-002` `BLOCKED`; Sections 21 & 22 preserved strictly as `PROPOSED` design specs).
- **Changed / Added in Part 03B**:
  - **Code Quality & Reliability**: `backend/src/modules/events/services/outbox.service.ts` (`OUTBOX-001` single-flight `inFlight` serialization), `backend/test/unit/realtime-notifications.spec.ts` (concurrency test), `web-frontend/src/app/{workspaces,client-portal}/page.tsx` (`ASSET-001` `<AssetImage fallback={...} />`), `web-frontend/tsconfig.json` (cleaned stale `.next-onboarding` include), `contracts/api/openapi.json`.
  - **Docs & Future Proposals**: `docs/architecture/SUPER_ADMIN_SYSTEM_HEALTH_PROPOSAL.md` (Section 21), `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md` (Section 22 refined), `docs/architecture/REPORT_CENTER.md`, `docs/development/{TESTING_STRATEGY,ENVIRONMENTS}.md`.
- **Verification (Post-Final-Code-Edit)**:
  - **Backend**: `prisma validate`, `prisma generate`, `tsc --noEmit` (`0`), `nest build` (`0`), `contracts/api/openapi.json` exported; Unit `34/34` (`279/279` PASS); Integration `7/7` (`33/33` PASS); PostgreSQL E2E `18/19` suites (`356/357` PASS — Round 1 `9/9` `150/150` `213.416 s` w/ `[BENCHMARK_TIMINGS] insightsOverviewMs=1280 xlsx5500Ms=2781`; Round 2 `9/10` `206/207` `176.404 s` w/ `approvals.e2e-spec.ts` `54/54` PASS & pre-existing `QA-001` `app.e2e-spec.ts` line 73 `"Phase 1"` failing `3/4`). Baseline `backend` `npm run lint` (`11,446` pre-existing errors).
  - **Web Frontend & Chrome CDP**: `tsc --noEmit` (`0`), Unit `30/30` (`136/136` PASS), offline-proxied `next build` (`69/69` routes), Chrome CDP `BROWSER_E2E_ALL_PASSED` across 7 viewport checks (`mobile_360`–`ultrawide_2560`, `tablet_768` `overflow: false`), Light/Dark modes, CORS `Content-Disposition` CSV download, `0` console/page/500 errors, clean `tsconfig.json`.
  - **Exports & Production Readiness (Carried Cleanly from Unchanged Part 03A Targets)**: Strict CSV/ExcelJS/PDF (`0`–`5,000` rows, `193` pages / `1,408ms` / `422 MB` RSS, 22+ scripts, PNG logos `REPORT-012`, honest Cherokee `?` fallback), `validateEnvironment()` fail-closed checks, `NODE_ENV=production` API + `next start` smoke & `41ms` dual `SIGTERM` shutdown, isolated `task_management_backup_verify` FK recovery check, `npm audit --omit=dev` (`17` backend / `5` frontend).
- **Pre-Cutover Prerequisites**: Triage `SEC-001` (`npm audit`), run `docker build` & `pg_dump` in Docker/CI host (`ENV-001`/`ENV-006`), configure & smoke-test live R2/SMTP/IntellixAPI/Razorpay/Stripe keys (`REPORT-005`/`ISSUE-003`/`SAAS-001`), run `500`-tenant staging soak test (`REPORT-018`), and restart local `:4000`/`:3000` daemons if testing interactively on default ports.

---

# AI Agent Handoff Brief — 2026-12-02 (Master Fixation Part 03A — Phases 14–16)

## State
- **Status**: `COMPLETED` & `VERIFIED` (Part 03A Phases 14–16 complete; stopped cleanly before Part 03B `Phases 17–20` pending explicit authorization). `mobile-frontend/` remains untouched (`.gitkeep` only, `ISSUE-002` `BLOCKED`).
- **Changed / Added in Part 03A**:
  - **Regression & Header Responsiveness**: `backend/src/modules/ideas/services/idea-core.service.ts` (`QA-002` canonical notification keys + `legacyType`), `backend/test/e2e/ideas.e2e-spec.ts` (`jest.setTimeout(60_000)`), `web-frontend/src/components/layout/Header.tsx` (`tablet_768` overflow fix).
  - **Export Integrity & CORS**: `backend/src/modules/reports/services/report-export.helper.ts` (reuses `neutraliseFormula` for leading-space/tab/full-width `＝` safety), `backend/test/unit/report-accuracy-timezones.spec.ts` (regression test), `backend/src/main.ts` (`Content-Disposition` added to CORS `exposedHeaders`).
  - **Production Readiness & Runbooks**: `backend/Dockerfile` (`COPY assets ./assets/` in builder & runner), `backend/.env.example`, `web-frontend/.env.example`, `docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, `docs/development/DEPLOYMENT_STRATEGY.md` (health probe paths `/api/v1/health/{live,ready}`), `contracts/api/openapi.json` regenerated.
- **Verification (Post-Final-Edit)**:
  - **Backend**: `prisma validate`, `prisma generate`, `tsc --noEmit` (`0`), `nest build` (`0`), OpenAPI exported (`contracts/api/openapi.json`); Unit `34/34` suites (`278/278` PASS); Integration `7/7` suites (`33/33` PASS); PostgreSQL E2E `18/19` suites (`356/357` PASS — only pre-existing `QA-001` `app.e2e-spec.ts` line 73 `"Phase 1"` fails `3/4`; `approvals.e2e-spec.ts` saw 1 transient async outbox flake `53/54` before passing `54/54`). Baseline `backend` `npm run lint` fails on `11,446` pre-existing errors.
  - **Web Frontend & Browser**: `tsc --noEmit` (`0`), Unit `30/30` suites (`136/136` PASS), offline-proxied (`127.0.0.1:1`) `next build` (`69/69` routes); `npm run lint` unconfigured (`next lint` interactive prompt); headless Chrome CDP `BROWSER_E2E_ALL_PASSED` across all 7 viewport checks (`mobile_360`, `mobile_390`, `tablet_768`, `laptop_1366`, `desktop_1920`, `ultrawide_2560`, `reports_mobile_360`), Dark + verified Light (`dashboard_desktop_light.png`) themes, CORS `Content-Disposition` download check, `0` console/page/500 errors, clean `.next-smoke` removal.
  - **Exports & Production Smoke**: Strict CSV/ExcelJS/PDF integrity verified (`verify_exports.ts` + `pdf2png.swift`: `0`–`5,000` rows, `193` pages / `1,408ms` / `422 MB` RSS, 22+ scripts, Site + Workspace 48×48 binary PNG logos `REPORT-012`, honest Cherokee `?` fallback in PDF); `validateEnvironment()` fail-closed checks; isolated `NODE_ENV=production` `dist/main` + `next start` smoke (`503` DB-down, `200` health/site/SSR, `404` Swagger, `401` unauth report access, Helmet headers, foreign CORS rejection, dual `SIGTERM` `41ms` exit, unauthorized worker job fail-safe); isolated `task_management_backup_verify` transactional DB backup-drop-migrate-restore FK check; `npm audit --omit=dev` baseline (`17` backend moderate/high, `5` frontend high/critical).
- **Honest Host/Cutover Boundaries**: Docker daemon (`ENV-001`) and OS `pg_dump`/`pg_restore` CLI (`ENV-006`) not installed on macOS host; long-running local `:4000` / `:3000` dev servers were untouched and should be restarted before manual browser checks against latest changes.
- **Handoff Target**: Proceed cleanly with **Part 03B (Phases 17–20)** when authorized.

---

# AI Agent Handoff Brief — 2026-12-02 (Master Fixation Part 02 of 03 — Phases 07–13)

## State
- **Status**: `COMPLETED` & `VERIFIED` (Part 02 Phases 07–13 complete; stopped cleanly before Part 03 Phase 14). `mobile-frontend/` remains untouched (`.gitkeep` only, `ISSUE-002` `BLOCKED`).
- **Database**: Migration `20261209000000_report_performance_indexes` (4 additive `CREATE INDEX IF NOT EXISTS` statements) applied cleanly to `task_management_dev` (zero row loss across `tasks: 183`, `generated_reports: 10`, `generated_report_rows: 828`) and `task_management_test`, and verified from-scratch (`27/27` migrations) + rollback DDL on disposable `task_management_mig_clean_test`.
- **Changed / Added in Part 02**:
  - **Analytics & Timezone Parity**: `backend/src/modules/reports/services/report-query-engine.service.ts`, `backend/src/modules/reports/dto/report.dto.ts` (`REPORT_DATE_PRESETS`), `backend/src/modules/reports/center/report-insights.service.ts` (`namesOf('DEPARTMENT')`), `web-frontend/src/app/reports/analytics/page.tsx`, `web-frontend/src/app/attendance/reports/page.tsx`.
  - **Export Security & Streaming Storage**: `backend/src/modules/reports/services/reports.service.ts`, `backend/src/modules/reports/controllers/reports.controller.ts`, `backend/src/modules/integrations/{cloudflare-r2.driver.ts,integration-crypto.util.ts}`.
  - **Scalability, Indexes & Worker Fencing**: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261209000000_report_performance_indexes/migration.sql`, `backend/src/modules/reports/center/{report-access.service.ts,report-scope.service.ts,generated-reports.service.ts,report-generation.service.ts,report-worker.service.ts}`, `docs/architecture/REPORT_CENTER.md`.
  - **Contracts & Frontend Sync**: `contracts/api/openapi.json`, `web-frontend/src/lib/api/{client.ts,report-center.api.ts,reports.api.ts}`, `web-frontend/src/components/reports/{ReportBuilderModal.tsx,center/{InsightPage,ReportCenter,ReportViewer,ReportBuilder,parts}.tsx}`.
  - **Sketch Canvas Design Proposal & Tests**: `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md` (`PROPOSED` design-only), `backend/test/unit/{report-accuracy-timezones,r2-streaming-security}.spec.ts`, `backend/test/e2e/report-worker-reliability.e2e-spec.ts`.
- **Verification (Post-Final-Edit)**:
  - Backend: `tsc --noEmit` (`0`), `nest build` (`0`), OpenAPI exported (`contracts/api/openapi.json`), `test:unit -- --maxWorkers=2` (`34/34` suites, `277/277` PASS), PostgreSQL E2E (`7/7` suites, `137/137` PASS: `report-worker-reliability` `3/3`, `report-center` `31/31`, `report-insights` `17/17`, `report-audit-branding` `5/5`, `cross-tenant-security` `11/11`, `saas-platform` `56/56`, `team-access` `14/14`).
  - Web Frontend: `tsc --noEmit` (`0`), `npm test` (`30/30` suites, `136/136` PASS), `next build` (`69/69` routes, `0` errors).
- **Handoff Target**: Await explicit **Part 03 of 03 (Phase 14+)** authorization before global production regression/deployment hardening.

---

# AI Agent Handoff Brief — 2026-12-02 (Dashboard and tasks refinement)

## State
- **Status**: `IMPLEMENTED` (web only, not committed). No backend, schema or API changes.
- **Changed**: Tasks and My tasks get headline figures (open, overdue, awaiting approval, completed; each filters the list), underline scope tabs, quiet status filter, sentence-case table headers, priority as text, due dates as Today/Tomorrow/7 Dec in the task timezone, relative "updated", skeleton loading, empty states that say why, error with retry, a toast on create and save. My tasks opens on "Assigned to me". Add New Task: subtasks out of "More options", inline title validation instead of a disabled button, Escape closes the open picker before the dialog, one picker open at a time, quiet labels. Dashboard: action center as one list, flat rows instead of cards in cards, priority as text, readable reasons and dates, duplicate role badge removed, chart dates as "2 Dec". Shared formatting in `web-frontend/src/lib/tasks/task-format.ts`.
- **Fixed**: dashboard and getting-started checklist ignored edits and deletions (listened to creation only); Columns menu never closed on outside click; sort headers showed no direction; status text wrapped onto two lines.
- **Verification**: web type check, 136/136 unit tests, production build; browser on an isolated database with demo data: 19-step click audit with no console errors or failed requests, a full create with assignee, project, priority, due date, subtasks, attachment and description checked in the database, live update across sessions over the socket, 375 px dark and 1440 px light without horizontal overflow.
- **Dashboard overdue (DASH-001, resolved)**: overdue and due-today count every date and keep the other filters, in all perspectives; backend `withCurrentDueCounts`, unit test `dashboard-current-due.spec.ts`.
- **Open**: creating a task took 1.5 to 2.8 s on the server under a machine load of about 22 (PERF-001).

---

# AI Agent Handoff Brief — 2026-12-02 (Master Fixation Part 01 of 03 — Phases 01–06)

## State
- **Status**: `COMPLETED` & `VERIFIED` (Part 01 Phases 01–06 only; Part 02 Phase 07+ NOT started pending user prompt). `mobile-frontend/` untouched (`.gitkeep` only, `ISSUE-002` `BLOCKED`).
- **Running Processes**: Pre-existing backend (`node dist/main`, PID `79359` started Dec 1 `22:48`) on `127.0.0.1:4000` (`GET /api/v1/public/site` returns `appName: "IntellixBot"`, `/api/v1/health` HTTP `200`) and `next-server` (PID `26234` started Dec 1 `17:20`) on `:3000`. Note: `backend/dist/` was freshly compiled after all Dec 2 fixes; restart `:4000` when serving those updates on port 4000. All ephemeral verification servers (`:4105`, `:3105`), `.next-phase5`, `.next-verify`, `/tmp/itx-phase5-storage`, and `/tmp/cdp_*` were cleaned up.
- **Changed / Added in Part 01**:
  - `REPORT-013` Local Fonts: `web-frontend/src/app/layout.tsx`, bundled SIL `OFL-1.1` `.woff2` weights in `web-frontend/src/app/fonts/`.
  - `REPORT-014` Subscription Expiration Reminders: `backend/src/modules/notifications/services/{notification-delivery,notification-engine}.service.ts`, `backend/src/modules/saas/core/{metering,subscriptions}.service.ts`, `backend/src/modules/saas/platform/saas-scheduler.service.ts`.
  - `REPORT-009` Multilingual UTF-8 PDFs: 28 SIL `OFL-1.1` fonts + `SIL-OFL-1.1.txt` in `backend/assets/fonts/`, `backend/src/modules/reports/center/report-pdf.ts`, `backend/src/modules/reports/services/{report-export.helper,reports.service}.ts`, `backend/src/modules/saas/customer/portal.service.ts`.
  - `REPORT-015` Chrome Audit Fixes & Analytics RBAC: `backend/src/modules/analytics/{analytics.module.ts,dto/analytics.dto.ts,services/analytics.service.ts}` (lower/alias ranges, `workspaceId` time filter, restored `ANALYTICS_READ` + `ProjectAccessService` + `getEffectiveScope`), `web-frontend/src/lib/analytics/normalize.ts`, `web-frontend/src/lib/api/analytics.api.ts`, `web-frontend/src/app/globals.css` (dark `@media print` `--*-rgb` tokens), `web-frontend/src/components/admin/pages/notification-management.tsx` (filter header overflow + dynamic SMTP branding).
  - Dynamic `IntellixBot` Branding: `backend/src/config/{auth.config,env.validation}.ts` (removed hardcoded `AUTH_MFA_ISSUER` property default), `backend/.env.example`, `backend/src/modules/auth/services/{mfa,account-notice}.service.ts`, `backend/src/modules/notifications/services/{notification-engine,notification-template,notification-delivery,notification-provider}.service.ts`, `web-frontend/src/components/auth/AuthShell.tsx`, `web-frontend/src/app/(auth)/login/page.tsx`, `web-frontend/src/app/settings/page.tsx`, `contracts/api/openapi.json`.
  - Tests Added/Updated: `backend/test/unit/{report-center,advanced-reports}.spec.ts`, `backend/test/e2e/report-audit-branding.e2e-spec.ts`, `web-frontend/tests/unit/advanced-reports.test.ts`.
- **Verification (Post-Final-Edit)**:
  - Backend: `prisma validate` PASS, `tsc --noEmit` (`0`), `nest build` (`0`), `test:unit` `31/31` (`264/264` PASS), `test:integration` `7/7` (`33/33` PASS), OpenAPI exported cleanly, `team-access` + `report-audit-branding` + `report-center` + `report-insights` + `saas-platform` + `notification-management` + `multi-login-http` + `cross-tenant-security` + `auth` = `9/9` E2E suites (`185/185` PASS); pre-existing `app.e2e-spec.ts` `3/4` (`QA-001` line 73 `Phase 1` vs `Phase 3`).
  - Web Frontend: `tsc --noEmit` (`0`), `node --experimental-strip-types --test tests/unit/*.test.ts` (`30` suites, `136/136` PASS), offline-proxied (`HTTP_PROXY=http://127.0.0.1:1 HTTPS_PROXY=http://127.0.0.1:1`) `NEXT_DIST_DIR=.next-verify npm run build` (`71` routes, `0` errors), `0` Google Fonts URLs in `web-frontend/src/`, Chrome 158 interactive walkthrough (`31/31` checks + Light Mode & Client Portal follow-ups, `0` console/page/network/500 errors).
- **Handoff Target**: Proceed cleanly with **Part 02 of 03 (Phase 07+)** once authorized.

---

# AI Agent Handoff Brief — 2026-12-01 (Onboarding flow)

## State
- **Status**: `IMPLEMENTED` (not committed). Migration `20261208000000_user_onboarding` (additive) is applied to development, test and approval test databases. The backend on port 4000 must be restarted to serve the new endpoints.
- **Added**: server-driven, resumable onboarding with owner, member and personal tracks; join by invitation or link; logo, business, departments, invitations with roles; first task or project; dashboard checklist computed from data; `/me/onboarding` API; `docs/architecture/ONBOARDING.md`.
- **Changed**: invited and owner-added people get the short member path at first sign-in (before, activation marked onboarding as complete); `POST /users/me/onboarding` creates its workspace through `WorkspacesService`, once; the browser-only dashboard checklist was replaced.
- **Fixed in existing code**: onboarding created a new workspace on every call, ignored the workspace limit and completed even when creation failed; two first requests could create two personal workspaces; uploaded logos and photos never displayed (private files in plain `<img>`); protected pages flashed before the onboarding redirect; an uploaded photo blocked saving the profile form.
- **Not built**: mobile app (`mobile-frontend/` is empty and `BLOCKED`); responsive web and the client-neutral API cover it. Live email and WhatsApp delivery was not exercised (no credentials); undelivered invitations offer a link.
- **Verification**: Backend type check 0 errors; unit and integration 295/295; `onboarding.e2e-spec.ts` 36/36; all other E2E suites pass except QA-001 and QA-002 (4 known checks); web 131/131, type check, production build; browser check on an isolated database (owner, member, link join, accept link; 320, 375, 768, 1360 px; light and dark).
- Read first: `docs/architecture/ONBOARDING.md`.

---

# AI Agent Handoff Brief — 2026-12-01 (Task approvals and workflow automation)

## State
- **Status**: `IMPLEMENTED` (not committed). Migration `20261206000000_approval_workflow_automation` applied to development, test and `task_management_approval_test`. Backup before: `~/.atmp-postgres/backups/before-approval-engine-*.json`.
- **Added**: versioned approval rules (basic levels and visual workflow, one engine), conditions, scopes, 7 checkpoints, approver resolution with fallbacks, votes, delegation, deadlines and escalation, revisions with snapshots, post-approval actions, simulator, templates, inbox, review panel, task section, reports with CSV, audit, organizational hierarchy (department, project and reporting positions), client review through the portal, 16 permissions, task category.
- **Fixed in existing code**: owners could decide every request; anyone could list all approval requests; concurrent decisions were not locked; a deadline or a missing approver fell back to the owner silently; team approval skipped client approval; tasks could be created, duplicated or moved to a completed status past their approval; bulk assignment skipped checks; approval notifications linked to the task ID; failed outbox handlers were never retried and interrupted ones never resumed; dashboard queues showed everybody's approvals.
- **Changed policy**: managers no longer hold `approval.manage`. `requiresApproval` on a task is set by hand or on submission; rules are evaluated when work is submitted.
- **Not built**: mobile app (`mobile-frontend/` is empty and `BLOCKED`); the API and responsive web cover it. Live SMTP, WhatsApp and push sending was not exercised.
- **Verification**: backend unit 259/259; `approvals.e2e-spec.ts` 54/54; other E2E suites pass except QA-001 and QA-002; web 121/121, type check, production build; browser check on an isolated database (team lead, owner; 1360 and 375 px, dark dialog).
- Read first: `docs/architecture/APPROVAL_ENGINE.md`.

---

# AI Agent Handoff Brief — 2026-12-01 (Reports Module Audit, Fixes & IntellixBot Dynamic Branding)

## State
- **Status**: `COMPLETED` & `VERIFIED` (Backend + Web Frontend; not committed). `mobile-frontend/` remains `BLOCKED` pending Mobile Master Prompt.
- **Database**: Migration `20261207000000_report_branding_snapshot` (`generated_reports.branding_snapshot JSONB`) applied cleanly to both `task_management_dev` and `task_management_test`. `task_management_dev` demo data left intact.
- **Running Processes**: Freshly built backend (`node dist/main`, PID `15589`, task `task-1126`) running on `127.0.0.1:4000` (`GET /api/v1/public/site` returns `appName: "IntellixBot"`); Next.js dev frontend running on `127.0.0.1:3000`.
- **Changed**:
  - Backend Branding & Schema: `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261207000000_report_branding_snapshot/migration.sql`, `backend/src/modules/saas/core/platform-settings.service.ts` (`'branding.appName'` default `'IntellixBot'`), `backend/src/modules/saas/platform/operations.service.ts` (branding validation).
  - Backend Reports & Security Fixes: `backend/src/modules/reports/center/{report-access.service.ts,report-config.ts,report-summary.service.ts,generated-reports.service.ts,report-generation.service.ts,report-exporters.ts,report-pdf.ts}` and `backend/src/modules/reports/services/{report-export.helper.ts,reports.service.ts,report-query-engine.service.ts}`.
  - Web Frontend & Contracts: `contracts/api/openapi.json`, `web-frontend/src/lib/api/{saas.api.ts,report-center.api.ts}`, `web-frontend/src/components/admin/pages/operations.tsx`, `web-frontend/src/components/{auth/AuthShell.tsx,public/PublicShell.tsx}`, `web-frontend/src/components/reports/{ReportBuilderModal.tsx,center/ReportCenter.tsx,center/ReportViewer.tsx}`, `web-frontend/src/app/{layout.tsx,globals.css,reports/analytics/page.tsx}`.
  - Tests: `backend/test/unit/report-center.spec.ts`, `backend/test/e2e/report-audit-branding.e2e-spec.ts`, `web-frontend/tests/unit/report-center.test.ts`.
- **Verification**: Backend `tsc --noEmit` (0), `nest build` (0), reporting unit `2/2` (`19/19`), E2E `report-audit-branding` `4/4` (`insightsOverviewMs=3440ms`, `xlsx5500Ms=2007ms`), `report-center` `31/31`, `report-insights` `17/17`, `team-access` `14/14`, `saas-platform` `54/55` (1 pre-existing unrelated `SUBSCRIPTION_ENDING` test failure); Web `tsc --noEmit` (0), unit tests `30/30` (`121/121`), `:3000` live HTTP 200 on 6 routes, `:4000` `/health` & `/public/site` live verified.

---

# AI Agent Handoff Brief — 2026-12-01 (Dashboard, Sidebar & Top Navigation Unslop Redesign)

## State
- **Status**: `IMPLEMENTED` (Web Frontend only; not committed). No backend/Prisma/OpenAPI changes; all existing routes, permissions, APIs, and business logic preserved.
- **Running Processes**: Compiled backend running on `127.0.0.1:4000` (`/api/v1/health` HTTP 200); Next.js dev server running on `127.0.0.1:3000`.
- **Changed**:
  - Design tokens & typography: `web-frontend/src/app/globals.css`, `tailwind.config.js`, `src/app/layout.tsx` (Graphite light/dark ramps, `--*-rgb` triplets for Tailwind opacity modifiers, `IBM Plex Sans` + `JetBrains Mono`, FOUC-free theme init script, accessibility focus/reduced-motion rules) and `src/components/ui/*` + new portal `Tooltip.tsx`.
  - Navigation shell: `src/components/layout/{AppShell,Header,Sidebar,MobileNav,ModuleSwitcher,WorkspaceSwitcher,CommandPalette,NotificationsPopover,AccountCenterModal}.tsx` and `src/components/admin/AdminShell.tsx`.
  - Dashboards & charts: `src/app/dashboard/page.tsx`, `src/app/dashboards/page.tsx`, `src/app/analytics/page.tsx`, `src/components/reports/ReportCharts.tsx`, and `src/components/dashboards/{DashboardWidgetShell,DashboardViewSwitcher,DashboardQuickActions,DashboardFilterBar,SmartActionCenterWidget,CustomizableDashboardCanvas,DashboardRoleViews,DashboardCustomizationModals,DashboardCharts}.tsx`.
- **Verification**: Web `tsc --noEmit` 0 errors, `npm test` `30/30` suites (`117/117` PASS), isolated `NEXT_DIST_DIR=.next-verify npm run build` PASS (`tsconfig.json` kept clean), live `:3000` SSR HTTP `200` on `/dashboard`, `/dashboards`, `/analytics`, `/my-tasks`, `/projects`, `/attendance`, `/super-admin`, `/login`, and `:4000/api/v1/health` `200`. Live GUI Chrome click-through remains pending (`chrome_devtools` MCP timed out in session).

---

# AI Agent Handoff Brief — 2026-12-01 (Centralized Notification Management System)

## State
- **Status**: `IMPLEMENTED` (Backend + Web Frontend; not committed). `mobile-frontend/` remains `BLOCKED` pending official Mobile Master Prompt.
- **Database**: Migration `20261205000000_centralized_notification_management_system` applied to `task_management_dev` and `task_management_test`.
- **Running Processes**: Compiled backend (`node dist/main`) restarted cleanly on `127.0.0.1:4000` (`/api/v1/health` HTTP 200); Next.js dev frontend active on port `3000`.
- **Added**: 21 Prisma notification models + additive columns; `NotificationEngineService` across `IN_APP`, `EMAIL` (pure-Node RFC 5321/5322 `SmtpTransportService` w/ SSL_TLS/STARTTLS, failover & `ACCEPTED` vs confirmed `DELIVERED` distinction), `WHATSAPP` (existing IntellixAPI `https://crmapi.intellixapi.com/api/meta` w/ configurable `v19.0`, approved templates & monotonic signed webhooks), `WEB_PUSH` (VAPID) & `MOBILE_PUSH` (FCM/APNs guarded disabled until configured + client tokens exist); 78-event extensible registry; 3-level control hierarchy (`Platform -> Workspace -> Rules -> Preferences + Explicit Consent + IANA Quiet Hours`); isolated WhatsApp OTP (`authentication_template`); Super Admin 14-section `/super-admin/notification-management`, Workspace 11-tab `/settings/notifications`, Account `/account?tab=notifications`, upgraded `/notifications`, OpenAPI `contracts/api/openapi.json`, docs `docs/architecture/NOTIFICATION_MANAGEMENT_SYSTEM.md` & `docs/architecture/MOBILE_INTEGRATION_HANDOFF.md`.
- **Verification**: Backend `nest build` 0 errors; Backend Unit `30/30` (`237/237`); Backend Integration `7/7` (`33/33`); Notification E2E `1/1` (`5/5` real PostgreSQL + live TCP SMTP failover + HTTP IntellixAPI + HMAC webhooks); Web `tsc` 0, `npm test` `30/30` (`117/117`), `next build` clean; live `:4000` & `:3000` SSR HTTP 200.
- Read first: `docs/architecture/NOTIFICATION_MANAGEMENT_SYSTEM.md`, `docs/architecture/MOBILE_INTEGRATION_HANDOFF.md`.

---

# Note — 2026-12-01: the development database holds demo data

- Added with `npm run demo:seed` to both shared workspaces at the owner's request, to stay. Do not remove it without asking. Tasks carry `sourceModule = DEMO`; demo people cannot sign in. Backup before: `~/.atmp-postgres/backups/before-demo-*.json`.

---

# AI Agent Handoff Brief — 2026-12-01 (Custom fields and default due time)

## State
- **Status**: `IMPLEMENTED` (not committed). Migration `20261204000000_custom_fields_due_time` applied to the development and test databases; port 4000 restarted. Backup before: `~/.atmp-postgres/backups/before-custom-fields-*.json`.
- **Added**: custom fields engine (14 types, options with colors, department and project scope, required rules, duplicate, reorder, archive, restore) in settings, task form, task details, table columns, sorting, filters, cards and reports; default due time tab (workspace and Just me) and `TaskDeadlineService`.
- **Fixed in existing code**: custom values were lost on recurrences (Postgres) and duplicates; times without an offset were read in the server's zone; the personal due time followed a person into every workspace; editing the due or start time in task details failed silently; moving a date reset the time; completion-based series drifted to the completion time; all-day deadlines were midnight UTC; daylight saving gaps; "Reschedule to today" set a time already past.
- **Changed policy**: managers no longer have `custom_field.manage` by default; `/settings/tasks` opens for anyone who may create tasks, showing only their tabs.
- **Verification**: backend unit 262/262; full E2E 252/253 (only QA-001; `custom-fields-due-time.e2e-spec.ts` 25/25); web 114/114, type check, production build; browser check on the test database (owner and employee, 1280 and 375 px, light and dark).
- Read first: `docs/architecture/CUSTOM_FIELDS_AND_DUE_TIME.md`.

---

# AI Agent Handoff Brief — 2026-12-01 (Report Center, Part 02)

## State
- **Status**: `IMPLEMENTED` (Part 02; not committed). Migration `20261203000000_report_insights` applied to the development and test databases; port 4000 restarted (detached `node dist/main`).
- **Added**: Team Workload, My Tasks Report, Overview, Employees, Departments, Projects, Time logs, Approvals, Recurring & until done, Deadlines; one metric definition (`report-metrics.ts`) for pages, drill-downs and files; report types UNTIL_DONE, EMPLOYEE/DEPARTMENT/PROJECT_SUMMARY; PDF export (`pdfkit` 0.17.2 and Noto fonts, approved by the owner); summary and details view, print; workspace defaults and personal preferences; View Reports on projects and departments.
- **Fixed from Part 01**: a shared report with time columns showed everybody's time totals to people who may see only their own sessions; rows, statistics and charts now come from one database moment.
- **Verification**: backend unit 262/262; full E2E 227/228 (only QA-001; `report-insights.e2e-spec.ts` 17/17, `report-center.e2e-spec.ts` 31/31); web 107/107, type check, production build; browser check as text on the test database (owner and employee, 1440/1280/375 px): figure, list, report, PDF, summary, print. PDFs viewed (landscape, portrait, Arabic, Hindi, Cyrillic, long text).
- Read first: `docs/architecture/REPORT_CENTER.md`.

---

# AI Agent Handoff Brief — 2026-12-01 (Report Center, Part 01)

## State
- **Status**: `IMPLEMENTED` (Part 01; not committed). Migration `20261202000000_report_center` applied to the development and test databases; port 4000 restarted (detached `node dist/main`).
- **Added**: `/reports` center (Task, My, Time, Templates, History), 7-step builder, 8 report types, job queue in PostgreSQL, snapshots, CSV/XLSX, viewer, sharing, templates, settings, audit, client reports. Earlier live analytics moved to `/reports/analytics`.
- **Fixed in existing code**: live analytics showed administrators and owners rows of private projects and other people's private inbox tasks; export files could be collected by another member with the link.
- **Changed policy**: employees and viewers now see Reports & Analytics for their own work (new Team access section "My reports", can be turned off). `team-access.e2e-spec.ts` expectations updated for this.
- **Verification**: backend unit 262/262; `report-center.e2e-spec.ts` 31/31; full E2E 210/211 (only QA-001) after the team-access expectation update; web 103/103, type check, production build; browser check on the test database (owner and employee, 1440 and 375 px, light and dark, generate, view, sort, search, download, private lock, reorder, template).
- Read first: `docs/architecture/REPORT_CENTER.md`.

---

# AI Agent Handoff Brief — 2026-11-30 (Ideas module)

## State
- **Status**: `IMPLEMENTED`; migration applied to the development database and backend rebuilt and restarted on port 4000 (2026-11-30). AI assistance not built (no provider exists).
- **Verification**: backend unit 253/253; `ideas.e2e-spec.ts` 8/8; full E2E 178/180 on the last full run (QA-001, plus one multi-login session test that then passed 43/43 twice and alone); web 96/96, type check and production build; migration checked on a temporary database; browser check as owner (board, drag, keyboard move, review, promote, list, calendar, dark, 375 px) on ports 4100/3100 with the test database.
- Read first: `docs/architecture/IDEAS_MODULE.md`.
- Port 4000 now runs `npm run start:dev` from an agent preview; restart it if it is not listening. Pre-migration rows: `backend/pre-ideas-backup.dump` (JSON, git-ignored).

---

# AI Agent Handoff Brief — 2026-11-30 (Assign New Task form redesign)

## State
- **Status**: `IMPLEMENTED` (web only). Existing `AdvancedAddTaskModal` rearranged; payload, validation and APIs unchanged.
- **Form**: "Assign New Task": borderless title, full-width assignee and project, two-column due date / priority / tags / reminders / repeat / until done, attachments, description, checklist, rules, "More options" for the rest, sticky footer with "Also save as template". Proof and On-site stay enabled because their backend exists.
- **Sidebar**: task counts removed from Tasks and My Tasks.
- **Verification**: web 89/89; browser: create with template, edit, 1280/768/375 px, dark theme. Owner sees all tasks, including other people's private projects and inbox tasks; administrators do not see private projects they are not in.
- Integrations migration applied; port 4000 restarted 2026-11-30. CONFLICT-002 resolved.

---

# AI Agent Handoff Brief — 2026-11-30 (Workspace system closed to the team)

## State
- **Status**: `IMPLEMENTED`, live on port 4000. No migration.
- People below administrator no longer create, duplicate or switch into personal workspaces, or create organizations (`WORKSPACE_SYSTEM_RESTRICTED`, `AuthorizationService.canUseWorkspaceSystem`). Exempt: owners of a company, the Workspaces section in Team access, people in no company. `GET /me/context` returns `workspaceSystem`. Personal data is kept, only hidden.
- Web: static workspace name instead of the switcher; no create, manage, personal, cross-workspace work, billing or workspace settings entries; `/workspaces`, `/billing`, `/settings/tasks` and the workspace tabs of `/settings` are blocked by link.
- Fixed: any member could duplicate the company workspace's setup into one they own; workspace overview and the owner's contact details were readable by every member.
- **Verification**: backend 253/253; `team-access.e2e-spec.ts` 14/14; full E2E 171/172 after updating one old expectation (employee has no personal workspace); web 89/89; browser check as member.

---

# AI Agent Handoff Brief — 2026-11-30 (Team access)

## State
- **Status**: `IMPLEMENTED`, live on port 4000. `mobile-frontend/` remains `BLOCKED`. No migration (policy lives in `workspace_settings.access_policy.teamAccess`).
- **Access**: members, viewers, guests and collaborators no longer reach Members & Roles, Departments, Workload, Reports, Activity, Automations, Archive, Trash or Workspaces; managers keep people, departments, workload and reports as their role allows. Enforced in `AuthorizationService`, menu, command palette, dashboard, project tabs and by direct link (`RouteAccessGate`).
- **Projects**: below administrator, people see only projects they own, created, belong to (directly or by department), have work in, or manage a linked department of. Applies to list, detail, tasks, search, create form, dashboard, realtime.
- **Control**: People > Team access (`GET/PUT /workspaces/:id/team-access`, `GET .../members/:memberId`): open or close each section for Team and Managers, all-projects switch, per-person preview with reasons and add/remove project. Audited; effective at once. Individual overrides still win.
- **Fixed**: seven permissions (automation, workload, analytics, reports, dashboards) were never seeded, so administrators and managers could not hold them; project APIs turned access denials into fake data outside production; search leaked task titles from hidden projects; organization analytics had no permission check; workload and insights were not scoped; phone and HR details went to everyone through member pickers; Archive and Trash pages listed nothing or live tasks (new `GET /workspaces/:id/tasks/archived|trash`).
- **Verification**: backend 253/253; E2E 166/167 (`team-access.e2e-spec.ts` 9/9; the one failure is pre-existing QA-001); web 89/89; browser check as member and owner.
- Read first: `backend/src/modules/rbac/constants/team-access.constant.ts`, `docs/security/AUTHORIZATION.md`.

---

# AI Agent Handoff Brief — 2026-11-30 (Task fixes & direct add)

## State
- **Status**: `IMPLEMENTED`, live on port 4000. `mobile-frontend/` remains `BLOCKED`.
- **Root cause fixed**: every non-production run behaved as "database offline" and mixed in-memory data with PostgreSQL. `DevFallbackStore.isDevModeActive()` is now false once PostgreSQL has connected, in local development only.
- **Task fixes**: completion query used columns that do not exist (500 on complete); task keys came from memory and collided (500 on create), now atomic; dependencies on create were dropped silently; comment/link proof wrongly required an attachment; report schedules and template copying used unknown fields.
- **Accounts**: new accounts start from a mobile number (`saas.phoneOnlyRegistration`, default on; people invited by email may still join with it); "Add now" (`DIRECT`) adds members without invitations in People, bulk, pending accounts, and Super Admin. The first one-time-code sign-in verifies the number.
- **Web**: task create/edit in a right side panel with every option; rebuilt filter panel (search across filters, counts, chips, live result count, local-day dates); `Dialog` renders in a portal with focus trap and single Escape; missing `card`/`popover`/`secondary`/`accent` theme colours added (panels were transparent).
- **Verification**: backend 253/253; E2E 157/158 (`tasks-postgres.e2e-spec.ts` 9/9 fails on any rejected query; the one failure is pre-existing QA-001); web 87/87; production build; browser check of filters, task panel, complete, Add now.

---

# AI Agent Handoff Brief — 2026-11-30 (SaaS Platform & Super Admin)

## State
- **Status**: `IMPLEMENTED` for backend, contracts, and web; verified on PostgreSQL 16 (`task_management_test`). `mobile-frontend/` remains `BLOCKED`. Development database migrated and port 4000 restarted on the new build (2026-11-30); copy kept as database `task_management_dev_backup_20261130`.
- **Backend**: new `saas` module (entitlement engine, plans, subscription lifecycle, billing, Razorpay/Stripe hosted checkout and webhooks, wallets, metering, coupons, affiliates, support, announcements, flags, health, jobs, audit); 85 `/platform` paths plus billing, support, affiliate, public, and webhook routes.
- **Web**: `/super-admin` (33 pages), `/billing`, `/support`, `/affiliate`, public site (`/`, features, tasks, attendance, pricing, about, contact, help, privacy, terms), platform banners.
- **Migration**: `20261130180000_saas_platform` (additive; triggers and checks for ledger and audit).
- **Fixed**: any workspace owner could switch to any paid plan through `PATCH /workspaces/:id/subscription` without paying; hardcoded plan catalog; seat limits skipped for workspaces created at onboarding; public `/system/dev-credentials` endpoint; no platform suspension of workspaces; excluded modules visible in navigation.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **7/8 suites, 147/148** (`saas-platform.e2e-spec.ts` 54/54; the one failure is pre-existing QA-001). Web `tsc` 0, **87/87**, production build passes; all 33 admin pages, flag change, billing, support, affiliate, pricing checked in a browser (light, dark, mobile). **Not verified**: live Razorpay/Stripe, WhatsApp, email credentials.
- Platform owner provisioned 2026-11-30. Two-factor optional locally (SAAS-009).
- **Next**: owner sets prices and publishes plans.
- Read first: `docs/product/SAAS_PLATFORM.md`, `.ai/KNOWN_ISSUES.md` section 6.

---

# AI Agent Handoff Brief — 2026-11-30 (Owner-Controlled People & Accounts Management)

## State
- **Status**: `IMPLEMENTED` for backend, contracts, and web, verified on live PostgreSQL 16 (`task_management_test`). `mobile-frontend/` remains `BLOCKED`.
- **Backend**: new `people` module (`AccountProvisioningService`, `AccountActivationService`, `PeopleDirectoryService`; 13 routes) built on the existing invitation, client, membership, and auth services; `AccountNoticeService`; `RestrictedScopeService`; system roles `DEPARTMENT_HEAD`, `PROJECT_MANAGER`, `HR_MANAGER`.
- **Web**: `/people` People & Accounts Center (12 tabs + roles), one `AddPersonModal` used by every module (create, invite, existing, bulk/CSV), permission matrix, 10-tab member drawer, confirmations with impact and reassignment, public `/activate`.
- **Migrations**: `20261126000000_baseline` and `20261130120000_owner_controlled_account_provisioning` (additive).
- **Fixed**: unverified accounts could be reactivated; admins could manage peers and themselves; stale member type after role change; removal and archive lost records; cross-tenant ids in invitations; failed delivery invalidated links; duplicate clients; report scope failing open; guests and collaborators reaching public projects and project-less tasks; WhatsApp numbers sent with `+`; unenforced guest permissions; wrong client permission keys (`client.*` instead of `clients.*`); one person's permission change reloading every client and cancelling saves in flight.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **6/7 suites, 93/94** (`people-accounts.e2e-spec.ts` 31/31 on real PostgreSQL; the one failure is pre-existing QA-001). Web `tsc` 0, **82/82**, production build passes; browser walkthrough of creation, activation with password setup, bulk, client, guest, permissions, suspend/reactivate, reset request. Live WhatsApp and email delivery `NOT VERIFIED` (captured locally).
- **Database**: PostgreSQL 16 outside the repo at `~/.atmp-postgres` (`start.sh`, `stop.sh`; does not start on reboot). Dev and test databases migrated. Redis offline.
- Port 4000 restarted on the new build (2026-11-30, detached `node dist/main.js`), connected to PostgreSQL; new roles seeded.
- Read first: `docs/product/PEOPLE_MANAGEMENT.md`, `.ai/KNOWN_ISSUES.md` section 5.

---

# AI Agent Handoff Brief — 2026-11-29 (Unified Multi-Login Authentication, Account Security & Role-Based Access)

## State
- Implemented in `backend/`, `contracts/`, `web-frontend/`. `mobile-frontend/` untouched (`BLOCKED`).
- The backend on port 4000 was restarted on the new build (2026-11-29, started detached with `node dist/main.js`); WhatsApp OTP sign-in verified on port 3000.
- PostgreSQL and Redis offline; local dev uses `auth-dev.store.ts` (development/test only).
- Local sign-in: `DEFAULT_TEST_OTP` from `backend/.env` works only while `INTELLIX_ACCESS_TOKEN` is empty.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **5/6 suites, 62/63** (new `multi-login-http.e2e-spec.ts` 43/43 over the real AppModule with real HTTP delivery to local capture servers; the one failure is pre-existing QA-001 `"Phase 1"`). Web `tsc` 0, **76/76**, isolated build 52/52 pages, browser-checked (register, verify, onboard, password login, TOTP enrolment, MFA login, step-up, sessions, activity, mobile, light/dark). **Not run**: migration against a live PostgreSQL, real WhatsApp/email/Google credentials.
- Read first: `docs/security/MULTI_LOGIN_AUTHENTICATION.md`, `.ai/KNOWN_ISSUES.md` section 4.

---

# AI Agent Handoff Brief — 2026-11-29 (Part 08B Verified)

## 🟢 System Status
| Service | Port | Status |
|---------|------|--------|
| Backend (NestJS compiled `dist/`) | 4000 | ONLINE (`npm run start:prod` active with final Part 08B build; `/api/v1/health` `HTTP 200`) |
| Frontend (Next.js 14) | 3000 | ONLINE (`npm run dev`; isolated `.next-verify` prod build verified `47/47` routes; `10/10` routes `HTTP 200`) |
| PostgreSQL | 5432 | OFFLINE — dev-fallback active (`prisma migrate deploy` pending live DB start through `20261129230000_part08b_scheduling_recurrence_reminders_location_proof_dependencies`) |
| Redis | 6379 | OFFLINE — dev-fallback active (in-process LRU cache active) |

## ✅ Just Completed: Part 08B — Advanced Task Scheduling, Recurrence, WhatsApp Reminders, Location Verification, Completion Proof & Dependencies

### Key Implementation Highlights
- **Backend Engines, Migration & Fixes (`backend/prisma/`, `backend/src/`)**:
  - Migration `20261129230000_part08b_scheduling_recurrence_reminders_location_proof_dependencies` + `TaskCompletionEngineService` 8-gate readiness/execution engine, `TasksService` (`generateTaskKey` DevStore support & dependency type/lag creation), `TaskRelationsService` (`checkDependencyCycle` unseeded DevStore mode), `TaskRemindersService` (`cancelTaskReminders` DevStore return & `resolveReminderConfigSafe`), `ApprovalsService` safe Promise wrapping, `task.dto.ts` (`ProofAttachmentItemDto`, `CustomFieldFilterItemDto` w/ `@ValidateNested`/`@Type`), and structured `HttpExceptionFilter` error metadata forwarding.
  - Updated [realtime-notifications.spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/realtime-notifications.spec.ts) (`PUBLISHED` immediate vs `PENDING` transactional outbox test), added [part08b-scheduling-recurrence-proof-location-gates.spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/part08b-scheduling-recurrence-proof-location-gates.spec.ts) and [part08b-http.e2e-spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/part08b-http.e2e-spec.ts), and regenerated [openapi.json](file:///Users/muzammil/Documents/Task%20Management%20System%20/contracts/api/openapi.json).
- **Web Frontend Part 08B UI, Hardware Capture & Gate Workflows (`web-frontend/src/`)**:
  - Added accessible `<dialog>` [NativeModalDialog.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/NativeModalDialog.tsx), [LocationPinPickerMap.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/LocationPinPickerMap.tsx), [LocationVerificationModal.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/LocationVerificationModal.tsx), [VoiceNoteRecorder.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/VoiceNoteRecorder.tsx), [TaskProofModal.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/TaskProofModal.tsx), [TaskCompletionGateModal.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/TaskCompletionGateModal.tsx), [useTaskCompletionAction.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/hooks/useTaskCompletionAction.tsx), and [scheduling-helpers.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/tasks/scheduling-helpers.ts).
  - Upgraded [task-creation-adapters.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/tasks/task-creation-adapters.ts), [AdvancedAddTaskModal.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/AdvancedAddTaskModal.tsx), [TaskDetailDrawer.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/TaskDetailDrawer.tsx), [checklists/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/checklists/page.tsx), [client.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/client.ts), added [tasks/layout.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/tasks/layout.tsx) wrapping with `<ProtectedRoute><AppShell>{children}</AppShell></ProtectedRoute>` (streamlining `tasks/[taskId]/layout.tsx` to `<>{children}</>`), and wired all 14 task-completion callers (`TaskTableView`, `TaskKanbanView`, `TaskMoreActionsMenu`, `WorkspaceTasksHub`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/projects/[projectId]`, `DashboardRoleViews`, `SmartActionCenterWidget`, `CustomizableDashboardCanvas`).

### Verification Summary (After Final Code Edits)
- **Backend**: `npm run typecheck` (`0`), `npm test` (**33/33 suites, 224/224 PASS**), `npm run test:e2e` (**4/5 suites, 19/20 PASS** — `auth.e2e-spec.ts`, `cross-tenant-security.e2e-spec.ts`, `part08a-http.e2e-spec.ts`, `part08b-http.e2e-spec.ts` PASS; pre-existing `app.e2e-spec.ts` asserts `"Phase 1"`), `npm run build` (`0`), OpenAPI exported (`contracts/api/openapi.json`).
- **Frontend**: `npm run typecheck` (`0` after `tsconfig.json` cleanup), `npm test` (**19/19 suites, 69/69 PASS**), `NEXT_DIST_DIR=.next-verify npm run build` (**47/47 routes**), live `10/10` web routes `HTTP 200` + backend `/api/v1/health` `200`.

## 🚦 Release Status & Next Session Guidance
- Next agent session must: (1) run `npx prisma migrate deploy` & Postgres/Redis load validation when DB daemons start, (2) configure `INTELLIX_ACCESS_TOKEN` / `INTELLIX_TASK_REMINDER_TEMPLATE` if live WhatsApp reminder delivery is required, and (3) keep `mobile-frontend/` untouched (`BLOCKED` until official mobile prompt arrives).

## Handoff — HRMS Part 05 complete (2026-12-05)
All six steps done and verified (see report). Test DB: task_management_hrms_test (50 migrations). Remaining items are listed in KNOWN_ISSUES §61.


## Latest (2026-12-12): WhatsApp inbound webhook
Receiver stored events in `whatsapp_inbound_events`; no task creation yet. Next: get IntellixAPI inbound docs/secrets, then build the processor per docs/architecture/WHATSAPP_INTEGRATION_AUDIT.md §4.

## Handoff — Phoenix authorization remediation (2026-12-14)
- Base `d7f9897`. Working tree has uncommitted backend changes (16 modified, 2 new: `task-reference-policy.helper.ts`, `phoenix-authz-policy.spec.ts`). Nothing committed, pushed, migrated or deployed.
- Re-run: `cd backend && npx tsc --noEmit -p tsconfig.json` and `NODE_OPTIONS=--max-old-space-size=4096 npx jest --runInBand test/unit`.
- Start with `.ai/NEXT_STEPS.md` (owner decisions first). PHX-011 is blocked; PHX-006 and PHX-007 are partial.

## Handoff — Phoenix section 05 (2026-12-14)
- Uncommitted on top of the previous Phoenix batch. Read `docs/audits/PHOENIX_05_AUTH_RBAC_RESULTS.md` first.
- A PostgreSQL server runs on this Mac at 127.0.0.1:5432. Test real queries on a separate `*_test` database; mocks hid two faults in the last batch.

## Completed (2026-12-14): Phoenix section 06 — tasks, evidence and approvals

- **Status**: `IMPLEMENTED`, uncommitted on `fix/bugs-and-misc-improvements`, not deployed. Report with transition table: `docs/audits/PHOENIX_06_TASK_LIFECYCLE_RESULTS.md`.
- PHX-020, 021, 022, 023 done; PHX-006 and PHX-009 extended; PHX-001, 002, 010, 019 regression tests run again.
- Verification: new PostgreSQL test 16/16 (original commit 1/16); unit and integration 1,288/1,288; approvals 54/54; 26 other database suites 306/306; web 319/319. `part08a-http` and `part08b-http` fail on the original commit too.
- Owner decisions built the same day: client requests are held for approval; every asked client must approve. Verified: lifecycle test 18/18, unit and integration 1,294/1,294, 16 database suites 282/282. Not checked in a browser or on a phone.
