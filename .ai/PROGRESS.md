# Project Milestone Progress & Verification Record

## Part 04 — UI/UX, Super Admin AI Controls & Integration (2026-12-04)

- **Status**: `COMPLETED` for the scoped changes, `PARTIALLY VERIFIED`. Not committed. Report: `docs/product/PART04_INTEGRATION_REPORT.md`.
- **Verification**: backend `tsc` 0, unit 48/48 suites 456/456, integration 7/7 33/33; web `tsc` 0, ESLint 0 errors, tests 174/174; mobile `tsc` 0 in `src/`, Jest 1017 passed / 72 skipped, API drift pass, permissions drift 230/230; mobile ESLint 20 errors (16 baseline + 4 `import/order` in files not touched here). OpenAPI re-exported.
- **Not verified**: signed-in browser walkthrough, devices, live providers, Postgres E2E, load.


## Voice Intelligence Engine — Part 03 (`backend/` + `web-frontend/` + `mobile-frontend/`) (2026-12-04)

- **Status**: `COMPLETED` for the scoped changes, `PARTIALLY VERIFIED`. Not committed. Report: `docs/product/VOICE_ENGINE_REPORT.md`.
- **Verification**: backend new `voice-routing.spec.ts` + `ai-engine.spec.ts` 33/33, `ai-task-ambiguity.spec.ts` + `ai-task-drafting.spec.ts` 13/13; backend `tsc` has 6 errors, all in files another session is editing at the same time (`organizations.service.ts`, `project-collaboration.service.ts`, `workspaces.service.ts`, `membership-lifecycle.helper.ts`: `DomainEvent.resourceVersion`), which also stop 15 unit suites from compiling; none in Part 03 files. Web `tsc` 0, `npm test` 172/172 (new `voice-session.test.ts` 5/5), ESLint 0 errors on changed files. Mobile `tsc` 0 in `src/`, `npm test` 1017 passed / 72 skipped (new `voice-capabilities.test.ts` 4/4), ESLint 0 errors, `check:api-drift` passes after `generate:api`.
- **Not verified**: live OpenRouter calls, browser dictation in a real browser, devices; no benchmarks.


## Unified Task Creation Engine — Part 02 (`backend/` + `web-frontend/` + `mobile-frontend/`) (2026-12-04)

- **Status**: `COMPLETED` for the scoped changes, `PARTIALLY VERIFIED`. Not committed. Branch `feat/mobile-app`. Matrix: `docs/product/TASK_CREATION_PARITY.md`.
- **Verification**: backend `tsc` 0; `jest test/unit` 52/52 suites 468/468 (new `task-create-dependencies.spec.ts` 6/6). Web `tsc` 0, `npm test` 167/167, ESLint 0 errors on `AdvancedAddTaskModal.tsx`. Mobile `tsc` 0 errors in `src/` (test-fixture baseline unchanged), `npm test` 1013 passed / 72 skipped, new `tests/unit/tasks/advanced-create.test.ts` 10/10, ESLint 0 errors on changed files.
- **Not verified**: PostgreSQL E2E for create-with-dependencies; signed-in browser/native walkthrough of the mobile Full Create sections and web upload progress.


## Location-Based Task Management (`backend/` + `web-frontend/` + `mobile-frontend/`) (2026-12-04)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`. Not committed. Branch `feat/mobile-app`. Report: `docs/product/LOCATION_TASKS_REPORT.md`.
- **Verification**: backend `tsc` 0; unit+integration 50/50 suites 459/459; PostgreSQL E2E `task-location-postgres` 10/10, `tasks-postgres` 9/10 (QA-003), `part08b-http` fails on HEAD too (§39); OpenAPI re-exported. Web `tsc` 0, `npm test` 167/167. Mobile `npm test` 1003 passed / 72 skipped; `tsc` 6 baseline errors; ESLint 0 errors on changed files.
- **Not verified**: browser walkthrough of the new web/mobile screens; real Android/iOS GPS (no native projects in repo).

## Organizational Hierarchy, RBAC & System Integrity Audit (2026-12-04)

- **Status**: `COMPLETED` (Read-only audit & reporting phase; zero production code modified).
- **Deliverables**: 17 audit reports (`00_EXECUTIVE_SUMMARY.md` through `15_IMPLEMENTATION_ROADMAP.md` + `MASTER_HIERARCHY_AUDIT_REPORT.md`) under `docs/audits/organizational-hierarchy/`, logging **30 findings (`HIER-001`–`HIER-030`: 7 Critical, 11 High, 8 Medium, 4 Low)**, **12 Mermaid diagrams**, complete **RBAC & Notification Recipient matrices**, **18-category System Health Scorecard**, **30-case edge-test evaluation matrix**, and **8-phase remediation roadmap**.
- **Verification**:
  - `backend/` unit tests (`npm run test:unit -- --silent`): **43/43 suites, 426/426 tests passed**.
  - `backend/` integration tests (`npm run test:integration -- --silent`): **7/7 suites, 33/33 tests passed**.
  - `backend/` cross-tenant security E2E (`test/e2e/cross-tenant-security.e2e-spec.ts`): **1/1 suite, 11/11 tests passed**.
  - `backend/` `tsc --noEmit`: **0 errors**; `web-frontend/` `tsc --noEmit`: **0 errors**; `web-frontend/` `npm test`: **31/31 suites, 160/160 tests passed**.
  - `mobile-frontend/` `npm test`: **51 passed, 12 skipped / 63 suites (992 passed, 72 skipped / 1,064 tests)**; `check:permissions-drift`: **OK (230/230 keys)**; `mobile-frontend/` `tsc --noEmit`: **FAIL (6 errors in 4 test files)**.
  - PostgreSQL E2E suites (`team-access.e2e-spec.ts`, `tasks-postgres.e2e-spec.ts`): **NOT VERIFIED** (`POSTGRES_DOWN_OR_UNREACHABLE`).

---

## Mobile Approvals & Ideas redesign (2026-12-04)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED`. Uncommitted.
- **Verification**: live `live-approvals-ideas.test.ts` 5/5; `npm test` 992 passed / 72 skipped; `tsc` 6 fixture errors; eslint only the 16 baseline; signed-in web preview at 375px light and dark. No native run.

---

## Mobile Account & Security Center (`mobile-frontend/`) (2026-12-04)

- **Status**: `COMPLETED` in code, `PARTIALLY VERIFIED` (no native device or tablet run). Uncommitted.
- **Verification**: `npm test` 49 suites passed, 11 skipped, 968 tests passed (one small navigator edit followed; `jest tests/unit` re-run: 946 passed); `tsc` only the 7 pre-existing test-fixture errors; eslint errors only the 16 pre-existing in `tests/unit/tasks/schemas.test.ts`; API and permission drift OK; live `live-account-center.test.ts` 6/6 and `live-part15.test.ts` 6/6 on `task_management_account_test`; signed-in web preview: overview, profile (unsaved guard, save), identities, set password, 2FA (wrong code, enable, disable), history, revoke another session, workspace switch, remote revocation, sign-out, light and dark at 375px (dialogs driven through a temporary Alert shim). Release bundles not rebuilt.

---

## Mobile Part 4 (repo units 13–14) — Notifications, Push, Search, My Work, Saved Views, Dashboard & Activity (`mobile-frontend/`) (2026-12-04)

- **Status**: `COMPLETED` in code; `PARTIALLY VERIFIED` (native push needs the PROPOSED messaging module; native/devices/browser preview not run). Built after Part 5 at the owner's request.
- **Scope (unit 13)**: inbox (All / Unread / Mentions / Archived, type and workspace filters, paging, read / unread, archive / restore, snooze, read-all, swipe + buttons), authoritative unread counts (Home, inbox, workspace switcher), live refresh from the person's realtime room with duplicate-event protection, offline read / archive queue, preferences matrix, quiet hours with IANA check, consents, announcements, device list, fail-closed push adapter with priming, rotation and sign-out unregister, push / inbox taps through one router with explicit workspace switch. Report: `mobile-frontend/docs/PART_13_IMPLEMENTATION_REPORT.md`.
- **Scope (unit 14)**: debounced cancellable search with grouped results and privacy-safe recent queries, My Work across workspaces, workspace pin / reorder, saved views (create, rename, duplicate, delete, reorder, presets, view tasks, table preference), dashboard resolve / layout / edit / reset with safe unknown-widget placeholder, action center, activity feed with counts, detail, filters, CSV export and insights, new deep links. Report: `mobile-frontend/docs/PART_14_IMPLEMENTATION_REPORT.md`.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 47 suites passed, 9 skipped, **944 passed** / 56 skipped (unit 13: 2 suites, 49 tests; unit 14: 2 suites, 59 tests); API + permission drift OK; iOS 3,556,112 B and Android 3,564,599 B release JS bundles; live `tests/integration/live-part13.test.ts` **5/5** and `live-part14.test.ts` **6/6** on isolated DB `task_management_mobile13_test` (fresh fictitious numbers). Native binaries, devices and browser preview not run.

---

## Mobile Part 5 (repo units 15–16) — Registration, Onboarding, Account Security & People Administration (`mobile-frontend/`) (2026-12-04)

- **Status**: `COMPLETED` in code; `PARTIALLY VERIFIED` (native/devices/browser preview not run; capture blocking, QR rendering and photo/CSV picking need PROPOSED native modules).
- **Scope (unit 15)**: native sign-up (mobile, or email + password with mandatory mobile), consent, country picker, server-driven resend deadlines and challenge polling, password recovery with MFA / second-code proof, activation of admin-created accounts from `atmp://activate?token=…`, invitation link preview, resumable native onboarding wizard (replaces the web gate), getting-started checklist, Profile, Account Security (contacts with conflict resolution, method switches, Google disconnect, TOTP with one-time recovery codes, security history, sign out everywhere). Report: `mobile-frontend/docs/PART_15_IMPLEMENTATION_REPORT.md`.
- **Scope (unit 16)**: Add people (identity check → account or invitation → system share; several with server dry run; CSV), per-member administration (role, departments, projects, access, module access, reporting line, password-reset request, suspend / deactivate / remove after an impact preview, reactivate, pending-account actions), invitation edit / extend / retry / revoke, organization invitations, department and team administration, org chart (tree + accessible list). Report: `mobile-frontend/docs/PART_16_IMPLEMENTATION_REPORT.md`.
- **Closed**: MOB2-001.
- **Not built**: new Part 4 (repo units 13–14) — sketched only.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 43 suites passed, 7 skipped, **836 passed** / 45 skipped (unit 15: 3 suites, 81 tests; unit 16: 2 suites, 71 tests); API + permission drift OK; iOS 3,437,137 B and Android 3,445,687 B release JS bundles; live `tests/integration/live-part15.test.ts` **6/6** and `live-part16.test.ts` **6/6** on isolated DB `task_management_mobile15_test` (fresh fictitious numbers; separate admin and member sessions). Native binaries, devices and browser preview not run.

---

## Mobile Part 12 (repo unit 12) — Project Portfolio and Delivery (`mobile-frontend/`) (2026-12-04)

- **Status**: `COMPLETED` in code; `PARTIALLY VERIFIED` (native/devices/browser preview not run; device file upload needs the PROPOSED picker).
- **Scope**: Workspace → Projects portfolio (summary, search, filters, sort, stars, list/board/timeline, template-aware create), project detail (overview + charts, manual progress, notification prefs, archive/restore/duplicate/template/export/delete-with-impact), folder → list → task structure with valid-destination moves and Up/Down reorder, task groups, milestones (order, status, dependencies, tasks), people (members, roles, permissions, departments, access, eligible assignees, approval structure), versioned files with secure preview, discussion (pins, reactions, mentions, read state), activity/reports/workload, deep links, realtime, offline cache + queued comments / milestone status. Report: `mobile-frontend/docs/PART_12_IMPLEMENTATION_REPORT.md`.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 38 suites passed, 5 skipped, **684 passed** / 33 skipped (unit 12: 2 suites, 107 tests); API + permission drift OK; iOS 3,245,781 B and Android 3,254,312 B release JS bundles; live `tests/integration/live-part12.test.ts` **7/7** on isolated DB `task_management_mobile12_test` (owner + invited member). Native binaries, devices and browser preview not run.

---

## Mobile Part 11 (repo unit 11) — Recurring Work, Proof and Checklists (`mobile-frontend/`) (2026-12-03)

- **Status**: `COMPLETED` in code; `PARTIALLY VERIFIED` (native/devices/browser preview not run; no real GPS or device upload — adapters PROPOSED).
- **Scope**: readiness-driven completion (proof submit/review, on-site verification with exception path, approval request into the inbox), recurrence (DTO-only form, server next date, explicit next occurrence, pause, edit scope), reminders (server re-read with cap/recipient explanation, delivery log), checklist rename/duplicate/delete/reorder (Up/Down), item edit/duplicate/archive/restore/delete/proof/submissions/review, workspace review queue, task templates (manage; resolve-before-create), outbox kinds `checklist.toggle` / `checklist.reorder`. Report: `mobile-frontend/docs/PART_11_IMPLEMENTATION_REPORT.md`.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 36 suites passed, 4 skipped, **577 passed** / 26 skipped (unit 11: 3 suites, 75 tests); API + permission drift OK; iOS 3,111,476 B and Android 3,120,001 B release JS bundles; live `tests/integration/live-part11.test.ts` **8/8** on isolated DB `task_management_mobile11_test` with two fictitious accounts (owner/reviewer + invited worker). Native binaries, devices and browser preview not run.

---

## Mobile Part 10 (repo unit 10) — Task Editing, Pickers, Assignees & Collaboration (`mobile-frontend/`) (2026-12-03)

- **Status**: `COMPLETED` in code; `PARTIALLY VERIFIED` (native builds/devices and browser preview not run).
- **Scope**: EditTaskSheet (dirty-field patch, move, assignees, labels, 409 recovery, offline simple-field save), shared searchable pickers (member/label/project/list/status/priority, inline create behind grants), task detail tabs (Comments with mentions/reactions/typing/offline queue, Files with upload/cancel/retry/link stored file/secure preview/remove, Activity), watchers, duplicate, reparent, reorder, dependency lag, label manager, multi-select bulk actions (My Tasks, Inbox, Archive) with evidence-based per-task outcomes, Workload → Reassign, task-room realtime, deep links to tabs. Fixed Part 4 path bugs and two dead UI paths (CreateTaskSheet never mounted, Inbox always empty). Report: `mobile-frontend/docs/PART_10_IMPLEMENTATION_REPORT.md`.
- **Closed**: MOB4-002, MOB4-003, MOB4-004, MOB9-004.
- **Verification (after the final code edit)**: `npm run typecheck` 0 errors in `src/` (7 pre-existing in Part 8/Part 4 test fixtures); `npm run lint` 0 errors in `src/` and new tests (16 pre-existing in `tests/unit/tasks/schemas.test.ts`); `npm test` 33 suites passed, 3 skipped, **502 passed** / 18 skipped (unit 10: 5 suites, 132 tests); API drift OK; permissions drift OK (230 keys); iOS 3,001,196 B and Android 3,009,718 B release JS bundles; live `tests/integration/live-part10.test.ts` **9/9** on isolated DB `task_management_mobile10_test` (API :4310, `INTELLIX_API_URL=http://127.0.0.1:9`, fresh fictitious number per run). Native binaries, devices and browser preview not run (MOB3-001; preview launcher denied folder access).

---

## Mobile Part 9 — Dashboards, Analytics, Workload, Attendance, Leave & Reports (`mobile-frontend/`) (2026-12-03)

- **Status**: `COMPLETED` in code; `PARTIALLY VERIFIED` (native builds/devices and live HR write flows not run).
- **Scope**: Workspace home dashboard (personal + permission-gated manager blocks, custom dashboard widgets `KPI_CARD`/`BAR_CHART`/`DONUT_CHART`/`APPROVAL_QUEUE`), Analytics (personal/project/department/organization, date filters), Team workload, Attendance (check-in/out, history, team day view), Leave (apply, drafts, history, cancel, approvals), Report Center (generate, poll, view, CSV share, AI summary), shared charts, offline snapshots, secure downloads, deep links. Report: `mobile-frontend/docs/PART_09_IMPLEMENTATION_REPORT.md`.
- **Verification (after the final code edit)**: `tsc --noEmit` 0 errors in Part 9 files (38 pre-existing elsewhere, count unchanged); ESLint 0 errors on Part 9 files and tests; `npm test` 28 suites passed, 2 skipped, **369 passed** / 9 skipped (Part 9: 6 suites, 80 tests); API and permission drift OK; iOS 2,841,591 B and Android 2,850,107 B release bundles; live API `tests/integration/live-part9.test.ts` 5/5 on isolated DB `task_management_mobile9_test` (dashboard, workload, reports end to end; attendance/leave confirmed refused where the module is off; HR write flows not exercised, MOB9-005). Native builds/devices not run.

