# Prioritized Next Steps Queue

## After Unified Checkout Phase 02 (2026-12-19)

1. Owner review of `docs/billing/unified-commerce/09_CHECKOUT_AND_PAYMENTS.md` and `10_PHASE_02_REPORT.md`; commit Phase 01 + 02 separately from Stage 03/Android work; run `npm run openapi:export`.
2. Decide: AI usage on the wallet (yes/no), revenue-recognition definitions for the admin overview, wallet auto-renew consent.
3. Owner review of the Billing Console (doc 11) metric definitions before relying on them for reporting.
4. With approval: live-copy rehearsal, sandbox gateway checks, staged rollout (doc 10).


## After Unified Commerce Phase 01 (2026-12-19)

1. Owner review of `docs/billing/unified-commerce/` (start with README and 08_PHASE_02_HANDOFF.md); commit Phase 01 files separately from the Stage 03 and Android uncommitted work.
2. With the owner's go-ahead: rehearse `npm run commerce:migrate -- backfill|validate|switch --all --dry-run` on a copy of the live DB; then deploy backend (migration 20270208000000 after 20270207000000) and switch internal workspaces first.
3. Master Prompt 02: composed renewal quote, plan checkout alongside modules, CASH-paid purchases via `WalletLedgerEngine.spend`, HTTP/admin UI for intents/delegations/migration runs (with `contracts/api/` updates).


## After Billing Audit & Preservation Fixes (2026-12-19)

1. Use the Billing System Audit & All-in-One Architecture Blueprint delivered in chat to author and review the Master Prompt for unifying `PLAN` + `MODULAR` + `Allowances` + `Unified Wallet` (INR minor / AI credits) + `Single Checkout/Invoice` + simplified Super Admin UI.
2. When consolidating uncommitted monorepo changes (`backend/`, `web-frontend/`, `mobile-frontend/`) for release, follow `AGENTS.md` §4 deployment order strictly (`origin` + `deploy-backend.sh` with PG backup and `prisma migrate deploy` before `beastzmartin/web-frontend` `main`).
3. Keep `AGENTS.md` §1.4 OTP provider documentation `STATUS: BLOCKED` until vendor docs are supplied, and never reset live Docker DB volumes.

## After Android EAS APK Build (2026-12-19)

1. Install and test APK `https://expo.dev/artifacts/eas/V-31MWlP_WUB4LhtiypiHeeRovPDeHmaT_vk8kjRrWw.apk` (build `85b656c3-a61d-42d3-9125-7ff73991f73f`) on an Android device against `https://backend.intellix.bot`.
2. Commit `mobile-frontend/android/app/build.gradle` and `mobile-frontend/android/gradle.properties` alongside pending `mobile-frontend/` changes when consolidating for release.
3. Supply Firebase (`google-services.json`, `GoogleService-Info.plist`, FCM service account), Google OAuth client IDs/SHA-1, and App Links domain before Play Store `production` AAB submission.

## After Master Prompt 03 Stage 03 (2026-12-19)

1. Review and commit Stage 03 (migration `20270207000000_task_resources`); rehearse the migration on a copy of the live DB, deploy backend first, then the web mirror.
2. Stage 06: project material plans (allocation without double counting), budgets and hard-limit commitments with concurrency tests.
3. Procurement Stages 10–12: suppliers → requisitions → RFQ/quotations → purchase orders → goods receipt via the canonical receipt command → purchase returns.
4. Prompt 02 continuation: serial tracking (unblocks assets, custody, tool lending, maintenance, task asset links).

## After Part 10 Web Feature Completion (2026-12-18)

1. Run interactive browser QA in Chrome/Safari against a staging backend for `/inventory/stock` operations, `/projects/:id` folder drag-and-drop & move dialogs, `WorkspaceAiAssistantDrawer`, proof summary & expense receipt AI extract (with live OpenRouter/Groq key + wallet balance), `/organizations`, `/teams`, Web Push permission + `/notification-sw.js`, and `/settings/data-retention`.
2. When consolidating uncommitted monorepo work for release: follow `AGENTS.md` §4 deployment order strictly — reconcile `backend/prisma/schema.prisma` migrations, resolve `web-frontend/tests/unit/phx024-payroll-payslips.test.ts:49`, commit & push backend to `origin` first (`infrastructure/deploy/deploy-backend.sh` with DB backup + `prisma migrate deploy` so `navigation-registry.constant.ts` `/teams` and `/organizations` items are live), and then sync `web-frontend/` to `https://github.com/beastzmartin/web-frontend`.
3. Keep `AGENTS.md` §1.4 OTP provider documentation marked `STATUS: BLOCKED` until supplied by the project owner, keep existing DB volumes/data intact, and plan subsequent module UI/UX refinement phases separately.

## After Mobile Parts 15 & 16 (2026-12-18)

1. Device QA: Integrations (Google consent return), Stock forms, camera scan, tablets.
2. Mobile on existing APIs: transfer receive, reservations, returns, item master edit.
3. Backend proposals: batches/serials, count sessions, assets + HRMS assignment, suppliers/purchasing, webhooks, more connectors.

## After Mobile Parts 13 & 14 (2026-12-18)

1. Device QA for AI voice (record, interruptions, picker, transcription languages) and the new Ask, Delivery center and Analytics screens on Android and iOS.
2. Backend proposals if the owner wants them: Ask lookups for approvals/HR with record ids; AI receipt extraction (vision); AI automation drafting; AI action review gateway; server-side conversation storage.
3. Commit Mobile Parts 1–14 together once reviewed (all uncommitted).

## After Part 8 Backend Reliability, Distributed Concurrency & Data Integrity (2026-12-18)

1. Review Part 9 scope (broader migration, backup infrastructure, and disaster recovery redesign) and address pre-existing `authorization.service.ts:1046` suspended-workspace billing permission handling (`saas-platform.e2e-spec.ts:605`) if scheduled.
2. Reconcile pre-existing uncommitted `backend/prisma/schema.prisma` (`transcript_attempts`) / pending inventory migrations (`20270201000000`..`20270204000000`) and `web-frontend/tests/unit/phx024-payroll-payslips.test.ts:49` before committing, pushing to `origin`, deploying backend via `infrastructure/deploy/deploy-backend.sh` (PostgreSQL backup + `prisma migrate deploy`, no schema migration required specifically for Part 8), and syncing `web-frontend/` -> `beastzmartin/web-frontend`.
3. Keep `AGENTS.md` §1.4 OTP provider documentation marked `STATUS: BLOCKED` until supplied by the project owner, and adhere to `.ai/MOBILE_UI_GUIDE.md` (`GRAPHITE 3.0`) on mobile UI work.

## After Part 7 User-Wise Dashboards & Custom Builder (2026-12-18)

1. Resolve the 9 pre-existing TypeScript errors in the 3 unrelated uncommitted backend files (`notifications.service.ts`, `task-reminders.service.ts`, `tasks.service.ts`) so `nest build` and strict `ts-jest` `jest-e2e.json` pass without `diagnostics: false`.
2. Reconcile pre-existing uncommitted `backend/prisma/schema.prisma` (`transcript_attempts`) / pending inventory migrations (`20270201000000`..`20270204000000`) and `web-frontend/tests/unit/phx024-payroll-payslips.test.ts:49` before committing, pushing, deploying backend (`deploy-backend.sh`), and syncing `web-frontend/` -> `beastzmartin/web-frontend`.
3. Await next prompt / user priorities while keeping `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED` and `.ai/MOBILE_UI_GUIDE.md` (`GRAPHITE 3.0`) mandatory.

## After Mobile Parts 3 & 4 (2026-12-18)

1. Device/simulator QA of task screens (views, filters, workload prompt, proof summary).
2. Mobile: calendar/agenda; label, custom-field and dependency filters; standalone checklists; task settings.
3. Web: send `overrideOverloadWarning:false` on task edits and handle `WORKLOAD_CONFIRMATION_REQUIRED`.
4. Backend: cross-instance claim for task reminders; PG tests for ACTIVATE_DEPENDENTS, checklist concurrency and timer races.

## After Part 6 RBAC & Navigation Authorization — Part 7 Ready (2026-12-18)

1. Proceed when requested to **Part 7**: role-wise dashboard registry filtering, widget-level permissions, and dashboard data isolation across `OWN`/`TEAM`/`DEPARTMENT`/`SELECTED_PROJECTS`/`ALL`.
2. Reconcile pre-existing uncommitted `backend/prisma/schema.prisma` (`transcript_attempts`) with a clean migration and align `web-frontend/tests/unit/phx024-payroll-payslips.test.ts:49` with `triggerBrowserBlobDownload` before committing/deploying monorepo work (`deploy-backend.sh` first, then sync `web-frontend/` -> `beastzmartin/web-frontend`).
3. Keep `AGENTS.md` §1.4 OTP provider documentation marked `STATUS: BLOCKED` until supplied by the project owner, and adhere to `.ai/MOBILE_UI_GUIDE.md` (`INTELLIX.BOT — GRAPHITE 3.0`) on any future mobile UI work.

## After Mobile Parts 1 & 2 (2026-12-18)

1. On a Mac with Xcode 16 + CocoaPods and an Android SDK: `cd mobile-frontend/ios && pod install`, `npx expo run:ios`, `cd android && ./gradlew assembleDebug`, then signed `assembleRelease`/`bundleRelease`; fix any native compile errors in `AtmpGoogleIdentity*`, `MainApplication.kt`.
2. Owner inputs: Firebase config files + APNs key + FCM service account; Google OAuth iOS/Android client ids (+ `iosUrlScheme`); App Links domain.
3. Physical-device QA: Google sign-in, push receipt/tap, QR attendance (camera), audio pick + Bengali voice, biometric lock, background/foreground realtime recovery.
4. Run the 12 live integration suites against the local QA backend (`tests/integration/README.md`).
5. Part 2 remainder: design-system unification (B1/B2), dashboards (B5), switcher (B6), notification grouping (B9), forms/accessibility/loading sweeps (B10–B12) — judged on a simulator.

## Google OAuth Deployment & Verification — after 2026-12-18 fix

1. Deploy the updated `backend` (`deploy-backend.sh` after commit/push) and sync `web-frontend/` to `beastzmartin/web-frontend` so `POST /auth/google/exchange` is live on both backend and frontend before testing live Google Sign-In and Registration.
2. Verify `CORS_ALLOWED_ORIGINS` and `APP_WEB_URL` on the backend `.env` include the active web origin (`https://dash.intellix.bot` / `http://localhost:3000`).

## Part 6+ RBAC, Role-Wise Dashboards & Mobile Device Build Readiness — after Part 5 (2026-12-17)

1. Await explicit user instruction for subsequent security/feature parts (role-wise dashboard isolation, broader RBAC review, and module UI improvements; keeping `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED` and `.ai/MOBILE_UI_GUIDE.md` Graphite 3.0 compliance mandatory).
2. Mobile native release & Google OAuth prerequisite before store release:
   - Configure non-committed Android release keystore properties/env (`MYAPP_UPLOAD_*` / `ANDROID_KEYSTORE_*`) in CI/build environment.
   - Either upgrade `@react-native-google-signin/google-signin` (`v13.3.1` -> `GoogleOneTapSignIn` / Android Credential Manager) or route Mobile Google sign-in through PKCE browser OAuth (`POST /auth/google/start`) so real Android/iOS ID tokens include the `POST /auth/google/native/start` server `nonce`.
3. Pre-commit / pre-deploy hygiene across uncommitted work (`Parts 1–5`, `Phase 02–07`, `Groq`, `Inventory/Resources`): reconcile uncommitted `schema.prisma` columns (`transcript_attempts`) with a clean Prisma migration + `prisma migrate deploy` on test/prod DBs, address formatting/lint debt if desired, deploy backend first (`deploy-backend.sh`), and then sync `web-frontend/` to `beastzmartin/web-frontend`.

## Mobile UI Refinement (Graphite 3.0)

- Any future mobile UI refinement tasks in `mobile-frontend/` must follow [`.ai/MOBILE_UI_GUIDE.md`](MOBILE_UI_GUIDE.md) (`INTELLIX.BOT — GRAPHITE 3.0`).

## Part 5+ Auth, Session & Role-Wise Dashboard Hardening — after Part 4 (2026-12-17)

1. Await explicit user instruction for subsequent security/feature parts (authentication/session/OTP hardening — keeping `AGENTS.md` §1.4 OTP vendor docs `STATUS: BLOCKED`, role-wise dashboard isolation, and UI polish).
2. Pre-deploy `.env` verification on VPS (`/opt/intellixbot/backend.env`): verify non-wildcard `CORS_ALLOWED_ORIGINS`, strong `AUTH_ACCESS_TOKEN_SECRET`, `OTP_HASH_SECRET`, and `EMAIL_WEBHOOK_SIGNING_SECRET` (if receiving signed inbound email webhooks) before deploying Part 4 backend.
3. Optional pre-commit hygiene: run `nest build` again if consolidating after `net-guard` JSON-stream patch (`tsc --noEmit` & unit/E2E already re-verified after it), optionally provision `task_management_whatsapp_test` to execute the 2 `_whatsapp_test`-gated E2E suites (`whatsapp-inbound-worker-postgres` & `whatsapp-workspace-postgres`), and coordinate consolidating all uncommitted work (`Parts 1–4`, `Phase 02–07`, `Groq`, `Inventory/Resources`) before push/deploy (`deploy-backend.sh` first, then `beastzmartin/web-frontend`).

## Master Prompt 05 mobile — after the 2026-12-17 checkpoint

1. First device build on a machine with Android Studio/Xcode: `expo prebuild`, native run, check camera formats/torch/permissions and `PRAGMA cipher_version`; test reconnect after real offline capture and app kill.
2. Web posting forms (receive/issue/transfers), then extend the mobile queue to them.
3. Replenishment never-stocked gap; inventory realtime events.

## Master Prompt 05 — after the 2026-12-17 checkpoint

1. Owner decisions: approve/reject the mobile libraries in `docs/product/unified-experience/03_MOBILE_DEPENDENCY_PROPOSAL.md`; confirm the mobile gate in AGENTS.md is lifted; decide whether Prompts 01–05 ship together.
2. Web posting forms (receive, issue, transfer dispatch/receive, reservations) wired to the scanner contexts.
3. Fix P4-REPLENISH-NEVER-STOCKED; inventory realtime events via the existing outbox + Socket.IO gateway.
4. Then the Prompt 02/03 gaps (batches/serials/counts, assets, procurement) that most Prompt 05 scenarios depend on.

## Part 4+ Auth, Role-Wise Dashboards & Network Hardening — after Part 3 (2026-12-17)

1. Await explicit user instruction for subsequent security/feature parts (authentication/session/OTP hardening — noting `AGENTS.md` §1.4 OTP vendor docs remain `STATUS: BLOCKED`, role-wise dashboard isolation, and network security).
2. Optional pre-commit polish: add deterministic `orderBy` to `reports/metadata` status query if `section 22` ordering flake recurs, align `modular-billing.e2e-spec.ts` with 5-module catalog when consolidating uncommitted Inventory work, and address Prettier/lint formatting before staging all uncommitted work (`Part 1`, `Part 2`, `Part 3`, `Phase 02–07`, `Groq`, `Inventory/Resources`).
3. Deployment ordering when ready to release: commit & push monorepo first, run `deploy-backend.sh` (PostgreSQL backup + `prisma migrate deploy`), smoke-test backend endpoints, then sync `web-frontend/` mirror to `beastzmartin/web-frontend` (`release/...` or `main` after verifying live backend compatibility).

## Master Prompt 04 — after the 2026-12-17 checkpoint

1. Owner review of `docs/product/intelligence/15_TEST_REPORT_HANDOFF_AND_TRACKER.md`; decide whether to commit Prompts 01–04 together.
2. Web UI for stock, material requests, template marketplace and replenishment (no Prompt 02–04 UI exists).
3. Close Prompt 02/03 gaps (serials, batches, procurement) before AI/automation/WhatsApp work that depends on them.

## Part 3+ Security & Module Hardening — after Part 2 (2026-12-17)

