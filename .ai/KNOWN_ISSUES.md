## Unified Checkout Phase 02 (2026-12-19)

- **UC2-ADMIN-CONSOLE — RESOLVED** by DEC-498 (doc 11).
- **REVENUE-COUNTED-TOPUPS — RESOLVED** by DEC-498: Revenue analytics no longer count wallet top-ups.
- **RESOLVER-TRIAL-CAP-LIFT — RESOLVED** by DEC-498: an unpaid ended module trial keeps its member cap.
- **UC3-MOBILE-ADMIN (OPEN)**: no native Super Admin billing surface; web only.
- **UC2-AI-ON-WALLET (BLOCKED: owner decision)**: AI usage stays on its own USD-nano ledger; moving it onto wallet holds changes AI billing semantics.
- **UC2-SPLIT-REFUND (OPEN)**: refunds cover the external part of a split order only.
- **UC2-MIXED-CART (OPEN)**: orders are single-purpose.
- **UC2-CANCEL-TEXT (pre-existing)**: cancelled manual order shows "Cancelled by customer <user id>".
- **UC2-OPENAPI (OPEN)**: run `npm run openapi:export` when committing (new optional checkout fields).
- **COUPON-EXHAUSTED-HONOURED — RESOLVED** by DEC-497 (reservation at order creation).
- **UC-SUSPENDED-OWNER-POLICY-CONFLICT — RESOLVED**: Part 6 test updated to DEC-496.

## Unified Commerce Phase 01 (2026-12-19)

- **UC-COMPOSED-RENEWAL (OPEN)**: workspaces with a base plan + paid modules have no combined renewal invoice yet; OWN-anchored paid modules lapse 7 days after `ends_at` unless renewed. Only possible on UNIFIED workspaces (none switched). VALIDATE reports `COMPOSED_RENEWAL_PENDING`. Phase 02.
- **UC-PLAN-CHECKOUT-WITH-MODULES (OPEN)**: `billing.service.ts quote` still refuses plan checkout while modules run (`MODULAR_SUBSCRIPTION_ACTIVE`); admin assignment works. Phase 02 checkout redesign.
- **UC-ACCESS-MODE-WORKSPACE-WIDE (OPEN)**: expiry makes the whole workspace READ_ONLY; per-source access mode needs authorization changes (Phase 02).
- **UC-LIVE-REHEARSAL (BLOCKED: owner go-ahead)**: backfill/validate/switch rehearsed only on a copy of the local dev DB (4 workspaces, no money rows). A live-DB copy rehearsal needs the owner's approval to take a dump.
- **UC-TRANSFERS (BLOCKED: product decision)**: cross-workspace balance transfers not implemented (refundability/tax of moved cash undecided). Delegated spending is implemented.
- **P8REL-PREEXISTING-SAAS-SUSPENSION-E2E — RESOLVED** by DEC-496: `saas-platform.e2e-spec.ts` 57/57.
- **UC-SUSPENDED-OWNER-POLICY-CONFLICT (OPEN, owner decision)**: `test/unit/part6-rbac-navigation-security.spec.ts` expects an empty permission matrix for a SUSPENDED workspace (owner included) and now fails; `saas-platform` E2E expects the owner can still see billing. Both came from 8aa61e3. Keep DEC-496 and update the Part 6 test, or revert DEC-496 and the 9 E2E failures return.
- **AI-USAGE-INVOICE-FLOAT-CEIL — RESOLVED** by DEC-495.

## Billing Audit & Preservation Fixes (2026-12-19)

- **BILLING-MULTI-ENGINE-COMPLEXITY**: Platform still spans 5 parallel monetization models (`WorkspaceSubscription` `PLAN` vs `MODULAR` mutually exclusive, `PlatformAllowanceGrant`, INR `Wallet`/`WalletTransaction` with `SPEND_SCOPES = ['NOTIFICATION']` vs legacy `AUTOMATION` references in `web-frontend/src/app/billing/page.tsx:340`, and USD-nanos `AiCreditAccount`/`AiBillingRequest`/`AiAddonOrder`). Workspace `Wallet` funds cannot yet pay subscription/module/AI invoices directly, and user wallets do not exist outside business workspaces. Deferred for an upcoming "All-in-One Billing" consolidation sprint.
- **BILLING-PLAN-CATALOG-UNPRICED-DEFAULTS**: `SaasSeedService` seeds `STARTER`, `PROFESSIONAL`, `BUSINESS`, `ENTERPRISE` as `DRAFT` with `null` prices and seeds 5 `BillingModule` rows as `DRAFT` with `0` prices until configured in Super Admin.
- **BILLING-MODULAR-E2E-SEED-RESOLVED**: Updated stale 3-module assertion in `backend/test/e2e/modular-billing.e2e-spec.ts:184` to match the 5 seeded modules (`TASK_MANAGEMENT`, `ATTENDANCE_MANAGEMENT`, `HRMS`, `RECORDS_CORE`, `INVENTORY_MASTER`); full suite now passes (`32/32`).

## Android EAS Build (2026-12-19)

- **EAS-NO-VCS-TRAILING-SPACE**: `eas-cli` (`GitClient.getRootPathAsync`) runs `.trim()` on `git rev-parse --show-toplevel`, which strips the trailing space from `/Users/muzammil/Documents/Task Management System ` and caused build `3866a0c2` to archive the wrong sibling folder. Workaround: run from `mobile-frontend/` with `EAS_NO_VCS=1 EAS_PROJECT_ROOT="/Users/muzammil/Documents/Task Management System /mobile-frontend"`.
- **EAS-APK-RUNTIME-STILL-DEVICE-UNTESTED**: The `preview` APK (`85b656c3`) compiled and signed cleanly on EAS with `expo.sqlite.useSQLCipher=true`, `AtmpNativePackage` Kotlin modules, and `https://backend.intellix.bot`, but still requires on-device QA (camera/QR, SQLCipher `PRAGMA cipher_version`, Google Sign-In/FCM once Firebase & OAuth client IDs are configured).

## Release 2026-12-19

## Master Prompt 03 Stage 03 (2026-12-19)

- **P03S3-NO-ASSET-LINKS**: tasks cannot link assets yet; assets wait for serial tracking (Prompt 02 gap). Kit TOOL lines are planning notes only.
- **P03S3-RECIPE-APPLICABILITY**: kit "applies to" is free text; no structured filtering by task type, asset category or project type.
- **P03S3-REQUEST-RACE**: two "Request what is left" clicks with different idempotency keys can draft two requests for the same remainder (planning only; both still need submission/approval). The panel uses one key per dialog.
- **P03S3-TIMELINE-COST**: the record timeline checks task visibility one task at a time (bounded to 100 links); a set-based visibility query would be needed for records with very large histories.
- **P03S3-CONCURRENT-SESSION**: another session was editing SaaS billing files in the same checkout on 2026-12-19; only `saas/core/catalog.ts` is shared (two added lines from this stage).

- **REL-RESOLVED-DEPLOY-STDIN**: `deploy-backend.sh` could report success without replacing the container (compose run read the ssh-fed script). Fixed in 78f4b51.
- **REL-DOCKER-MEMORY**: backend image build needs < 3 GB only because declaration files are skipped; if the codebase grows further, build on a bigger machine or ship a prebuilt image.

## Mobile Parts 15 & 16 (2026-12-18)

- **MP1516-RESOLVED-REGISTRY**: `admin.integrations` claimed webhooks and Web-only; corrected (no webhook connector exists; mobile hub now exists).
- **MP1516-BACKEND-GAPS**: no backend models for batches/expiry, serials, count sessions, assets/assignment, suppliers, purchase requisitions/orders, webhooks or extra connectors.
- **MP1516-E2E-MEMORY**: backend e2e with ts-jest type-checking runs out of memory on this 8 GB Mac; ran with `diagnostics: false`, `isolatedModules` and a 4 GB heap.
- **MP1516-NOT-VERIFIED**: provider connections (no sandbox credentials), Google consent round trip, camera, devices.

## Part 10 Web Feature Completion (2026-12-18)

- **P10WEB-RESOLVED**: Connected all 9 previously missing/disconnected Web feature suites (`/inventory/stock`, `/inventory/scan` deep-links, nested project folders & task lists, `POST /workspaces/:id/ai/ask`, `POST /proofs/ai-summary`, `POST /hrms/payroll/expenses/ai-extract` + `/ai/extract`, `/organizations`, `/teams`, `/push/subscriptions` browser lifecycle, and `/settings/data-retention` scope/overrides), synced backend + Web nav registries, removed 15 redundant `<RouteAccessGate>` wrappers, and added `part10-missing-features.test.ts` (`15/15` PASS) alongside `Next.js 16.5.1` build (`130/130` routes PASS) and `8` PG16 E2E suites (`65/65` PASS).
- **P10WEB-WORKPLACE-EXPENSE-RECEIPT-SCOPE**: In `MyWorkplacePayBenefitsPanel.tsx`, self-service expense submission (`myWorkplaceApi.createExpenseClaim`) sends JSON claim fields without multipart receipt storage; users can run receipt OCR via `ExpenseReceiptAiPanel` (which notifies users of field-only submission there), whereas multipart receipt file attachment alongside `ai-extract` works on `/hrms/payroll/expenses` and `/hrms/me`.
- **P10WEB-NO-PLAYWRIGHT-RUNNER**: `web-frontend/` tests run under `node --experimental-strip-types --test` (`393/394` PASS, retaining the pre-existing `phx024-payroll-payslips.test.ts:49` failure); there is no headless Playwright E2E runner in `web-frontend/`, so interactive drag-and-drop and live browser VAPID PushManager prompts were verified via simulated unit/integration tests and real backend PG16 HTTP E2E suites rather than a live Chrome browser session. Note `AGENTS.md` §1.4 OTP vendor docs remain `STATUS: BLOCKED`.

## Mobile Parts 13 & 14 (2026-12-18)

- **MP1314-RESOLVED-AI-BILLING-SCHEMA**: mobile read `creditBalanceUsd`/`voiceMinutesRemaining`/`billingMode`, which `GET /ai/billing` never sends; AI credits always showed "—". Fixed to the real nested shape.
- **MP1314-ASK-LIMITS**: Ask has no lookups for approvals or HR, returns no record ids (no drill-down links) and does not stream. Stop only stops waiting; the server may still finish and count the request.
- **MP1314-NO-DEVICE-RUN**: microphone, transcription, push, deep links and tablet keyboard behaviour not verified on any device or simulator.
- **MP1314-STALE-COMMENT**: `voiceCapabilities.ts` header says on-device recognition is "not in the app yet", while `AtmpSpeechRecognizer` exists in the iOS/Android sources (never built). Resolve after a device build.

## Part 8 Backend Reliability, Distributed Concurrency & Data Integrity (2026-12-18)

- **P8REL-RESOLVED**: Resolved Part 4A/4B backend concurrency & reliability issues across background job claims (`OutboxService`, `TaskRemindersService`, `NotificationEscalationService`, `TaskEvidenceRetentionService`, `TasksService.processDueRecurrences`), atomic `updateTask()` / recurrence transactions, notification delivery/wallet-hold reconciliation & >500 pagination, WhatsApp template fallback params, automation module/workspace eligibility & `P2002` quota protection, per-user timer advisory locks & server-derived durations, `ACTIVATE_DEPENDENTS` / `entityType` / `closeStage` sign-off refresh, mandatory checklist proof validation, `DataRetentionService` lease ownership & `ON_DEMAND` CSV metadata alignment, `backup-status.ts` concurrency & 35-day missing drill detection, shared `RedisThrottlerStorage` + Lua rate limiting, `OperationsService` worker telemetry, and `whatsapp-drafting-postgres.e2e-spec.ts` `gate.created` TX contract (all verified on PG16: `14/14` new concurrency tests + `132/132` across 9 existing domain PG16 suites + `535/535` unit tests + `tsc`/`nest build` `0` errors).
- **P8REL-PREEXISTING-SAAS-SUSPENSION-E2E**: During PG16 regression verification against `task_management_test`, `saas-platform.e2e-spec.ts` passed `48/57` tests (including all `dashboard, audit, and operations` tests and `reports real health and retries only safe jobs`) but hit a pre-existing failure at `suspension › suspends and restores a workspace` (`GET /workspaces/:id/billing -> 403 PERMISSION_DENIED` because pre-existing `authorization.service.ts:1046` returns empty permissions when `workspace.status === 'SUSPENDED'`, leaving workspace `a.ws` suspended for 8 downstream tests). Left untouched per `AGENTS.md` §2 scope containment.
- **P8REL-UNBLOCKED-BUILD**: Fixed pre-existing TypeScript build blockers (`notifications.service.ts`, `task-reminders.service.ts`, `tasks.service.ts`, `operations.service.ts`, `approval-engine.service.ts`); `npx tsc -p tsconfig.build.json --noEmit` and `npm run build` (`nest build`) now pass with 0 errors. Note `AGENTS.md` §1.4 OTP provider documentation remains `STATUS: BLOCKED`.

## Part 7 User-Wise Dashboards, Custom Builder & Action Center (2026-12-18)

- **P7DASH-UNRELATED-BACKEND-TSC-BLOCKER**: `backend` `tsc --noEmit -p tsconfig.build.json` and strict `ts-jest` `AppModule` compilation currently fail on `9` pre-existing errors in 3 unrelated uncommitted files from concurrent work (`src/modules/notifications/services/notifications.service.ts:136,149,265,281`, `src/modules/task-settings/services/task-reminders.service.ts:1071,1088`, and `src/modules/tasks/services/tasks.service.ts:2700,2718`). Part 7 files (`dashboards/*`, `user-context/*`, Part 7 unit/E2E tests) have `0` TypeScript errors; full `nest build` and `AppModule`-importing tests (`part7-dashboards-postgres.e2e-spec.ts`, `part6-rbac-navigation-postgres.e2e-spec.ts`, `people-accounts.e2e-spec.ts`, `part1`/`part6`/`project-clients-portal`) require resolving those 3 unrelated files (runtime PG16 & unit verification passed under `ts-jest` `diagnostics: false`).
- **P7DASH-RESOLVED-CONCURRENT-MOBILE-ITEMS**: Resolved the prior `DASHBOARD-REGISTRY-TS2345`, `part7-dashboard-access.test.tsx` ESLint (`import/order`), and `part9/dashboards-workload.test.ts` (`TASK_LIST` now supported natively alongside `LINE_CHART`, `WORKLOAD_SUMMARY`, and `RECENT_ACTIVITY`) findings noted in the Mobile Parts 7–10 handoffs (`mobile-frontend` full `test:unit` `1,466/1,466` PASS, ESLint `0` on Part 7 files).
- **P7DASH-TEST-CAVEATS**: Web full `npm test` retains 1 pre-existing Part 5 failure (`web-frontend/tests/unit/phx024-payroll-payslips.test.ts:49`); Mobile native device/emulator rendering was not run on this host; `prisma migrate status` on the dev DB lists 4 unrelated uncommitted inventory/offline migrations (`20270201000000`..`20270204000000`).

## Mobile Parts 9 & 10 (2026-12-18)

- **CONCURRENT-WRITER-BREAKAGE**: backend test-config type errors (dashboards, notifications, tasks.service dependency code ~L2700, user-context) and mobile `part9/dashboards-workload` failure come from another writer's in-progress work today.
- **MOB-RECEIPT-CAMERA**: receipts are picked through the system picker; no in-app camera capture yet.

## Mobile Parts 7 & 8 (2026-12-18)

- **DASHBOARD-REGISTRY-TS2345**: `dashboard-registry.constant.ts` lines 451/460/483 fail type-checking (readonly array passed to `string[]`); breaks ts-jest e2e runs that import dashboards. Changed by another writer today; not fixed here.
- **MOB-LOCATION-NO-MAP**: no live map / route playback on mobile (map SDK not approved); journey is a timeline list.
- **MOB-LOCATION-DEVICE-UNVERIFIED**: background tracking, permission transitions and battery impact never tested on a device.

## Mobile Parts 5 & 6 (2026-12-18)

- **ORG-MEMBERS-PHONES**: `GET /organizations/:id/members` still returns members' phone numbers to holders of `organization.members.read` (mobile drops them); review Web use before removing server-side.
- **MOB-PROJECTS-PAGING**: mobile project list asks for the first 100 per view and says so; no offset paging or virtualization yet.
- **WEB-PHX024-TEST**: `web-frontend/tests/unit/phx024-payroll-payslips.test.ts` fails (expects a `setTimeout(() => URL.revokeObjectURL(url), 1000)` pattern); pre-existing, unrelated.

## Mobile Parts 3 & 4 (2026-12-18)

- **TASK-OVERLOAD-WEB-EDIT RESOLVED (DEC-459)**: Web task edits and assignee adds now ask for workload confirmation.
- **TASK-REMINDER-POLLER-CLAIM**: `TaskRemindersService` polls every 30 s per instance with no visible cross-instance claim; review for duplicate sends with several backend instances.
- **MOB-TASKS-GAPS**: no calendar/agenda screen; filter sheet lacks label/custom-field/dependency filters; standalone checklist authoring and task settings are Web-only; task favourites don't exist anywhere.
- **E2E-LIFECYCLE-FLAKE**: `task-lifecycle-approvals-postgres` "notification retry" case failed once in a full run and passed alone.

## Part 6 Advanced RBAC, Role Sync & Navigation Authorization (2026-12-18)

- **P6RBAC-RESOLVED**: Fixed missing `memberTypeForRole()` mappings (`HR_ADMIN`, `HR_EXECUTIVE`, `PAYROLL_MANAGER`, `REPORTING_MANAGER`, custom internal roles) across `RolesService`, `WorkspacesService`, `TeamAccessService`, and `InvitationsService`; consolidated `RolesService.updateWorkspaceRole()` into one atomic locked transaction; implemented safe idempotent cloned system role synchronization (`RbacSeedService`); fixed `WORKSPACE_SUSPENDED`, `isClientMemberType`/`isScopedMemberType`, `UserContextService.computeExternalClientOnly()`, Web/Backend/Mobile navigation permissions & polling gates, and Role Management matrix UX.
- **P6RBAC-TEST-SCOPE-CAVEATS**: Full `backend` ESLint continues to fail on pre-existing Prettier/`@typescript-eslint/no-explicit-any` debt on legacy lines (`workspaces.service.ts`, `invitations.service.ts`, `audit.service.ts`, etc.), `auth-membership-permissions-postgres.e2e-spec.ts` retains 1 pre-existing schema failure on `task_comments.transcript_attempts` (`task_management_phx05_test` DB drift from uncommitted Groq Voice schema edits; `34/35` passed), and full `web-frontend` `npm test` has 1 pre-existing Part 5 failure in `phx024-payroll-payslips.test.ts:49` checking removed inline `URL.revokeObjectURL` text (`6/6` RBAC/nav Web suites `22/22` passed). Dashboard widget/perspective data isolation remains scoped to Part 7.

## Mobile Parts 1 & 2 (2026-12-18)

- **P5AUTH-GOOGLE-NATIVE-SDK-NONCE RESOLVED IN SOURCE**: `AtmpGoogleIdentity` (Android/iOS) binds the nonce; not run on a device. Needs Google OAuth client ids (iOS + Android SHA-1) and the iOS `iosUrlScheme` plugin option.
- **MOB-P12-NO-NATIVE-TOOLCHAIN**: No Android SDK, no full Xcode, no CocoaPods on this Mac: no `pod install`, Gradle, simulator, emulator or device run. Kotlin (`AtmpGoogleIdentityModule.kt`, `MainApplication.kt`) is uncompiled; Swift passes `swiftc -parse` only.
- **MOB-P12-PUSH-CONFIG**: Push needs `firebase/google-services.json`, `firebase/GoogleService-Info.plist` (+ copy to `android/app/`), APNs .p8 in Firebase, FCM service account in Platform Admin.
- **MOB-P12-APP-LINKS-DOMAIN**: https App/Universal Links target `app.atmp.io`, which serves no `assetlinks.json` / AASA. Owner must choose the domain.
- **MOB-P12-PREVIEW-TCC**: Browser preview and the QA backend could not start from the app (macOS denied the launcher access to Documents); Quick Create was verified with render tests only. The 12 live integration suites stay skipped (need `MOBILE_API_URL`, `MOBILE_QA_PHONE`, `MOBILE_QA_OTP`).
- **MOB-P12-PART2-SCOPE**: B1/B2/B5/B6/B9–B12 premium UI sweeps not changed in this pass.

## Google OAuth Cross-Origin Callback & Registration (2026-12-18)

- **GOOGLE-OAUTH-PROXY-COOKIE-FIXED**: Fixed `OAUTH_STATE_INVALID` and missing `refresh_token` cookie failures when `web-frontend` proxies `/api/v1/*` while `GOOGLE_OAUTH_REDIRECT_URI` targets the backend origin (`POST /auth/google/exchange` + origin-aware `OAUTH_STATE`), plus `requirePhoneVerification === false` handling in `register/page.tsx`. End-to-end live Google OAuth sign-in against Google Accounts was not executed in automated tests (verified via unit tests, typechecks, and Next.js build).

## Part 5 authentication, activation & session security (2026-12-17)

- **SEC-14..SEC-19 RESOLVED**: Privileged role/permission classification & recovery channel binding (`SEC-14`), `WorkspaceAuthPolicyAdminService` `memberMethods` & `ORG_INHERITED` admin handling (`SEC-15`), `PENDING_ACTIVATION` atomic claim/activation (`SEC-16`), `JwtAuthGuard` `body.workspaceId`/conflict/`PROJECT_COLLABORATOR`/expiry/`RestrictedScopeService`/`secCtxCache` hardening (`SEC-17`), centralized Web `apiFetch` + migration of all 12 raw-`fetch` API wrappers (`SEC-18`), and Mobile Android signing/outbox isolation/`SessionManager` `userId`/Realtime token refresh/`BiometricLock` integration (`SEC-19`) are fixed and verified (`backend` `107/107` unit + `3/3` Part 5 PG16 + `90/90` existing auth E2Es; `web-frontend` `26/26` + Next 16.5.1 `128/128` build; `mobile-frontend` `91/91` Jest + `tsc` `0`).
- **P5AUTH-GOOGLE-NATIVE-SDK-NONCE (Native SDK Blocker on Real Device)**: `@react-native-google-signin/google-signin` `v13.3.1` (`GoogleSignin` Legacy Play Services / `GIDSignIn`) does not forward a custom `nonce` in its native Android/iOS module despite Mobile now calling `POST /auth/google/native/start`, forwarding `{ nonce }` + `challengeToken`, and verifying any JWT `nonce` claim. Because `GoogleOAuthService.nativeLogin` (`PHX-017`) strictly validates `claims.nonce === nonce`, end-to-end native Google Sign-In on a physical device requires upgrading `@react-native-google-signin/google-signin` to the One-Tap / Credential Manager API (`GoogleOneTapSignIn`) or switching Mobile Google auth to the PKCE browser flow (`POST /auth/google/start`).
- **P5AUTH-ANDROID-RELEASE-ENV**: Building Android `release` APKs/AABs now fails intentionally unless `MYAPP_UPLOAD_*` Gradle properties or `ANDROID_KEYSTORE_*` environment variables are configured (`debug` keystore signing removed from `release`). Also no native Android/iOS binary build was run (no Android SDK/Xcode/CocoaPods on this host).
- **P5AUTH-PREEXISTING-SCHEMA-AND-LINT**: `auth-membership-permissions-postgres.e2e-spec.ts` had 1 failure (`column transcript_attempts does not exist` in `task_management_hierarchy_test`) due to uncommitted pre-existing Groq Voice columns in `backend/prisma/schema.prisma` lacking a generated/applied migration; backend `eslint` still reports pre-existing Prettier/`no-explicit-any` debt on previously edited backend files. OTP provider integration remains `STATUS: BLOCKED` pending vendor documentation (`AGENTS.md` §1.4).

## Part 4 network, integration, notification & webhook security (2026-12-17)