---

## Mobile Part 8 — Enterprise Approvals, Automations, Ideas & AI Assistant (`mobile-frontend/`) (2026-12-03)

- **Status**: `COMPLETED` & `VERIFIED` (tests, bundles, TS/ESLint on Part 8 + touched files); live server & device mic/native builds pending (`MOB3-001`, `MOB8-004`).
- **Scope**:
  - **Infrastructure (`src/infrastructure/`)**: Persistent `offline/` cache + FIFO outbox + NetInfo sync engine; lightweight Engine.IO v4 / Socket.IO `/realtime` WebSocket client (`eventId` LRU 500 dedupe); fail-closed native audio adapter boundary (`audio/`); `atmp://` & `https://app.atmp.io` scope-checked `deep-linking/`.
  - **Module A (`src/features/approvals/`)**: Approval Inbox, Detail, native `ApprovalStageTimeline` (sequential/parallel/conditional/blocked/external), `ApprovalDecisionSheet` (`APPROVE`, `REJECT`, `REQUEST_CHANGES`), `ApprovalHandoverSheet` (delegate/escalate), `TaskApprovalSection` on `TaskDetailScreen`, HTTP 409 conflict recovery, and policy-gated FIFO offline queue.
  - **Module B (`src/features/automations/`)**: Automations Center, Detail + `WorkflowNodeGraph` (`WHEN`/`IF`/`THEN`/`AND` + unknown node fallback), online-only status toggles, `AutomationSimulateScreen` (`POST /automations/simulate`), and `AutomationExecutionsScreen`.
  - **Module C (`src/features/ideas/`)**: Ideas Home (`ALL`/`SKETCHPAD`/`OPEN`/`TEAM`, offline drafts via `ideaDraftStore`), `QuickIdeaCaptureSheet` (text + voice + AI structuring preserving raw text on failure), `IdeaDetailScreen` (`IdeaAiEnhanceSheet` with confirmation + staleness check), and `IdeaConvertScreen` (single task `/convert` + multi-task AI plan -> `AiTaskCreator` -> `/link-tasks`, approval & `PRIVATE` share confirmation).
  - **Module D (`src/features/ai/`)**: `AiTaskCreatorScreen` (`GET /tasks/ai/context`, base64/multipart voice transcription, NL drafting, inline edits, regeneration, local/server validation, idempotent batch create) & `AiAssistantScreen` (`/ai/generate`, `/summarize`, `/rewrite`, `/translate`, read-only `/ai` & `/ai/billing`).
  - **Docs**: Contract-to-Feature Matrix in [`mobile-frontend/docs/PART8_CONTRACT_MATRIX.md`](mobile-frontend/docs/PART8_CONTRACT_MATRIX.md) & updated [`mobile-frontend/README.md`](mobile-frontend/README.md).
- **Verification (post-final-code-edit)**:
  - **TS (`tsc --noEmit`)**: 0 errors across all Part 8 and edited files (`src/infrastructure/**`, `src/features/{approvals,automations,ideas,ai,workspaces}/**`, `src/navigation/**`, `src/access/**`, `src/config/api.ts`, `src/api/{client,scoped}.ts`, `src/design/components/Glyph.tsx`, `src/features/tasks/views/TasksHomeScreen.tsx`, `src/app/App.tsx`).
  - **ESLint**: 0 errors across all Part 8, touched files, and `tests/unit/part8/**`.
  - **Jest (`npm test -- --no-coverage`)**: **22 passed**, 1 skipped (`live-contract.test.ts` — 4 skipped tests), **286/286** passed (includes 99 new Part 8 tests across 6 suites verifying OpenAPI bindings, 22 capabilities, approvals offline/409, automations, ideas, AI drafting/privacy, realtime, deep linking, and audio).
  - **Contract/Permissions Drift**: `npm run check:api-drift` OK; `npm run check:permissions-drift` OK (230 keys).
  - **Bundles (`npx react-native bundle`)**: iOS `2,680,683` bytes and Android `2,689,176` bytes compiled cleanly.

---

## 1. Phase Completion Summary

| Phase | Description | Status | Completion % | Verified? |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0** | Project Foundation, Architecture & AI Memory | `COMPLETED` | **100%** | ✅ Verified |
| **Phase 1** | Backend Foundation, DB & Core API | `COMPLETED` | **100%** | ✅ Verified |
| **Phase 2** | WhatsApp OTP Auth, Sessions & User Onboarding | `COMPLETED` | **100%** | ✅ Verified |
| **Phase 3** | Organizations, Workspaces, Teams, Memberships, Advanced RBAC & Multi-Tenant Architecture | `COMPLETED` | **100%** | ✅ Verified |
| **Phase 4** | Enterprise-Grade Advanced Project & Task Management Engine (Enhanced with Teams, Depts, Access Control & Client Portal) | `COMPLETED` | **100%** | ✅ Verified |
| **Phase 5** | Premium Web Frontend Foundation, Design System, WhatsApp Auth & Shell | `COMPLETED` | **100%** | ✅ Verified |
| **Phase 6** | Complete Advanced Task Management Web Interface (Kanban, Table, Calendar, Gantt, Detail Modal) | `COMPLETED` | **100%** | ✅ Verified |
| **Phase 7** | Real-Time Sync, Live Collaboration & Multi-Channel Notifications | `COMPLETED` | **100%** | ✅ Verified |
| **Phase 8** | Automations, Custom Workflows, Approvals, Analytics & Role Dashboards (Parts 1–3) | `COMPLETED` | **100%** | ✅ Approvals, Task Settings, Reports & Dashboards Parts 1–3 Verified |
| **Phase 9** | Mobile Application Development (Parts 1–4 + Part 8 Complete) | `IN PROGRESS` | **65%** | ⚠️ Unit/Contract **286/286** (`22/23` suites pass, 1 skipped live integration), Part 8 TS/ESLint 0 errors, API + permission drift OK, iOS/Android release bundles built (`2.68 MB` / `2.69 MB`); native builds, device and live checks blocked by missing native projects (`MOB3-001`) |
| **Phase 10** | Security Hardening & Performance QA | `COMPLETED` (Unified Auth + Google Sign-In Added) | **100%** | ✅ Backend Unit `34/34` (`281/281`), Integration `7/7` (`33/33`), Verified E2E `4/4` (`multi-login-http` `46/46`, `people-accounts` `31/31`, `auth` `3/3`, `saas-platform` `56/56`), Web `31/31` (`140/140`) + `next build` + Headless Chrome CDP |
| **Phase 11** | Production Infrastructure & Deployment | `IN_PROGRESS` | **90%** | ✅ Part 03A–03B Ready on Code/Runbook/Smoke (`docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`); Docker Host Build, `pg_dump`, External Secrets & Cloud Cutover Pending |
| **Phase 12** | Future AI & Next-Gen Capabilities | `IN_PROGRESS` (AI Engine, AI Task Creator, AI Ideas, AI Reports, AI Management & Control Center, AI Pricing & Billing done) | **80%** | ✅ Five AI phases verified together on PostgreSQL against an OpenRouter stand-in (E2E `47/47` + `36/36` + `11/11` + `14/14`); live OpenRouter run pending (AICC-001) |

---

## AI Pricing & Billing Engine and Workspace AI Usage & Billing (`backend/` + `web-frontend/`) (2026-12-03)

- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in; live OpenRouter run pending (AICC-001). Committed on `feat/ai-phase`.
- **Scope**: Super Admin AI Management with 11 pages (Overview, API Connections, AI Models, Feature Management, Workspace Management, Usage & Analytics, Limits & Quotas, AI Pricing & Billing, Prompt Templates, Request Logs, Testing & Diagnostics); customer pricing and the billing ledger; read-only workspace AI usage & billing with credit/limit requests. See `docs/product/AI_CONTROL_CENTER.md` §9.
- **Verification (post-final-edit)**: **Backend**: `tsc --noEmit` (0), ESLint clean on `src/modules/ai` and the Tasks/Ideas/Reports AI modules; unit: new `ai-billing-engine.spec.ts` 12/12 and `ai-control-center.spec.ts` 16/16 PASS after the last edit (full unit run before the final fixes: 395/397, one expectation updated for the new period key format, one SMTP transport timing flake that passes alone); PostgreSQL E2E on own database `task_management_ai_billing_test`: `ai-control-center` `47/47` (10 new billing tests), `ai-engine` `36/36`, `ai-task-creator` `11/11`, `ai-ideas-reports` `14/14`, regressions `notification-management` 5/5, `cross-tenant-security` 11/11, `modular-billing` 29/29 PASS; migration `20261216000000_ai_billing_engine` applied from scratch with every earlier migration, `prisma migrate diff` shows no AI drift; `contracts/api/openapi.json` re-exported. Integration suite not rerun. **Web**: `tsc --noEmit` (0), `npm test` `160/160` PASS (new `ai-billing.test.ts` 5/5); production `next build` not run this time. **Browser** (isolated API :4105, web :3105, OpenRouter stand-in :4199 on `task_management_ai_browse_test`): Workspace management list and drawer (30-day spend, revenue, margin, limits, features, requests), AI pricing & billing (pricing example table, money settings, request approval with a paid INR invoice), Usage & analytics (spend, revenue, profit, retries, forecast), workspace Settings → AI usage & billing (credits with INR, limits with reset dates, invoices with PDF 200 `application/pdf`, no internal fields on the page), 375 px without horizontal overflow.

## AI Management & Control Center (`backend/` + `web-frontend/`) (2026-12-03)

- **Status**: `COMPLETED` & `VERIFIED` against a local OpenRouter stand-in; not run against real OpenRouter (AICC-001). Not committed. `mobile-frontend/` untouched (`ISSUE-002`).
- **Scope**: Super Admin AI Management (Overview, API Connections, Models, Feature Controls, Usage & Costs, Limits & Plans, Prompt Templates, Request Logs, Testing) and workspace AI controls; feature policies, routes, quotas, credits and add-ons, USD/INR, alerts, privacy, live tests. See `docs/product/AI_CONTROL_CENTER.md`.
- **Verification (post-final-edit)**: **Backend**: unit `40/40` suites `397/397` PASS (new `ai-control-center.spec.ts` 16/16), integration `7/7` `33/33` PASS, `tsc --noEmit` (0), Prettier/ESLint clean on all touched AI files (3 pre-existing Prettier warnings remain in `ai/dto/ai.dto.ts`, not touched); PostgreSQL E2E on own database `task_management_ai_control_test` after the last code edit: `ai-control-center` `37/37`, `ai-engine` `36/36`, `ai-task-creator` `11/11`, `ai-ideas-reports` `14/14` PASS (all four AI phases); migration applied from scratch with every earlier migration; `contracts/api/openapi.json` re-exported (55 control-center paths). **Web**: `tsc --noEmit` (0), `npm test` `155/155` PASS (new `ai-control-center.test.ts` 4/4), production `next build` in a separate dist dir (exit 0). **Browser**: isolated API :4106, web :3106 and an OpenRouter stand-in :4198 on `task_management_ai_control_test`: overview with real ledger figures, key added through the live check (Connected, limit and credits shown, masked history), live smoke tests 5/5 passed, deny rule for the Free plan added and shown with the plan name, Usage & Costs totals and daily chart, INR after adding a historical rate (₹0.1303 = $0.001546 × 84.25), Models catalog, Limits & Plans, Request Logs, prompt playground comparing two models, workspace panel in Settings → AI features; all nine pages and the workspace panel at 375 px without horizontal overflow, dark mode. Found and fixed during the check: two-column layouts and single-column grids widening to the widest table (now `minmax(0,1fr)` / `grid-cols-1`), unnamed repeated "Add rule" buttons, plan codes shown instead of names.

## AI Ideas & AI Reports (`backend/` + `web-frontend/`) (2026-12-03)

- **Status**: `COMPLETED` & `VERIFIED` (stand-in OpenRouter; live key and live microphone pending, AI-001 / AIR-002).
- **Verification**: **Backend**: `tsc --noEmit` (0), `nest build` (0), unit `39/39` suites `381/381` PASS (new `ai-ideas-reports.spec.ts` 17/17), PostgreSQL E2E on own `task_management_ai_insights_test`: new `ai-ideas-reports` `14/14`, regressions `ai-engine` `36/36`, `ai-task-creator` `11/11`, `ideas` `8/8`, `report-center` `31/31` PASS (final rerun results in HANDOFF); migration `20261214000000_ai_ideas_reports` applied to that database from scratch and to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported (16 new AI endpoints). **Web**: `tsc --noEmit` (0), `npm test` `151/151` PASS (new `ai-ideas-reports.test.ts` 5/5), offline `next build` (0). **Browser** (isolated API :4105, web :3105, OpenRouter stand-in :4199, own test database): Capture with AI → structured draft (loading state, category matched) → similar ideas → prefilled New Idea form left on "Only me"; AI tab Improve → Keep in idea with confirmation → title updated; discussion summary with exact counts; Explain similar ideas; Plan tasks opens the AI Task Creator with the idea; proposal → prefilled project form; Ask AI → configuration preview → builder review; Add AI insights → generated XLSX with insights stored and shown in the viewer; live Overview insights (detailed + comparison) with evidence equal to the page figures; Settings → AI features save; 375 px dark without overflow. Found and fixed during the check: a 500 on a fresh database when two first reads raced to create the AI platform settings row (pre-existing engine bug), unpadded report request dialog, raw Markdown in Improve/Expand results.


## Intellix AI Task Creator (`backend/` + `web-frontend/`) (2026-12-03)

- **Status**: `COMPLETED` & `VERIFIED` (stand-in OpenRouter; live key and live microphone pending, AITC-001/002).
- **Verification**: **Backend**: `tsc --noEmit` (0), ESLint clean on `src/modules/ai` and `src/modules/tasks/ai`, unit `38/38` suites `364/364` PASS (new `ai-task-drafting.spec.ts` 11/11), integration `7/7` `33/33` PASS, PostgreSQL E2E on `task_management_ai_test`: `ai-task-creator` `11/11` and `ai-engine` `36/36` PASS (rerun after the last edit), `team-access` + `cross-tenant-security` PASS, `tasks-postgres` 1 pre-existing failure unrelated to AI (QA-003); `contracts/api/openapi.json` re-exported. **Web**: `tsc --noEmit` (0), `npm test` `146/146` PASS (new `ai-task-creator.test.ts` 6/6), production `next build` in a separate dist dir (73/73 pages). **Browser** (isolated API :4105 and web :3105 on `task_management_ai_test`, OpenRouter stand-in on :4199): Tasks page entry, uploaded WAV with playback progress → Transcribe → editable transcript, multi-task drafting with unmatched names reported, review cards, AI Improve with Undo, Generate checklist and subtasks, selective regenerate keeping other fields, server check → confirm → 3 tasks created and listed, close-with-drafts confirmation, Add Task modal prefill, 375 px dark without overflow. Found and fixed during the check: draft caching returned the same answer on redraft, regeneration failed when a model returned extra tasks, and the task table widened every page (TASKS-UI-002).

## Intellix AI Engine (`backend/`) (2026-12-03)

- **Status**: `COMPLETED` & `VERIFIED` (stand-in OpenRouter; live key run pending, AI-001). No UI yet.
- **Scope**: central OpenRouter engine for generation, rewriting, summarisation, translation, structured extraction and speech-to-text; live catalog and prices; model selection, fallback, routing, retries, timeouts; prompt versions; cache; rate limits; budgets; cost ledger; sealed keys; RBAC and workspace isolation. See `docs/product/AI_ENGINE.md`.
- **Verification (post-final-edit)**:
  - **Backend**: `tsc --noEmit` (0), `nest build` (0), ESLint clean on `src/modules/ai` (one commented `any` for raw provider JSON), unit `37/37` suites `353/353` PASS (new `ai-engine.spec.ts` 23/23), integration `7/7` `33/33` PASS, PostgreSQL E2E `ai-engine.e2e-spec.ts` `36/36` PASS on `task_management_ai_test` against a local OpenRouter stand-in, regressions `team-access` + `saas-platform` + `integrations-hub` `93/93` and `cross-tenant-security` `11/11` PASS; migration applied from scratch (no drift on AI tables via `prisma migrate diff`) and to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported (26 AI endpoints).