1. Await explicit user instruction for Part 3+ scope: attachment security, authentication/session hardening, role-wise dashboard isolation, and network security.
2. When consolidating uncommitted work (Part 1, Part 2, Phase 02–07, Groq, Inventory/Resources) for commit/push: align `task_management_test` migrations (`prisma migrate deploy` against test DBs), resolve the 2 pre-existing TS errors in `backend/test/unit/hrms-lifecycle.spec.ts:285,305` + `project-access.service.ts` legacy lint formatting, and deploy backend before syncing `web-frontend`.

## Part 2+ Remediation & Deployment — after Part 1 Platform Foundation (2026-12-17)

1. Await explicit user instruction for subsequent security, RBAC/IDOR, backend business logic, and module UI parts (Part 2+).
2. When preparing a release commit/deploy: resolve/commit the 2 pre-existing TS errors in `test/unit/hrms-lifecycle.spec.ts`, verify `docker build` + live `/api/v1/health/ready` against Redis/PostgreSQL on target host, and deploy backend before syncing `web-frontend` Cloudflare Workers (`cf:deploy`).

## Master Prompt 03 — after the 2026-12-17 checkpoint

1. Owner review of `docs/product/connected-operations/16_HANDOFF_AND_TRACKER.md`; decide commit of Prompts 01–03 together.
2. Web UI for stock and material requests (task Resources tab, storekeeper queue, my custody).
3. Serial tracking in Prompt 02 (unblocks assets and custody of equipment), then procurement (goods receipt via the canonical receipt command).

## Master Prompt 02 — after the 2026-12-17 checkpoint

1. Owner review of `docs/product/inventory/13_PROMPT03_HANDOFF_AND_TRACKER.md`; decide commit together with Prompt 01 (both uncommitted).
2. Build the web stock UI on the existing APIs (command center, stock directory + item drawer, receive, issue, transfers, reservations, ledger, settings feature switches).
3. Continue Prompt 02 scope: batches/expiry/FEFO, serials, FIFO, stock counts, quality documents, assembly; then performance tests.
4. Do not start Prompt 03 until Prompt 02 is complete and the owner supplies it.

## Groq Integration — After Part 04 (2026-12-16, ALL 4 PARTS COMPLETE)

1. Owner review, commit, and push to `origin` before any deploy (`deploy-backend.sh` runs `pg_dump` backup first and applies migrations `20270127000000`, `20270128000000`, `20270130000000` sequentially; mirror `web-frontend/` after backend deploy).
2. Live smoke verification in `/super-admin/ai/connections`: supply `GROQ_API_KEY` via `PUT /platform/ai/providers/groq/key`, sync catalog, enter cited Groq pricing/capabilities, and verify `ROUTE_CHECK` / `TEXT` / `SPEECH` in the Controlled Playground.
3. Optional UI walkthrough on `/super-admin/ai/*` + resolve `PHX-037` Next 16 build deps, `PHX-033` cascade migration, and `PHX-036` device hardware/push blockers before mobile release.

## Phase 08 Handoff — Phase 07 COMPLETE (2026-12-16)

1. Owner review, then commit and push Phase 02–07 work to `origin` before any deploy (`deploy-backend.sh` backs up first).
2. Wait for the Phase 08 master prompt (AI Assistant, Voice and WhatsApp Integration); do not start it unprompted.
3. Residuals: `PHX-033` schema migration, `PHX-036` physical-device evidence, `PHX-037` web type errors, Prettier fix in `location-retention.domain.ts`.

## Phase 07 Part 2 Handoff — Historical Location Retention (`PHX-028` Facet 2 `LocationRetentionService`) & Release Readiness (2026-12-16)

1. Execute **Master Execution Prompt 07 — Part 2 of 2 (`PHX-028` Facet 2)** when authorized:
   - Fix `LocationRetentionService.sweep()` (`backend/src/modules/location-intelligence/services/location-retention.service.ts:69`) so historical cleanup discovers orphaned `location_points`, `location_place_visits`, `location_geofence_events`, `location_estimated_routes`, `location_attendance_stamps`, `attendance_punch_events`, and `field_client_visits` via bounded batched queries even when `LocationTrackerState` or `LocationWorkspaceConfig` rows are absent/deleted.
   - Coordinate retention ceilings with `TaskLocationService.purgeExpired()` and attendance governance without disturbing finalized payroll/attendance audit history or breaking Part 7.1 quota/advisory-lock/geofence/mobile guarantees.
2. Founder governance & hardware QA blockers (`PHX-036` push FCM/APNs & real Android/iOS device builds, `FD-02` single-owner SMB exception, `PHX-033` cascade overhaul, `PHX-037` Next 16 dependency alignment).
3. Before production deploy: commit & push cleanly, run Part 6.1 `hrms_payslips` preflight, execute `deploy-backend.sh` (backup + `prisma migrate deploy` applying `20270125000000_phx011_workspace_map_allowance`, `20270129000000_phx024_payslip_issuance_identity`, etc.), then sync `web-frontend/`.

## Phase 07 Handoff — Location Intelligence, Maps Quotas, LocationRetention (`PHX-028` Facet 2) & Post-Phase-06 Release Readiness (2026-12-16) — PART 7.1 COMPLETED

1. Execute **Phase 07** when authorized: close `PHX-028` Facet 2 (`LocationRetentionService` orphan `LocationPoint` cleanup), verify `LocationPlatformConfig` migration parity (`google_places_workspace_weekly_limit`), Maps quotas, and geofence/field-tracking items — preserving all Phase 05 attendance/precision and Phase 06 HRMS/Payroll guarantees.
2. Founder governance decision on `FD-02` (single-owner SMB payroll/HR correction exception policy — currently enforced strictly fail-closed across Parts 6.2–6.4).
3. Before deploying Phase 06 (`PHX-024`, `PHX-025`, `PHX-026`, `PHX-005`, `PHX-027`): commit & push cleanly, run Part 6.1 read-only `hrms_payslips` duplicate preflight SQL, execute `deploy-backend.sh` (backup + `prisma migrate deploy` applying `20270129000000_phx024_payslip_issuance_identity`), and sync `web-frontend/` only after the backend is live.
4. Schedule dedicated `PHX-033` archival/cascade migration and `PHX-037` Web Next 16 dependency alignment.

## Phase 06 Part 4 Handoff (`PHX-005` / `PHX-027` — HRMS Recruitment, Offboarding, Employee Documents & Public Careers, 2026-12-16) — COMPLETED

1. Execute **Master Execution Prompt 06 — Part 4 of 4 (`PHX-005` / `PHX-027`)**: enforce Maker-Checker SoD, state-machine guards, scope checks, and linked-approval consistency across `HrmsRecruitmentService` and `HrmsOffboardingService`, protect employee confidential documents, and filter Public Careers endpoints to `ACTIVE` workspaces only — while preserving all Part 6.1 (`PHX-024`), Part 6.2 (`PHX-025`), and Part 6.3 (`PHX-026`) protections.
2. Founder governance review on `FD-02` (single-owner SMB payroll approval exception policy — currently enforced fail-closed).
3. Before deploying Phase 06 to production: commit & push cleanly, run Part 6.1 read-only `hrms_payslips` duplicate preflight SQL, run `deploy-backend.sh` (backup + `prisma migrate deploy` applying `20270129000000_phx024_payslip_issuance_identity`; Parts 6.2 & 6.3 require no migration), and mirror `web-frontend/` only after backend is live.

## Phase 06 Part 3 Handoff (`PHX-026` — HRMS Expenses, Loans, Benefits & Performance Transactional Linked Approvals, 2026-12-16) — COMPLETED

1. Execute **Master Execution Prompt 06 — Part 3 of 4 (`PHX-026`)**: repair `hrms-expenses-benefits.service.ts` and `hrms-performance.service.ts` so Expenses, Loans, Benefits, and Performance enforce `decideLinkedApproval`, never swallow submission/workflow errors in `catch {}`, serialize concurrent decisions with atomic `PENDING` claims + advisory locks + `AuthorizationService.lockActorAuthority`, and enforce person-level maker-checker SoD and in-TX audit/outbox persistence — while preserving all Part 6.1 (`PHX-024`) and Part 6.2 (`PHX-025`) guarantees.
2. Follow with Part 6.4 (`PHX-005`/`PHX-027`: Recruitment/Offboarding SoD, state guards, scope & Public Careers `ACTIVE` workspace filter).
3. Founder governance review on `FD-02` (single-owner SMB payroll approval policy — currently enforced fail-closed).
4. Before deploying Phase 06 to production: commit & push cleanly, run Part 6.1 read-only `hrms_payslips` duplicate preflight SQL, run `deploy-backend.sh` (backup + `prisma migrate deploy` applying `20270129000000_phx024_payslip_issuance_identity`; Part 6.2 requires no migration), and mirror `web-frontend/` only after backend is live.

## Phase 06 Part 2 Handoff (`PHX-025` — Payroll Maker-Checker SoD for Retro Adjustments & Reversals, 2026-12-16) — COMPLETED

1. Execute **Master Execution Prompt 06 — Part 2 of 4 (`PHX-025`)**: harden maker-checker separation of duties across `decideRetroAdjustment` (remove `HRMS_PAYROLL_PREPARE`, enforce `createdById !== actorId`), `reverseRetroAdjustment` (stop auto-approving counter-entry under `actorId`), and `reverseRun` (two-stage initiation & independent approval rather than single-actor auto-finalize, plus Founder decision `FD-02` for solo-owner SMB workspaces), while preserving all Part 6.1 (`PHX-024`) run/payslip identity, locking, atomic finalization, and historical immutability guarantees.
2. Follow sequentially with Part 6.3 (`PHX-026`: Expenses/Benefits/Performance transactional linked approvals) and Part 6.4 (`PHX-005`/`PHX-027`: Recruitment/Offboarding SoD, state guards, scope & Public Careers `ACTIVE` filter).
3. Before deploying Part 6.1 to production: commit & push cleanly, run the read-only `hrms_payslips` duplicate preflight SQL (`docs/project-phoenix/phase-06/part-01/04-HISTORICAL-PAYSLIP-AND-MIGRATION-SAFETY.md`), run `deploy-backend.sh` (backup + `prisma migrate deploy` applying `20270129000000_phx024_payslip_issuance_identity`), and mirror `web-frontend/` only after the backend is live.

## Groq integration — after Part 03 (2026-12-16)

1. Live verification with an owner-supplied Groq key: strict JSON, tool calling and qwen3.8-27b vision against api.groq.com.
2. Owner decisions: enable `toolsEnabled` / `visionEnabled`, pick `defaultVisionModel`, enter Groq prices.
3. UI for `assistant.ask`, proof summaries and receipt drafts; optionally route WhatsApp free-text questions to `assistant.ask`.
4. Part 04 per the master prompt series.

## Groq integration — after Part 02 (2026-12-16)

1. Live verification once the owner supplies a Groq key: transcription, translation and Orpheus TTS against api.groq.com with a consented, non-sensitive recording; real-device recording on Android and iOS.
2. Owner decisions: Groq speech prices (per audio hour, per million characters); whether to approve an audio converter for WhatsApp voice replies.
3. Deploy backend with migrations `20270127000000` and `20270128000000` together, then web/mobile.
4. Part 03 per the master prompt series; Part 04 Control Center UI on the provider endpoints.

## Groq integration — next (2026-12-16)