- **SEC-08..SEC-13 RESOLVED**: SSRF/IPv6/pinned-TLS (`net-guard` + `database-tls-tunnel`), CORS/CSP/WS `allowRequest`/MCP empty-origin fail-closed & secret validation, raw-body email webhook HMAC/idempotency, canonical E.164 WhatsApp identity, and email HTML/CSS/URL sanitization verified locally across `part4-network-integration-webhook-security` + `database-registry` + `integrations-hub` + `whatsapp-inbound` (`99/99`), PG16 E2E suites (`part4-security-hardening-postgres` `4/4`, `integrations-hub` `26/26`, `notification-command-center-postgres` `8/8`, `notification-engine-v2-postgres` `12/12`, `prompt3-notifications-postgres` `3/3`, `app` `4/4`, `auth` `3/3`, `multi-login-http` `46/46`, `cross-tenant-security` `12/12`), `web-frontend` (`362/362`, Next 16 build `128/128`), and `mobile-frontend` (`tsc` 0, drift OK).
- **P4SEC-SKIPPED-E2E**: `whatsapp-inbound-worker-postgres.e2e-spec.ts` (`29 skipped`) and `whatsapp-workspace-postgres.e2e-spec.ts` (`28 skipped`) remain gated by `TEST_DATABASE_URL` ending in `_whatsapp_test` (not provisioned locally); `mobile-frontend` Jest leaves `12` pre-existing suites / `72` tests skipped while `94` suites / `1412` tests pass.
- **P4SEC-JEST-HEAP**: Running backend `tsc`, `eslint`, and Jest unit/E2E suites on 8 GB macOS hosts requires `NODE_OPTIONS="--max-old-space-size=4096"`; default 2 GB heap hits OOM.
- **P4SEC-DEPLOY-CONFIG**: Staging/production startup fails closed unless server `.env` defines explicit non-wildcard `CORS_ALLOWED_ORIGINS` (e.g. `https://dash.intellix.bot`) plus valid `AUTH_ACCESS_TOKEN_SECRET` and `OTP_HASH_SECRET`; inbound email webhooks fail closed (`403`) until `EMAIL_WEBHOOK_SIGNING_SECRET` is set (documented in `backend/.env.example`).
- **P4SEC-BACKEND-STYLE-DEBT**: The 4 newly authored backend utility modules (`cors-policy.util.ts`, `jwt-secret.util.ts`, `database-tls-tunnel.ts`, `email-webhook-auth.util.ts`) pass `eslint --max-warnings=0` (`0` errors/warnings), whereas previously existing modified backend files retain pre-existing Prettier formatting / `@typescript-eslint/no-explicit-any` / legacy `no-unused-vars` debt (`0` new `no-unused-vars` or non-`any` bugs in Part 4 code). Also live `notification-management.e2e-spec.ts` (`5/5`) ran prior to the final `net-guard` `stream: true` patch (covered afterward by `integrations-hub` & `whatsapp-inbound`).

## Master Prompt 05 mobile (2026-12-17, later)

- **MOBILE-REVALIDATE-LOOP (FIXED)**: `contextStore.sameModuleAccess` compared values by index, so any non-empty My Workplace feature / module-access map looked changed; every revalidation recommitted a new epoch (screens remount, dashboards reload) and any pending offline queue entry re-triggered sync → revalidate in a loop until HTTP 429. Affected attendance/task/approval queues too. Fixed by key comparison + test.
- **P5-NATIVE-UNVERIFIED**: no native build possible on this Mac (no Android SDK/emulator, no full Xcode, no CocoaPods); camera decoding, torch, permission dialogs and SQLCipher at runtime are untested on a device. `ios/` holds only the custom native module; first iOS build needs `expo prebuild` + `pod install`.
- **P5-IOS-BACKUP**: the encrypted DB file is not marked excluded from iCloud backup (needs native code); a backup copy is unreadable without the device-only key.
- **OPENAPI-EXPORT-BLOCKED (other work)**: `npm run openapi:export` currently fails on `platform-integrations.service.ts` (`isLocalRuntime` undefined), an in-progress edit from another session; the committed contract already includes the Prompt 05 routes and drift checks pass.
- **P5-MOBILE-BLOCKED**: resolved by DEC-436.

## Master Prompt 05 Unified Experience (2026-12-17)

- **P5-SCAN-REQUEST-LEAK (FIXED before release)**: the first scanner version let `inventory.materials.read` see other people's material requests by reference; now matches `MaterialRequestsService.readScope`. Covered by `scan-sync-postgres`.
- **P1-AMBIGUOUS-LOOKUP (FIXED)**: `GET inventory/identifiers/lookup` returned the first of several matches; now 409 `AMBIGUOUS_IDENTIFIER`.
- **P4-REPLENISH-NEVER-STOCKED**: replenishment lists only item/location pairs that have a balance row; an item with a reorder point that was never received anywhere is not flagged (seen in browser check).
- **P5-MOBILE-BLOCKED**: native scanner/offline queue need approved dependencies (`docs/product/unified-experience/03_MOBILE_DEPENDENCY_PROPOSAL.md`); AGENTS.md mobile gate still applies.
- **P5-NO-POSTING-FORMS**: web has no receive/issue/transfer forms; scan actions for them show disabled.
- **P5-PRINT-UNVERIFIED**: label QR decode verified digitally only; no physical print or phone-camera test.
- **P5-TOOLING**: `next dev` (16.5.1) writes `web-frontend/AGENTS.md` and edits `tsconfig.json` when run with `NEXT_DIST_DIR`; remove/restore before committing. Backend boot rewrites `contracts/api/openapi.json`; regenerate with `npm run openapi:export`.

## Part 3 — Secure File Uploads, Attachments & Storage Authorization (2026-12-17)

- **SEC-05, SEC-06 & SEC-07 RESOLVED**: Arbitrary caller `storageKey` persistence, cross-workspace/HRMS/private-project file linking, unsafe `.svg`/active-content portal & project uploads, missing Client Portal DTO validation, quota race/fractional-MB rounding (`Math.ceil` bug in `assertStorage`), symlink containment gaps, and unsafe inline response headers are fixed and verified across unit (`11/11`, `101/101`), real PG16 HTTP E2E (`part3-files-storage-portal-security-postgres` `3/3`, `phoenix-tenant-isolation-postgres` `27/27`, `task-lifecycle-approvals-postgres` `38/38`), Web (`362/362`, Next 16 build `122/122`), and Mobile (`63/63`).
- **BACKEND-ESLint-STYLE-DEBT**: `eslint --quiet` on the 33 Part 3 backend files fails overall (`2,191` findings) due to `prettier/prettier` formatting and pre-existing `@typescript-eslint/no-explicit-any` / legacy unused-import debt on untouched lines in existing controllers/services; `file-security.util.ts` has `0` non-Prettier lint errors and `part3-files-storage-portal-security-postgres.e2e-spec.ts` / `file-security-hardening.spec.ts` have only `explicit-any` mock types in test fixtures.
- **REPORTS-METADATA-STATUS-ORDER-FLAKE**: First run of `phoenix-tenant-isolation-postgres.e2e-spec.ts` (`section 22`) failed once because `GET /workspaces/:ws/reports/metadata` returned `statuses` in `[Done, Todo]` then `[Todo, Done]` order between two calls; immediate re-run passed `27/27` (`32.227 s`). Left untouched (`reports` module is out of Part 3 scope).
- **UNRELATED-PREEXISTING-SUITES**: Full backend test sweeps still encounter pre-existing non-Part-3 failures in `part08a-http`/`part08b-http` (`403` offline-dev seed mismatch against online PG), `modular-billing.e2e-spec.ts` (asserts 3 modules against uncommitted 5-module Inventory/Records seed), and `attendance-v3-part04-postgres.e2e-spec.ts:803` (`offlineRecord.workMinutes > 0`).
- **R2-LOCAL-ONLY-TESTED**: Live Cloudflare R2 presigned/bucket round-trip was not executed against an external R2 bucket (no R2 credentials locally); `CloudflareR2Driver` presigned TTL clamp and disposition query params are covered by unit tests + mock S3 presigner checks.

## Master Prompt 04 Intelligence (2026-12-17)

- **P4-SCOPE-OPEN**: AI tools, forecasting, extraction, anomalies, automation, WhatsApp/voice, external API, template upgrades/private templates and UI not built.
- **P4-STUCK-INSTALL**: a killed process can leave a `RUNNING` template installation that blocks further installs in that workspace until marked FAILED (no lease/timeout yet).
- **P4-QUOTA-RACE**: batch quota check is safe between template installs, but a parallel manual item creation can still race (Prompt 01 check-then-create).
- **P4-TEST-MEMORY**: running PG suites while another Jest session runs can hang app boot on this 8 GB Mac; rerun alone.

## Part 2 — Multi-Tenant Security, Project Isolation & Analytics Authorization (2026-12-17)

- **SEC-01..SEC-04 & `PHX-003` RESOLVED**: Folders (`SEC-01`), Task Lists (`SEC-02`), Analytics (`SEC-03` & `SEC-04`), and `PHX-003` / `section 22` tenant isolation regressions are resolved and verified against PG16 (`44/44` across 5 hierarchy/isolation/scope suites + `157/157` unit tests).
- **PROJECT-ACCESS-LEGACY-LINT**: Adding the 4 ceiling keys to `backend/src/modules/projects/services/project-access.service.ts:56-68` leaves `121` pre-existing ESLint Prettier / `@typescript-eslint/no-explicit-any` / `no-unused-vars` errors on untouched lines of that file (left untouched to honor scope containment), whereas all 6 rewritten/new Part 2 files pass `eslint --quiet` with `0` errors.
- **DEFAULT-TEST-DB-SCHEMA-MISMATCH**: `tasks-postgres.e2e-spec.ts` and `team-access.e2e-spec.ts` target the unmigrated default `setup-env.ts` database (`P2021 workspace_resource_modules`, `P2022 client_approvals.completion_cycle` / `transcript_attempts`), and `part08a-http.e2e-spec.ts` / `part08b-http.e2e-spec.ts` assume offline dev-fallback `DEV_WORKSPACE_ID` seeding (`403` when live PG lacks that row). Real-PG16 verification of Part 2 uses `task_management_hierarchy_test` via `createHierarchyRbacFixture()`.
- **PART3-PLUS-DEFERRED**: Attachment streaming/upload authorization, authentication/session/OTP hardening, role-wise dashboard isolation, and network security hardening remain out of Part 2 scope for subsequent parts.

## Part 1 — Platform Foundation, Build Stability & Global Design System Repair (2026-12-17)

- **PHX-037 RESOLVED**: `web-frontend` `npm ci`, stale `.next-*` / `private/` cleanup, and `tsconfig.json` / `.gitignore` fixes resolved all dependency skew and Next 16 build/typecheck failures (`typecheck`, `362/362` tests, `next build`, and `cf:build` now pass cleanly).
- **WEB-NO-ESLINT-SCRIPT**: `web-frontend/package.json` and `package-lock.json` do not include `eslint` or a `lint` script (no unapproved dependency installed); static validation relies on `npm run typecheck`, `npm run build`, and `npm run cf:build`.
- **BACKEND-TEST-TS-UNRELATED**: `backend/test/unit/hrms-lifecycle.spec.ts:285,305` has 2 pre-existing `TS2339` (`Property 'tasks' does not exist`) errors under full `tsc --noEmit` (excluded from `tsconfig.build.json`; left untouched as out-of-scope uncommitted work). Pre-existing ESLint/Prettier debt remains in untouched files (`authorization.service.ts`, `main.ts`, `env.validation.ts`, `export-openapi.ts`), whereas newly authored/rewritten Part 1 files pass `eslint --quiet` cleanly.
- **LOCAL-DOCKER-REDIS-ABSENT**: Local shell lacks `docker` and `redis-server`/`redis-cli` binaries; Docker `HEALTHCHECK` image build and `deploy-backend.sh` against real Docker/VPS were verified via syntax check + PATH-shimmed local sandbox simulation rather than live container runtime, and Redis reconnect recovery ran against an in-process localhost TCP RESP stub server (`redis.service.spec.ts`).
- **PG-PENDING-INVENTORY-MIGRATIONS**: Local PG `task_management_dev` shows `90/92` migrations applied (`20270201000000_inventory_core_engine` and `20270202000000_task_materials` from uncommitted Master Prompts 02/03 intentionally not applied by Part 1).

## Master Prompt 03 Connected Operations (2026-12-17)

- **P3-ASSETS-BLOCKED**: assets, serialized custody, tool lending need serial tracking (Prompt 02 gap).
- **P3-SCOPE-OPEN**: records/asset links, recipes, project plans, budgets, maintenance, procurement, Model C, employee return requests, discrepancy exceptions, `material.*` events, web UI not built.
- **P3-TASK-HOOKS**: task cancel/reopen/reassign do not touch material requests; custody must be reconciled manually.
- **P3-STOREKEEPER-SCOPE**: users with `inventory.materials.issue` see all material requests (not filtered by warehouse access).
- **P3-LOCAL-PG**: local dev PostgreSQL was found stopped between sessions; restart with `~/.atmp-postgres/start.sh`.

## Master Prompt 02 Inventory Core Engine (2026-12-17)

- **INV-P2-UI-MISSING**: no web screens for stock yet (APIs only).
- **INV-P2-SCOPE-OPEN**: batches/expiry/FEFO, serials, FIFO, quality inspection documents, stock counts, assembly, bulk opening import, evidence attachments, approval gating, inventory periods, realtime events and exports not implemented.
- **INV-P2-PERF-UNMEASURED**: no performance/benchmark run (section 54).
- **INV-P2-REVOKE-MIDTX-UNTESTED**: permission revocation during an in-flight posting relies on `lockActorAuthority` + re-check; not deterministically tested.
- **INV-P2-HIERARCHY-TESTDB**: `task_management_hierarchy_test` was behind on migrations (had to `migrate deploy`); it also lists migration `20270118000000_notification_command_center` that is not in this branch.
- **INV-P2-RAW-NOW-ELSEWHERE**: other modules still use raw `now()`/`NOW()` into UTC timestamp columns (e.g. `resource_number_sequences.updated_at`); harmless only while the DB session time zone is UTC.

## Groq integration Part 04 (2026-12-16)

- **GROQ-P4-LIVE-BLOCKED**: No `GROQ_API_KEY` or live OpenRouter credential is configured in this environment; all provider calls, timings, and failure modes ran against local HTTP protocol stand-ins (`127.0.0.1`), not `api.groq.com`.
- **GROQ-P4-WEB-BUILD-AND-BROWSER (`PHX-037`)**: Web `npm test` (`352/352`) and `src/`/`tests/` `tsc` (`0` errors) pass, while local Next.js `npm run build` still exits `1` in its post-compile typecheck step on pre-existing stale `.next-location-qa` / `.next-notif-qa` / `open-next.config.ts` (`PHX-037`); interactive browser click-through of `/super-admin/ai/*` was not run this session.
- **GROQ-P4-PREEXISTING-LINT**: `redact-internals.interceptor.ts` passes `eslint --quiet` with `0` errors; new test specs (`groq-control-center.spec.ts`, `groq-control-center-postgres.e2e-spec.ts`) carry `59` Prettier/`no-explicit-any` style lint findings (`0` runtime errors), and `whatsapp-drafting-postgres` retains its pre-existing `"reports a pending approval as pending"` failure (`35/36`).

## Phoenix phase 07 part 2 of 2 (`PHX-028`, 2026-12-16)

- **P7.1-PART07-2-RETENTION-OPEN**: RESOLVED in Part 7.2 (`PHX-028` VERIFIED_FIXED).
- **P7.2-ESLINT-PRETTIER**: 3 Prettier-only warnings in `location-retention.domain.ts` (no runtime/compiler impact).
- **Still open**: `PHX-033` schema cascade/index overhaul; `PHX-036` device/push evidence blocked; `PHX-037` 8 web TypeScript errors outside `src/`/`tests/`. Phase 02–07 work remains uncommitted.

## Phoenix phase 07 part 1 of 2 (`PHX-011`, `PHX-021`, `PHX-036`, 2026-12-16)

- **P7.1-DEVICE-AND-PUSH-BLOCKED (`PHX-036`)**: Host lacks `ANDROID_HOME`, `kotlinc`, `adb`, Xcode `.xcodeproj`, CocoaPods, and physical Android/iOS hardware, and Android FCM / iOS `APNS` push blockers remain `OPEN`/`BLOCKED`. Mobile background stop guards, disclosure/consent revocation, and offline replay were verified only in mocked-bridge Jest tests + PG16 server E2E, never on physical hardware; `PHX-036` remains `PARTIALLY_FIXED`.
- **P7.1-PART07-2-RETENTION-OPEN (`PHX-028` Facet 2)**: `LocationRetentionService.sweep()` (`location-retention.service.ts:69`) remains unmodified in Part 7.1 and still skips orphan `location_points`/location records lacking `LocationTrackerState` or `LocationWorkspaceConfig`; `PHX-028` remains `PARTIALLY_FIXED` for Part 7.2.
- **P7.1-MAPS-MAPLOAD-AND-ESLINT-STYLE**: Browser JS `LocationGoogleService.mapConfig()` logs `MAP_LOAD` without hard quota capping per approved Phase 02 policy (`04-ADDITIONAL-SECURITY-FINDINGS.md`); per-plan custom subscription Maps overrides do not exist in Prisma schema. Backend `eslint --quiet` on the 9 touched Location/Channels files reports `405` pre-existing Prettier/explicit-`any` formatting findings (`0` TS/runtime errors). Note `20270125000000_phx011_workspace_map_allowance` and other Phase 04–07 uncommitted migrations are applied on test DB `phoenix_p06_part01_test` (`0` `P2022` errors) but still undeployed to production.

## Phoenix phase 06 part 4 of 4 (`PHX-005` & `PHX-027`, 2026-12-16)

- **P6.4-PRE-EXISTING-TENANT-ISO-ANALYTICS (`PHX-003`/`PHX-004` in `phoenix-tenant-isolation-postgres`)**: `phoenix-tenant-isolation-postgres.e2e-spec.ts` passes both `PHX-005` employee document security/storage cases (`25/27` overall PASS) and shows `2` pre-existing failures on `PHX-003`/`PHX-004` (`departmentAnalytics.totalTasks` returning `5`/`4` vs expected `3`/`1`). Untouched in Phase 06 Part 4.
- **P6.4-LEGACY-ESLINT-STYLE**: Pre-existing large HRMS service files carry formatting/style ESLint debt (`prettier/prettier`, `@typescript-eslint/no-explicit-any`). TypeScript compilation (`nest build`, `exit 0`) and runtime/PG16 tests are completely clean.
- **P6.4-PHASE-07-AND-SCHEMA-BOUNDARY (`PHX-033`, `PHX-028` Facet 2, `PHX-037`)**: Runtime offboarding/archival preservation of payroll, payslips, expenses, and audits is verified, while schema-level `onDelete: Cascade` & `787` FK index migrations (`PHX-033`), `LocationRetentionService` orphan cleanup (`PHX-028` Facet 2), and local Next 16 build dependencies (`PHX-037`) remain open in their respective phases.

## Phoenix phase 06 part 3 of 4 (`PHX-026`, 2026-12-16)

- **P6.3-UNRELATED-LOCATION-SCHEMA-COLUMN (`PHX-028` / `LocationPlatformConfig`)**: `attendance-hrms-security-postgres.e2e-spec.ts` passes all `21/21` security test cases cleanly, with `afterAll`'s global `badQueries` listener flagging pre-existing uncommitted `LocationPlatformConfig.google_places_workspace_weekly_limit` (`P2022` column absent in migration state `88`). Untouched in Part 6.3 (`out of scope`).
- **P6.3-DEFERRED-PARTS (`PHX-005`, `PHX-027`, `PHX-033`, `PHX-037`)**: Part 6.4 (`PHX-005`/`PHX-027`: Recruitment, Offboarding, Employee Documents & Public Careers), `PHX-028` Facet 2 (`LocationRetentionService`), `PHX-033` cascade retention, and `PHX-037` Web build deps (`0` errors in `src/` & `tests/`, `8` pre-existing external errors) remain separate.

## Phoenix phase 06 part 2 of 4 (`PHX-025`, 2026-12-16)

- **P6.2-FOUNDER-DECISION-FD02-OPEN**: Single-owner / single-seat SMB payroll correction approval (`FD-02`) has no approved exception; code enforces strict fail-closed dual-person separation of duties (`!auth.isOwner` / `ws?.ownerId !== actorId` removed). Single-user workspaces must configure a second authorized checker unless the Founder explicitly approves a dedicated, audited exception policy.
- **P6.2-IDENTITY-MODEL-BOUNDARY**: Person identity for maker-checker separation maps to authenticated `User.id`. Detecting one physical individual operating two unlinked phone numbers / separate `User` accounts is outside the repository's existing identity model.
- **P6.2-DEFERRED-HRMS-PARTS (`PHX-026`, `PHX-005`, `PHX-027`, `PHX-033`)**: Expenses, Loans, Benefits & Performance linked approval repairs (`PHX-026`) remain open for Part 6.3; Recruitment, Offboarding & Public Careers (`PHX-005`/`PHX-027`) remain open for Part 6.4; full `onDelete: Cascade` financial retention overhaul remains under `PHX-033`; local Web Next 16 build remains blocked by pre-existing `PHX-037` (`0` errors in `src/` & `tests/`).

## Groq integration Part 03 (2026-12-16)

- **GROQ-P3-LIVE-BLOCKED**: no Groq key; structured, tool and vision behaviour verified only against protocol stand-ins.
- **GROQ-P3-NO-UI**: `assistant.ask`, proof summaries and receipt drafts have backend endpoints only (no web/mobile screens).
- **GROQ-P3-WHATSAPP-ASK-NOT-WIRED**: WhatsApp free-text questions are not routed to `assistant.ask` (deterministic list routes still answer task questions).
- **GROQ-P3-TEXT-EXTRACTION-DEFAULT**: existing features still allow prompt-only JSON extraction (`allowTextExtraction` default true) to avoid regressions.
- **GROQ-P3-NO-PDF**: no document/PDF page rendering; receipts must be photos.

## Phoenix phase 06 part 1 of 4 (`PHX-024`, 2026-12-16)

- **P6.1-PREFLIGHT-AND-MIGRATION-PENDING-DEPLOY**: `PHX-024` is `VERIFIED_FIXED` locally (`2401b66+M`), uncommitted and not deployed. Production deployment requires running the read-only duplicate preflight query (`docs/project-phoenix/phase-06/part-01/04-HISTORICAL-PAYSLIP-AND-MIGRATION-SAFETY.md`) and applying `20270129000000_phx024_payslip_issuance_identity` via `prisma migrate deploy` (backup first via `deploy-backend.sh`).
- **P6.1-DEFERRED-HRMS-PARTS (`PHX-025`, `PHX-026`, `PHX-027`, `PHX-033`)**: Maker-checker SoD for `decideRetroAdjustment`, `reverseRetroAdjustment`, and `reverseRun` (`PHX-025`) remains open for Part 6.2; Expenses/Benefits/Performance linked approvals (`PHX-026`) remain open for Part 6.3; Recruitment/Offboarding/Public Careers (`PHX-027`) remain open for Part 6.4; full `onDelete: Cascade` financial retention overhaul remains under `PHX-033`.
- **P6.1-WEB-NEXT16-LOCAL-BUILD (`PHX-037`)**: Web `npm test` (`74/74`, `340/340`) and `src/`/`tests/` `tsc --noEmit` (`0` errors) pass, while local full Next 16 `next build` remains blocked by pre-existing `PHX-037` (local `node_modules` Next `14.2.35` vs `^16.5.1` + missing `@opennextjs/cloudflare` + stale `.next-*` dirs).
- **P6.1-LEGACY-ESLINT-DEBT**: New `payroll-payslip-identity.ts` passes `eslint --quiet` with `0` errors; modified legacy HRMS services and new test specs carry pre-existing repo-wide Prettier/`no-explicit-any` style findings (zero runtime/TS errors; `nest build` clean).

## Groq integration Part 02 (2026-12-16)

- **GROQ-P2-LIVE-BLOCKED**: no Groq key, no physical Android/iOS device, no live WhatsApp: speech results come from local stand-ins with generated silent WAV only.
- **GROQ-P2-WHATSAPP-VOICE-REPLY-BLOCKED**: needs an owner-approved WAV→OGG/Opus converter and media upload via IntellixAPI.
- **GROQ-P2-PART01-KIND-CHECK (fixed)**: Part 01's Groq sync would have failed on a real model list (TTS/guard models violated `ai_models_kind_check`); migration `20270128000000` widens it. Deploy both migrations together.
- **GROQ-P2-BACKGROUND-IN-PROCESS**: long voice-comment transcriptions run in-process; a restart leaves them `PROCESSING` until the author retries (allowed after 15 min). No durable job queue was added.
- **GROQ-P2-ACCURACY**: Assamese and Bengali accuracy not benchmarked; Groq publishes no Whisper language list.
- **GROQ-P2-MOBILE-FALLBACK-LANGS**: mobile `features/ai/voice/voiceCapabilities` fallback list still lacks Bengali (the server list now includes it).