## Integrations Hub (`backend/` + `web-frontend/`) (2026-12-02)

- **Status**: `COMPLETED` & `VERIFIED` (live third-party credentials pending, HUB-001).
- **Scope**: Google Calendar (personal), WhatsApp Business Cloud and SMTP (workspace-owned, routed with fallback), MCP client and Intellix.Bot MCP server, Super Admin controls, activity logs, usage and cost.
- **Verification (post-final-edit)**:
  - **Backend**: `tsc --noEmit` (0), `nest build` (0), unit `36/36` suites `330/330` PASS (new `integrations-hub.spec.ts` 36/36), integration `7/7` `33/33` PASS, PostgreSQL E2E `integrations-hub.e2e-spec.ts` `23/23` PASS on `task_management_integrations_test` (local stand-ins for Google OAuth/Calendar, Meta Graph, a TLS SMTP server, and the MCP client against Intellix's own MCP server), regressions `notification-management` + `multi-login-http` + `cross-tenant-security` + `saas-platform` + `team-access` `132/132` PASS; migration from scratch on a new database, applied to `task_management_dev` and `task_management_test`; `contracts/api/openapi.json` re-exported.
  - **Web**: `tsc --noEmit` (0), `npm test` `140/140` PASS, offline-proxied `next build` (0).
  - **Browser** (isolated API :4105 and web :3105 on the integrations test database, test OTP, local addresses allowed): catalog in Personal and Business workspaces, SMTP drawer with a host that does not resolve (inline error), Intellix MCP token created and shown once, MCP server added by URL with bearer token → tested Healthy → 8 tools discovered switched off → `list_ideas` switched on and run, Connected, Activity logs, Settings, Super Admin overview / policies (SMTP cost saved with audit reason); 375 px dark without horizontal overflow; no console errors apart from moments the API was restarting. Found and fixed during the check: toggle knob outside its track, field errors not reaching the form (now the platform `fieldIssues` format), personal workspaces told to "turn on a module", MCP link opening the new-server form, chart line drawn across a single day, rate-limit field saving per keystroke, wrapping category tabs on mobile, a Google event id prefix outside the base32hex alphabet (caught by a unit test), and an invitation lookup that broke offline/mocked tests.

---

## Unified Authentication & Google Sign-In Upgrade (`backend/` + `web-frontend/`) (2026-12-02)

- **Status**: `COMPLETED` & `VERIFIED` (`mobile-frontend/` untouched / `BLOCKED` per `ISSUE-002`; mobile-ready REST API + `POST /auth/google/native` + OpenAPI & docs delivered).
- **Backend Additions**:
  - **Schema & Migration**: Added `displayName` and `avatarUrl` to `OAuthAccount` (`backend/prisma/schema.prisma`, migration `20261210000000_unified_auth_google_signin` applied cleanly to `task_management_dev` & `task_management_test`).
  - **Unified Google OAuth & Guided Linking**: Extended `GoogleOAuthService` & `GoogleController` (`POST /auth/google/native`, `POST /auth/google/link/challenge`, `POST /auth/google/link/confirm`) with Google OIDC/JWKS RS256 validation, profile picture sync, new-user mandatory WhatsApp OTP registration continuation (`REGISTER`), returning unverified-phone gating (`PHONE_VERIFY_GATE`), and proof-of-ownership `OAUTH_LINK_CHALLENGE` linking (never blind email auto-merging).
  - **Email + Password Registration & Mandatory Phone Engine**: Added `POST /auth/register/email-start`, `/email-verify`, `/phone-send`, `/phone-verify`, `POST /auth/phone-gate/send`, `/phone-gate/verify` in `AuthService` & `AuthController`, closed unverified-phone bypass in `/auth/register/verify` & `/complete`, enforced `403 PHONE_VERIFICATION_REQUIRED` for unverified non-`EXTERNAL_CLIENT`/non-`GUEST` sessions in `JwtAuthGuard`, and preserved email-only `GUEST` & `EXTERNAL_CLIENT` activation in `AccountActivationService`.
  - **Dynamic Runtime Policy & Super Admin Endpoints**: Added dynamic `auth.*` policy keys in `PlatformSettingsService` enforced across `PasswordService`, `OtpCryptoService`, `ChallengeService`, `SessionService`, and `LoginService`; registered AES-256-GCM encrypted `GOOGLE_OAUTH`, `INTELLIX_WHATSAPP`, and `TRANSACTIONAL_EMAIL_SMTP` runtime integrations + live probes in `PlatformIntegrationsService`, `IntellixService`, and `EmailService`; added `GET/PUT /platform/auth-settings` and `GET /platform/auth-logs` (`SecurityEvent` + failing IP summary + session/suspension actions) in `OperationsService` & `PlatformController`.
  - **Reliability Fix**: Implemented `SecurityEventService.onModuleDestroy()` to drain in-flight background security alert dispatches prior to `PrismaService.$disconnect()`, eliminating Jest teardown `PrismaClientInitializationError` in offline-DB E2E runs; made `ChallengeService.isLiveWhatsAppConfigured()` / `isChannelAvailableAsync()` resilient to sync test doubles.
- **Web Frontend Additions**:
  - Updated `/login`, `/register`, `/auth/callback`, `/terms` & `/privacy` (consolidated cleanly under `(public)/`), `CountrySelect` (searchable country dial codes), `GoogleSignInButton`, and dynamic `passwordStrength()` hints (`auth-helpers.ts`, `fields.tsx`, `auth.api.ts`, `account.api.ts`).
  - Built `PersonalAccountSecurityPanel.tsx` embedded inside `/settings?tab=security` alongside Workspace Sign-In Policy (`Account & Workspace Settings`), enhanced `SecurityTabs.tsx`, and added fail-safe `atmp:phone-verification-required` interception in `client.ts` & `ProtectedRoute.tsx`.
  - Built `/super-admin/authentication` (`AuthenticationPage` in `web-frontend/src/components/admin/pages/authentication.tsx`) wired into `navigation.ts` & `super-admin/[[...section]]/page.tsx`.
- **Verification (Post-Final-Code-Edit)**:
  - **Backend**: `npm run typecheck` (`0`), `npm run test:unit` (`34/34` suites, `281/281` PASS), `npm run test:integration` (`7/7` suites, `33/33` PASS), `npm run build` (`0`), `npm run openapi:export` (`contracts/api/openapi.json` synced), PostgreSQL/HTTP E2E (`multi-login-http` `46/46` PASS cleanly in 31.9s, `people-accounts` `31/31` PASS, `auth` `3/3` PASS, `saas-platform` `56/56` PASS).
  - **Web Frontend & Headless Chrome CDP**: `tsc --noEmit` (`0`), `npm test` (`31/31` suites, `140/140` PASS incl. `unified-auth-google.test.ts`), `npm run build` (`0` across all routes), live daemons `:4000` (`task-5458`) + `:3000` (`task-5459`), headless Chrome CDP verified Desktop (`1440px`) + Mobile (`390px`) & Light (`rgb(250, 250, 250)`) + Dark (`rgb(20, 20, 21)`) modes across `/login`, `/register` (incl. country search interaction), `/terms`, `/privacy`, `/forgot-password`, WhatsApp OTP login, `/account`, `/settings?tab=security` (all 5 subtabs), and fail-closed `/super-admin/authentication` access gate (`0` console errors, `0` page errors, `0` HTTP 5xx, `0` horizontal overflow).

---

## Enterprise Projects Module Redesign & Polish (`backend/` + `web-frontend/`) (2026-12-02)

- **Status**: `COMPLETED` & `VERIFIED` (`mobile-frontend/` untouched / `BLOCKED` per `ISSUE-002`).
- **Backend Additions**:
  - Added `projectType` (`ALL`/`CLIENT`/`INTERNAL`) filter to `ProjectListQueryDto` (`backend/src/modules/projects/dto/project.dto.ts`).
  - Added single-pass batched permission computation `ProjectAccessService.evaluateBatchPermissions()` (`backend/src/modules/projects/services/project-access.service.ts`) returning canonical `ProjectRoleType` + snake_case `ProjectAction` matrix (`edit_project`, `manage_members`, `manage_settings`, `archive_project`, `delete_project`, `view_reports`).
  - Extended `ProjectsService.listProjects()` (`backend/src/modules/projects/services/projects.service.ts`) with batched queries for `activeTaskCount`, `overdueTaskCount`, `pendingApprovalCount` (task approvals + `ClientApproval`), `milestoneCount`, `completedMilestoneCount`, `nextMilestone`, `milestones`, and `latestActivity` + unit coverage in `backend/test/unit/advanced-projects.spec.ts`.
- **Frontend Additions & Redesign**:
  - Added `ProjectEmblem.tsx` (custom SVG architectural presets + configured project emoji renderer, status/priority/visibility/deadline/activity formatters), `ProjectTeamModals.tsx` (`ManageProjectMembersModal`, `ManageProjectDepartmentsModal`), and `ProjectCard.tsx` (white-themed enterprise card with neutral zero-task display `"No tasks yet"`, milestone/approval/overdue counts, schedule + next milestone, member roster popover, progressive tag disclosure).
  - Rebuilt `ProjectActionMenu.tsx` (portal-positioned, viewport-aware flip, keyboard arrow navigation, nested `Change status` & `Change visibility` flyout submenus, snake_case `ProjectAction` gating, non-blocking `ArchiveProjectModal` / `IncompleteTasksCompletionModal`), upgraded `ProjectLifecycleModals.tsx` & `ProjectFormModal.tsx`, redesigned `web-frontend/src/app/projects/page.tsx` (6 clickable KPI cards, Primary tabs + `More views` menu, instant search, Filters drawer w/ active filter chips, per-workspace `localStorage` persistence, sortable `Table`, DnD `Kanban`, `Timeline` w/ milestone diamonds & `Today` marker, `Archived` restore, and Templates picker), and polished `web-frontend/src/app/projects/[projectId]/page.tsx` + project tabs (`ProjectOverviewTab.tsx`, `ProjectMilestonesTab.tsx`, `ProjectTimelineTab.tsx`, `ProjectActivityReportsSettingsTabs.tsx`, `ProjectFilesTab.tsx`, `ProjectCommentsTab.tsx`, `ProjectPeopleTab.tsx`).
- **Verification**:
  - Backend: `npm run typecheck` (`0`), `jest test/unit/r2-streaming-security.spec.ts test/unit/advanced-projects.spec.ts` (`2/2` suites, `14/14` PASS), `npm run build` (`0`), `npm run openapi:export` (`contracts/api/openapi.json` synced), `npm run test:integration` (`7/7` suites, `33/33` PASS). (Full 34-suite concurrent run `task-4199` passed 33/34 suites `278/280`, with isolated `r2-streaming-security.spec.ts` passing `2/2` cleanly outside worker CPU contention.)
  - Web Frontend & Chrome CDP: `tsc --noEmit` (`0`), `npm test` (`30/30` suites, `136/136` PASS), offline-proxied (`127.0.0.1:1`) `next build` (`0`), restarted `:4000` (`dist/main`) & `:3000` (`next start`), headless Chrome CDP verified Grid (`12`-item contextual menu + nested submenu), Table, Kanban, Timeline, Filters, `/projects/[projectId]`, Light & Dark modes, and `1440px` / `768px` / `390px` viewports (`0` console/page/500 errors, `0` horizontal overflow).

## Workspace Pages Unslop & SVG Architecture (`web-frontend/`) (2026-12-02)

- **Status**: `COMPLETED` & `VERIFIED` (Web Frontend only; `backend/` untouched; `mobile-frontend/` `BLOCKED` / `ISSUE-002`).
- **Delivered**:
  - Created reusable hairline inline SVG schematic library `web-frontend/src/components/ui/EmptyIllustration.tsx` (`13` workspace domain variants + `EmptyStatePanel`).
  - Redesigned & polished `today`, `upcoming`, `projects`, `calendar`, `ideas`, `checklists`, `templates`, `people`, `departments` (`page`, `DepartmentCard`, `DepartmentModals`), `clients`, `workload`, `reports/analytics`, `ReportCenter.tsx` empty states, `automations`, `archive`, and `trash` onto unified Light/Dark Graphite surfaces, sentence-case typography, `tabular-nums`, keyboard-accessible controls, `<Skeleton>` loading states, and error retry banners.
  - Fixed Light-only `bg-white`/`slate-*` dark-mode breakage in `departments`, modal `useEffect` stale-state sync in `DepartmentModals.tsx`, hand-rolled modal traps in `automations/page.tsx`, and blocking `window.prompt()`/`alert()` dialogs in `templates/page.tsx`, `projects/page.tsx`, and `reports/analytics/page.tsx`.
- **Verification**: `tsc --noEmit` (`0`), `npm test` (`30/30` suites, `136/136` PASS), offline-proxied `next build` (`69/69` routes), `17/17` live HTTP `200`, headless Chrome CDP Light/Dark + Desktop/Mobile checks (`0` console/page/500 errors, `0` horizontal overflow).

## IntellixBot Master Fixation — Part 03B (Phases 17–20) (2026-12-02)

- **Status**: `COMPLETED` & `VERIFIED` — **Final Acceptance Gate: `CONDITIONALLY READY — LIMITATIONS DOCUMENTED`** (`mobile-frontend/` untouched / `BLOCKED` per `ISSUE-002`; Section 21 & Section 22 captured as design-only proposals).
- **Phase 17 — Global Bug Fixation & Final Code Quality Audit**:
  - Reviewed `210` tracked modified files & `114` untracked files: zero `console.log`/`debugger`/`TODO`/`TaskFlow` runtime leftovers, zero `$queryRawUnsafe`/`$executeRawUnsafe`, all 9 scheduled timers verified cleaning up in `onModuleDestroy`, and all 6 non-class-guarded controllers verified intentionally public/HMAC-protected/method-guarded (`@PlatformController()`).
  - Fixed **`OUTBOX-001` (`P2`)** in `backend/src/modules/events/services/outbox.service.ts` (single-flight `inFlight` serialization preventing premature `0` returns during overlapping background timer ticks; regression test added in `backend/test/unit/realtime-notifications.spec.ts`).
  - Fixed **`ASSET-001` (`P2`)** in `web-frontend/src/app/workspaces/page.tsx` & `web-frontend/src/app/client-portal/page.tsx` (replaced raw `<img>` tags on uploaded `workspace.logoUrl` with `<AssetImage fallback={...} />` so Bearer-protected `/api/v1/files/assets/...` logos load reliably and fail gracefully).
  - Removed stale `.next-onboarding/types/**/*.ts` entry from `web-frontend/tsconfig.json`.
  - Audited added backend packages (`pdfkit@0.17.2` `MIT`, `@types/pdfkit@0.17.7` `MIT`, `@fontsource/noto-sans*` `5.3.0` `OFL-1.1`) — all actively used by `report-pdf.ts` (`DEC-054`/`DEC-068`); `web-frontend/package.json` added `0` packages.
  - Re-ran post-final-edit **Phase 17.8 Benchmark** (`report-audit-branding.e2e-spec.ts`): `[BENCHMARK_TIMINGS] insightsOverviewMs=1280 xlsx5500Ms=2781` (vs original `3,440 ms` / `2,007 ms` baseline), Summary PDF succeeded (`COMPLETED`), Detailed PDF `> 5,000` limit enforced (`FAILED`).
- **Phase 18–20 — Documentation, Future Proposals, Acceptance & Final Verification**:
  - Created Section 21 design proposal `docs/architecture/SUPER_ADMIN_SYSTEM_HEALTH_PROPOSAL.md`, refined Section 22 `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md`, updated `docs/architecture/REPORT_CENTER.md` and `docs/development/{TESTING_STRATEGY,ENVIRONMENTS}.md`, and synchronized all `.ai/` memory & `CHANGELOG.md`.
  - **Post-Final-Edit Suite Totals**: Backend `prisma validate`, `prisma generate`, `tsc --noEmit` (`0`), `nest build` (`0`), `contracts/api/openapi.json` synced; Unit `34/34` (`279/279` PASS); Integration `7/7` (`33/33` PASS); PostgreSQL E2E `18/19` (`356/357` PASS — pre-existing `QA-001` `app.e2e-spec.ts` `3/4`; `approvals.e2e-spec.ts` passed `54/54` cleanly); Web `tsc --noEmit` (`0`), Unit `30/30` (`136/136` PASS), offline-proxied `next build` (`69/69` routes), Chrome CDP `BROWSER_E2E_ALL_PASSED` across 7 viewport checks & Light/Dark modes (`0` console/page/500 errors).

## IntellixBot Master Fixation — Part 03A (Phases 14–16) (2026-12-02)

- **Status**: `COMPLETED` & `VERIFIED` (Phases 14–16 only; stopped cleanly before Part 03B `Phases 17–20`; `mobile-frontend/` remains `.gitkeep` / `BLOCKED` per `ISSUE-002`).
- **Phase 14 — Complete Application Regression Testing**:
  - **Root-Cause Fixes**:
    - `backend/src/modules/ideas/services/idea-core.service.ts` (`QA-002`): Aligned `dispatchIdeaEvent()` onto canonical registry event keys (`idea.converted_to_task`, `idea.comment.added`, `idea.user.mentioned`, `idea.rejected`, `idea.status.changed`), populated `comment_preview`/`idea_status`/`task_title`, and forwarded `legacyType` metadata; added `jest.setTimeout(60_000)` to `backend/test/e2e/ideas.e2e-spec.ts` -> **`8/8` PASS**.
    - `web-frontend/src/components/layout/Header.tsx`: Fixed `tablet_768` (`768x1024`) horizontal overflow (`922px` -> `768px`) via responsive search input sizing (`w-28 sm:w-44 md:w-36 lg:w-56 xl:w-64`), `hidden lg:inline` on user display name/chevron, and `min-w-0` container constraint.
  - **Backend Post-Final-Edit Checks**: `prisma validate`, `prisma generate`, `tsc --noEmit` (`0`), `nest build` (`0`), OpenAPI export (`contracts/api/openapi.json`), Unit `34/34` suites (`278/278` PASS), Integration `7/7` suites (`33/33` PASS), PostgreSQL E2E `18/19` suites (`356/357` PASS — only pre-existing `QA-001` `app.e2e-spec.ts` line 73 `"Phase 1"` assertion fails `3/4`; note `approvals.e2e-spec.ts` experienced one async outbox timing flake `53/54` before passing `54/54`). Baseline `backend` `npm run lint` fails with `11,446` pre-existing errors.
  - **Frontend & Browser Post-Final-Edit Checks**: `tsc --noEmit` (`0`), Unit `30/30` suites (`136/136` PASS), offline-proxied (`127.0.0.1:1`) `next build` (`69/69` routes), `npm run lint` unconfigured interactively; headless Chrome CDP (`BROWSER_E2E_ALL_PASSED`) verified Dark & Light themes, keyboard navigation, zero console/page/500 errors, CORS `Content-Disposition` CSV download, live Site Admin branding (`IntellixBot`), and zero horizontal overflow across all 7 viewport checks (`mobile_360`, `mobile_390`, `tablet_768`, `laptop_1366`, `desktop_1920`, `ultrawide_2560`, `reports_mobile_360`).
- **Phase 15 — Complete Export File Integrity Verification**:
  - **Fixes**: Reused `neutraliseFormula` inside `backend/src/modules/reports/services/report-export.helper.ts` (closing leading-space/tab/full-width `＝` spreadsheet formula injection in legacy exports, covered in `report-accuracy-timezones.spec.ts`) and added `Content-Disposition` to `exposedHeaders` in `backend/src/main.ts`.
  - **Artifacts Verified (`verify_exports.ts` + `pdf2png.swift`)**: Strict RFC-4180 CSV parser (BOM, CRLF, embedded quotes/newlines, `Asia/Kolkata` wall clock `2026-12-01 20:00`, `null -> ''`, injection payloads neutralized); ExcelJS workbook reload (3 sheets `Report`/`Summary`/`Report information`, native `number`/`0.0"%"`/`[h]:mm:ss`/`yyyy-mm-dd hh:mm`, `'Not available'` on null denominator, `IntellixBot` branding); PDF 0–5,000-row scaling (`193` pages / `565,006 B` / `1,408ms` / `422 MB` RSS) & CoreGraphics PNG visual inspection across 22+ scripts and Site + Workspace 48×48 binary PNG logos (`REPORT-012` resolved; unbundled Cherokee `ᏣᎳᎩ` falls back honestly to `?` in PDF while preserved in CSV/XLSX).
- **Phase 16 — Production Deployment Readiness**:
  - **Fixes & Ops Artifacts**: Added `COPY assets ./assets/` & runner `COPY --from=builder ... ./assets` in `backend/Dockerfile`, documented missing WhatsApp/Maps env vars in `backend/.env.example`, created `web-frontend/.env.example`, authored `docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, and aligned health probe paths (`/api/v1/health/live`, `/api/v1/health/ready`) in `docs/development/DEPLOYMENT_STRATEGY.md`.
  - **Verified**: `validateEnvironment()` fail-closed production secret/MFA/CORS checks; isolated `NODE_ENV=production` `dist/main` + `next start` smoke (`503` DB-down, `200` health/site/SSR, `404` Swagger, `401` unauth report access, Helmet security headers, foreign CORS rejection, dual `SIGTERM` exit in `41ms`, unauthorized report worker job fail-safe); isolated `task_management_backup_verify` transactional DB backup-drop-migrate-restore FK integrity test (OS `pg_dump` CLI & Docker daemon not installed on host); `npm audit --omit=dev` baseline (`17` backend moderate/high, `5` frontend high/critical).

## IntellixBot Master Fixation — Part 02 of 03 (Phases 07–13) (2026-12-02)

- **Status**: `COMPLETED` & `VERIFIED` (Backend + Web Frontend; `mobile-frontend/` remains `.gitkeep` / `BLOCKED` per `ISSUE-002`; Sketch Idea Canvas delivered strictly as design proposal `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md`; stopped cleanly before Part 03 `Phase 14`).
- **Phase 07–08 — Analytics Accuracy, Timezone Parity & Zero Fake Metrics**:
  - Unified `backend/src/modules/reports/services/report-query-engine.service.ts` onto shared `resolvePeriod()` half-open `[startDate, endDate)` IANA timezone windows (`gte`/`lt`), `sumTime()` deduplicated approved session durations, `this.within(scopeInfo, ...)` scope boundaries (including project analytics), `null` zero-denominator rates (never fake `100%`), `WeakMap` employee grouping, raised `limits.insightTasks()` limits, and strict 15-preset `@IsIn(REPORT_DATE_PRESETS)` validation (`report.dto.ts`).
  - Added `parentDepartmentId` propagation in `report-insights.service.ts` (`namesOf('DEPARTMENT')`) so `isBelow()` includes child & grandchild departments (`DEPARTMENT_SUMMARY` & `departments` view).
  - Replaced hardcoded `sampleReportRows` (`685h 15m`, `96.3%`, `EMP-001`) and fake timer export in `web-frontend/src/app/attendance/reports/page.tsx` with live `hrApi` (`listEmployees`, `listAttendance`, `listLeaveRequests`) aggregation, honest `N/A` punctuality on zero check-ins, and formula-neutralized CSV download; updated `web-frontend/src/app/reports/analytics/page.tsx` (`null` -> `'N/A'`, 15 presets, `AbortController`).
- **Phase 09–10 — Export Authorization, Tenant Isolation, R2 Streaming & PG Indexing**:
  - Fixed `REPORT-003` in `reports.service.ts` (`runScheduleNow()` executes `exportReport` per authorized `targetUserId` rather than `delete scheduledFile.userId`), tightened `assertExportPermission()` (strict `REPORTS_EXPORT[_*]` without `REPORT_MANAGE`/`TASK_EXPORT`/`PROJECT_EXPORT` bypass), hardened `getExportDownload()` & `downloadExport` response headers, prevented `sharedWithUserIds` from bypassing `visibility: 'PRIVATE'`, and scoped `listSchedules()`/`listScheduleDeliveries()`.
  - Fixed `REPORT-005` in `cloudflare-r2.driver.ts` + `integration-crypto.util.ts` (`unsignedPayload` disk-to-network `fs.createReadStream` upload & `Readable.fromWeb` download; `0` `readFile` calls).
  - Optimized SQL & added migration `20261209000000_report_performance_indexes` (4 additive `CREATE INDEX IF NOT EXISTS` composite indexes); rewrote `ReportAccessService.assertContents()` using `(SELECT DISTINCT ...)` (`Index Only Scan` vs global `Seq Scan` verified on 50k rows); removed duplicate predicate in `report-scope.service.ts` and empty `ids` query in `generated-reports.service.ts`.
- **Phase 11–13 — Worker Fencing, Migrations & Frontend Contract Sync**:
  - Added atomic `assertAndExtendInTx` (`FOR UPDATE` on `id`, `lock_token`, `status = 'RUNNING'`) around initial cleanup, `stage()`, and every `generatedReportRow.createMany` batch in `report-generation.service.ts`, plus atomic retry-backoff reset transaction in `report-worker.service.ts`.
  - Verified clean from-scratch deployment (`27/27` migrations on disposable `task_management_mig_clean_test`, rollback DDL `DROP INDEX IF EXISTS`, then dropped), populated `task_management_dev` deployment (0 row loss across existing records), and `contracts/api/openapi.json` sync.
  - Added caller `AbortController` `REQUEST_ABORTED` (`isRequestAborted`) handling across `client.ts`, `report-center.api.ts`, `reports.api.ts`, `ReportBuilderModal.tsx`, `InsightPage.tsx`, `ReportCenter.tsx`, `ReportViewer.tsx`, `ReportBuilder.tsx`, plus shared `CustomFieldFilterList` in `parts.tsx`.
- **Section 14 — Sketch Idea Canvas Proposal**: Authored design-only proposal `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md` (`NOT_IMPLEMENTED` pending owner approval).
- **Verification (Post-Final-Edit)**: Backend `tsc --noEmit` (`0`), `nest build` (`0`), OpenAPI exported (`contracts/api/openapi.json`), Backend Unit `34/34` suites (`277/277` PASS), Backend PostgreSQL E2E `7/7` suites (`137/137` PASS across `report-worker-reliability` `3/3`, `report-center` `31/31`, `report-insights` `17/17`, `report-audit-branding` `5/5`, `cross-tenant-security` `11/11`, `saas-platform` `56/56`, `team-access` `14/14`); Web `tsc --noEmit` (`0`), Web Unit `30/30` suites (`136/136` PASS), `next build` (`69/69` routes); `mobile-frontend/` untouched (`.gitkeep`).

## IntellixBot Master Fixation — Part 01 of 03 (Phases 01–06) (2026-12-02)

- **Status**: `COMPLETED` & `VERIFIED` (Backend + Web Frontend; `mobile-frontend/` remains `BLOCKED` pending official Mobile Master Prompt; stopped cleanly before Part 02 `Phase 07`).
- **Phase 02 (`REPORT-013`) — Self-Hosted Fonts & Offline Production Build**:
  - Replaced external `next/font/google` fetches in `web-frontend/src/app/layout.tsx` with `next/font/local` loading bundled SIL `OFL-1.1` `.woff2` weights in `web-frontend/src/app/fonts/` (`IBM Plex Sans` 400/500/600/700, `JetBrains Mono` 400/500/600). Zero Google Fonts URLs remain in `web-frontend/src/`. Offline-proxied (`HTTP_PROXY=http://127.0.0.1:1 HTTPS_PROXY=http://127.0.0.1:1`) `next build` succeeded cleanly (`71` routes).
- **Phase 03 (`REPORT-014`) — Subscription Expiration Reminder Dispatch**:
  - Fixed `NotificationDeliveryService` (`legacyType` mapping & `P2002` idempotency guard), `MeteringService.notifyOwner()` (`plan_name`, `expiry_date`, `bypassQuietHours`), `SubscriptionsService.endingSoon()` (cursor pagination, `deletedAt: null`, `cancelAtPeriodEnd: false`), `SaasSchedulerService.remind(now)` (local timezone date formatting), and `NotificationEngineService` deferred quiet-hour replay guard. `saas-platform.e2e-spec.ts` and `notification-management.e2e-spec.ts` pass end-to-end.
- **Phase 04 (`REPORT-009`) — Unified Multilingual UTF-8 PDF Export**:
  - Bundled 28 static SIL `OFL-1.1` font files + `SIL-OFL-1.1.txt` in `backend/assets/fonts/` covering Latin, Greek, Cyrillic, Arabic (with LTR preservation for Eastern Arabic numerals & RTL bracket mirroring), Hebrew, 7 Indic scripts (`Devanagari`, `Bengali`/Assamese, `Gujarati`, `Oriya`, `Tamil`, `Telugu`, `Kannada`, plus `fontkit`-compatible `AnekGurmukhi` and `AnekMalayalam`), CJK (`SC`/`TC`/`JP`/`KR`), Math, Symbols, and Emoji cluster matching.
  - Upgraded `backend/src/modules/reports/center/report-pdf.ts` (`Intl.Segmenter` grapheme wrapping, `generateUnicodeReportPdfBuffer`) and unified legacy PDF export (`backend/src/modules/reports/services/report-export.helper.ts`, `reports.service.ts`) + billing invoice PDFs (`backend/src/modules/saas/customer/portal.service.ts`). Visually verified real CoreGraphics PNG renders across 20+ scripts (`0` glyph fallback `?`).
- **Phase 05 (`REPORT-015`) — Interactive Chrome 158 Audit & Production Bug Fixes**:
  - Audited rendered app in headless Chrome 158 against live compiled backend & isolated storage across Dark/Light themes, 6 viewports (`360x800`–`2560x1440`), keyboard navigation, Workspace isolation, Employee private scoping, Client Portal isolation, Report Builder (7-step + live Worker), Viewer, Search/Archive/Restore, Downloads, and Site Admin live rebranding (`0` console/page/network/500 errors).
  - Fixed `/analytics` `400 VALIDATION_FAILED` + React `f.map is not a function` crash + `trackedHours` mismatch (`analytics.dto.ts` `RANGE_ALIAS`, `analytics.service.ts` workspace/date time filter, `web-frontend/src/lib/analytics/normalize.ts` + `analytics.api.ts`), restored `PermissionKey.ANALYTICS_READ` + `ProjectAccessService` + `getEffectiveScope` in `AnalyticsService` / `AnalyticsModule`, fixed dark-mode `@media print` `--*-rgb` tokens (`globals.css`), and fixed Super Admin notification filter grid overflow (`notification-management.tsx`).
- **Phase 06 (`IntellixBot`) — Platform-Wide Dynamic Branding Consistency**:
  - Replaced stale `TaskFlow` runtime defaults across `auth.config.ts`, `env.validation.ts` (removed hardcoded default initializer so `AUTH_MFA_ISSUER` does not shadow live branding in `MfaService`), `.env.example`, `account-notice.service.ts`, `notification-{engine,template,delivery,provider}.service.ts`, `(auth)/login/page.tsx`, `settings/page.tsx`, and `notification-management.tsx` (`SmtpSection`), with E2E verification under live `'AcmePulse'` and `'NovaPulse'` rebrands.
- **Verification (Post-Final-Edit)**: Backend `prisma validate`, `tsc --noEmit` (`0`), `nest build` (`0`), `contracts/api/openapi.json` exported; Backend Unit `31/31` (`264/264`); Backend Integration `7/7` (`33/33`); Backend E2E `9/9` suites (`185/185` across `team-access`, `report-audit-branding`, `report-center`, `report-insights`, `saas-platform`, `notification-management`, `multi-login-http`, `cross-tenant-security`, `auth`); baseline `app.e2e-spec.ts` `3/4` (`QA-001` known pre-existing); Web `tsc --noEmit` (`0`), Web Unit `30` suites (`136/136`), offline-proxied `next build` (`71` routes), `mobile-frontend/` untouched (`BLOCKED`).

---

## Dashboard and tasks refinement (2026-12-02)

- **Status**: `IMPLEMENTED` (web only, not committed). No backend, schema or API changes.
- **Changed**: Tasks and My tasks get headline figures (open, overdue, awaiting approval, completed; each filters the list), underline scope tabs, quiet status filter, sentence-case table headers, priority as text, due dates as Today/Tomorrow/7 Dec in the task timezone, relative "updated", skeleton loading, empty states that say why, error with retry, a toast on create and save. My tasks opens on "Assigned to me". Add New Task: subtasks out of "More options", inline title validation instead of a disabled button, Escape closes the open picker before the dialog, one picker open at a time, quiet labels. Dashboard: action center as one list, flat rows instead of cards in cards, priority as text, readable reasons and dates, duplicate role badge removed, chart dates as "2 Dec". Shared formatting in `web-frontend/src/lib/tasks/task-format.ts`.
- **Fixed**: dashboard and getting-started checklist ignored edits and deletions (listened to creation only); Columns menu never closed on outside click; sort headers showed no direction; status text wrapped onto two lines.
- **Verification**: web type check, 136/136 unit tests, production build; browser on an isolated database with demo data: 19-step click audit with no console errors or failed requests, a full create with assignee, project, priority, due date, subtasks, attachment and description checked in the database, live update across sessions over the socket, 375 px dark and 1440 px light without horizontal overflow.
- **Dashboard overdue (DASH-001, resolved)**: overdue and due-today count every date and keep the other filters, in all perspectives; backend `withCurrentDueCounts`, unit test `dashboard-current-due.spec.ts`.
- **Open**: creating a task took 1.5 to 2.8 s on the server under a machine load of about 22 (PERF-001).

## Onboarding flow (2026-12-01)

- **Status**: `IMPLEMENTED` (not committed). Migration `20261208000000_user_onboarding` (additive) is applied to development, test and approval test databases. The backend on port 4000 must be restarted to serve the new endpoints.
- **Added**: server-driven, resumable onboarding with owner, member and personal tracks; join by invitation or link; logo, business, departments, invitations with roles; first task or project; dashboard checklist computed from data; `/me/onboarding` API; `docs/architecture/ONBOARDING.md`.
- **Changed**: invited and owner-added people get the short member path at first sign-in (before, activation marked onboarding as complete); `POST /users/me/onboarding` creates its workspace through `WorkspacesService`, once; the browser-only dashboard checklist was replaced.
- **Fixed in existing code**: onboarding created a new workspace on every call, ignored the workspace limit and completed even when creation failed; two first requests could create two personal workspaces; uploaded logos and photos never displayed (private files in plain `<img>`); protected pages flashed before the onboarding redirect; an uploaded photo blocked saving the profile form.
- **Not built**: mobile app (`mobile-frontend/` is empty and `BLOCKED`); responsive web and the client-neutral API cover it. Live email and WhatsApp delivery was not exercised (no credentials); undelivered invitations offer a link.
- **Verification**: Backend type check 0 errors; unit and integration 295/295; `onboarding.e2e-spec.ts` 36/36; all other E2E suites pass except QA-001 and QA-002 (4 known checks); web 131/131, type check, production build; browser check on an isolated database (owner, member, link join, accept link; 320, 375, 768, 1360 px; light and dark).

## Task approvals and workflow automation (2026-12-01)

- **Status**: `IMPLEMENTED` (not committed). Migration `20261206000000_approval_workflow_automation` applied to development, test and `task_management_approval_test`. Backup before: `~/.atmp-postgres/backups/before-approval-engine-*.json`.
- **Added**: versioned approval rules (basic levels and visual workflow, one engine), conditions, scopes, 7 checkpoints, approver resolution with fallbacks, votes, delegation, deadlines and escalation, revisions with snapshots, post-approval actions, simulator, templates, inbox, review panel, task section, reports with CSV, audit, organizational hierarchy (department, project and reporting positions), client review through the portal, 16 permissions, task category.
- **Fixed in existing code**: owners could decide every request; anyone could list all approval requests; concurrent decisions were not locked; a deadline or a missing approver fell back to the owner silently; team approval skipped client approval; tasks could be created, duplicated or moved to a completed status past their approval; bulk assignment skipped checks; approval notifications linked to the task ID; failed outbox handlers were never retried and interrupted ones never resumed; dashboard queues showed everybody's approvals.
- **Changed policy**: managers no longer hold `approval.manage`. `requiresApproval` on a task is set by hand or on submission; rules are evaluated when work is submitted.
- **Not built**: mobile app (`mobile-frontend/` is empty and `BLOCKED`); the API and responsive web cover it. Live SMTP, WhatsApp and push sending was not exercised.
- **Verification**: backend unit 259/259; `approvals.e2e-spec.ts` 54/54; other E2E suites pass except QA-001 and QA-002; web 121/121, type check, production build; browser check on an isolated database (team lead, owner; 1360 and 375 px, dark dialog).
- Read first: `docs/architecture/APPROVAL_ENGINE.md`.

---

## Reports Module Audit, Analytics Hardening & Dynamic Website Branding (`IntellixBot`) (2026-12-01)

- **Status**: `COMPLETED` & `VERIFIED` (Backend + Web Frontend; `mobile-frontend/` remains `BLOCKED` pending official Mobile Master Prompt). Migration `20261207000000_report_branding_snapshot` applied to `task_management_dev` and `task_management_test`.
- **Site Admin Dynamic Website Branding (`IntellixBot`)**:
  - Updated `PlatformSettingsService` default `'branding.appName'` to `'IntellixBot'` while preserving custom DB values and adding validation in `OperationsService` (`checked()`) rejecting blank/oversized/control-character branding values.
  - Added additive `GeneratedReport.brandingSnapshot` column so historical generated reports retain their snapshotted website & workspace branding when Site Admin renames the website, while newly generated/regenerated reports and live viewers dynamically reflect updated Site Admin branding.
  - Strictly separated Website Branding (`IntellixBot` / `branding.appName`, `siteLogo`, `branding.tagline`) from Workspace Branding (`workspace.name`, workspace logo) across PDF exports (`report-pdf.ts`, `report-export.helper.ts`), XLSX workbooks (`report-exporters.ts`), Report Viewer + Information panel + Print iframe (`ReportViewer.tsx`), legacy `/reports/analytics`, `layout.tsx`, `AuthShell.tsx`, `PublicShell.tsx`, and `saasApi` (`no-store` + cache invalidation).
- **Security, Counts, Queries & UI Fixes**:
  - Fixed `ReportAccessService.canExport()` so `PDF` requires `REPORTS_EXPORT_PDF`, `XLSX` requires `REPORTS_EXPORT_XLSX`, and `CSV` requires `REPORTS_EXPORT_CSV`/`REPORTS_EXPORT` (verified in unit & E2E tests).
  - Fixed `GeneratedReportsService.listWhere()` and `summary()` to track all 9 dashboard summary counters accurately including `archived` (`COUNT(*) FILTER (WHERE g.archived_at IS NOT NULL)`), wired the 9th `Archived Reports` card in `ReportCenter.tsx`, and guarded Duplicate / Edit & regenerate against rapid clicks.
  - Hardened `ReportQueryEngineService` (`getOverviewAnalytics`, `getDepartmentPerformance`, `getEmployeePerformance`) and `ReportsService.assertExportPermission` to exclude `module = 'IDEA'` approvals and enforce `this.within(scopeInfo, ...)` scope boundaries.
  - Added `@media print` light-paper overrides in `globals.css`, dynamic website branding + accessible banner buttons in `reports/analytics/page.tsx`, and accessible inline validation replacing `alert()` in `ReportBuilderModal.tsx`.
- **Verification**: Backend `tsc --noEmit` (0) & `nest build` (0); OpenAPI exported (`contracts/api/openapi.json`); Backend reporting unit `2/2` (`19/19`); E2E: `report-audit-branding.e2e-spec.ts` `4/4` (`insightsOverviewMs=3440`, `xlsx5500Ms=2007`), `report-center.e2e-spec.ts` `31/31`, `report-insights.e2e-spec.ts` `17/17`, `team-access.e2e-spec.ts` `14/14`, `saas-platform.e2e-spec.ts` `54/55` (1 pre-existing unrelated `SUBSCRIPTION_ENDING` notification test failure); Web `tsc --noEmit` (0), unit tests `30/30` (`121/121`), live `:3000` SSR HTTP `200` on 6 routes, live `:4000` `/api/v1/health` `200` & `/api/v1/public/site` returning `appName: "IntellixBot"`.

---

## Dashboard, Sidebar & Top Navigation Unslop Redesign (2026-12-01)

- **Status**: `IMPLEMENTED` (Web Frontend UI & Design System; not committed). All routes, permissions (`hasPermission`, `canOpenRoute`, `isModuleEnabled`), workspace isolation, APIs, and business logic preserved untouched.
- **Design System & Primitives**:
  - Updated `web-frontend/src/app/globals.css`, `tailwind.config.js`, and `src/app/layout.tsx`: calibrated neutral Graphite light (`#fafafa`/`#ffffff`/`#f5f5f6` sidebar) & dark (`#141415`/`#19191b`/`#0f0f10` sidebar) color ramps with companion `--*-rgb` triplet variables for Tailwind opacity utilities (`/10`, `/20`, `/30`, `/70`), `IBM Plex Sans` + `JetBrains Mono` via `next/font/google`, static pre-hydration dark-theme init script, `color-scheme` support, `:focus-visible` & `forced-colors` outlines, and `prefers-reduced-motion` handling.
  - Aligned shared primitives (`Button.tsx`, `Card.tsx`, `Badge.tsx`, `Input.tsx`, `Avatar.tsx`, `Dialog.tsx`, `Skeleton.tsx`) and added portal-rendered accessible `Tooltip.tsx` (`role="tooltip"`, `aria-describedby`, Escape dismiss, viewport-clamped `position: fixed`).
- **Sidebar & Top Navigation Bar**:
  - Redesigned `Sidebar.tsx`, `ModuleSwitcher.tsx`, `WorkspaceSwitcher.tsx`, and `MobileNav.tsx`: `248px`/`64px` toggle with persisted collapse state in `localStorage`, single-line sentence-case group headers w/ hairline dividers, quiet active item highlight (`bg-sidebar-active` + `2px` accent indicator), fixed `16px` `1.5px`-stroke icon column, `tabular-nums` mono badges, portal tooltips on all collapsed controls, and accessible mobile drawer synced with the unified `h-14` `Header.tsx`.
  - Redesigned `Header.tsx`, `AppShell.tsx`, `CommandPalette.tsx`, `NotificationsPopover.tsx`, `AccountCenterModal.tsx`, and `AdminShell.tsx`: removed stacked mobile top bar and duplicate header switchers, added keyboard skip link (`#main-content`), concise `Workspace / Page` breadcrumb, crisp search/action controls, and unified `max-w-[1480px]` layout rhythm.
- **Dashboards & Workspace Views**:
  - Redesigned `web-frontend/src/app/dashboard/page.tsx`, `src/components/dashboards/{DashboardWidgetShell,DashboardViewSwitcher,DashboardQuickActions,DashboardFilterBar,SmartActionCenterWidget,CustomizableDashboardCanvas,DashboardRoleViews,DashboardCustomizationModals}.tsx`, `src/components/reports/ReportCharts.tsx`, `src/components/dashboards/DashboardCharts.tsx`, `src/app/dashboards/page.tsx`, and `src/app/analytics/page.tsx`: replaced heavy greeting headers, colored KPI icon boxes, hover scale transforms, `Sparkles`/emoji clichés, and hardcoded chart hex colors with typographic KPI cards, calm SVG velocity charts, segmented view/queue tabs, sentence-case tables/badges, and consistent `rounded-xl`/`rounded-lg` cards.
- **Verification**: Web `tsc --noEmit` (0 errors), `npm test` (`30/30` suites, `117/117` PASS), isolated `NEXT_DIST_DIR=.next-verify npm run build` (clean build across all routes, `tsconfig.json` restored clean), live `:3000` SSR HTTP `200` on `/dashboard`, `/dashboards`, `/analytics`, `/my-tasks`, `/projects`, `/attendance`, `/super-admin`, `/login`, and `:4000/api/v1/health` `200`. Live Chrome GUI visual click-through pending (`chrome_devtools` MCP timed out in session).

---

## Centralized Notification Management System (2026-12-01)

- **Status**: `IMPLEMENTED` (not committed). Migration `20261205000000_centralized_notification_management_system` applied to `task_management_dev` and `task_management_test`; live backend restarted on port `4000` and web frontend running on port `3000`. Mobile implementation (`mobile-frontend/`) remains `BLOCKED` pending Mobile Master Prompt; mobile push device-token REST endpoints, `atmp://` deep links, cross-device realtime sync, OpenAPI schema, and `docs/architecture/MOBILE_INTEGRATION_HANDOFF.md` are ready.
- **Added Backend**: Multi-channel `NotificationEngineService` (`IN_APP`, `EMAIL` via pure-Node RFC 5321/5322 `SmtpTransportService` w/ SSL_TLS/STARTTLS & multi-provider failover, `WHATSAPP` via IntellixAPI `https://crmapi.intellixapi.com/api/meta` configurable `v19.0`, `WEB_PUSH` VAPID & `MOBILE_PUSH` FCM/APNs guarded disabled until configured + client tokens exist); 21 new Prisma models + additive columns; `NotificationRegistryService` (78 extensible event definitions); `NotificationPolicyService` (Platform -> Workspace -> Scoped Rule -> User Preferences + Explicit Consent + IANA Quiet Hours); `NotificationRecipientService` (18 recipient roles, private project/idea isolation); `NotificationRuleService` & `NotificationEscalationService` (multi-level escalation + auto-resolve); `NotificationTemplateService` (HTML/text email wrapper, XSS-safe escaping, locked approved WhatsApp bodies); `NotificationDeliveryService` (PostgreSQL queue worker, backoff retries, digest summary, retention purge); `NotificationWebhookService` (`GET` plain-text challenge, `X-Hub-Signature-256` HMAC, monotonic `SENT -> DELIVERED -> READ`, `"STOP"` opt-out, email bounce); OTP `authentication_template` strictly isolated in `IntellixService` from notification kill switches and quotas; `PlatformNotificationsController`, `WorkspaceNotificationsController`, `NotificationWebhooksController`; domain module integrations (`LeaveService`, `TaskRemindersService`, `IdeaCoreService`, `AutomationsService`, `WorkspacesService`, `ReportGenerationService`, `ReportsService`, `TimeTrackingService`, `ChecklistsService`, `SessionService`, `EmailService`).
- **Added Web Frontend**: Super Admin `Notification Management` 14-section suite (`/super-admin/notification-management`), Workspace `Settings -> Notifications` 11-tab suite (`/settings?tab=notifications`, `/settings/notifications`) w/ Event Matrix & Rule Builder + Dry-Run Test, Account `Notifications` preferences (`/account?tab=notifications`), and upgraded `/notifications` center (`ARCHIVED` tab, search, cross-device realtime `notification.read`/`notification.updated` sync).
- **Verification**: Backend `nest build` (0 errors); OpenAPI exported (`contracts/api/openapi.json`); Backend Unit `30/30` suites (`237/237` incl. `notification-engine-core.spec.ts`); Backend Integration `7/7` suites (`33/33`); Notification E2E `1/1` (`5/5` real PostgreSQL + live TCP SMTP failover + IntellixAPI HTTP + signed webhooks); Web `tsc --noEmit` (0 errors), `npm test` `30/30` suites (`117/117`), `next build` clean; live `:4000` `/api/v1/health` 200 and `:3000` `/notifications`, `/settings/notifications`, `/super-admin/notification-management` HTTP 200.
- Read first: `docs/architecture/NOTIFICATION_MANAGEMENT_SYSTEM.md`, `docs/architecture/MOBILE_INTEGRATION_HANDOFF.md`.

---

## Custom fields and default due time (2026-12-01)

- **Status**: `IMPLEMENTED` (not committed). Migration `20261204000000_custom_fields_due_time` applied to the development and test databases; port 4000 restarted. Backup before: `~/.atmp-postgres/backups/before-custom-fields-*.json`.
- **Added**: custom fields engine (14 types, options with colors, department and project scope, required rules, duplicate, reorder, archive, restore) in settings, task form, task details, table columns, sorting, filters, cards and reports; default due time tab (workspace and Just me) and `TaskDeadlineService`.
- **Fixed in existing code**: custom values were lost on recurrences (Postgres) and duplicates; times without an offset were read in the server's zone; the personal due time followed a person into every workspace; editing the due or start time in task details failed silently; moving a date reset the time; completion-based series drifted to the completion time; all-day deadlines were midnight UTC; daylight saving gaps; "Reschedule to today" set a time already past.
- **Changed policy**: managers no longer have `custom_field.manage` by default; `/settings/tasks` opens for anyone who may create tasks, showing only their tabs.
- **Verification**: backend unit 262/262; full E2E 252/253 (only QA-001; `custom-fields-due-time.e2e-spec.ts` 25/25); web 114/114, type check, production build; browser check on the test database (owner and employee, 1280 and 375 px, light and dark).
- Read first: `docs/architecture/CUSTOM_FIELDS_AND_DUE_TIME.md`.

---

## Report Center, Part 02 (2026-12-01)

- **Status**: `IMPLEMENTED` (Part 02; not committed). Migration `20261203000000_report_insights` applied to the development and test databases; port 4000 restarted (detached `node dist/main`).
- **Added**: Team Workload, My Tasks Report, Overview, Employees, Departments, Projects, Time logs, Approvals, Recurring & until done, Deadlines; one metric definition (`report-metrics.ts`) for pages, drill-downs and files; report types UNTIL_DONE, EMPLOYEE/DEPARTMENT/PROJECT_SUMMARY; PDF export (`pdfkit` 0.17.2 and Noto fonts, approved by the owner); summary and details view, print; workspace defaults and personal preferences; View Reports on projects and departments.
- **Fixed from Part 01**: a shared report with time columns showed everybody's time totals to people who may see only their own sessions; rows, statistics and charts now come from one database moment.
- **Verification**: backend unit 262/262; full E2E 227/228 (only QA-001; `report-insights.e2e-spec.ts` 17/17, `report-center.e2e-spec.ts` 31/31); web 107/107, type check, production build; browser check as text on the test database (owner and employee, 1440/1280/375 px): figure, list, report, PDF, summary, print. PDFs viewed (landscape, portrait, Arabic, Hindi, Cyrillic, long text).
- Read first: `docs/architecture/REPORT_CENTER.md`.

---

## Report Center, Part 01 (2026-12-01)

- **Status**: `IMPLEMENTED` (Part 01; not committed). Migration `20261202000000_report_center` applied to the development and test databases; port 4000 restarted (detached `node dist/main`).
- **Added**: `/reports` center (Task, My, Time, Templates, History), 7-step builder, 8 report types, job queue in PostgreSQL, snapshots, CSV/XLSX, viewer, sharing, templates, settings, audit, client reports. Earlier live analytics moved to `/reports/analytics`.
- **Fixed in existing code**: live analytics showed administrators and owners rows of private projects and other people's private inbox tasks; export files could be collected by another member with the link.
- **Changed policy**: employees and viewers now see Reports & Analytics for their own work (new Team access section "My reports", can be turned off). `team-access.e2e-spec.ts` expectations updated for this.
- **Verification**: backend unit 262/262; `report-center.e2e-spec.ts` 31/31; full E2E 210/211 (only QA-001) after the team-access expectation update; web 103/103, type check, production build; browser check on the test database (owner and employee, 1440 and 375 px, light and dark, generate, view, sort, search, download, private lock, reorder, template).
- Read first: `docs/architecture/REPORT_CENTER.md`.

---

## Ideas & Innovation module (2026-11-30)

- **Status**: `IMPLEMENTED`; migration applied to the development database and backend rebuilt and restarted on port 4000 (2026-11-30). AI assistance not built (no provider exists).
- **Verification**: backend unit 253/253; `ideas.e2e-spec.ts` 8/8; full E2E 178/180 on the last full run (QA-001, plus one multi-login session test that then passed 43/43 twice and alone); web 96/96, type check and production build; migration checked on a temporary database; browser check as owner (board, drag, keyboard move, review, promote, list, calendar, dark, 375 px) on ports 4100/3100 with the test database.
- Read first: `docs/architecture/IDEAS_MODULE.md`.

---

## Task fixes restored (2026-11-30)

- See CONFLICT-001 and CONFLICT-002 in `.ai/KNOWN_ISSUES.md`.

---

## Assign New Task form redesign (2026-11-30)

- **Status**: `IMPLEMENTED` (web only). Existing `AdvancedAddTaskModal` rearranged; payload, validation and APIs unchanged.
- **Form**: "Assign New Task": borderless title, full-width assignee and project, two-column due date / priority / tags / reminders / repeat / until done, attachments, description, checklist, rules, "More options" for the rest, sticky footer with "Also save as template". Proof and On-site stay enabled because their backend exists.
- **Sidebar**: task counts removed from Tasks and My Tasks.
- **Verification**: web 89/89; browser: create with template, edit, 1280/768/375 px, dark theme. Owner sees all tasks, including other people's private projects and inbox tasks; administrators do not see private projects they are not in.

---

## Workspace system closed to the team (2026-11-30)

- **Status**: `IMPLEMENTED`, live on port 4000. No migration.
- People below administrator no longer create, duplicate or switch into personal workspaces, or create organizations (`WORKSPACE_SYSTEM_RESTRICTED`, `AuthorizationService.canUseWorkspaceSystem`). Exempt: owners of a company, the Workspaces section in Team access, people in no company. `GET /me/context` returns `workspaceSystem`. Personal data is kept, only hidden.
- Web: static workspace name instead of the switcher; no create, manage, personal, cross-workspace work, billing or workspace settings entries; `/workspaces`, `/billing`, `/settings/tasks` and the workspace tabs of `/settings` are blocked by link.
- Fixed: any member could duplicate the company workspace's setup into one they own; workspace overview and the owner's contact details were readable by every member.
- **Verification**: backend 253/253; `team-access.e2e-spec.ts` 14/14; full E2E 171/172 after updating one old expectation (employee has no personal workspace); web 89/89; browser check as member.

---

## Team access and assigned-only projects (2026-11-30)

- **Status**: `IMPLEMENTED`, live on port 4000. `mobile-frontend/` remains `BLOCKED`. No migration (policy lives in `workspace_settings.access_policy.teamAccess`).
- **Access**: members, viewers, guests and collaborators no longer reach Members & Roles, Departments, Workload, Reports, Activity, Automations, Archive, Trash or Workspaces; managers keep people, departments, workload and reports as their role allows. Enforced in `AuthorizationService`, menu, command palette, dashboard, project tabs and by direct link (`RouteAccessGate`).
- **Projects**: below administrator, people see only projects they own, created, belong to (directly or by department), have work in, or manage a linked department of. Applies to list, detail, tasks, search, create form, dashboard, realtime.
- **Control**: People > Team access (`GET/PUT /workspaces/:id/team-access`, `GET .../members/:memberId`): open or close each section for Team and Managers, all-projects switch, per-person preview with reasons and add/remove project. Audited; effective at once. Individual overrides still win.
- **Fixed**: seven permissions (automation, workload, analytics, reports, dashboards) were never seeded, so administrators and managers could not hold them; project APIs turned access denials into fake data outside production; search leaked task titles from hidden projects; organization analytics had no permission check; workload and insights were not scoped; phone and HR details went to everyone through member pickers; Archive and Trash pages listed nothing or live tasks (new `GET /workspaces/:id/tasks/archived|trash`).
- **Verification**: backend 253/253; E2E 166/167 (`team-access.e2e-spec.ts` 9/9; the one failure is pre-existing QA-001); web 89/89; browser check as member and owner.

---

## Task fixes, number-only accounts, direct add, side panels (2026-11-30)

- **Status**: `IMPLEMENTED`, live on port 4000. `mobile-frontend/` remains `BLOCKED`.
- **Root cause fixed**: every non-production run behaved as "database offline" and mixed in-memory data with PostgreSQL. `DevFallbackStore.isDevModeActive()` is now false once PostgreSQL has connected, in local development only.
- **Task fixes**: completion query used columns that do not exist (500 on complete); task keys came from memory and collided (500 on create), now atomic; dependencies on create were dropped silently; comment/link proof wrongly required an attachment; report schedules and template copying used unknown fields.
- **Accounts**: new accounts start from a mobile number (`saas.phoneOnlyRegistration`, default on; people invited by email may still join with it); "Add now" (`DIRECT`) adds members without invitations in People, bulk, pending accounts, and Super Admin. The first one-time-code sign-in verifies the number.
- **Web**: task create/edit in a right side panel with every option; rebuilt filter panel (search across filters, counts, chips, live result count, local-day dates); `Dialog` renders in a portal with focus trap and single Escape; missing `card`/`popover`/`secondary`/`accent` theme colours added (panels were transparent).
- **Verification**: backend 253/253; E2E 157/158 (`tasks-postgres.e2e-spec.ts` 9/9 fails on any rejected query; the one failure is pre-existing QA-001); web 87/87; production build; browser check of filters, task panel, complete, Add now.

---

## SaaS Platform & Super Admin (2026-11-30)

- **Status**: `IMPLEMENTED` for backend, contracts, and web; verified on PostgreSQL 16 (`task_management_test`). `mobile-frontend/` remains `BLOCKED`. Development database migrated and port 4000 restarted on the new build (2026-11-30); copy kept as database `task_management_dev_backup_20261130`.
- **Backend**: new `saas` module (entitlement engine, plans, subscription lifecycle, billing, Razorpay/Stripe hosted checkout and webhooks, wallets, metering, coupons, affiliates, support, announcements, flags, health, jobs, audit); 85 `/platform` paths plus billing, support, affiliate, public, and webhook routes.
- **Web**: `/super-admin` (33 pages), `/billing`, `/support`, `/affiliate`, public site (`/`, features, tasks, attendance, pricing, about, contact, help, privacy, terms), platform banners.
- **Migration**: `20261130180000_saas_platform` (additive; triggers and checks for ledger and audit).
- **Fixed**: any workspace owner could switch to any paid plan through `PATCH /workspaces/:id/subscription` without paying; hardcoded plan catalog; seat limits skipped for workspaces created at onboarding; public `/system/dev-credentials` endpoint; no platform suspension of workspaces; excluded modules visible in navigation.
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **7/8 suites, 147/148** (`saas-platform.e2e-spec.ts` 54/54; the one failure is pre-existing QA-001). Web `tsc` 0, **87/87**, production build passes; all 33 admin pages, flag change, billing, support, affiliate, pricing checked in a browser (light, dark, mobile). **Not verified**: live Razorpay/Stripe, WhatsApp, email credentials.

---

## Unified Multi-Login Authentication, Account Security & Role-Based Access (2026-11-29)

- [x] Backend, migration, contracts, web UI, tests (`VERIFIED` offline + HTTP E2E + browser)
- [x] Live PostgreSQL `migrate deploy` (2026-11-30: dev and test databases)
- [x] Owner-Controlled People & Accounts Management (2026-11-30: backend, contracts, web; 31/31 E2E on PostgreSQL)
- [ ] Live WhatsApp/email delivery of activation and account notices (credentials and templates required)
- [ ] Live WhatsApp, email, and Google credentials (`CONFIGURABLE`)
- [ ] Passkeys (`PROPOSED`: needs dependency approval)
- **Verification**: Backend `tsc` 0, **35/35 suites, 253/253**; E2E **5/6 suites, 62/63** (new `multi-login-http.e2e-spec.ts` 43/43 over the real AppModule with real HTTP delivery to local capture servers; the one failure is pre-existing QA-001 `"Phase 1"`). Web `tsc` 0, **76/76**, isolated build 52/52 pages, browser-checked (register, verify, onboard, password login, TOTP enrolment, MFA login, step-up, sessions, activity, mobile, light/dark). **Not run**: migration against a live PostgreSQL, real WhatsApp/email/Google credentials.

---

## Part 08B: Advanced Task Scheduling, Recurrence, WhatsApp Reminders, Location Verification, Completion Proof & Dependencies (2026-11-29)

- [x] Schema & SQL migration (`20261129230000_part08b_scheduling_recurrence_reminders_location_proof_dependencies`; `migrate deploy` pending local PostgreSQL daemon) + extended offline `DevFallbackStore` support (`VERIFIED`)
- [x] DTO Serialization, Dependency, Reminder, Approval & Error Fixes (`task.dto.ts` `ProofAttachmentItemDto` & `CustomFieldFilterItemDto` nested `@ValidateNested`/`@Type`, `TaskRelationsService.checkDependencyCycle` DevStore mode, `TasksService.generateTaskKey` DevStore support & dependency type/lag persistence, `TaskCompletionEngineService` excluding non-blocking `RELATED_TO`/`RELATES_TO` from completion gate, `TaskRemindersService.cancelTaskReminders` DevStore early return & `resolveReminderConfigSafe` fallback, `ApprovalsService` safe Promise wrapping, `HttpExceptionFilter` + `client.ts` structured error `code`/`blockers`/`actionRequired` forwarding, `realtime-notifications.spec.ts` immediate `PUBLISHED` vs tx `PENDING` outbox test) (`VERIFIED`)
- [x] Web Frontend Part 08B Components & Unified Flows (`NativeModalDialog.tsx` w/ `<dialog>.showModal()`, `LocationPinPickerMap.tsx`, `LocationVerificationModal.tsx`, `VoiceNoteRecorder.tsx`, `TaskProofModal.tsx`, `TaskCompletionGateModal.tsx`, `useTaskCompletionAction.tsx`, `scheduling-helpers.ts`, `task-creation-adapters.ts`, `AdvancedAddTaskModal.tsx`, `TaskDetailDrawer.tsx`, `/checklists`, and `useTaskCompletionAction` + `Until Done`/`Carried +Nd` integration across `TaskTableView.tsx`, `TaskKanbanView.tsx`, `TaskMoreActionsMenu.tsx`, `WorkspaceTasksHub.tsx`, `today`, `upcoming`, `overdue`, `inbox`, `projects/[projectId]`, `DashboardRoleViews.tsx`, `SmartActionCenterWidget.tsx`, `CustomizableDashboardCanvas.tsx`) (`VERIFIED`)
- [x] Verification after final edits: Backend `tsc --noEmit` (`0` errors), `33/33` unit & integration suites (`224/224` PASS incl. `part08b-scheduling-recurrence-proof-location-gates.spec.ts`), `4/5` E2E suites (`19/20` PASS — `auth.e2e-spec.ts`, `cross-tenant-security.e2e-spec.ts`, `part08a-http.e2e-spec.ts`, `part08b-http.e2e-spec.ts` PASS; pre-existing `app.e2e-spec.ts` checks legacy `"Phase 1"` string), `nest build` (`0`), `contracts/api/openapi.json` exported; Frontend `typecheck` (`0` errors after `tsconfig.json` cleanup), `19/19` unit suites (`69/69` PASS incl. `part08b-tasks-ui.test.ts`), isolated `next build` (`47/47` routes); Rebuilt backend daemon on port `4000` (`/api/v1/health` `HTTP 200`) + `10/10` web routes `HTTP 200` (`VERIFIED`)

---

## Part 08A: Upgrade Task Management, Task Views, Filtering & Editing System (2026-11-29)

- [x] Additive Prisma schema + SQL migration (`20261129210000_part08a_task_editing_checklists_views_filters/migration.sql`, `npx prisma validate && npx prisma generate -> v5.22.0`; `migrate deploy` pending local PostgreSQL daemon) + `DevFallbackStore` 12 extended task/checklist/view Maps (`VERIFIED`)
- [x] Non-destructive Task Edit Engine (`PATCH/PUT /tasks/:taskId`, `expectedVersion` `409` OCC, `assigneeIds`/`departmentIds`/labels/watchers/customFields/reminders/recurrence, `syncChecklistsForTask` & `syncSubtasksForTask` preserving IDs, completions, proofs & approvals, `TaskActivity` diffs, and `validateActiveInternalAssignees` offline DevStore parity) (`VERIFIED`)
- [x] Checklist Governance & RBAC Separation (`CHECKLIST_CONFIGURE`, `CHECKLIST_COMPLETE`, `CHECKLIST_SUBMIT_PROOF`), material-edit approval invalidation clearing reviewer state (`ChecklistsService`), reorder (`orderedChecklistIds`/`orderedItemIds`), duplicate, archive/restore (`includeArchived`), `VOICE_NOTE`/`FILE` proof support, `TaskRemindersService` `SPECIFIC_TIME` w/o `dueDate` fix, `TaskRelationsService` safe version bump, and `ApprovalsService` checklist/proof/clientApproval completion gate check (`VERIFIED`)
- [x] Unified Task Query & Bulk Engine (`POST /tasks/query` w/ `scope` [`ALL`/`MINE`+`mineMode`/`DEPT`], 12 `statusFilter` chips & live `statusCounts`/`scopeCounts`, 19 filters, 8 canonical sorts, server-assisted `groupBy`, `Personal` workspace isolation, RBAC resource scope filtering, `POST /tasks/bulk` w/ per-task partial `errors`, `GET /views/:viewId/tasks`, `GET/PUT /workspaces/:workspaceId/task-table-preferences` w/ parsed JSON column arrays/widths) (`VERIFIED`)
- [x] Web Frontend Editors, Views & Sync: Shared `AdvancedAddTaskModal` Create + Edit modes, upgraded `TaskDetailDrawer` inline checklist/property/label/location/link editors, `TaskMoreActionsMenu`, `WorkspaceTasksHub` backing `/tasks` and `/my-tasks`, `TaskTableView` (resize/reorder/visibility/grouping), `TaskKanbanView`, `TaskCalendarView`, `TaskAdvancedFilterDrawer`, upgraded `BulkActionToolbar` & `SavedViewsModal`, plus live Socket.IO & window event sync across `Sidebar`, `today`, `upcoming`, `overdue`, `inbox`, `checklists`, `calendar`, and `projects/[projectId]` (`VERIFIED`)
- [x] Verification after final edits: Backend `tsc` (`0` errors), `25/25` unit suites (`187/187` PASS incl. `part08a-tasks-checklists-views.spec.ts`), `7/7` integration suites (`31/31` PASS), `3/3` auth/security/Part 08A E2E suites (`15/15` PASS incl. `part08a-http.e2e-spec.ts` w/ `forbidNonWhitelisted`; full `test:e2e` `17/18` due to pre-existing `app.e2e-spec.ts` `"Phase 1"` string check), `nest build` (`0`), `contracts/api/openapi.json` exported; Frontend `typecheck` (`0` errors), `18/18` unit suites (`66/66` PASS incl. `part08a-tasks-ui.test.ts`), isolated `next build` (`47/47` routes); Live backend port `4000` health `200` + `10/10` web routes `HTTP 200` (`VERIFIED`)

---

## Part 3 of 3: Customizable Dashboards, Smart Action Center, Global Filters & Enterprise QA (2026-11-29)

- [x] Additive Prisma schema + SQL migration (`20261129180000_part3_widget_engine_layouts_filters_action_center` w/ `UserDashboardLayout`, `UserActionCenterState`, and 5 composite query indexes + rollback SQL) validated & Prisma Client v5.22.0 regenerated (`prisma migrate deploy` pending local PostgreSQL daemon) (`VERIFIED`)
- [x] Centralized `PART3_WIDGET_REGISTRY` (`37` database-backed widgets across `PERSONAL`, `TEAM`, `PROJECT`, `BUSINESS`, `HR`, `CLIENT`, `GENERAL`), `resolveAuthorizedWidgetsForContext`, `buildDynamicDefaultLayoutForContext` (including Custom Role capability matching), and `reconcileSavedLayout` (`VERIFIED`)
- [x] `DashboardLayoutService`: per-`(userId, workspaceId, perspective)` persistence, `403 WIDGET_FORBIDDEN` / `400 UNKNOWN_WIDGET_ID` guards, `409 LAYOUT_REVISION_CONFLICT` optimistic concurrency check, layout reset, and permission-revocation layout reconciliation (`VERIFIED`)
- [x] `SmartActionCenterService`: cross-module deterministic ranking (`CRITICAL` → `HIGH_PRIORITY` → `DUE_TODAY` → `UPCOMING` → `AWAITING_ACTION` → `INFORMATIONAL`), `actionKey` deduplication, persistent snooze/dismiss/restore, and `400 ACTION_DISMISS_FORBIDDEN` guard on critical items (`VERIFIED`)
- [x] Global Timezone Filters across 12 date presets + `CUSTOM` range validation (`INVALID_DATE_RANGE` / `DATE_RANGE_TOO_LARGE`) + strict `403 FILTER_SCOPE_FORBIDDEN` enforcement (`DashboardStatisticsService` + `DashboardFilterBar.tsx`) (`VERIFIED`)
- [x] Responsive Drag-and-Drop & Keyboard-Accessible Dashboard Edit Canvas (`CustomizableDashboardCanvas.tsx`, `DashboardCustomizationModals.tsx`), `SmartActionCenterWidget.tsx` integrated into `/dashboard` & `/client-portal`, plus `/analytics` cleanup & `dashboards.api.ts` route fix (`VERIFIED`)
- [x] Real-Time & Security Hardening: `AuthorizationService.secCtxCache` + fail-closed cross-tenant offline guard (`403`), `SubscriptionService` fail-closed DevFallback enforcement, `RealtimeGateway` payload minimization & subscription revocation, WebSocket `eventId` LRU deduplication + `resourceVersion` guard (`useRealtime.ts`), workspace-scoped notifications (`NotificationsService` + `NotificationsPopover.tsx`), `AnalyticsService` null `onTimeRate` fix, `DashboardTelemetryService`, and `@Throttle` rate limiting (`VERIFIED`)
- [x] Verification after final edits: Backend `tsc` (`0` errors), `24/24` unit suites (`180/180` PASS), `7/7` integration suites (`31/31` PASS), `2/2` E2E security suites (`14/14` PASS), `nest build` + OpenAPI export clean; Frontend `typecheck` (`0` errors), `17/17` unit suites (`64/64` PASS), isolated `next build` (`47/47` routes); Live HTTP E2E Workflows A–G + `120` concurrent reads (`0` errors, `10.94ms` avg / `14.62ms` P95 warm overview, `36.0 MB` backend RSS) + `11/11` web routes `HTTP 200` (`VERIFIED`)

---

## Part 2 of 3: Enterprise Role-Based Dashboards, Client Portal, BI & Personalized Workspaces (2026-11-29)

- [x] Centralized `DashboardStatisticsService` + pure `dashboard-metrics.helper.ts` supporting all 10 perspectives (`OWNER_OVERVIEW`, `ADMIN_OVERVIEW`, `DEPARTMENT_HEAD_OVERVIEW`, `MANAGER_OVERVIEW`, `PROJECT_MANAGER_OVERVIEW`, `HR_ATTENDANCE_OVERVIEW`, `MY_WORK`, `CLIENT_PORTAL`, `GUEST_WORKSPACE`, `PERSONAL_OVERVIEW`) + `DASHBOARD_WIDGET_CATALOG` (`VERIFIED`)
- [x] Shared dashboard UI component suite (`DashboardWidgetShell.tsx`, `DashboardCharts.tsx`, `DashboardQuickActions.tsx`, `DashboardRoleViews.tsx`), `/dashboard` drilldowns w/ `TaskDetailDrawer`, and real-time/mutation sync (`VERIFIED`)
- [x] `HrModule` workspace-timezone check-in/out alignment, `DevFallbackStore` HR offline support (zero fake records), `/attendance` shift-aware KPI & leave queue integration, and explicit biometric device dependency disclosure (`VERIFIED`)
- [x] `/client-portal` upgrade (cross-business switcher, summary cards, task attachment download fix, unread `readAt` fix, upload validation, real-time updates) & Guest/Personal isolation checks (`VERIFIED`)
- [x] `UserContextService` `preferredDashboard: null` reset fix & OpenAPI export refreshed (`VERIFIED`)
- [x] Verification after final edits: Backend `tsc` (`0` errors), `23/23` unit suites (`168/168` PASS), `7/7` integration suites (`31/31` PASS), `nest build` clean, Frontend `typecheck` (`0` errors), `16/16` unit suites (`60/60` PASS), `next build` (`47/47` routes), and `PART2_LIVE_E2E_ALL_PASSED` (`VERIFIED`)

---

## Part 1 of 3: Enterprise Role-Based Dashboard Architecture, Authorization, Dynamic Navigation & Multi-Workspace Foundation (2026-11-29)

- [x] Prisma schema & SQL migration (`20261129150000_part1_context_dashboard_navigation_foundation` with rollback SQL) validated & Prisma Client v5.22.0 generated (`prisma migrate deploy` pending local PostgreSQL daemon) (`VERIFIED`)
- [x] Centralized `UserWorkspaceSecurityContext` (`AuthorizationService.resolveUserSecurityContext`), `permissionRevision` tracking, and real-time `'permissions.changed'` cache/room invalidation (`VERIFIED`)
- [x] Centralized `DASHBOARD_REGISTRY` (10 perspectives), responsibility/permission/module eligibility resolver (`resolveDashboardsForContext`), unauthorized preference rejection (`403`), and `/me/dashboards/resolve` + `/workspaces/:id/dashboards/resolve` (`VERIFIED`)
- [x] `NAVIGATION_REGISTRY` + shared frontend `navigation-fallback.ts`/`navigation-registry.ts`, collapsible `Sidebar` & `MobileNav` parity, role/perspective indicator, `DashboardViewSwitcher`, deep-link `?redirect=` preservation, and role-aware login routing (`VERIFIED`)
- [x] Verification after final edits: Backend `tsc --noEmit` (`0` errors), `22/22` unit suites (`158/158` PASS), `7/7` integration suites (`31/31` PASS), `nest build` clean, Frontend `typecheck` (`0` errors), `15/15` unit suites (`58/58` PASS), `next build` (`47/47` routes), OpenAPI exported, and live `PART1_LIVE_E2E_ALL_PASSED` (`VERIFIED`)

---

## Mobile Part 4 — Core Task Engine and Productivity Views (2026-12-03)
- **Status**: `COMPLETED` (code) & `PARTIALLY VERIFIED`. Branch `feat/mobile-app`, not committed.
- **Scope**: Seven productivity views (My Tasks/Today/Upcoming/Overdue/Inbox/Archive/Trash); Tasks tab registered in `TENANT_TABS`; full create→detail path with idempotent create (UUID v4), `CreateTaskSheet` with draft persistence and RFC 7807 field-level errors; `TaskDetailScreen` with all lifecycle actions; `SubtasksSection`, `ChecklistsSection`, `RelationsSection`, `DependenciesSection`; `CustomFieldsSection` with 14 custom field types; `DeadlinePicker` (timezone-safe, `resolveDueTime`); `TimeTrackingSection` (server `startedAt` clock, `AppState` reconciliation, timer exclusivity hint); Zero Socket.IO. All writes scoped to accountId + workspaceId + organizationId.
- **Verification**: Jest unit 16 suites **187/187** (Part 4 adds 62: 46 schema + 14 field-type + 4 idempotency + 16 integration + 5 device); typecheck 0 errors; lint 0 errors/70 warnings; API drift OK; permission drift OK. Not run: native builds, simulator/device checks, live/staging integration.

## Mobile Part 3 — App shell, workspaces and multi-tenant context (2026-12-03)
- **Status**: `COMPLETED` (code) & `PARTIALLY VERIFIED`. Branch `feat/mobile-app` (from `feat/ai-phase`), not committed.
- **Also done**: Parts 1–2 moved here from the sibling `~/Documents/Task Management System` folder (written without the contract) and rebound to `contracts/api/openapi.json`.
- **Verification**: `tsc --noEmit` 0; ESLint 0 errors / 70 warnings; Jest unit 11 suites **125/125**; integration 4 skipped (no QA env); `check:api-drift` OK; `check:permissions-drift` OK (230 keys); `react-native bundle` release for iOS (2.37 MB) and Android (2.38 MB) OK. Not run: native builds, simulator/device checks, live/staging integration (see MOB3-001, MOB3-006).

## 2. Advanced Project Management, Teams, Departments & Client Portal Verification Checklist

- [x] Simplified project creation flow (`ProjectFormModal.tsx`) without requiring members/departments/clients/tasks upfront, auto-redirecting to `/projects/[projectId]` (`VERIFIED`)
- [x] Premium `/projects/[projectId]` project workspace header (breadcrumb, inline lifecycle status, progress health indicator, Auto/Manual progress editor, bookmark star, notification preferences, Share link, Add Task / Members / Department / Client actions) (`VERIFIED`)
- [x] 8 top navigation tabs (`Overview`, `Tasks`, `People`, `Comments`, `Files`, `Milestones`, `Activity`, `Settings`) with live database counts & Teams (`N`) / Clients (`M`) subtabs (`VERIFIED`)
- [x] Dual Automatic vs Manual project progress engine (`AUTOMATIC` excluding `CANCELLED` tasks and tasks awaiting required internal or client approval; `MANUAL` preserving manual overrides & recording `ProjectProgressHistory`) (`VERIFIED`)
- [x] Department membership modes (`DYNAMIC` vs `SELECTED_ONLY`) with zero duplicate `ProjectMember` rows + project-level task assignment rules (`taskAssignmentPolicy`: `ANY_WORKSPACE_MEMBER`, `PROJECT_MEMBERS_ONLY`, `SELECTED_DEPARTMENTS_ONLY`, `SELECTED_EMPLOYEES_ONLY`) (`VERIFIED`)
- [x] Strictly isolated External Client entities (`Client`, `ClientContact`, `ProjectClient`, `ClientInvitation`, `ClientApproval`, `ClientApprovalHistory`, `ClientNotificationDeliveryLog`) separate from internal employees & workspace memberships (`VERIFIED`)
- [x] Dedicated `/clients` Workspace Clients Directory, `/invitations/client/accept` OTP onboarding route, and isolated `/client-portal` Portal Workspace with permission-filtered Overview, Deliverables/Task Requests, Deliverable Approvals, Milestones, Files, Comments & Preferences (`VERIFIED`)
- [x] IntellixAPI OTP boundary preserved (`authentication_template` OTP-only; separate `INTELLIX_CLIENT_INVITATION_TEMPLATE`, `INTELLIX_PROJECT_UPDATE_TEMPLATE`, and `EMAIL_API_*` with explicit `CONFIGURATION_ERROR` + link fallback) (`VERIFIED`)
- [x] Database schema validated (`npx prisma validate && npx prisma generate`), SQL migration generated (`20261127120000_advanced_project_clients_portal`), and OpenAPI contract refreshed (`contracts/api/openapi.json`) (`VERIFIED`)
- [x] Backend compilation & tests: `npx tsc --noEmit` (0 errors) and 12 Jest suites (`82/82` tests PASS including `test/unit/project-clients-portal.spec.ts`) (`VERIFIED`)
- [x] Web frontend build & tests: `npm run typecheck` (0 errors), `npm test` (`8/8` suites, `33/33` tests PASS), and `npm run build` (`35/35` routes compiled cleanly) (`VERIFIED`)

---

## 4. Advanced Activity Feed & Real-Time Workspace Activity Tracking Checklist

- [x] Unified `ActivityModule` (`activity.controller.ts`, `activity-feed.service.ts`, `activity-query.dto.ts`) registered in backend `AppModule` (`VERIFIED`)
- [x] Dynamic category calculation returning live counts for all 20 activity categories with multi-filter query engine (`VERIFIED`)
- [x] In-memory `devActivities` fallback store for 100% operation when PostgreSQL is offline (`VERIFIED`)
- [x] Real-time event broadcasting via `OutboxService` / Socket.IO room `workspace:${workspaceId}` on event `activity.created` (`VERIFIED`)
- [x] Activity export engine generating CSV and JSON with proper MIME types and filename timestamping (`VERIFIED`)
- [x] Web frontend API client (`activity.api.ts`) and navigation links (`Sidebar.tsx`, `MobileNav.tsx`) (`VERIFIED`)
- [x] Main `/activity` feed page with search, quick date pills, quick category tabs, chronological timeline (Today/Yesterday/Earlier), live updates indicator, and load more pagination (`VERIFIED`)
- [x] Interactive `ActivityTimelineItem` with category icons, diff pills, clickable deep links, relative time, and source badges (`VERIFIED`)
- [x] Slide-over `ActivityDetailDrawer` with previous vs new value diffs, associated entity context, proof previews, related activity history, automation run info, and secret stripping (`VERIFIED`)
- [x] `ActivityFilterDrawer` with custom filter presets saved to `localStorage` (`VERIFIED`)
- [x] `ActivityExportModal` for CSV and JSON downloads (`VERIFIED`)
- [x] Unit test suites passing: Backend 19 suites (`128/128` PASS), Frontend 12 suites (`48/48` PASS including `activity-feed.test.ts`), Next.js route `/activity` HTTP 200 OK (`VERIFIED`)

---

## 5. Tasks & Attendance Dual-Module Architecture Verification Checklist

- [x] Modern Module Switcher component (`ModuleSwitcher.tsx`) with segmented pill buttons (Tasks & Attendance) mounted at top of Sidebar and MobileNav drawer (`VERIFIED`)
- [x] Reactive state & routing context (`ModuleContext.tsx`) with persistent `localStorage` preference and automatic route synchronization (`VERIFIED`)
- [x] Clean isolation: Attendance items removed from Tasks module navigation; shared workspace, auth, roles, and employee records preserved without duplication (`VERIFIED`)
- [x] Attendance module navigation established: Home (`/attendance`), Leave Management (`/attendance/leave`), Corrections (`/attendance/corrections`), Employees (`/attendance/employees`), HR Reports (`/attendance/reports`), Fingerprint / Devices (`/attendance/devices`), and Settings (`/attendance/settings`) (`VERIFIED`)
- [x] Professional empty states and modern UI structures implemented for upcoming attendance features (`VERIFIED`)
- [x] Automated unit test suite (`module-switcher.test.ts`) passing with 10 total test suites (`39/39` tests PASS) (`VERIFIED`)

## 6. Workflow Automations, Enterprise Reporting Engine & Approval Management Sidebar Integration & Instant Task Visibility Resolution (2026-11-27)

- [x] Promoted **Approvals** (`/approvals`), **Automations** (`/automations`), and **Reports** (`/reports`) into `tasksMainNav` in `Sidebar.tsx` and `MobileNav.tsx`, removing restrictive permission gates that previously blocked workspace members (`VERIFIED`)
- [x] Created `/tasks` route alias redirecting cleanly to `/my-tasks` (`VERIFIED`)
- [x] Defaulted newly created dev-store tasks without explicit assignees to `[userId]` (creator) and defaulted `ownerId` to `userId` (`VERIFIED`)
- [x] Emitted real-time `task.created` outbox events in dev fallback store to immediately push WebSocket broadcasts to `workspace:${workspaceId}` (`VERIFIED`)
- [x] Adjusted `getMyTasks('today')` in productivity views to include tasks created today without explicit due dates (`VERIFIED`)
- [x] Connected global `task:created` CustomEvent emission in `AdvancedAddTaskModal` and global quick-create modal in `AppShell` (`VERIFIED`)
- [x] Upgraded `/my-tasks` with real-time listeners, tab count badges across all 9 views, empty state shortcuts, and auto-opening drawer on newly created tasks (`VERIFIED`)
- [x] Subscribed `dashboard/page.tsx` and `today/page.tsx` to `task:created` events and `useRealtimeChannel` for live counter and recent task refreshes (`VERIFIED`)
- [x] Full verification: Backend `npm run build` PASS, Jest unit test suites `9/9` PASS; Frontend `npx tsc --noEmit` PASS, 12 test suites `48/48` PASS; E2E Python verification confirms task creation and visibility under `today` and `all` filters; Next.js dev server returns HTTP 200 on all 5 routes (`VERIFIED`)

## Part 23: Advanced Task Settings & Centralized Workspace Configuration Engine (2026-11-27)
- [x] Prisma schema models & SQL migration (`20261127140000_advanced_task_settings_engine`) validated and Prisma Client generated (`VERIFIED` via `npx prisma validate && npx prisma generate`; `migrate deploy` pending local Postgres daemon)
- [x] Hierarchical Configuration Engine (`TaskConfigurationService` Platform -> Workspace -> Department -> Project -> Template -> Personal -> Task with non-bypassable floors & audit logs) (`VERIFIED`)
- [x] 7-Tab Backend Configuration Engine (`TaskSettingsService`, `TaskSettingsController`) covering Reminders (`0..5`, smart suggestions, usage estimator), Approval Rules (prioritized builder, simulate, archive), Checklists (auto-complete, block open, proof types, anti-self-approval, submissions), Filters & Due Times (TZ-aware date-only resolution, 12 predefined presets), Workload (4 contiguous tiers, unique deduplicated attribution, 5 calculation modes, warn/confirm/block), Time Tracking Rules (`AUTO` timer lifecycle, simultaneous toggle, revision/approval log), and Custom Fields (23 types, formula evaluator, scope/role/client privacy, archive/restore) (`VERIFIED`)
- [x] IntellixAPI dedicated reminder dispatcher (`INTELLIX_TASK_REMINDER_TEMPLATE`, strictly isolated from OTP `authentication_template`, responsible-only recipients excluding creators/watchers) (`VERIFIED`)
- [x] OpenAPI specification regenerated (`contracts/api/openapi.json` updated via `npm run openapi:export`) (`VERIFIED`)
- [x] Web Frontend `/settings/tasks` 7-tab studio, centralized `/checklists` page, `my-tasks` predefined preset strip, `QuickCreateTaskModal` reminder/workload/due-time controls, `TaskDetailDrawer` proof/custom-fields/time-approvals/recurrence, and sidebar/mobile navigation (`VERIFIED`)
- [x] Backend unit suites `18/18` (`121/121` tests including `task-settings-engine.spec.ts`), Backend `tsc --noEmit` & `nest build` PASS; Frontend `tsc --noEmit`, `10/10` unit suites (`39/39` tests including `task-settings.test.ts`), and Next.js production build (`43/43` routes via isolated `NEXT_DIST_DIR=.next-verify`) PASS (`VERIFIED`)

## Advanced Unified Add Task System & Relationship Bug Fixes (2026-11-27)
- [x] Root-cause diagnosis & repair: DTO validator relaxation/normalization (`IsEntityId`, `NormalizeOptionalId`, `NormalizeIdArray`), `workspacesApi.getDepartments` `{ data, meta }` unwrapping, `ProjectsService.listProjects` `where.AND` filter & empty `accessibleIds` fix, `ProjectAccessService.getEligibleAssignees` active/internal member filtering & workload enrichment, `TaskDepartment.assignedBy` & `TaskWatcher.workspaceId` foreign key fixes, `HrModule` registration, shared `DevFallbackStore` across Task/Project/Department/List/Status/Label/CustomField/Client/Settings/Approvals services (`VERIFIED`)
- [x] Prisma schema & migration (`20261127160000_unified_add_task_system`): extended `Task` (`assignmentMode`, `primaryAssigneeId`, completion proof fields, `sourceModule`, `sourceRecordId`, `defaultDueTimeApplied`) and `TaskTemplate` (`scopeType`, `departmentId`, `projectId`, `category`, `icon`, `color`, `isActive`) (`VERIFIED` via `prisma validate && prisma generate`; `migrate deploy` pending local Postgres daemon)
- [x] Backend unified orchestration engine (`TaskUnifiedService`, `TasksService`, `TasksController`): `GET /workspaces/:id/tasks/create-context`, `POST /workspaces/:id/tasks/unified` (`COLLABORATIVE` vs `INDIVIDUAL` & `assignToDepartmentMembers`), idempotency deduplication, `submitCompletionProof()`, `moveTask` / `bulkMoveTasksToProject` (`ABORT`/`ADD_TO_PROJECT`/`UNASSIGN_INELIGIBLE`/detach), persistent `TaskDraft` & `TaskTemplate` resolution (`VERIFIED`)
- [x] Web Frontend unified `AdvancedAddTaskModal` & `QuickCreateTaskModal` wrapper integrated across Dashboard, My Tasks, Today, Upcoming, Overdue, Inbox, Departments & Department Details (hardcoded mocks removed), Members (`MemberDetailDrawer`), Clients, Templates, `TaskMoveModal`, `TaskDetailDrawer`, and typed `task-creation-adapters.ts` (including Ideas/Calendar future adapter contracts) (`VERIFIED`)
- [x] Full verification: Backend `npx tsc --noEmit` (0 errors), `26/26` Jest suites (`159/159` PASS including `unified-add-task.spec.ts`), `openapi:export` updated `contracts/api/openapi.json`, `nest build` clean, live NestJS HTTP E2E smoke test PASS; Frontend `11/11` test suites (`44/44` PASS including `unified-add-task.test.ts`), `NEXT_DIST_DIR=.next-verify npm run build` (`43/43` routes), and final `npm run typecheck` (0 errors) (`VERIFIED`)

## Advanced Reports & Analytics Module (2026-11-28)
- [x] Prisma schema models (`ReportDefinition`, `ReportExport`, `ReportSchedule`, new `ReportScheduleDelivery`) & SQL migration (`20261128120000_advanced_reports_analytics`) validated & Prisma Client v5.22.0 generated (`npx prisma validate && npx prisma generate`; `migrate deploy` pending local PostgreSQL daemon) (`VERIFIED`)
- [x] Backend reporting engine (`ReportQueryEngineService`, `ReportsService`, `ReportsController`, `report.dto.ts`) delivering Overview, Task (11 clickable metrics), Employee & Department performance (deduplicated assignment attribution + transparent workload tiers `FREE`/`BALANCED`/`BUSY`/`OVERLOADED` without synthetic scores), Project analytics, Time Log reports (strictly separated from HR Attendance), Approval SLA metrics, Saved Reports CRUD, visibility/share tokens, and Daily/Weekly/Monthly schedules (`VERIFIED`)
- [x] Multi-format exports (`report-export.helper.ts`): pure-TS multi-page PDF 1.4 generator (`generateStructuredPdf`), sanitized Excel `.xlsx` (`exceljs`), and CSV with formula-injection sanitization (`=`, `+`, `-`, `@`, `\t`, `\r`) and workspace/permission-verified download tokens (`VERIFIED`)
- [x] Cross-module scheduled delivery (`ReportScheduleDelivery` logs): `IN_APP` (`NotificationsService`), `EMAIL` (`EmailService.sendScheduledReportEmail`), and `WHATSAPP` (`IntellixService.sendScheduledReportTemplate` gated on `INTELLIX_REPORT_TEMPLATE`, strictly isolated from OTP `authentication_template`), plus `WORKSPACE_ROLE_PERMISSIONS` alignment in `permissions.constant.ts` (`VERIFIED`)
- [x] Web Frontend `/reports` 8-tab Studio (`Overview`, `Task Reports`, `Employee Reports`, `Department Reports`, `Project Reports`, `Time Log Reports`, `Approval Reports`, `Saved Reports`), Report Builder modal (8 date presets + multi-select + custom fields + grouping), Share & Schedule & Pin modals, SVG charts (`ReportCharts.tsx`), Bearer-authenticated file downloads, print view, `TaskDetailDrawer` drilldown, Dashboard Quick Action card link, and Attendance → HR Reports separation (`/attendance/reports`) (`VERIFIED`)
- [x] Verification after final edits: Web Frontend `npm run typecheck` (0 errors), `npm test` (`13/13` suites, `51/51` PASS including `advanced-reports.test.ts`), isolated Next.js build `NEXT_DIST_DIR=.next-verify npm run build` (`45/45` routes); Backend `18/20` Jest unit suites (`117/117` executed tests PASS including `advanced-reports.spec.ts` and `phase8-engines.spec.ts`; 2 pre-existing suites fail solely on untouched `src/modules/auth/services/auth.service.ts` lines 210, 263, 460 TS2345), 0 `tsc` errors across `reports/`/`intellix/`/`email/`/`rbac/`, and `contracts/api/openapi.json` regenerated (`VERIFIED`)

## Advanced Multi-Workspace Management, Personal Workspace & Unified Invitation System (2026-11-28)
- [x] Prisma schema extensions (`Workspace.country`/`workspaceSize`/`enabledModules`, `WorkspaceMembership.memberType`/`moduleAccess`/`scopedProjectIds`/`scopedTaskIds`/`guestPermissions`/`expiresAt`/`taskAssignmentEligible`, `Invitation` unified preset/multi-dept/project/module/reusable/client fields, `WorkspaceSettings` module/integration fields, `UserWorkspacePreference.lastActiveModule`, `WorkspaceSubscription.walletBalanceCents`/`walletCurrency`, `UserWorkspaceState`, `WorkspaceIdea`) + migration `20261129120000_multi_workspace_personal_unified_invitations` validated and Prisma Client generated (`npx prisma validate && npx prisma generate`; `migrate deploy` pending PostgreSQL daemon) (`VERIFIED`)
- [x] Backend authorization & isolation: strict `PERSONAL` workspace owner-only access, automatic `GUEST` expiry blocking, workspace `enabledModules` + per-member `moduleAccess` gating (`AuthorizationService`), auto-provisioned isolated Personal Workspace (`PersonalWorkspaceService`, `UsersService.completeOnboarding`), multi-workspace preferences/reordering/Global My Work (`UserContextService`), clean workspace config duplication (`duplicateWorkspace`), module disable dependency checks (`checkModuleDisableImpact`), member offboarding impact & guest promotion (`WorkspacesService`), Workspace Ideas CRUD, and unified 7-preset `InvitationsService` (blocking Personal invites, enforcing reusable link non-admin ceiling, rotating tokens on edit, delegating `EXTERNAL_CLIENT` to `ProjectClientsService`, assigning active members directly without duplicate Employee profiles) (`VERIFIED`)
- [x] Web Frontend multi-workspace experience: tab-isolated `WorkspaceContext` with `AbortController` stale-request cancellation and unsaved-form guard; `CreateWorkspaceWizardModal` and keyboard-accessible `WorkspaceSwitcher` (collapsed + expanded modes, Favorites/Pinned/Recent/Reorder); module-aware `Sidebar`, `MobileNav`, `ModuleContext`, `Header` + `AccountCenterModal` (with cross-workspace My Work), cross-workspace `NotificationsPopover`; unified `<InviteMemberModal>` reused across Global Header/Sidebar/AppShell, `/people`, `/attendance/employees`, `/departments`, `/departments/[departmentId]`, `ProjectPeopleTab`, `/clients`, and `AdvancedAddTaskModal`; upgraded `/workspaces`, `/people` (category tabs + `Retry` + reusable link counter), `MemberDetailDrawer` (offboarding impact, per-member module access, Guest conversion), `/settings` (Branding, Modules w/ impact confirmation, Integrations, Billing & Wallet), `/invitations/accept`, `/onboarding`, `/dashboard` checklist, `/ideas`, and `/calendar` (`VERIFIED`)
- [x] Full verification after final edits: Backend `npx tsc --noEmit` (0 errors across entire codebase), `21/21` Jest unit suites (`144/144` tests PASS including `multi-workspace-unified-invites.spec.ts`), `contracts/api/openapi.json` regenerated; Web Frontend `npm run typecheck` (0 errors), `npm test` (`14/14` suites, `55/55` tests PASS including `multi-workspace-invitations.test.ts`), and Next.js build `NEXT_DIST_DIR=.next-verify npm run build` (`47/47` routes compiled & built cleanly) (`VERIFIED`)
- [x] Follow-up Workspace Creation Bad Request & offline multi-workspace/invitation stabilization: normalized `CreateWorkspaceDto` / `UpdateWorkspaceDto` / `UpdateWorkspaceSettingsDto` & aligned frontend wizard/settings payloads; eliminated circular CommonJS DI cycle via `default-statuses.constant.ts` restoring `AuthorizationService.devStore`; added `DevFallbackStore` fallbacks across `WorkspacesService`, `AuthorizationService`, and `InvitationsService`; rebuilt backend (`npm run build`), restarted port `4000` daemon (`PID 21497`), passed Backend `21/21` suites (**146/146 tests PASS**) & `npx tsc --noEmit` (0 errors), and passed live HTTP E2E checks across Auth, Business/Team workspace creation, switching, settings/branding/module-impact/subscription/duplicate, Ideas/My Work, Personal invite `400` enforcement, and Business invitation create/list/verify/revoke (`VERIFIED`)
- [x] Complete Workspace-Wise Data Isolation, Dynamic Module Integration & Real-Time Synchronization: closed backend IDOR/cross-workspace gaps (`ActivityFeedService`, `TasksService`, `ProductivityViewsService`, `NotificationsService`, `ProjectsService`, `WorkspacesService`, `RealtimeGateway`, `SubscriptionService`, `ChecklistsService`, `ReportsService`), added `GET /notifications/unread-by-workspace` and expanded `/search`, enforced `workspaceEpoch` stale-response rejection & full abort coverage in `apiClient`, added `atmp:workspace-switched` realtime cleanup, added live workspace-scoped `Sidebar` counts, `WorkspaceSwitcher` per-workspace unread badges, live `CommandPalette` search, and fixed `/notifications`, `/activity`, `/projects/[projectId]`, `/tasks/[taskId]`, `/workload`, `/approvals`, `/automations`, and `ProjectFormModal`. Verified with Backend `21/21` suites (`146/146`), Frontend `14/14` suites (`55/55`), and `MULTI_WORKSPACE_ISOLATION_E2E_PASSED` (`VERIFIED`)

## Modular Subscription & Billing (2026-12-02) — `COMPLETED` & `VERIFIED`
- Per-module pricing, seats, trials, manual payments with verification, invoices/receipts, Super Admin billing console and analytics. Details and verification in `.ai/CURRENT_TASK.md` and `docs/product/MODULAR_BILLING.md`.
- Tests: unit 294/294, integration 33/33, E2E modular billing 29/29, SaaS/team/tenant regressions 81/81, web 140/140, both builds clean.