1. Owner supplies a Groq key → save via `PUT /api/v1/platform/ai/providers/groq/key`, sync, and run a live smoke test of chat + `/models` (report separately from stand-in results).
2. Owner approves Groq prices (from Groq's pricing page) → enter per model via `PUT /platform/ai/providers/models/price`.
3. Commit and deploy the backend with migration `20270127000000_groq_provider_foundation` (normal `deploy-backend.sh`, backup first) before any client uses the provider endpoints; then review live AI settings (AI-SETTINGS-PARTIAL-RESET).
4. Groq Part 02 (speech: transcription, translation, synthesis) on the declared extension contracts; Part 04 builds the Control Center UI on the new endpoints.

## Phase 06 Handoff — HRMS, Payroll, Payslip Identity, Independent Financial Approval & Employee Lifecycle Integrity

1. Execute **Master Execution Prompt 06** (`PHX-024` `HrmsPayslip.payslipNumber` multi-run/reversal collision, `PHX-025` retro adjustment & payroll reversal SoD, `PHX-026` transactional linked approvals in Expenses/Benefits/Performance, `PHX-027` Recruitment/Offboarding SoD, state guards & Public Careers filtering), preserving Phase 05 Parts 5.1–5.4 contracts (`HrmsAttendancePeriodSnapshot`, `AttendanceMonthlySummary`, `AttendanceRecord.payableUnits` `4dp`, finalized `HrmsPayrollRun` immutability, `PHX-009` approved `TimeEntry` locks, `PHX-008` CSV escaping, `PHX-035` authenticated `apiDownloadBlob`).
2. Obtain explicit Product/Founder sign-off on: (a) widening `HrmsAttendancePeriodSnapshot` / `HrmsPayrollInput` / `HrmsPayrollRunItem` from `Decimal(6,2)` to `Decimal(8,4)` + `rowHash` v2; (b) `FD-03` & `FD-04` (`PROPOSED` Android ML Kit/CameraX/FCM SDKs, iOS APNs vs FCM token alignment, Xcode prebuild + physical Android/iOS device QA for remaining `PHX-036` items); (c) `FD-01` OTP vendor documentation.
3. Dedicated Location-Retention Phase (`PHX-028` Facet 2): Fix `LocationRetentionService.sweep()` (`line 69`) to include orphan `LocationPoint` workspaces.
4. Dedicated Web/Infra Phases (`PHX-037`, `PHX-034`): Reconcile local Next 14 vs declared Next 16 + `@opennextjs/cloudflare`, remove stale `.next-*` includes from `web-frontend/tsconfig.json`, and run unified commit + `prisma migrate deploy` before deploying backend.

## Phoenix phase 05 part 4 of 4 — COMPLETED (2026-12-16)

- Completed: Offline persistence & dedup (`phx036-offline-sync` `6/6`, `attendance-offline-part04-postgres` `5/5`), QR capability & permissions (`phx036-qr-and-permissions` `4/4` mocked + `attendance-qr-part04-postgres` `2/2` + `swiftc -parse`/`withAtmpNative.js`), `PHX-035` authenticated CSV downloads (`phx035-csv-downloads` `4/4` + live Chromium `BROWSER-01..10` `10/10` + `attendance-v3-part07-postgres` `5/5`), and `§46` overnight reconciliation (`attendance-final-reconciliation-part04-postgres` `1/1`), plus Parts 5.1–5.3 & security PG16 regressions (`15/15`, `13/13`, `7/7`, `21/21`). Docs: [`docs/project-phoenix/phase-05/part-04/`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-04/06-PHASE-05-COMPLETION-REPORT.md).

## Phoenix phase 05 part 4 of 4 (next scheduled attendance part — `PHX-035` & `PHX-036`)

1. Execute Master Execution Prompt 05 Part 4 of 4: Attendance CSV export precision/auth hardening (`PHX-035` in `AdjustmentLedgerPanel` / `ImportWizardPanel` preserving 4dp units & formula escaping) and Mobile offline punch / QR client contract hardening (`PHX-036`), honoring Part 5.3 handoff contracts in [`docs/project-phoenix/phase-05/part-03/05-PART-03-COMPLETION-REPORT.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-05/part-03/05-PART-03-COMPLETION-REPORT.md).
2. Dedicated Location-Retention Phase (`PHX-028` Facet 2): Update `LocationRetentionService.sweep()` (`line 69`) to discover workspaces from `locationPoint` (and visits/events) as well as `locationTrackerState` so orphaned location telemetry obeys retention policy.
3. Obtain Founder / Product sign-off on whether to widen `HrmsAttendancePeriodSnapshot`, `HrmsPayrollInput`, and `HrmsPayrollRunItem` from `Decimal(6,2)` to `Decimal(8,4)` with `rowHash` v2 for single unpaired `0.125` hourly leaves.
4. Before deploying backend changes, commit all Phase 02–05 changes cleanly, push to `origin`, run preflight overflow checks on production, and deploy via `deploy-backend.sh` (`prisma migrate deploy`, never destructive).

## Phoenix phase 05 part 3 of 4 — COMPLETED (2026-12-16)

- Completed: Float-to-Decimal precision inventory (`51` migrated columns + `66` retained Floats), exact Decimal fixes across HR/HRMS calculators/services, UTC-midnight `calendarDays` fix, `HrmsPortalAdminController` serializer, Level 1–6 verifier & cursor backfill (`attendance-precision-reconciliation.ts`), disposable PG16 migration rehearsal (`MIG-01..10`), and PG16 E2E (`7/7` + prior `28/28` + `30/30`).

## Integrations & Administration premium UI (2026-12-15)

1. Check dark mode, 390 px width, and pages with real data (connections, activity, pending invitations, modular billing items).
2. Done 2026-12-15: web released (`2401b66` / mirror `104f638`). Backend deploy waits for Phoenix 05 part 3–4 to finish (owner choice); then commit backend + migrations `20270125000000`, `20270126000000` (additive) and deploy.

## Phoenix phase 05 part 3 of 4 (next scheduled attendance part)

1. Execute Master Execution Prompt 05 Part 3 of 4: Float-to-Decimal precision & payroll reconciliation (`PHX-028`, reconciling any pre-existing uncommitted Part 03 drafts in `attendance-calculator.ts`, `hrms-payroll-runs.service.ts`, `attendance-leave-decimal-part03.spec.ts`, and `attendance-decimal-part03-postgres.e2e-spec.ts`), preserving Part 5.1 work-date/locking and Part 5.2 adjustment provenance + `PHX-009` time-entry locks.
2. Execute Part 5.4 (`PHX-035` CSV export hardening & `PHX-036` mobile offline/QR client contract).
3. Before re-running Phase 02/04 PG16 HTTP E2E regressions on `task_management_phx05_test`, run `prisma migrate deploy` so `20270126000000_phx022_client_approval_cycle` is applied.
4. Commit and push Phase 05 parts alongside prior Phoenix phases only after all 4 parts complete and full CI/typecheck runs cleanly.

## Phoenix phase 04 (2026-12-15)

1. Owner: decide FD-P4-1 (do client approvals of the earlier delivery count after a reopen?). If "no": nullable `client_approvals.completion_cycle` + filter in `refreshSignOff`.
2. Commit phases 02–04, push, deploy the backend (phase 02 needs migration `20270125000000`).
3. Owner: run the read-only checks in `docs/project-phoenix/phase-04/10-DATA-INTEGRITY-AND-MIGRATION.md` on production.
4. Next: Master Prompt 05 (attendance, time, shifts, payroll input).

## Phoenix phase 03 (2026-12-15)

1. Commit the phase 03 files by name (separately from phase 02), push, then deploy the backend with `deploy-backend.sh` (no migration).
2. Owner: run the read-only creator-only project query (`docs/project-phoenix/phase-03/06-…`) on production and decide per row.
3. Owner: decide whether to approve a mobile Google SDK that accepts a nonce (FD-P3-1); then wire `/auth/google/native/start` in `coordinator.ts`.
4. Next: Master Prompt 04 (task lifecycle, approvals, evidence, client sign-off); reuse `lockActorAuthority` for any grant-like write.

## Dashboard SaaS visual upgrade (2026-12-15, `c9edb72` live push)

1. Verify live rendering on `dash.intellix.bot` (deployed from `beastzmartin/web-frontend` `main` @ `c9edb72`) in Light & Dark modes across desktop (`1440px`), tablet, and mobile (`390px`), including hover tooltips on `VelocityTrendChart`, donut breakdown, 4-col department bento cards, inline approval Approve/Reject + proof preview dialog, integration toggle/configure states, and `+ Create Project` modal flow.
2. When pushing `fix/bugs-and-misc-improvements` to `origin`, preserve commits `091cdaf` and `e701af6`.

## Dashboard redesign post-deploy check (2026-12-14, `d1ede6c`)

1. Spot-check live `/dashboard` on `dash.intellix.bot` (post Next 16 Cloudflare deploy of `d1ede6c`) in light/dark themes, 390px mobile width, and across Owner multi-tab, Manager, HR & Attendance, `MY_WORK`, Personal, and `Guest` perspectives (plus Edit Dashboard reorder/resize/save/reset and `TaskDetailDrawer` hover prefetch + `Esc`).
2. When pushing `fix/bugs-and-misc-improvements` to `origin`, preserve/include commit `091cdaf` (`feat(web): redesign /dashboard to match Tasks visual system`).

## Project Phoenix Phase 01 -> Gate 0 & Phase 2A Priorities (`2026-12-14`, verified @ `47d2774+M`)

1. **Gate 0 (`PHX-N01`) — Reconcile, Test & Push Working Tree**: Review and commit the `49` modified / `4` untracked Phase 02 files cleanly (`PHX-001..023`, `035`, `039`) after full PG16 E2E + Web/Mobile checks pass; run `PHOENIX_05` read-only SQL checks #1 and #4 before production deployment (`docs/project-phoenix/phase-01/10-PRIORITIZED-REMEDIATION-PLAN.md`).
2. **Gate A (`PHX-024`, `PHX-025`, `PHX-026`, `PHX-027`) — Stop-Ship Payroll & HRMS Finance Repairs**: Fix unique payslip collision (`finalizeRun`), enforce strict Maker-Checker SoD on retro adjustments & reversals, wire transactional `decideLinkedApproval` + conditional `PENDING_APPROVAL` claim in Expenses/Loans/Performance (removing swallowed `catch {}`), filter `status='ACTIVE'` on Public Careers & harden Recruitment/Exit state/SoD guards.
3. **Gate B (`PHX-032`, `PHX-034`, `PHX-029`, `PHX-037`, `FD-01`)**: Fix `RedisService` 3-retry termination, probe `/health/ready` in `Dockerfile:62` + automated image rollback tag + unified PG16/Redis/Web/Mobile CI, replace WA STOP/START `.slice(-10)`/`.slice(-8)` with full E.164 `WhatsAppIdentityService`, align Web `next 16` + `@opennextjs/cloudflare` (`FD-05`), and collect Founder OTP vendor docs (`FD-01`).
4. **Founder Approvals (`FD-01`..`FD-09`)**: Decide Wave 1 Web launch scope (`FD-06`), 1-owner SMB payroll reversal rule + target tax jurisdictions (`FD-02`), iOS APNs HTTP/2 vs FCM (`FD-03`), Android `PROPOSED` native SDKs (`FD-04`), and duplicate reporting/billing consolidation (`FD-08`) — full list in [`docs/project-phoenix/phase-01/11-FOUNDER-DECISIONS.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-01/11-FOUNDER-DECISIONS.md).

## Tasks page and sidebar redesign (2026-12-14)

1. Owner review, then commit separately from the Phoenix work in the same folder.

## Phoenix remediation: after section 06 (2026-12-14)

1. Review and commit sections 04–06 (uncommitted; the folder also holds another session's PHX-028/035 work, commit that separately).
2. Check in a browser: the client portal request and the sign-off list with two clients.
3. Prompt 07 of 66. AUD-01, 02, 04 and 08 below are done by sections 04–06.

## Audit remediation priorities (2026-12-14)

1. AUD-01/02: validate duplicate-task destinations and enforce creation/assignment approvals, with PostgreSQL negative tests.
2. AUD-03/05/06: enforce linked financial workflows, atomically claim pending decisions, surface/recover workflow submission failures.
3. AUD-04/07: normalize throttle TTL units and production Redis reconnection; verify deployment configuration without exposing secrets.
4. AUD-08/09: make creation holds durable and expand CI to database E2E, migration and frontend/drift checks.
5. Restore matching local web dependencies, complete full backend typechecking, reconcile AUD-10 governance/error-contract inconsistencies. See `docs/audits/PROJECT_ISSUE_AUDIT_2026_12_14.md`. No fixes applied during audit.

## Mobile Native Builds, Physical Device QA & `PROPOSED` SDK Decisions (`2026-12-14`, `DEC-369` `IMPLEMENTED`, uncommitted)

1. **Owner Approval (`PROPOSED` Native Dependencies)**: Approve/decline adding `com.google.mlkit:barcode-scanning` + `androidx.camera:camera-*` (Android QR camera view), `@react-native-firebase/app` + `@react-native-firebase/messaging` + Firebase config files (FCM push tokens), and `react-native-maps` (`NATIVE_CONFIG.md`) before EAS production binary builds.
2. **Native Build & Prebuild Validation**: On a provisioned macOS/CI runner with CocoaPods and Android SDK (`eas build --platform all` or `npx expo prebuild --clean` + `xcodebuild` / `./gradlew assembleRelease`), compile iOS & Android binaries and fix any pod/Gradle environment issues.
3. **Physical iOS & Android Device Verification**: Execute end-to-end checks on real phones covering Camera2 live front selfies (no gallery bypass), foreground GPS + mock detection, disclosure-gated background location tracking, live audio recording/playback/speech dictation, document viewing, Keychain credential persistence, connectivity transitions, and `atmp://` / `https://app.atmp.io` deep links.

## Personal Workspace, Analytics, Team Access & Directory Parity (`2026-12-14`, `DEC-368` `IMPLEMENTED`, uncommitted)

1. Run full `cd backend && npm run typecheck` on a >=12 GB CI runner, then run `npm run openapi:export` and `cd mobile-frontend && npm run generate:api` to publish `/billing/personal`, `/team-access/roles`, `/team-access/preview`, and `/projects/:projectId/membership-request` into OpenAPI & mobile generated types.
2. Perform signed-in Web & Mobile walkthroughs verifying Personal Billing, Personal Analytics vs Org Analytics separation, Private vs Shared dashboards, 4-mode non-impersonating Team Access preview, and read-only Public Project contributor requests.

## Attendance & HRMS security (`2026-12-13`, `DEC-366`)

1. Review and merge `feat/attendance-security`.
2. Owner decision: should expenses, loans, requisitions, exits, appraisals, transfers and payroll runs also wait for a linked approval workflow?
3. Show attendance times in the workspace timezone on the remaining Web screens.
4. Check the Mobile screens on a device.

0. Merge `feat/whatsapp-assistant` (live backend `eacdc24`) into `main` and `feat/mobile-app`.

## My Workplace — Employee Self-Service (`2026-12-14`, `DEC-367` `IMPLEMENTED`, uncommitted)

1. **Owner Product Decision**: Confirm whether to add baseline self-service permissions (`workplace.*`, `hrms.policies.view`, `hrms.helpdesk.submit`, `hrms.grievances.submit`, `hrms.workforce.request`, and optionally `hrms.payslips.self` / `hrms.expenses.apply`) to `PROJECT_MANAGER` and/or `MEMBER` system role templates in `backend/src/modules/rbac/constants/permissions.constant.ts` (`docs/security/MY_WORKPLACE_SELF_SERVICE_REPORT.md` §4).
2. Run `cd backend && npm run openapi:export` and `cd mobile-frontend && npm run generate:api` before staging/committing so generated API contracts include `/workspaces/:workspaceId/my-workplace/*` and `accessContract.myWorkplace`.
3. Perform signed-in Web (`/my-workplace`, Workspace Settings `Modules`, HRMS Settings `Features`) and Mobile (`More` -> `My Workplace`, deep link `atmp://my-workplace`) walkthroughs across `PROJECT_MANAGER`, permitted `MEMBER`, plain `MEMBER`, `HR_ADMIN`, `GUEST`, and `EXTERNAL_CLIENT` accounts.

## Enterprise Mobile Authorization, Deep Linking, Offline & Navigation (`2026-12-13`, `DEC-366` `IMPLEMENTED`, uncommitted)

1. When staging commits on `feat/mobile-app`, run `git rm --cached mobile-frontend/node_modules` to drop the legacy tracked symlink (`mode 120000`) cleanly, then stage `DEC-366` files (`docs/security/MOBILE_RBAC_NAVIGATION_AUDIT_REPORT.md`).
2. Perform a signed-in walkthrough on a test workspace once native binaries (`REL-BLK-001`) are available (verifying live deep links, Directory tab isolation, workspace switch outbox safety, and Offline check-in/check-out policies across Employee, Manager, HR, Guest, and External Client roles).

## Enterprise Web Authorization, Navigation & UX (`2026-12-13`, `DEC-365` `IMPLEMENTED`, uncommitted)

1. Perform a live multi-role signed-in walkthrough (`Owner`, `Manager`, `HR`, `Employee`, `Guest`, `External Client`) in the web browser verifying sidebar navigation, `⌘K` Command Palette, `/dashboards` Personal vs Shared separation, and 403 recovery on live role changes ([docs/security/WEB_RBAC_NAVIGATION_AUDIT_REPORT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/security/WEB_RBAC_NAVIGATION_AUDIT_REPORT.md)).
2. Review, stage, and commit `DEC-365` Web + Backend changes cleanly once detached `REBASE_HEAD` and earlier security work are reconciled.

## Task Management Security Hardening & UI Capabilities (`2026-12-13`, `DEC-364` `IMPLEMENTED`, uncommitted)

1. Repair the circular `mobile-frontend/node_modules` symlink (`npm ci` in `mobile-frontend`) and run `npm run typecheck`, `npm run check:api-drift`, and Jest on mobile task tests.
2. Optionally add a dedicated HTTP E2E test for `ProjectCollaborationService.downloadFile` `taskAttachment` visibility blocking on `PRIVATE`/`RESTRICTED` projects.
3. Export updated OpenAPI schema (`cd backend && npm run openapi:export` + `cd mobile-frontend && npm run generate:api`) when committing `DEC-363` + `DEC-364` changes.

## Enterprise Tenant Security & IAM Hardening (`2026-12-13`, `DEC-363` `IMPLEMENTED`, uncommitted)

1. Reconcile the detached git rebase (`REBASE_HEAD`) and duplicate `20270118000000_notification_command_center` / `20270119000000_notification_command_center` migration before staging/committing `DEC-363` security hardening changes ([docs/security/BACKEND_RBAC_TENANT_SECURITY_AUDIT_REPORT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/security/BACKEND_RBAC_TENANT_SECURITY_AUDIT_REPORT.md)).
2. Run full `cd backend && NODE_OPTIONS=--max-old-space-size=6144 npm run typecheck` on a higher-memory build machine and update `backend/test/e2e/module-switch-rbac-security-postgres.e2e-spec.ts:202` `MEMBER` `/hrms/me/portal` expectation to align with `DEC-337` (`403`).
3. Run `cd backend && npm run openapi:export` and `cd mobile-frontend && npm run generate:api` if OpenAPI schema consumers need the extended `accessContract` / security fields exported.
0. Merge `feat/whatsapp-assistant` (live backend `eacdc24`) into `main` and `feat/mobile-app`.

## WhatsApp assistant phase 4 (`DEC-365`) — next

1. Done 2026-12-13: backend and web released.
2. Owner: delete the old webhook entry in IntellixAPI; name the pilot workspace. Then merge the four phases into `main`.
3. Check the real price of WhatsApp service messages and set the `whatsapp_messages` rate.
4. Decide when data retention moves from REPORT to APPLY; until then message text is counted, not removed.
5. Pilot in the order of `docs/architecture/WHATSAPP_PHASE4_CONTROLS.md` section 7.
6. Remove the un-keyed webhook address once IntellixAPI uses the keyed one; patches for both versions are listed in the phase 4 document, section 11.
7. Fix the template check for WhatsApp invitations (KNOWN_ISSUES WA-6).

## Webhook URL key and permanent backend address (2026-12-13) — next

1. Owner: register the keyed webhook URL on `https://backend.intellix.bot` in IntellixAPI, then confirm a message is stored with authenticity `URL_KEY` (WA-KEY-01).
2. Check the Vercel variables for the retired tunnel address (OPS-URL-01); the server is clean.
3. Turn off `INTELLIX_WEBHOOK_ALLOW_UNSIGNED` once the keyed URL works (WA-KEY-02).

## WhatsApp AI Tasks & Ideas — Handoff to Claude (`DEC-362` Phase 1 Done)

1. Obtain and inspect exported IntellixAPI Postman collection JSON to verify `INTELLIX_API_KEY` auth scheme, free-form text, interactive buttons/lists, and media download contract.
2. Execute **Phase 2** (`WhatsAppInboundEvent` durable worker via `HubJobsService`, workspace webhook persistence into `whatsapp_inbound_events`, canonical E.164 verified user resolution, workspace selection/pinning, scoped Redis session state, `fetchMedia` + `AiTaskCreatorService.transcribe` voice normalization) wiring into `Phase2ReplyTransport` (`WhatsAppAssistantReplyService`).
3. Execute **Phase 3** (AI Tasks & Ideas drafting, mandatory human confirmation, idempotent domain execution) and **Phase 4** (workspace governance settings, rate limits, FinOps ledger, 90-day retention, rollout).
## WhatsApp assistant (`DEC-363`) — next

1. Owner: approve commit and push of `feat/whatsapp-assistant`, then deploy (additive migration).
2. Owner: set `INTELLIX_WEBHOOK_URL_KEY`, register the keyed webhook URL in IntellixAPI, then turn unsigned webhooks off. Rotate the API key that was pasted into the phase document.
3. After the keyed address has received a real message: apply `.private/remove-unkeyed-whatsapp-webhook.patch` as its own release (removes the un-keyed webhook address; order in the phase 2 document, section 8).
4. Pilot with one workspace: text, then voice (`docs/architecture/WHATSAPP_PHASE2_INBOUND_WORKER.md` section 8).
5. Phase 3 is done (`DEC-364`): after text and voice work in the pilot, set `WHATSAPP_ASSISTANT_DRAFTING_ENABLED=true` and check real Hindi, Hinglish and English messages.
6. Phase 4: workspace settings, limits and budgets, 90-day retention (events and drafts), monitoring.

## Premium UI upgrade complete (`DEC-354`…`DEC-360`) — next

1. Signed-in walkthrough on a test workspace (web and a device), including AI fill (tasks, ideas) with a live provider.
2. Commit per phase from the file lists in `.ai/CURRENT_TASK.md` (other sessions' work is also uncommitted).
3. Follow-ups in `docs/audits/PREMIUM_UI_UPGRADE_REPORT.md` §6 (task drawer split, board load-more, People tab split, idea drawer order/feed, detail headers, department trend).

## Premium UI phase 6 follow-ups (`DEC-359`)

1. Signed-in check: `/departments` figures (unassigned count), card assign-task, detail page; phone More → Departments, rows, Assign task.
2. Web department detail layout redesign; a 4-week trend needs a server endpoint first.
3. Phase 7: polish (keyboard shortcuts, motion, empty states, dark mode pass) and a full before/after table.

## Premium UI phase 5 follow-ups (`DEC-358`)

1. Signed-in check of `/ideas`: New idea → Fill with AI / Speak / Undo, look-alike note, quick capture, figures as filters, board/list/grid/calendar, promote.
2. Idea drawer restructure and a Feed (Top/New/Trending) view.
3. Phase 6: Departments.

## Premium UI phase 4 follow-ups (`DEC-357`)

1. Signed-in check of `/projects` (tabs, filters, all six views, kanban drag, templates, every modal) and a project's tabs; mobile Add task inside a project.
2. Split `ProjectPeopleTab.tsx`; add owner/last activity columns to the projects table; restyle the project detail header.
3. Phase 5: Ideas.

## Premium UI phase 3 follow-ups (`DEC-356`)

1. Signed-in check of `/tasks`: quick add (top, Today, Mine), Tab → composer, complete/reopen with a proof-gated task, board columns with more than 50 tasks, calendar month switching, drawer opening from a hovered row.
2. Phase 4: Projects (split the 2,049-line page).

## Premium UI phase 2 follow-ups (`DEC-355`)

1. Signed-in check with a live AI provider: web composer (one draft → Assign; several → Create; Undo; voice; idea → tasks linked) and the phone sheet on a device.
2. Remove the deprecated `AiTaskCreatorDialog` wrapper after one release.

## Premium UI upgrade (`2026-12-11`, `DEC-354` phase 1 `IMPLEMENTED`, uncommitted)

1. Phase 2: one task composer (manual + AI in the same form) on web and mobile; fix the mobile AI mode that keeps only the first draft's title/description/priority/due (prompt §4).
2. Phase 3: Tasks pages on the shared components and `useWorkspaceQuery`; split `TaskDetailDrawer.tsx`; build `DetailPanel` and `InlineEdit`.
3. Phases 4–7: Projects, Ideas, Departments (incl. new mobile Departments list), polish and before/after performance numbers.
4. Owner decision: add an ESLint config for `web-frontend` (`npm run lint` currently cannot run).

## Notification Command Center (`2026-12-11`, `DEC-351` `IMPLEMENTED`, uncommitted)

1. Owner review of the DEC-351 files (list in `.ai/CURRENT_TASK.md`); commit only those, push, deploy backend with `infrastructure/deploy/deploy-backend.sh` (it backs up and runs `prisma migrate deploy`).
2. Signed-in browser check of `/alerts-wallet` (all 8 views, a billing-less admin, a logs-less admin) and the mobile Alerts & wallet screen.
3. In a test workspace after deploy: one official and one own-account send per channel, one fallback with a $0 wallet (must not send officially).
4. Optional: Meta Embedded Signup (NCC-L1), stored policy decision per delivery (NCC-L3), selected-recipient picker on web (NCC-L4).

## Member lifecycle upgrade (`2026-12-11`, `DEC-350` `IMPLEMENTED`, uncommitted)

1. Owner review of the uncommitted DEC-350 files (list in `.ai/CURRENT_TASK.md`), then commit and push; deploy backend per `docs/operations/VPS_DEPLOYMENT.md`.
2. After deploy: `npm run members:integrity-audit:prod` in the backend container (dry run), review, then decide on `-- --apply`.
3. Browser check of web `/activate` with an email-only invitation while phone verification is required, and of Account › My workspaces › Leave.
4. Owner decision on member HR self-service (MEM-FLOW-P1-5 / DEC-337).
5. Production universal-link domain and association files (MEM-UL-001).
6. Follow-ups: single lifecycle state-machine service (MEM-ORCH-001); mobile My Work on `mineMode=MY_WORK`; verify socket room disconnect on revocation (MEM-RT-001).

## Notification Systems, Alerts & Wallet & Customer WhatsApp Channel Upgradation (`2026-12-11`, `DEC-349` `PROPOSED`)

1. Review [docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md) and execute the 5-phase Master Upgradation Prompt (Backend Billing/Webhook/Wallet Alerts Fix -> Customer Official-vs-BYO Channel Selector & Dynamic Template Catalog -> Web Admin Alerts & Wallet + Notifications Hub -> Mobile Parity -> Verification & Tests).

## Complete Member Flow Upgradation (`2026-12-11`, `DEC-348` `PROPOSED`)

1. Review [docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md) and approve/execute the 5-phase Master Solutions & Upgradation Prompt (Backend Lifecycle/Seats/Consent/Auth -> Member Self-Service RBAC -> Web Fixes -> Mobile Parity & Deep Links -> Verification & Tests).

## Projects, Approvals & Ideas Redesign follow-ups (`2026-12-11`, `DEC-347`)

1. Review & stage `mobile-frontend/` changes (`RecordCard`, `ProgressBar compact`, `features/projects`, `features/approvals`, `features/ideas`, `tests/unit/projects-approvals-ideas-redesign.test.tsx`) together with `.ai/` memory updates cleanly on `feat/mobile-app`.
2. When native binaries (`REL-BLK-001`) or live authenticated web preview credentials are available, verify physical OS `200%` Dynamic Type scaling and end-to-end authenticated gestures on `ProjectsHome`, `ProjectDetail`, `ApprovalsInbox`, `ApprovalDetail`, `IdeasHome`, and `IdeaDetail`/`IdeaConvert`.

## Known-issues sweep follow-ups (2026-12-11, `DEC-346`)

1. Review and commit the DEC-346 hunks (wallet holds, stale check-in live state, `warningOnInverse`, analytics keys, RBAC report command); deploy backend (no migration).
2. Owner, after deploy: `ssh root@162.35.39.181 'docker exec intellix-backend node dist/scripts/report-member-hrms-access.js'` (read-only) and review the list (RBAC-HRMS-002).
3. Regenerate the shared Prisma client (`npx prisma generate` in `backend/`) so `data-retention-postgres.e2e-spec.ts` type-checks (TSC-RET-001).
4. Optional: `HeroMetricCard` graphite accents → `*OnInverse` tokens (UIX-INV-001); live dark-mode check of the Attendance hero.

## R2-only storage, offsite backups, 12-month retention (2026-12-10, `DEC-342`)

1. ~~Part A (R2-only uploads, no silent local fallback, migration script)~~ done, uncommitted on `feat/r2-storage-retention` (worktree `/Users/muzammil/Documents/tms-r2-storage`): review, commit, merge into `feat/mobile-app`, deploy.
2. ~~Part B: encrypted daily pg_dump to a separate R2 bucket + restore drill~~ done (`DEC-343`, uncommitted). Owner one-time setup: `docs/operations/BACKUP_AND_RESTORE.md`; then run the backup and drill once by hand on the VPS.
3. ~~Part C: 12-month retention with admin export~~ done (`DEC-344`, uncommitted; completed tasks archive-only). Keep report mode for one month, confirm the attendance period with a CA, then switch to apply in Super Admin.
5. Review, commit and merge `feat/r2-storage-retention` (Parts A–C) into `feat/mobile-app`, then deploy (migration `20270117000000_data_retention` is additive).
4. Owner: create R2 buckets/tokens and the backup encryption key. Today the only backup is the pre-deploy dump on the same VPS.

## Post-Graphite 2.0 Single-Screen Login & Mobile UI Transformation (`DEC-340`, `DEC-339`, `DEC-338`)

1. **Review & Commit Mobile/Web/Backend Change Set**: Stage hunks cleanly across `mobile-frontend/`, `backend/`, `web-frontend/`, `contracts/`, and `.ai/` on `feat/mobile-app`, push to `origin`, and follow `AGENTS.md` §4 for backend deployment (non-destructive backup + `prisma migrate deploy`).
2. **Physical Native Device Verification (`REL-BLK-001` / `UIX-012`)**: Once native `ios/` and `android/` Xcode/Gradle binaries are initialized, run VoiceOver (iOS), TalkBack (Android), Dynamic Type `1.3x`–`2.0x` (including single-screen `LoginScreen` & `<Sheet>` verification panels), native GPS/camera/QR/selfie hardware capture, haptic hardware confirmation, real Google Sign-In SDK flow, and authenticated Light/Dark walkthrough across all modules (`tests/integration/live-*.test.ts`).
3. **Owner Decisions Pending**:
   - `AUDIO-MOD-001`: Approve linking `AtmpAudioRecorder`/`AtmpAudioPlayer` TurboModules or a native audio package (`mobile-frontend/src/infrastructure/audio/*` currently fails closed cleanly on native).
   - `FONTS-001` / `UIX-019`: Supply/bundle OFL `IBMPlexSans-*` and `JetBrainsMono-*` `.ttf` files under `mobile-frontend/assets/fonts/`.
   - `UIX-022`: Apply the drafted `AGENTS.md` §5 mobile governance section (blocked from automated agent edit by permission classifier).
   - `UIX-024`, `RBAC-HRMS-002..004`, `DEVDB-001`, `EVD-002`.

## Members never see HRMS follow-ups (2026-12-10, `DEC-337`)

1. ~~Browser check (LIVE-337)~~ done 2026-12-10; device check still open.
2. Commit DEC-337 files (hunks), push, deploy backend; after the first boot run `npm run rbac:report-member-hrms` on production and review the list with the owner (RBAC-HRMS-002).
3. Owner decisions: member home for payslips/expenses/helpdesk (RBAC-HRMS-004); whether PROJECT_MANAGER should keep HRMS (RBAC-HRMS-003); one "My tasks" definition (UIX-024).
4. Mobile dark mode UIX-027 / UIX-028 once the other mobile design session is done.

## Mobile tab bar & More hub follow-ups (2026-12-10, `DEC-336`)

1. Review and commit the DEC-336 files listed in `.ai/CURRENT_TASK.md` (stage hunks: several files also carry other sessions' uncommitted edits). Backend change needs push + `deploy-backend.sh` to reach the live server.
2. ~~Web: switch Workload gating to `workload.read` (`NAV-WORKLOAD-WEB`).~~ Done in DEC-337 session.
3. Dark-mode fixes: `HrmsDirectoryScreen` rows (`UIX-027`), `TodayAttendanceCard` clock and buttons (`UIX-028`).
4. Optional: in-app editors for roles / attendance settings once the owner wants admin edits on mobile (`MORE-001`).


## Real-backend check follow-ups (2026-12-10, Claude)

1. Commit, push and deploy the backend (`AGENTS.md` §4): only then does the live app stop returning "Request payload validation failed" (`OPS-PREVIEW-001`).
2. Owner: one server definition of "my tasks" for the dashboard and the Tasks tab (`UIX-024`).
3. Demo generator: open attendance session for "checked in" demo rows (`UIX-026`).
1. Signed-in browser check of `/alerts-wallet` (all views; a billing-less admin; a logs-less admin).
2. In a test workspace: one official and one own-account send per channel, and a fallback with an empty wallet (must not send officially).
3. Commit the mobile Alerts & wallet screen together with the More hub (DEC-336) from the main checkout.
4. Optional: Meta Embedded Signup (NCC-L1), stored policy decision per delivery (NCC-L3).
## Web on Cloudflare Workers follow-ups (2026-12-11)

1. Done 2026-12-13: `chore/next16-cloudflare` merged into `main`. Feature branches still on Next 14 must merge `main` before their web code is released.
2. **Owner**: in Cloudflare Workers Builds set root `web-frontend`, build `npm run cf:build`, deploy `npx wrangler deploy`, and the build variables (CF-003).
3. **Owner**: add the Worker origin to backend `CORS_ALLOWED_ORIGINS` on the VPS (CF-002), then sign in end to end on the Worker URL before moving DNS off Vercel.

## Mobile UX Redesign, Top-Bar Module Switcher & Validation Fixes Follow-Ups (2026-12-10)

1. **Git Review & Deployment (`AGENTS.md` §4)**: Review modified files across `backend/`, `web-frontend/`, and `mobile-frontend/`, commit cleanly, push to `origin`, and deploy backend via `infrastructure/deploy/deploy-backend.sh` (note `DEVDB-001` pending dev DB migration decision before local DB runs).
2. **Owner Pending Items**: `UIX-019` (font asset bundling decision), `UIX-021` (optional visual reference image), `UIX-022` (apply `AGENTS.md` mobile governance section), and physical iOS/Android native build runtime (`REL-BLK-001` / `UIX-012`) when native binaries are initialized.
3. **Incremental Form & List Cleanup**: Migrate remaining secondary screen `ScrollView` lists and legacy `components/forms.tsx` wrappers incrementally (`UIX-016`, `UIX-020`).

## Notifications overhaul follow-ups (2026-12-10)

1. **Owner**: DEVDB-001 — back up and apply pending dev migrations (first one drops automation tables), or leave as is.
2. **Owner**: decide whether to turn on `EVIDENCE_RETENTION_MODE=apply` in production.
3. Commit this work (selective staging), push, deploy backend (`deploy-backend.sh`) and web.
4. Mobile voice comment player (VC-002) and per-workspace workload threshold (NOTIF-012).

## Module Switcher Hardening & End-to-End RBAC Audit Follow-Ups (2026-12-10)

1. **Pre-existing Unrelated AI Unit Assertion**: Update `backend/test/unit/ai-control-center.spec.ts:275` where `featureCatalog()` now includes `tasks.ai_comment_transcribe` (introduced by upstream voice-comment work) alongside the 4 pre-existing `tasks.*` keys.
2. **Release Deployment Hygiene (`AGENTS.md` §4)**: Review and commit changes cleanly, sync/push to `origin`, deploy Web and run `infrastructure/deploy/deploy-backend.sh` (non-destructive backup + `prisma migrate deploy` only — never reset live data).

## Business Ops, Automation & UX upgrade (2026-12-10) — plan in `docs/audits/BUSINESS_OPS_UPGRADE_AUDIT.md`

1. **Owner**: decide what happens to the 244-file uncommitted change set on `feat/mobile-app` (commit or park) before new phases land; approve Phase 1.
2. Deploy the department dashboard fix (push → `deploy-backend.sh`; web via `main`), then check a department page signed in.
3. Phase 1 — evidence rules v2 (GPS/geofence, live capture/selfie, before/after, signature, form fields, capture-time), evidence rules on templates and AI drafts, AI quick/detailed/SOP formats + workload-aware assignee hints + date ambiguity warnings, voice comments (G1–G4).
4. Phase 2 — process templates/runs with parallel branches (G5–G6).
5. Phase 3 — Intellix Connect chat (G7–G9).
6. Phase 4 — Intellix Learn LMS on top of HRMS training (G10–G12).
7. Phase 5 — Super Admin keys/quotas, unified quick-create/search/mobile home, E2E (G13–G15).

## Mobile design system implementation (2026-12-09, `DEC-326`) — proposed code work, not started

1. **Owner**: apply the drafted `AGENTS.md` §5 mobile governance section (UIX-022) and supply the visual reference image (UIX-021).
2. Nav gating: read `enabledModules`, `memberModuleAccess` and `/me/context.navigation` in `TenantNavigator`/`registry.ts` (UIX-014). Client-only.
3. Token migration in `tokens.ts` to the canonical palette with new keys (`surfaceSecondary`, `surfaceTertiary`, `surfaceInverse`, `textTertiary`, `textPlaceholder`, `brandSubtlest`, `status*`), keeping old keys as aliases (UIX-018); `Panel` to `surfaceSecondary` fill.
4. Type/spacing/radius/motion/size additions: `titleScreen`, tabular sans numerals, `radius['2xl']` 20, `spacing['2.5xl']` 40, `motion.chart`, `sizes.touch` 48.
5. Bottom tab dark pill + `Glyph` stroke 1.75 (`.ai/MOBILE_NAVIGATION_STANDARDS.md` §2.2).
6. New shared components: `ScreenContainer`, `HeroMetricCard`, `SemiGauge`, `DonutChart` single-value mode, `ProgressBar` segments, unified `Avatar` + `AvatarStack` (UIX-015), generic `Timeline`.
7. Converge legacy form kits onto `TextField`/`Chip`/`Sheet` (UIX-016); icon scale cleanup (UIX-017).
8. Virtualisation audit of unbounded lists (UIX-020).
9. Bundle IBM Plex Sans / JetBrains Mono font files (UIX-019).
10. Run `.ai/MOBILE_DESIGN_QA.md` per screen after each step; device checks stay `NOT CHECKED` until native builds exist (UIX-012).

## Mobile UI/UX & Native Device Follow-Ups (2026-12-09)

1. **Physical Device & Screen-Reader Pass (`UIX-007` / `REL-BLK-001`)**: `DEC-226`, `MOB9-006`, `DEC-132`, and `DEC-227` npm packages are installed and wired cleanly behind safe shims (`DEC-325`), while `mobile-frontend/{ios,android}` stay as `NATIVE_CONFIG.md` specs per owner confirmation. When ready for Part 24 (`MOB3-001`), initialize native Xcode/Gradle binaries (`pod install` / Gradle native autolinking) and run VoiceOver (iOS), TalkBack (Android), Dynamic Type `1.3x`–`1.5x`, haptic hardware confirmation, native wheel date pickers, and native document picking checks alongside signed-in Web Preview checks against a live backend (`http://localhost:4000`).

## Voroa (2026-12-09)

1. **Owner**: create the Voroa database in the VPS's region (or move the backend near Voroa); then re-measure latency and rerun `/opt/intellixbot/voroa-cutover.sh` + switch `DATABASE_URL` (VOROA-001). Rotate the Voroa password.

## Demo data (2026-12-09)

1. **Owner**: set the demo account password (Forgot password on `loginpass306@gmail.com`), then verify a phone once at first sign-in.
2. Fix mobile e-mail + password sign-in (`MOB-AUTH-001`) and make the mobile attendance schema accept `riskFlags: null` (`MOB-ATT-001`).
3. Optional later version of the generator: payroll runs through the payroll engine, onboarding/offboarding plans, documents, workforce requests, approval-engine requests (see guide §6).

## After go-live (2026-12-09)

1. **Owner**: add an authenticator app for Super Admin (`/account?tab=mfa`).
2. **Owner**: Voroa URL in `.private/VOROA.env` → move the live DB.
3. **Owner**: seller details + payment method in Super Admin → Billing.
4. Forward the real client IP through the Next.js `/api/v1` proxy, then lower the per-IP OTP limit (PROD-002).
5. Rewrite `cross-tenant-security` E2E onto `AppModule`; decide BILL-001.

## Owner inputs pending (2026-12-09)

1. **SMTP** in Super Admin → Integrations → Transactional Email → then email OTP on, WhatsApp off, phone-verification requirement off; later production mode.
2. **Voroa** URL in `.private/VOROA.env` → move live DB (pg_dump → restore → verify → switch).
3. Seller details + a payment method in Super Admin → Billing.

## After the 2026-12-08 release (`8e79f16`)

1. **P0 — Owner**: set `DB_REGISTRY_ENCRYPTION_KEYS` in `/opt/intellixbot/backend.env` and recreate the backend (Databases page credential storage is disabled until then).
2. **P1** — Re-run the PG16 E2E suites (attendance-v3 parts, notifications, approvals) on the merged tree.
3. **P2** — Remove the fully merged worktrees/branches (`tms-*` folders) once the owner agrees.

## Attendance 3.0 Follow-Ups (2026-12-08)

1. **P1 — Pre-Existing Modular Billing E2E Alignment**: Update `backend/test/e2e/modular-billing.e2e-spec.ts:186` (expects 2 modules instead of 3 seeded modules including `HRMS`) and confirm `platform-loader-settings.spec.ts` status in a dedicated cleanup commit outside Part 14.
2. **P2 — Owner Review & Deferred Parts 08 / 11 / 12**: Confirm release readiness across Parts 01–07, 09, 10, 13 & 14 (`ATTENDANCE_V3_PART_14_REPORT.md`) and await explicit owner trigger before initiating deferred Part 08 (biometric hardware), Part 11 (Central Report Center), or Part 12 (Automation Studio) work.
3. **P3 — Production Deployment Checklist**: When ready to release, commit and push to `origin/feat/mobile-app` (or target release branch) before running `infrastructure/deploy/deploy-backend.sh` (`AGENTS.md` §4 — never reset live PG16/Docker volumes or data).

## Multi-PostgreSQL Follow-Ups (2026-12-08)

1. **P1 — Deploy Phase 1**: push, deploy, then set `DB_REGISTRY_ENCRYPTION_KEYS` in `/opt/intellixbot/backend.env` and recreate the backend container (owner keeps an off-server copy of the key).
2. **P1 — Voroa**: owner supplies a least-privilege app role and password; confirm the pooler mode on port 10535 with Voroa; register it through the wizard.
3. **P2 — Phase 2 alerts**: platform-admin alert channel (email, WhatsApp, webhook, in-app) with thresholds and cooldowns for database health changes.
4. **P2 — Phase 3 design review**: classify all models as control-plane vs tenant and agree the FK/join removals before any routing code.
5. **Owner decision**: whether to move the application's own database from the VPS to Voroa (pg_dump → restore → verify → switch `DATABASE_URL`/`DIRECT_URL`).


## Attendance 3.0 Part 13 Follow-Ups (2026-12-08)

1. **P1 — Native Mobile Wrapper & Live Device QA (When Native Projects Are Attached)**:
   - Implement native platform bridges (`AtmpLocation`, `AtmpCamera`, `AtmpQrScanner`, `AtmpPush`, `AtmpDocumentPicker`) and run physical iOS/Android verification once native Xcode/Gradle projects exist (`mobile-frontend/android/` and `mobile-frontend/ios/` currently contain `NATIVE_CONFIG.md` specifications only).
   - Run environment-gated live API mobile integration suites (`12` suites / `72` tests currently skipped when `MOBILE_API_URL` and QA fixtures are unset) against a live backend instance.
2. **P2 — Deferred Attendance 3.0 Parts (On Hold)**:
   - **Part 08**: Biometric hardware devices, RFID, NFC, shared kiosks, and physical device connectors (explicitly deferred).
   - **Part 11**: Central Report Center (explicitly deferred).
   - **Part 12**: Automation Studio (explicitly deferred).
3. **P3 — Pre-Deploy Database Migration Check**:
   - Confirm `prisma migrate deploy` runs cleanly via `infrastructure/deploy/deploy-backend.sh` after committing & pushing to `origin` whenever ready to promote pending changes (zero data reset).

## Attendance 3.0 Part 10 Follow-Ups (2026-12-08)

1. **P1 — Proceed to Attendance 3.0 Part 11 (Central Report Center Redesign & Export Pipelines)** when requested, reusing the unified snapshot, readiness, categorized OT, allowance, and utilization data streams without duplicating attendance or payroll ledgers.
2. **P2 — Part 08 Hardware Terminals (Deferred):** Keep ZKTeco/Anviz/Hikvision biometric listeners, RFID, NFC, and shared kiosk connectors deferred until Part 08 is explicitly scheduled.
3. **P3 — Pre-Deploy Production Rollout Protocol (`AGENTS.md` §4):** Before deploying to VPS, commit all changes, push `feat/mobile-app` (or release branch) to `origin`, and run `infrastructure/deploy/deploy-backend.sh` (`prisma migrate deploy` over existing PG volumes — never reset DBs).

## Attendance 3.0 Part 09 Follow-Ups (2026-12-07)
1. **Local Dev DB Sync**: Run non-destructive `npx prisma migrate deploy` against local `task_management_dev` before booting local dev servers so `20270109000000_field_workforce_location_attendance` (total `66` migrations) is active locally (`ATT-V3-P9-003`).
2. **Interactive Web & Mobile QA**: Signed-in walkthrough across `/attendance/field` (overview, live board, map overlays, work locations, temporary authorizations, client visits, journey timeline, exceptions, mode switcher), `/attendance` `<CommandCenterFilterBar>`, and native Android/iOS builds covering `MobileFieldDutyPanel`, `MobileTeamFieldBoardPanel` (`FIELD` tab), geofence checks, and offline queue replay (`ATT-V3-P9-002`).
3. **Part 08 (Deferred Hardware Integrations)**: Proceed with biometric terminals (ZKTeco/Anviz/Hikvision), RFID/NFC, fingerprint devices, and shared kiosk station mode only when explicitly scheduled (`ATT-V3-P9-001`).
4. **Baseline Housekeeping & Commit/Deploy Gate**: Update `backend/test/unit/hrms-part05-ecosystem.spec.ts:364` (`6` -> `8` HRMS capabilities) separately; review & commit explicit file paths on `feat/mobile-app` (never reset DB volumes or commit `.env` / `.private/`).

## Attendance 3.0 Part 07 — Post-Delivery & Verification Queue (2026-12-07)
1. **Sync Dev Database Migration (`ATT-V3-P7-002`)**: Run `cd backend && npx prisma migrate deploy` against `task_management_dev` (preserving existing data per `AGENTS.md` §4) so `20270108000000_attendance_workforce_ops_approval_center` (`65` migrations total) is active locally before booting dev servers.
2. **Interactive Web & Mobile Walkthrough (`ATT-V3-P7-001`)**: Verify signed-in Web `/attendance/operations` (7 tabs, before/after comparison, CSV/XLSX import + error report download, SLA sweep, Maker-Checker & SLA tab in `/attendance/settings`) and Mobile `AttendanceHistoryScreen` (disputes) + `TeamAttendanceScreen` (`Approvals` & `Crew` tabs).
3. **Commit & Deploy (Owner-Authorized)**: Commit Attendance 3.0 Parts 04–07 changes across `backend/`, `contracts/api/openapi.json`, `web-frontend/`, `mobile-frontend/`, `.ai/`, `CHANGELOG.md`, and `ATTENDANCE_V3_PART_0{4,5,6,7}_REPORT.md` in clean explicit path slices, push to `origin`, deploy backend via `infrastructure/deploy/deploy-backend.sh`, and promote Vercel web build when authorized (`DEPLOY-WEB-001`).

## Attendance 3.0 Part 06 — Post-Delivery & Verification Queue (2026-12-07)
1. **Sync Dev Database Migration (`ATT-V3-P6-002`)**: Run `cd backend && npx prisma migrate deploy` against `task_management_dev` (preserving existing data per `AGENTS.md` §4) so `20270107000000_attendance_calendar_matrix_indexes` (`64` migrations total) is active locally before booting dev servers.
2. **Interactive Web & Mobile Walkthrough (`ATT-V3-P6-001`)**: Verify signed-in Web `/attendance/calendar` (Month/Week/Day/Year Heatmap/Custom/Matrix, 6 display modes, filters, Saved Views, Display Preferences, realtime sync, bulk regularize modal, CSV export, print summary, `EmployeeAttendanceDrawer` Timeline tab, deep-linked `/attendance/corrections` modal) and Mobile `AttendanceHistoryScreen` (Calendar/List/Corrections) & `TeamAttendanceScreen` (Daily Board/Team Matrix).
3. **Commit & Deploy (Owner-Authorized)**: Commit Attendance 3.0 Parts 04–06 changes across `backend/`, `contracts/api/openapi.json`, `web-frontend/`, `mobile-frontend/`, `.ai/`, `CHANGELOG.md`, and `ATTENDANCE_V3_PART_0{4,5,6}_REPORT.md` in clean explicit path slices, push to `origin`, deploy backend via `infrastructure/deploy/deploy-backend.sh`, and promote Vercel web build when authorized (`DEPLOY-WEB-001`).

## Attendance 3.0 Part 05 — Post-Delivery & Verification Queue (2026-12-07)
1. **Sync Dev Database Migration (`ATT-V3-P5-002`)**: Run `cd backend && npx prisma migrate deploy` against `task_management_dev` (preserving existing data per `AGENTS.md` §4) so `20270106000000_attendance_command_center_indexes` (`63` migrations) is active locally before starting dev servers.
2. **Interactive Web & Mobile Walkthrough (`ATT-V3-P5-001`)**: Verify signed-in Web `/attendance` Command Center (role modes, global filters, WebSocket live updates, layout customizer, employee drawer, 14 analytics charts, CSV export, light/dark themes), `/attendance/reports` (>250 records), and Mobile `AttendanceHomeScreen` / `TeamAttendanceScreen` / `HomeDashboard`.
3. **Commit & Deploy (Owner-Authorized)**: Commit Attendance 3.0 Parts 04–05 changes across `backend/`, `contracts/api/openapi.json`, `web-frontend/`, `mobile-frontend/`, `.ai/`, `CHANGELOG.md`, and `ATTENDANCE_V3_PART_04_REPORT.md` / `ATTENDANCE_V3_PART_05_REPORT.md` in clean explicit path slices, push to `origin`, deploy backend via `infrastructure/deploy/deploy-backend.sh`, and promote Vercel web build when authorized (`DEPLOY-WEB-001`).

## Attendance 3.0 Part 04 — Post-Delivery & Verification Queue (2026-12-07)
1. **Sync Dev Database Migration (`ATT-V3-P4-002`)**: Run `cd backend && npx prisma migrate deploy` against `task_management_dev` (preserving existing data per `AGENTS.md` §4) so `20270104000000_attendance_verification_trust_risk` and `20270105000000_attendance_v3_part04_trust_expiry_history` (`62` migrations) are applied locally before booting dev servers.
2. **Interactive Web & Mobile Hardware QA (`ATT-V3-P4-001`, `ATT-V3-P4-003`)**: Verify signed-in webcam `LiveSelfieCapturePanel`, kiosk `QrSvgRenderer` rotation + `QrScannerDialog` / mobile scan fallback, trusted device self-registration & admin approval, and verification review queue/appeals on live Web (light/dark) and real Mobile hardware once native camera bridges (`AtmpCamera`/`AtmpQrScanner`) are attached.
3. **Commit & Deploy (Owner-Authorized)**: Commit Attendance 3.0 Part 04 changes across `backend/`, `contracts/api/openapi.json`, `web-frontend/`, `mobile-frontend/`, `.ai/`, `CHANGELOG.md`, and `ATTENDANCE_V3_PART_04_REPORT.md` in clean explicit path slices, push to `origin`, deploy backend via `infrastructure/deploy/deploy-backend.sh`, and promote Vercel web build when ready (`DEPLOY-WEB-001`).
## Automation Studio
1. Parts 1–2 are deployed (2026-12-08, `a7ae65e`). Next: try a real rule on production with a workspace's own email/WhatsApp connection; set plan limits per plan in Super Admin if wanted.
2. IntellixAPI bridge contract for CRM, WhatsApp inbox and commerce; first live registry contributor; WhatsApp session messages and media.

## After the Automations removal (DEC-300)
1. Confirm on production that `/automations` is gone, dashboards load, approvals save, Attendance and HRMS sweeps run.
2. Delete the leftover `automation` feature flag row in Super Admin flags if it still shows.
3. The Automation Studio items below are void.

## Automation Studio editor redesign (branch `feat/automation-studio-redesign`)
1. Owner review of the new editor on the branch preview; merge into `feat/mobile-app` when approved (web-only change, no migration). Deploying needs separate owner approval.
2. Templates gallery upgrade (§8 of the brief: previews, required integrations, chargeability per template) — STUDIO-UI-005.
3. Native tablet canvas editing in the React Native app — STUDIO-UI-001.
4. Add an ESLint config to `web-frontend` (STUDIO-UI-002) and regenerate the mobile OpenAPI types (STUDIO-UI-003).

## After the 2026-12-07 release
1. **Promote web to production (DEPLOY-WEB-001)**: in Vercel, promote the `20151ae` deployment (or `vercel --prod` from `web-frontend/` on `feat/mobile-app`) so `intellixbot-web.vercel.app` serves the new pages.
2. **Live QA on the deployed stack**: Automation Studio templates/history/settings, Attendance policies, `/hrms/shifts` Scheduling Studio (`ATT-V3-P3-001`).
3. **Part 5A**: reconcile `feat/notifications-5a` with Automation Parts 5–8, renumber its DECs, then merge and deploy.
4. **Before real users**: restore OTP limits 5/15/30, leave TEST mode, set WhatsApp webhook secret.

## Attendance 3.0 Part 03 — Post-Delivery & Verification Queue (2026-12-07)
1. **Sync Dev Database Migration (`ATT-V3-P3-002`)**: Run `cd backend && npx prisma migrate deploy` against `task_management_dev` (preserving all existing data per `AGENTS.md` §4) so `20270103000000_attendance_scheduling_engine` is live locally before starting dev servers.
2. **Interactive Web & Mobile QA (`ATT-V3-P3-001`)**: Perform signed-in walkthrough of `/hrms/shifts` (6-tab Scheduling Studio including split-shift segments, Roster Planner daily/weekly/monthly views, draft-to-publish diff & scheduled release, rotations, staffing coverage + suggestions, peer swap & open shift claims) and Mobile `HrmsShiftsScreen` in light and dark themes.
3. **Commit in Explicit Path Slices**: Working tree on `feat/mobile-app` includes uncommitted Attendance 3.0 Parts 01–03 and Automation Studio Parts 5–8 files; commit by explicit module path lists (see `ATTENDANCE_V3_PART_03_REPORT.md`).
4. **Future Attendance Roadmap (Next Prompt Scope)**: Centralized enterprise attendance/scheduling reporting & hardware biometric pull-sync connectors remain separate follow-up scopes once requested.

## Attendance 3.0 Part 02 — Post-Delivery & Verification Queue (2026-12-07)
1. **Sync Dev Database Migration (`ATT-V3-P2-002`)**: Run `cd backend && npx prisma migrate deploy` against `task_management_dev` (preserving all existing data per `AGENTS.md` §4) so `20270102000000_attendance_policy_engine` is live locally before starting dev servers.
2. **Interactive Web & Mobile QA (`ATT-V3-P2-001`)**: Perform signed-in walkthrough of `/attendance/settings` (5-tab Policy Hub), `/attendance` & `/attendance/corrections` (`EmployeePolicySummaryCards` + regularization quota/window banners), and Mobile `AttendanceHomeScreen` / `TeamAttendanceScreen` in light and dark themes.
3. **Commit in Explicit Path Slices**: Working tree on `feat/mobile-app` includes uncommitted Attendance 3.0 Parts 01–02 and Automation Studio Parts 5–8 files; commit by explicit module path lists (see `ATTENDANCE_V3_PART_02_REPORT.md`).
4. **Future Attendance Roadmap (Next Prompt Scope)**: Shift roster builder enhancements, hardware biometric pull-sync connectors, and centralized enterprise reporting remain separate follow-up scopes.

## Automation Studio — release follow-ups (2026-12-07)
1. **Owner**: sign off DEC-264 scope; decide Central Wallet (AUTO-BLK-001); review AUTO-P6-001; decide SLO targets (REL-OPEN-001); approve or reject Playwright/Detox (REL-BLK-002).
2. **Commit** Parts 5–8 by explicit paths, then re-run the release report §9 on that commit.
3. **Ops**: WhatsApp webhook secret in production; apply migrations with `deploy-backend.sh` only after authorization; follow the rollout plan (§11).
4. **Mobile owner**: generate native Android/iOS projects and signing (REL-BLK-001), then device runs and accessibility.

## Attendance 3.0 — Ready for Part 02 (2026-12-07)
1. **Proceed with Attendance 3.0 Part 02**: Policy configurability UI, hardware bridge/pull connectors, enhanced analytics/reporting, and remaining UI/UX parity workflows once Part 02 scope is supplied (see [`ATTENDANCE_V3_PART_01_REPORT.md`](ATTENDANCE_V3_PART_01_REPORT.md)).
2. **Interactive Web & Mobile QA (`ATT-V3-001`)**: Signed-in walkthrough of `/attendance`, `/attendance/employees`, and Mobile `AttendanceHomeScreen` covering multi-session check-in/out cycles, active breaks, geofence rejection details, and offline conflict/rejected banners in light & dark themes.
3. **Sync Dev Database Migration (`ATT-V3-002`)**: Run `npx prisma migrate deploy` on `task_management_dev` before booting local backend dev servers so `20270101000000_automation_studio_governance` matches `task_management_hierarchy_test` (`57` migrations).
4. **Update Legacy Pre-HRMS Assertion (`modular-billing.e2e-spec.ts:186`)**: Align `modular-billing.e2e-spec.ts` with `HRMS` being the 3rd seeded module in `SaasSeedService.seedModules` (separate billing maintenance commit).

## Automation Studio — Ready for Part 8 (2026-12-07)
1. **Part 8** on the Part 7 handoff (`docs/architecture/AUTOMATION_STUDIO_GOVERNANCE.md` §9–§11): fixtures, controls matrix, reconciliation report, deep links, metric definitions.
2. **Owner**: approve or reject the Central Wallet contract (AUTO-BLK-001 / DEC-215); review Attendance's `verified: true` policy (AUTO-P6-001); set the WhatsApp webhook secret in production (AUTO-P6-002).
3. **Commit** Parts 5–7 by explicit paths (shared working tree) after review; apply `20270101000000_automation_studio_governance` to dev and other test DBs.
4. **Signed-in walkthrough** of `/automations/templates`, `/automations/history`, `/automations/settings`, the builder Test panel, Super Admin › Automations, and the mobile Recent runs section.
5. Deferred: outbound webhooks/MCP (AUTO-P6-003), business-hours/sub-workflow simulation (AUTO-P7-002), mobile screens for templates/testing/controls (AUTO-P7-005).

## Automation Studio — Ready for Part 6 (Channels, AI, paid providers) (2026-12-06)
1. **Part 6**: external channel delivery (email/WhatsApp reports, notifications), AI steps and provider metering on the Part 5 contracts (`docs/architecture/AUTOMATION_STUDIO_DOMAIN_PACK.md` §6); owner approval of `CentralWalletService` (AUTO-BLK-001 / DEC-215) still gates `PER_USE`.
2. **Producer gaps for deferred triggers** (`.ai/KNOWN_ISSUES.md` §66 AUTO-P5-001…004): typed `task.subtask.created` / `task.due_date.changed`, leave events to the outbox, team membership events, an authoritative payment event, typed field-visit events.
3. **Signed-in walkthrough** of the web "What automations can connect to" panel and the mobile coverage section.

## Automation Studio — Ready for Part 5 (Domain Capability Packs & Event Producers) (2026-12-06)
1. ~~**Proceed with Automation Studio Part 5**~~ **DONE (2026-12-06)** — see Part 6 section above: Register domain triggers, conditions, and actions in their owning modules (`Projects`, `Approvals`, `Ideas`, `CRM/Clients`, `Attendance/HR`, `Notifications`, plus scheduled/swept `tasks.trigger.task_overdue` `AUTO-UI-001`) using the Part 4 capability/validation contract and fixtures in `backend/test/fixtures/automation-graph.fixtures.ts` (`docs/architecture/AUTOMATION_STUDIO_ADVANCED.md` §7).
2. **Owner Approval on Central Wallet (`AUTO-BLK-001` / `DEC-215`)**: Review and approve `CentralWalletService` (`wallet_holds`, `wallet_spend_controls`, `reconcile`) before enabling live production `PER_USE` capabilities in Part 6.
3. **Deploy Studio Migrations to Local Dev DB Before Running Dev Servers**: Run `npx prisma migrate deploy` against `task_management_dev` when booting local dev servers so `20261230000000_automation_runtime_wallet_holds` and `20261231000000_automation_version_lineage` are active locally (`task_management_automation_rt_test`, `task_management_automation_test`, and `task_management_hierarchy_test` already have all `56` migrations applied).

## Attendance 2.0 & HRMS Deep Integration Follow-Ups (2026-12-06)
1. **Interactive Web & Mobile QA**: Signed-in walkthrough in light & dark themes of `/attendance/*`, `/hrms/shifts` (rotational shift builder & `ON_DUTY`), `/hrms/payroll/runs` (Monthly Attendance Closing blocker gate, Approval, Lock & Controlled Reopen modal), `/hrms/settings` (`Sync workspace members & attendance`), and Mobile `HrmsShiftsScreen` / `HrmsEmployeeProfileScreen` / `HrmsSelfServiceScreen` / `HrmsManagerHubScreen`.
2. ~~**Resolve Concurrent Automation Studio TS/Test Failures**~~: **DONE (2026-12-06)** — `web-frontend` `tsc --noEmit` (`0` errors), `npm test` (`39/39` suites, `221/221` PASS), and `next build` (`exit 0`) are all clean. (Note: check `mobile-frontend/tests/unit/part9/hooks.test.ts:120` `'info'` vs `'error'` offline check-in notice expectation in Attendance Workforce v2.)
3. **Production Deployment Readiness**: Ensure `prisma migrate deploy` applies `20261231020000_attendance_workforce_v2` and `20261231030000_hrms_attendance_period_closing` safely when deploying to VPS via `deploy-backend.sh` (`AGENTS.md` §4).

## Vercel Deployment Follow-Ups (2026-12-06)
1. Add the Vercel origin to backend `CORS_ALLOWED_ORIGINS` and restart the backend.
2. Move the backend to a stable host/domain, then update the Vercel API env vars and redeploy.
3. Merge `feat/mobile-app` into `main` (Vercel production branch) so automatic production deploys use current code.
## Part 5A notifications — after increment 1 (2026-12-06)
1. Review and merge `feat/notifications-5a` (worktree `/Users/muzammil/Documents/tms-notifications-5a`) into `feat/mobile-app`.
2. Owner: IntellixAPI docs for template listing, sender numbers and status webhooks (N5A-001); a notification price policy if platform WhatsApp should be charged (DEC-250).
3. Next Part 5A increment: personal WhatsApp/SMTP (USER scope) with entitlement checks and wizards; SMTP provider presets checked against each provider's docs.
4. Studio notification conditions/actions (channel available, consent, quiet hours, integration healthy, schedule/cancel reminder, escalate) once Automation Studio Part 5 exists.
5. Fix N5A-004 (`milestone.overdue` resourceType) and add circuit breakers / per-provider concurrency limits.

## Google Calendar import follow-ups (2026-12-06)
1. **Live check**: add an event to the Intellix.Bot calendar in Google and confirm a task appears within ~2 minutes; edit its time in Google and confirm the task follows.
2. **Optional**: import repeating events (one task per occurrence or a recurring task) if users ask for it.

## Deep Integration Follow-Ups (2026-12-05)
1. **Interactive Web & Mobile QA**: Signed-in walkthrough across `/attendance`, `/attendance/settings`, `/attendance/corrections`, `/attendance/devices`, `/hrms/employees/[employeeId]` (`Attendance & shifts` tab), `/hrms/payroll/runs` (`Attendance cut-off` tab), and Mobile `AttendanceHomeScreen` / `HrmsEmployeeProfileScreen` in light & dark themes.
2. **Optional Biometric Push Webhook**: If physical biometric hardware integration is prioritized later, add an authenticated ingestion webhook mapped into `AttendanceService` / `AttendanceSession` (`source: 'BIOMETRIC'`).

## HRMS Part 04 & Upcoming Part 05 (2026-12-05)
1. **Proceed with HRMS Part 05**: Implement advanced employee self-service, manager self-service, centralized HR settings & customization, analytics/automation, and end-to-end production hardening across Parts 01–04 once the user sends the Part 05 prompt.
2. **Deploy HRMS Migrations to Dev DB**: Run `npx prisma migrate deploy` against `task_management_dev` so `20261229000000_hrms_lifecycle_talent` (and prior HRMS migrations) are active locally.
3. **Add Live PostgreSQL HTTP E2E Coverage**: Build `backend/test/e2e/hrms-lifecycle-postgres.e2e-spec.ts` exercising public careers portal, candidate-to-employee conversion, Tasks-linked onboarding, performance cycle + recommendation approvals, confidential grievance encryption & conflict-of-interest exclusion, and offboarding clearance/F&F/PDF generation.
4. **Interactive Web & Mobile QA**: Walk through `/hrms/recruitment`, `/onboarding`, `/performance`, `/learning`, `/assets`, `/helpdesk`, `/offboarding`, `/careers/[workspaceSlug]`, and the 4 mobile lifecycle screens in light/dark themes.

## Mobile premium UI/UX (2026-12-05)
1. Owner: approve or decline `react-native-svg` + `lucide-react-native`/`phosphor-react-native` (DEC-226); then swap `design/components/Icon.tsx` to SVG.
2. Bundle IBM Plex Sans / JetBrains Mono (assets/fonts/FONTS.md) once native projects exist.
3. Per-screen redesign: task detail, edit task, AI task creator/voice, approval and idea detail, projects tabs, reports (UIX-003); move remaining raw `fontSize` to variants (UIX-004).
4. Device pass: VoiceOver/TalkBack, largest text, Reduce Motion, dark mode (UIX-007).


## Platform allowances & Billing & Plan (2026-12-05)
1. Owner: set the extra-workspace and extra-member prices in Super Admin → Billing → Settings (both 0 = not for sale), (per month).
2. Signed-in walkthrough: `/billing?tab=limits` buy flow → admin verification → slot granted → create 6th workspace / invite 4th member; Super Admin drawer "Adjust".
3. Mobile: show the Billing & Plan allowance view (read-only) once mobile billing screens are in scope.


## Automation Studio (2026-12-05) — after Part 4 advanced builder

1. Owner: review branch `feat/automation-studio-runtime` (Parts 1–4) and DEC-230; merge, then `prisma migrate deploy` (migrations `20261230000000_…`, `20261231000000_automation_version_lineage`).
2. Part 5: domain triggers and capabilities on the Part 4 validation contract (`docs/architecture/AUTOMATION_STUDIO_ADVANCED.md` §3, §11), incl. "task becomes overdue" (AUTO-UI-001) and events that waits can match.
3. Mobile Studio screens using `outlineDefinition` / `basicEditBlockers` (AUTO-ADV-003).
4. Fix `src/app/notifications/page.tsx` (AUTO-UI-003) to unblock `next build`.

## Automation Studio (2026-12-05) — after Part 3 dashboard and simple builder

1. Owner: review the branch `feat/automation-studio-runtime` (Parts 1–3) and DEC-230 (wallet holds); merge, then `prisma migrate deploy`.
2. Part 4: advanced (graph) builder honouring DEC-234 compatibility rules; reads `GET /automations/:id/definition`, writes drafts with `PUT .../draft`.
3. Part 5: domain triggers incl. "task becomes overdue" (AUTO-UI-001).
4. Fix the other session's web type errors (AUTO-UI-003) before a production web build.

## Automation Studio (2026-12-05) — after Part 2 runtime

1. Owner: review and approve or change DEC-230 (Central Wallet contract via holds); supply the Central Wallet Architecture if one is planned.
2. Merge `feat/automation-studio-runtime` (worktree `/Users/muzammil/Documents/tms-automation-runtime`) after review; then `prisma migrate deploy` (migration `20261230000000_automation_runtime_wallet_holds`).
3. Part 3: builders and run screens on the HTTP contracts in `docs/architecture/AUTOMATION_STUDIO_RUNTIME.md` §5.
4. Part 6: real provider executors with `lookupOutcome`, chargeability policies per meter, and moving legacy metering charges onto holds (AUTO-RT-002).

## HRMS Part 03: Payroll & Compensation Engine (2026-12-05)
1. **Deploy Migration to Dev DB**: Run `npx prisma migrate deploy` against `task_management_dev` so `20261228000000_hrms_payroll_compensation` (and prior HRMS migrations) are active locally.
2. **Add Live PostgreSQL HTTP E2E Coverage**: Build `backend/test/e2e/hrms-payroll-postgres.e2e-spec.ts` covering statutory draft -> verify gate, full payroll run lifecycle, maker-checker enforcement, ordinary admin `403` isolation, payslip PDF generation + `HrmsPayslipAccessLog`, bank transfer CSV export, UTR reconciliation, and expense/loan payroll settlement.
3. **Interactive Web & Mobile QA**: Walk through all 7 Web Payroll screens (`/hrms/payroll`, `/structures`, `/compensation`, `/runs`, `/expenses`, `/payslips`, `/settings`) in light/dark modes (desktop & mobile widths) plus Mobile `HrmsPayslipsScreen` and `HrmsExpensesScreen`.
4. **Optional Native Mobile Attachments/PDF**: Wire mobile receipt upload and native PDF payslip download/share once native file modules (DEC-132) are approved.

## Automation Studio (2026-12-05) — after Part 1 foundation

1. Owner: supply/approve the Central Wallet Architecture (AUTO-BLK-001) and the pack's Part 5 domain list (AUTO-BLK-002).
2. Part 2 — builders: draft save (`draft_revision` CAS) + publish endpoints (PUBLISH validation, immutable version, `legacyColumnsForStudioVersion()`), web and mobile builder screens on `GET .../automations/capabilities`, task picker for simulation (AUTO-006).
3. Part 3 — worker: consume `toAutomationEnvelope`, select `engine = 'STUDIO_V1'`, insert executions with `execution_key`, re-validate in EXECUTE mode, then add the cutover endpoint (DEC-214); resolve AUTO-002/003/005.
4. Optional ops: run `backfillDefinitions({ dryRun: true })` on dev/prod data and review `withIssues`.
5. Read `docs/architecture/AUTOMATION_STUDIO_FOUNDATION.md` first.

## HRMS Part 02: Workforce Management (2026-12-05)
1. **Run `npx prisma migrate deploy` against `task_management_dev`** before starting local backend dev servers so migration `20261224000000_hrms_workforce_management` is active.
2. **Add Live HTTP/PostgreSQL Integration Specs** covering multi-level leave approval escalation/delegation, sandwich/blackout edge cases, attendance reconciliation, shift exchange/comp-off generation, and policy exception workflows end-to-end.
3. **Interactive Web & Mobile QA**: Verify `/hrms/leave`, `/hrms/shifts`, `/hrms/holidays`, `/hrms/policies`, `/hrms/approvals` and corresponding mobile screens (`HrmsLeaveScreen`, `HrmsShiftsScreen`, `HrmsPoliciesScreen`, `HrmsApprovalsScreen`) against a live seeded workspace.

## Location Intelligence — Google Maps (2026-12-05)
1. Owner: provide a referrer-restricted browser key (+ optional Map ID) on a test project and walk through Google rendering, place search and estimated routes (LIG-001).
2. Owner decisions: DEC-200 packages (loader, clusterer, types), `react-native-maps`, Static Maps.
3. Fix the Routes host in the integration connection test (LIG-002) with that module's owner.

## Location Intelligence (2026-12-05)
1. Owner review of `docs/product/LOCATION_INTELLIGENCE_REPORT.md`; decide PostGIS / partitioning / MapLibre / routing (DEC-191) and native background location (DEC-192).
2. Re-run backend `tsc`, unit and `location-intelligence-postgres` E2E once the other session's `tasks.service.ts` / `authorization.service.ts` edits compile; rebuild and confirm the "flagged" count fix in the browser (LI-003).
3. Super Admin walkthrough of `/super-admin/location-intelligence` (platform admin grant).
4. Daily per-person rollups for long-range reports (LI-002); geofence evaluation for out-of-order readings (LI-005).
5. Route Part 01's browser-side Nominatim search through the platform geocoding setting (LI-010).

## Independent HRMS Module (2026-12-05)
1. Run signed-in web browser walkthrough across `/hrms`, `/hrms/directory`, `/hrms/employees/[employeeId]`, `/hrms/org-chart`, `/hrms/documents`, `/hrms/settings`, `/billing` (HRMS module purchase/trial), and Super Admin Billing Settings (`HRMS after expiry`) in light & dark modes (desktop + 375px).
2. Add PostgreSQL HTTP E2E coverage (`backend/test/e2e/hrms-postgres.e2e-spec.ts`) exercising modular billing subscription lifecycle, expired-policy access modes, account-less employee CRUD/link/unlink, encrypted confidential reveal auditing, and `HRMS_DOCUMENT` storage isolation.
3. Verify mobile HRMS screens on iOS/Android once native projects exist, and wire document upload/download once DEC-132 / MOB9-002 native modules are approved.
4. Owner review and commit in logical slices once concurrent sessions finish `AuthorizationService` edits.

## Notification Engine V2 (2026-12-04)
1. Owner review of `docs/product/NOTIFICATION_ENGINE_V2_REPORT.md`; approve `@react-native-firebase/*` (DEC-180) and provide a Firebase project + service account + APNs key.
2. Signed-in browser walkthrough: inbox views, audience builder preview, browser push switch, Firebase admin panel (light/dark, 375px).
3. Native projects (MOB3-001), then device tests: foreground/background, permission denial, account switch, invalid token cleanup.
4. Build the remaining V2 items in NV2-003, starting with workspace announcements and rule conflict detection.
5. Rename one of the two `ConsentDto` classes (NV2-007).


## Part 04 (2026-12-04)
1. Owner review of `docs/product/PART04_INTEGRATION_REPORT.md` and Parts 01–03, then commit in logical pieces.
2. Signed-in browser walkthrough (web form, admin Voice tab, dictation) in light and dark.
3. Decide on background transcription jobs and a Redis-backed limiter (P4-001/002).
4. Device testing once native projects exist.


## Voice Intelligence Engine (Part 03, 2026-12-04)
1. Owner review of `docs/product/VOICE_ENGINE_REPORT.md`; decide on a native speech library (VOICE-002) and whisper.cpp (VOICE-003).
2. Collect benchmark recordings (en, hi, Hinglish, as) and approve a test budget (VOICE-005).
3. WhatsApp voice note → task draft pipeline (VOICE-006).
4. Browser walkthrough of live dictation in Chrome/Edge/Safari; signed-in mobile check.


## Unified Task Creation (Part 02, 2026-12-04)
1. Owner review of `docs/product/TASK_CREATION_PARITY.md`, then commit.
2. Signed-in walkthrough of mobile Full Create (375px light/dark) and web upload progress.
3. PostgreSQL E2E: create with dependencies (cross-workspace id → 400, cycle → 400 `DEPENDENCY_CYCLE_DETECTED`).
4. Close mobile gaps TC-002/TC-003; decide on teams/reviewer (TC-001).


## Location-Based Task Management (2026-12-04)
1. Owner review of `docs/product/LOCATION_TASKS_REPORT.md`, then commit.
2. Browser walkthrough of the web editor/panel/settings and mobile panel (LOC-003).
3. Approve and implement the `AtmpLocation` native module (DEC-163), then test on real Android and iOS devices (LOC-002).
4. Decide on device-integrity attestation (LOC-001) and a production geocoder (LOC-006).
5. Nearby-tasks screens and mobile configuration screens (LOC-004).

## Organizational Hierarchy & RBAC Remediation Roadmap (2026-12-05 — Prompts 0–7 Done; Ready for Prompt 8)
1. **Completed (`Prompt 0`–`Prompt 7`)**: Backend hierarchy, RBAC, lifecycle, notifications, task/project/automation unification, reporting graph, team unification, role evaluation, legacy v1 approval inventory/adoption, plus Prompt 7 Web route/module/loading/switch/settings gating (`route-access.ts`, `RouteAccessGate.tsx`, `WorkspaceContext.tsx`, `NotificationsPopover.tsx`, `notifications/page.tsx`) and Mobile TS hygiene (`0` errors), deep-link capability gating, revocation cache wipe (`clearWorkspaceCache`), offline replay reauthorization (`PERMISSION_REVOKED`), and Web/Mobile parity matrix.
2. **Next (`Prompt 8`)**: Full PostgreSQL + Redis release readiness verification, EXPLAIN plan checks, rollback validation, and final rollout recommendation (`HIER-001`–`HIER-030`).

## Mobile Approvals & Ideas (2026-12-04)
1. Owner review of the parity gaps in the report, then commit.
2. Native iOS/Android pass, including realtime and notification taps.
3. Exercise delegate / reassign / escalate / override / request proof live.

## Mobile Account & Security Center (2026-12-04)
1. Check ACC-008 on a device (likely one-line fix: `credentials: 'omit'` in `mobile-frontend/src/api/client.ts`).
2. Owner review, then commit.
3. Native iOS/Android and tablet pass, including scanning the 2FA QR code.

## Mobile Part 4 (repo units 13–14) Complete (2026-12-04)
1. Owner review, then commit Parts 12, 5 and 4 on `feat/mobile-app` (all uncommitted).
2. Next in order: Part 6 (repo units 17–18: workspace, organization, roles and audit administration; clients and client portal).
3. Owner decision: approve a native messaging module (DEC-150 / MOB13-001) to switch push on; QR renderer and screen-privacy module (DEC-146) still pending.
4. Backend follow-ups if wanted: MOB13-002 (validate quiet-hours time zone), MOB13-003 (deep links on notifications), MOB13-004 (drop actor phone from the inbox), MOB14-001 (search paging), MOB14-002 (400 on unknown preset).

## Mobile Part 5 (repo units 15–16) Complete (2026-12-04)
1. Owner review, then commit Parts 12 and 5 on `feat/mobile-app` (both uncommitted).
2. ~~New Part 4 not built~~ — built later the same day (see above).
3. Owner decisions: `AtmpScreenPrivacy` native module and a QR renderer (DEC-146, MOB15-002/003); document picker (DEC-132) for avatars and CSV files.
4. Backend follow-ups if wanted: MOB15-001 (`clientPlatform` on activation verify), MOB16-001 (500s on department role / structure in personal workspaces), MOB16-002 (friendly bulk error messages).
5. Run email registration / recovery live once a QA email provider exists (MOB15-005).

## Mobile Part 12 (repo unit 12) Complete (2026-12-04)
1. Owner review, then commit Part 12 on `feat/mobile-app`.
2. Next stage: new Part 4 = repo units 13 → 14 (notifications, search, saved views, dashboard personalisation).
3. Backend follow-ups if wanted: MOB12-002 (idempotent project create), MOB12-006 (milestone task counts / dependencies in the list answer).
4. Still pending owner decisions: document picker (DEC-132), geolocation (DEC-136), blob module (MOB9-002).

## Mobile Part 11 (repo unit 11) Complete (2026-12-03)
1. Owner review, then commit Parts 10–11 on `feat/mobile-app`.
2. Approve (or reject) the geolocation module (DEC-136) and document picker (DEC-132) so on-site checks and proof uploads work from the phone.
3. Next stage: new Part 3 = repo unit 12 (projects, milestones, folders, task lists, project access).
4. Backend follow-ups if wanted: MOB11-001 (occurrence preview), MOB11-002 (self-review guard on task proof / location exceptions), MOB11-003 (validate the reminders body, return warnings), MOB11-005 (reorder membership check).

## Mobile Part 10 (repo unit 10) Complete (2026-12-03)
1. Owner review, then commit Part 10 on `feat/mobile-app` (Parts 8–9 are already committed in 53825be; the DEC-127 browser-preview files are also still uncommitted).
2. Approve (or reject) a document/image picker (DEC-132, PROPOSED) so uploads from the phone work; `react-native-blob-util` (MOB9-002) for opening PDFs and other non-image files.
3. Next stage: new Part 2 = repo unit 11 (recurrence, templates, completion proof, reviews) from `mobile-frontend/docs/NEXT_PARTS_MASTER_PROMPTS.md`.
4. Backend follow-ups if wanted: MOB10-001 (double `removeAssignee` in bulk; archive fast path permission), MOB10-002 (unused `comment.*`/`attachment.*` keys), MOB10-003 (comment/activity paging, stored-file list), MOB10-006 (forward `currentVersion` on 409).
5. Verify linked stored-file downloads with a cloud storage provider (MOB10-005); give the preview launcher macOS folder access; native builds and device checks (MOB3-001).

## Mobile Roadmap: Parts 10–24 Prompts Written (2026-12-03)
1. Master prompts for every remaining mobile part are in `mobile-frontend/docs/NEXT_PARTS_MASTER_PROMPTS.md` (shared preamble, all-in-one prompt, Parts 10–24, skip list, exclusions). Run them in order, starting with Part 10 (task edit sheet, pickers, assignees, comments, attachments, bulk; closes MOB4-002..004, MOB9-004).
2. Owner decisions needed before the matching part: store-billing policy (Part 22), Firebase messaging approval (Part 13), file/image picker, geolocation and date-time picker libraries (Parts 10, 11, 15, 24).

## Mobile Part 9 Complete (2026-12-03)
1. Review and commit `feat/mobile-app` (Part 8 + Part 9 are uncommitted).
3. Decide on `react-native-blob-util` (PROPOSED, MOB9-002) for PDF/XLSX save/preview.
4. Provide a QA workspace with attendance + leave modules and run `tests/integration/live-part9.test.ts` (MOB9-005); fix `scripts/qa-backend.sh` env loading.
5. Backend follow-ups if wanted (MOB9-001): leave balances, attendance breaks/corrections, HR report types, realtime events for attendance/leave.
6. Native builds and device checks (MOB3-001).

## Mobile Part 8 Complete (2026-12-03)
1. Review & commit `feat/mobile-app` (Parts 1–4 + Part 8; keep owner's uncommitted `contracts/api/openapi.json` tag edit and `.ai/PR_AI_PHASE.md` isolated).
2. Generate `ios/` and `android/` RN 0.76 native projects, link native audio recording (`NativeModules.AtmpAudioRecorder`) and SQLite/WatermelonDB storage backend (`PersistentStorageAdapter`), and run device checks (`MOB3-001`, `MOB8-003`).
3. Supply staging origin + QA accounts (with AI Engine & OpenRouter configured) to run live API, `/realtime`, approval conflict, voice transcription, and AI task creation integration verification (`MOB3-006`, `MOB8-004`).
4. Optional backend parity follow-ups if desired: add `POST /automations/:id/duplicate`, `POST /automations/:id/executions/:execId/retry`, `automation.executed` WebSocket emission, and `expectedVersion` OCC on `PATCH /ideas/:id` (`MOB8-001`, `MOB8-002`).
5. Complete remaining Part 5 task edit/picker sheets (`EditTaskSheet`, bulk actions) and native onboarding/registration steps (`MOB2-001`, `MOB4-002..004`).

## Mobile Part 4 Complete (2026-12-03)
1. Commit `feat/mobile-app` branch (Parts 1–4) once the team is ready for a code review; the branch is clean except for `.ai/` and `CHANGELOG.md` updates.
2. Generate the RN 0.76 native projects, install Xcode/CocoaPods and JDK/Android SDK, run both native builds and the device checklist (MOB3-001, MOB4-001).
3. Supply a staging origin + approved QA accounts and run `npm run test:integration` (MOB3-006).
4. Part 5 (task creation pickers — member, label, project, task-list pickers; full edit sheet; bulk actions): builds on `fetchCreateContext`, `fetchApplicableFields`, `fetchWorkspaceLabels` already in `src/features/tasks/api/tasks.ts`.
5. Part 2 gaps: native onboarding steps and registration (MOB2-001).
6. Backend contract fixes still open: unique operationIds (MOB3-002), `workspaceId` on `SwitchWorkspaceDto` (MOB3-003), optional People params and response schemas (MOB3-005), field selection on pending invitations (MOB3-007).

## Mobile Part 3 Complete (2026-12-03)
1. Generate the RN 0.76 native projects, install Xcode/CocoaPods and JDK/Android SDK, run both native builds and the device checklist (MOB3-001).
2. Supply a staging origin + approved QA accounts (Personal; two workspaces with different grants; restricted guest/client; pending invitation; no workspace) and run `npm run test:integration` (MOB3-006).
3. Backend contract fixes: unique operationIds (MOB3-002), `workspaceId` on `SwitchWorkspaceDto` (MOB3-003), optional People params and response schemas (MOB3-005), field selection on pending invitations (MOB3-007); consider an organization effective-permissions read (MOB3-004).
4. Part 2 gaps: native onboarding steps and registration (MOB2-001).
## AI gap closure complete (2026-12-03)
1. Review and commit the worktree `/Users/muzammil/Documents/tms-ai-gaps` on `feat/ai-phase`, then merge `feat/ai-phase` into `feat/mobile-app` or `main` as planned.
2. With a real OpenRouter key and e-mail provider (AICC-001, AIG-001): break the key once and confirm the alert e-mail and the sidebar count.
3. Decide per plan whether voice transcription and AI Business Insights are included (Feature management → Voice transcription / AI Business Insights).

## AI Pricing & Billing Complete (2026-12-03)
1. With a real OpenRouter key (AICC-001): run Testing & diagnostics, then compare a month of provider spend on Usage & analytics with OpenRouter's activity page.
2. Set customer pricing (AI pricing & billing → Pricing): markup, fee per request, feature rates (voice and detailed reports usually higher); set the USD → INR rate.
3. Choose each plan's billing (prepaid credits or included) and allowances; move any workspace on a contract to usage billing or custom pricing in Credit accounts.
4. Tell workspace owners that AI settings moved to the platform (AIB-004); review their existing rules and limits in Workspace management.
5. Later: payment gateway for credits and add-ons (AIB-003), tax lines on AI invoices, platform-admin notifications for key/provider alerts (AIB-002).


## AI Management & Control Center Complete (2026-12-03)
1. Platform owner, with a real OpenRouter key: `/super-admin/ai/connections` → Add key, `/super-admin/ai/models` → Sync, `/super-admin/ai/testing` → Run live checks (AICC-001).
2. Set the USD → INR rate, the platform and default workspace budgets and alert thresholds under Usage & Costs.
3. Decide per plan whether AI is included and paid by budget or credits, monthly included credit and trial (Limits & Plans → Plans & trials); create and publish add-on packs.
4. Route the expensive features (`reports.ai_analysis`, `ideas.ai_proposal`) to stronger models and the cheap ones to economy (Models → Feature routing).
5. Send AI alerts through the notification engine (AICC-003); later a payment gateway for add-ons (AICC-004).


## AI Ideas & AI Reports Complete (2026-12-03)
1. With a real OpenRouter key: structure an idea from English, Hindi and Hinglish notes, run each idea action, a discussion summary and a detailed report analysis; check that findings cite figures and few numbers are flagged unverified (AIR-001).
2. Choose models per feature in AI settings: keep the economical default for `reports.ai_summary` and `ideas.ai_assist`; consider a stronger model for `reports.ai_analysis` and `ideas.ai_proposal`.
3. Decide default daily limits per feature for the platform (`featureDailyLimits`) and whether any group should start switched off.
4. Super Admin web screen for platform AI settings, switches and limits (AIR-007 / AI-006).
5. Mobile screens once `ISSUE-002` is unblocked; the APIs are ready.

## AI Task Creator Complete (2026-12-03)
1. After saving a real OpenRouter key: draft from English, Hindi and Hinglish instructions and from a real voice note in Chrome/Safari; check titles, deadlines in the workspace time zone and that unknown names are reported, not invented (AITC-001/002).
2. Decide whether drafts should also link to existing tasks as dependencies (AITC-003).
3. Mobile screens for AI task creation once `ISSUE-002` is unblocked; the APIs are ready.

## Intellix AI Engine Complete (2026-12-03)
1. Platform owner: save the OpenRouter key at `PUT /api/v1/platform/ai/key`, `POST /platform/ai/models/refresh`, then try generate, translate (Hinglish) and a voice note (AI-001); compare costs with the OpenRouter activity page (AI-002).
2. Decide the data-collection policy (`provider.dataCollection`, AI-004) and the default workspace budget (`defaultWorkspaceMonthlyBudgetUsd`, $5 today) and plan allow-list.
3. AI Task Creator is built (see the section above this one); try it with a real key and a real microphone (AITC-001/002).
4. Web screens: workspace AI settings and usage, Super Admin AI console (AI-006).
5. Later: let AI features call connected MCP tools through the existing approval flow (HUB-003).

## Integrations Hub Complete (2026-12-02)
1. Platform owner: add `${API_PUBLIC_URL}/integrations/oauth/google-calendar/callback` to the Google OAuth client and set `API_PUBLIC_URL` in each environment (HUB-002).
2. Verify with real credentials (HUB-001): connect a Google account, a WhatsApp Business number (paste webhook URL and verify token into the Meta app, sync and map templates), a real SMTP server, and one remote MCP server with OAuth.
3. Review platform policies at `/super-admin/integrations-hub` (plans, fallback, limits, cost per call).
4. Decide on an AI provider before any AI feature uses connected MCP tools (HUB-003, IDEA-001).
5. Mobile screens for personal calendar sync once `ISSUE-002` is unblocked.

## Modular Subscription & Billing Complete (2026-12-02)
1. Platform owner: set module prices and publish them, configure bundles, add UPI / bank / QR payment methods, seller GSTIN, state code, SAC and tax rate at `/super-admin/billing/*` (BILL-001).
2. Decide whether existing plan workspaces should be offered a move to modules (BILL-002), and whether plans stay on sale alongside modules.
3. Approve WhatsApp templates for the new `billing.*` events in the notification console so WhatsApp delivery works (email and in-app work as configured).
4. Mobile billing screens once `ISSUE-002` is unblocked (BILL-008).

## Unified Authentication & Google Sign-In Complete (2026-12-02)
- Unified Web + API authentication (`Continue with Google`, `Email + Password`, `Mobile + WhatsApp OTP`), mandatory WhatsApp OTP engine, guided OAuth linking, `/account` + inline `/settings?tab=security`, and Super Admin `/super-admin/authentication` implemented and verified (`:4000` `task-5458` + `:3000` `task-5459`).
- **Operational Follow-Ups**:
  1. Sign in as the provisioned `PLATFORM_OWNER` account at `/super-admin/authentication` -> **Providers & Credentials** and save production Google OAuth 2.0 Web/Android/iOS Client IDs + Secret, IntellixAPI WhatsApp token, and Transactional Email SMTP/HTTP credentials, then run **Test Connection** on each.
  2. Wire native Google Sign-In SDK (`POST /api/v1/auth/google/native`) inside `mobile-frontend/` once Phase 9 is unblocked by the official Mobile Master Prompt (`ISSUE-002`).

## Enterprise Projects Module Redesign Complete (2026-12-02)
- Projects portfolio (`/projects`), modals/submenus, batched backend metrics/permissions, and project workspace (`/projects/[projectId]`) rebuilt & verified live on `:4000` (`task-4363`) and `:3000` (`task-4431`). Proceed with Release Cutover prerequisites below before public production deployment.

## Workspace Pages Unslop & SVG Polish Complete (2026-12-02)
- All 16 workspace UI sections verified live on `:3000` (`next start` restarted cleanly paired with `:4000`). See Release Cutover prerequisites below before production rollout.

## IntellixBot Production Cutover & Post-Release Backlog (Part 03B Complete — 2026-12-02)
- **Release Gate Recommendation**: `CONDITIONALLY READY — LIMITATIONS DOCUMENTED` (`Phases 01–20` complete across Backend + Web Frontend; `mobile-frontend/` strictly `BLOCKED` `ISSUE-002`).
- **Pre-Cutover Mandatory Operational Actions**:
  1. Triage and upgrade `SEC-001` (`npm audit --omit=dev`: `17` backend moderate/high, `5` frontend high/critical) in a controlled dependency window and re-run regression tests before public exposure.
  2. Build container images & verify binary `pg_dump`/`pg_restore` backup/PITR on Docker + PostgreSQL client CI/staging infrastructure (`ENV-001`, `ENV-006`).
  3. Supply and smoke-test live production credentials (`REPORT-005` Cloudflare R2, `ISSUE-003` SMTP + IntellixAPI templates, `SAAS-001` Razorpay/Stripe) and restart long-running local `:4000`/`:3000` dev daemons if performing manual local browser testing.
  4. Execute staging multi-node `500`-tenant / `100k+`-row concurrent worker soak test (`REPORT-018`) and align `qa-001`/`app.e2e-spec.ts` line 73 Phase string if approved by owner.
- **Future Design Backlog (`PROPOSED — NOT IMPLEMENTED`)**:
  - **Mobile Application (`PHASE 9` / `ISSUE-002`)**: Await official Mobile Master Prompt before scaffolding `mobile-frontend/`.
  - **Super Admin Release Readiness Control Center (`Section 21`)**: `docs/architecture/SUPER_ADMIN_SYSTEM_HEALTH_PROPOSAL.md`.
  - **Sketch Idea Canvas (`Sections 14 & 22` / `DEC-073`)**: `docs/architecture/SKETCH_IDEA_CANVAS_PROPOSAL.md` (with AI organization deferred per `DEC-048`/`IDEA-001`).

## IntellixBot Master Fixation — Part 02 & Part 03A Completed History (2026-12-02)

## Dashboard and tasks (2026-12-02)
- Profile task creation and `/tasks/query` (PERF-001).


## Onboarding (2026-12-01)
- Configure SMTP and the WhatsApp invitation template, then send one real invitation through the team step.
- Build the native screens on `/me/onboarding` when the mobile master prompt arrives (ISSUE-002).


## Approvals (2026-12-01)
1. Review and commit the uncommitted work (several features share the working tree).
2. Decided by the owner (2026-12-01): managers do not hold `approval.manage`; only owners, administrators and explicitly permitted members configure approvals.
3. Update the notification type expectations of QA-002 (`ideas.e2e-spec.ts`).
4. Mobile inbox once the mobile master prompt exists.

### Next (Reports Audit & Dynamic Website Branding — IntellixBot — Part 01 Completed 2026-12-02):
1. ~~Investigate `saas-platform.e2e-spec.ts` `SUBSCRIPTION_ENDING` reminder (`REPORT-014`) and replace `next/font/google` build-time fetch (`REPORT-013`)~~ (Done & verified 2026-12-02).
2. ~~Perform interactive Chrome browser visual & functional walkthrough (`REPORT-015` / `UI-001`)~~ (Done & verified 2026-12-02 in Chrome 158 across dark/light themes and 6 viewports).
3. Remaining optional desktop verification: inspect generated `.xlsx` workbooks in native desktop Excel / Google Sheets (`REPORT-007`) and test uploaded binary logo rendering in PDF (`REPORT-012`).

### Next (Centralized Notification Management System):
1. Platform Super Admin: configure production SMTP primary/fallback servers, verify sender DNS/MX, and supply IntellixAPI live bearer token + approved non-OTP notification templates (`task_assigned_util`, reminders, approvals, reports) in `/super-admin/notification-management`.
2. Platform Super Admin (optional when enabling push): generate/save VAPID keys (`Web Push`) and FCM/APNs credentials (`Mobile Push`) once mobile app push tokens are ready.
3. Workspace Owner: review `Settings -> Notifications` (`/settings/notifications`) event matrix, branding, quiet hours, rules, and escalation policies.
4. Mobile phase (when Mobile Master Prompt arrives): integrate `mobile-frontend/` using `/notifications/device-tokens`, `atmp://` deep links, and `docs/architecture/MOBILE_INTEGRATION_HANDOFF.md`.

### Next (Custom fields and default due time):
1. Owner: create the first real custom fields and set the workspace time and time zone (Main Administrative Workspace is on UTC).
2. Mobile: the same endpoints serve it once the mobile prompt is supplied.

### Next (Report Center):
1. Open an exported workbook in Excel and Google Sheets.
2. Look at the report pages in light and dark, and at a PDF with the workspace logo.
3. Owner: save a working calendar if capacity should appear in Team Workload.

### Next (Ideas):
1. Sign in on port 3000 and check Ideas with real workspace data.
2. Check the Backend CI run for `bd34ce5` (expected to fail at the formatting step).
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

## After HRMS Part 05
1. Fix the notifications page syntax errors and TenantNavigator import order (owners of those sessions).
2. Run full backend Jest and `next build` as a release gate.
3. OTP provider remains BLOCKED pending documentation.

## Automation Studio release follow-ups (2026-12-07)
- Ready-to-paste prompts for REL-BLK-001 (native builds), REL-BLK-002 (Playwright/Detox) and REL-OPEN-001 (SLO targets) are in `docs/operations/AUTOMATION_RELEASE_FOLLOWUP_PROMPTS.md`. Each starts with an owner decision; run A → B → C.

## Phoenix remediation next steps (2026-12-14)
1. Owner decisions: PHX-011 per-plan Maps allowance; time-entry correction workflow; PHX-004 per-person hours definition.
2. Add PostgreSQL E2E/HTTP tests for PHX-001 (cross-workspace list, private project, archived list), PHX-009 (approve vs edit race) and PHX-039 (revoke/visibility change).
3. Extend PHX-006 to dev-store writes and add the parameterized relation inventory test.
4. Review Report Center shares, PDF/download, and cached responses for PHX-039.
5. Read-only count of pre-existing cross-scope task rows created by duplicate (task.taskListId vs project_id mismatch); propose reconciliation for review. Not run.

## Phoenix section 05 next steps (2026-12-14)
1. Owner: review the role decisions and run the two read-only counts in `docs/audits/PHOENIX_05_AUTH_RBAC_RESULTS.md` before deploying.
2. After release, watch 429 responses on anonymous `/auth/*` routes.
3. Run the two-instance check against a real Redis on staging.
4. Prompt 06 of 66.

## Phoenix phase 02 next steps (2026-12-14)
1. Owner: review the decisions in `docs/audits/phoenix-phase-02/``08-REMAINING-SECURITY-RISKS.md`, then commit and deploy the backend with its migration.
2. Run the read-only integrity queries of document 06 on production, with the owner's approval.
3. Fix the swapped dependency relations (functional).
4. Master prompt 03: check section 05 on real data the same way.