## Groq integration Part 01 (2026-12-16)

- **GROQ-P1-LIVE-BLOCKED**: no Groq key on this machine; all Groq results are from a local stand-in. Live chat and `/models` against api.groq.com are unverified.
- **GROQ-P1-PRICES**: Groq models start with UNKNOWN price and cannot run on platform credits until an admin enters a cited price per model (owner decision on prices needed).
- **GROQ-P1-BYOK-BUDGET**: workspace-key (BYOK) requests on unknown-price models record cost `UNKNOWN` and add 0 USD to that workspace's monthly budget; request and token quotas still apply.
- **GROQ-P1-BREAKER-LOCAL**: the provider circuit breaker stays process-local (as before); several backend instances keep separate state.
- **AI-SETTINGS-PARTIAL-RESET (fixed, needs owner awareness)**: before this change a partial `PUT /platform/ai/settings` (and workspace/control-center settings) reset unsent fields to defaults. If an admin saved partial settings in production, live config may already differ from what was intended; review live AI settings after deploy.
- **Schema drift (pre-existing, not AI)**: `prisma migrate diff` shows drift in `time_entries`, `workspace_location_settings`, `workspace_locations`, `workspace_memberships` and `workspaces` indexes/defaults, unrelated to this work.

## Phoenix phase 05 part 4 of 4 (2026-12-16)

- **P5.4-MOBILE-TOOLCHAIN-AND-HARDWARE-BLOCKED (`PHX-036`)**: Host lacks `ANDROID_HOME` / Android SDK, `kotlinc`, `adb`, CocoaPods (`pod`), full Xcode IDE (`CommandLineTools` only, `ios/*.xcodeproj` ungenerated), and attached Android/iOS hardware. Android QR ML Kit/CameraX & FCM remain `PROPOSED`, iOS `'APNS'` push registration mismatch (`APNS_DIRECT_NOT_SUPPORTED`) and continuous background location remain outside Part 5.4; accordingly native binary builds and physical hardware QA are recorded `BLOCKED`.
- **P5.4-PART5.3-DB-VERSION-NOTE**: Running `attendance-decimal-part03-postgres.e2e-spec.ts` on `phoenix_p03_test` (`85` migrations) passes `7/7` (`35.91s`), and `attendance-hrms-security-postgres.e2e-spec.ts` passes `21/21` (`27.92s`), while `task_management_phx05_test` stays at `84` migrations (missing `20270126000000_phx022_client_approval_cycle`, plus `86th` `20270127000000_groq_provider_foundation` added later).
- **P5.4-WEB-NEXT-BUILD-EXTERNAL (`PHX-037`)**: Web `npm test` (`73/73`, `332/332`) and Playwright Chromium `BROWSER-01..10` (`10/10` on Next dev server `:3331`) pass, and `./node_modules/.bin/tsc --noEmit` reports `0` errors in `src/` & `tests/`, while exiting `1` on `8` pre-existing external errors in `open-next.config.ts` and stale `.next-location-qa` / `.next-notif-qa` / `private/tmp/claude-501` type dirs (`PHX-037`).
- **P5.4-MOBILE-TEST-WARNINGS**: Targeted `eslint --quiet` passes with `0` errors across all `17` modified/created files (`phx036-qr-and-permissions.test.tsx` has `16` non-blocking `@typescript-eslint/explicit-function-return-type` warnings, plus React `act(...)` test warnings in async mount effect tests); `12` env-gated mobile E2E/device suites (`72` tests) remain skipped cleanly inside `npx jest --runInBand`.

## Phoenix phase 05 part 3 of 4 (2026-12-16)

- **P5.3-SNAPSHOT-SCALE-2DP**: `HrmsAttendancePeriodSnapshot`, `HrmsPayrollInput`, and `HrmsPayrollRunItem` stay `@db.Decimal(6,2)` (`ROUND_HALF_UP`) to preserve locked period `rowHash` stability and historical finalized payroll values. Pairs of `0.125` accumulate cleanly at full Decimal to `0.25` prior to persistence, whereas an unpaired single `0.125` hourly leave rounds to `0.13` at the period boundary unless product approves widening snapshot/payroll input columns to `(8,4)` with `rowHash` v2 (`docs/project-phoenix/phase-05/part-03/01-PRECISION-INVENTORY.md#L98-L104`).
- **P5.3-PHX028-RETENTION-FACET-OPEN**: `PHX-028` Facet 2 (`LocationRetentionService:69` orphan `LocationPoint` purge) was strictly excluded from Part 5.3 and remains open for its dedicated location-retention phase.
- **P5.3-HISTORICAL-AUDIT-LIST-ABSENT**: `ATTENDANCE_MODULE_AUDIT.md` is absent in repository git history; `6` specifically named columns and `45` sibling Float columns in `20270124000000_phx028_decimal_attendance_leave_snapshots` are reconciled, while the `10` unnamed columns out of the historical `16`-column count cannot be reconstructed verbatim (`01-PRECISION-INVENTORY.md#L11-L19`).
- **P5.3-LOW-RAM-HEAVY-E2E**: Running 3 heavyweight Nest E2E modules (`attendance-hrms-security-postgres`, `hrms-attendance-deep-integration`, `hrms-attendance-v2-deep-integration`) inside one Jest PID with `3584 MB` heap hit V8 OOM `exit 134`; running each E2E file in its own sequential OS process with `NODE_OPTIONS="--max-old-space-size=4096"` avoids `ts-jest` AST buildup and passes `30/30`.
- **P5.3-LEGACY-LINT-PREEXISTING**: Running ESLint across the 22 edited/created backend files stops on `6269` pre-existing repo-wide Prettier/`no-explicit-any` errors in touched legacy files (`0` functional/type errors in new `attendance-precision-reconciliation.ts`).

## Phoenix phase 05 part 2 of 4 (2026-12-15)

- **P5.2-TEST-DB-MIGRATION-DRIFT**: `npx prisma migrate status` against `task_management_phx05_test` shows `20270126000000_phx022_client_approval_cycle` unapplied (`84/85` applied); consequently legacy HTTP E2E suites touching task/approval/client tables (`attendance-hrms-security-postgres`, `phoenix-tenant-isolation-postgres`, `task-lifecycle-approvals-postgres`, `phoenix-scope-postgres`) failed setup (`beforeAll` / `fx` undefined / `badQueries`) until `prisma migrate deploy` applies `20270126000000` on disposable test DBs. Part 5.2 unit (`152/152`), Part 5.2 PG16 (`13/13`), Part 5.1 PG16 (`15/15`), and Phase 03 PG16 (`22/22`) suites all passed on `task_management_phx05_test`.
- **P5.2-CLIENT-UI-BROWSER-QA**: Web (`UnifiedApprovalCenterPanel.tsx`, `TaskDetailDrawer.tsx`) and Mobile (`schemas.ts`, `TimeTrackingSection.tsx`) minimal fixes passed automated unit/type/lint checks; live interactive browser & native device walkthroughs were not executed.
- **P5.2-DEFERRED-SCOPE**: `PHX-028` Float-to-Decimal migration (note: uncommitted partial Part 03 drafts exist on the branch from parallel/prior work — untouched in Part 5.2), `PHX-035` CSV export hardening, and `PHX-036` mobile offline `clientEventId` sync remain deferred to Parts 5.3 & 5.4.

## Integrations & Administration premium UI (2026-12-15)

- **UI-PREMIUM-STALE-NEXT-TYPES**: `web-frontend/tsconfig.json` includes `.next-location-qa` and `.next-notif-qa` type dirs from old QA builds that reference the removed `(public)/page`; `next build` type checking fails on them before reaching the PHX-037 `@opennextjs/cloudflare` error. Delete those dirs or drop them from `include`.
- **UI-PREMIUM-OPENAPI-REWRITE**: `contracts/api/openapi.json` was rewritten by a local backend boot during the browser check and differs from HEAD; review before committing.

## Phoenix phase 05 part 1 of 4 (2026-12-15)

- **P5.1-LOW-RAM-HOST-TESTS**: On this 8 GB RAM host, Jest E2E `ts-jest` compilation peaks near 2.55 GB; run E2E suites sequentially (`--runInBand`, `NODE_OPTIONS="--max-old-space-size=3584"`), use `tsc -p tsconfig.build.json --noEmit` (`3072 MB`) for backend build checking, and note `CT-06` serializes two independent `AttendanceService` + `PrismaClient` instances in-process rather than two separate OS processes.
- **P5.1-LEGACY-LINT-PREEXISTING**: The 8 modified legacy HR/HRMS files carry pre-existing Prettier/no-explicit-any lint violations and 8 pre-existing unused-import/arg errors outside Part 5.1 hunks; the 3 new Part 5.1 test specs also leave 3 unused test identifiers (`empAAdmin`, `dayShiftId`, `ConflictException`).
- **P5.1-DEFERRED-PARTS**: Adjustment/missing-punch UX redesign (`Part 5.2`), Float-to-Decimal payroll migration (`Part 5.3`, `PHX-028`), CSV formula/export hardening (`PHX-035`), and mobile offline `clientEventId` contract (`PHX-036`, `Part 5.4`) remain intentionally outside Part 5.1.
- **P5.1-PHASE04-MIGRATION-DRIFT**: Running `phoenix-scope-postgres.e2e-spec.ts` against `task_management_phx05_test` (`84` committed migrations) fails `PHX-001` & `PHX-006` with `ClientApproval.findMany: P2022` because uncommitted Phase 04 migration `20270126000000_phx022_client_approval_cycle` in the working tree is not applied on `task_management_phx05_test` (`PHX-009` and `PHX-003/004/007/008` pass).

## Phoenix phase 04 (2026-12-15)

- **P4-C12-SIGNOFF-ACROSS-REOPEN**: after a reopen, a client's approval of the earlier delivery counts again once any other client answers about the reopened work. `client_approvals` has no completion cycle. FD-P4-1.
- **P4-RECURRENCE-AFTER-COMMIT**: a new task's repeat rule and reminders are still written after its commit with errors swallowed (do not gate work).
- **P4-LINT-STYLE**: `tasks.service.ts`, `task-completion-engine.service.ts`, `checklists.service.ts` carry ~1,750 formatter/`any` lint problems; phase 04 lines follow the same style.

## Phoenix phase 03 (2026-12-15)

- **P3-ENV-PRISMA-DOTENV**: on a developer machine the generated Prisma client loads `backend/.env` when imported, wherever the process starts, so `NODE_ENV` and other values come from that file even if the shell set none. Deployed images exclude `.env` and set `NODE_ENV=production`, so production is not affected.
- **P3-MOBILE-GOOGLE-NONCE**: `@react-native-google-signin/google-signin` 13.3.1 cannot send a nonce, and `coordinator.ts` sends no `challengeToken`; the server refuses native Google sign-in (fail closed). Needs an approved SDK.
- **P3-THROTTLE-PER-CONTAINER**: request limits are kept in process memory; correct for the single API container, per container if scaled out.
- **P3-NO-REAL-REDIS**: cross-instance tests use a shared Redis double and two service objects in one process; no Redis server or Docker on this Mac.

## Dashboard SaaS visual upgrade (2026-12-15, `e701af6` / `c9edb72`)

- **DASH-UI-SAAS-QA**: Visual spot-check in a live browser (`http://localhost:3000/dashboard` or post-push `dash.intellix.bot`) across Light/Dark themes and desktop/tablet/mobile breakpoints remains pending because host Chrome had no active `DevToolsActivePort`. Automated `tsc --noEmit` (`0` errors in `src/`/`tests/`), `npm test` (`330/330`), and `next build` webpack compile succeeded cleanly.

## Dashboard redesign (2026-12-14, `091cdaf` / `d1ede6c`)

- **DASH-LIVE-BROWSER-QA**: Live multi-role browser visual QA on `/dashboard` (Light/Dark desktop + 390px mobile + `Guest`) was skipped per owner confirmation because standard Chrome on host (`PID 488`) lacked `/Users/.../Google/Chrome/DevToolsActivePort` and local DB had `0` active `GUEST` memberships. All logic, token AA usage, cache isolation, and route-gating assertions pass automated verification (`330/330` unit tests, `0` TypeScript errors in `src/` & `tests/`); post-deploy visual spot-check on `dash.intellix.bot` (Next 16 CI build) remains recommended.

## Project Phoenix Phase 01 Consolidated Verification State (`2026-12-14`, `47d2774+M`)

Full canonical tracker: [`docs/project-phoenix/phase-01/findings-registry.json`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-01/findings-registry.json) (`43` items: `23` `VERIFIED_FIXED` locally, `3` `PARTIALLY_FIXED`, `13` `NOT_FIXED`, `3` `SOURCE_ONLY_VERIFIED`, `1` `BLOCKED`).

- **Active Unresolved P0 Blockers (Reproduced Live on `47d2774+M` + PG16)**:
  - **`PHX-024`**: Second/off-cycle/post-reversal monthly payroll run throws `P2002` on `HrmsPayslip.payslipNumber` (`hrms-payroll-runs.service.ts:2037-2038`).
  - **`PHX-025`**: `decideRetroAdjustment`, `reverseRetroAdjustment`, and `reverseRun` allow `HRMS_PAYROLL_PREPARE` & creator self-approval without independent checker SoD (`2421-2705`).
  - **`PHX-026` (`AUD-03`/`05`/`06`)**: Expenses, loans, and performance swallow `approvalEngine.submit` failures (`catch {}`), bypass `PENDING` `ApprovalRequest`, and `reconcileLoanApproval` races concurrently outside `$transaction` (`hrms-expenses-benefits.service.ts:348-448, 606-738`; `hrms-performance.service.ts:646-689`).
- **Active Unresolved P1/P2 Blockers & Newly Surfaced (`PHX-N01`–`N04`)**:
  - `PHX-027` (`decideRequisition`/`decideExit` SoD/state & Public Careers suspended workspaces), `PHX-028` (`LocationRetentionService:69` orphan `LocationPoint` skip), `PHX-029` (WhatsApp `slice(-10)`/`slice(-8)` opt-out collision + 3 split controllers), `PHX-030` (`net-guard.ts` DNS TOCTOU + `/mcp` open CORS fallback), `PHX-031` (`AutomationRuntimeService` runs disabled modules + AI float math), `PHX-032` (`RedisService:28-33` 3-retry quit), `PHX-033` (`503` `onDelete: Cascade` & `224/640` `@relation` FKs lacking leading index), `PHX-034` (`Dockerfile:62` `/live`, no rollback, single-VPS `29` `setInterval` timers, CI gaps), `PHX-036` (Android FCM/MLKit `PROPOSED`, iOS `'APNS'` rejected & no `Podfile`, `0` device builds), `PHX-037` (Web Next `14.2.35` vs `^16.5.1` + `@opennextjs/cloudflare` missing + `TaskDetailDrawer` `6` `alert()` + dead `api-client.ts`), `PHX-038` (`4` Mobile ESLint errors, `12` skipped env-gated suites, non-RFC-7807 errors, false Slack text), `PHX-N01` (`49` M + `4` untracked uncommitted remediation files), `PHX-N02` (`tasks.service.ts:1197-1259` post-commit checklists/deps/recurrence), `PHX-N03` (`11` Web sub-routes missing `route-access.ts` prefix + `30` raw `fetch()` calls), `PHX-N04` (OTP docs `STATUS: BLOCKED` + internal enum bypass).

## 118. Mobile Native Platform Readiness & Build Limits (`2026-12-14`, `DEC-369`)

## Targeted project audit (2026-12-14): AUD-01–10

Report: `docs/audits/PROJECT_ISSUE_AUDIT_2026_12_14.md`. Open source findings: AUD-01 duplicate-task destination list lacks workspace/project validation (HIGH); AUD-02 duplicate-task creation/assignment approval bypass (HIGH); AUD-03 linked HRMS financial workflow bypass (HIGH, reconfirmed); AUD-04 global throttle defaults to 60 milliseconds (HIGH); AUD-05 conflicting financial decisions lack atomic pending-state claim (HIGH); AUD-06 workflow submission errors silently swallowed (MEDIUM); AUD-07 Redis stops reconnecting after three retries in production too (MEDIUM, reconfirmed); AUD-08 task commit precedes mandatory creation hold/submission (MEDIUM, reconfirmed); AUD-09 checked-in CI lacks database E2E/frontend gates (MEDIUM); AUD-10 foundational phase/client descriptions and required error format disagree with implementation (LOW).

Environment: installed web Next 14.2.35 / React 18.3.1 disagree with declared Next 16 / React 19; web typecheck fails at `next typegen`. Full backend typecheck not completed. Broad backend test attempt encountered local SMTP listener EPERM; do not label that a product SMTP failure. No live exploit/database race was performed.

- **MOB-HOST-NATIVE-TOOLCHAIN**: Host environment lacks `kotlinc`, `pod` (CocoaPods), `~/Library/Android/sdk` (Android SDK), and generated `ios/*.xcodeproj` (prebuild pending); consequently Android Kotlin/Gradle APK compilation, iOS Xcode archive builds, and physical-device verification (live Camera2 selfie shutter, hardware GPS/mock toggles, foreground background-location notification, live speech recognizer, QuickLook/FileProvider viewer, APNs delivery, OS URL scheme dispatch) could not run on this machine (iOS Swift files passed `swiftc -parse`).
- **MOB-PROPOSED-QR-ANDROID**: Android embedded QR camera decoding (`AtmpQrScannerModule`) fails closed with `MISSING_PROPOSED_SDK` pending owner approval to add `com.google.mlkit:barcode-scanning` and `androidx.camera:camera-*` (iOS `AtmpQrScanner` works natively via built-in `AVFoundation`).
- **MOB-PROPOSED-PUSH-FCM**: Firebase Cloud Messaging (`@react-native-firebase/app`, `@react-native-firebase/messaging`, `@react-native-firebase/installations`, `google-services.json`, `GoogleService-Info.plist`) remains `PROPOSED`; OS notification permissions and iOS APNs hooks are ready, while live notifications continue via WebSocket & In-App Inbox.

## 117. Personal Workspace, Analytics, Team Access & Public Project Parity (`2026-12-14`, `DEC-368`)

- **TRACK-A-BACKEND-TSC-HOST-RAM**: Standalone backend `tsc --noEmit` (both `tsconfig.json` and `tsconfig.build.json` at 2048–2560 MB heap caps) hit V8 OOM on this 8 GB host (concurrent `/Users/muzammil/Documents/tms-release/backend/` `tsc` process also resident); run full backend `tsc` on a >=12 GB CI runner and re-export OpenAPI (`npm run openapi:export` + mobile `npm run generate:api`) for `/billing/personal`, `/team-access/roles|preview`, and `/projects/:projectId/membership-request`.

## 116. My Workplace Employee Self-Service Experience (`2026-12-14`, `DEC-367`)

- **MY-WORKPLACE-ROLE-DEFAULTS** (`PRODUCT DECISION PENDING`): `MEMBER` and `PROJECT_MANAGER` system role templates were deliberately kept unmodified; Owner approval is required before automatically enabling default `workplace.*`/`hrms.*` self-service permissions on system roles (custom roles, member permission overrides, and workspace config toggles work immediately).
- **MY-WORKPLACE-OPENAPI** (`RESOLVED` 2026-12-14, fix/bugs-and-misc-improvements): `npm run openapi:export` regenerated `contracts/api/openapi.json` (corrected two notification-webhook channel parameter declarations) and `npm run generate:api` regenerated `mobile-frontend/src/api/generated/openapi.ts`; API drift check passes.
- **MY-WORKPLACE-LIVE-QA**: Signed-in end-to-end walkthrough across Web and physical Mobile devices remains pending (`REL-BLK-001` / running full-stack QA session). Notice also pre-existing `tests/unit/more-hub/more-hub-model.test.ts:300` tab-title regex mismatch in untouched `TenantNavigator` tabs.

## 115. Enterprise Mobile Authorization, Deep Linking, Offline Isolation & Navigation (`2026-12-13`, `DEC-366`)

- **MOB-DEVICE-WALKTHROUGH**: End-to-end physical iOS/Android interactive verification against live role accounts remains unexecuted (`REL-BLK-001` native project setup); all mobile capability, Directory, deep-link, contextual UI, workspace-switch, offline replay, and verification rules are covered by ESLint (`--quiet`), `tsc --noEmit`, `sync-permissions.js --check` (`306` keys), and Jest (`85/85` suites, `1342/1342` tests).
- **MOB-GIT-NM-INDEX**: Unlinked broken tracked `mobile-frontend/node_modules` symlink (`mode 120000`) and restored 1,068 packages via `npm ci --prefer-offline --no-audit --no-fund --ignore-scripts`; `git rm --cached mobile-frontend/node_modules` should be included when staging commits so Git does not stage the deleted symlink as a repo removal.

## 114. Enterprise Web Authorization & Navigation Hardening (`2026-12-13`, `DEC-365`)

- **WEB-AUTHZ-WALKTHROUGH**: Signed-in end-to-end browser verification across Owner, Manager, HR, plain Employee, Guest, and External Client roles has not yet been executed against a running Next.js + NestJS stack in this session; route/navigation/command-palette/fail-closed/dashboard assertions are covered by TypeScript typechecking and automated unit tests.

## 113. Task Management Security Hardening (`2026-12-13`, `DEC-364`)

- **TASK-SEC-MOB-NM**: `RESOLVED` (local symlink loop unlinked and `npm ci --prefer-offline --no-audit --no-fund --ignore-scripts` restored; see `§115 MOB-GIT-NM-INDEX` regarding tracked `mode 120000` index entry).
- **TASK-SEC-PROJ-FILE-TEST**: `ProjectCollaborationService.downloadFile` `taskAttachment` visibility gate (`assertTaskReadable(..., ATTACHMENT_READ)`) is verified by `tsc` compilation and shares the tested `assertTaskReadable` helper, but was not directly exercised in an HTTP test.
## 113. Attendance & HRMS security (`2026-12-13`, `DEC-366`)

- Direct HRMS decisions on expenses, loans, requisitions, exits, appraisals, profile corrections, transfers and payroll runs do not ask a linked approval workflow first.
- `prisma/migrations` holds `20270118000000_notification_command_center` and `20270119000000_notification_command_center`, which add the same column. `prisma migrate deploy` fails on a new database. Resolve before the next backend deploy.
- `mobile-frontend/node_modules` was committed as a symlink to itself (`8fd1055`), which breaks the folder on checkout. Removed on this branch.

## 112. Enterprise Tenant Security & IAM Standardization (`2026-12-13`, `DEC-363`)

- **SEC-TEST-DB-01**: An external rebase introduced duplicate notification command center migrations (`20270118000000_notification_command_center` and `20270119000000_notification_command_center`) with identical DDL (`whatsapp_sender_mode` etc.). On local `task_management_hierarchy_test`, `20270119000000_notification_command_center` had to be marked `--applied` before deploying `20270119000000_whatsapp_inbound_events`; fresh DBs or `task_management_test` may hit `P3018` (`42701`) / `P2022` until the duplicate migration is reconciled outside this task.
- **SEC-E2E-DEC337**: `backend/test/e2e/module-switch-rbac-security-postgres.e2e-spec.ts:202` still asserts `200` for `MEMBER` on `GET /hrms/me/portal`, predating `DEC-337` which removed `hrms.view` and all `hrms.*` keys from `MEMBER`.
- **SEC-TSC-FULL**: Post-final-edit standalone `tsc --noEmit` (2.5 GB cap) and `tsc -p tsconfig.build.json --noEmit` (2 GB cap) timed out at 180s / 90s under host RAM limits (8 GB Mac); compilation of all hardened services and test suites was verified via `ts-jest` (`isolatedModules: true`). Full `tsc` should be executed on a higher-memory build runner prior to merge/deploy.
## 112. WhatsApp assistant phase 4 (`2026-12-13`, `DEC-365`)

