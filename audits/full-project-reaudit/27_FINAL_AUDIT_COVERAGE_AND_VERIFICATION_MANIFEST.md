# 27 — Final Audit Coverage and Verification Manifest

> **Compliance Notice (`§35`)**: This manifest accurately records everything discovered, inspected, tested, and left unverified (or externally blocked) during the Project Phoenix read-only audit.  
> **Git Baseline**: Branch `fix/bugs-and-misc-improvements` | Commit `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Working Tree Compliance**: Zero source files, schemas, migrations, or package dependencies modified during this audit (pre-existing repo changes left untouched; outputs created solely in `audits/full-project-reaudit/`).

---

## 1. Repository Footprint Discovered

| Layer | Discovered Scope |
|---|---|
| **Backend (`backend/`)** | **`48` modules** under `backend/src/modules/`, **`669` source files**, **`79` controllers** (`~1,761` route handlers), **`271` services**, **`398` Prisma models** (`11,346` lines), **`83` SQL migration directories** |
| **Web Frontend (`web-frontend/`)** | **`120` `page.tsx` routes** (`164` page/layout files in `src/app/`), centralized layout/navigation/route guards, domain feature panels |
| **Mobile Frontend (`mobile-frontend/`)** | **`428` files** under `src/`, **`88` `*Screen*.tsx` + `6` root screens**, **`15` Kotlin native files**, **`3` Swift native files**, Expo config plugin (`withAtmpNative.js`) |
| **Infra & Docs** | Docker (`Dockerfile`, `compose.yaml`), `.github/workflows/backend-ci.yml`, `deploy-backend.sh`, `backup-db.sh`, Cloudflare `open-next.config.ts`/`wrangler.jsonc`, `.ai/*` memory docs, previous audit reports |

---

## 2. Module Audit Depth Classification (§35)

### Fully Audited Modules (Static Security, Logic, Schema & Contract Verified)
- **IAM, Auth & Core Security**: `auth`, `challenge`, `google-oauth`, `invitations`, `organizations`, `workspaces`, `roles`, `authorization`, `restricted-scope`, `secret-box`, `env.validation`, `rate-limiter`, `platform-admin`, `app.module` / throttling config.
- **Tasks, Projects & Governance**: `tasks`, `task-read-policy`, `task-unified`, `task-settings`, `time-tracking`, `checklists`, `projects`, `project-access`, `client-portal`.
- **HRMS, Payroll & Attendance**: `attendance`, `hr/employees`, `hr/attendance-operations`, `hrms-payroll-runs`, `payroll-calculator`, `hrms-expenses-benefits`, `hrms-performance`, `hrms-recruitment`, `hrms-offboarding`, `hrms-employees`, `hrms-self-service`, `my-workplace`.
- **Location Intelligence**: `tracking-policy`, `location-retention`, `location-google`.
- **AI, WhatsApp, Automations & Integrations**: `intellix`, `ai-engine`, `ai-task-creator`, `ai-credits`, `ai-billing`, `platform-ai`, `platform-ai-control`, `whatsapp-inbound`, `whatsapp-identity`, `whatsapp-cloud`, `whatsapp-assistant-*`, `outbox`, `automation-runtime`, `automation-actions`, `automation-rules`, `automation-webhooks`, `net-guard`, `database-host-guard`, `mcp-connections`, `mcp-server`, `integrations-hub`.
- **Reporting & Aggregators**: `departments`, `workload`, `dashboards`, `analytics`, `reports`, `report-access`, `ideas`, `idea-conversion`, `productivity-views`, `activity-feed`, `notification-engine`, `notification-webhook`, `push-transport`.
- **Billing & Wallets**: `billing`, `gateways`, `portal`, `modular`, `modular-portal`, `customer.controllers`, `wallets`, `central-wallet`, `subscription`.
- **Web Frontend Core & Target Panels**: `route-access`, `RouteAccessGate`, `WorkspaceContext`, `AppShell`, `Sidebar`, `MobileNav`, `CommandPalette`, `navigation-registry`, `navigation-fallback`, `api/client.ts` & `api-client.ts`, `AdjustmentLedgerPanel`, `ImportWizardPanel`, `attendance/{employees,devices}`, `billing/page.tsx`, `PersonalBilling.tsx`, `TaskDetailDrawer.tsx`, build configs.
- **Mobile Core & Native Layer**: `CredentialVault`, `pushAdapter`, `pushRegistration`, `syncEngine`, `locationOfflineService`, `featureParityRegistry`, `TenantNavigator`, `withAtmpNative.js`, `AndroidManifest.xml`, `AtmpPushModule.kt`, `AtmpQrScannerModule.kt`, `AtmpLocationService.kt`, `AtmpPlatformModules.swift`.
- **Database & Infra**: `schema.prisma` (`398` models, `83` migrations), `Dockerfile`, `compose.yaml`, `deploy-backend.sh`, `backup-db.sh`, `health.controller`, `prisma.service`, `redis.service`, `backend-ci.yml`.

### Partially Audited / External-or-Hardware-Bound Items (No Source Claims Extrapolated)
- **Mobile `88` Feature Screens (Line-by-Line Visual Inspection)**: Core architecture, navigation, offline engine, parity registry, attendance security/home screens, and native Kotlin/Swift bridges were inspected directly alongside Jest suites (`90/102` suites passing); exhaustive visual pixel-by-pixel inspection of every non-core screen requires an interactive simulator/device session.
- **Web All `120` Individual Routes**: Core gatekeepers, layout shells, billing, attendance operations/devices/employees, and task drawer were inspected directly alongside Web tests (`70/70` suites passing); long-tail secondary admin forms remain unexercised in a live browser DOM during this static audit.
- **External / Blocked Runtime Integrations (Mandatory Audit Rule 7 & 8 + `AGENTS.md` §1.4)**:
  - **OTP SMS/WhatsApp Vendor (`STATUS: BLOCKED` in `AGENTS.md`)**: No vendor docs supplied; external delivery unverified.
  - **Meta WhatsApp Cloud / IntellixAPI 24h Session Policies**: Code inspected; live Meta Graph/IntellixAPI contract requires live doc/sandbox check.
  - **Razorpay / Stripe Live Webhooks**: Signature verification and state machine inspected statically; no live payments triggered.
  - **Physical Android & iOS Device Execution (`PHX-036`)**: Native push (FCM/`PROPOSED`), QR ML Kit (`PROPOSED`), iOS `'APNS'` mismatch, background location OS battery-kill, and physical radio offline replay remain **Unverified on Device**.

---

## 3. Historical Audit Regression Summary
All major historical findings across previous audits (`AUD-01`..`AUD-10`, `HIER-001`..`030`, `SEC-001`..`010`, `MSW-001`..`009`, `BUG-01`..`19`, `F1`..`F13`, `N1`..`N15`, `P0`..`P2`, `DEC-350`..`369`) were re-verified directly against current source code and classified in [Report 03](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/03_PREVIOUS_AUDIT_REGRESSION_VERIFICATION.md). Critical unresolved legacy items include `AUD-03`/`05`/`06` -> `PHX-026`, `AUD-07` -> `PHX-032`, `AUD-09` -> `PHX-034`, `AUD-10` -> `PHX-038`, plus partial/incomplete fixes in `PHX-002`, `PHX-003`, `PHX-004`, `PHX-005`, `PHX-006`, `PHX-007`, `PHX-009`, `PHX-010`, `PHX-013`, `PHX-015`, `PHX-016`, `PHX-019`, `PHX-020`, `PHX-023`, `PHX-027`, `PHX-028`, `PHX-036`.

---

## 4. Test Execution Summary & Verification Blockers (§35)

| Category | Executed | Passed | Failed | Skipped / Blocked / Not Executed |
|---|---|---|---|---|
| **Backend Schema & Build `tsc`** | `prisma validate`, `tsc --noEmit` (with 3072MB heap), `tsc -p tsconfig.build.json` | 3 checks (`exit 0`) | 1 default-heap run (`tsc --noEmit` OOM `exit 134` without `NODE_OPTIONS`) | — |
| **Backend Jest Unit & Integration** | `test:unit`, `test:integration` | **`105/105` unit suites (`1,217` tests)** + **`7/7` integration suites (`33` tests)** | `0` | `test:e2e` & `npm run lint` not executed; live multi-node PG/Redis E2E blocked in read-only env |
| **Web Tests & `tsc`** | `npm test`, `npx tsc --noEmit` | **`70/70` suites (`317` tests)** | **`npx tsc --noEmit` (`10` errors in `5` files)** | Playwright live browser E2E not executed |
| **Mobile Checks, Lint & Tests** | `typecheck`, `check:permissions-drift`, `check:api-drift`, `swiftc -parse`, `node -c`, `npm test`, `npx eslint src tests` | Typecheck, 2 drift checks (`320` keys), Swift parse, Node syntax, **`90/102` Jest suites (`1,383` tests)** | **`npx eslint src tests` (`2` errors, `888` warnings)** | **`12` Jest suites (`72` tests) skipped**; APK/IPA builds & device tests blocked by `PHX-036` |
| **Production / Live Vendor Probes** | Intentionally prohibited | `0` | `0` | Blocked per Audit Rules 7 & 8 (no prod DB, live WA, email, or payment charges) |