- **WA-3**, **WA-4**, **WA-9**: `RESOLVED` (retention; own worker pool).
- **WA-10**: retention removes nothing while the platform is in REPORT mode.
- **WA-11**: `RESOLVED` for web; the mobile app has no settings page.
- **WA-6**, cause found: `WhatsAppCloudService.providedParamCount` counts the values of the notification template (2), but `sendWorkspaceInvitation` sends 4, so a 3 or 4 variable template cannot be mapped to invitations. Live bug.
- **WA-12**: the price of service messages is not verified; without a rate it is shown as unknown.
- **WA-13**: no separate spending cap in money for the assistant; it shares the notification wallet controls.

## 111. Webhook URL key and permanent backend address (`2026-12-13`)

- **WA-KEY-01**: the webhook URL key is an owner-supplied value (owner decision 2026-12-13). Register the keyed address in IntellixAPI; the un-keyed address keeps working until then.
- **OPS-URL-01**: the Vercel project variables were not checked for the retired tunnel address. The server's `backend.env` was checked 2026-12-13 and is clean.
- **WA-KEY-02** (`SECURITY`): the live server accepts unsigned webhooks (`INTELLIX_WEBHOOK_ALLOW_UNSIGNED=true`). Turn it off once the keyed URL works.

## 110. WhatsApp AI Tasks & Ideas Phase 1 (`2026-12-13`, `DEC-362`)

- **WA-P1-01**: IntellixAPI Postman collection JSON has not been exported/supplied yet; live vendor support for free-form text, interactive buttons/lists, media download, and the `INTELLIX_API_KEY` auth scheme remain `UNVERIFIED` (`WHATSAPP_ASSISTANT_*` flags stay `false`).
- **WA-P1-02**: `WhatsAppInboundService.fetchMedia(mediaId)` does not exist in source yet (despite being referenced in the earlier integration guide); must be implemented and SSRF-hardened in Phase 2 after Postman contract verification.
- **WA-P1-03**: Workspace inbound webhook (`/integrations/webhooks/whatsapp/:id` -> `WhatsAppCloudService.receiveWebhook`) still handles status receipts and STOP/START consent only and does not yet persist messages into `whatsapp_inbound_events` (Phase 2 scope).

## 101. Member lifecycle upgrade (`2026-12-11`, `DEC-350`)
## 111. WhatsApp assistant phase 3 (`2026-12-13`, `DEC-364`)

- **WA-7**: model quality on real messages is not measured; tests script the model's answers.
- **WA-8**: if the server stops between saving a task and starting its approval, the task exists without the approval. Same for every client, from before this work.
- **WA-9**: no retention for `whatsapp_assistant_actions` until phase 4.
- **AI-CC-1**: `ai-control-center.e2e-spec.ts` has 2 failing tests from before this work (price ceiling model; the voice list lacks `tasks.ai_comment_transcribe`).

## 110. WhatsApp assistant phase 2 (`2026-12-13`, `DEC-363`)

- **WA-1**: production may accept unsigned webhooks (`INTELLIX_WEBHOOK_ALLOW_UNSIGNED`). They are never acted on, but anyone can add rows to the admin tab. Closed by the keyed URL.
- **WA-2**: the media response and download host of IntellixAPI are not documented; first live voice note decides.
- **WA-3**: no retention for `whatsapp_inbound_events` until phase 4.
- **WA-4**: integration jobs run one at a time per process, so a slow transcription delays other integration jobs.
- **WA-5**: `RedisService` gives up after three reconnects; WhatsApp sessions then fail until the backend restarts.
- **WA-6**: `integrations-hub.e2e-spec.ts` has 4 failing WhatsApp tests on origin `45f87d5`: the invitation template test maps 4 values, the registry now provides 2.

## 109. Premium UI phase 7 (`2026-12-12`, `DEC-360`)

- **PUI-20**: the prompt's timing targets (warm route < 300 ms, skeleton < 100 ms, CLS ≈ 0) were not measured; only bundle sizes were.
- **PUI-21**: older components outside the upgrade still use `text-warning`/`text-success` for small text, which is below AA in light mode; new code should use `text-*-ink`.

## 108. Premium UI phase 6 (`2026-12-12`, `DEC-359`)

- **PUI-17**: the web department detail page keeps its old layout (only loading and lazy parts changed).
- **PUI-18**: no 4-week completion trend on department cards: the API has no trend data.
- **PUI-19**: Departments not walked through signed in after this change.

## 107. Premium UI phase 5 (`2026-12-12`, `DEC-358`)

- **PUI-2**: `RESOLVED` — mobile now says "Awaiting review" (shared token).
- **PUI-15**: Fill with AI in the idea form has not been run against a live AI provider.
- **PUI-16**: the idea drawer keeps its current section order (problem → proposal → impact → discussion → decision not done).

## 106. Premium UI phase 4 (`2026-12-12`, `DEC-357`)

- **PUI-12**: the Projects page parts read state through one `ProjectsHub` object (moved verbatim); further tidy-up into smaller hooks is possible but not needed for behaviour.
- **PUI-13**: `ProjectPeopleTab.tsx` (1,829 lines) is still one file.
- **PUI-14**: Projects pages not walked through signed in after the split.

## 105. Premium UI phase 3 (`2026-12-11`, `DEC-356`)

- **PUI-8**: board columns show the first 50 tasks each with "Showing 50 of N"; there is no per-column "load more" yet.
- **PUI-9**: `TaskDetailDrawer.tsx` is still one 3.6k-line file; its data and heavy parts now load on demand, but the section split and shared `DetailPanel`/`InlineEdit` are not done.
- **PUI-10**: due grouping in the List view groups the current page (50 rows) only.
- **PUI-11**: the Tasks page has not been walked through signed in after this change.

## 104. Premium UI phase 2 (`2026-12-11`, `DEC-355`)

- **PUI-5**: "Filled by AI" is one note for the whole fill with a single Undo, not a marker and undo per field.
- **PUI-6**: the phone form cannot hold department, new tags, custom fields, task type, per-subtask people/dates, yearly repeats, repeat end dates or site/signature/before-after/manager sign-off proof; such drafts go to the review screen (or, in list/project sheets, are listed as "not added here").
- **PUI-7**: the AI composer flow has not been run signed in against a live AI provider (web or device).

## 103. Premium UI phase 1 (`2026-12-11`, `DEC-354`)

- **PUI-1**: `web-frontend` has no ESLint config, so `npm run lint` (`next lint`) only prompts to create one; web code is checked by `tsc` and tests only.
- **PUI-2**: idea review wording differs: web/shared tokens say "Awaiting review" for `PENDING`, mobile `features/ideas/logic.ts reviewMeta` says "In review". Unify in phase 5.
- **PUI-3**: task routes now show page-shaped skeletons instead of the Super-Admin-configured `PageLoader` style while their code loads; other routes still use the configured loader.
- **PUI-4**: `DueLabel` follows the existing `dueState` rule, so a task due earlier today shows as overdue (red), not "today".

## 102. Notification Command Center (`2026-12-11`, `DEC-351`)

- **NOTIF-P0-1..P0-4, P1-1..P1-6, P2-1, P2-2**: `RESOLVED` (uncommitted, not deployed). Evidence in `docs/audits/NOTIFICATION_COMMAND_CENTER_REPORT.md` §3.
- **NOTIF-P2-3**: `PARTIALLY RESOLVED` — guided steps, webhook status, dynamic mapping and test message done; Meta Embedded Signup not built (`NCC-L1`).
- **NCC-X1..X8**: `RESOLVED` (webhook signature/verify-token crash paths, unsafe manual retry, payload bodies in delivery lists, unreturned included allowance, routing-error official fallback, `settledMinor` read).
- **NCC-L2**: quota counters are per channel, not split official vs own (split is in delivery records/analytics).
- **NCC-L3**: per-delivery policy decision is not stored.
- **NCC-L4**: wallet-alert "selected people" only via API.
- **NCC-L5**: Policies/Automation/Templates web views reuse the older settings editor styling.
- **NCC-V1**: not yet checked in a signed-in browser or on a device; no live chargeable send tested.

- **MEM-FLOW-P0-1..P0-4, P1-1, P1-2, P1-4, P1-6, P1-7, P2-1..P2-3**: `RESOLVED` (uncommitted, not deployed). Evidence per item in [`docs/audits/MEMBER_LIFECYCLE_UPGRADE_REPORT.md`](../docs/audits/MEMBER_LIFECYCLE_UPGRADE_REPORT.md) §9.
- **MEM-FLOW-P1-3**: `ALREADY RESOLVED` before this work (`parseAccountLink` in `features/auth/accountFlows/logic.ts`).
- **MEM-FLOW-P1-5**: `NEEDS OWNER DECISION` — member payslips/expenses/policies/helpdesk self-service; DEC-337 says not offered for now. Mobile invitation notifications fixed.
- **MEM-UL-001** (`BLOCKED`): mobile account links accept only `https://app.atmp.io/...`; the production web domain and iOS/Android association files are not configured (native projects pending REL-BLK-001).
- **MEM-RT-001** (`OPEN`): no new real-time work; revocation relies on the existing `permissions.changed` outbox event and `invalidateAndNotify`. Socket room disconnect on revocation not re-verified.
- **MEM-ORCH-001** (`OPEN`, tech debt): lifecycle transitions still live in `InvitationsService`, `AccountProvisioningService`, `WorkspacesService`, `OrganizationsService`; shared helpers enforce seats and cleanup.
- **MEM-INV-001** (`OPEN`, policy): pending invitations sent by an administrator who later leaves stay valid.
- **MEM-WEB-LINT** (`OPEN`, pre-existing): `web-frontend` has no ESLint configuration; `next lint` prompts to create one.
- **TEST-ENV** (pre-existing): `test/e2e/tasks-postgres.e2e-spec.ts` — `creates new accounts from a mobile number only` fails (registration policy expectation, unrelated) and several cases time out at 5 s on this 8 GB machine.

## 100. Notification Systems, Alerts & Wallet & Customer WhatsApp API Audit (`2026-12-11`)

- **NOTIF-WALLET-P0..P2 (`OPEN`, audited)**: 13 confirmed cross-stack bugs & gaps documented with exact `file:line` citations in [`docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md`](../docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md):
  - `P0-1`: Broken/`ERROR` workspace `WHATSAPP_CLOUD`/`SMTP` falling back to Official platform sender skips pre-send wallet holds (`notification-delivery.service.ts:117-132`) and delivers Official messages for `$0` if post-send `reserve()` fails (`356-365`).
  - `P0-2`: `NotificationWebhookService.verifyWhatsAppChallenge` throws unhandled `RangeError` (HTTP 500) when submitted token byte length differs (`notification-webhook.service.ts:40-43`).
  - `P0-3`: `CentralWalletService` spends never evaluate `Wallet.alertMinor` low-balance alerts, and customers cannot set `alertMinor` themselves (`central-wallet.service.ts:429-540`, `commerce.service.ts:453`).
  - `P0-4`: Platform channel disable (`NotificationChannelConfig`) blocks BYO `WHATSAPP_CLOUD`/`SMTP` sends.
  - `P1-1..P1-6` & `P2-1..P2-3`: Missing explicit **Intellix.Bot Official vs Customer Own WhatsApp** routing selector; admin controls split across 4 pages with no unified Alerts & Wallet page; 11 hardcoded `WHATSAPP_MAPPABLE_EVENTS` rejecting HRMS/attendance/alert events; unwired `NOTIFY_ADMIN` & 80% quota warnings; cross-channel `triggerFallback` failing to re-render target templates; missing Mobile admin parity; opaque cost/rate breakdown.

## 99. Complete Member Flow Audit (`2026-12-11`)

- **MEM-FLOW-P0..P2 (`OPEN`, audited)**: 14 confirmed cross-stack issues cataloged with exact `file:line` citations in [`docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md`](../docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md) Part II:
  - `P0-1`: Email-only `PENDING_ACTIVATION` user activation throws unhandled error on phone verification gate in Web `/activate`.
  - `P0-2`: `activationMethod: 'DIRECT'` auto-accepts existing users into external workspaces server-side without consent.
  - `P0-3`: `cleanupWorkspaceOperationalStateTx` does not release `ModuleSeatAssignment` rows, leaking paid modular seats after member removal/leave.
  - `P0-4`: Seat limit bypasses in `acceptInvitation` (reusable/concurrent invites), `DRAFT` promotion (`activateNow` / `resendActivation`), and email-only org duplicate invite check.
  - `P1-1..P1-7` & `P2-1..P2-3`: Tokenless `AccountCenterModal` invitation links; `MEMBER` Leave Workspace lockout on Web & missing UI on Mobile; missing `/activate` & `/invitations/accept` parsing in Mobile `deepLinkParser.ts`; partial field updates on re-invited `REMOVED` members; post-`DEC-337` HRMS self-service & notification routing dead-ends (`RBAC-HRMS-004`); hardcoded 15-module list in Mobile `PersonAdminPanel`; permissive `!activeWorkspace` `hasModuleAccess` fallback; unguarded action buttons in Web `/workspaces`; `MY_WORK` vs `/my-tasks` count mismatch (`UIX-024`); and uncleaned `TaskAssignment`/`TaskWatcher`/`TeamMember`/stale `lastActiveWorkspaceId` on member exit.

## 98. Projects, Approvals & Ideas Redesign (`2026-12-11`, `DEC-347`)

- **IDEA-CONVERT-CARD-BORDER (`RESOLVED`)**: `IdeaConvertScreen` form card previously set `borderColor: tokens.borderDefault` without `borderWidth`, leaving the card border invisible. Added `borderWidth: hairlineWidth`, `tokens.hairline`, `prominent` on `Task title`, `KeyboardAvoidingView` + `automaticallyAdjustKeyboardInsets`, `<Notice>`, and Lucide SVG button icons (`check-circle`, `sparkles`).
- **APPROVAL-DELEGATED-BADGE-DUP (`RESOLVED`)**: When `displayStatus === 'DELEGATED'` or `'ESCALATED'`, both `<StatusTag>` and the secondary state chip rendered the same label twice on `ApprovalRow` and `ApprovalDetailScreen`; deduplicated the secondary chip whenever `displayStatus` already expresses `DELEGATED`/`ESCALATED`.
- **IDEAS-META-STAGE-GUARD (`RESOLVED`)**: Guarded `stageName` in `src/features/ideas/logic.ts` (`(meta?.stages ?? []).find(...)`) against unprimed partial query objects cleanly without altering server responses.
- **REL-BLK-001 (`OPEN`, standing)**: Physical iOS/Android hardware checks (`#9` OS `200%` Dynamic Type, `#20` native device / authenticated live browser walkthrough) remain `NOT CHECKED — native pending REL-BLK-001` until native binaries are initialized.

## 97. Known-issues sweep (2026-12-11, `DEC-346`)

- **AUTO-RT-002 (`RESOLVED`, not deployed)**: `WalletsService.charge` (metering: WhatsApp, report exports, usage rates) now locks every wallet and refuses what active holds reserve (`INSUFFICIENT`); admin debits (`commerce.adjustWallet`) and wallet-recharge refunds use `debit(..., {respectHolds: true})` and fail with `FUNDS_HELD`. `CentralWalletService.commit` still settles its own hold. Test: `backend/test/e2e/wallet-holds-postgres.e2e-spec.ts` (own DB `task_management_walletholds_test`).
- **UIX-026 (`RESOLVED`, not deployed)**: cause — demo data writes open check-ins with no work sessions; the app showed any open record from yesterday/today as "Checked in", while break/check-out accept only a check-in younger than 24 h. Server `deriveAttendanceLiveState` now reports an open check-in older than `OPEN_CHECKIN_MAX_AGE_MS` (24 h) as `MISSING_PUNCH`, and a break on a session-less check-in no longer ends it; mobile `deriveTodayState` trusts the server `liveState`. Tests: `attendance-calculator.spec.ts`, mobile `part9/attendance-leave.test.ts`.
- **UIX-028 (`RESOLVED`, remaining case)**: in dark mode the on-break hero clock and progress used `semanticWarning` (#F0B23C, 1.9:1 on the light hero). New token `warningOnInverse` (4.5:1 / 8.5:1); `tests/unit/design/inverse-surface-contrast.test.ts`. Checked by token contrast + RNTL, not in a live dark preview.
- **UIX-INV-001 (`OPEN`, minor)**: `HeroMetricCard` graphite tone draws warning/danger/success accents with `semantic*` tokens; in dark mode (light hero) icons may fall below 3:1. Use `*OnInverse` tokens when next touched.
- **WEB-KEY-001 (`RESOLVED`)**: `AttendanceAnalyticsWidget` bar/row keys now include the index (labels are shortened MM-DD / two letters and repeat). Not re-checked in a live browser.
- **RBAC-HRMS-002 (`OWNER`)**: script verified on `task_management_dec337_test` (0/0/0). In production run the compiled script: `docker exec intellix-backend node dist/scripts/report-member-hrms-access.js` (`npm run rbac:report-member-hrms` needs ts-node, which the container lacks); documented in `docs/operations/VPS_DEPLOYMENT.md`.
- **Already fixed before this sweep (verified)**: EVD-003 (`assertProofAttachmentsOnTask`, `PROOF_ATTACHMENT_NOT_ON_TASK`), DEPT-004 (per-section errors + Retry), N5A-004 (`milestone.overdue` as `MILESTONE`), SEC-AI-001 (`ai-control-center.spec.ts` 20/20), MOB-TSC-337 (mobile `tsc` 0), UIX-027 (`ListRow` token surfaces), AUTO-UI-003 (`next build` exit 0, 111 pages; web `tsc` 0).
- **AUTO-002 / AUTO-003 / AUTO-005 (`CLOSED`, not reproducible)**: the classic engine they describe was removed (DEC-300). Quick Rules dedupe per event id (`event:<eventId>`), retry temporary failures with backoff, and filter through evaluated conditions (no unchecked trigger options).
- **TSC-RET-001 (`INFO`)**: backend `tsc` shows 2 errors in `test/e2e/data-retention-postgres.e2e-spec.ts` (`dataExportPackage`) after commit `ec37419`; the shared Prisma client was not regenerated for the new model. Run `npx prisma generate` in `backend/` once no other session needs the old client.

## 96. Graphite 2.0 Single-Screen Mobile Login & UX Consolidation (2026-12-10, `DEC-340`)

- **MFA-RECOVERY-INPUT (`RESOLVED`)**: `MfaScreen.tsx` previously passed `recovery_code` to `<OtpInput length={8} />` (`replace(/[^0-9]/g, '')`), stripping letters and hyphens from alphanumeric recovery codes (`ABCD-EFGH`). Replaced with `<TextField autoCapitalize="characters" autoCorrect={false} placeholder="XXXX-XXXX" />` inside shared `AuthVerificationPanels.tsx` + `MfaScreen.tsx`, keeping 6-digit `<OtpInput>` for `totp` (`auth-login-screen.test.tsx` + live browser verified).
- **AUTH-PHONE-COUNTRY-DEFAULT (`RESOLVED`)**: `PhoneInputScreen.tsx` hardcoded `'US'` while `PhoneInput.tsx` and `AccountFlowScreen.tsx` used `'IN'`. Unified via `DEFAULT_PHONE_COUNTRY = 'IN'` & `createEmptyPhoneValue()` in `PhoneInput.tsx` with full `TextField`-matching error alert styling.
- **BROWSER-SANDBOX-THEME (`MITIGATED` for Web Preview)**: Added `?theme=light|dark|system` URL query override in `mobile-frontend/web-preview/main.tsx` (persisted cleanly without adding in-app demo slop), enabling automated Chromium Light & Dark preview QA even when `page.emulateMedia()` is unavailable in the sandbox (`final_step_18.png`, `final_step_34.png`).
- **REL-BLK-001 (`OPEN`, standing)**: Physical iOS/Android hardware checks (200% OS Dynamic Type, VoiceOver/TalkBack, native haptic hardware, native biometric/Google Play Services sign-in) remain `NOT CHECKED — native pending REL-BLK-001` until native binaries are initialized.

## 95. Graphite 2.0 Mobile Part 2 (2026-12-10, `DEC-339`)

- **UIX-027 (`RESOLVED`)**: `HrmsDirectoryScreen` rows now render on Graphite dark-aware surfaces with `sizes.maxContent` (`720pt`) tablet centering (`tests/unit/design/part2-graphite-screens.test.tsx`).
- **UIX-028 (`RESOLVED`)**: `TodayAttendanceCard` upgraded to Signature Graphite Hero (`surfaceInverse`, `monoMetric` live timer, `radius.full` shift progress bar) without outer `<Panel title="Today">` wrapping; `Button variant="secondary"` elevates cleanly to `surfaceElevated` (`#24262B`) in dark mode (`part2-graphite-screens.test.tsx`).
- **AUTH-UI-320 (`RESOLVED`)**: Fixed `PhoneInput.tsx` `minWidth: 0` `320px` overflow, flex `OtpInput.tsx` boxes (`fontFamilies.monoRegular`), `MethodPickerScreen` `12px` button gap, and `440pt` column centering — visually verified in live Chromium preview (`320×720`, `390×844`, `430×932`, `768×1024`) with `0` overflow and `0` console errors.
- **UIX-016 / UIX-020 / PART2-SCOPE (`RESOLVED`)**: Migrated all remaining callers of `components/forms.tsx`, `components/workflow.tsx`, and `tasks/workspace/ui.tsx` onto `design/components/*`, `components/Notice.tsx`, and `CompletionCircle.tsx` (`0` deprecated UI imports across `src/` & `tests/`); enforced `sizes.maxContent` across Directory, Invitations, OrgChart, Workspaces, Leave, Reports, Analytics, Workload, Projects, Approvals, Ideas, AI, Attendance, and HRMS.
- **ATT-DTO-ALLOWOFFLINE (`RESOLVED`)**: `useTodayAttendance.ts` spread `...opts` (including client-side `allowOffline` passed by `TodayAttendanceCard.tsx`) into `checkIn`/`checkOut` POST bodies, causing NestJS `ValidationPipe` (`forbidNonWhitelisted`) to return HTTP `400 "property allowOffline should not exist"`. Fixed via shared `pickPunchRequestBody()` whitelist helper in `attendance/api.ts` and `useTodayAttendance.ts` + regression test in `tests/unit/validation-payloads.test.ts`.
- **BROWSER-SANDBOX-THEME (`INFO`)**: Headless QA browser sandbox does not support `page.emulateMedia()` (`prefers-color-scheme`), so Chromium web preview captures show dark mode; both Light and Dark themes are verified via Jest RNTL (`part1-graphite-screens.test.tsx`, `part2-graphite-screens.test.tsx`, `graphite-v2-ui.test.tsx`).

## 94. Graphite 2.0 Mobile Part 1 (2026-12-10, `DEC-338`)

- **AUDIO-MOD-001 (`OPEN / PROPOSED`)**: Native `AtmpAudioRecorder` and `AtmpAudioPlayer` TurboModules are not linked in the iOS/Android native binaries yet; microphone capture & native audio playback fail closed gracefully (`audioRecorder.ts`, `audioPlayer.ts`, `CommentsTab.tsx`). Linking native audio modules or `react-native-track-player` / `react-native-audio-recorder-player` stays `PROPOSED` for Part 2 / native build release.
- **FONTS-001 (`INFO`)**: `mobile-frontend/assets/fonts/` contains `FONTS.md` only; `IBMPlexSans-*` and `JetBrainsMono-*` `.ttf` files are not bundled in native binaries (web preview maps local `@font-face` fallbacks, native falls back to system sans/mono).
- **AUTH-UI-320 (`INFO`, outside Part 1 scope)**: Headless Vite preview check (`:5199`, dark mode, `320x720`) showed phone `<TextInput>` inside `auth/components/PhoneInput.tsx` + `AccountFlow.tsx` extends 7.7–14.5px past right margin at 320px width and `MethodPicker` secondary buttons touch with 0px gap (`auth/` was strictly out of scope for Part 1). Shared `TextField` and `SearchField` were fixed with `minWidth: 0` + aligned height.
- **LIVE-PREVIEW-AUTH (`INFO`)**: Without a pre-seeded authenticated browser storage state, headless Vite preview lands on `MethodPicker` (OTP vendor blocked / never bypassed); Part 1 authenticated screens are verified across Light/Dark & `320/390/430/768` widths via Jest RNTL (`part1-graphite-screens.test.tsx`), `typecheck`, Vite build, and Metro iOS/Android release bundles. Run an authenticated browser sweep with test credentials before final release.
- **PART2-SCOPE (`OPEN`)**: Part 2 mobile modules (Attendance, HRMS incl. `UIX-027` & `UIX-028`, Leave, Location Intelligence, Reports/Analytics/Workload, Deep AI Assistant, Directory/People, Ideas, Approvals, Notifications, Account, Billing) await Part 2 execution and final retirement of remaining legacy `components/forms.tsx`, `components/workflow.tsx`, and `workspace/ui.tsx` callers.

## 93. Members never see HRMS (2026-12-10, `DEC-337`)

- **RBAC-HRMS-001 (`RESOLVED`, not deployed)**: MEMBER had 18 `hrms.*` keys and HRMS nav items opened on `leave.view` / `attendance.view` / `approval.read`, so members saw the HRMS switcher, HRMS Dashboard, My HR Portal, Directory, Org chart. Fixed server + web + mobile; audit `docs/audits/MEMBER_DASHBOARD_RBAC_HRMS_AUDIT.md`.
- **RBAC-HRMS-002 (`OWNER`)**: workspaces that edited "Employee / Member", custom roles and per-member overrides can still grant HRMS on purpose. Run `npm run rbac:report-member-hrms` (read-only) against each database after deploy and review the list.
- **RBAC-HRMS-003 (`INFO`)**: PROJECT_MANAGER system role holds self-service HRMS keys without `hrms.view`, so it no longer sees HRMS either. Add `hrms.view` to that role if project managers should keep payslips/expenses.
- **RBAC-HRMS-004 (`OWNER`)**: payslips, expense claims and HR helpdesk have no member-facing home outside HRMS. Decide whether to add one (e.g. "My Profile → Payslips").
- **UIX-024 (`OWNER`)**: "My tasks" still differs (Home/My Work = owned **or** assigned, Tasks tab = assigned). Left as is: product decision.
- **LIVE-337 (`RESOLVED` 2026-12-10, browser)**: isolated backend :4106 + web :3106 + mobile preview :5176 on DB `task_management_dec337_test` (fresh, migrations + `demo:generate --industry HOSPITAL --size small --email-only`). Seeded the 18 old HRMS keys onto MEMBER first; backend boot removed them (DB count 0). Member (Payal Mishra): web switcher Tasks | Attendance only, `/me/context` hrmsAvailable false and 0 `hrms.*` grants, `/hrms`, `/hrms/me`, `/hrms/leave`, `/hrms/payroll/payslips`, `/hrms/directory` show "You don't have access", Leave and Attendance work (check-in, apply leave, no "My schedule"/HRMS links), 0 `/hrms` API calls, 0 HTTP 4xx; mobile 390×844 switcher Tasks | Attendance, More hub without any HR/HRMS entry, all API 200, 0 console errors. HR Manager (Sumit Tiwari): Tasks | Attendance | HRMS, 22 HRMS nav items, My HR Portal loads. Owner: HRMS overview loads, 23 items. Not checked: real devices, mobile dark mode (the app follows its own theme setting). Test DB left in place; test accounts use fictitious +91900003370x numbers.
- **WEB-KEY-001 (`RESOLVED` §97; was OPEN, pre-existing, minor)**: `AttendanceAnalyticsWidget.tsx` `VerticalBarStrip` logs React "two children with the same key" on `/attendance`.
- **INFO-337-MEMBERDASH**: a MEMBER who manages people (e.g. a ward sister) lands on the "My Team" (MANAGER_OVERVIEW) dashboard, by design (`managedTeamScope`).
- **MOB-TSC-337 (`RESOLVED` §97)**: mobile `typecheck` showed one error in `src/features/tasks/workspace/TaskListView.tsx` (`Skeleton` not found) — a file another session was editing at the same time, not part of DEC-337.

## 92. Mobile tab bar & More hub (2026-12-10, `DEC-336`)

- **NAV-DIR-001 (`RESOLVED`)**: Directory was a tab gated on `directory.people`/`departments` or an *allowed* org `directory.teams` answer that nothing settled, so members with `team.read` or `hrms.directory.view` had no Directory. More now offers Directory when Teams is not refused, else the HRMS directory.
- **NAV-WORKLOAD-001 (`RESOLVED`, server + mobile)**: server nav `workload` used `workload.view`, which no endpoint asserts; now `workload.read`.
- **NAV-WORKLOAD-WEB (`RESOLVED` 2026-12-10, `DEC-337` session)**: web now uses `workload.read` in route-access, fallback nav, dashboard quick action and project workload sub-view. Was: web still gates Workload on `workload.view` (`web-frontend/src/lib/workspace/route-access.ts`, `lib/navigation/navigation-fallback.ts`, `components/dashboards/DashboardQuickActions.tsx`, `app/projects/[projectId]/page.tsx`). Both keys are granted together today (`team-access.constant.ts`), so no visible break; align when web is next touched.
- **MORE-001 (`INFO`)**: mobile admin viewers are read-only. Editing roles, workspace/task/HRMS settings, attendance settings, clients, audit log and the calendar remain web-only; the screens say so.
- **OPENAPI-TAGS-001 (`INFO`)**: `npm run openapi:export` on the current working tree only reorders the global tag list (drops "Account Security", adds "Workload Management", "Task Settings"). DEC-336 changed no controller or DTO, so `contracts/api/openapi.json` was restored to its previous content; `check:api-drift` OK. Whoever owns those tag changes should export and commit them.
- **UIX-027 (`RESOLVED` — §94/§97; was OPEN, deferred by the DEC-337 session: another session was editing mobile design files)**: `HrmsDirectoryScreen` rows keep a white background in dark mode (seen in the 390×844 dark check).
- **UIX-028 (`RESOLVED` — §94/§97; was OPEN, deferred by the DEC-337 session for the same reason)**: `TodayAttendanceCard` in dark mode: the live clock text is nearly invisible and Check out / Start break buttons stay white.
- **UIX-029 (`INFO`)**: web preview logs one `findDOMNode is deprecated` warning during sign-in / choose-workspace (library, no stack); not on Home, More or the admin viewers.
- **TESTDB-QA-001 (`INFO`)**: for the screenshots, `task_management_redesign_test` was changed: Puja Das and Manas Dutta got fictitious `@example.com` emails, `+91900000033x` phones and a test password; Manas Dutta moved to Workspace Admin. Details in the side-session notes file `dec336-test-accounts.md` (outside the repo). No other database touched.
## 99. Web on Cloudflare Workers (2026-12-11)

- **CF-001 (`RESOLVED`)**: Cloudflare build failed because OpenNext rejected Next.js 14.2.35; web is now on Next 16.5.1 (DEC-353).
- **CF-002 (`RESOLVED`)**: the Worker will serve `https://dash.intellix.bot`, which is already in backend `CORS_ALLOWED_ORIGINS` (verified live). Other origins still get HTTP 500 from the backend's CORS callback (should be 403; backend follow-up).
- **CF-007 (`RESOLVED`)**: deploy failed with code 10143: dashboard Worker is `web-frontend`, config said `intellixbot-web`, so the `WORKER_SELF_REFERENCE` binding pointed at a missing Worker. Renamed to `web-frontend` and removed the unused binding.
- **CF-006 (`RESOLVED`)**: Workers Builds deploy failed with `Could not find compiled Open Next config` because the build command ran plain `next build`; `npm run build` now runs OpenNext when `WORKERS_CI=1`.
- **CF-003 (`OPEN`, owner)**: `API_PROXY_TARGET`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL` are build-time; they must be set as Workers Builds *build* variables, and the dashboard Worker name must equal `web-frontend`.
- **CF-004 (`INFO`)**: Worker upload is 2.53 MiB gzip, close to the 3 MiB Workers Free limit; a Paid plan (10 MiB) gives headroom.
- **CF-005 (`INFO`)**: `npm audit --omit=dev` no longer flags `next`; remaining: `socket.io-client`/`ws` (pre-existing) and build-time `terser` via `@opennextjs/aws`.

## 98. Completion & Approval Engine 2.0 (2026-12-11, `DEC-347..350`)

## Notification Command Center (`2026-12-11`, `DEC-353`)

- **NOTIF-P0-1..P0-4, P1-1..P1-5, P2-1, P2-2**: `RESOLVED`. **P1-6 (mobile)**: built, waiting for the uncommitted More hub (DEC-336). **P2-3**: partial (`NCC-L1` no Meta Embedded Signup).
- **NCC-X1..X8**: `RESOLVED` (webhook crash paths, unsafe manual retry, bodies in delivery lists, unreturned included allowance, routing-error fallback, `settledMinor`).
- **NCC-L2..L5**: quota counters not split official vs own; per-delivery policy decision not stored; selected wallet-alert recipients API-only; reused settings editor styling.
- **NCC-V1**: no signed-in browser walkthrough or live chargeable send yet.

- **CMP-001..011 (`RESOLVED`)**: findings F1–F13 of `docs/audits/COMPLETION_ENGINE_2_REMEDIATION_REPORT.md` (Evidence V2 dropped, readiness leak and side effect, proof review overwrite, proof submit scope, reopen of open tasks and proof reuse, false success under concurrency, unvalidated DONE status, general permission bypass flag, approved completion marked done when it was not).
- **CMP-012 (`RESOLVED`)**: an edit that also completes is now one transaction (DEC-352); move/label changes must be saved separately (`COMPLETE_SEPARATELY`).
- **CMP-013 (`DECIDED`)**: workspace owners keep the ability to review their own proof (DEC-351).
- **CMP-015 (`OPEN`, blocked on approval)**: mobile cannot fill live-camera photo slots or signatures (no camera module, DEC-132; no approved library to save a drawing); the app points to the web app for those.
- **CMP-014 (`INFO`)**: readiness counts required custom fields only while some are missing.
- **TEST-003 (`OPEN`, pre-existing)**: `approvals.e2e-spec.ts` "holds starting… assignments" gets 403 instead of 409 on assignment, and `part08b-http.e2e-spec.ts` fails; both fail the same on unchanged `ec37419`.

## 91. Notifications overhaul & member lifecycle alerts (2026-12-10)

- **NOTIF-V2-TEAMS (`RESOLVED`)**: org-shared teams now resolve for `SELECTED_TEAMS`/`TEAM_LEADERS` (DEC-332).
- **N5A-004 (`RESOLVED`)**: `milestone.overdue` dispatched as `MILESTONE`, so the dispatch guard drops it once the milestone closes.
- **EVD-002 (`RESOLVED`, report-only)**: `TaskEvidenceRetentionService`; owner must set `EVIDENCE_RETENTION_MODE=apply` for it to act (DEC-331).
- **EVD-003 (`RESOLVED`)**: proof files and signatures must be live attachments of the same task and workspace.
- **DEPT-004 (`RESOLVED`)**: department page reports each failed section (403/network/other) with Retry.
- **TEST-002 (`RESOLVED`)**: `cross-tenant-security.e2e-spec.ts` now runs on the real-database AppModule fixture.
- **AI-CC-001 (`RESOLVED`)**: `ai-control-center.spec.ts` updated; `tasks.ai_comment_transcribe` is now inside the "Voice transcription" set (was outside its switch and price).
- **DEVDB-001 (`BLOCKED`, owner)**: `task_management_dev` has 6 pending migrations; the first (`20270110000000_remove_automations`) drops automation tables with data, so `prisma migrate deploy` was not run on the dev DB. Owner to decide (back up and apply, or keep).
- **NOTIF-012 (`INFO`)**: workload threshold is server-wide (`NOTIFICATION_WORKLOAD_THRESHOLD`, default 25); no per-workspace setting yet.
- **NOTIF-013 (`INFO`)**: an admin adding someone who already has an account goes through an invitation row, so admins see "accepted the invitation" rather than "joined".
- **VC-002 (`OPEN`, narrowed)**: notification previews of voice-only comments are fixed (`[Voice] …` / `[Voice comment]`); the mobile comment list still needs a voice player.

## 90. Voice comments (2026-12-10)

- **VC-001 (`INFO`)**: transcription runs during the comment request (same as the existing AI transcribe endpoints); long recordings make posting slower. Max recorder length on web is 5 minutes.
- **VC-002 (`OPEN`)**: mobile shows voice comments only after its UI is built; until then mobile users see an empty comment body for voice-only comments.

## 90. Module Switcher Hardening & End-to-End RBAC Audit (2026-12-10)

- **SEC-AI-001 (`RESOLVED` — AI-CC-001)**: `backend/test/unit/ai-control-center.spec.ts:275` fails (`featureCatalog()` now includes `tasks.ai_comment_transcribe` added by upstream voice-comment work). Left untouched per audit scope containment.
- **TEST-TIMEOUT-001 (`INFO`, host load)**: `backend/test/e2e/team-access.e2e-spec.ts:154` sets no explicit per-test timeout (defaults to `5000 ms`) and timed out once under sequential 6-suite PG16 load before passing cleanly (`53.5 s`) with `--testTimeout=15000`.
- **ENV-MIG-TEST (`INFO`)**: Applied upstream additive migration `20270116000000_task_voice_comments` to `task_management_hierarchy_test` and `task_management_test` so PostgreSQL E2E suites match current Prisma schema.

## 89. Evidence rules v2 (2026-12-10)

- **EVD-001 (`INFO` — trust model)**: GPS, camera source and capture time are device-reported; the server checks range, geofence, age and order but cannot detect spoofing. Supervisor approval (`requireApproval`) is the control.
- **EVD-002 (`OPEN`)**: `retentionDays` is stored and validated but no job deletes evidence files yet.
- **EVD-003 (`RESOLVED` — see §91)**: proof attachments are client-supplied descriptors (pre-existing behaviour); the server does not yet check that each `attachmentId` belongs to the same task.
- **EVD-004 (`OPEN`)**: web live camera needs `getUserMedia` (HTTPS + camera permission); desktops without a camera cannot satisfy camera-only slots — use the mobile app once its capture UI exists.

## 88. Department dashboard data + Business Ops audit (2026-12-10)

- **DEPT-001 (`FIXED`, not deployed)**: department list/detail showed 0 members, 0 tasks, 0 % and 0 overdue — web/API field-name mismatch. Fixed by `departments.normalize.ts`.
- **DEPT-002 (`FIXED`, not deployed)**: department member "active tasks" counted tasks in every workspace the user belongs to (no `workspaceId` filter) — numbers leaked across tenants as counts.
- **DEPT-003 (`FIXED`, not deployed)**: department task totals included soft-deleted tasks.
- **DEPT-004 (`RESOLVED` — see §91)**: department detail page still swallows load errors for members/tasks/activity/reports (`.catch(() => [])`), so a permission error looks like "no data".
- **OPS-001 (`OPEN`)**: chat, process runs and LMS courses do not exist yet; see `docs/audits/BUSINESS_OPS_UPGRADE_AUDIT.md`.
- **OPS-002 (`INFO`)**: 244 uncommitted files on `feat/mobile-app` from earlier sessions (mobile Graphite v2 + backend permission scoping in hr/hrms/rbac/user-context) are not recorded as finished.

## 87. Mobile design governance audit (2026-12-09, `DEC-326`)

- **UIX-014 (`RESOLVED` — 2026-12-10, `DEC-327`, `DEC-333`)**: Closed across `mobile-frontend/src/access/capabilities.ts`, `features/workspaces/contextStore.ts`, `api/responses.ts`, `WorkspaceHeaderTitle.tsx` (`TenantRootTopBar` + `WorkspaceModuleBar`), `TenantNavigator.tsx`, `navigation/index.tsx` (`withMountedScope`), and `WorkspaceHomeScreen.tsx`.
- **UIX-015 (`RESOLVED` — 2026-12-10, `DEC-333`)**: Unified `Avatar` and `AvatarStack` implemented in `mobile-frontend/src/design/components/Avatar.tsx`; `features/account/Avatar.tsx` and `features/tasks/workspace/ui.tsx` re-export from it cleanly, and `TaskRowItem.tsx` uses `AvatarStack`.
- **UIX-016 (`PARTIAL` — 2026-12-10)**: Aligned `FormSheet` (`components/workflow.tsx` to `radius['2xl']`, `sizes.maxContent`, `sizes.touch`) and updated `TextField.tsx` onto `tokens.textPlaceholder` + borderless `surfaceSecondary`/`surfaceTertiary`; legacy compatibility wrappers (`Field`/`Chips`/`SheetModal`) in `components/forms.tsx` & `components/workflow.tsx` remain for older screens until incremental form migration completes.
- **UIX-017 (`RESOLVED` — 2026-12-10, `DEC-333`)**: Updated `Glyph.tsx` stroke width to `1.75` and `Icon.tsx` default size to `20`.
- **UIX-018 (`RESOLVED` — 2026-12-10, `DEC-333`)**: Migrated `tokens.ts` light/dark palettes to canonical Graphite values (preserving all existing keys and adding `surfaceSecondary`, `surfaceTertiary`, `surfaceInverse`, `textTertiary`, `textPlaceholder`, `brandSubtlest`, `statusSuccess`, `statusWarning`, `statusDanger`), extended `theme.ts` (`spacing['2.5xl']: 40`, `radius['2xl']: 20`, `sizes.touch: 48`, `sizes.control.md: 48`, `motion.chart: 400`), and extended `typography.ts` (`titleScreen` `24/32`, sans `numericTabular`).
- **UIX-019 (`OPEN` — fonts not bundled)**: IBM Plex Sans / JetBrains Mono referenced in `typography.ts` (`assets/fonts/` holds `FONTS.md`; system + Web preview fallback active; no new binary/npm assets added per `AGENTS.md` §3).
- **UIX-020 (`PARTIAL` — 2026-12-10)**: Migrated unbounded HRMS & Reports lists (`HrmsDirectoryScreen`, `HrmsPayslipsScreen`, `HrmsDocumentsScreen`, `ReportsHomeScreen` → `FlatList` + `ScreenContainer`; `HrmsApprovalsScreen` → `SectionList` + `ScreenContainer`); minor form/detail screens continue using `ScrollView` / `ScreenContainer scroll`.
- **UIX-021 (`PENDING` — owner)**: the visual reference image named in the master prompt was not attached; `.ai/MOBILE_DESIGN_REFERENCE.md` §3 waits for it.
- **UIX-022 (`OPEN` — governance entry not applied)**: the `AGENTS.md` §5 mobile rule and 10-step procedure could not be written by the agent (permission classifier blocks edits to agent-instruction files). The text is drafted (see `.ai/HANDOFF.md`) and duplicated in `.ai/MOBILE_DESIGN_SYSTEM.md` §11. Stale lines remain: `AGENTS.md` §3 "NO PREMATURE MOBILE CODING", `.ai/RULES.md` §2 "DO NOT scaffold mobile code", `.ai/MEMORY.md` §2–3 "Mobile Development: Blocked".
- **UIX-023 (`INFO` — data gaps for widgets)**: no endpoint for a per-day task completion series, a "my upcoming reminders" feed, or a project health score; those widgets stay `PROPOSED` (`.ai/MOBILE_DASHBOARD_WIDGETS.md`). OpenAPI responses for `/me/analytics`, `/workload`, `/approval-dashboard`, `/me/my-work` carry no response schema, so mobile relies on its own zod schemas.

## 86. Mobile Graphite v2 Full-App UI/UX Transformation & Approved Native Libraries (2026-12-09)

- **UIX-001, UIX-003, UIX-004, UIX-006 & UIX-011 (`RESOLVED` — `DEC-325`)**: Owner approved `react-native-svg@15.11.2`, `lucide-react-native@0.475.0`, `@react-native-community/datetimepicker@8.1.1`, `@react-native-documents/picker@10.1.7`, and `react-native-haptic-feedback@2.3.4`; SVG icons/glyphs/charts/illustrations, native pickers, document picking, and haptics are wired cleanly behind `turboModule.ts` + Web/Jest shims. Full-app Graphite pass eliminated direct RN `Text` imports in `src/features/`, `src/screens/`, and `src/navigation/` (`0` hits), cut explicit `fontSize` overrides to `5` intentional chrome/PIN entries, replaced form `<TextInput>`s (retaining `PhoneInput.tsx` & `OtpInput.tsx`), eliminated option/confirm `Alert.alert` menus (`5` system notices remain), eliminated UI/share `JSON.stringify` dumps, fixed dark-mode contrast, added `<ScreenState kind="error" onRetry>` recovery to `MethodPickerScreen`, and raised HRMS accessibility coverage to **18/18** screens.
- **UIX-012 (`OPEN` / `REL-BLK-001` — physical device QA)**: Per owner choice, `mobile-frontend/{android,ios}` stay as `NATIVE_CONFIG.md` specifications only, so physical iOS/Android VoiceOver, TalkBack & Dynamic Type (`1.3x`–`1.5x`) visual runtime checks (`UIX-007`) wait until native Xcode/Gradle projects are created; `12` env-gated live integration Jest suites (`72` tests) remain skipped when `MOBILE_API_URL` and QA fixtures are unset.
- **UIX-013 (`INFO` — intentional controlled modal wrappers & non-fatal linter chatter)**: `12` sheet modal wrappers (`tasks/detail/FilesTab`, `LabelManagerSheet`, `CompletionSheet`, `DeadlinePicker`, `OptionPickerSheet`, `CreateTaskSheet`, `EditTaskSheet`, `StepUpHost`, `projects/tabs/FilesTab`, `ProjectFormSheet`, `components/workflow`, `components/forms`) use `<Modal>` directly with `SafeAreaView`/insets and `useReducedMotion` while standard dialogs use `design/components/Sheet` and `design/components/Modal`. Running `npx eslint` prints benign parser log chatter when `import/resolver` traverses third-party `react-native/Libraries/Types/CodegenTypes.js` Flow syntax (`exit 0`, `0` project ESLint errors).

## 85. Voroa database move (2026-12-09)

- **VOROA-001** (`BLOCKED` — owner): VPS→Voroa query round trip ~215 ms; the backend could not finish booting in 19 minutes against Voroa (boot-time seeds run thousands of sequential queries). Move rolled back; needs a Voroa region near the VPS or the backend co-located with Voroa.
- **VOROA-002** (`INFO`): Voroa holds a stale full copy of production (public schema) from the attempt; delete or refresh before the next cutover (the cutover script drops `public` first).

## 84. Demo data generator (2026-12-09)

- **MOB-AUTH-001** (`RESOLVED` 2026-12-09, e9432c1 on `feat/mobile-app`, not pushed): mobile `EmailInputScreen` only stores the e-mail (`actions.setEmail`, "BLOCKED" comment); the coordinator reaches `password-input` only after a failed submit, so e-mail + password sign-in cannot be started from the mobile UI. Web works. **Fix:** the coordinator keeps `emailMethod`; `EmailInputScreen` calls `submitEmail()`, which opens the password screen (password) or requests an e-mail code (OTP). Verified in `npm run web:preview` against a local scratch DB: e-mail + password reached the workspace home.
- **MOB-ATT-001** (`RESOLVED` 2026-12-09, e9432c1 on `feat/mobile-app`, not pushed): mobile `AttendanceRecordSchema.riskFlags` is `z.array(z.string()).optional()` (not nullable). Records the app creates without a punch (absent, weekly off) keep `riskFlags = null`, so the mobile "Today's attendance" card can fail with "response this version of the app does not understand". Demo data writes `[]`. **Fix:** `RiskFlagsSchema` reads null/missing as `[]` (attendance record and verification timeline).
- **DEMO-001** (`INFO`): the HRMS leave "Attendance conflicts" tab shows a few "leave on holiday" warnings and "punch during half-day leave" review items in demo workspaces; the half-day window is computed from a shift window that can differ from a person's rotating shift. Expected queue items, not data errors.
- **DEMO-002** (`INFO`): planning runs every employee-day through `calculateAttendanceOutcomeWithPolicy` (~1.3 ms locally, ~6× slower on the VPS); a full run takes ~10 min locally and ~1 h on the VPS.
- **DEMO-003** (`OWNER`): demo account has no password and no phone yet — Forgot password, then one-time phone verification at first sign-in.

## 83. Go-live follow-ups (2026-12-09)

- **PROD-001** (`OPEN` — owner): platform owner has no MFA; production requires it for Super Admin. Set up an authenticator app at `/account?tab=mfa`.
- **PROD-002** (`OPEN`): per-IP OTP limit raised to 200/h because web requests reach the API from shared Vercel egress IPs (`TRUST_PROXY=1`). Proper fix: forward the real client IP from the Next.js proxy and trust exactly that hop.
- **BILL-001** (`OPEN` — decision): GRANDFATHERED plans have no member cap, so the platform free-member allowance (3) applies; `saas-platform.e2e-spec.ts:307` expects unlimited. Decide which rule wins.
- **TEST-002** (`OPEN`): `cross-tenant-security.e2e-spec.ts` builds an outdated module list (missing SaasCore, AI engine, …); rewrite onto `AppModule` like the other PG suites.
- **TEST-003** (`OPEN`): `modular-billing.e2e-spec.ts` beforeAll TRUNCATE of every table exceeds 180 s on the 8 GB dev machine.
- **ATT-FIX-001** (`RESOLVED`): `LocationWorkspaceConfig.trackingEnabled` → `enabled` in entitlements and attendance governance.

## 82. Release merge @ `8e79f16` (2026-12-08)



- **DEPLOY-MPG-001** (`OPEN` — owner): `DB_REGISTRY_ENCRYPTION_KEYS` not set on the VPS; database registry credential storage disabled until set.
- **ATT-P14-001** (`RESOLVED`): `platform-loader-settings.spec.ts` failed because the Attendance edit to `operations.service.ts` had deleted the `ui.loader.*` validation; restored in the merge. `multi-workspace-rbac-hr.spec.ts` fixture now carries employee ids (scope is by employee id).
- **DOC-001** (`INFO`): `.ai/DECISIONS.md` still reuses some DEC numbers from older parallel branches (pre-existing on both parents); only the 5A and P14 collisions were renumbered.
- **TEST-001** (`OPEN`): PG16 E2E suites not re-run after the merge.

## 81. Attendance 3.0 Part 14 — Super Admin & Platform Governance (2026-12-08)

- **ATT-P14-001** (`OPEN` — pre-existing baseline tests outside Part 14): `backend/test/unit/platform-loader-settings.spec.ts` fails on pre-existing `ui.loader.*` key expectations, and `backend/test/e2e/modular-billing.e2e-spec.ts:186` fails (`27/32`) expecting `['TASK_MANAGEMENT', 'ATTENDANCE_MANAGEMENT']` instead of the `3` seeded modules (`+ 'HRMS'`). Left untouched per Part 14 scope containment.
- **ATT-P14-002** (`OPEN` — deferred by roadmap): Parts **08** (biometric/RFID/NFC/kiosk hardware), **11** (Central Report Center), and **12** (Automation Studio) remain deferred.
- **ATT-P14-003** (`INFO` — repository test config): `mobile-frontend` Jest unit run skips `12` conditionally gated suites (`72` tests) by existing project configuration (`70` suites / `1123` tests execute and pass).

## 80. Multi-PostgreSQL Phase 1 — Database Registry (2026-12-08)
## 75. Multi-PostgreSQL Phase 1 — Database Registry (2026-12-08)

- **MPG-001** (`OPEN` — by design): Workspace routing is not active. Every workspace uses the control-plane database; registered databases are only tested and monitored. Phases 3–6 in `docs/database/MULTI_DATABASE_PLAN.md`.
- **MPG-002** (`OPEN`): Health-change alerts go to the platform audit log and server log only. There is no platform-admin alert channel (email/WhatsApp/webhook/in-app) to reuse yet.
- **MPG-003** (`INFO`): With `VERIFY_FULL` TLS, Prisma resolves the host again (no address pinning); the certificate check is the protection in that mode.
- **MPG-004** (`INFO`): `nest build` ran out of heap on the 8 GB dev Mac during verification; `tsc -p tsconfig.build.json` with `NODE_OPTIONS=--max-old-space-size=4096` worked.
- **MPG-005** (`BLOCKED`): Voroa endpoint not connected — no password supplied, pooler mode on port 10535 unverified.

## 79. Attendance 3.0 Part 13 — Advanced Native Mobile Attendance & Workforce Experience (2026-12-08)

- **ATT-V3-P13-001** (`BLOCKED` / carried `REL-BLK-001` — native binary projects): `mobile-frontend/android/` and `mobile-frontend/ios/` still contain only `NATIVE_CONFIG.md` without Xcode/Gradle projects or signing credentials; physical iOS/Android device execution (`AtmpLocation`, `AtmpCamera`, `AtmpQrScanner`, `AtmpPush`, `AtmpDocumentPicker`) cannot run here (adapters remain fail-closed with recovery UI). Verification covers Node Jest (`69` passed / `12` skipped), Vite web-preview production build, and Metro iOS + Android production release bundles.
- **ATT-V3-P13-002** (`INFO` — pre-existing mobile Jest live suite skips): `12` `live-*.test.ts` suites (`72` tests) remain skipped when `MOBILE_API_URL` and QA environment variables are unset; all `69` active suites (`1,120` tests, including `5/5` new `tests/unit/part13-attendance` suites / `39/39` tests) pass.
- **ATT-V3-P13-003** (`INFO` — intentional deferrals): Part 08 physical biometric terminals/RFID/NFC/kiosks, Part 11 Central Report Center, and Part 12 Automation Studio remain intentionally untouched.

## 78. Attendance 3.0 Part 10 — Advanced HRMS, Attendance, Leave & Payroll Deep Integration (2026-12-08)

- **ATT-V3-P10-001** (`INFO` — intentional deferral): Part 08 physical biometric hardware (ZKTeco/Anviz/Hikvision push/pull device listeners, RFID, NFC, fingerprint terminals, and shared kiosk mode) remains intentionally deferred per project instructions.
- **ATT-V3-P10-002** (`INFO` — pre-existing mobile Jest config): In `mobile-frontend`, `12` React Native component-render Jest suites (`72` tests) remain skipped by existing mobile Jest configuration, while all `64` logic/store/API suites (`1,081` tests), `check:permissions-drift` (`300/300`), `check:api-drift`, `tsc --noEmit`, and targeted `eslint` pass with zero errors.
- **ATT-V3-P10-003** (`INFO` — non-blocking unit mock warning): In `backend/test/unit/hrms-payroll.spec.ts`, `HrmsAutomationService` logs non-fatal `[HrmsAutomationService] Scheduling sweep failed for ws-1: Cannot read properties of undefined (reading 'updateMany')` warnings because the mock Prisma client omits an optional sub-model stub; the catch handler keeps the suite green (`15/15` unit suites, `136/136` tests passing).

## 77. Attendance 3.0 Part 09 — Field Workforce & Location-Based Attendance Integration (2026-12-07)

- **ATT-V3-P9-001** (`INFO` — intentional deferral): Part 08 physical biometric hardware (ZKTeco/Anviz/Hikvision push/pull device listeners, RFID, NFC, fingerprint terminals, and shared kiosk mode) remains intentionally deferred per project instructions.
- **ATT-V3-P9-002** (`INFO` — deferred visual & device QA): Interactive signed-in browser walkthrough of `/attendance/field` (including live map tiles) and physical Android/iOS GPS/geofence testing remain open; `mobile-frontend` Jest skips `12` RN component-render suites (`72` tests) under the Node test config while `64` suites (`1,081` tests) passed, plus `48/48` Web suites (`246/246` tests, Next build `122` routes) and `14/14` PG16 E2E suites (`74/74` tests) passed after the final code edit.
- **ATT-V3-P9-003** (`DEPLOYMENT` / carried): Run non-destructive `npx prisma migrate deploy` against local `task_management_dev` before starting local dev servers (`66` migrations applied cleanly to the 3 disposable PG16 test DBs). Carried pre-existing unit failure: `backend/test/unit/hrms-part05-ecosystem.spec.ts:364` still asserts `6` HRMS Automation Studio capabilities vs `8` (`14/15` suites, `138/139` tests PASS in final backend unit batch).

## 76. Attendance 3.0 Part 07 — Advanced Workforce Operations, Attendance Corrections & Approval Center (2026-12-07)
- **ATT-V3-P7-001 (`OPEN`, visual & device QA)**: Signed-in interactive manual walkthrough of Web `/attendance/operations` (all 7 tabs: Unified Approvals & Disputes, Missing Punch Queue, Manual Entry & Sessions, Bulk Operations, XLSX/CSV Import wizard + error XLSX download, Supervisor & Crew roll call, Adjustment Ledger + Reversal, `BeforeAfterComparisonCard` diffs, `/attendance/settings` Maker-Checker & SLA tab, light/dark themes) and Mobile `AttendanceHistoryScreen` (dispute sheet) & `TeamAttendanceScreen` (`Approvals` & `Crew` tabs) remain deferred (no Playwright/Detox runner installed per `REL-BLK-002`).
- **ATT-V3-P7-002 (`INFO`, dev/prod DB migration sync)**: Migration `20270108000000_attendance_workforce_ops_approval_center` (rollback `backend/prisma/migrations/20270108000000_attendance_workforce_ops_approval_center/migration.down.sql`) is applied and verified up to date on `task_management_hierarchy_test` (`65` migrations) and `task_management_location_intel_test` (`65` migrations); run `cd backend && npx prisma migrate deploy` onto `task_management_dev` cleanly before local dev startup (preserving existing data per `AGENTS.md` §4), and deploy production backend only after git commit & push via `infrastructure/deploy/deploy-backend.sh`.
- **ATT-V3-P7-003 (`NOTE`, baseline suite findings & `--forceExit` note)**: Backend unit batch (`task-6009`) shows 2 pre-existing unrelated failures (`multi-workspace-rbac-hr.spec.ts:447` `LEAVE_OVERLAP_CONFLICT` ordering & `hrms-part05-ecosystem.spec.ts:364` expecting 6 vs Part 03's 8 HRMS capabilities); `approvals.e2e-spec.ts` (`task-5972`) passes `52/54` with only pre-existing `APPROVALS-2` failures (lines `683`, `900`). In unforced `task-5776`, `attendance-v3-part06-postgres` passed `3/3` assertions then timed out in `afterAll` (`fx.app.close()`); standalone and `--forceExit` runs pass & exit cleanly (`91.582 s` / `52.432 s`). In Mobile, `7` ESLint `@typescript-eslint/explicit-function-return-type` warnings exist in Part 07 components/tests (`0` ESLint errors).

## 75. Attendance 3.0 Part 06 — Advanced Attendance Calendar, Employee Timeline & Attendance Matrix (2026-12-07)
- **ATT-V3-P6-001 (`OPEN`, visual & realtime browser/device QA)**: Interactive signed-in manual walkthrough of Web `/attendance/calendar` (Month/Week/Day/Year Heatmap/Custom/Organization Matrix, 6 display modes, indicator toggles, multi-dimensional filters, saved views, display preferences, realtime updates, sticky headers, print summary, `EmployeeAttendanceDrawer` Timeline tab, deep-linked `/attendance/corrections` modal) and Mobile `AttendanceHistoryScreen` (Calendar swipe, Day Timeline modal, Correction Request modal) / `TeamAttendanceScreen` (Team Matrix tab) remains deferred (no Playwright/Detox runner installed per `REL-BLK-002`).
- **ATT-V3-P6-002 (`INFO`, dev/prod DB migration sync)**: Migration `20270107000000_attendance_calendar_matrix_indexes` (with rollback `backend/prisma/rollbacks/20270107000000_attendance_calendar_matrix_indexes.down.sql`) is applied and verified up to date on `task_management_hierarchy_test` (`64` migrations) and `task_management_location_intel_test` (`64` migrations); run `cd backend && npx prisma migrate deploy` onto `task_management_dev` cleanly before local dev startup and deploy production backend only after git commit & push via `infrastructure/deploy/deploy-backend.sh`.
- **ATT-V3-P6-003 (`NOTE`, deferred Part 07+ scopes & Mobile lint baseline)**: Full-workforce bulk operation suites beyond existing `/attendance/bulk-correct` + matrix selection, physical hardware pull connectors, live field routing, Central Report Center redesign, and AI insights/Central Wallet billing remain outside Part 06 scope. Targeted Mobile ESLint on Part 06 files passes with `0` errors and `3` pre-existing `@typescript-eslint/explicit-function-return-type` warnings in `AttendanceHistoryScreen.tsx:306` and `tests/unit/part9/attendance-leave.test.ts:4–5`.

## 74. Attendance 3.0 Part 05 — Advanced Attendance Command Center & Live Workforce Dashboard (2026-12-07)
- **ATT-V3-P5-001 (`OPEN`, visual & realtime browser/device QA)**: Interactive signed-in manual walkthrough of `/attendance` Command Center (filters, live WebSocket `/realtime` updates, 12 modular widgets, layout customizer, employee detail drawer, 14 analytics charts, CSV export, light/dark themes) and Mobile `AttendanceHomeScreen` / `TeamAttendanceScreen` / `HomeDashboard` remains deferred (no Playwright/Detox runner installed per `REL-BLK-002`).
- **ATT-V3-P5-002 (`INFO`, dev/prod DB migration sync)**: Migration `20270106000000_attendance_command_center_indexes` (with rollback `backend/prisma/rollbacks/20270106000000_attendance_command_center_indexes.down.sql`) is applied and verified up to date on `task_management_hierarchy_test` (`63` migrations) and applied on `task_management_location_intel_test` (`63` migrations); run `npx prisma migrate deploy` onto `task_management_dev` cleanly before local dev startup and deploy production backend only after git commit & push via `infrastructure/deploy/deploy-backend.sh`.
- **ATT-V3-P5-003 (`NOTE`, deferred Part 06+ roadmap items)**: Full monthly attendance calendar/timeline grid, hardware biometric pull-polling connectors, field workforce live routing, Central Report Center changes, and AI insights/billing remain outside Part 05 scope and intentionally untouched.

## 73. Attendance 3.0 Part 04 — Smart Attendance Verification, Device Trust & Anti-Fraud Engine (2026-12-07)
- **ATT-V3-P4-001 (`OPEN`, visual & live hardware QA)**: Signed-in browser walkthrough of `/attendance` (live webcam selfie challenge, fallback, GPS freshness, evidence drawer), `/attendance/devices` (rotating QR SVG display & trusted devices governance), `/attendance/corrections` (verification review queue & appeal/decide flows), and `/attendance/settings` (Part 04 rules & expired selfie purge) remains deferred to manual QA sessions.
- **ATT-V3-P4-002 (`INFO`, dev/prod DB migration sync)**: Migrations `20270104000000_attendance_verification_trust_risk` and `20270105000000_attendance_v3_part04_trust_expiry_history` (with rollbacks in `backend/prisma/rollbacks/`) are applied to `task_management_hierarchy_test` (`62` migrations) and `task_management_location_intel_test` (`62` migrations); run `npx prisma migrate deploy` against `task_management_dev` (never `migrate reset`) before starting local dev servers, and deploy production backend only after commit/push via `infrastructure/deploy/deploy-backend.sh`.
- **ATT-V3-P4-003 (`NOTE`, native camera/QR hardware bridge & external liveness)**: No unapproved native camera or SVG npm libraries were installed (`mobile-frontend/ios|android` remain unbuilt native placeholders per `REL-BLK-001`). `attendanceCaptureAdapter.ts` fails closed on native devices unless native `AtmpCamera`/`AtmpQrScanner` bridges are linked, and `livenessMode` (`OFF`/`RANDOMIZED_PROMPT`/`PROVIDER`) never fabricates biometric liveness scores without an explicitly configured provider.
## 74. Workflow Builder SDK canvas (2026-12-07, `feat/automation-studio-redesign`)
- **STUDIO-WB-001**: the SDK shows its own "Saved data has been restored" toast when the editor opens (props strategy). Harmless; no SDK option to silence it found.
- **STUDIO-WB-002**: the diagram-templates footer is hidden by matching the SDK's CSS-module class prefix (`_footer_`); re-check after SDK upgrades.
- **STUDIO-WB-003**: `next dev` compiles the editor route very slowly on 8 GB (14,872 modules, mostly SDK icons); use a production build to check it locally.
- **STUDIO-WB-004**: the SDK's own undo/redo, copy/paste and auto-layout plugins are not enabled; Studio's undo/redo, clipboard and Arrange (L) act on the definition and push into the canvas.
- **STUDIO-WB-005**: fixed during integration (not shipped): the first bridge version let the initially empty SDK store overwrite the loaded definition, which autosaved an empty draft on the local test DB. Guarded by seeding + a no-trigger check; covered by the walkthrough, not by an automated UI test (none exists, REL-BLK-002).
- Web simple mode no longer exists (owner decision); the mobile app keeps its form editor (STUDIO-UI-001 unchanged).

## 73. Automation Studio full-screen editor (2026-12-07, `feat/automation-studio-redesign`)
- **STUDIO-UI-001 (deferred)**: native mobile has no canvas editor on tablets; the React Native editor stays form-based (reorder + cost added) with the read-only outline/graph for advanced workflows. Web tablets (≥ 640 px) get full canvas editing.
- **STUDIO-UI-002 (pre-existing)**: `web-frontend` has no ESLint config (`next lint` asks to set one up), so web lint was not run.
- **STUDIO-UI-003 (pre-existing)**: mobile `check:api-drift` fails at base `e16267c` (Google Calendar `CalendarSettingsDto` fields not regenerated into `src/api/generated/openapi.ts`). Not touched here.
- **STUDIO-UI-004**: no automated web/mobile UI E2E runner (REL-BLK-002); the editor was verified by a manual signed-in browser walkthrough against a locally built backend on a disposable DB (`task_management_studio_redesign_test`).
- **STUDIO-UI-005**: templates page (§8 of the brief) keeps its existing category grouping; per-template previews, required integrations and chargeability were not added. Version history panel reused as before.
- **STUDIO-UI-006**: capabilities the person lacks permission for are not listed at all (the server omits them), so the library cannot show a "needs permission" lock; locks show plan, integration, wallet-contract, implementation and read-only reasons.
- **STUDIO-UI-007**: copying steps also writes the step JSON (its configuration text) to the OS clipboard, so paste works across tabs.
- **STUDIO-UI-008**: creating an automation requires the first definition to pass the server's configure check (missing required fields are shown on the step); there is no server-side empty draft.

## 72. Release 2026-12-07 (VPS deploy of 20151ae)
- ~~**DEPLOY-WEB-001**~~ (`DEPLOYMENT`): **RESOLVED 2026-12-08**: the `a7ae65e` build was promoted to production; `intellixbot-web.vercel.app` serves it and its API address matches the current tunnel.
- **DEPLOY-5A-001** (`MERGE`): `feat/notifications-5a` (`a44c063`) is not in the release; it edits automation files rewritten by Parts 5–8 and reuses `DEC-246`–`DEC-250`.

## 71. Attendance 3.0 Part 03 — Advanced Shift, Roster & Workforce Scheduling Engine (2026-12-07)
- **ATT-V3-P3-001 (`OPEN`, visual & device QA)**: Interactive signed-in browser walkthrough of `/hrms/shifts` (all 6 tabs: Roster Planner daily/weekly/monthly/grouping/drag-drop/draft-publish, Shift Templates & Library, Rotations & Rules, Staffing & Open Shifts, Swaps & Availability, Conflicts & Analytics) and native iOS/Android manual QA of `HrmsShiftsScreen` (Schedule/Split Segments/Acknowledge, Open Shifts claim, Peer Swap Respond, Availability, Manager Coverage & Conflicts) remain deferred pending browser/native device sessions.
- **ATT-V3-P3-002 (`INFO`, dev DB migration sync)**: Migration `20270103000000_attendance_scheduling_engine` (with rollback `backend/prisma/rollbacks/20270103000000_attendance_scheduling_engine.down.sql`) is applied to `task_management_hierarchy_test` (`59` migrations total); run `npx prisma migrate deploy` against `task_management_dev` (never `migrate reset`) before starting local dev servers.
- **ATT-V3-P3-003 (`NOTE`, HrmsWorkforceRequest relation constraint & Mobile skipped Jest config)**: `HrmsWorkforceRequest` stores `shiftId` and `openShiftId` as scalar columns without Prisma `@relation` fields (explicitly hydrated in `HrmsShiftsHolidaysService` queries to avoid dynamic include assumptions). In `mobile-frontend`, touched Part 03 files pass ESLint with `0` errors and `0` warnings and `npm test` passes `64` active suites (`1,073` tests) while `12` suites (`72` tests) remain skipped by existing Jest environment/live-suite config (`REL-NOTE-001`).

## 69. Attendance 3.0 Part 02 — Advanced Attendance Policy & Rules Engine (2026-12-07)
- **ATT-V3-P2-001 (`OPEN`, visual & device QA)**: Interactive signed-in browser walkthrough of `/attendance/settings` (all 5 Policy Hub tabs: directory/rule editor, hierarchy & conflicts, inspector & waivers, simulator & recalculation, workspace defaults), `/attendance`, `/attendance/corrections`, and native iOS/Android manual QA of `AttendanceHomeScreen` (break categories & policy allowances) and `TeamAttendanceScreen` (manager team policy/exceptions overview) remain deferred pending browser/native device sessions.
- **ATT-V3-P2-002 (`INFO`, dev DB migration sync)**: Migration `20270102000000_attendance_policy_engine` (with rollback `20270102000000_attendance_policy_engine.down.sql`) is applied to `task_management_hierarchy_test` (`58` migrations total); run `npx prisma migrate deploy` against `task_management_dev` (never `migrate reset`) before starting local dev servers.
- **ATT-V3-P2-003 (`NOTE`, repo-wide lint baseline)**: Mobile touched attendance files pass ESLint with `0` errors and `0` warnings (`npx eslint src/features/attendance src/config/api.ts --ext .ts,.tsx`); repo-wide Mobile and Backend ESLint still contain pre-existing warnings/errors in unrelated modules/tests untouched by Part 02.

## 70. Automation Studio Part 8 — release engineering (2026-12-07)
- **P8-001 (fixed)**: Studio re-activation (Studio `/status` and classic `/activate`) skipped Part 7 policy, publish access, schedule resume and audit on the classic route. Regression: `automation-release-postgres` A4.
- **P8-002 (fixed)**: web history rows were mouse-only; errors/notices on new automation pages were not announced.
- **REL-BLK-001 (blocked)**: Android/iOS build, run and device accessibility — `mobile-frontend/android|ios` hold only `NATIVE_CONFIG.md`; no native projects or signing.
- **REL-BLK-002 (blocked)**: web/mobile UI E2E runners (Playwright/Detox) are not in the repo; adoption needs owner approval.
- **REL-OPEN-001**: no SLO for automation throughput/latency; measured capacity floor in the release report §5 (5.9 runs/s, p95 28.7 s on contended hardware) — target decision open.
- **REL-NOTE-001 (fixed 2026-12-07)**: the 19 mobile lint errors (import order in `TaskDetailScreen.tsx` and `tracking-engine.test.ts`; unused imports and `any` casts in `tests/unit/tasks/schemas.test.ts`) are fixed. Mobile lint 0 errors, tsc 0, Jest 1,073 passed.
- **REL-NOTE-002**: while another session's `attendance.service.ts` was mid-edit (did not compile), one release-suite run used ts-jest with diagnostics off; the suite was re-run on the normal type-checked config after it was fixed.

## 68. Attendance 3.0 Part 01 — Core Engine Stabilization, Security & Data Integrity (2026-12-07)
- **AUTO-P6-001** → **RESOLVED**: `AttendanceAutomationService` now registers `ATTENDANCE_CENTRAL_WALLET_POLICY_REF` with `verified: false`, enforcing `DEC-215` (`attendance.action.send_notification` stays `UNAVAILABLE` with `BILLING_CONTRACT_MISSING` until owner sign-off on `CentralWalletService`).
- **ATT-V3-001 (`OPEN`, visual QA & Part 02 deferred scope)**: Interactive signed-in browser walkthrough of `/attendance` / `/attendance/employees` and native Android/iOS manual verification of `AttendanceHomeScreen` remain deferred to live device/browser QA; Part 02 roadmap features (visual attendance policy builder, new hardware pull connectors, major UI redesign) were intentionally excluded per Part 01 scope constraints.
- **ATT-V3-002 (`INFO`, dev/test DB sync)**: Migration `20270101000000_automation_studio_governance` was applied onto `task_management_hierarchy_test` so E2E wallet spend-control queries match schema; ensure `prisma migrate deploy` is also run on `task_management_dev` (never `migrate reset`) before starting local dev servers.

## 67. Automation Studio Parts 6–7 — Channels/AI and governance (2026-12-07)
- **AUTO-P6-001 (owner review)**: Attendance registers chargeability policy `attendance.central_wallet.v1` as `verified: true` without DEC-215 approval. Not changed.
- **AUTO-P6-002 (ops)**: WhatsApp status webhooks now fail closed without a signing secret — set it in production or delivery statuses stop updating.
- **AUTO-P6-003 (deferred)**: outbound webhooks and MCP tool calls — dependency: destination allow-list + secret store; tool policy decision.
- **AUTO-P7-001**: `maxConcurrentSteps` is enforced at claim time and may overshoot by one claim batch (≤ 5 steps).
- **AUTO-P7-002**: Testing Studio does not apply business-hours delays and does not expand sub-workflows (labelled in results).
- **AUTO-P7-003**: Provider cost and margin are "not recorded" for automation steps (no paid platform channel is enabled, DEC-215); the finance view will show them once a provider cost is recorded per hold.
- **AUTO-P7-004**: Daily and per-workflow wallet limits count holds by reservation time (UTC); the monthly budget counts settled holds by settlement time (existing convention). Documented in `AUTOMATION_STUDIO_GOVERNANCE.md` §5.
- **AUTO-P7-005**: Mobile shows run history and delivery states read-only; templates, Testing Studio and controls have shared contracts (schemas, fetchers) but no mobile screens yet.
- **NOTIF-V2-TEAMS (pre-existing, not Parts 6–7)**: `notification-engine-v2-postgres` › "resolves selected teams…" fails 11/12: the committed `NotificationRecipientService` counts only teams linked to the workspace (`team.workspaceId = ws`), while `hierarchy-rbac.fixture.ts` creates org-only teams (no `workspaceId`). Fix belongs to the notifications owner (fixture or resolver), not changed here.
- **APPROVALS-2 (pre-existing)**: `approvals` 52/54 — 30-concurrent-decisions timeout and assignment 403 vs 409; reproduce with Part 5 disabled (recorded 2026-12-06).
- **AUTO-P7-006**: Ownership transfer changes the rule owner; runs keep acting as the publisher of the running version until the new owner publishes.

## 66. Automation Studio Part 5 — Cross-module triggers and actions (2026-12-06)
- **AUTO-BLK-002** → **RESOLVED**: the Part 5 domain list arrived with the Part 5 prompt; matrix in `docs/architecture/AUTOMATION_STUDIO_DOMAIN_PACK.md` §2.
- **AUTO-004** → **PARTLY FIXED**: advisory-lock errors now fail the pick (no longer swallowed). Selection is still least-open-tasks (workspace-scoped), not strict rotation — documented as intended "least-loaded".
- **AUTO-P5-001** (`DEFERRED`, dependency named): subtask-created and deadline-changed triggers need typed `task.subtask.created` / `task.due_date.changed` events from `TasksService`.
- **AUTO-P5-002** (`DEFERRED`): leave submitted/decided triggers — `leave.requested` / `leave.decided` reach only the notification engine, not the outbox.
- **AUTO-P5-003** (`DEFERRED`): team membership triggers and custom-role recipients — `TeamsService` records no outbox events; no scoped custom-role resolver.
- **AUTO-P5-004** (`DEFERRED`): payment received/failed triggers — no authoritative payment event; field-visit/gap location triggers — recorded only as `task.updated`/notifications; `project.updated` never recorded.
- **AUTO-P5-005** (`DEFERRED`, Part 6): email/WhatsApp report delivery and all external channels from automations.
- **AUTO-P5-006** (`OPEN`): attendance triggers (owned by HR, Attendance 2.0) were not re-tested end to end in Part 5; overnight date keys are covered by `attendance-calculator.spec.ts`. No attendance code changed.
- **AUTO-P5-007** (`NOTE`): billing permissions are gated by the workspace module list (`AUTO-RT-006`); the Part 5 E2E enables `billing` in `enabledModules` like the runtime E2E does.
- **AUTO-P5-008** (`NOTE`): `notify_managers` deliveries are filtered by `NotificationsService` target access — a department manager who cannot view the project/task is not notified (verified in E2E; intended).
- Uncommitted on `feat/mobile-app` alongside other sessions' Attendance/HRMS work; commit by explicit paths only.

## 65. Automation Studio Part 4 — Advanced Visual Builder & Workflow Lifecycle (2026-12-06)

- **AUTO-BLK-001** (`BLOCKED`, dependency: owner-approved Central Wallet Architecture + Part 6 provider adapters): `CentralWalletService` (`wallet_holds`, `wallet_spend_controls`, `reconcile`) is implemented and verified against isolated test funds and sandbox `test.action.sandbox_adv`, while production `PER_USE` capabilities (`ai.action.generate_text`, WhatsApp automation delivery) remain `UNAVAILABLE` (`BILLING_CONTRACT_MISSING`) until owner sign-off (`DEC-215`).
- **AUTO-ADV-FIXES** (`RESOLVED` in Part 4): Fixed disconnected draft steps inflating `costBounds` (`UNREACHABLE` reachability), `core.condition.expression` leaves bypassing `VARIABLE_NOT_ON_ALL_PATHS`, `flow.subworkflow` child failures silently succeeding when no `failed` edge exists (`SUBWORKFLOW_FAILED`), `STOP_ON_FAILURE` / `cancelRun` leaving `WAITING` steps or child sub-workflow runs open, `retryStep` not calling `advance(runId)`, `AutomationStudioService.spendPolicy` skipping `costBounds` when paid steps lived inside a pinned `flow.subworkflow`, `Mobile` `AutomationDetailScreen` showing `STUDIO_V1_ONLY`, and `ATT-V2-002` web TypeScript/unit issues (`web tsc` `0` errors, `web npm test` `221/221` PASS, `next build` exit `0`).
- **AUTO-ENV-NOTES** (`INFO` — unrelated pre-existing assertions in concurrent modules):
  - `mobile-frontend/tests/unit/part9/hooks.test.ts` (`useTodayAttendance › does not retry after a lost connection`): expects `notice.kind === 'error'` while concurrent uncommitted Attendance Workforce v2 offline queueing emits `'info'` (`58/59` mobile unit suites, `1,035/1,036` tests PASS; all `3/3` mobile automation suites PASS).
  - `backend/test/e2e/saas-platform.e2e-spec.ts:307`: expects `GRANDFATHERED` `seats` limit `null`, whereas `DEC-221` (`AllowancesService`) returns `freeMembers = 3` when a plan defines no seat cap (`55/56` PASS).
  - Do NOT preload `-r dotenv/config` when running backend unit specs (`NODE_ENV=development` in `backend/.env` changes `DevFallbackStore` behavior in `tasks.service.spec.ts`).

## 64. Attendance 2.0 Verification & Deep HRMS Integration Notes (2026-12-06)

- **ATT-V2-001** (`INFO` — deferred visual verification): Interactive signed-in web browser walkthrough (`/attendance/*`, `/hrms/shifts`, `/hrms/payroll/runs` Monthly Closing tab & Reopen dialog, `/hrms/employees/[employeeId]`, `/hrms/me`, `/hrms/team`, `/hrms/settings`) and native device walkthrough (`HrmsShiftsScreen`, `HrmsEmployeeProfileScreen`, `HrmsSelfServiceScreen`, `HrmsManagerHubScreen`) were not run interactively; all automated unit, PG16 E2E, OpenAPI drift, ESLint, and typecheck suites passed after the final code edit.
- **ATT-V2-002** (`RESOLVED` 2026-12-06 in Automation Studio Part 4): All `4` web TypeScript errors (`AdvancedBuilder.tsx`, `graph.ts`) and `1` failure (`automation-advanced-graph.test.ts`) are resolved (`tsc --noEmit` `0` errors, `npm test` `39/39` suites `221/221` PASS, `next build` exit `0`).

## 63. OTP request limits turned off on the VPS test server (2026-12-06)

- At the owner's request, `/opt/intellixbot/backend.env` sets `OTP_PHONE_MAX_REQUESTS_PER_HOUR`, `OTP_PHONE_MAX_REQUESTS_PER_DAY` and `OTP_IP_MAX_REQUESTS_PER_HOUR` to 1000000 (backup: `backend.env.bak-ratelimit`). The local `backend/.env` matches. The 60 s resend cooldown is unchanged.
- **Before real users:** restore 5 / 15 / 30, or anyone can request unlimited SMS codes.

## 62. Web frontend on Vercel (2026-12-06)

- ~~**VERCEL-001**~~ (`DEPLOYMENT`): **RESOLVED**: the backend has a permanent address, `https://backend.intellix.bot`.
- **VERCEL-002** (`DEPLOYMENT`): Backend `CORS_ALLOWED_ORIGINS` must list `https://intellixbot-web-beast-tech-solutions.vercel.app`, or the browser blocks every API call.
- **VERCEL-003** (`INFO`): Vercel production branch is `main` (behind `feat/mobile-app`); the current production deployment was triggered manually from `feat/mobile-app`.
## 67. Part 5A notifications — increment 1 (2026-12-06)
- **N5A-001** (`BLOCKED`): IntellixAPI template discovery, sender listing and status webhooks/retrieval are undocumented; the IntellixAPI provider is `PARTIAL` and claims no delivered/read status.
- **N5A-002** (`BLOCKED`): Automation Studio Part 5 (domain events, capability matrix) does not exist; Part 5A integrates with the Part 3/4 runtime only (AUTO-BLK-002).
- **N5A-003** (`OPEN`): personal (USER-scope) WhatsApp/SMTP not built; SMTP OAuth and provider presets not built.
- **N5A-004** (`RESOLVED` §91): the `milestone.overdue` sweep files notices under the project id (`resourceType: 'PROJECT'`), so the send-time relevance check skips them.
- **N5A-005** (`OPEN`, low): `notification-provider.service.ts` seeds IntellixAPI phone-number/WABA/business IDs as config defaults.
- **N5A-006** (behaviour change): existing customer SMTP connections on ports other than 25/465/587/2525 now fail their next send/test and must be edited.
- **N5A-007**: `UNKNOWN_OUTCOME` deliveries are not reconciled automatically (the provider gave no message id); they wait for an operator.
- **N5A-008** (`OPEN`, pre-existing): `notification-engine-v2-postgres` "resolves selected teams and team leaders…" fails on the base commit `90beb25` as well.
- **N5A-009**: mobile `src/api/generated/openapi.ts` not regenerated for the new endpoint; run `npm run generate:api` before merging.

## 61. Deep Integration: Attendance Module with HRMS (2026-12-05)

## 66. Google Calendar → tasks import (2026-12-06)
- Only the app's own "Intellix.Bot" Google calendar is read; events on the person's other calendars are not imported (needs the restricted `calendar.readonly` scope and Google app verification).
- Repeating Google events are skipped. Deleting an event in Google keeps the task; the event comes back the next time the task changes.
- Import is polled every 2 minutes from the sweep in one backend process; with several backend replicas each would poll (idempotency keys and links prevent duplicates, but calls repeat).
- Not checked with a real Google account or in a signed-in browser; verified with the fake Google server in `test/e2e/integrations-hub.e2e-spec.ts`.
- `google-calendar.service.ts` was already not Prettier-formatted (91 lint errors before this change); new code follows the file's style.

- **DEEP-ATT-001** (`INFO` — deferred verification): Interactive signed-in web walkthrough (`/attendance`, `/attendance/settings`, `/attendance/corrections`, `/attendance/devices`, `/hrms/employees/[employeeId]`, `/hrms/payroll/runs`) and native mobile device walkthrough (`AttendanceHomeScreen`, `AttendanceHistoryScreen`, `HrmsEmployeeProfileScreen`) were not executed in a live browser/emulator during this session. Backend calculations, PG16 E2E multi-subscription workflows, Web `tsc` + `npm test`, and Mobile `tsc` + ESLint + Jest are all verified passing.
- **DEEP-ATT-002** (`INFO` — by design): Physical biometric hardware middleware (`ZKTeco`/`Anviz`/`Hikvision` push listeners) is not part of this deployment; `/attendance/devices` renders live 30-day capture source counts across Web/Mobile, Location GPS geofencing, Leave sync, and HR manual/regularizations while displaying `INTEGRATION_NOT_CONFIGURED` honestly for hardware terminals (`DEC-234`).

## 60. HRMS Part 04 — Employee Lifecycle & Talent Management (2026-12-05)

- **LFC-001** (`INFO` — deferred verification): Live signed-in web browser walkthrough across `/hrms/recruitment`, `/onboarding`, `/performance`, `/learning`, `/assets`, `/helpdesk`, `/offboarding`, and `/careers/[workspaceSlug]`, native mobile device walkthrough (`HrmsOnboardingScreen`, `HrmsPerformanceScreen`, `HrmsLearningAssetsScreen`, `HrmsHelpdeskScreen`), and live PostgreSQL HTTP E2E specs for Part 04 routes have not yet been executed. All core domain safeguards (duplicate-free conversion, AI `humanReviewRequired`, Tasks-subscribed vs standalone onboarding, weighted performance scoring + non-auto-rating insights, skill gap deficits, AES-256-GCM grievance sealing + conflict-of-interest exclusion + RBAC isolation, offboarding asset-recovery lock + Last Owner Rule, web route guards, and mobile capabilities/schemas) are verified by automated unit tests (`56/56` backend, `205/205` web, `5/5` mobile).
- **LFC-002** (`DEPLOYMENT`): Migration `20261229000000_hrms_lifecycle_talent` is verified on disposable PostgreSQL 16 DB `task_management_hrms_test` (all 47 migrations clean); run `npx prisma migrate deploy` against `task_management_dev` before starting local dev servers.
- **LFC-003** (`MOBILE`): Mobile resume/grievance binary attachment upload and native PDF viewing for offer/relieving letters remain follow-ups pending approved native document/file-sharing modules (DEC-132 / MOB9-002); mobile currently supports onboarding checklists, goals & published review acknowledgment, training enrollments & asset acknowledgments, and HR helpdesk tickets / confidential or anonymous grievance submission.

## 58. Platform allowances, Billing & Plan, integrations split (2026-12-05)

## 59. Mobile premium UI/UX transformation (2026-12-05)

- **UIX-001** No SVG renderer: icons are View-drawn until DEC-226 is approved.
- **UIX-002** Fonts not bundled (only `assets/fonts/FONTS.md`); native falls back to system fonts. The web preview maps the names to local faces (`web-preview/index.html`).
- **UIX-003** Not redesigned screen-by-screen (inherit tokens/components only): task detail, edit task, AI creator, voice, approval/idea detail, idea convert, projects tabs, reports detail, analytics, org chart, onboarding. No Help screen exists.
- **UIX-004** ~140 raw `fontSize` values and 10 files using RN `Text` directly remain (Tasks detail/editor).
- **UIX-005** Web preview only: native-stack back arrow invisible, browser focus outline on inputs, frozen tabs miss emulated scheme change until reload.
- **UIX-006** No haptics (no approved module, DEC-227).
- **UIX-007** No device/simulator, screen reader or largest-text verification.
- **UIX-008** QA backend returned 500 for today's attendance on `task_management_location_intel_test` (backend build vs DB; not UI).
- **UIX-009** Auth logo image fails to load in the preview (branding URL), pre-existing.
- **UIX-010** Comment reaction emoji are API values and were kept.
- ESLint: 67 warnings on changed files (inline geometry in `Icon.tsx` like `Glyph.tsx`; rest pre-existing lines).


- **ALW-001** (`RESOLVED` — DEC-224): slots are billed monthly with prorated adds, renewal invoices and a read-only hold after the grace period.
- **ALW-002** (`INFO`): the member allowance only applies where the plan sets no member cap (modular and free). Legacy plans with their own seat limit, and trials (`billing.trial.memberLimit`), keep their limit. Existing members above the new cap are never removed; only new invites/adds are blocked.
- **ALW-003** (`INFO`): a workspace slot belongs to the buyer (the signed-in owner), paid from the workspace they are in; personal workspaces cannot buy (no subscription).
- **ALW-004** (`VERIFICATION`): no signed-in browser walkthrough of `/billing?tab=limits`, Settings → Integrations or Super Admin → Billing settings; other sessions' dev servers held :3000/:4000 on an 8 GB machine. Typecheck, unit tests, OpenAPI export, mobile drift and migration deploy are done.
- **ALW-006** (`INFO`): renewal invoices are always manual (UPI/bank); if manual payments are switched off or no payment method exists, the scheduler logs a warning and the customer must renew from Billing & Plan (online works there). An ADD order paid after its period already ended grants nothing useful; manual orders lapse after `billing.manual.orderValidityDays`, so this needs a very late verification.
- **ALW-007** (`INFO`): `prisma format` was run on the shared schema; it re-aligned whitespace in other sessions' models (no semantic change, `git diff -w` shows only additions).
- **ALW-005** (`DEPLOYMENT`): defaults (5 / 3) take effect immediately on deploy; set prices in Super Admin → Billing → Settings before customers hit the limits, otherwise they see "contact the platform administrator".


## 62. Automation Studio Part 4 — advanced builder and lifecycle (2026-12-05)

- **AUTO-ADV-001** (`INFO`): the worst-case run cost adds alternative (exclusive) branches together, so it can overstate a run and refuse a budget that would in fact always suffice. Conservative by design (DEC-240); refine with per-branch maxima if owners hit it.
- **AUTO-ADV-002** (`INFO`): versions published before Part 4 keep their stored hash (old formula); history/compare recompute with the semantic hash, so a stored hash and `semanticHash` may differ for old rows.
- **AUTO-ADV-003** (`OPEN`): mobile has read-only helpers (`basicEditBlockers`, `outlineDefinition`) but no Studio screens; a later mobile part should render them and keep advanced graphs read-only.
- **AUTO-ADV-004** (`OPEN`): the canvas has no multi-select, copy/paste or edge re-routing; edges are drawn bottom-to-top curves and can cross steps in dense graphs ("Arrange" helps).
- **AUTO-ADV-005** (`INFO`): `next dev` adds its dist dir to `web-frontend/tsconfig.json` `include`; revert it after an isolated preview (done for this part).
- **AUTO-ADV-007** (`FIXED`): lease recovery reset a step to READY before closing the dead worker's attempts, so a worker claiming it in between had its new attempt marked ABANDONED (seen once in the runtime suite); now one atomic statement.
- **AUTO-ADV-008** (`INFO`, pre-existing): `saas-platform.e2e-spec.ts` suspension test uses jest's default 5 s timeout and can time out when the machine is loaded; passes alone.
- **AUTO-ADV-006** (`OPEN`, carried): `next build` still blocked by pre-existing `src/app/notifications/page.tsx` errors (AUTO-UI-003; HRMS payroll errors no longer reproduce on this branch: 11 errors, all in that file).

## 61. Automation Studio Part 3 — dashboard and simple builder (2026-12-05)

- **AUTO-UI-001** (`DEFERRED`, Part 5): no "task becomes overdue" trigger exists (`task.overdue` is only a reminder notification); the journey uses "Status changed" + "due date before now".
- **AUTO-UI-002** (`DEFERRED`, Part 7): no starter-template catalog for automations; the builder offers none.
- **AUTO-UI-003** (`RESOLVED` §97, `next build` passes): web `src/app/notifications/page.tsx` (syntax) and `src/app/hrms/payroll/*`, `components/hrms/PayrollSubNav.tsx` (33 type errors) block `next build`; automation files type-check clean.
- **AUTO-UI-004** (`INFO`): no built-in role reads automations without managing them; a read-only viewer is a custom role (tests create "Automation reader").
- **AUTO-UI-005** (`INFO`): `npm run openapi:export` with `TS_NODE_TRANSPILE_ONLY=true` drops the `channel` path parameter of two platform notification routes; those two entries were restored from HEAD.
- **AUTO-UI-006** (`OPEN`): rule search/filter pages in memory over at most 2000 rules per workspace; move module/owner filtering into SQL if workspaces grow past that.

## 60. Automation Studio Part 2 — runtime and wallet holds (2026-12-05)

- **AUTO-RT-001** (`PROPOSED`, owner): DEC-230 Central Wallet contract needs owner approval; until then only sandbox chargeability policies exist (tests) and no production paid capability is available.
- **AUTO-RT-002** (`RESOLVED` §97): `MeteringService.record` → `WalletsService.charge` (WhatsApp, report exports, `automation_runs` when a rate is active) and admin adjustments do not respect holds; they can take money a hold counted on, and a later commit then returns `INSUFFICIENT_AT_COMMIT` (step billing REVIEW). Route those through `CentralWalletService` in Part 6.
- **AUTO-RT-003** (`INFO`): "two workers" are two worker ids with separate connections in one process; not exercised as two OS processes.
- **AUTO-RT-004** (`OPEN`): no for-each iteration yet (`iteration_key` always empty); fan-out is parallel edges (≤ 10).
- **AUTO-RT-005** (`OPEN`, pre-existing): funds notices use `usage.limit_approaching`, whose template renders "Usage Alert:  at %" with the variables `MeteringService.notifyOwner` passes.
- **AUTO-RT-006** (`OPEN`, pre-existing): `billing.*` permissions are gated by the workspace's explicit `enabledModules` list; when it lacks `billing` (as in the test fixture) even the owner is denied billing.view/manage.
- **AUTO-RT-007** (`INFO`, pre-existing): `WalletsService.open` inserts `updated_at = now()`, stored in the session time zone (not UTC). Raw SQL in the runtime passes UTC explicitly (a JS Date parameter is shifted by the session zone; found and fixed in Part 2).
- **AUTO-RT-008** (`OPEN`): no web/mobile screens for drafts, publishing or runs yet (types regenerated only); classic engine issues AUTO-002…005 unchanged.
- **AUTO-RT-009** (`INFO`): loading `backend/.env` with `-r dotenv/config` for unit runs sets `NODE_ENV=development` and breaks `tasks.service.spec.ts`; use it only for E2E runs.

## 57. HRMS Part 03 — Payroll & Compensation Engine (2026-12-05)

- **PAY-001** (`INFO` — deferred verification): Live signed-in web browser walkthrough across `/hrms/payroll/*`, native mobile device walkthrough (`HrmsPayslipsScreen`, `HrmsExpensesScreen`), and live PostgreSQL HTTP E2E specs exercising the full payroll run lifecycle (`DRAFT -> CALCULATED -> PENDING_APPROVAL -> APPROVED -> LOCKED -> FINALIZED -> REVERSED`) and PDF binary downloads have not yet been executed. All domain math, statutory calculators, verification gate, maker-checker, RBAC isolation, web route guards, and mobile capability/schema contracts are verified by automated unit tests (`54/54` backend, `204/204` web, `4/4` mobile).
- **PAY-002** (`DEPLOYMENT`): Migration `20261228000000_hrms_payroll_compensation` is verified on disposable PostgreSQL 16 DB `task_management_hrms_test` (all 46 migrations clean); run `npx prisma migrate deploy` against `task_management_dev` before starting local dev servers.
- **PAY-003** (`INTENTIONAL` / `PROPOSED`): Live banking salary disbursement is intentionally disabled; only sanitized bank transfer advice CSV exports and manual UTR payment reconciliation are supported until a separately configured, authorized banking integration is approved (DEC-220).
- **PAY-004** (`MOBILE`): Mobile receipt binary upload and direct PDF payslip download/share remain follow-ups pending approved native document/file-sharing modules (DEC-132 / MOB9-002); mobile currently supports masked/revealed published payslip breakdowns, expense claim submission/approval, and active loan balance tracking.

## 56. Automation Studio Part 1 — foundation (2026-12-05)

- **AUTO-BLK-001** (`BLOCKED`, dependency: owner-approved Central Wallet Architecture): no document found; wallet charges usage after the work (`MeteringService.record` → `WalletsService.charge`, `INSUFFICIENT` only logged), no reservations, no reconciliation job, `usage_rates.currency` never compared with wallet currency, AI credits are a separate ledger (USD nanos). All `PER_USE` automation capabilities stay `UNAVAILABLE`; WhatsApp channel refused for automations (DEC-215).
- **AUTO-BLK-002** (`BLOCKED`): the Automation Studio pack's Part 5 domain list is not in the repo; the fallback domain list was audited instead.
- **AUTO-002** (`CLOSED` §97, engine removed): `AutomationsService.handleDomainEvent` drops every event for the same task + trigger within 1.5 s (`recentExecutions`), including distinct events such as two quick status changes. Not changed in Part 1 because emitters were not all verified; the Studio worker dedups by `execution_key`.
- **AUTO-003** (`CLOSED` §97, engine removed): the automation outbox handler catches rule errors, so failed rules are recorded (execution + `automation.failed`) but never retried by the outbox.
- **AUTO-004** (`OPEN`): `ASSIGN_USER` `ROUND_ROBIN` is least-open-tasks selection, not rotation, and `pg_advisory_xact_lock` errors are swallowed.
- **AUTO-005** (`CLOSED` §97, engine removed): trigger `options` (e.g. `toStatus`) are stored but never evaluated by the classic engine.
- **AUTO-006** (`OPEN`, owner Part 2): web `/automations` form is basic (free-text status value, round robin without department picker, simulation needs a task picker); the API client now uses the real routes and payload shape.
- **AUTO-007** (`INFO`): the backfill (`AutomationFoundationService.backfillDefinitions`) has no CLI script yet; run it from a Nest context. Rules it lists in `withIssues` keep running unchanged on the classic engine.
- **Environment**: during verification another session's in-progress `notification-event-registry.ts:1355/1374` (`'WORKSPACE_OWNERS'`) temporarily broke `tsc`/ts-jest for 38 suites; it was fixed by that session before the final run (`tsc` 0, all suites re-run). Web `src/app/notifications/page.tsx` (another session) still has JSX syntax errors; web type check was run excluding it.

## 55. Organizational Hierarchy Remediation — Prompt 7 Notes (2026-12-05)

- **Mobile Pre-existing ESLint Style Warnings & Unrelated File Errors**: `npx tsc --noEmit` now passes with **0 errors**, and all Prompt 7 changes introduce zero new ESLint issues; pre-existing ESLint `import/order` and `@typescript-eslint/explicit-function-return-type` findings remain untouched on lines owned by earlier sessions (`TenantNavigator.tsx` lines 10/42–44 location imports, `tracking-engine.test.ts`).
- **Live Mobile Suites (`12 skipped`)**: All **59/59** mocked/offline mobile suites (**1,044 tests**) pass after the final edit; the **12** live-backend suites (**72 tests**) remain skipped when executed standalone without a running backend test server (`Prompt 8` covers live integration verification).
- **Web ESLint**: `web-frontend/` still has no ESLint script configured (`npm run typecheck` **0** errors and `npm test` **35/35 suites, 198/198 PASS**).

## 54. Organizational Hierarchy Remediation — Prompt 6 Notes (2026-12-05)

- **Legacy v1 Approvals Retirement Blocker (`HIER-029`)**: `ApprovalRulesService.inventoryLegacy` exposes exact workspace counts (`legacyWorkflows`, `legacyRules`, `pendingV1TaskRequests`, `activeV1IdeaRequests`, `historicalV1TaskRequests`, `safeToRetireV1`). Because `NotificationRecipientService` still maintains an `engineVersion < 2` workflow-stage fallback, `IDEA` checkpoints still execute on v1 workflows, and historical closed `engineVersion = 1` rows exist until migrated/archived, `safeToRetireV1` intentionally remains `false` so v1 compatibility cannot be dropped silently mid-flight.
- **`approvals.e2e-spec.ts` line 900 (`403` vs `409`) & `tasks-postgres.e2e-spec.ts` line 285**: Unchanged from Prompt 4/5 (`approvals` **53/54** with both legacy-carryover tests PASS; `tasks-postgres` **8/9** with unrelated Auth `PHONE_REGISTRATION_ONLY` at line 285).
- **Deployment reminder (`task_management_dev`)**: Migrations `20261223000000_hierarchy_graph_constraints` (Prompt 5) and `20261224000000_team_workspace_unification` (Prompt 6) are deployed on `_test` DBs (`task_management_test`, `task_management_hierarchy_test`, `task_management_ai_test`); run `npx prisma migrate deploy` against `task_management_dev` before starting local dev servers.

## 53. Location Intelligence — Google Maps (2026-12-05)

- **LIG-001** Google rendering with a real key is not verified (no key provided). Verified in the browser with a deliberately invalid key on the disposable DB: the browser key is handed out only when Google is the map, Google's script loads, the refusal switches every map on the page to the basic map with a message, Google search and estimated routes are hidden after the failure, and the workspace kill switch stops all Google loading (`map-config` returns no key). Unit-tested: key never includes server/mobile keys, Places/Routes gating, daily caps, route caching and exclusion from totals. Between a Google map appearing and Google refusing a key (a few seconds) the place search can show briefly.
- **LIG-002** The existing Google Maps integration connection test (`platform-integrations.service.ts`) calls `maps.googleapis.com/directions/v2:computeRoutes`; the Routes API host is `routes.googleapis.com`. Not changed here (not this module's file); Location Intelligence uses the correct host.
- **LIG-003** Part 01 task location picker keeps its own canvas and public Nominatim search; Google Places there would need a Google map in that picker (terms).
- **LIG-004** Raw reading dots on the Google map are thinned to about 1500 per view; the timeline still lists every reading.
- **LIG-005** Mobile has no map; `react-native-maps` and Static Maps are PROPOSED (DEC-200).
- **LIG-006** Map loads are counted when `map-config` hands out the key (one per page open), not per tile; Google's own console is the billing source of truth.

## 51. Location Intelligence & Workforce Tracking (2026-12-05)

- **LI-001** Real background tracking is not possible: no native module (`AtmpLocation.startUpdates` PROPOSED, DEC-192); the app records only in the foreground and reports `BACKGROUND_UNAVAILABLE`.
- **LI-002** PostGIS, time partitioning, MapLibre and a routing provider are PROPOSED (DEC-191); reports are computed on read (31-day dashboard, 92-day export, 20k readings per person per request; larger ranges are refused or marked truncated).
- **LI-003** The QA walkthrough ran on the 08:43 backend build; the later fix that stops counting `BUFFERED` readings as "flagged" is unit-tested but not seen in the browser (the shared backend tree did not compile at the time because of another session's in-progress files).
- **LI-004** No estimated routes: gaps are drawn as dashed "no data" connectors only.
- **LI-005** Geofence events are evaluated only for readings newer than the person's last processed reading; readings arriving out of order (second device) are stored and shown in history but do not create entry/exit events.
- **LI-006** Mobile has no map, playback or reports (web only); the team list on mobile is status-only.
- **LI-007** The live-signal throttle is per server instance (no Redis coordination).
- **LI-008** Battery level is not reported by the app (no battery API without a native module); fields exist and the UI shows "Not reported".
- **LI-009** Super Admin page not walked through in the browser (needs a platform admin grant); its API is exercised only for "normal users are refused".
- **LI-010** Part 01's saved-location search calls the public `nominatim.openstreetmap.org` directly from the browser (pre-existing); the platform geocoding setting here does not cover it yet.

## 50. HRMS Part 02 Workforce Management (2026-12-05)
- **Live HTTP/PG E2E & Interactive Walkthrough Deferred**: Part 02 workforce unit tests (25/25 backend, 198/198 web, 3/3 mobile), typechecks, OpenAPI export, and mobile drift checks are verified; live authenticated browser/mobile walkthroughs and HTTP-level PG integration tests for the new workforce endpoints have not yet been executed against running servers.
- **Concurrent Dirty Tree Errors Outside HRMS Scope**: Unrelated pre-existing/concurrent-session TypeScript errors exist in `backend/` (`AuthorizationService` callers and `tasks.service.ts:2624`) and `web-frontend/src/app/notifications/page.tsx`. Those files were left untouched.
- **Dev Database Migration**: `20261224000000_hrms_workforce_management` was deployed and verified on `task_management_hrms_test`; run `npx prisma migrate deploy` against `task_management_dev` before starting local backend dev servers.

## 49. Independent HRMS Module (2026-12-05)

- **HRMS-001** (`OPEN`) Live signed-in browser walkthrough of `/hrms`, `/hrms/directory`, `/hrms/employees/[employeeId]`, `/hrms/org-chart`, `/hrms/documents`, `/hrms/settings`, and Super Admin `HRMS after expiry` setting has not yet been executed (light/dark, 375px & desktop).
- **HRMS-002** (`OPEN`) Native iOS/Android runtime check for mobile HRMS screens (`HrmsHomeScreen`, `HrmsDirectoryScreen`, `HrmsEmployeeProfileScreen`, `HrmsOrgChartScreen`, `HrmsDocumentsScreen`) is pending native project setup; mobile document file upload/binary download relies on the pending document-picker / blob native modules (DEC-132 / MOB9-002).
- **HRMS-003** (`OPEN`) Dedicated PostgreSQL HTTP E2E spec for `/workspaces/:workspaceId/hrms/*` endpoints (checkout → entitlement unlock → employee/doc CRUD → expiry policy) is not yet written; migration deployment & zero schema drift were verified on `task_management_hrms_test` and core business logic is covered by `backend/test/unit/hrms.spec.ts` (13/13), `web-frontend/tests/unit/hrms.test.ts` (4/4), and `mobile-frontend/tests/unit/hrms.test.ts` (3/3).
- **HRMS-004** (`INFO`) Full `backend/` `tsc` currently reports 20 unrelated errors in `AuthorizationService` callers and `tasks.service.ts:2624` from concurrent uncommitted edits in other sessions; all HRMS and HRMS-touched files compile with 0 errors.

## 48. Unified billing (2026-12-05)

- **BILL-001** (`OPEN`) Mobile billing is read-only (no checkout, payment proof, seats or details) pending the owner's store-billing decision (Part 22).
- **BILL-002** (`OPEN`) Mobile cannot save invoice/receipt PDFs (binary download is MOB9-002); it lists them and points to the web.
- **BILL-003** (`OPEN`) Not built in this pass: new billing notification events (low wallet balance, seat exhaustion — existing `billing.*`, `subscription.expiring`, `ai.credits_low` remain); Super Admin console changes (existing billing, plans, modules, verifications, AI pages were reused unchanged); grandfathering/effective-date display for price changes beyond what the modular engine already snapshots.
- **BILL-004** (`INFO`) Workspace AI invoice downloads now need `billing.invoices.download` or `billing.manage` (was `billing.view`); the data migration grants the new key wherever `billing.view` was granted.

## 48. Organizational Hierarchy Remediation — Prompt 4 Notes (2026-12-05)

- **`approvals.e2e-spec.ts` line 900 (`403` vs `409`)**: After enforcing `assertTaskReadable(..., TASK_ASSIGN)` and `TASK_ASSIGN` `TEAM` scope in `TasksService.assignUsers`, `mia` (`MANAGER` with `TEAM` scope in department `Delivery`) receives `403` when attempting `POST /tasks/${id}/assignees` with `{ userIds: [u.evan.id] }` because `id` was created by `owner` (`departmentId: null`) assigned to `emma`, and `evan` is neither a direct report nor in `mia`'s department. Additionally, tests at lines 683 & 692 hit Jest 60s timeouts during sequential multi-suite load on the 8 GB host; `continues after a server stopped between approval and completion` (line 703) now **PASSES** via `resolveCompletedTaskView`.
- **`tasks-postgres.e2e-spec.ts` line 285 (unrelated pre-existing failure)**: 8/9 task/bulk/assignment/completion cases pass; line 285 (`creates new accounts from a mobile number only`) fails because `AuthService.registrationRequired` returns `registrationToken` / `VERIFY_PHONE_OTP` rather than rejecting with `PHONE_REGISTRATION_ONLY`.
- **`ai-task-creator.e2e-spec.ts` environment/contention note**: `task_management_ai_test` needed `prisma migrate deploy` (all 39 migrations now deployed); subsequent full-file re-run hit 180s `beforeAll` timeout while an unrelated concurrent `billing-permissions-postgres.e2e-spec.ts` run contended on CPU/swap on the 8 GB host (AI draft validation & MCP parity are covered live on PG in `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` 3/3 PASS).

## 52. Organizational Hierarchy Remediation — Prompt 5 Notes (2026-12-05)

- **Shared fixture raw Prisma department seed drift**: `backend/test/fixtures/hierarchy-rbac.fixture.ts` populates `Employee.departmentId` without matching `WorkspaceMembership.departmentId` / `DepartmentMember` rows for 4 baseline actors, which `GET /workspaces/:wsId/hierarchy/consistency-report` accurately reports (`invalidDepartmentRefs: 4`) while a freshly API-provisioned workspace reports `healthy: true` (`0` anomalies across all 7 categories).
- **Default `PUBLIC` project visibility for `MANAGER` (`teamAccess.projects.leads = 'ASSIGNED'`)**: `ProjectAccessService.seesAssignedOnly` intentionally restricts `MANAGER` (`leads`) to `PUBLIC` projects they created, participate in, manage a linked department for, or hold explicit `ProjectMember` rows on — even when `TASK_READ` is `TEAM` scope — preserving project-boundary isolation unless the manager is a member of that project or has a direct task/department link.
- **Prompt 4 `tasks.service.ts` / `AuthorizationService` restoration**: An external concurrent file overwrite briefly degraded `AuthorizationService` and truncated `tasks.service.ts` (`HRMS-004` above); both files were cleanly reconstructed from `HEAD` + session Prompt 1–5 edits and verified (`npx tsc --noEmit` 0 errors, 56/56 unit suites, 7/7 integration suites, `tasks-postgres` 8/9, `approvals` 53/54, and 7/7 core PG E2E suites).
- **Deployment reminder (`task_management_dev`)**: Migration `20261223000000_hierarchy_graph_constraints` is deployed on `_test` DBs (`task_management_test`, `task_management_hierarchy_test`, `task_management_ai_test`); run `prisma migrate deploy` against `task_management_dev` before booting local dev API servers.

## §61 HRMS Part 05
- `web-frontend/src/app/notifications/page.tsx` syntax errors (other session) break plain `tsc`; use the programmatic check excluding it.
- `mobile-frontend/src/navigation/TenantNavigator.tsx` has 5 pre-existing ESLint import/order errors (location-intel imports).
- Full backend Jest suite and web production build not re-run after final DTO alignment.

## §75 Automations module removed (2026-12-07, DEC-300)
- **STUDIO-UI-001..008 and STUDIO-WB-001..005 are closed**: the code they describe is gone.
- **AUTO-REMOVED-001**: old activity entries of type `automation` stay in the database but are hidden from feeds; `ActivityCategory.AUTOMATIONS` stays in code for them.
- **AUTO-REMOVED-002**: the `automation` feature flag row and plan terms that still list `automation` or `automations_max` stay in the database; nothing reads them. Clean them up in Super Admin if they show.
- **AUTO-REMOVED-003**: `wallet_spend_controls` keeps its `rule_budgets`, `max_per_run_minor` columns (unused by the NOTIFICATION scope).
- **AUTO-REMOVED-004**: merge conflicts expected with uncommitted work in the main checkout (dashboards, HR attendance automation, notifications registry, SaaS operations).

## §76 Automation Studio Part 1 (2026-12-07, DEC-301)
- **QR-001**: Skipped runs are stored for every event that does not match a rule's conditions; no retention or pruning yet (Part 2).
- **QR-002**: FAILED and UNKNOWN steps cannot be retried by hand yet (Part 2); the run shows the reason.
- **QR-003**: No plan limits on rules or runs; only the `automation` module gates access.
- **QR-004**: Mobile has no Automations screens.
- **QR-005**: `backend/test/unit/multi-workspace-rbac-hr.spec.ts` fails (leave overlap check runs before the scope check); pre-existing, unrelated.

## §77 Automation Studio Part 2 (2026-12-08, DEC-302)
- **AS2-001**: WhatsApp session messages, media headers and template buttons are not offered (the sender carries body parameters only).
- **AS2-002**: CRM, WhatsApp inbox and commerce triggers/actions stay locked until the IntellixAPI bridge contract exists.
- **AS2-003**: The integration registry has no live contributor yet.
- **AS2-004**: Gallery entries are built in; Super Admin can view but not edit them.
- **AS2-005**: The webhook circuit breaker is per process and resets on restart.
- **AS2-006**: Existing ESLint/Prettier failures in `integrations-hub/messaging/whatsapp-cloud.service.ts` predate this work (only `receiptAdvances` was added there).
- QR-001 (retention) and QR-002 (manual retry) are closed; QR-003 (plan limits) is closed.
- **AICC-001** (`OPEN`, verification): Verified only against a local OpenRouter stand-in. With a real key: rotate the key, sync the catalog, run the Testing page, compare the month's spend with OpenRouter's activity page, and check `/credits` (some keys cannot read it; the page then says "Not available").
- **AICC-002** (`OPEN`, limitation): Token limits refuse only once used up, because tokens are known after a call; request, spend and audio limits include the incoming request.
- **AICC-003** (`RESOLVED`, 2026-12-03): Workspace AI alerts (usage warnings, limits reached, low and exhausted credits) and billing events (credits added, request decided, usage invoice issued) go to the workspace owner through the notification engine. Platform-level alerts (key, provider limit, models) are still shown only in Super Admin (AIB-002).
- **AICC-004** (`OPEN`, limitation): Add-ons have no payment gateway by request: an administrator approves after confirming payment outside the app. The credit grant is idempotent.
- **AICC-005** (`OPEN`, limitation): Platform rules and limits for a person take a user id typed by the administrator (no picker across all users yet); the workspace panel uses a member picker.
- **AICC-006** (`RESOLVED`, 2026-12-03, DEC-108): both are now set by Super Admin only. Former text: Two ways to switch features off exist: the engine's JSON `disabledFeatures`/`featureDailyLimits` (phase 3 workspace settings) and the control center's rules/limits. Both are enforced; consider moving the phase 3 settings screen onto rules later.
- **AICC-007** (`OPEN`, verification): Feature routing sends OpenRouter `provider.only` and `provider.max_price`; confirm with a real key that providers honour them for the chosen models.
- **ENV-PAR-002** (`INFO`, 2026-12-03): Built while the AI Ideas & Reports session was finishing in the same folder; this work used its own database (`task_management_ai_control_test`), ports (:4106/:3106/:4198) and build folders, now removed.
- **AIB-001** (`OPEN`, limitation): The engine's monthly workspace budget refusal (`AI_BUDGET_EXCEEDED`) still states its USD limit, which is a provider-cost figure. Quota refusals measured in provider cost no longer show amounts; consider moving budgets to `CHARGE_USD` limits.
- **AIB-002** (`RESOLVED`, 2026-12-03, DEC-116): platform AI alerts now e-mail platform administrators with AI access and show as a count on the Super Admin sidebar. Former text: Platform-level AI alerts (rejected key, low OpenRouter limit, unavailable models) are not sent to platform administrators as notifications (notifications need a workspace); they show on the AI Overview and Usage pages.
- **AIB-003** (`OPEN`, limitation): No online payment gateway (by request). Credits and add-ons are granted when an administrator approves after confirming payment; AI invoices carry no tax lines.
- **AIB-004** (`OPEN`, behaviour change): Workspace owners can no longer change AI settings, keys, rules or limits themselves (DEC-108). Existing workspace-owned rules and limits stay in force and are now managed in Super Admin → Workspace management.
- **AIB-005** (`OPEN`, verification): Feature-level reasoning effort and temperature are sent to OpenRouter as given; confirm with a real key that the routed models accept `reasoning` (models that do not ignore it).
- **AIB-006** (`OPEN`, pre-existing): `http-exception.filter.ts` has three Prettier warnings on lines not touched by this work.
- **AIG-001** (`OPEN`, verification, 2026-12-03): Alert e-mails go through the platform transactional e-mail provider; with real credentials, confirm one arrives for a rejected key. Recipients need a verified e-mail address on their account.
- **AIG-002** (`OPEN`, limitation, 2026-12-03): Live refresh polls (20–30 s, visible tabs only); there is no push channel. Cross-process: outage and key alerts raised by one API instance are cleared by the next success seen by that instance or by upkeep.

## §92 Real-backend check of the mobile redesign (2026-12-10, Claude)

| ID | Status | Issue |
|---|---|---|
| UIX-024 | RESOLVED (label) | Home "My tasks" (dashboard summary: owned **or** assigned, `dashboard-statistics.service.ts` ~L2047) vs Tasks tab "My Tasks" (`ASSIGNED_TO_ME`). Home now says "Owned or assigned". Owner may still want one shared definition server-side. |
| UIX-025 | RESOLVED | Web preview only: stack header back arrow blank because `require('back-icon.png')` returned `{default}`; Vite plugin `rn-web-image-uri`. |
| UIX-026 | RESOLVED (§97) | Generated demo attendance: Home card shows "Checked in" but `POST attendance/break-start` returns `NO_ACTIVE_CHECKIN`. Likely demo generator writes the day row without an open session. |
| OPS-PREVIEW-001 | OPEN | `:5173` preview started with `web:preview:live` talks to production; newer local mobile code + older VPS backend = "Request payload validation failed". Deploy the backend or run the preview against a local backend. |

## §93 R2-only storage follow-ups (2026-12-10, DEC-342)

- **STOR-001**: Offsite backups are built (DEC-343) but inactive until the owner does the one-time setup in `docs/operations/BACKUP_AND_RESTORE.md`.
- **STOR-005**: Backup upload is one PUT with a 60 s timeout; switch to multipart before the dump passes ~2 GB.
- **STOR-006**: Shell scripts (`backup-db.sh`, `restore-drill.sh`) and real `pg_dump`/`pg_restore` were not run (no Postgres client tools locally); first run on the VPS is the real test.
- ~~**OPS-DEPLOY-001**~~: **RESOLVED 2026-12-13**: `deploy-backend.sh` checks health at `https://backend.intellix.bot`.
- **STOR-002**: After R2 becomes default, an R2 outage blocks all uploads (intended, no disk fallback). Super Admin shows a red banner; there is no email alert yet.
- **STOR-003**: Workspace avatars/logos and HRMS services that inject `PlatformStorageService` optionally may still store inline data when the service is absent (unit-test setups only); production always has it.
- **STOR-004**: Super Admin storage banner not checked in a browser (needs owner login + 2FA).
- **RET-001**: Export packages are a list of files (CSV per dataset + copied files), not one zip; a zip needs a new package (`PROPOSED`).
- **RET-002**: Mobile has no Data & retention screen (web only, like other admin settings, DEC-336).
- **RET-003**: Leave requests/ledgers are not in the retention job yet; they stay in the database.
- **RET-004**: Exports are built in the backend process memory-light (streamed CSV), but file copies are read whole into memory one at a time; very large attachments (>100 MB) in trashed tasks will be slow.
- **RET-005**: In apply mode, completed tasks are archived before the export runs, so an `EXPORT_FAILED` run still shows them archived (archiving is not destructive).


## Phoenix remediation follow-ups (2026-12-14)
- PHX-011: global Google Maps daily counter is shared across tenants (`location-google.service.ts` `assertUnderLimit`). Blocked on schema and plan allowance.
- PHX-004 semantics kept as-is: per-person "logged minutes" sums every time entry on each assigned task, not only the person's own entries. Dates are echoed but not applied to the task set. Owner to decide.
- PHX-003: department counters aggregate in memory over all visible department tasks; large departments need a set-based query.
- PHX-009: reviewer-approved time entries cannot be corrected anywhere in the product; no correction/reopen workflow is defined.
- PHX-039: share-link audit metadata still records the raw share token (`reports.service.ts` shareReport audit call).
- PHX-006 dev-store paths (`createTaskInDevStore`, dev updates) do not call `assertTaskReferencesInWorkspace`.

## Phoenix section 05 follow-ups (2026-12-14)
- Throttle counters live in process memory, so each API instance counts separately.
- Changing a project's owner leaves the former owner's ProjectMember row with role OWNER (`projects.service.ts` updateProject).
- Mobile Google sign-in is blocked: the pinned SDK cannot send a nonce.
- With Redis down, each permission check costs one small PostgreSQL query.

## Phoenix section 06 (2026-12-14)

- `TASK-CREATE-AFTER-COMMIT`: checklists, dependencies, repeat rules and reminders sent with a new task are saved after its commit. The hold is already in place, but a crash in between leaves them out, and a retry with the same key returns the task as it is.

## Phoenix phase 02 (2026-12-14)
- Resolved: PHX-011 shared counter; PHX-003 in-memory counters of department cards. The earlier note that the share audit stores the raw token was wrong: it was the notification, and it is removed.
- `project.export` is not enforced on the server (owner decision).
- `Task.predecessors` / `successors` are swapped in the Prisma schema: the task detail and the "blocked" filter look at the task itself. `GET /tasks/:id/dependencies` is right.
- Failing before this phase and unchanged: `app`, `ai-control-center` (1 case), `part08a-http`, `part08b-http`, `whatsapp-drafting` (1 case) end-to-end tests.
- Full list: `docs/audits/phoenix-phase-02/``08-REMAINING-SECURITY-RISKS.md`.
